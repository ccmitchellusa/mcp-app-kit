#!/usr/bin/env node
/**
 * Runnable guards. `node scripts/check.mjs`
 *
 * docs/guards.md describes five checks. Describing them was not enough: this kit
 * violated its own documented rules TWICE while being written -- a light-themed harness
 * around a dark app, and a missing charset -- both written by someone who had just
 * written the rule down. Prose does not enforce.
 *
 * Exits non-zero on failure so CI and an agent both get an unambiguous answer.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const failures = [];
const fail = (guard, msg) => failures.push(`${guard}: ${msg}`);
const ok = (guard, msg) => console.log(`  ok   ${guard} — ${msg}`);

function walk(dir, out = []) {
  for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(rel, out);
    else out.push(rel);
  }
  return out;
}
const files = [...walk('src'), ...walk('examples'), ...walk('server')];
const js = files.filter((f) => f.endsWith('.js'));
const html = files.filter((f) => f.endsWith('.html'));

// --- 1. every CSS variable a component reads is defined ---------------------- //
{
  const theme = read('src/theme.css');
  const defines = new Set([...theme.matchAll(/^\s*(--app-[a-z0-9-]+)\s*:/gm)].map((m) => m[1]));
  const reads = new Map();
  for (const f of [...js, ...html]) {
    for (const m of read(f).matchAll(/var\(\s*(--app-[a-z0-9-]+)/g)) {
      if (!reads.has(m[1])) reads.set(m[1], f);
    }
  }
  const missing = [...reads].filter(([v]) => !defines.has(v));
  if (missing.length) {
    fail('guard1', `CSS variables read but never defined (they take a hardcoded fallback and the app renders in the wrong palette): ${missing.map(([v, f]) => `${v} (${f})`).join(', ')}`);
  } else ok('guard1', `${reads.size} variables read, all defined`);
}

// --- 2. every referenced module is served ------------------------------------ //
{
  const allow = new Set([...read('server/shell.py').matchAll(/"([a-z0-9-]+\.js)"/g)].map((m) => m[1]));
  const referenced = new Set();
  for (const f of html) {
    for (const m of read(f).matchAll(/src="[^"]*\/([a-z0-9-]+\.js)"/g)) referenced.add(m[1]);
  }
  // Examples import by relative path rather than through the shell's allowlist, so only
  // enforce for modules the SHELL would serve.
  const shellRefs = [...referenced].filter((r) => r === 'client-bridge.js' || r === 'schema-form.js');
  const unserved = shellRefs.filter((r) => !allow.has(r));
  if (unserved.length) fail('guard2', `modules referenced but not allowlisted (they 404 and the app renders blank, with no error): ${unserved.join(', ')}`);
  else ok('guard2', `${shellRefs.length} shell modules referenced, all allowlisted`);
}

// --- 3. the bridge validates its sender -------------------------------------- //
{
  const bridge = read('src/client-bridge.js');
  if (!/event\.source\s*!==\s*win\.parent/.test(bridge)) {
    fail('guard3', 'client-bridge.js does not compare event.source to win.parent. Without it ANY window that can reach the iframe can forge a tool-result and present fabricated data in your own chrome. Highest severity in this kit.');
  } else ok('guard3', 'bridge validates event.source');
}

// --- 4. every HTML document declares a charset ------------------------------- //
{
  const bad = html.filter((f) => !/<meta\s+charset=/i.test(read(f)));
  if (bad.length) fail('guard4', `HTML without <meta charset> (a static server sends text/html with no charset, so the browser guesses and non-ASCII renders as mojibake): ${bad.join(', ')}`);
  else ok('guard4', `${html.length} HTML documents declare a charset`);
}

// --- 5. no emoji in UI strings ----------------------------------------------- //
{
  // The icon language is inline SVG. An emoji renders differently on every platform and
  // cannot inherit currentColor, so it can never match a host's theme.
  const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  const bad = [...js, ...html].filter((f) => emoji.test(read(f)));
  if (bad.length) fail('guard5', `emoji found (use inline SVG, which inherits currentColor and renders identically everywhere): ${bad.join(', ')}`);
  else ok('guard5', 'no emoji in UI source');
}

console.log();
if (failures.length) {
  console.error(`FAILED (${failures.length}):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`All guards passed (${files.length} files checked).`);
