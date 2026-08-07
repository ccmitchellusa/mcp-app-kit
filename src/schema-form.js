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
  // Not a registered JSON Schema format, but a widely used convention and valid under
  // OpenAPI, which allows arbitrary format strings. Cheap to honour, and a native
  // colour well beats a hex field nobody can picture.
  color: 'color',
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


// --------------------------------------------------------------------------- //
// CONDITIONAL SCHEMAS — one field driving another.
//
// Three standard mechanisms, in the order you will actually meet them:
//
//   dependentSchemas   { "dependentSchemas": { "ship": { "properties": { "address": … } } } }
//                      -> when `ship` has a value, its subschema applies.
//
//   if / then / else   { "if": { "properties": { "kind": { "const": "s3" } } },
//                        "then": { "properties": { "bucket": … } } }
//                      -> the general form. Chains via `else`.
//
//   oneOf + discriminator (OpenAPI 3)
//                      { "oneOf": [ … ], "discriminator": { "propertyName": "kind" } }
//                      -> the classic "a type field picks the variant".
//
// NOTE this is the one place a bare `oneOf` is honoured: with an explicit
// `discriminator` we are not guessing which branch applies, the schema says so. Without
// one, `oneOf` still degrades — see `degrade` in the gallery. Declared, not inferred, is
// the whole difference.
//
// Deliberately shallow: conditions are matched on `const` and `enum` of a named property.
// That covers the discriminator patterns real APIs use, and does not pretend to be a
// full JSON Schema evaluator — which would be a validator, and validation belongs on the
// server where it is enforceable.
// --------------------------------------------------------------------------- //

function conditionMatches(condition, values) {
  const props = (condition && condition.properties) || {};
  for (const [key, rule] of Object.entries(props)) {
    const actual = values ? values[key] : undefined;
    if (rule && rule.const !== undefined) {
      if (actual !== rule.const) return false;
    } else if (rule && Array.isArray(rule.enum)) {
      if (!rule.enum.includes(actual)) return false;
    } else if (actual === undefined || actual === '') {
      // A named property with no const/enum means "must be present".
      return false;
    }
  }
  // `required` inside an `if` is the common way to say "when this is filled in".
  for (const key of (condition && condition.required) || []) {
    const v = values ? values[key] : undefined;
    if (v === undefined || v === '') return false;
  }
  return true;
}

function mergeSchema(base, extra) {
  if (!extra) return base;
  return {
    ...base,
    properties: { ...(base.properties || {}), ...(extra.properties || {}) },
    required: [...new Set([...(base.required || []), ...(extra.required || [])])],
  };
}

/** The schema that applies GIVEN the current values. Pure — easy to test, easy to trust. */
export function resolveSchema(schema, values) {
  if (!schema || typeof schema !== 'object') return schema;
  let out = { ...schema, properties: { ...(schema.properties || {}) }, required: [...(schema.required || [])] };

  for (const [key, sub] of Object.entries(schema.dependentSchemas || {})) {
    const v = values ? values[key] : undefined;
    if (v !== undefined && v !== '' && v !== false) out = mergeSchema(out, sub);
  }

  for (const [key, req] of Object.entries(schema.dependentRequired || {})) {
    const v = values ? values[key] : undefined;
    if (v !== undefined && v !== '') out.required = [...new Set([...out.required, ...req])];
  }

  // if/then/else, following the else-chain so cascades work.
  let node = schema;
  let guard = 0;
  while (node && node.if && guard++ < 20) {
    const branch = conditionMatches(node.if, values) ? node.then : node.else;
    if (!branch) break;
    out = mergeSchema(out, branch);
    node = branch;
  }

  const discriminator = schema.discriminator && schema.discriminator.propertyName;
  if (discriminator && Array.isArray(schema.oneOf)) {
    const chosen = values ? values[discriminator] : undefined;
    for (const variant of schema.oneOf) {
      const rule = variant.properties && variant.properties[discriminator];
      const label = (rule && rule.const) ?? variant.title;
      if (label === undefined || label !== chosen) continue;
      // Merge the variant WITHOUT its copy of the discriminator property. In a variant
      // the discriminator appears as `{ const: "s3" }` — a MARKER saying which branch
      // this is, not a field definition. Merging it replaced the base's
      // `{ enum: [...] }` with a bare const, so widgetFor() saw no enum, rendered a
      // text input instead of a select, and the user could never switch branch again.
      // The form was stuck on whatever was picked first.
      const { [discriminator]: _marker, ...fields } = variant.properties || {};
      out = mergeSchema(out, { ...variant, properties: fields });
    }
  }
  return out;
}

/** Property names whose value can change the FORM's shape — the ones worth re-rendering on. */
export function driverKeys(schema) {
  const keys = new Set();
  if (!schema || typeof schema !== 'object') return keys;
  Object.keys(schema.dependentSchemas || {}).forEach((k) => keys.add(k));
  Object.keys(schema.dependentRequired || {}).forEach((k) => keys.add(k));
  if (schema.discriminator && schema.discriminator.propertyName) {
    keys.add(schema.discriminator.propertyName);
  }
  let node = schema;
  let guard = 0;
  while (node && node.if && guard++ < 20) {
    Object.keys(node.if.properties || {}).forEach((k) => keys.add(k));
    (node.if.required || []).forEach((k) => keys.add(k));
    node = node.else;
  }
  return keys;
}


// --------------------------------------------------------------------------- //
// ICONS — inline SVG, never emoji.
//
// Path data is VERBATIM from Bootstrap Icons (MIT), 16x16 viewBox. Copied from the
// source files, not hand-transcribed: transcribing a path by eye is how you ship a
// glyph that is subtly wrong and nobody notices for months.
//
// Inlined rather than imported so the kit stays dependency-free — an MCP App is a page
// a third party renders, and a font or icon package there is weight and attack surface.
// Swap in @carbon/icons (32x32) or the full Bootstrap set the same way: paste the path.
//
// Bootstrap Icons: https://icons.getbootstrap.com — MIT.
// --------------------------------------------------------------------------- //
const ICONS = {
  add: '<path fill-rule="evenodd" d="M8 2a.5.5 0 0 1 .5.5v5h5a.5.5 0 0 1 0 1h-5v5a.5.5 0 0 1-1 0v-5h-5a.5.5 0 0 1 0-1h5v-5A.5.5 0 0 1 8 2"/>',
  remove:
    '<path d="M6.5 1h3a.5.5 0 0 1 .5.5v1H6v-1a.5.5 0 0 1 .5-.5M11 2.5v-1A1.5 1.5 0 0 0 9.5 0h-3A1.5 1.5 0 0 0 5 1.5v1H1.5a.5.5 0 0 0 0 1h.538l.853 10.66A2 2 0 0 0 4.885 16h6.23a2 2 0 0 0 1.994-1.84l.853-10.66h.538a.5.5 0 0 0 0-1zm1.958 1-.846 10.58a1 1 0 0 1-.997.92h-6.23a1 1 0 0 1-.997-.92L3.042 3.5zm-7.487 1a.5.5 0 0 1 .528.47l.5 8.5a.5.5 0 0 1-.998.06L5 5.03a.5.5 0 0 1 .47-.53Zm5.058 0a.5.5 0 0 1 .47.53l-.5 8.5a.5.5 0 1 1-.998-.06l.5-8.5a.5.5 0 0 1 .528-.47M8 4.5a.5.5 0 0 1 .5.5v8.5a.5.5 0 0 1-1 0V5a.5.5 0 0 1 .5-.5"/>',
  up: '<path fill-rule="evenodd" d="M8 15a.5.5 0 0 0 .5-.5V2.707l3.146 3.147a.5.5 0 0 0 .708-.708l-4-4a.5.5 0 0 0-.708 0l-4 4a.5.5 0 1 0 .708.708L7.5 2.707V14.5a.5.5 0 0 0 .5.5"/>',
  down: '<path fill-rule="evenodd" d="M8 1a.5.5 0 0 1 .5.5v11.793l3.146-3.147a.5.5 0 0 1 .708.708l-4 4a.5.5 0 0 1-.708 0l-4-4a.5.5 0 0 1 .708-.708L7.5 13.293V1.5A.5.5 0 0 1 8 1"/>',
  date: "<path d=\"M11 6.5a.5.5 0 0 1 .5-.5h1a.5.5 0 0 1 .5.5v1a.5.5 0 0 1-.5.5h-1a.5.5 0 0 1-.5-.5z\"/><path d=\"M3.5 0a.5.5 0 0 1 .5.5V1h8V.5a.5.5 0 0 1 1 0V1h1a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2h1V.5a.5.5 0 0 1 .5-.5M1 4v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V4z\"/>",
  time: "<path d=\"M8 3.5a.5.5 0 0 0-1 0V9a.5.5 0 0 0 .252.434l3.5 2a.5.5 0 0 0 .496-.868L8 8.71z\"/><path d=\"M8 16A8 8 0 1 0 8 0a8 8 0 0 0 0 16m7-8A7 7 0 1 1 1 8a7 7 0 0 1 14 0\"/>",
  email: "<path d=\"M0 4a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2zm2-1a1 1 0 0 0-1 1v.217l7 4.2 7-4.2V4a1 1 0 0 0-1-1zm13 2.383-4.708 2.825L15 11.105zm-.034 6.876-5.64-3.471L8 9.583l-1.326-.795-5.64 3.47A1 1 0 0 0 2 13h12a1 1 0 0 0 .966-.741M1 11.105l4.708-2.897L1 5.383z\"/>",
  url: "<path d=\"M4.715 6.542 3.343 7.914a3 3 0 1 0 4.243 4.243l1.828-1.829A3 3 0 0 0 8.586 5.5L8 6.086a1 1 0 0 0-.154.199 2 2 0 0 1 .861 3.337L6.88 11.45a2 2 0 1 1-2.83-2.83l.793-.792a4 4 0 0 1-.128-1.287z\"/><path d=\"M6.586 4.672A3 3 0 0 0 7.414 9.5l.775-.776a2 2 0 0 1-.896-3.346L9.12 3.55a2 2 0 1 1 2.83 2.83l-.793.792c.112.42.155.855.128 1.287l1.372-1.372a3 3 0 1 0-4.243-4.243z\"/>",
  password: "<path fill-rule=\"evenodd\" d=\"M8 0a4 4 0 0 1 4 4v2.05a2.5 2.5 0 0 1 2 2.45v5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 13.5v-5a2.5 2.5 0 0 1 2-2.45V4a4 4 0 0 1 4-4M4.5 7A1.5 1.5 0 0 0 3 8.5v5A1.5 1.5 0 0 0 4.5 15h7a1.5 1.5 0 0 0 1.5-1.5v-5A1.5 1.5 0 0 0 11.5 7zM8 1a3 3 0 0 0-3 3v2h6V4a3 3 0 0 0-3-3\"/>",
  number: "<path d=\"M8.39 12.648a1 1 0 0 0-.015.18c0 .305.21.508.5.508.266 0 .492-.172.555-.477l.554-2.703h1.204c.421 0 .617-.234.617-.547 0-.312-.188-.53-.617-.53h-.985l.516-2.524h1.265c.43 0 .618-.227.618-.547 0-.313-.188-.524-.618-.524h-1.046l.476-2.304a1 1 0 0 0 .016-.164.51.51 0 0 0-.516-.516.54.54 0 0 0-.539.43l-.523 2.554H7.617l.477-2.304c.008-.04.015-.118.015-.164a.51.51 0 0 0-.523-.516.54.54 0 0 0-.531.43L6.53 5.484H5.414c-.43 0-.617.22-.617.532s.187.539.617.539h.906l-.515 2.523H4.609c-.421 0-.609.219-.609.531s.188.547.61.547h.976l-.516 2.492c-.008.04-.015.125-.015.18 0 .305.21.508.5.508.265 0 .492-.172.554-.477l.555-2.703h2.242zm-1-6.109h2.266l-.515 2.563H6.859l.532-2.563z\"/>",
  text: "<path d=\"M14.5 3a.5.5 0 0 1 .5.5v9a.5.5 0 0 1-.5.5h-13a.5.5 0 0 1-.5-.5v-9a.5.5 0 0 1 .5-.5zm-13-1A1.5 1.5 0 0 0 0 3.5v9A1.5 1.5 0 0 0 1.5 14h13a1.5 1.5 0 0 0 1.5-1.5v-9A1.5 1.5 0 0 0 14.5 2z\"/><path d=\"M3 5.5a.5.5 0 0 1 .5-.5h9a.5.5 0 0 1 0 1h-9a.5.5 0 0 1-.5-.5M3 8a.5.5 0 0 1 .5-.5h9a.5.5 0 0 1 0 1h-9A.5.5 0 0 1 3 8m0 2.5a.5.5 0 0 1 .5-.5h6a.5.5 0 0 1 0 1h-6a.5.5 0 0 1-.5-.5\"/>",
  list: "<path fill-rule=\"evenodd\" d=\"M5 11.5a.5.5 0 0 1 .5-.5h9a.5.5 0 0 1 0 1h-9a.5.5 0 0 1-.5-.5m0-4a.5.5 0 0 1 .5-.5h9a.5.5 0 0 1 0 1h-9a.5.5 0 0 1-.5-.5m0-4a.5.5 0 0 1 .5-.5h9a.5.5 0 0 1 0 1h-9a.5.5 0 0 1-.5-.5m-3 1a1 1 0 1 0 0-2 1 1 0 0 0 0 2m0 4a1 1 0 1 0 0-2 1 1 0 0 0 0 2m0 4a1 1 0 1 0 0-2 1 1 0 0 0 0 2\"/>",
};

// Which affordance icon a widget earns. The point is recognition BEFORE reading: a
// calendar beside a date says "pick a day" faster than the label does, and a generated
// form needs that more than a hand-built one, because nobody wrote its microcopy.
//
// Only widgets with a genuinely distinctive shape get one. A plain string does not —
// an icon on every field is noise, and noise costs the icons that matter their meaning.
const AFFORDANCE_BY_WIDGET = {
  // NO date/time entries: native <input type="date"|"time"> already render their own
  // picker glyph, so an icon beside the label duplicates it. Duplicating a native
  // affordance is the noise this map exists to avoid.
  email: 'email',
  uri: 'url',
  url: 'url',
  password: 'password',
  number: 'number',
  textarea: 'text',
  list: 'list',
};

/** A decorative glyph for a label. aria-hidden: the label already names the field, so
 *  announcing the icon too would just repeat it. */
function affordanceIcon(widget) {
  const name = AFFORDANCE_BY_WIDGET[widget];
  if (!name || !ICONS[name]) return null;
  const span = document.createElement('span');
  span.className = 'affordance';
  span.innerHTML = `<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden="true">${ICONS[name]}</svg>`;
  return span;
}

/** An icon button. The label is REQUIRED: an icon-only control with no accessible name
 *  is invisible to a screen reader, which is the most common accessibility defect in
 *  exactly this kind of row editor. */
function iconButton(name, label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'icon-btn';
  b.setAttribute('aria-label', label);
  b.title = label;
  b.innerHTML = `<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">${ICONS[name]}</svg>`;
  b.addEventListener('click', onClick);
  return b;
}

const STYLE = `
  :host { display: block; font-family: var(--app-font, system-ui); color: var(--app-text, #132024); }
  .field { display: flex; flex-direction: column; gap: 0.3rem; margin-bottom: 0.9rem; }
  .checkrow { display: flex; align-items: center; gap: .45rem; }
  .checkrow input[type="checkbox"] { flex: 0 0 auto; margin: 0; }
  .checkrow label { font-weight: 500; cursor: pointer; }
  .field-inline .desc { margin-left: 1.35rem; }
  label { font-size: 0.78rem; font-weight: 600; display: inline-flex; align-items: center; gap: .3rem; }
  .affordance { display: inline-flex; align-items: center; color: var(--app-muted, #52676f); line-height: 0; }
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
  .icon-btn { display: inline-flex; align-items: center; justify-content: center;
    padding: .25rem .35rem; line-height: 0; color: var(--app-muted, #52676f); }
  .icon-btn:hover { color: var(--app-text, #132024); border-color: var(--app-accent, #2d83a8); }
  .items { display: flex; flex-direction: column; gap: .4rem; }
  .item { display: flex; gap: .35rem; align-items: flex-start; }
  .item > :first-child { flex: 1 1 auto; min-width: 0; }
  .item-actions { display: flex; gap: .15rem; flex: 0 0 auto; }
  .add-row { margin-top: .35rem; display: inline-flex; align-items: center; gap: .35rem; }
  .empty-list { font-size: .76rem; color: var(--app-muted, #52676f); font-style: italic; }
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
    // The RESOLVED schema, not the raw one: fields added by if/then, dependentSchemas
    // or a discriminator exist in the DOM but not in `this._schema.properties`, so
    // reading the raw schema silently dropped exactly the values the user just filled
    // in — the form looked right and submitted less than it showed.
    const resolved = resolveSchema(this._schema, this._value) || {};
    const props = resolved.properties || {};
    for (const key of Object.keys(props)) {
      const el = this.shadowRoot.querySelector(`[data-key="${CSS.escape(key)}"]`);
      if (!el) continue;
      const node = props[key];
      const widget = widgetFor(node);
      if (widget === 'fieldset') {
        // A nested <schema-form>; its own getter returns the sub-object. Handled
        // explicitly rather than falling through to the string branch, which happened
        // to work and would have broken the moment the branch order changed.
        const nested = el.value;
        if (nested && Object.keys(nested).length) out[key] = nested;
      } else if (widget === 'checkbox') out[key] = !!el.checked;
      else if (widget === 'number') out[key] = el.value === '' ? undefined : Number(el.value);
      else if (widget === 'list') {
        const rows = Array.from(el.querySelectorAll('.item > .item-input'));
        const vals = rows
          .map((r) => (r.tagName === 'SCHEMA-FORM' ? r.value : r.value))
          .filter((v) => (typeof v === 'object' ? v && Object.keys(v).length : String(v).trim() !== ''));
        out[key] = vals;
      } else out[key] = el.value === '' ? undefined : el.value;
      if (out[key] === undefined) delete out[key];
    }
    return out;
  }

  /** Values as they stand right now, used to resolve conditionals BEFORE re-rendering.
   *  Falls back to the seeded `value` on first paint, when no controls exist yet. */
  _liveValues() {
    if (!this.shadowRoot || !this.shadowRoot.querySelector('[data-key]')) return this._value;
    return { ...this._value, ...this.value };
  }

  connectedCallback() {
    this.render();
  }

  _control(key, node, required) {
    const widget = widgetFor(node);
    const wrap = document.createElement('div');
    wrap.className = 'field';

    const label = document.createElement('label');
    label.setAttribute('for', `f-${key}`);
    const glyph = affordanceIcon(widget);
    if (glyph) label.append(glyph);
    label.append(document.createTextNode(labelFor(key, node)));
    // A boolean reads as "[x] Thing", not as a caption above a lone tick-box. Flip the
    // field to a row and put the control first.
    if (widget === 'checkbox') wrap.classList.add('field-inline');
    if (required) {
      const star = document.createElement('span');
      star.className = 'req';
      star.textContent = '*';
      star.setAttribute('aria-label', 'required');
      label.append(star);
    }
    if (widget !== 'checkbox') wrap.append(label);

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
      // A repeatable row editor, not a newline-delimited textarea. The textarea was
      // quicker to build and wrong in three ways: it cannot hold anything but strings,
      // it silently mangles a value that contains a newline, and it gives no way to
      // reorder — which for an ordered array is data, not decoration.
      return this._listControl(key, node, required, label);
    } else if (widget === 'fieldset') {
      // Nested object: recurse rather than flattening. Flattening loses the shape the
      // server expects and there is no honest way to guess it back.
      const fs = document.createElement('fieldset');
      const lg = document.createElement('legend');
      lg.textContent = labelFor(key, node);
      const inner = document.createElement('schema-form');
      inner.dataset.key = key;
      inner.dataset.nested = '1';
      // Seed the nested form BEFORE its schema, so its first paint already has the
      // values. Passing only the schema silently dropped every nested initial value —
      // the form looked correct and quietly discarded half the data it was given.
      const seeded = this._value[key];
      if (seeded && typeof seeded === 'object') inner.value = seeded;
      inner.schema = node;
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
      // <input type="color"> ignores pattern/maxLength and REQUIRES a valid #rrggbb
      // value; an empty string silently becomes #000000, which would submit black for
      // a field the user never touched.
      if (el.type === 'color') {
        if (!el.value) el.value = typeof node.default === 'string' ? node.default : '#000000';
      } else {
        if (node.pattern) el.pattern = node.pattern;
        if (node.maxLength != null) el.maxLength = Number(node.maxLength);
      }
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
    // Re-render only when a field that can change the form's SHAPE changes. Doing it on
    // every input would rebuild the DOM mid-typing and steal focus, which is worse than
    // not supporting conditionals at all.
    //
    // This block went MISSING once: an edit targeted the wrong indentation, matched
    // nothing, and reported success. `_drivers` was computed and never read, so the
    // conditional gallery entries rendered a static first branch and nothing moved.
    if (this._drivers && this._drivers.has(key)) {
      const onDriverChange = () => {
        this._value = { ...this._value, ...this.value };
        this.render();
      };
      el.addEventListener('change', onDriverChange);
      // A checkbox fires `change` reliably; a <select> does too. `input` is added for
      // engines that report a select change only via input.
      if (el.tagName === 'SELECT') el.addEventListener('input', onDriverChange);
    }

    if (widget === 'checkbox') {
      const row = document.createElement('div');
      row.className = 'checkrow';
      row.append(el, label);
      wrap.append(row);
    } else {
      wrap.append(el);
    }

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

  /** Repeatable rows for an array. Handles arrays of scalars AND of objects: an object
   *  item recurses into a nested <schema-form>, so a list of addresses works the same
   *  way a list of tags does. */
  _listControl(key, node, required, label) {
    const wrap = document.createElement('div');
    wrap.className = 'field';
    wrap.append(label);

    const items = document.createElement('div');
    items.className = 'items';
    items.dataset.key = key;
    items.dataset.list = '1';
    wrap.append(items);

    const itemSchema = (node && node.items) || { type: 'string' };
    const isObjectItem = widgetFor(itemSchema) === 'fieldset';

    const empty = document.createElement('p');
    empty.className = 'empty-list';
    empty.textContent = 'None yet.';

    const syncEmpty = () => {
      const has = items.querySelector('.item');
      if (has && empty.parentNode) empty.remove();
      if (!has && !empty.parentNode) items.append(empty);
    };

    const addRow = (value) => {
      const row = document.createElement('div');
      row.className = 'item';

      let control;
      if (isObjectItem) {
        control = document.createElement('schema-form');
        control.dataset.nested = '1';
        if (value && typeof value === 'object') control.value = value;
        control.schema = itemSchema;
      } else {
        control = document.createElement('input');
        control.type = HTML_INPUT_BY_FORMAT[widgetFor(itemSchema)] || 'text';
        if (value !== undefined && value !== null) control.value = String(value);
      }
      control.classList.add('item-input');
      row.append(control);

      const actions = document.createElement('div');
      actions.className = 'item-actions';
      // Reordering is only offered when order is meaningful. For a set-like array it
      // would be a control that changes nothing the server reads.
      if (node.uniqueItems !== true) {
        actions.append(
          iconButton('up', `Move ${labelFor(key, node)} item up`, () => {
            const prev = row.previousElementSibling;
            if (prev && prev.classList.contains('item')) items.insertBefore(row, prev);
          }),
          iconButton('down', `Move ${labelFor(key, node)} item down`, () => {
            const next = row.nextElementSibling;
            if (next && next.classList.contains('item')) items.insertBefore(next, row);
          }),
        );
      }
      actions.append(
        iconButton('remove', `Remove ${labelFor(key, node)} item`, () => {
          row.remove();
          syncEmpty();
        }),
      );
      row.append(actions);
      items.append(row);
      syncEmpty();
      return control;
    };

    const seeded = this._value[key];
    if (Array.isArray(seeded) && seeded.length) seeded.forEach(addRow);
    syncEmpty();

    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'add-row';
    add.innerHTML =
      `<svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor" aria-hidden="true">${ICONS.add}</svg>`;
    add.append(document.createTextNode(` Add ${labelFor(key, node).toLowerCase()}`));
    add.addEventListener('click', () => {
      const c = addRow(isObjectItem ? {} : '');
      if (c && c.focus) c.focus();
    });
    wrap.append(add);

    if (node.description) {
      const d = document.createElement('div');
      d.className = 'desc';
      d.textContent = node.description;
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

    // Resolve conditionals against what is currently entered, so a driver field can
    // reveal, hide, or require other fields.
    const schema = resolveSchema(this._schema, this._liveValues());
    if (!schema || !schema.properties) {
      const p = document.createElement('p');
      p.className = 'desc';
      p.textContent = 'No input schema — nothing to fill in.';
      root.append(p);
      return;
    }

    this._drivers = driverKeys(this._schema);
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
