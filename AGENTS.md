# AGENTS.md — operating instructions

For an AI agent building MCP Apps with this kit. `README.md` argues; this instructs.

## Verify before you report

```bash
node scripts/check.mjs            # 5 guards — must exit 0
node test/schema-form.test.mjs    # 14 tests — must exit 0
python3 -m http.server 8799       # then LOOK at the two pages below
```

**Guards and tests are necessary and not sufficient.** Every defect found in this kit
during its first day was **visual or silent**, and none would have failed a test:

- a light-themed harness wrapping a dark app
- a missing `<meta charset>`, so every non-ASCII character rendered as mojibake
- a re-render listener absent from the file for an hour, while every pure test passed
- a forgery test that reported PASS when it had never sent anything, then FAIL when the
  code was correct

So after any UI change, open and **look**:

- `http://127.0.0.1:8799/examples/end-to-end/fake-host.html` — drives a real app over
  `postMessage`; click **Forge** and confirm it logs **PASS**
- `http://127.0.0.1:8799/examples/schemas/gallery.html` — 12 schemas, every widget

If you cannot look at it, say so. Do not report a UI change as working on the strength
of a passing test.

## Rules that are not negotiable

1. **The bridge validates `event.source`.** `guard3` enforces it. Without it any window
   that can reach the iframe can forge a `tool-result` and put fabricated data in the
   app's own chrome.
2. **Inline SVG, never emoji.** Copy path data **verbatim** from a source file. Do not
   transcribe by eye — that is how a subtly wrong glyph ships and nobody notices.
   Bootstrap Icons (MIT) 16x16, or Carbon 32x32.
3. **Every icon-only control needs an `aria-label`.** An unnamed icon button is the most
   common accessibility defect in row editors, which is most of this kit's UI.
4. **Theme fallbacks use `light-dark()`, never a `prefers-color-scheme` media query.**
   A host may send only some variables; a media query resolves the rest against the OS
   and you get a mixed-polarity palette that renders and cannot be read. See
   `docs/extraction-notes.md`.
5. **New served module -> add it to `ALLOWED_MODULES` in `server/shell.py`.** Otherwise
   it 404s and the app renders blank with no error. `guard2` enforces it.
6. **No dependencies.** An MCP App is a page a third party renders. Everything here is
   plain JS with no build step; keep it that way.

## Recipe: add a new MCP App

1. **Component** in `examples/` (or your own directory). Plain custom element, shadow
   DOM, exposing a `data` property. It must know **nothing** about MCP — if it needs to,
   the logic belongs in the shell or the bridge.
2. **Empty state must distinguish "no data" from "not yet".** `Waiting for data…` before
   the first result, `Nothing to show.` after an empty one. Rendering blank for both is
   the single most repeated defect in this problem space.
3. **Serve it**: add the filename to `ALLOWED_MODULES` in `server/shell.py`.
4. **Shell**: `render_app_shell(component=…, title=…, module_url=…, resource_uri="ui://…")`.
5. **Declare it on the tool**: `_meta.ui.resourceUri` must be on the tool descriptor
   **as it goes over the wire**. A binding that exists only in your own registry is
   invisible to a host — that is how 64 apps went unreachable in the source system.
6. **Return both halves**: `structuredContent` for the view, and `content` text as the
   fallback for hosts without the extension. Write the text to be *read*; a JSON dump
   satisfies the spec and helps nobody.
7. **Run the guards, then look at it.**

## Recipe: render a form from a tool's schema

```js
const form = document.createElement('schema-form');
form.value = existingValues;   // BEFORE schema, so the first paint has them
form.schema = tool.inputSchema;
form.addEventListener('submit-values', (e) => bridge.callTool(tool.name, e.detail));
```

Order matters in line 2: setting `schema` first paints an empty form, and any
conditional resolves against `{}` instead of the seeded values.

To call a tool from an app, that tool's `_meta.ui.visibility` must include `"app"` — a
host MUST reject the call otherwise. Default-deny; opt in per tool with a reason.

## Where to change what

| you want to change | file |
|---|---|
| how a schema maps to a control | `widgetFor()` in `src/schema-form.js` |
| how one field drives another | `resolveSchema()` / `driverKeys()`, same file |
| colours, spacing, radius | `src/theme.css` — **one definition**, shared with your web UI |
| host handshake, tool results, tool call-back | `src/client-bridge.js` |
| the `ui://` HTML wrapper | `server/shell.py` |
| an icon | `ICONS` in `src/schema-form.js` — verbatim paths only |

## Trust levels — read before relying on something

`docs/extraction-notes.md` has the full table. In short:

- `client-bridge.js`, `theme.css`, `server/shell.py`, the guards — **adapted from
  production code**, including the failures that produced them.
- `schema-form.js` — **new, no prior art.** Its widget vocabulary is proven; being
  schema-driven is not. Prototype against your real schemas before committing to it.

## Reporting

State what you verified and how. "Guards pass, tests pass, rendered the gallery and the
conditional sections switch" is a report. "Done" is not. If you changed UI and could not
look at it, say that plainly — an unqualified success claim that a human then disproves
in ten seconds costs more than the admission would have.
