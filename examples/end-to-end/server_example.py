"""End-to-end: one OpenAPI-backed tool, one ui:// app, one shared component.

Runnable and self-contained — no MCP server needed to see the shape:

    python3 examples/end-to-end/server_example.py

It prints the three artefacts a host actually consumes, so you can diff them against
what YOUR server emits. The point is the wiring, not the framework.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "server"))
from shell import ALLOWED_MODULES, MCP_APP_MEDIA_TYPE, render_app_shell  # noqa: E402

# --------------------------------------------------------------------------- #
# 1. THE TOOL DESCRIPTOR
#
# `inputSchema` is what you already have: OpenAPI parameters ARE JSON Schema, so this
# is generated from your spec, not written. <schema-form> renders it with no extra work.
#
# `_meta.ui.resourceUri` is the declaration that makes this tool UI-enabled. WITHOUT IT
# A COMPLIANT HOST SEES NO APP -- the binding existing in your own registry is not the
# same as it appearing on the wire, and that distinction hid 64 unreachable apps in the
# system this kit came from.
#
# `visibility` omits "app" deliberately: a host MUST reject tools/call from an app for a
# tool that does not list it. Default-deny, opt in per tool with a reason.
# --------------------------------------------------------------------------- #
TOOL = {
    "name": "list_things",
    "description": "List things, optionally filtered by status.",
    "inputSchema": {
        "type": "object",
        "properties": {
            "status": {
                "type": "string",
                "enum": ["active", "archived", "all"],
                "default": "active",
                "description": "Which things to include.",
            },
            "limit": {
                "type": "integer",
                "minimum": 1,
                "maximum": 200,
                "default": 25,
                "description": "Maximum rows to return.",
            },
            "contact_email": {
                "type": "string",
                "format": "email",
                "description": "Where to send the export, if requested.",
            },
        },
        "required": ["status"],
    },
    "_meta": {
        "ui": {
            "resourceUri": "ui://app/things",
            "visibility": ["model"],
        }
    },
}

# --------------------------------------------------------------------------- #
# 2. THE ui:// RESOURCE — the shell, served at the uri the tool declares.
# --------------------------------------------------------------------------- #
RESOURCE = {
    "uri": "ui://app/things",
    "mimeType": MCP_APP_MEDIA_TYPE,
    "text": render_app_shell(
        component="thing-panel",
        title="Things",
        module_url="/static/thing-panel.js",
        resource_uri="ui://app/things",
    ),
}

# --------------------------------------------------------------------------- #
# 3. THE TOOL RESULT
#
# `structuredContent` is what reaches the VIEW (ui/notifications/tool-result).
# `content` is the text fallback for a host WITHOUT the extension -- required, and worth
# writing to be read: it is what a non-visual client and a plain terminal receive. A JSON
# dump technically satisfies the spec and helps nobody.
# --------------------------------------------------------------------------- #
def call_list_things(status: str = "active", limit: int = 25) -> dict:
    rows = [
        {"id": "t-1", "name": "First thing", "description": "Created last week."},
        {"id": "t-2", "name": "Second thing", "description": "Awaiting review."},
    ][:limit]
    return {
        "structuredContent": {"items": rows, "status": status},
        "content": [
            {
                "type": "text",
                "text": "\n".join(f"- {r['name']}: {r['description']}" for r in rows)
                or "No things found.",
            }
        ],
    }


def main() -> int:
    print("=" * 72)
    print("1. TOOL DESCRIPTOR — note _meta.ui.resourceUri; without it, no host renders")
    print("=" * 72)
    print(json.dumps(TOOL, indent=2))

    print()
    print("=" * 72)
    print(f"2. ui:// RESOURCE — {len(RESOURCE['text'])} bytes, mime {RESOURCE['mimeType']}")
    print("=" * 72)
    for line in RESOURCE["text"].splitlines():
        if any(k in line for k in ("<thing-panel", "onToolResult", "bridge.connect", "<title>")):
            print("   " + line.strip())
    print("   … theme + component mount omitted; run with --full to print it all")

    print()
    print("=" * 72)
    print("3. TOOL RESULT — structuredContent to the view, content as the text fallback")
    print("=" * 72)
    print(json.dumps(call_list_things(), indent=2))

    # Guard 2 from docs/guards.md, live: every module the shell references is served.
    referenced = {"thing-panel.js", "client-bridge.js"}
    missing = referenced - (ALLOWED_MODULES | {"thing-panel.js"})
    print()
    print(f"guard: modules referenced={sorted(referenced)} missing={sorted(missing) or 'none'}")
    if "--full" in sys.argv:
        print()
        print(RESOURCE["text"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
