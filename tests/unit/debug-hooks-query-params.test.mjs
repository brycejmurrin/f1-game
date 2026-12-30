// docs/DEBUG-HOOKS.md §URL parameters (registry) says it lists every query
// parameter the shipped build reads. It was hand-kept and fell behind (#10325:
// go, lang, lab, visorblend, visorbeams, helmetshake, garageMood, garageLook,
// settings, arrange and the bridge link were missing). This pins the table as a
// superset of the parameter names js/ reads from the page URL, in the three forms
// the readers use: `new URLSearchParams(…).get|has|getAll("name")` chained in one
// expression, the same calls on a variable bound to `new URLSearchParams(<a
// search string>)`, and a `/[?&]name=/` regex over the search string. The name
// may be a literal or a `const NAME = "…"` of the same file.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

// `[?&]name=` regexes that read some OTHER url, not the page's query string.
const NOT_PAGE_QUERY = new Map([
  ["session_key", "js/data/api-transport.js: an OpenF1 request URL"],
  ["v", "js/ui/update-check.js: the service worker's scriptURL"],
]);

function jsFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "vendor") jsFiles(p, out); }
    else if (p.endsWith(".js")) out.push(p);
  }
  return out;
}

function readers() {
  const found = new Map();
  for (const f of jsFiles(path.join(ROOT, "js"))) {
    const src = fs.readFileSync(f, "utf8");
    const rel = path.relative(ROOT, f);
    const consts = new Map([...src.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*"([A-Za-z][\w-]*)"/g)].map((m) => [m[1], m[2]]));
    const ARG = `\\(\\s*(?:"([A-Za-z][\\w-]*)"|([A-Za-z_$][\\w$]*)\\s*\\))`;
    const add = (lit, id) => { const name = lit ?? consts.get(id); if (name) found.set(name, rel); };
    for (const m of src.matchAll(new RegExp("URLSearchParams\\([^;\\n]*?\\)\\s*\\??\\.(?:get|has|getAll)" + ARG, "g"))) add(m[1], m[2]);
    for (const m of src.matchAll(/\[\?&\]([A-Za-z][\w-]*)=/g)) found.set(m[1], rel);
    // `const q = new URLSearchParams(location.search)` … `q.get("name")`. Only a
    // binding built from a search string counts: one built from an object literal
    // is a request body being written, not the page URL being read.
    for (const b of src.matchAll(/\b([A-Za-z_$][\w$]*)\s*=(?!=)[^;\n]*?\bnew URLSearchParams\(([^)\n]*)\)/g)) {
      if (!/search/i.test(b[2])) continue;
      const v = b[1].replace(/\$/g, "\\$");
      for (const m of src.matchAll(new RegExp("\\b" + v + "\\.(?:get|has|getAll)" + ARG, "g"))) add(m[1], m[2]);
    }
  }
  for (const k of NOT_PAGE_QUERY.keys()) found.delete(k);
  return found;
}

// The names the registry documents: the first cell of the hand table and the
// "Query param" cell of the generated DevFlags table, each `name` or `name=…`.
function documented() {
  const doc = fs.readFileSync(path.join(ROOT, "docs/DEBUG-HOOKS.md"), "utf8");
  const a = doc.indexOf("## URL parameters (registry)");
  const b = doc.indexOf("\n## ", a + 1);
  assert.ok(a >= 0 && b > a, "the URL parameters section is missing");
  const names = new Set();
  for (const line of doc.slice(a, b).split("\n")) {
    if (!line.startsWith("| `")) continue;
    const cells = line.split(/(?<!\\)\|/).slice(1, -1);
    const keyCells = cells.length === 6 ? [cells[1]] : [cells[0]];   // the generated table: Flag | Query param | …
    for (const c of keyCells) for (const m of c.matchAll(/`([A-Za-z][\w-]*)(?:=[^`]*)?`/g)) names.add(m[1]);
  }
  return names;
}

test("the scan still sees the readers it was written against", () => {
  const r = readers();
  // One per form: chained (go, lang, lab, seed, log, tv), regex (visorbeams,
  // helmetshake, bridge, gpuCapture, stallwatch, inspector), bound variable
  // (carsmooth, code, scale, prepare), constant name (APEX_SURVEY_HUD).
  for (const name of ["go", "lang", "lab", "seed", "log", "tv", "visorbeams", "helmetshake", "bridge", "gpuCapture",
    "stallwatch", "inspector", "carsmooth", "code", "scale", "prepare", "APEX_SURVEY_HUD"]) {
    assert.ok(r.has(name), `reader scan lost "${name}" — the regexes no longer match js/`);
  }
});

test("DEBUG-HOOKS §URL parameters lists every query parameter js/ reads", () => {
  const docs = documented();
  const missing = [...readers()].filter(([name]) => !docs.has(name)).map(([name, file]) => `${name} (${file})`);
  assert.deepEqual(missing, [], "add a row to docs/DEBUG-HOOKS.md §URL parameters (registry) for each");
});
