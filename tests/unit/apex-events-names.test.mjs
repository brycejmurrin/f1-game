/* apex-events-names.test.mjs — ApexEvents.NAMES is the one table of the app's DOM
 * event names (#7923 m24, #6545 P12). The scan reads js/ and fails, naming
 * file:line, when a dispatched or listened `apex…` spelling is not a NAMES
 * value. Platform events (input, change, cancel, visibilitychange) are not app
 * events and stay out of the table. Old spellings stay the wire strings.
 *
 * Run: node --test tests/unit/apex-events-names.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const WIRE = Object.freeze([
  "apex-gfx-live",
  "apexholdmodechange",
  "apexhapticschange",
  "apexcontrollerprofilechange",
  "apexbuttonprofileapply",
  "apex:settings-reveal",
  "apex-graphics-shed",
  "apex:music-change",
  "apex:spotify-authorizing",
  "apex:spotify-arrange-return",
  "apex26:photo-background",
]);

function loadApexEvents() {
  const src = fs.readFileSync(path.join(ROOT, "js/core/scopes.js"), "utf8");
  const ctx = vm.createContext({ Log: { warn() {} } });
  vm.runInContext(src.replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/core/scopes.js") });
  return ctx.ApexEvents;
}

// Blank comments, keep newlines, so a commented-out call is not a live name
// and file:line still matches the source.
function maskComments(src) {
  let out = "";
  let i = 0;
  let q = null;
  while (i < src.length) {
    const c = src[i];
    if (q) {
      out += c;
      if (c === "\\") { out += src[i + 1] || ""; i += 2; continue; }
      if (c === q) q = null;
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") { q = c; out += c; i++; continue; }
    if (c === "/" && src[i + 1] === "/") {
      while (i < src.length && src[i] !== "\n") { out += " "; i++; }
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      out += "  ";
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) {
        out += src[i] === "\n" ? "\n" : " ";
        i++;
      }
      if (i < src.length) { out += "  "; i += 2; }
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

// new Event / new CustomEvent / addEventListener / removeEventListener of an
// apex string, plus an array of names fed to add/removeEventListener (the
// steer-tuning for-of lists). Every apex dispatch on the tip is a new Event
// or new CustomEvent string, so the constructor arm is the dispatch scan.
function eventSites(src) {
  const masked = maskComments(src);
  const hits = [];
  const seen = new Set();
  const add = (index, name) => {
    const line = masked.slice(0, index).split("\n").length;
    const key = line + "\0" + name;
    if (seen.has(key)) return;
    seen.add(key);
    hits.push({ line, name });
  };
  const direct = /(?:new\s+(?:Custom)?Event|addEventListener|removeEventListener)\(\s*(["'`])(apex[^"'`]*)\1/g;
  let m;
  while ((m = direct.exec(masked))) add(m.index, m[2]);
  const arrays = /\[(?:[^\[\]]|\n){0,500}\]/g;
  while ((m = arrays.exec(masked))) {
    const after = masked.slice(m.index, Math.min(masked.length, m.index + m[0].length + 240));
    if (!/\b(?:add|remove)EventListener\b/.test(after)) continue;
    const quoted = /(["'`])(apex[^"'`]*)\1/g;
    let q;
    while ((q = quoted.exec(m[0]))) add(m.index + q.index, q[2]);
  }
  return hits;
}

function jsFiles(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) jsFiles(p, out);
    else if (ent.name.endsWith(".js")) out.push(p);
  }
  return out;
}

function scanTree(allowed) {
  const bad = [];
  const found = new Set();
  for (const abs of jsFiles(path.join(ROOT, "js"))) {
    const rel = path.relative(ROOT, abs).split(path.sep).join("/");
    const hits = eventSites(fs.readFileSync(abs, "utf8"));
    for (const h of hits) {
      found.add(h.name);
      if (!allowed.has(h.name)) bad.push(`${rel}:${h.line} ${h.name}`);
    }
  }
  bad.sort();
  return { bad, found };
}

test("ApexEvents.NAMES is the frozen wire table, once, aliases unchanged", () => {
  const ev = loadApexEvents();
  assert.equal(Object.isFrozen(ev), true);
  assert.equal(Object.isFrozen(ev.NAMES), true);
  assert.equal(ev.PREFIX, "apex:");
  assert.deepEqual(Object.keys(ev.NAMES).sort(), [
    "buttonProfileApply",
    "controllerProfileChange",
    "gfxLive",
    "graphicsShed",
    "hapticsChange",
    "holdModeChange",
    "musicChange",
    "photoBackground",
    "settingsReveal",
    "spotifyArrangeReturn",
    "spotifyAuthorizing",
  ]);
  assert.equal(ev.NAMES.gfxLive, "apex-gfx-live");
  const values = new Set(Object.values(ev.NAMES));
  assert.deepEqual([...values].sort(), [...WIRE].sort());
  for (const platform of ["input", "change", "cancel", "visibilitychange"]) {
    assert.equal(values.has(platform), false);
  }
});

test("an unlisted apex event name fails and names the file:line", () => {
  const allowed = new Set(["apex-gfx-live"]);
  const src = [
    'window.dispatchEvent(new Event("apex:not-listed"));',
    'el.addEventListener("apex-also-new", fn);',
    'for (const event of ["apex:from-array"]) window.addEventListener(event, fn);',
    '/* new CustomEvent("apex:block-comment") */',
    '// new Event("apex:line-comment")',
    'new Event("input");',
    'new CustomEvent("apex-gfx-live");',
    'el.removeEventListener("apex:removed-only", fn);',
  ].join("\n");
  const bad = eventSites(src).filter((h) => !allowed.has(h.name)).map((h) => `fixture.js:${h.line} ${h.name}`).sort();
  assert.deepEqual(bad, [
    "fixture.js:1 apex:not-listed",
    "fixture.js:2 apex-also-new",
    "fixture.js:3 apex:from-array",
    "fixture.js:8 apex:removed-only",
  ]);
});

test("every app DOM event name in js/ is a NAMES value, and every value is used", () => {
  const ev = loadApexEvents();
  const allowed = new Set(Object.values(ev.NAMES));
  const { bad, found } = scanTree(allowed);
  assert.deepEqual(bad, []);
  const unused = [...allowed].filter((name) => !found.has(name)).sort();
  assert.deepEqual(unused, []);
});
