// backend-surface-parity — every name in the frozen BACKEND_SURFACE list
// (docs/backend-surface.txt, D-058) must be an OWN property of every renderer
// backend (GLX, TLX, WGX), and GLX may not publish a name the list lacks. `undefined` is a fine value; ABSENT is not.
//
// WHY THE LIST IS FROZEN. `GLX` is a small facade (js/render/shared/glx-facade.js)
// that carries no renderer of its own; the WebGL2 implementation is a separate
// backend object (GLXBackend in js/render/glx/glx.js), loaded only when picked or
// as the fallback. Whichever backend boots is copied onto the facade by descriptor
// (GLX.install, and renderer-boot.js for a deferred TLX/WGX), and game.js takes
// it by injection. So the backend interface is exactly the set of own keys the
// booted backend carries. D-058 freezes that set as BACKEND_SURFACE: a name every
// backend declares — implemented, or `name: undefined` as a recorded gap (the
// gap table, docs/ARCHITECTURE.md §Backend gap table) — so `if (gfx.name)`
// answers the same question on every backend, and a gap is a decision written
// in the backend's source rather than a key someone forgot.
//
// History: before the facade, GLX's own object WAS the install target, so a name
// a backend omitted kept a live GLX closure over a null gl/SHD; WGX's inherited
// lampShadowBegin and TLX's missing makeFrustumPlanes both threw that way. The
// facade removed that failure shape; this gate keeps the interface explicit.
//
// HOW IT READS THE SURFACE. The backends cannot be instantiated here — each
// needs a real GL/GPU context — so the surface is read from the source: the
// keys of the object literal each file returns, found from a shared anchor and
// bounded by that object's own indentation. Both key forms are recognised
// (`name:`/`name(` and bare `name,` shorthand, with or without a trailing
// comment), and a line holding several keys (`a, b, c() {},`) yields each of
// them (keysOnLine). The counts asserted below are the tripwire for a scanner
// that silently stops matching — without them a regex that finds nothing reads
// as "no gaps".
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { ROOT } from "../helpers/root.mjs";

// Present in all three backends, so it anchors the scan in each. (It is also
// the member whose absence from TLX is what prompted this file.)
const ANCHOR = "makeFrustumPlanes";

const surfaceOf = (relPath) => scanSurface(relPath, keysOnLine);

function scanSurface(relPath, readLine) {
  const lines = fs.readFileSync(path.join(ROOT, relPath), "utf8").split("\n");
  const anchorRe = new RegExp(`^\\s+${ANCHOR}\\s*[:(]`);
  const i = lines.findIndex((l) => anchorRe.test(l));
  assert.ok(i >= 0, `${relPath}: no ${ANCHOR} declaration to anchor on`);

  // Keys of the enclosing object literal are the lines at exactly the anchor's
  // indentation; the object ends at the first line indented two less that
  // closes a block. Walking out in both directions from the anchor keeps this
  // bounded to the one object rather than the whole file.
  const ind = lines[i].match(/^\s*/)[0];
  const closeRe = new RegExp(`^${ind.slice(0, -2)}[}\\)]`);

  const out = new Set();
  for (const dir of [1, -1]) {
    for (let j = i; j >= 0 && j < lines.length; j += dir) {
      if (j !== i && closeRe.test(lines[j])) break;
      for (const k of keysAt(lines[j], ind, readLine)) out.add(k);
    }
  }
  return out;
}

// The object keys on one source line at exactly indentation `ind` (a deeper or
// shallower line yields none).
function keysAt(line, ind, readLine) {
  if (!line.startsWith(ind) || /^\s/.test(line.slice(ind.length))) return [];
  return readLine(line.slice(ind.length));
}

// Keys declared on one line of an object literal: the line is split at its
// top-level commas (brackets and strings are skipped, a `//` comment ends it),
// and each segment is a key when it reads `name:`/`name(` or, followed by a
// comma, bare `name` shorthand. `a, b, c() {},` → [a, b, c];
// `foo: f(a, b),` → [foo].
export function keysOnLine(text) {
  const keys = [];
  for (const { s, comma } of segmentsOf(text)) {
    const m = /^\s*([A-Za-z_$][\w$]*)\s*([:(]|$)/.exec(s);
    if (m && (m[2] || comma)) keys.push(m[1]);
  }
  return keys;
}

// The keys on one line whose value is nothing: `name: undefined` (also `null` and `void 0`).
export function gapsOnLine(text) {
  return segmentsOf(text).map(({ s }) => /^\s*([A-Za-z_$][\w$]*)\s*:\s*(?:undefined|null|void 0)\s*$/.exec(s))
    .filter(Boolean).map((m) => m[1]);
}

function segmentsOf(text) {
  const segs = [];
  let depth = 0, quote = "", cur = "";
  for (let k = 0; k < text.length; k++) {
    const ch = text[k];
    if (quote) {
      cur += ch;
      if (ch === "\\") { cur += text[++k] || ""; continue; }
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === "/" && text[k + 1] === "/") break;
    if (ch === "\"" || ch === "'" || ch === "`") quote = ch;
    else if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth--;
    else if (ch === "," && depth === 0) { segs.push({ s: cur, comma: true }); cur = ""; continue; }
    cur += ch;
  }
  segs.push({ s: cur, comma: false });
  return segs;
}

const LIST = fs.readFileSync(path.join(ROOT, "docs/backend-surface.txt"), "utf8")
  .split("\n").filter((l) => l && !l.startsWith("#"));
const GLX_FILE = "js/render/glx/glx.js";
const BACKENDS = [
  ["WGX (WebGPU)", "js/render/webgpu/wgx.js"],
  ["TLX (three.js/TSL)", "js/render/three/tlx.js"],
];
// Every name a backend declares but does not implement. The name check alone reads `castShadowInstanced: undefined`
// as declared, and the callers feature-test, so the feature vanishes in silence. GLX is the fallback: no gap at all.
const RENDER_TARGET_GAPS = ["clearOutputTarget", "drainGpuErrors", "outputTargetState", "setOutputTarget", "setRenderSizeOverride"];
const KNOWN_GAPS = {
  [GLX_FILE]: [],
  "js/render/three/tlx.js": RENDER_TARGET_GAPS,
  "js/render/webgpu/wgx.js": [...RENDER_TARGET_GAPS, "getDprBoost", "refillTexture", "setDprBoost", "setDprPreset", "texCensus"].sort(),
};

test("keysOnLine reads every key on a packed line, and only keys", () => {
  assert.deepEqual(keysOnLine("freeTexture, flushTexPool() {},   // note, with a comma"), ["freeTexture", "flushTexPool"]);
  assert.deepEqual(keysOnLine("setRenderScale, getRenderScale, setDprBoost,"), ["setRenderScale", "getRenderScale", "setDprBoost"]);
  assert.deepEqual(keysOnLine("foo: f(a, b), bar,"), ["foo", "bar"]);
  assert.deepEqual(keysOnLine("label: \"x, y: z\","), ["label"]);
  assert.deepEqual(keysOnLine("lastKey"), [], "a bare name with no comma is not shorthand");
  assert.deepEqual(keysOnLine("get width() { return w; },"), [], "getters are not scanned");
  assert.deepEqual(keysOnLine("// a, b,"), []);
});

test("gapsOnLine reads only the keys whose value is nothing", () => {
  assert.deepEqual(gapsOnLine("a: undefined, b, c: null, d: void 0,   // e: undefined"), ["a", "c", "d"]);
  assert.deepEqual(gapsOnLine("a: f(undefined), b() { return undefined; }, c: undefinedThing, d: x ?? null,"), []);
});

test("the scanner actually finds a surface in each backend", () => {
  // A scanner that matches nothing would report perfect parity. These are
  // deliberately loose floors — they catch "the regex broke", not growth.
  const glx = surfaceOf(GLX_FILE);
  assert.ok(glx.size >= 50, `GLX surface scan found only ${glx.size} keys`);
  for (const name of ["freeTexture", "flushTexPool", "setRenderScale", "getSpatialUpscale"]) {
    assert.ok(glx.has(name), `GLX packed-line key ${name} not seen by the scanner`);
  }
  for (const [name, file] of BACKENDS) {
    const s = surfaceOf(file);
    assert.ok(s.size >= 55, `${name} surface scan found only ${s.size} keys`);
  }
});

export function missingFrom(list, surface) {
  return list.filter((k) => !surface.has(k)).sort();
}

test("BACKEND_SURFACE is a sorted, unique, non-trivial list", () => {
  assert.ok(LIST.length >= 80, `list has only ${LIST.length} names`);
  assert.equal(new Set(LIST).size, LIST.length, "duplicate name in the list");
  assert.deepEqual([...LIST], [...LIST].sort(), "keep the list sorted");
});

test("every BACKEND_SURFACE name is declared by GLX, TLX and WGX", () => {
  for (const [name, file] of [["GLX", GLX_FILE], ...BACKENDS]) {
    const missing = missingFrom(LIST, surfaceOf(file));
    assert.deepEqual(missing, [],
      `${name} does not declare ${missing.length} BACKEND_SURFACE name(s): ${missing.join(", ")}\n\n` +
      `BACKEND_SURFACE is the frozen backend interface (D-058): every backend\n` +
      `declares every name, so a gap is a recorded decision, not a forgotten key.\n\n` +
      `Fix it in ${file} by either implementing the member, or declaring it\n` +
      `absent — \`${missing[0] || "name"}: undefined,\` — which is a real fix, not\n` +
      `a silencer: it makes \`if (gfx.${missing[0] || "name"})\` answer honestly.`);
  }
});

test("each backend leaves undefined exactly the names on its recorded gap list", () => {
  for (const [file, known] of Object.entries(KNOWN_GAPS)) {
    assert.deepEqual([...scanSurface(file, gapsOnLine)].sort(), known,
      `${file}: a BACKEND_SURFACE name became undefined (its feature is silently off on this backend) or a gap closed.\n` +
      `Implement it, or record the decision: KNOWN_GAPS here and docs/ARCHITECTURE.md §Backend gap table.`);
  }
});

test("GLX publishes nothing outside BACKEND_SURFACE (the list is frozen; a new name is a recorded edit)", () => {
  const extra = [...surfaceOf(GLX_FILE)].filter((k) => !LIST.includes(k)).sort();
  assert.deepEqual(extra, [],
    `GLX publishes ${extra.length} name(s) not in docs/backend-surface.txt: ${extra.join(", ")}\n` +
    `A new interface name must be added to the list AND declared by TLX and WGX (undefined is fine).`);
});

test("the check bites: a TLX or GLX surface with one name removed fails", () => {
  for (const file of [GLX_FILE, "js/render/three/tlx.js"]) {
    const s = surfaceOf(file);
    const victim = LIST[Math.floor(LIST.length / 2)];
    s.delete(victim);
    assert.deepEqual(missingFrom(LIST, s), [victim], `${file}: removing ${victim} must be reported`);
  }
});
