"""Server-side ``ui://`` shell for an MCP App.

One template for every app: the theme, the component, the module script. The two rules
below are not stylistic — each corresponds to a failure that shipped to production in the
system this kit was extracted from, and each is invisible when it happens.
"""

from __future__ import annotations

from pathlib import Path

#: The media type the MCP Apps extension expects for an app resource.
MCP_APP_MEDIA_TYPE = "text/html;profile=mcp-app"

#: RULE 1 — ONE theme definition, injected. If each template carries its own copy they
#: drift, and drift is invisible: the fallback applies and nothing errors.
THEME_CSS = (Path(__file__).resolve().parent.parent / "src" / "theme.css").read_text("utf-8")


def render_app_shell(
    *,
    component: str,
    title: str,
    module_url: str,
    bridge_url: str = "/static/client-bridge.js",
    resource_uri: str | None = None,
) -> str:
    """HTML for one app: theme, component, bridge wiring.

    ``resource_uri`` is the ``ui://`` id this shell is served as. It is embedded only as
    a debugging aid — the host already knows it, having asked for it.
    """
    marker = f'\n  <meta name="mcp-app-resource" content="{resource_uri}">' if resource_uri else ""
    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="mcp-app-media-type" content="{MCP_APP_MEDIA_TYPE}">{marker}
  <title>{title}</title>
  <style>
{THEME_CSS}
    {component} {{ display: block; box-sizing: border-box; min-width: 320px; min-height: 320px; }}
  </style>
</head>
<body>
  <{component} role="region" aria-label="{title}" tabindex="0"></{component}>
  <script type="module">
    import {{ bridge }} from '{bridge_url}';
    const el = document.querySelector('{component}');
    // The SAME property your web UI sets from a fetch. That symmetry is the point of
    // the kit: the component knows nothing about MCP.
    bridge.onToolResult((result) => {{ el.data = result?.structuredContent ?? result; }});
    // No host (opened directly, or a client without the extension) -> connect() resolves
    // null and the component simply waits for data set another way. It must NOT hang.
    bridge.connect().catch(() => {{}});
  </script>
  <script type="module" src="{module_url}"></script>
</body>
</html>
"""


#: RULE 2 — every module a shell references must be SERVED. A module missing from your
#: static allowlist 404s and the app renders blank, with no error anywhere: identical in
#: appearance to a broken app. Keep the allowlist and assert against it in a test.
ALLOWED_MODULES: frozenset[str] = frozenset(
    {
        "client-bridge.js",
        "schema-form.js",
    }
)
