# MCP App Kit

Build **MCP Apps** (SEP-1865 / `ext-apps`) from web components you already share with your
web UI. One component, two surfaces, no adapter layer.

Aimed at a system whose **MCP tools front OpenAPI endpoints** — where every input already
has a published JSON Schema, and a form can therefore be generated rather than written.

```
src/client-bridge.js   the app is an MCP client: handshake, tool-result, tool call-back, theme
src/theme.css          host --color-* first, your palette as fallback — one definition
src/schema-form.js     <schema-form> renders a form from any JSON Schema
server/shell.py        the ui:// HTML wrapper, theme injected, component mounted
examples/thing-panel.js  a component that knows nothing about MCP (the point)
```

Four files you own. Not a framework, not a component library.

## The idea in one screen

```js
// your web UI
el.data = await (await fetch('/api/things')).json();

// an MCP App — same element, same property
bridge.onToolResult((r) => { el.data = r.structuredContent });
```

The component never learns which surface it is on. If it needs to, something is in the
wrong layer.

**Building with an agent?** Read [`AGENTS.md`](AGENTS.md) — operating instructions,
non-negotiable rules, and step-by-step recipes.

```bash
npm run verify         # 5 guards + 14 unit tests, no dependencies needed
npm run test:browser   # 12 Playwright tests — the half that catches VISUAL defects
npm run serve          # then look at the gallery and the fake host yourself
```

A **real MCP server** lives in [`examples/mcp-server/`](examples/mcp-server/) — stdio,
one UI-enabled tool, a Leaflet map view, and the CSP declaration without which the map
is a blank grey box.

## Start here

1. **[docs/architecture.md](docs/architecture.md)** — the four layers, and why the bridge
   is not "the host injects your data" (the app runs an MCP *client*, bidirectionally).
2. **[docs/extraction-notes.md](docs/extraction-notes.md)** — what is proven in production,
   what is adapted, and the one piece that is **new and unproven**. Read before trusting
   anything here.
3. **[docs/guards.md](docs/guards.md)** — five static checks, and why each exists.
   They are **runnable**: `node scripts/check.mjs`. Prose was not enough — this kit
   broke two of its own documented rules while being written.

## Two things that will bite you

**The bridge must validate its sender.** `window.addEventListener('message')` fires for
*any* window that can reach yours. Without `event.source !== window.parent`, a hostile
frame can forge a `tool-result` and your app will present fabricated data inside your own
chrome. One line, highest severity in the kit.

**You cannot see an MCP App from a terminal.** A blank, unstyled, or broken app is
indistinguishable from a working one, and no test tells you which you have. Render it and
look — [`mcp-app-viewer`]([https://github.com/ccmitchellusa/mcp-app-viewer) is a sibling project for exactly this. Building
it surfaced four production defects in a mature app in a day, none of which any test could
have caught, because none were about behaviour.

## Try it in 30 seconds

```bash
python3 -m http.server 8799
open http://127.0.0.1:8799/examples/end-to-end/fake-host.html
```

A fake host that drives a real app over `postMessage` exactly as a real one would — no MCP
client needed. Four buttons, each exercising a failure this kit has actually seen:

| button | what it proves |
|---|---|
| `tool-result` | the data channel works and the component renders it |
| `…with zero items` | empty renders **"Nothing to show"**, not a blank pane |
| `host-context-changed -> dark` | the app adopts the *host's* theme, not its own |
| `-> system (host declares none)` | control returns to the **OS**, rather than sticking on whatever the host last said |
| **Forge a tool-result** | the bridge **ignores** it. If the app updates, any frame that can reach it can put fabricated data in your chrome. |

That last one is the test worth running first.

And the server side:

```bash
python3 examples/end-to-end/server_example.py
```

Prints the three artefacts a host consumes — tool descriptor (note
`_meta.ui.resourceUri`), the `ui://` resource, and a tool result with both
`structuredContent` and the text fallback — so you can diff them against what your
server emits.

## Status

Extracted from a production multi-surface system (~258 components, ~667 MCP tools). The
bridge, theme scheme, shell, and guards are adapted from code that runs. **`schema-form.js`
is new** — its widget vocabulary comes from a proven server-driven form engine, but
schema-first is an inversion of that design and has no prior art behind it. Prototype it
against your real schemas before committing to it.

Licensed MIT. No third-party code is carried in.
[Web Awesome](https://webawesome.com/) (MIT, verified) is a reasonable component base but
nothing here requires it.

Patterns cited from *Patterns for Agentic Workflow Systems* by Chris Mitchell, used with
permission — see [docs/architecture.md](docs/architecture.md#attribution).
