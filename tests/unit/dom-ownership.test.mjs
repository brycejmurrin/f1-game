/* dom-ownership.test.mjs — #7924 m9 (#7401 P12, P14): two shrink-only counts.
 *
 * 1. DOM ownership. A shell container is a top-level <body> child of index.html with an id (#hud, #pmsettings,
 *    #overlay, …). A js/ file REACHES a container when it names the container's id or any id in its static subtree:
 *    a selector hash (#hud-speed), a lookup (getElementById / byId / $ ("results")), an `id: "x"` row, or, for a
 *    hyphenated id only, any whole quoted literal ("hud-speed"); a bare word ("game", "results") is too common a
 *    string to count as a literal. Comments do not count. The files per
 *    container may only shrink: a new file reaching in fails here (give the owner module an API instead), and a
 *    file that stopped reaching in must be deleted from the baseline (tests/data/dom-ownership-baseline.json).
 * 2. HUD CSS spread (#7401 D3 A). Selectors that START with #hud / .hud (#hud-speed and .hud-pill included) outside
 *    css/hud.css, per sheet; a count may only fall, and a fall is written down in the same PR. Moving those rules
 *    into hud.css is D3 B (a phone sign-off), not this test.
 *
 * Re-baseline after a shrink: DOM_OWNERSHIP_WRITE=1 node --test tests/unit/dom-ownership.test.mjs, then read the
 * diff: only removals belong in it.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const BASELINE = path.join(ROOT, "tests/data/dom-ownership-baseline.json");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

/** index.html → { containerId: [ids in its static subtree, the container's own id first] } */
export function shellContainers(html) {
  const body = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "<$1></$1>");
  const start = body.search(/<body\b/i);
  const out = {};
  let depth = 0, cur = null;
  for (const m of body.slice(start).matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g)) {
    const [, close, tagRaw, attrs] = m;
    const tag = tagRaw.toLowerCase();
    if (tag === "body") continue;
    if (close) { depth = Math.max(0, depth - 1); continue; }
    const id = (attrs.match(/\sid\s*=\s*["']([^"']+)["']/) || [])[1];
    if (depth === 0) {
      cur = id && tag !== "script" ? id : null;
      if (cur) out[cur] = [cur];
    } else if (cur && id) out[cur].push(id);
    if (!VOID.has(tag) && !/\/\s*$/.test(attrs)) depth++;
  }
  return out;
}

/** The ids a JS source names (see the header for the forms), comments stripped. */
export function namedIds(src) {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
  const names = new Set();
  for (const m of code.matchAll(/["'`]([A-Za-z][\w]*-[\w-]*)["'`]/g)) names.add(m[1]);
  for (const m of code.matchAll(/#([A-Za-z][\w-]*)/g)) names.add(m[1]);
  for (const m of code.matchAll(/(?:getElementById|\bbyId|\$)\(\s*["'`]([A-Za-z][\w-]*)["'`]/g)) names.add(m[1]);
  for (const m of code.matchAll(/\bid:\s*["'`]([A-Za-z][\w-]*)["'`]/g)) names.add(m[1]);
  return names;
}

function jsFiles(dir = "js") {
  const out = [];
  for (const ent of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${ent.name}`;
    if (ent.isDirectory()) out.push(...jsFiles(rel));
    else if (ent.name.endsWith(".js")) out.push(rel);
  }
  return out.sort();
}

/** { containerId: [files reaching in] } over the given { file: src } map. */
export function ownership(containers, sources) {
  const out = {};
  const named = Object.entries(sources).map(([file, src]) => [file, namedIds(src)]);
  for (const [box, ids] of Object.entries(containers)) {
    const files = named.filter(([, n]) => ids.some((id) => n.has(id))).map(([f]) => f).sort();
    if (files.length) out[box] = files;
  }
  return out;
}

/** { sheet: n } selectors starting #hud / .hud in every css/ sheet but hud.css. */
export function hudSelectorCounts(sheets) {
  const out = {};
  for (const [file, raw] of Object.entries(sheets)) {
    if (file === "css/hud.css") continue;
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, "");
    let n = 0;
    for (const m of src.matchAll(/([^{};]+)\{/g)) {
      const sel = m[1].trim();
      if (sel.startsWith("@")) continue;
      for (const part of sel.split(",")) if (/^[#.]hud(?![\w])/.test(part.trim())) n++;
    }
    if (n) out[file] = n;
  }
  return out;
}

function measure() {
  const sources = Object.fromEntries(jsFiles().map((f) => [f, read(f)]));
  const sheets = Object.fromEntries(fs.readdirSync(path.join(ROOT, "css")).filter((f) => f.endsWith(".css"))
    .sort().map((f) => [`css/${f}`, read(`css/${f}`)]));
  return { owners: ownership(shellContainers(read("index.html")), sources), hudSelectors: hudSelectorCounts(sheets) };
}

const now = measure();
if (process.env.DOM_OWNERSHIP_WRITE === "1") {
  const prev = JSON.parse(fs.readFileSync(BASELINE, "utf8"));
  fs.writeFileSync(BASELINE, JSON.stringify({ _why: prev._why, hudSelectors: now.hudSelectors, owners: now.owners }, null, 2) + "\n");
}
const base = JSON.parse(fs.readFileSync(BASELINE, "utf8"));

test("no js/ file reaches into a shell container it did not reach into at the baseline", () => {
  const grown = [];
  for (const [box, files] of Object.entries(now.owners)) {
    const known = new Set(base.owners[box] || []);
    for (const f of files) if (!known.has(f)) grown.push(`${f} now names an id inside #${box}: call the owner's API instead`);
  }
  assert.deepEqual(grown, [], grown.join("\n"));
});

test("a file that stopped reaching in is deleted from the baseline (shrink-only)", () => {
  const stale = [];
  for (const [box, files] of Object.entries(base.owners)) {
    const live = new Set(now.owners[box] || []);
    for (const f of files) if (!live.has(f)) stale.push(`#${box}: ${f} no longer reaches in — delete it from tests/data/dom-ownership-baseline.json`);
  }
  assert.deepEqual(stale, [], stale.join("\n"));
});

test("#hud/.hud selectors outside css/hud.css only fall, and a fall is written down", () => {
  const sheets = new Set([...Object.keys(now.hudSelectors), ...Object.keys(base.hudSelectors)]);
  const diff = [];
  for (const f of [...sheets].sort()) {
    const n = now.hudSelectors[f] || 0, was = base.hudSelectors[f] || 0;
    if (n > was) diff.push(`${f}: ${n} #hud/.hud selectors, baseline ${was} — put HUD rules in css/hud.css`);
    else if (n < was) diff.push(`${f}: ${n} < baseline ${was} — lower it in tests/data/dom-ownership-baseline.json`);
  }
  assert.deepEqual(diff, [], diff.join("\n"));
});

test("the scanners see a planted reach and a planted selector", () => {
  const boxes = shellContainers('<body><div id="hud"><span id="hud-speed"></span><img id="hud-x"></div><div id="other"><b id="o-1"></b></div></body>');
  assert.deepEqual(boxes, { hud: ["hud", "hud-speed", "hud-x"], other: ["other", "o-1"] });
  const owners = ownership(boxes, {
    "fx/a": 'document.getElementById("hud-speed");',
    "fx/b": "// #hud-speed in a comment does not count\nq('#o-1 > b');",
    "fx/c": 'const s = "hud-speedy"; if (state === "hud") go("other");',
    "fx/d": 'const ids = ["hud-x"]; const DEFS = [{ id: "other" }];',
  });
  assert.deepEqual(owners, { hud: ["fx/a", "fx/d"], other: ["fx/b", "fx/d"] });
  assert.deepEqual(hudSelectorCounts({
    "css/hud.css": "#hud{}",
    "fx/x": "/* #hud{} */ #hud-speed, .hud-pill > i, body #hud { } .hudless{} @media (x) { #hud { } }",
  }), { "fx/x": 3 });
});

test("the baseline's shell containers all still exist in index.html", () => {
  const boxes = shellContainers(read("index.html"));
  for (const id of ["hud", "pmsettings", "overlay", "pausemenu", "select", "results"]) assert.ok(boxes[id], `#${id} is a shell container`);
  const gone = Object.keys(base.owners).filter((box) => !boxes[box]);
  assert.deepEqual(gone, [], `containers gone from index.html: ${gone.join(", ")} — delete their rows`);
});
