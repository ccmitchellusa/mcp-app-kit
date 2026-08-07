/**
 * <schema-form> — render a usable form from a JSON Schema.
 *
 * THE HIGH-LEVERAGE PIECE, and the one with no prior art behind it. If your MCP tools
 * front OpenAPI endpoints you already have a JSON Schema for every input — as OpenAPI
 * parameters, and again as the tool descriptor's `inputSchema`. So one component can
 * render a form for ANY tool, and a new endpoint costs no UI work at all.
 *
 * The widget vocabulary below is lifted from a production field-kind engine (~600 lines,
 * server-driven) that had earned it. What is new here is the DRIVER: schema-first rather
 * than server-decides-widget. That inversion is the right way round when the schema
 * already exists — but it does mean this file is the least proven thing in the kit.
 *
 * Deliberate non-goals:
 *   - Not a JSON Schema validator. Draft coverage is a rabbit hole; validate server-side,
 *     where you must anyway. This does the obvious client-side checks and no more.
 *   - Not $ref resolution. Bundle your schemas first; resolvers pull in a dependency and
 *     an async surface for a problem your build already solves.
 *   - Not every keyword. `oneOf`/`anyOf`/`allOf` degrade to a plain object rather than
 *     guessing at a discriminator and getting it subtly wrong.
 *
 * Usage:
 *   const form = document.createElement('schema-form');
 *   form.schema = tool.inputSchema;      // JSON Schema object
 *   form.value  = { name: 'existing' };  // optional initial values
 *   form.addEventListener('submit-values', (e) => bridge.callTool(tool.name, e.detail));
 */

const HTML_INPUT_BY_FORMAT = {
  email: 'email',
  uri: 'url',
  url: 'url',
  'date-time': 'datetime-local',
  date: 'date',
  time: 'time',
  password: 'password',
  // `format` is the richest and most under-used part of JSON Schema. Every entry here
  // is a better control the user gets for free because someone described their data.
};

/** Which widget a schema node deserves. Ordered: the most specific signal wins. */
export function widgetFor(node) {
  if (!node || typeof node !== 'object') return 'input';
  if (Array.isArray(node.enum)) return 'select';
  const type = Array.isArray(node.type) ? node.type.find((t) => t !== 'null') : node.type;
  if (type === 'boolean') return 'checkbox';
  if (type === 'integer' || type === 'number') return 'number';
  if (type === 'array') return 'list';
  if (type === 'object') return 'fieldset';
  if (type === 'string') {
    if (node.format && HTML_INPUT_BY_FORMAT[node.format]) return node.format;
    // A long string is a textarea. maxLength is the honest signal; contentMediaType
    // catches the ones that forgot to say so.
    if (Number(node.maxLength) > 200) return 'textarea';
    if (node.contentMediaType && String(node.contentMediaType).startsWith('text/')) {
      return 'textarea';
    }
    return 'input';
  }
  return 'input';
}

/** Human label for a property: an explicit title, else the key made readable. */
export function labelFor(key, node) {
  if (node && typeof node.title === 'string' && node.title.trim()) return node.title.trim();
  return String(key)
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase());
}

const STYLE = `
  :host { display: block; font-family: var(--app-font, system-ui); color: var(--app-text, #132024); }
  .field { display: flex; flex-direction: column; gap: 0.3rem; margin-bottom: 0.9rem; }
  label { font-size: 0.78rem; font-weight: 600; }
  .req { color: var(--app-danger, #c53030); margin-left: 0.15rem; }
  .desc { font-size: 0.74rem; color: var(--app-muted, #52676f); }
  input, select, textarea {
    font: inherit; color: inherit; background: var(--app-surface, #fff);
    border: 1px solid var(--app-border, #c9d5d9); border-radius: var(--app-radius, 12px);
    padding: 0.4rem 0.55rem; min-width: 0;
  }
  input:focus-visible, select:focus-visible, textarea:focus-visible {
    outline: 2px solid var(--app-ring, #2d83a8); outline-offset: 1px;
  }
  textarea { min-height: 5.5rem; resize: vertical; }
  fieldset { border: 1px solid var(--app-border, #c9d5d9); border-radius: var(--app-radius, 12px);
             padding: 0.7rem 0.8rem; margin: 0 0 0.9rem; }
  legend { font-size: 0.78rem; font-weight: 700; padding: 0 0.3rem; }
  .row { display: flex; gap: 0.4rem; align-items: center; }
  button { font: inherit; border-radius: var(--app-radius, 12px); padding: 0.4rem 0.8rem;
           border: 1px solid var(--app-border, #c9d5d9); background: var(--app-surface, #fff);
           color: inherit; cursor: pointer; }
  button.primary { background: var(--app-accent, #2d83a8); border-color: transparent; color: #fff; }
`;

export class SchemaForm extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._schema = null;
    this._value = {};
  }

  set schema(s) {
    this._schema = s && typeof s === 'object' ? s : null;
    if (this.isConnected) this.render();
  }

  get schema() {
    return this._schema;
  }

  set value(v) {
    this._value = v && typeof v === 'object' ? { ...v } : {};
    if (this.isConnected) this.render();
  }

  /** Current values, read from the live controls (never from a shadow copy). */
  get value() {
    const out = {};
    const props = (this._schema && this._schema.properties) || {};
    for (const key of Object.keys(props)) {
      const el = this.shadowRoot.querySelector(`[data-key="${CSS.escape(key)}"]`);
      if (!el) continue;
      const node = props[key];
      const widget = widgetFor(node);
      if (widget === 'checkbox') out[key] = !!el.checked;
      else if (widget === 'number') out[key] = el.value === '' ? undefined : Number(el.value);
      else if (widget === 'list') {
        out[key] = el.value
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean);
      } else out[key] = el.value === '' ? undefined : el.value;
      if (out[key] === undefined) delete out[key];
    }
    return out;
  }

  connectedCallback() {
    this.render();
  }

  _control(key, node, required) {
    const widget = widgetFor(node);
    const wrap = document.createElement('div');
    wrap.className = 'field';

    const label = document.createElement('label');
    label.textContent = labelFor(key, node);
    label.setAttribute('for', `f-${key}`);
    if (required) {
      const star = document.createElement('span');
      star.className = 'req';
      star.textContent = '*';
      star.setAttribute('aria-label', 'required');
      label.append(star);
    }
    wrap.append(label);

    let el;
    if (widget === 'select') {
      el = document.createElement('select');
      // An optional enum needs an empty choice, or the first value is silently
      // submitted for a field the user never touched.
      if (!required) el.append(new Option('', ''));
      for (const v of node.enum) el.append(new Option(String(v), String(v)));
    } else if (widget === 'textarea') {
      el = document.createElement('textarea');
    } else if (widget === 'list') {
      el = document.createElement('textarea');
      el.placeholder = 'One per line';
    } else if (widget === 'fieldset') {
      // Nested object: recurse rather than flattening. Flattening loses the shape the
      // server expects and there is no honest way to guess it back.
      const fs = document.createElement('fieldset');
      const lg = document.createElement('legend');
      lg.textContent = labelFor(key, node);
      const inner = document.createElement('schema-form');
      inner.schema = node;
      inner.dataset.key = key;
      inner.dataset.nested = '1';
      fs.append(lg, inner);
      return fs;
    } else if (widget === 'checkbox') {
      el = document.createElement('input');
      el.type = 'checkbox';
    } else if (widget === 'number') {
      el = document.createElement('input');
      el.type = 'number';
      if (node.multipleOf) el.step = String(node.multipleOf);
      else if (node.type === 'integer') el.step = '1';
      if (node.minimum != null) el.min = String(node.minimum);
      if (node.maximum != null) el.max = String(node.maximum);
    } else {
      el = document.createElement('input');
      el.type = HTML_INPUT_BY_FORMAT[widget] || 'text';
      if (node.pattern) el.pattern = node.pattern;
      if (node.maxLength != null) el.maxLength = Number(node.maxLength);
    }

    el.id = `f-${key}`;
    el.dataset.key = key;
    if (required) el.required = true;
    const initial = this._value[key];
    if (initial !== undefined) {
      if (widget === 'checkbox') el.checked = !!initial;
      else if (widget === 'list' && Array.isArray(initial)) el.value = initial.join('\n');
      else el.value = String(initial);
    } else if (node.default !== undefined && widget !== 'checkbox') {
      el.value = String(node.default);
    } else if (node.default !== undefined) {
      el.checked = !!node.default;
    }
    wrap.append(el);

    // `description` is the single best thing a schema author gives a UI. Surfacing it
    // is why a generated form can beat a hand-written one that nobody updated.
    if (node.description) {
      const d = document.createElement('div');
      d.className = 'desc';
      d.id = `d-${key}`;
      d.textContent = node.description;
      el.setAttribute('aria-describedby', d.id);
      wrap.append(d);
    }
    return wrap;
  }

  render() {
    const root = this.shadowRoot;
    root.replaceChildren();
    const style = document.createElement('style');
    style.textContent = STYLE;
    root.append(style);

    const schema = this._schema;
    if (!schema || !schema.properties) {
      const p = document.createElement('p');
      p.className = 'desc';
      p.textContent = 'No input schema — nothing to fill in.';
      root.append(p);
      return;
    }

    const required = new Set(Array.isArray(schema.required) ? schema.required : []);
    for (const [key, node] of Object.entries(schema.properties)) {
      root.append(this._control(key, node, required.has(key)));
    }

    if (this.dataset.nested === '1') return; // nested forms have no submit of their own

    const row = document.createElement('div');
    row.className = 'row';
    const submit = document.createElement('button');
    submit.className = 'primary';
    submit.type = 'button';
    submit.textContent = this.getAttribute('submit-label') || 'Run';
    submit.addEventListener('click', () => {
      this.dispatchEvent(
        new CustomEvent('submit-values', { detail: this.value, bubbles: true, composed: true }),
      );
    });
    row.append(submit);
    root.append(row);
  }
}

if (!customElements.get('schema-form')) customElements.define('schema-form', SchemaForm);
