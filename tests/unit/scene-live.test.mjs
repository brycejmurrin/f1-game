// scene-live.test.mjs — the garage LIVE atlas on a LAZY_CIRCUIT meta stub (10-F3).
//
// `Tracks.LIST` entries are meta stubs until a circuit hydrates; `fromRaw` installs a
// `points` getter on every one, and on a stub it THROWS ('has no path'). paintLive used to
// read it unguarded, so the throw aborted the whole atlas (flag, sign, banners, career
// footer) behind scene.js's catch, and ctxKey never changed when the circuit hydrated, so
// nothing repainted it. Runs the real modules in a node:vm — no browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";
import { ROOT, read } from "../helpers/root.mjs";


let resident = false;
const sandbox = {
  console, Math, Object, Array, Number, String, JSON, Float32Array, Uint16Array, Uint32Array, isFinite, parseFloat, parseInt, Date,
  Log: { info() {}, warn() {}, error() {}, debug() {}, enabled: () => false },
  LiveryTex: {},
  Tracks: { circuitPayloadResident: () => resident },
};
const vctx = withM4(vm.createContext(sandbox));
for (const f of ["js/track/core/geom.js", "js/track/core/pit.js", "js/garage/scene-prims.js", "js/garage/scene-equipment.js",
                 "js/garage/scene-live.js", "js/garage/scene-dress.js", "js/garage/experience.js", "js/garage/scene.js"])
  vm.runInContext(read(f), vctx, { filename: absSrc(f) });
const GarageLive = vm.runInContext("GarageLive", vctx);
const GarageScene = vm.runInContext("GarageScene", vctx);

/** A canvas whose 2D context records fillText and swallows everything else. */
function fakeCanvas() {
  const texts = [], strokes = { n: 0 };
  const c2d = new Proxy({}, {
    get(t, k) {
      if (k === "fillText") return (s) => texts.push(String(s));
      if (k === "stroke") return () => { strokes.n++; };
      if (k === "createRadialGradient") return () => ({ addColorStop() {} });
      return k in t ? t[k] : () => {};
    },
    set(t, k, v) { t[k] = v; return true; },
  });
  return { cv: { getContext: () => c2d }, texts, strokes };
}

const stub = () => {
  const e = { id: "spa", name: "Spa-Francorchamps", country: "Belgium", _metaOnly: true };
  Object.defineProperty(e, "points", { get() { throw new Error('Tracks: circuit "spa" has no path'); } });
  return e;
};
const TEAM = { id: "mclaren", name: "McLaren", short: "MCL", drivers: [{ name: "A", code: "AAA", num: 4 }] };
const LIV = { c1: [0.95, 0.45, 0.05], c2: [0.05, 0.05, 0.06], accent: [0.1, 0.7, 0.9] };

test("paintLive on an unhydrated stub paints the rest of the atlas instead of throwing", () => {
  const { cv, texts, strokes } = fakeCanvas();
  assert.doesNotThrow(() => GarageLive.paintLive(cv, TEAM, LIV, { track: stub(), weather: "dry" }), "stub .points threw out of paintLive");
  assert.ok(texts.some((t) => /SPA-FRANCORCHAMPS GP/.test(t)), "the next-race sign (after the map) never painted");
  assert.ok(texts.some((t) => /BELGIUM/.test(t)), "the footer never painted");
  assert.equal(strokes.n, 0, "a map was stroked for a circuit with no points");
});

test("paintLive still draws the map once the circuit has points", () => {
  const { cv, strokes } = fakeCanvas();
  const t = { id: "x", name: "X", country: "UK", points: [[0, 0, 0], [10, 0, 0], [10, 0, 10], [0, 0, 10]] };
  GarageLive.paintLive(cv, TEAM, LIV, { track: t });
  assert.ok(strokes.n >= 2, "the track map was not drawn");
});

test("ctxKey changes when the circuit hydrates, so the live atlas repaints", () => {
  const t = stub();
  resident = false;
  const before = GarageScene.ctxKey({ track: t });
  resident = true;
  const after = GarageScene.ctxKey({ track: t });
  resident = false;
  assert.notEqual(before, after, "hydration did not re-key the room");
  assert.equal(GarageScene.ctxKey({ track: t }), before, "the key is not stable for an unchanged stub");
});

test("paintLive paints a real flag, never the #555 fallback, for every circuit country (#7721)", () => {
  const w = { TrackDefs: [] };
  vm.runInContext(read("js/track/circuit-meta.js"), vm.createContext({ window: w }), { filename: absSrc("js/track/circuit-meta.js") });
  const countries = [...new Set(w.TrackDefs.map((d) => d.country))];
  assert.ok(countries.length > 20 && countries.includes("Sweden"));
  const bad = [];
  for (const country of countries) {
    let fill = "", fallback = false;
    const c2d = new Proxy({}, {
      get(t, k) {
        if (k === "fillRect") return (x, y) => { if (x < 128 && y >= 384 && fill === "#555") fallback = true; };
        return k in t ? t[k] : () => ({ addColorStop() {} });
      },
      set(t, k, v) { t[k] = v; if (k === "fillStyle") fill = v; return true; },
    });
    GarageLive.paintLive({ getContext: () => c2d }, TEAM, LIV, { track: { id: "x", name: "X", country, points: [[0, 0, 0], [10, 0, 0], [10, 0, 10]] } });
    if (fallback) bad.push(country);
  }
  assert.deepEqual(bad, []);
});

/** A 2D context that records every fillRect with the fillStyle it was filled with. */
function recordingCanvas() {
  const rects = [], texts = [];
  const c2d = new Proxy({ fillStyle: "" }, {
    get(t, k) {
      if (k === "fillRect") return (x, y, w, h) => rects.push({ x, y, w, h, fill: String(t.fillStyle).toLowerCase() });
      if (k === "fillText") return (s) => texts.push(String(s));
      if (k === "createRadialGradient") return () => ({ addColorStop() {} });
      return k in t ? t[k] : () => {};
    },
    set(t, k, v) { t[k] = v; return true; },
  });
  return { cv: { getContext: () => c2d }, rects, texts };
}
const GarageExperience = vm.runInContext("GarageExperience", vctx);

test("the Japan flag is a white field with a disc: no red band across the flag (#11203 h1)", () => {
  const { cv, rects } = recordingCanvas();
  GarageLive.paintLive(cv, TEAM, LIV, { track: { id: "suzuka", name: "Suzuka", country: "Japan" } });
  // L_FLAG is x 0..128, y 384..448; the disc is an arc, never a fillRect.
  const flag = rects.filter((r) => r.y >= 384 && r.y < 448 && r.x === 0);
  assert.ok(flag.length >= 1, "no flag stripes were painted");
  assert.ok(!flag.some((r) => r.fill === "#bc002d" && r.w >= 128), "a #bc002d band covers the full flag width behind the disc");
});

test("an active career's board owns banner 1: paintLive skips it, paintCareer paints it once (#11203 h2)", () => {
  const achievements = { active: true, facility: 3, facilityMax: 8, wins: 2, podiums: 5, titles: 0 };
  const LIVP = { ...LIV, sponsors: undefined };
  const ctx = { track: { id: "x", name: "X", country: "UK" }, career: true, achievements, sponsor: { label: "Backer" } };
  const { cv, rects, texts } = recordingCanvas();
  GarageLive.paintLive(cv, TEAM, LIVP, ctx);
  const band1 = (r) => r.y >= 320 && r.y < 384 && r.x === 0;
  assert.equal(rects.filter(band1).length, 0, "paintLive painted banner 1 under the career board");
  GarageExperience.paintCareer(cv, ctx);
  assert.equal(rects.filter(band1).length, 1, "banner 1 was not painted exactly once (by the career board)");
  assert.equal(texts.filter((t) => /RESEARCH FACILITY 3 \/ 8/.test(t)).length, 1);
  // Without a career both banners paint, partner names on banner 1.
  const free = recordingCanvas();
  GarageLive.paintLive(free.cv, TEAM, LIVP, { track: ctx.track });
  assert.equal(free.rects.filter(band1).length, 2, "free play lost banner 1 (field + accent strip)");
});
