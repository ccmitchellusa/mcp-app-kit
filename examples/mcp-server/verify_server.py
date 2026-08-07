import asyncio
import sys
from pathlib import Path
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

# Resolve relative to THIS file so it runs anywhere -- an absolute path baked in from a
# developer machine is the bug that broke a sibling project's fresh clone.
ROOT = str(Path(__file__).resolve().parent)

async def main():
    params = StdioServerParameters(
        command="uv", args=["run","--project",ROOT,"python",f"{ROOT}/server.py"])
    async with stdio_client(params) as (r, w):
        async with ClientSession(r, w) as s:
            await s.initialize()
            tools = await s.list_tools()
            t = tools.tools[0]
            meta = (getattr(t, "meta", None) or {})
            ui = meta.get("ui", {})
            print(f"  tool          : {t.name}")
            print(f"  inputSchema   : {sorted((t.input_schema or {}).get('properties', {}))}")
            print(f"  resourceUri   : {ui.get('resourceUri')}")
            print(f"  visibility    : {ui.get('visibility')}")
            print(f"  csp resources : {ui.get('csp', {}).get('resourceDomains')}")
            res = await s.list_resources()
            print(f"  resources     : {[str(x.uri) for x in res.resources]}")
            got = await s.read_resource(res.resources[0].uri)
            html = got.contents[0].text
            print(f"  app html      : {len(html)} bytes, mime={got.contents[0].mime_type}")
            print(f"  leaflet in it : {'leaflet.js' in html}")
            out = await s.call_tool("show_location", {"place": "reykjavik"})
            print(f"  structured    : {out.structured_content}")
            # Assert, do not just print: a script that prints and exits 0 is not a check.
            assert ui.get("resourceUri") == "ui://map-demo/location", (
                "the tool must declare its view ON THE WIRE, not only in your registry"
            )
            assert "https://unpkg.com" in (ui.get("csp", {}).get("resourceDomains") or []), (
                "CSP must allow Leaflet, or the host applies default-src 'none' and the map is blank"
            )
            assert "leaflet.js" in html, "the app must actually load Leaflet"
            assert out.structured_content, (
                "structuredContent must reach the view -- return a MODEL, not a dict"
            )
            print("\n  all assertions passed")
    # Assert, do not just print: a script that prints and exits 0 is not a check.
    assert ui.get("resourceUri") == "ui://map-demo/location", "tool must declare its view ON THE WIRE"
    assert "https://unpkg.com" in (ui.get("csp", {}).get("resourceDomains") or []), "CSP must allow Leaflet"
    assert "leaflet.js" in html, "the app must actually load Leaflet"
    assert out.structured_content, "structuredContent must reach the view (return a MODEL, not a dict)"

asyncio.run(main())
