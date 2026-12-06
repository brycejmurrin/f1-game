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

// Chosen helper: flyby's `|| 1` double-mod. The other four differ only where a
// built lap cannot exist (tracks.js throws unless total > 1) or where the
// result is -0 rather than +0 (same sample index, same comparisons).
const DISAGREE = [
  "extra-rigs total=1000 wrap(-0): old=-0 helper=0",
  "trackside total=1000 wrap(-0): old=-0 helper=0",
  "vantage total=1000 wrap(-0): old=-0 helper=0",
  "game total=1000 wrap(-0): old=-0 helper=0",
  "extra-rigs total=0 wrap(-5): old=NaN helper=0",
  "trackside total=0 wrap(-5): old=-0 helper=0",
  "vantage total=0 wrap(-5): old=NaN helper=0",
  "game total=0 wrap(-5): old=NaN helper=0",
  "extra-rigs total=0 wrap(total): old=NaN helper=0",
  "vantage total=0 wrap(total): old=NaN helper=0",
  "game total=0 wrap(total): old=NaN helper=0",
  "extra-rigs total=0 wrap(2*total+1): old=NaN helper=0",
  "vantage total=0 wrap(2*total+1): old=NaN helper=0",
  "game total=0 wrap(2*total+1): old=NaN helper=0",
  "extra-rigs total=0 wrap(-0): old=NaN helper=0",
  "trackside total=0 wrap(-0): old=-0 helper=0",
  "vantage total=0 wrap(-0): old=NaN helper=0",
  "game total=0 wrap(-0): old=NaN helper=0",
];

test("TrackSpace.wrapS matches flyby on every row; the other copies disagree only on the named cells", () => {
  const TrackSpace = loadTrackSpace();
  const disagree = [];
  for (const total of [1000, 0]) {
    const track = { total };
    for (const [label, s] of cases(total)) {
      const got = TrackSpace.wrapS(track, s);
      assert.equal(Object.is(got, flyby(track, s)), true, `helper vs flyby-seq total=${total} ${label}`);
      for (const [name, fn] of COPIES) {
        const old = fn(track, s);
        if (!Object.is(old, got)) disagree.push(`${name} total=${total} ${label}: old=${shown(old)} helper=${shown(got)}`);
      }
    }
  }
  assert.deepEqual(disagree, DISAGREE);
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
