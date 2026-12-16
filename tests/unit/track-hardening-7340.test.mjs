/* track-hardening-7340.test.mjs — #7340 members 1 and 2: the TrackGeom emitter
 * guards (addBox finite check, emit's zero-normal faces, addMountain's _mat
 * restore) and the TrackLine bake gaps (one hint per corner; a corner-free
 * track still bakes lineK, so pathK is the road's curvature, not 0).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const root = new URL("../../", import.meta.url);
const ctx = { console, Math, Number, Object, Float32Array, Set };
vm.createContext(ctx);
for (const f of ["js/core/log.js", "js/core/mat4.js", "js/track/core/geom.js", "js/track/core/space.js", "js/track/core/line.js"])
  vm.runInContext(readFileSync(new URL(f, root), "utf8").replace(/^const /mg, "var "), ctx, { filename: absSrc(f) });
const G = ctx.TrackGeom, TL = ctx.TrackLine;
const acc = () => ({ pos: [], nrm: [], col: [], idx: [], mat: [] });

test("addBox: a NaN centre, size or basis emits nothing", () => {
  for (const [c, sz, basis] of [
    [[NaN, 0, 0], [1, 1, 1]],
    [[0, 0, 0], [1, NaN, 1]],
    [[0, 0, 0], [1, 1, 1], [[1, 0, 0], [0, NaN, 0], [0, 0, 1]]],
  ]) {
    const out = acc();
    assert.equal(G.addBox(out, c, sz, [1, 1, 1], basis), false);
    assert.equal(out.pos.length, 0);
    assert.equal(out.idx.length, 0);
  }
  const ok = acc();
  G.addBox(ok, [0, 0, 0], [1, 1, 1], [1, 1, 1]);
  assert.equal(ok.pos.length, 6 * 4 * 3, "a finite box still emits its 24 verts");
});

test("emit: a quad whose first triple is degenerate (a cone tip) still gets a unit normal", () => {
  const out = acc();
  // verts 0 and 1 coincide; the face lies in the y = 0 plane
  G.emit(out, [[0, 0, 0], [0, 0, 0], [1, 0, 1], [1, 0, 0]], [1, 1, 1]);
  assert.equal(out.pos.length, 12);
  const [nx, ny, nz] = out.nrm;
  assert.ok(Math.abs(Math.hypot(nx, ny, nz) - 1) < 1e-9, `normal ${nx},${ny},${nz} is not unit`);
  assert.ok(Math.abs(Math.abs(ny) - 1) < 1e-9, "the normal is the plane's");
});

test("emit: a fully degenerate face is dropped, not emitted with a zero normal", () => {
  const out = acc();
  assert.equal(G.emit(out, [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]], [1, 1, 1]), false);   // collinear
  assert.equal(G.emit(out, [[1, 2, 3], [1, 2, 3], [1, 2, 3]], [1, 1, 1]), false);               // a point
  assert.equal(out.pos.length, 0);
  assert.equal(out.idx.length, 0);
});

test("addMountain restores the caller's out._mat", () => {
  const out = acc();
  out._mat = G.MAT.CONCRETE != null ? G.MAT.CONCRETE : 7;
  const m0 = out._mat;
  G.addMountain(out, [0, 0, 0], 100, 60, { seg: 10, seed: 3 });
  assert.equal(out._mat, m0);
  const und = acc();
  G.addMountain(und, [0, 0, 0], 100, 60, { seg: 10, seed: 3 });
  assert.equal(und._mat, undefined, "an accumulator with no material keeps none");
});

// A synthetic track: n nodes, `hw` half-width, curvature from a function of s.
function track(total, hwv, kOf) {
  const n = Math.round(total / 4), ds = total / n;
  const curv = new Float32Array(n), hw = new Float32Array(n);
  for (let i = 0; i < n; i++) { curv[i] = kOf(i * ds, total); hw[i] = hwv; }
  return { n, total, curv, hw };
}
const cornerAt = (s0, len, k) => (s) => (s >= s0 && s < s0 + len ? k : 0);

test("lineHints: two hints that snap to one corner shift it once, not twice", () => {
  const one = track(2000, 7, cornerAt(1000, 60, 0.02));
  one.def = { id: "syn1", turns: [1030 / 2000], lineHints: [{ turn: 1, apexShift: 16 }] };
  TL.bake(one);
  const two = track(2000, 7, cornerAt(1000, 60, 0.02));
  two.def = { id: "syn2", turns: [1030 / 2000, 1040 / 2000], lineHints: [{ turn: 1, apexShift: 16 }, { turn: 2, apexShift: 16 }] };
  TL.bake(two);
  assert.equal(two.lineCorners.length, 1);
  assert.ok(Math.abs(two.lineCorners[0].sApex - one.lineCorners[0].sApex) < 1e-6,
    `apex at ${two.lineCorners[0].sApex}, one hint puts it at ${one.lineCorners[0].sApex}`);
});

test("a corner-free track (|k| < K_ON everywhere) still bakes lineK: pathK is the road's curvature", () => {
  const k = TL.K_ON * 0.5;
  const t = TL.bake(track(2000, 7, () => k));
  assert.equal(t.lineCorners.length, 0);
  assert.ok(t.lineK, "lineK baked");
  assert.ok(t.attackQ && t.toTurnIn, "the attack tables are baked too");
  for (const s of [0, 333, 1000, 1999]) assert.ok(Math.abs(TL.pathK(t, s) - k) < 1e-6, `pathK(${s}) = ${TL.pathK(t, s)}, road k = ${k}`);
});

// #12419 M1: open() and close() reset the map canvas but not the elevation
// profile, so a drag left live by closing the screen carried into the next visit.
// The TRACK DESIGNER booted over the real engine and a minimal DOM (the
// track-designer-dom harness, trimmed to what the profile needs).
test("closing the designer mid profile-drag leaves the profile idle on reopen (#12419 M1)", async () => {
  const { bootEditor } = await import("../helpers/editor-vm.mjs");
  const { makeDom } = await import("../helpers/mini-dom.mjs");
  const files = ["js/editor/followup-tools.js", "js/ui/dom.js", "js/data/settings-defaults.js", "js/ui/scale.js", "js/editor/scenery-preview.js", "js/editor/canvas.js", "js/editor/elev-presets.js", "js/editor/zones.js", "js/editor/profile.js", "js/editor/scenery-panel.js", "js/editor/selection-panel.js", "js/editor/bridge-panel.js", "js/editor/workspace.js", "js/editor/designer-share-card.js", "js/editor/designer.js"];
  const b = bootEditor(), dctx = b.ctx;
  const dom = makeDom({ tagFor: (id) => (id === "trackdesigner" ? "dialog" : id === "td-close" ? "button" : "div") });
  const arcs = [];
  const noop2d = new Proxy({}, { get: (t, k) => (k === "measureText" ? (s) => ({ width: String(s).length * 6 }) : k === "arc" ? (x, y, r) => arcs.push({ x, y, r }) : k === "clearRect" ? () => { arcs.length = 0; } : () => {}), set: () => true });
  const mkEl = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = mkEl(tag);
    if (String(tag).toLowerCase() === "canvas") { el.getContext = () => noop2d; el._rect = { left: 0, top: 0, right: 640, bottom: 400, width: 640, height: 400 }; }
    return el;
  };
  dom.document.createTextNode = (s) => ({ nodeType: 3, tagName: "#text", textContent: String(s), children: [], dataset: {}, classList: { contains: () => false }, getAttribute: () => null, hasAttribute: () => false });
  Object.assign(dctx, { document: dom.document, requestAnimationFrame: (fn) => setTimeout(fn, 0), queueMicrotask: (fn) => Promise.resolve().then(fn), setTimeout, clearTimeout, devicePixelRatio: 1, addEventListener: () => {} });
  for (const f of files) vm.runInContext(readFileSync(new URL(f, root), "utf8").replace(/^const\b/gm, "var"), dctx, { filename: absSrc(f) });
  let prof = null, canvas = null;
  const real = dctx.DesignerProfile;
  dctx.DesignerProfile = Object.assign({}, real, { create(c, hooks) {
    canvas = c; c._rect = { left: 0, top: 0, right: 640, bottom: 72, width: 640, height: 72 };
    prof = real.create(c, hooks); return prof;
  } });
  const D = dctx.TrackDesigner;
  D.init({ soundOn: false, trackIdx: 0 }, { custom: b.C, root: dom.byId("trackdesigner") });
  D.open(); D.randomise(7); D.preview(); D.setMode("elevation");
  assert.ok(prof, "the screen mounted its elevation profile");
  prof.resize();
  const grips = arcs.slice(-D.state().design.pts.length);
  assert.ok(grips.length > 4, `the profile drew its grips (${grips.length})`);
  const fire = (type, x, y) => dom.dispatch(canvas, { type, pointerId: 1, pointerType: "mouse", button: 0, clientX: x, clientY: y });
  fire("pointerdown", grips[4].x, grips[4].y);
  fire("pointermove", grips[4].x, grips[4].y - 20);
  assert.equal(prof.busy(), true, "the drag is live before close");
  D.close();
  assert.equal(prof.busy(), false, "close drops the live drag");
  fire("pointerdown", grips[4].x, grips[4].y);
  fire("pointermove", grips[4].x, grips[4].y - 20);
  assert.equal(prof.busy(), true);
  D.open();
  assert.equal(prof.busy(), false, "open starts the profile idle");
  D.close();
});
