# Map demo — a real MCP server

A stdio MCP server with one UI-enabled tool: show a lat/lon on a Leaflet map. The
smallest COMPLETE example — a tool, a `ui://` resource, the declaration that binds them,
and the CSP that lets the view load a third-party map.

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

Then ask for a location: *"show me Reykjavik on a map"*.

Remove it with `claude mcp remove map-demo`.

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
