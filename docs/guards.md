# Guards

Five static checks. Each exists because its absence cost real time in the system this kit
came from, and each catches a failure that is **invisible at runtime** — the app renders,
nothing throws, and the result is quietly wrong.

That is the theme: MCP App defects are overwhelmingly *visual* or *silent*, and neither a
type checker nor a unit test will find them. These will.

## 1. Every CSS variable a component reads is defined

**Catches:** a component reading `--app-fg` when the theme defines `--app-text`. The
fallback applies, nothing errors, and the app renders in the wrong palette.

**Cost of not having it:** 87 undefined variables across 64 apps, text at **1.19:1**
contrast, undetected for the life of the feature.

```python
reads   = set(re.findall(r"var\(\s*(--app-[a-z0-9-]+)", component_source))
defines = set(re.findall(r"(--app-[a-z0-9-]+)\s*:", theme_css))
assert not (reads - defines)
```

Run it **both** directions: an unused definition is also a signal (a renamed component
left it behind).

## 2. Every referenced module is served

**Catches:** a module that 404s. The app renders blank with no error — identical in
appearance to a broken app.

```python
referenced = set(re.findall(r'src="[^"]*/([a-z0-9-]+\.js)"', all_shells))
assert referenced <= ALLOWED_MODULES
```

## 3. Every UI-enabled tool declares a resource that exists

**Catches:** `_meta.ui.resourceUri` pointing at nothing, or a `ui://` resource no tool
declares. The first renders an error in someone else's client; the second is an app
nobody can reach — which is how 64 apps went unreachable and unnoticed.

Assert against `list_tools()` **on the wire**, not against your internal registry. The
registry is where the binding already looked correct.

## 4. The bridge validates its sender

**Catches:** the highest-severity defect in this kit's surface area.

```js
assert(/event\.source\s*!==\s*win\.parent/.test(bridgeSource));
```

A crude source assertion is justified here: without it, any window that can reach the
iframe can forge a `tool-result`, and your app presents fabricated data in your own
chrome. A grep that fails loudly beats a test nobody wrote.

## 5. Clone paths preserve styling state

**Catches:** a presentation-only view rebuilt from a bare class string, dropping the
runtime classes the styling is scoped to.

If you clone a styled surface, copy its `className` and inline custom properties, and
assert that the two paths produce identical classes. In the source system one clone path
did this correctly and another did not, in the same file, and the difference was a missing
drop cap that took a human noticing to find.

---

## What guards cannot do

None of these tells you whether the app **looks right**. Nothing in a test suite does.
Render it and look at it — with `mcp-app-viewer` or any browser. Every visual defect found
in the source system was found that way, by a person, after the tests were green.
