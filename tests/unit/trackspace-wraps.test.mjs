/* #7927 m2a — TrackSpace.wrapS against the five private copies it replaces, and
 * TrackSpace.currentId against the camera tuner's old track-id expression.
 * The old bodies are fixtures: a cell that disagrees stays named, not unified
 * in the fixture. Call sites all use the helper (see the source lines below).
 * Run: node --test tests/unit/trackspace-wraps.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

// Copied from the tip before the re-point. Signatures match the call sites.
function extraRigs(track, s) {
  const L = track.total;
  let v = s % L;
  return v < 0 ? v + L : v;
}
function flyby(track, s) {
  const total = track.total || 1;
  return ((s % total) + total) % total;
}
function trackside(track, s) {
  const L = track.total || 1;
  s %= L; return s < 0 ? s + L : s;
}
function vantage(track, s) {
  const L = track.total; s %= L; return s < 0 ? s + L : s;
}
function gameWrap(track, s) {
  const L = track.total; s %= L; return s < 0 ? s + L : s;
}
/** js/track/core/line.js private wrapS(L, s) before m2a — length scalar, not a track. */
function lineLength(L, s) {
  s %= L; if (s < 0) s += L; return s;
}
function oldCurrentId(G) {
  return G.track && G.track.def && G.track.def.id || G.track && G.track.id || G.store.get("trackId", null);
}

const COPIES = [
  ["extra-rigs", extraRigs],
  ["flyby-seq", flyby],
  ["trackside", trackside],
  ["vantage", vantage],
  ["game", gameWrap],
];

// Object.is distinguishes -0 from +0 and NaN from NaN. Shown that way in the row name.
const shown = (n) => Number.isNaN(n) ? "NaN" : Object.is(n, -0) ? "-0" : String(n);

function cases(total) {
  return [
    ["wrap(-5)", -5],
    ["wrap(total)", total],
    ["wrap(2*total+1)", 2 * total + 1],
    ["wrap(-0)", -0],
  ];
}

function loadTrackSpace() {
  const sandbox = { console, Math, Object, Number };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(read("js/track/core/space.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/track/core/space.js") });
  return sandbox.TrackSpace;
}

// Chosen helper: trackside's single remainder plus the `|| 1` guard. Flyby's
// second modulo moves an in-range arc by an ulp; that form on game.js wrapS
// changed the driving model (AI vmax, pit-wall, trackFrom). total 0 cannot
// be built (tracks.js throws unless total > 1). -0 and +0 index the same sample.
const DISAGREE = [
  "flyby-seq total=1000 wrap(-0): old=0 helper=-0",
  "extra-rigs total=0 wrap(-5): old=NaN helper=-0",
  "flyby-seq total=0 wrap(-5): old=0 helper=-0",
  "vantage total=0 wrap(-5): old=NaN helper=-0",
  "game total=0 wrap(-5): old=NaN helper=-0",
  "extra-rigs total=0 wrap(total): old=NaN helper=0",
  "vantage total=0 wrap(total): old=NaN helper=0",
  "game total=0 wrap(total): old=NaN helper=0",
  "extra-rigs total=0 wrap(2*total+1): old=NaN helper=0",
  "vantage total=0 wrap(2*total+1): old=NaN helper=0",
  "game total=0 wrap(2*total+1): old=NaN helper=0",
  "extra-rigs total=0 wrap(-0): old=NaN helper=-0",
  "flyby-seq total=0 wrap(-0): old=0 helper=-0",
  "vantage total=0 wrap(-0): old=NaN helper=-0",
  "game total=0 wrap(-0): old=NaN helper=-0",
];

test("TrackSpace.wrapS matches the play copies on a real lap; disagreements are the named cells", () => {
  const TrackSpace = loadTrackSpace();
  const disagree = [];
  for (const total of [1000, 0]) {
    const track = { total };
    for (const [label, s] of cases(total)) {
      const got = TrackSpace.wrapS(track, s);
      if (total > 0) {
        assert.equal(Object.is(got, gameWrap(track, s)), true, `helper vs game total=${total} ${label}`);
        assert.equal(Object.is(got, trackside(track, s)), true, `helper vs trackside total=${total} ${label}`);
      }
      for (const [name, fn] of COPIES) {
        const old = fn(track, s);
        if (!Object.is(old, got)) disagree.push(`${name} total=${total} ${label}: old=${shown(old)} helper=${shown(got)}`);
      }
    }
  }
  assert.deepEqual(disagree, DISAGREE);
  // A second modulo is not a no-op on an in-range arc. The helper must stay
  // on the single remainder or the driving-model pins move.
  const lap = { total: 5793.25 }, s = 8.376071428571427;
  assert.equal(Object.is(TrackSpace.wrapS(lap, s), gameWrap(lap, s)), true);
  assert.equal(Object.is(TrackSpace.wrapS(lap, s), flyby(lap, s)), false);
});

test("wrapS preserves signed zero, seam rounding and input coercion", () => {
  const { wrapS } = loadTrackSpace();
  const lap = { total: 5793.25 };
  for (const [s, expected] of [
    [-0, -0], [-lap.total, -0], [lap.total, 0], [-1e-14, 0], [Number.MIN_VALUE, Number.MIN_VALUE],
    [NaN, NaN], [Infinity, NaN], [-Infinity, NaN], ["14.5", 14.5], [null, 0], [true, 1],
  ]) assert.strictEqual(wrapS(lap, s), expected, shown(s));
  assert.strictEqual(wrapS({ total: 0 }, 1.125), 0.125);
  let reads = 0;
  const length = { valueOf() { reads++; return 8; } };
  assert.strictEqual(wrapS({ total: length }, 9), 1);
  assert.equal(reads, 1);
});

test("line.js length-form wrapS matches TrackSpace.wrapS on built laps; s===L and negatives", () => {
  const TrackSpace = loadTrackSpace();
  for (const L of [5793.25, 1000]) {
    const samples = [-5, -0, 0, L, L + 0.25, 2 * L + 1];
    for (const s of samples) {
      const got = TrackSpace.wrapS({ total: L }, s);
      assert.equal(Object.is(got, lineLength(L, s)), true, `L=${L} s=${shown(s)}`);
    }
  }
  assert.equal(read("js/track/core/line.js").includes("function wrapS"), false);
  assert.ok(read("js/track/core/line.js").includes("TrackSpace.wrapS({ total: L }"));
});

test("camera wrap copies are one-line calls and game.js wrapS stays a one-line call", () => {
  const defLine = (file, re) => read(file).split("\n").filter((l) => re.test(l));
  assert.deepEqual(defLine("js/camera/extra-rigs.js", /function wrapS|const wrapS =/),
    ["  const wrapS = (track, s) => TrackSpace.wrapS(track, s);"]);
  assert.deepEqual(defLine("js/camera/flyby-seq.js", /function wrapS|const wrapS =/),
    ["  const wrapS = (track, s) => TrackSpace.wrapS(track, s);"]);
  assert.deepEqual(defLine("js/camera/trackside.js", /function wrapS|const wrapS =/),
    ["  const wrapS = (track, s) => TrackSpace.wrapS(track, s);"]);
  assert.deepEqual(defLine("js/camera/vantage.js", /function _vWrapS|const _vWrapS =/),
    ["const _vWrapS = (v) => TrackSpace.wrapS(_vTrack, v);"]);
  const gameRel = "js/game" + ".js";
  assert.deepEqual(defLine(gameRel, /^function wrapS\(/),
    ["function wrapS(s) { return TrackSpace.wrapS(track, s); }"]);
  assert.equal(defLine("js/camera/tuner-panel.js", /currentId/).length, 1);
  assert.equal(defLine("js/camera/tuner-panel.js", /TrackSpace\.currentId\(G\)/)[0].trim(),
    "const trackId = TrackSpace.currentId(G);");
});

test("TrackSpace.currentId: unset track, id only, store fallback, def.id wins", () => {
  const { currentId } = loadTrackSpace();
  const store = (id) => ({ get: (k, d) => (k === "trackId" ? id : d) });
  const cases = [
    [{ store: store("spa") }, "spa"],
    [{ track: null, store: store("spa") }, "spa"],
    [{ track: { id: "monza" }, store: store("spa") }, "monza"],
    [{ track: { def: {} }, store: store("spa") }, "spa"],
    [{ track: {}, store: store("bahrain") }, "bahrain"],
    [{ track: { def: { id: "silverstone" }, id: "monza" }, store: store("spa") }, "silverstone"],
  ];
  for (const [G, want] of cases) {
    assert.equal(currentId(G), want);
    assert.equal(currentId(G), oldCurrentId(G));
  }
});

// #10718 R7: a tiny negative plus total rounded to total, outside [0, total).
test("TrackSpace.wrapS stays in [0, total) for a tiny negative arc", () => {
  const TrackSpace = loadTrackSpace();
  const t = { total: 3295.7 };
  assert.ok(TrackSpace.wrapS(t, -1e-14) < t.total, "wrap(-1e-14) is below total");
  assert.ok(TrackSpace.wrapS(t, -1e-14) >= 0);
  assert.ok(TrackSpace.wrapS(t, -0) === 0, "wrap(-0) is zero");
  assert.equal(TrackSpace.wrapS(t, -5), t.total - 5);
  assert.equal(TrackSpace.wrapS(t, 3295.7), 0);
  assert.equal(TrackSpace.wrapS(t, 12), 12);
  assert.ok(Number.isNaN(TrackSpace.wrapS(t, NaN)), "NaN stays NaN");
});
