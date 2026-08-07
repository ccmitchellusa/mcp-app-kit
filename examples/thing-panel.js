/**
 * Example: one component, two surfaces.
 *
 * The whole argument of this kit in ~40 lines. This element knows NOTHING about MCP —
 * no bridge import, no protocol, no host. It exposes a `data` property and renders it.
 *
 *   web UI:   el.data = await (await fetch('/api/things')).json();
 *   MCP App:  bridge.onToolResult((r) => { el.data = r.structuredContent });
 *
 * If a component ever needs to know which surface it is on, that is the signal you have
 * put something in the wrong layer — push it into the shell or the bridge.
 */

const STYLE = `
  :host { display: block; font-family: var(--app-font, system-ui); color: var(--app-text, #132024); }
  .card { background: var(--app-surface, #fff); border: 1px solid var(--app-border, #c9d5d9);
          border-radius: var(--app-radius, 12px); padding: 0.7rem 0.85rem; margin-bottom: 0.5rem; }
  h2 { font-size: 0.95rem; margin: 0 0 0.5rem; }
  .meta { font-size: 0.75rem; color: var(--app-muted, #52676f); }
  .empty { font-size: 0.8rem; color: var(--app-muted, #52676f); font-style: italic; }
`;

export class ThingPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._data = null;
  }

  set data(value) {
    this._data = value;
    if (this.isConnected) this.render();
  }

  get data() {
    return this._data;
  }

  connectedCallback() {
    this.render();
  }

  render() {
    const root = this.shadowRoot;
    root.replaceChildren();
    const style = document.createElement('style');
    style.textContent = STYLE;
    root.append(style);

    const items = (this._data && this._data.items) || [];
    if (!items.length) {
      const p = document.createElement('p');
      p.className = 'empty';
      // Say WAITING, not "none" — an empty state that claims emptiness while data is
      // still in flight is the same absent-vs-broken confusion this kit keeps warning
      // about, in miniature.
      p.textContent = this._data ? 'Nothing to show.' : 'Waiting for data…';
      root.append(p);
      return;
    }

    const h = document.createElement('h2');
    h.textContent = `${items.length} thing${items.length === 1 ? '' : 's'}`;
    root.append(h);

    for (const item of items) {
      const card = document.createElement('div');
      card.className = 'card';
      const name = document.createElement('div');
      name.textContent = String(item.name ?? item.id ?? 'Untitled');
      card.append(name);
      if (item.description) {
        const d = document.createElement('div');
        d.className = 'meta';
        d.textContent = String(item.description);
        card.append(d);
      }
      root.append(card);
    }
  }
}

if (!customElements.get('thing-panel')) customElements.define('thing-panel', ThingPanel);
