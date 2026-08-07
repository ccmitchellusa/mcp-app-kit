# MCP App Kit — architecture

A starter kit for building **MCP Apps** (SEP-1865 / `ext-apps`) out of web components that
are shared with a traditional web UI, so one component serves both surfaces.

Written for a system whose **MCP tools front OpenAPI endpoints**. That detail matters more
than it first appears — see "Why OpenAPI changes the design" below.

## The problem this solves

An MCP server can return data. It cannot, on its own, return an *interface*. The MCP Apps
extension closes that: a tool declares a view, the host renders it in a sandboxed iframe,
and the tool's `structuredContent` is delivered to that view.

Two things then go wrong in practice, and both are the reason this kit exists:

1. **The view has no way to receive.** The extension is not "the host injects your data".
   The iframe runs an **MCP client** speaking JSON-RPC over `postMessage`, bidirectionally.
   Without that bridge, a tool can declare a view that renders nothing — which is worse
   than declaring none, because the failure is silent.
2. **The view looks foreign.** A host renders your app inside its own chrome. If your
   component brings its own colours, it reads as a bolted-on iframe. The extension
   standardises theme variables for exactly this reason; using them is the difference
   between an embedded app and an embedded advert.

## The four layers

```
   ┌─────────────────────────────────────────────────────────┐
   │ host (Claude Desktop, an IDE, your own client)          │
   │   renders ui:// in a sandboxed iframe                   │
   └───────────────▲─────────────────────────┬───────────────┘
                   │ JSON-RPC / postMessage  │ HostContext.styles.variables
   ┌───────────────┴─────────────────────────▼───────────────┐
   │ 1. BRIDGE      client-bridge.js                          │
   │    handshake, tool-result, tool-call-back, theme apply   │
   ├──────────────────────────────────────────────────────────┤
   │ 2. THEME       theme.css                                 │
   │    host --color-* first, local palette as fallback       │
   ├──────────────────────────────────────────────────────────┤
   │ 3. COMPONENTS  your web components (shared with the UI)  │
   │    plain custom elements + shadow DOM, no framework      │
   ├──────────────────────────────────────────────────────────┤
   │ 4. SHELL       server-side ui:// HTML wrapper            │
   │    one template, theme injected, component mounted       │
   └──────────────────────────────────────────────────────────┘
```

Each layer is independently useful. You can adopt the theme without the bridge, or the
bridge without the form engine.

### 1. Bridge — `src/client-bridge.js`

The app is an MCP client. Per the spec, *"you don't need an SDK to talk MCP with the
host"* — it ships a ~40-line reference. This kit's bridge is a hardened version of that:

- `connect()` — `ui/initialize` handshake, returns host context
- `onToolResult(fn)` — `ui/notifications/tool-result`, the data channel
- `onHostContextChanged(fn)` — theme/locale changes at runtime
- `callTool(name, args)` — `tools/call` **back into the host**
- `isEmbedded()` — false when opened directly, so the same page works standalone

**Deliberately no SDK dependency.** An MCP App is a page a third party renders; a
dependency tree there is attack surface and weight for something a page of code covers.

**Security, non-negotiable:**

- **Validate the sender.** `window.addEventListener('message')` fires for *any* window
  that can reach yours. Without `event.source !== window.parent`, a hostile frame can
  forge a `tool-result` and your app will present fabricated data in your own chrome.
  This is the single most important line in the bridge.
- **Default-deny tool call-back.** A host MUST reject `tools/call` from an app for a tool
  whose `_meta.ui.visibility` omits `"app"`. Treat that as opt-in per tool, with a reason.
- **Never `innerHTML` host-supplied strings.** Theme values go through
  `style.setProperty`, which is an API, not a parser.

### 2. Theme — `src/theme.css`

Two layers, host first:

```css
--app-bg:   var(--color-background-primary, #f6f8f8);
--app-text: var(--color-text-primary,       #132024);
```

`--color-*` are the extension's own `McpUiStyleVariableKey` set, supplied by the host via
`HostContext.styles.variables`. When present you inherit the host's look; when absent
(standalone, or a host that does not send them) your palette applies.

Two failure modes worth naming, because both have been observed in production:

- **Polarity mismatch.** A light shell wrapping components whose fallbacks are dark
  produces cream-on-white at ~1.2:1 contrast — technically rendered, practically
  invisible. Keep shell and component fallbacks on the *same* side.
- **Variable-name drift.** Components reading `--app-fg` while the shell defines
  `--app-text` fails silently: the fallback applies and nothing errors. Guard it
  statically (see `docs/guards.md`).

### 3. Components

Plain custom elements with shadow DOM. No framework, no build step required.

**Why this is the whole point of the kit:** the same element renders in your web UI and
inside an MCP App. The component knows nothing about MCP; the bridge sets its `data`
property, and the web UI sets the same property from a `fetch`. One implementation, two
surfaces, no adapter layer.

```js
// in the web UI
el.data = await (await fetch('/api/things')).json();

// in an MCP App
bridge.onToolResult((result) => { el.data = result.structuredContent; });
```

Shadow DOM is **not** an accessibility barrier — the accessibility tree traverses shadow
roots. It is, however, a *styling* barrier: host theme variables inherit through it
(custom properties pierce shadow boundaries), but stylesheets do not. Design accordingly.

### 4. Shell — `server/shell.py`

One HTML template per app: doctype, the theme, the component tag, the module script. Two
rules learned the hard way:

- **Inject the theme from one definition.** If each app template carries its own copy,
  they drift, and drift here is invisible.
- **Serve the component from an allowlist.** A missing module 404s and the app renders
  blank with no error — again indistinguishable from a broken app.

The shell also declares the media type the extension expects:
`text/html;profile=mcp-app`.

## Why OpenAPI changes the design

If your MCP tools front OpenAPI endpoints, you already have **machine-readable schemas for
every input** — OpenAPI operation parameters and request bodies are JSON Schema. The MCP
tool descriptor carries the same thing as `inputSchema`.

That makes a **JSON-Schema-driven form renderer** the highest-leverage component in the
kit: one component that renders a usable form for *any* tool, derived from the schema the
tool already publishes. New endpoint, new form, no UI work.

See `docs/form-engine.md`. Be aware this is the piece with the least prior art to lean on
(see the extraction notes), and the most design latitude.

## What this kit is not

- **Not a framework.** Four files you own, not an abstraction to learn.
- **Not a component library.** It expects you to bring components; [Web Awesome][wa] (MIT)
  is a reasonable base and is what the reference implementation assumes, but nothing here
  depends on it.
- **Not a substitute for reading the spec.** The extension is young and moving. The
  authority is `modelcontextprotocol/ext-apps`, not this document.

## Development loop

An MCP App is invisible in a terminal MCP client: a blank, broken, or unstyled app looks
exactly like a working one. Nothing in your test suite will tell you either.

Use a renderer during development so that "does it actually look right" has an answer.
`mcp-app-viewer` (a sibling project) renders `ui://` resources in a browser, an editor
pane, or a terminal pane. Building it surfaced four production defects in a mature app
within a day — none of which any test could have caught, because none of them were about
behaviour.

## Attribution

The general patterns here — shared-backend API design across UI/MCP/CLI, and the
relationship between MCP tools, MCP Apps, and web-component surfaces — are drawn from:

> Mitchell, Chris. *Patterns for Agentic Workflow Systems*.
> — §2.2 "Shared-Backend API Patterns for UI, MCP, and CLI"
> — §2.3 "MCP Tools, MCP Apps, and Web-Component Surfaces"
> — §7.1 "Modular Rollout Across Service Teams"
>
> Used with permission from the author.

[wa]: https://webawesome.com/
