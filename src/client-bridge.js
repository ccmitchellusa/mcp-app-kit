/**
 * Minimal MCP Apps host bridge for UI iframes (SEP-1865 / ext-apps).
 *
 * Implements the JSON-RPC-over-postMessage client side of the
 * `io.modelcontextprotocol/ui` extension (SEP-1865). No SDK vendor:
 * the spec explicitly says a 40-line reference implementation is enough,
 * and this project deliberately has no build step and no node_modules.
 *
 * The bridge is a singleton over the global `window`, but `createBridge(win)`
 * is exported so tests and non-browser consumers can inject a fake window.
 *
 * Usage:
 *   import { bridge } from './client-bridge.js';
 *   if (bridge.isEmbedded()) {
 *     const ctx = await bridge.connect();
 *     bridge.onToolResult((result) => { document.querySelector('my-component').data = result; });
 *   }
 */

const MCP_UI_PROTOCOL_VERSION = '2025-06-18';

function isEmbedded(win) {
  // `window.parent` is always defined and equal to `window` when there is no
  // parent. A non-embedded app (opened directly via preview_mcp_app.py or
  // mcp-app-viewer) must no-op rather than hang waiting for a handshake.
  return !!(win && win.parent && win.parent !== win);
}

function createBridge(win = globalThis.window, options = {}) {
  // Identify yourself to the host. Hosts may log or display this, so name the APP,
  // not the kit — a fleet of apps all announcing 'mcp-app-kit' is unreadable in a
  // host's logs when one of them misbehaves.
  const clientName = options.clientName || 'mcp-app';
  const clientVersion = options.clientVersion || '0.1.0';
  if (!win) {
    // Non-browser environment: return a no-op bridge that is safely importable
    // from node tests that do not need postMessage behaviour.
    return {
      isEmbedded: () => false,
      connect: async () => null,
      onToolResult: () => {},
      onToolInput: () => {},
      onToolInputPartial: () => {},
      onToolCancelled: () => {},
      onHostContextChanged: () => {},
      onRequestTeardown: () => {},
      callTool: async () => {
        throw new Error('bridge not embedded');
      },
      openLink: () => {},
      requestDisplayMode: async () => {
        throw new Error('bridge not embedded');
      },
      downloadFile: async () => {
        throw new Error('bridge not embedded');
      },
      sendMessage: async () => {
        throw new Error('bridge not embedded');
      },
      updateModelContext: async () => {
        throw new Error('bridge not embedded');
      },
      hostContext: () => null,
    };
  }

  let nextId = 0;
  const pending = new Map();
  const handlers = {
    toolResult: [],
    toolInput: [],
    toolInputPartial: [],
    toolCancelled: [],
    hostContextChanged: [],
    requestTeardown: [],
  };
  let hostContext = null;
  let connected = false;
  let appliedStyleVars = new Set();

  function applyHostTheme(theme) {
    // The host's own light/dark declaration (`hostContext.theme`). Setting
    // `color-scheme` from it is what makes PARTIAL theming safe: a host that sends
    // only some variables leaves the rest to our light-dark() fallbacks, and this is
    // what tells those fallbacks which side to resolve on. Without it they follow the
    // OS instead, and a light host on a dark OS yields a mixed-polarity palette --
    // light page, dark cards, dark text on both. Unreadable, and nothing errors.
    // A host that STOPS declaring a theme must hand control back to the OS. An earlier
    // version returned early on an absent value, which left the last host theme stuck
    // inline forever -- there was no way back to system, and nothing said so. Clearing
    // the inline property lets the stylesheet's `color-scheme: light dark` resolve
    // against the OS again, which is the correct standalone behaviour.
    if (!win || !win.document || !win.document.documentElement) return;
    const root = win.document.documentElement;
    const value = String(theme || '').toLowerCase();
    if (value !== 'light' && value !== 'dark') {
      root.style.removeProperty('color-scheme');
      return;
    }
    root.style.colorScheme = value;
  }

  function applyHostStyles(variables) {
    // Security: host theme values are applied as CSS custom properties on :root,
    // never as markup. Non-browser / non-embedded contexts no-op safely.
    if (!win || !win.document || !win.document.documentElement) return;
    const root = win.document.documentElement;
    const next = new Set(Object.keys(variables || {}));
    for (const name of appliedStyleVars) {
      if (!next.has(name)) root.style.removeProperty(name);
    }
    for (const name of next) {
      root.style.setProperty(name, variables[name]);
    }
    appliedStyleVars = next;
  }

  function sendMessage(msg) {
    if (!isEmbedded(win)) return;
    win.parent.postMessage(msg, '*');
  }

  function sendRequest(method, params) {
    return new Promise((resolve, reject) => {
      const id = (nextId += 1);
      pending.set(id, { resolve, reject });
      sendMessage({ jsonrpc: '2.0', id, method, params });
    });
  }

  function sendNotification(method, params) {
    sendMessage({ jsonrpc: '2.0', method, params });
  }

  function handleResponse(msg) {
    if (!('id' in msg)) return false;
    const p = pending.get(msg.id);
    if (!p) return false;
    pending.delete(msg.id);
    if (msg.error) {
      const err = new Error(msg.error.message || 'MCP bridge error');
      err.code = msg.error.code;
      p.reject(err);
    } else {
      p.resolve(msg.result);
    }
    return true;
  }

  function handleNotification(msg) {
    switch (msg.method) {
      case 'ui/notifications/tool-result':
        handlers.toolResult.forEach((h) => h(msg.params));
        break;
      case 'ui/notifications/tool-input':
        handlers.toolInput.forEach((h) => h(msg.params));
        break;
      case 'ui/notifications/tool-input-partial':
        handlers.toolInputPartial.forEach((h) => h(msg.params));
        break;
      case 'ui/notifications/tool-cancelled':
        handlers.toolCancelled.forEach((h) => h(msg.params));
        break;
      case 'ui/notifications/host-context-changed': {
        const ctx = msg.params || {};
        hostContext = mergeHostContext(hostContext, ctx);
        applyHostTheme(hostContext?.theme);
        applyHostStyles(hostContext?.styles?.variables);
        handlers.hostContextChanged.forEach((h) => h(hostContext));
        break;
      }
      case 'ui/notifications/request-teardown':
        handlers.requestTeardown.forEach((h) => h(msg.params));
        break;
      default:
        // Unknown notification: ignore. The host may send messages this app
        // does not understand; that is forward-compatible by design.
        break;
    }
  }

  function onMessage(event) {
    // Reject messages not sent by our direct host. Outbound postMessage uses
    // targetOrigin '*' because the payload carries nothing secret; receiving is
    // the asymmetric side and must be constrained to the parent frame only.
    if (event.source !== win.parent) return;
    const msg = event.data;
    if (!msg || msg.jsonrpc !== '2.0') return;
    if (handleResponse(msg)) return;
    handleNotification(msg);
  }

  // Register the listener unconditionally when a real window exists. In a
  // non-embedded context no messages will arrive, so the listener is harmless.
  win.addEventListener('message', onMessage);

  async function connect() {
    if (!isEmbedded(win)) return null;
    const result = await sendRequest('ui/initialize', {
      protocolVersion: MCP_UI_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: clientName, version: clientVersion },
      appCapabilities: {
        availableDisplayModes: ['inline'],
      },
    });
    connected = true;
    hostContext = result.hostContext || null;
    applyHostTheme(hostContext?.theme);
    applyHostStyles(hostContext?.styles?.variables);
    return hostContext;
  }

  function onToolResult(handler) {
    handlers.toolResult.push(handler);
  }
  function onToolInput(handler) {
    handlers.toolInput.push(handler);
  }
  function onToolInputPartial(handler) {
    handlers.toolInputPartial.push(handler);
  }
  function onToolCancelled(handler) {
    handlers.toolCancelled.push(handler);
  }
  function onHostContextChanged(handler) {
    handlers.hostContextChanged.push(handler);
  }
  function onRequestTeardown(handler) {
    handlers.requestTeardown.push(handler);
  }

  async function callTool(name, args) {
    return sendRequest('tools/call', { name, arguments: args });
  }

  function openLink(url) {
    sendNotification('ui/open-link', { url });
  }

  async function requestDisplayMode(mode) {
    return sendRequest('ui/request-display-mode', { mode });
  }

  async function downloadFile(contents) {
    return sendRequest('ui/download-file', { contents });
  }

  async function sendMessageToHost(role, content) {
    return sendRequest('ui/message', { role, content });
  }

  async function updateModelContext({ content, structuredContent }) {
    return sendRequest('ui/update-model-context', { content, structuredContent });
  }

  return {
    isEmbedded: () => isEmbedded(win),
    connect,
    onToolResult,
    onToolInput,
    onToolInputPartial,
    onToolCancelled,
    onHostContextChanged,
    onRequestTeardown,
    callTool,
    openLink,
    requestDisplayMode,
    downloadFile,
    sendMessage: sendMessageToHost,
    updateModelContext,
    hostContext: () => hostContext,
  };
}

function mergeHostContext(existing, update) {
  if (!existing) return update;
  if (!update) return existing;
  // Host context updates are partial (e.g. only theme or displayMode changed).
  // Deep-merge only the styles.variables map; replace scalar fields.
  const merged = { ...existing, ...update };
  if (existing.styles || update.styles) {
    merged.styles = { ...existing.styles, ...update.styles };
    if (existing.styles?.variables || update.styles?.variables) {
      merged.styles.variables = {
        ...existing.styles?.variables,
        ...update.styles?.variables,
      };
    }
  }
  return merged;
}

export const bridge = createBridge();
export { createBridge, MCP_UI_PROTOCOL_VERSION };
