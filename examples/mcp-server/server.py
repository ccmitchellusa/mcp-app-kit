#!/usr/bin/env python3
"""A real stdio MCP server exposing ONE UI-enabled tool: show a lat/lon on a map.

Run it:

    uv run --project examples/mcp-server python examples/mcp-server/server.py

Register it with a host (Claude Code):

    claude mcp add map-demo -- uv run --project /ABS/PATH/examples/mcp-server \\
        python /ABS/PATH/examples/mcp-server/server.py

This is the smallest COMPLETE example: a tool, a `ui://` resource, the declaration that
binds them, and the CSP that lets the view load a third-party map. Everything the fake
host simulates, done for real.

THE PART PEOPLE MISS
--------------------
`_meta.ui.csp`. If you omit it, the spec REQUIRES the host to apply

    default-src 'none'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; …

so Leaflet from unpkg and tiles from OpenStreetMap are both blocked and you get a blank
grey box. Nothing errors in a way you will see. Declaring the origins your view needs is
not optional polish — it is the difference between a map and a mystery.
"""

from __future__ import annotations

from pathlib import Path

from mcp.server import MCPServer
from pydantic import BaseModel, Field

APP_URI = "ui://map-demo/location"
MCP_APP_MEDIA_TYPE = "text/html;profile=mcp-app"
APP_HTML = (Path(__file__).parent / "map_app.html").read_text(encoding="utf-8")

# MCP SDK v2 (mcp 2.x). The v1 decorator API (@server.list_tools() and friends) does not
# exist here; v2 registers with add_tool()/@resource and runs with run("stdio").
# Written against the INSTALLED package by introspection, not from documentation — the
# first draft of this file used the v1 API and died on startup with "Connection closed",
# which tells you nothing about why.
server = MCPServer("map-demo")

# A few places so the tool is usable without geocoding. A real server would call a
# geocoder here; the point of the demo is the UI wiring, not the lookup.
PLACES = {
    "san francisco": (37.7749, -122.4194),
    "new york": (40.7128, -74.0060),
    "london": (51.5074, -0.1278),
    "tokyo": (35.6762, 139.6503),
    "sydney": (-33.8688, 151.2093),
    "reykjavik": (64.1466, -21.9426),
}


@server.resource(
    APP_URI,
    name="Location map",
    description="Leaflet map view for the show_location tool.",
    mime_type=MCP_APP_MEDIA_TYPE,
)
def location_app() -> str:
    """The ui:// resource: the app's HTML, served on read."""
    return APP_HTML


class Marker(BaseModel):
    """One pin.

    Its own model rather than a bare dict, for the same reason `Location` is one: the
    generated output schema is what a host and a model READ to understand a result.
    A `list[dict]` documents itself as "array of object" and tells them nothing.
    """

    latitude: float = Field(description="Decimal degrees, -90 to 90.")
    longitude: float = Field(description="Decimal degrees, -180 to 180.")
    label: str = Field(default="", description="Marker popup text.")


class Location(BaseModel):
    """The payload the VIEW receives as `structuredContent`.

    A MODEL, not a bare dict — and that is load-bearing. MCP SDK v2 derives a tool's
    output schema from its return annotation, and emits `structuredContent` only when
    there is one. Annotate `-> dict` and the tool works, the text fallback appears,
    and the view receives NOTHING: an app that renders a permanent "waiting for data".
    Verified here — the first draft returned a dict and structured_content came back
    None over real stdio.

    Field descriptions are not decoration either: they land in the generated output
    schema, which is what a host and a model read to understand the result.
    """

    latitude: float = Field(description="Decimal degrees, -90 to 90.")
    longitude: float = Field(description="Decimal degrees, -180 to 180.")
    label: str = Field(default="", description="Marker popup text.")
    zoom: int = Field(default=13, description="Leaflet zoom level, 1 to 19.")
    summary: str = Field(description="One-line human-readable position.")
    # ADDITIVE, and the single-point fields above stay populated even when this is
    # filled: they carry the FIRST marker. So a host, a model, or an older view that
    # knows nothing about `markers` still reads a valid location instead of a record
    # with no coordinates in it. Widening a payload should not strand its old readers.
    markers: list[Marker] = Field(
        default_factory=list,
        description=(
            "Every pin to plot. When more than one is present the view fits them all "
            "and ignores zoom; when empty the view plots the single latitude/longitude "
            "above."
        ),
    )


# REQUIRED, and the failure without it is at import time and total. `from __future__
# import annotations` (line 28) makes every annotation a string, so `list[Marker]` is a
# forward reference pydantic resolves lazily. Nothing resolves it before `add_tool()`
# asks for the output schema, and that raises `Location is not fully defined` — the
# server never starts, and the traceback names pydantic rather than the import that
# caused it. Defining Marker above Location is not sufficient; the rebuild is.
Location.model_rebuild()


def show_location(
    place: str | None = None,
    places: list[str] | None = None,
    latitude: float | None = None,
    longitude: float | None = None,
    label: str | None = None,
    zoom: int = 13,
) -> Location:
    """Show one place, or several, on a map.

    Give a known place name, a list of them, or an explicit latitude and longitude.
    """
    # SEVERAL PLACES. Resolved first and returned early, because the single-point path
    # below fills in defaults that make no sense for a set — there is no one label and
    # no one zoom when the view is going to fit bounds.
    if places:
        unknown = [p for p in places if p.strip().lower() not in PLACES]
        if unknown:
            # Name every bad one. Reporting only the first turns a fixable mistake into
            # a round trip per item, which for a model is a retry loop.
            raise ValueError(
                f"Unknown place(s): {', '.join(sorted(unknown))}. "
                "Known places: " + ", ".join(sorted(PLACES))
            )
        pins = [
            Marker(
                latitude=PLACES[p.strip().lower()][0],
                longitude=PLACES[p.strip().lower()][1],
                label=p.strip().title(),
            )
            for p in places
        ]
        return Location(
            # The first pin, so a reader that ignores `markers` still gets a location.
            latitude=pins[0].latitude,
            longitude=pins[0].longitude,
            label=pins[0].label,
            zoom=int(zoom),
            summary=f"{len(pins)} locations: " + ", ".join(p.label for p in pins),
            markers=pins,
        )

    key = (place or "").strip().lower()
    if latitude is None or longitude is None:
        if key not in PLACES:
            # An error a MODEL can act on: it names the alternatives rather than saying
            # "invalid input" and leaving it to guess.
            raise ValueError(
                "Give latitude and longitude, or a place from: " + ", ".join(sorted(PLACES))
            )
        latitude, longitude = PLACES[key]
        label = label or key.title()

    # The returned MODEL becomes `structuredContent`, which is what reaches the VIEW via
    # ui/notifications/tool-result — see the Location docstring for why a dict is not
    # enough. v2 derives the text fallback from it; for a production tool write that
    # text deliberately, since it is what a host WITHOUT the extension shows and what
    # the model reads.
    return Location(
        latitude=float(latitude),
        longitude=float(longitude),
        label=label or "",
        zoom=int(zoom),
        summary=(
            f"{label or 'That location'} is at "
            f"{float(latitude):.4f}, {float(longitude):.4f}."
        ),
    )


server.add_tool(
    show_location,
    name="show_location",
    description=(
        "Show one place or several on a map. Give a known place name, a list of "
        "place names, or an explicit latitude and longitude."
    ),
    meta={
        "ui": {
            # THE declaration. Without this a compliant host sees a plain tool and never
            # fetches the view — a binding that exists only on your side is invisible on
            # the wire.
            "resourceUri": APP_URI,
            # Model-only: this tool is not callable BY the app. A host MUST reject
            # tools/call from a view for a tool without "app" here. Default-deny.
            "visibility": ["model"],
            # Without this the host applies default-src 'none' and the map is a blank
            # grey box: no Leaflet, no tiles, and nothing you will see as an error.
            "csp": {
                "resourceDomains": [
                    "https://unpkg.com",                 # leaflet js + css
                    "https://*.tile.openstreetmap.org",  # tile images
                ],
                "connectDomains": [],  # the view makes no fetch/XHR of its own
            },
        }
    },
)


if __name__ == "__main__":
    server.run("stdio")
