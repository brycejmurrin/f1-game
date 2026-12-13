/* tlx-tier-matrix.test.mjs — #7926 PR B (members 2 and 5 of the TLX/GLX tidy, survey #7670 rows 2, 7, 10). Behaviour, not pins.
 * Structure only: each pin proves the new spelling equals the old one by construction.
 *  - member 5: TLX.tierFacts against the formulas it replaced (_liteGpu, _deskTier, _ssOk), all 16 inputs; create()
 *    builds ONE _tier and gates the desktop GfxQuality features through ONE _feat(name).
 *  - member 5 (row 10): apex26.tlxTagDiscard has one reader, TLXUtil.tagDiscardOn (the polarity table), read once by
 *    create() and handed to the post chain and the shadow system.
 *  - member 2: create() spells the bound-backend test once, isWebGPU(); `.isWebGPUBackend` appears in tlx.js only
 *    there, in bootRenderer (its own renderer, not yet the bound one) and at module scope; every other
 *    js/render/three/ module takes it as ctx/env.isWebGPU (m2 routing, the RAW_OK list names the non-bound reads).
 *  Member 6 (XR state owner) ships with the tlx-xr.js carve, #8197 (#7875). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { fnSource } from "../helpers/fn-source.mjs";

const read = (rel) => fs.readFileSync(new URL("../../" + rel, import.meta.url), "utf8");
const TLX_SRC = read("js/render/three/tlx.js");
// Comments out, string and regex literals kept: the rules below are about code.
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'\\])\/\/.*$/gm, "$1");

function bootTlx() {
  const ctx = vm.createContext({ location: { search: "" }, URLSearchParams, Object, Math });
  ctx.window = ctx;
  vm.runInContext(read("js/render/three/tlx-util.js"), ctx, { filename: absSrc("js/render/three/tlx-util.js") });
  vm.runInContext(TLX_SRC + "\nglobalThis.__tlx = TLX; globalThis.__util = TLXUtil;", ctx, { filename: absSrc("js/render/three/tlx.js") });
  return ctx;
}

test("tierFacts: every one of the 16 device combinations matches the predicates it replaced", () => {
  const { __tlx: TLX } = bootTlx();
  for (let m = 0; m < 16; m++) {
    const isMobile = !!(m & 1), isWebKit = !!(m & 2), soft = !!(m & 4), phoneHw = !!(m & 8);
    const t = TLX.tierFacts(isMobile, isWebKit, soft, phoneHw);
    assert.deepEqual({ ...t }, { mobile: isMobile, webkit: isWebKit, soft, phoneHw,
      lite: !!(isMobile || isWebKit || soft),     // the retired _liteGpu
      desk: !isMobile && !isWebKit && !soft,       // the retired _deskTier
      ss: !isMobile && !soft }, "m=" + m);         // _ssOk, less its TLXAA term
    assert.equal(Object.isFrozen(t), true);
  }
});

// Lines of create() (comments out) that still spell a retired predicate; each list must be empty.
const offenders = (re, drop = []) => {
  let body = code(fnSource(TLX_SRC, "async function create(canvas, opts) {"));
  for (const decl of drop) body = body.replace(fnSource(body, decl), "");
  return body.split("\n").filter((l) => re.test(l)).map((l) => l.trim());
};

test("create() spells the tier once: no _liteGpu / _deskTier copy, no bare `!isMobile && _gfxx(`", () => {
  assert.deepEqual(offenders(/const _liteGpu\b|const _deskTier\b|!isMobile && _gfxx\(/), []);
});

test("one isWebGPU(): no inline .isWebGPUBackend in create() outside it and bootRenderer", () => {
  assert.deepEqual(offenders(/\.isWebGPUBackend\b/, ["async function bootRenderer(forceWebGL, texAsk) {", "function isWebGPU() {"]), [],
    "route these through isWebGPU()");
});

// #7926 m2: every js/render/three/ module asks tlx.js's isWebGPU() (handed in as ctx/env.isWebGPU). The only raw reads
// left are about a renderer or backend that is NOT the bound one, so isWebGPU() cannot answer them without moving init:
// bootRenderer's own renderer and installUboRangeMerge (called from it, before `renderer` is assigned),
// disposeKeepingContext's half-booted renderer, and tlx-mem's row(), which takes the backend that owns a census row.
// Since #11765 those read through TLXUtil.isWebGPUBackend, whose body is the one raw read left.
const RAW_OK = {
  "tlx.js": ["async function bootRenderer(forceWebGL, texAsk) {", "function isWebGPU() {", "function disposeKeepingContext(r) {"],
  "tlx-util.js": ["function installUboRangeMerge(backend, revision) {", "function isWebGPUBackend(be) {"],
  "tlx-mem.js": ["function row(T, tex, owner, backend) {"],
};
test("one isWebGPU() across js/render/three: no raw .isWebGPUBackend read outside the named non-bound sites", () => {
  const dir = new URL("../../js/render/three/", import.meta.url);
  const left = [];
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".js")).sort()) {
    let body = code(fs.readFileSync(new URL(f, dir), "utf8"));
    for (const decl of RAW_OK[f] || []) body = body.replace(fnSource(body, decl), "");
    body.split("\n").forEach((l) => { if (/\.isWebGPUBackend\b/.test(l)) left.push(f + ": " + l.trim()); });
  }
  assert.deepEqual(left, [], "route these through ctx.isWebGPU / env.isWebGPU (tlx.js's isWebGPU())");
});

test("isWebGPU() answers exactly like the inline spelling it replaced, for every backend shape", () => {
  const src = fnSource(code(TLX_SRC), "function isWebGPU() {");
  const TLXUtil = bootTlx().__util;   // the closure delegates to TLXUtil.isWebGPU (#11765)
  const isWebGPU = (renderer) => vm.runInNewContext(src + "\nisWebGPU();", { renderer, TLXUtil }, { filename: absSrc("js/render/three/tlx.js") });
  const old = (r) => !!(r.backend && r.backend.isWebGPUBackend);
  for (const r of [{}, { backend: null }, { backend: {} }, { backend: { isWebGPUBackend: false } }, { backend: { isWebGPUBackend: true } },
    { backend: { isWebGLBackend: true } }]) {
    assert.equal(isWebGPU(r), old(r), JSON.stringify(r));
    assert.equal(!!r.backend && !isWebGPU(r), !!(r.backend && !r.backend.isWebGPUBackend), "liteTier's webgl2 argument " + JSON.stringify(r));
  }
  assert.equal(isWebGPU(undefined), false, "before the bind: false, not a throw (releaseGeoMirrors' old `renderer &&` guard)");
});

test("apex26.tlxTagDiscard: the polarity table of its one reader", () => {
  const ctx = bootTlx();
  const on = (store) => { ctx.localStorage = store; return ctx.__util.tagDiscardOn(); };
  const val = (v) => ({ getItem: (k) => (k === "apex26.tlxTagDiscard" ? v : null) });
  assert.deepEqual([on(val(null)), on(val("0")), on(val("1")), on(val("off")), on({ getItem() { throw new Error("SecurityError"); } })],
    [true, false, true, true, true], 'absent / "0" / "1" / junk / storage throws: only "0" keeps the stores');
  delete ctx.localStorage;
  assert.equal(ctx.__util.tagDiscardOn(), true, "no storage at all: on");
});

test("apex26.tlxTagDiscard has one reader: tlx.js, tlx-post.js and tlx-shadow.js never name the key", () => {
  const named = ["js/render/three/tlx.js", "js/render/three/tlx-post.js", "js/render/three/tlx-shadow.js"]
    .filter((rel) => code(read(rel)).includes('"apex26.tlxTagDiscard"'));
  assert.deepEqual(named, []);
});
