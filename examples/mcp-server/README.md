# Map demo — a real MCP server

A stdio MCP server with one UI-enabled tool: show one location, or several, on a Leaflet
map. The smallest COMPLETE example — a tool, a `ui://` resource, the declaration that
binds them, and the CSP that lets the view load a third-party map.

## Run it

```bash
uv run --project examples/mcp-server python examples/mcp-server/verify_server.py
```

That drives the server over real stdio and asserts what a host would see. It is also
what CI runs.

## Register it with a host

Paths must be ABSOLUTE — the host launches the server from its own working directory,
not yours. Generate the exact line rather than editing a placeholder by hand:

```bash
K="$(cd "$(dirname "$0")/../.." && pwd)"   # or just: K=/path/to/mcp-app-kit
echo "claude mcp add map-demo -- uv run --project $K/examples/mcp-server python $K/examples/mcp-server/server.py"
```

Or from the repo root:

```bash
K=$PWD
claude mcp add map-demo -- uv run --project "$K/examples/mcp-server" python "$K/examples/mcp-server/server.py"
```

**No trailing comma or full stop.** Everything after `--` is the command and its
arguments verbatim, so a stray character becomes part of the file path and the server
fails to start with an error that points at Python rather than at the typo.

Then ask for a location: *"show me Reykjavik on a map"* — or for several at once:
*"show me Tokyo, London and Sydney"*.

Remove it with `claude mcp remove map-demo`.

## One pin or many

`show_location` takes `place` (one known name), `places` (a list of them), or an explicit
`latitude`/`longitude`. With several, the view fits them all and **ignores `zoom`**.

The payload widened ADDITIVELY, which is the part worth copying. `markers` was added
alongside the existing `latitude`/`longitude`/`label`, and those keep carrying the FIRST
marker rather than going empty. So a host, a model, or an older view that has never heard
of `markers` still reads a valid location instead of a record with no coordinates in it.

Three traps, each of which shipped here before being caught by running the thing:

- **An empty list is not a list.** `markers` defaults to `[]`, so it is present on *every*
  single-location result. A view that branches on `Array.isArray(markers)` alone takes
  that path, plots nothing, and sits on "Waiting for a location…" forever with perfectly
  healthy data on the wire. Test the length, not the type.
- **A default can destroy a fitted extent.** `zoom` defaults to 13 and rides along with
  multi-location results. Applying it after `fitBounds` rendered five continents as a
  street-level view of empty ocean — every pin off screen, and a caption underneath
  reading "5 locations: Tokyo, London, Sydney, New York, Reykjavik", entirely correct.
  That is the failure this kit exists to make impossible: it looked like it worked.
- **`list[Model]` needs `model_rebuild()`.** With `from __future__ import annotations`
  every annotation is a string, and nothing resolves the forward reference before
  `add_tool()` asks for the output schema. The server dies at import with a pydantic
  error that names neither the tool nor the import. Declaring `Marker` above `Location`
  does not fix it; the explicit rebuild does.

## The app talks BACK

The half most demos skip. A view that only receives is a picture; an MCP App can push
to its host, and this one does two ways:

- **Drag the map.** `moveend` fires `bridge.updateModelContext(...)`, which tells the
  model where the user is now looking. The agent cannot see the screen, so this is the
  only way it can know.
- **"Ask the agent about this spot".** `bridge.callTool('show_location', ...)` asks the
  HOST to run the tool. The app never touches the MCP server itself -- that is the
  security model, not an inconvenience.

**The trap is the echo.** Leaflet fires `moveend` for its own `setView` too, so the
naive version reports the host's move straight back as if the user made it. On a host
that reacts to context updates, that is an infinite loop. Two guards are needed, not
one: a flag around the programmatic call catches the synchronous fire, and comparing
against the last host-supplied view catches an animated one that lands after the flag
clears.

A host that cannot honour a call must REFUSE it. `client-bridge.js` puts no timeout on
`sendRequest`, so a host that stays silent leaves the app awaiting a promise that never
settles -- a dead button with no error anywhere.

## The three things people miss

**1. `_meta.ui.resourceUri` must be on the WIRE.** A binding that exists only in your own
registry is invisible to a host. That is how 64 apps went unreachable in the system this
kit was extracted from — the tools and the views both existed and nothing connected them
where anyone could see.

**2. `_meta.ui.csp` — or the map is a blank grey box.** Omit it and the spec REQUIRES the
host to apply `default-src 'none'`, so Leaflet from unpkg and tiles from OpenStreetMap are
both blocked. Nothing errors in a way you will notice.

```python
"csp": {
    "resourceDomains": ["https://unpkg.com", "https://*.tile.openstreetmap.org"],
    "connectDomains": [],
}
```

**3. Return a MODEL, not a `dict`.** MCP SDK v2 derives a tool's output schema from its
return annotation and emits `structuredContent` only when there is one. Annotated `-> dict`,
the tool works, the text fallback appears, and the view receives **nothing** — an app stuck
on "waiting for data" forever. Verified the hard way: the first draft of `server.py`
returned a dict and `structured_content` came back `None` over real stdio.

## Written against the installed SDK, not the docs

`server.py` targets **mcp 2.x** (`MCPServer`, `add_tool()`, `run("stdio")`). The v1
decorator API (`@server.list_tools()`) does not exist there. The first draft used it and
died with `Connection closed`, which tells you nothing. If your SDK differs, introspect it
rather than trusting any example — including this one.
