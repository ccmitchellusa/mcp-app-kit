# Extraction notes — what is proven, what is adapted, what is new

Honest provenance for every piece, so you know which parts have been run in production
and which are this kit's own invention. That distinction is the difference between
adopting something and discovering it.

The source system is a mature multi-surface app (web UI + MCP + CLI over a shared
backend) with ~258 web components and ~667 MCP tools. Nothing proprietary is carried
over: no names, no domain vocabulary, no business logic. What transfers is *shape* and,
more valuably, *the list of things that went wrong*.

## Provenance table

| piece | status | notes |
|---|---|---|
| `client-bridge.js` | **adapted from production code** | Written against the spec's reference implementation, hardened. Sender validation and the standalone (`isEmbedded`) path both came from review, not first draft. |
| `theme.css` two-layer scheme | **proven, incl. its failure** | The host-first indirection is the extension's design. The polarity bug below is a real measured incident. |
| Shell template + allowlist | **proven** | Including the silent-404 failure mode. |
| Component ↔ surface sharing | **proven at scale** | The single strongest idea here: one element, two surfaces, no adapter. |
| **JSON-Schema form engine** | **NEW — no prior art** | See the correction below. This is the piece to prototype first and trust least. |
| Guards (`docs/guards.md`) | **proven** | Each guard exists because its absence cost something. |

## Correction to the brief

The request mentioned extracting "JSONSchema-dynamically rendered forms — I think we have
these in some places". **The source system does not have them.** Verified by search rather
than assumed:

- no component consumes a JSON Schema to build a form
- no component reads a tool's `inputSchema`

What exists instead is a **field-kind config** engine: the server sends a list of fields
with declared kinds — `textarea`, `select`, `date_range`, `money`, `url`, `phone`,
`email`, `image_ref`, `list_groups`, `contact_block`, `input` — and the component switches
on the kind. Roughly 600 lines. Genuinely useful, and its *rendering vocabulary* is the
best part to carry over. But it is not schema-driven; the server decides the widget.

**This matters, and it is good news for you.** In a system whose tools front OpenAPI, the
schemas already exist and are already published — as OpenAPI parameters, and again as the
tool's `inputSchema`. So a JSON-Schema-driven renderer is both *more* useful there than in
the source system and *not something that can be lifted*. It has to be built.

The recommended shape: a mapping layer from JSON Schema to the proven field-kind
vocabulary, so the widget set is inherited even though the driver is new.

```
JSON Schema                       -> field kind
"type":"string"                   -> input
"type":"string","format":"email"  -> email
"type":"string","format":"uri"    -> url
"type":"string", maxLength>200    -> textarea
"enum":[…]                        -> select
"type":"number"                   -> input[number]  (money if format hints currency)
"type":"array","items":{…}        -> list_groups
"type":"object"                   -> nested fieldset
```

`format` is where JSON Schema is richest and most under-used; lean on it.

## Measured failures worth inheriting

These cost real time in the source system. Each is cheap to avoid if you know about it.

**Theme polarity.** A shell defined ~12 CSS variables; the components read **99**. The
other 87 fell through to hardcoded fallbacks chosen for a *dark* theme, painted onto a
*light* shell. Measured contrast: **1.19:1**, where WCAG AA wants 4.5:1 and 1.0 is
invisible. It survived the entire life of the feature because no test renders an app and
no host could display one — it was found by pointing a browser at one for the first time.
→ guard: every variable a component reads must be defined by the shell.

**Silent 404 on a served module.** A component not in the serving allowlist returns 404
and the app renders blank, with no error anywhere. Identical in appearance to a broken
app. → guard: every referenced module is allowlisted and present.

**Tooltips that do not exist.** Metadata was attached to `<option title="…">`. Browsers do
not render tooltips on `<option>` elements, so across a 1000-entry list every attribute
was present in the DOM and invisible on screen. Users selected items one at a time to
discover what they were. → if it matters, it goes in the label.

**Clone paths that drop state.** A presentation-only view rebuilt a container as a bare
class string, discarding the runtime classes the styling was scoped to. The preview
rendered in a style the product does not use. Another clone path in the same file did it
correctly. → when you clone a styled surface, copy its `className` and custom properties,
and test the two paths render identically.

**Partial host theming straddles the polarity line.** A host may send only *some* theme
variables — 4 of 11 is realistic. If your unsupplied fallbacks live in a
`@media (prefers-color-scheme)` block, they resolve against the **OS** while the supplied
ones carry the **host's**. A light host on a dark OS then yields a light page with dark
card surfaces under dark text: mixed polarity, unreadable, nothing errors.
→ use `light-dark()` for every fallback and set `color-scheme` from `hostContext.theme`.
Both polarities then live in the value and the host decides which applies. This is what
the spec's own example values do (`light-dark(#ffffff, #171717)`), which is the tell.

**Exit codes that mean nothing.** A CLI returning 0 for both success and an invented flag
was used as a success check. Any "did it work" test must observe the *effect*, not the
status. This one recurs endlessly; assume it applies to whatever you are checking.

## What NOT to carry over

- **Domain vocabulary.** Rename everything. A leaked prefix in a CSS variable is a
  licensing and branding problem later, and it is free to avoid now.
- **The 258-component library.** Take the pattern, not the inventory.
- **The field-kind config engine wholesale.** Take its widget vocabulary; the config
  format is coupled to a server that decides widgets, which is the wrong direction when
  you already have schemas.

## Licensing

- **Web Awesome** — `@awesome.me/webawesome` 3.7.0, **MIT** (verified in the installed
  package, not assumed from the marketing site). Safe to depend on or vendor with its
  notice. Nothing in this kit requires it.
- **The kit itself** — MIT, no third-party code carried in. `client-bridge.js` is an
  independent implementation of a published protocol, informed by the spec's own
  reference snippet.
- **The book sections** cited in `architecture.md` are used with permission from the
  author, Chris Mitchell. Cited, not reproduced.
