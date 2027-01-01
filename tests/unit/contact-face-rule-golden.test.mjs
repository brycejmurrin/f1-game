/* contact-face-rule-golden.test.mjs — #8028 / #7893 m1.
 *
 * The pit face (v >= 0.98, inset 1.1) and the exit-wall face (wide band inside
 * exitRoadM, inset 1.15) used to be spelled at three sites, with the station
 * index `((round(s / total * n) % n) + n) % n` copied beside each one.
 * wallLimits (current s), wallLimits (previous face) and pitWallX must stay
 * equal to that spelling. The synthetic cases are hand numbers. The circuit
 * half samples three built tracks and pins one digest of the live outputs, so
 * a later edit of the helper is equal to the code this file was written against.
 *
 * Run: node --test tests/unit/contact-face-rule-golden.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";

const require = createRequire(import.meta.url);
const SRC = readFileSync(new URL("../../js/physics/contact-geometry.js", import.meta.url), "utf8");
const EXIT_W = 0.75;
const VERGE = 4;
const HW = 6;

function loadGeometry() {
  const ctx = vm.createContext({
    Math, Number, Object,
    TrackPit: { EXIT_WALL_W: EXIT_W },
    Tracks: {
      wallAt: () => 20,
      postLimits(_track, _s, _x, out) {
        out.r = Infinity; out.l = Infinity; out.minOut = 0; out.side = 0;
      },
    },
  });
  vm.runInContext(SRC, ctx, { filename: absSrc("js/physics/contact-geometry.js") });
  return vm.runInContext("ContactGeometry", ctx);
}

const C = loadGeometry();

function road(pit) {
  return { n: 10, total: 100, hw: Array(10).fill(HW), posts: [], pit };
}
function pitOf(extra) {
  return Object.assign({
    side: 1, sOut: 0, exitRoadM: 0,
    v: Array(10).fill(0), w: Array(10).fill(0),
    bands: { verge: VERGE }, off: { fastIn: 2 },
  }, extra);
}
function limits(track, s, x, previous) {
  return C.wallLimits(track, s, x, {}, {}, previous);
}

test("pit face: v >= 0.98, inset 1.1, at the current station and at pitWallX", () => {
  const pit = pitOf();
  pit.v[2] = 0.98;
  pit.v[3] = 0.98;
  const t = road(pit);
  const inside = limits(t, 20, 0, null);
  assert.equal(inside.r, HW + VERGE - 1.1);
  assert.equal(inside.l, 20);
  assert.equal(inside.laneMin, 0);
  assert.equal(inside.side, 1);
  assert.equal(C.pitWallX(t, 20), HW + VERGE - 1.1);
  assert.equal(C.pitWallAim(t, 20, 20, 9), HW + VERGE - 1.1 - 0.35);
  const outside = limits(t, 20, 30, null);
  assert.equal(outside.r, 20);
  assert.equal(outside.l, 20);
  assert.equal(outside.laneMin, HW + 2 + 1);
  assert.equal(outside.side, 1);
  assert.equal(C.pitWallX(t, 25), HW + VERGE - 1.1, "Math.round(2.5) lands on the next station");
  pit.v[2] = 0.979;
  assert.equal(C.pitWallX(t, 20), 0, "0.979 is not a pit face");
});

test("exit wall: width at EXIT_WALL_W, inset 1.15, and the previous face can flip the side", () => {
  const pit = pitOf({ exitRoadM: 100 });
  pit.v[2] = 1;
  pit.w[5] = EXIT_W;
  const t = road(pit);
  const face = HW + VERGE * 0 - 1.15;
  assert.equal(C.pitWallX(t, 50), face);
  const inside = limits(t, 50, 0, null);
  assert.equal(inside.r, face);
  assert.equal(inside.laneMin, 0);
  const outside = limits(t, 50, 30, null);
  assert.equal(outside.r, 20);
  assert.equal(outside.laneMin, HW + 0.30 + 1);
  const bare = limits(t, 50, 8, null);
  const held = limits(t, 50, 8, { s: 20, x: 8 });
  assert.equal(bare.laneMin, HW + 0.30 + 1, "x=8 is outside the exit face");
  assert.equal(bare.r, 20);
  assert.equal(held.r, face, "the previous pit face is wider, so the same x is inside it");
  assert.equal(held.laneMin, 0);
  pit.w[5] = EXIT_W - 0.01;
  assert.equal(C.pitWallX(t, 50), 0, "a narrower band is not an exit wall");
});

test("left-hand pit and no pit leave the plain walls", () => {
  const pit = pitOf({ side: -1 });
  pit.v[2] = 1;
  const t = road(pit);
  assert.equal(C.pitWallX(t, 20), -(HW + VERGE - 1.1));
  const inside = limits(t, 20, 0, null);
  assert.equal(inside.l, HW + VERGE - 1.1);
  assert.equal(inside.r, 20);
  assert.equal(inside.side, -1);
  const outside = limits(t, 20, -30, null);
  assert.equal(outside.l, 20);
  assert.equal(outside.laneMin, HW + 2 + 1);
  const none = road(null);
  assert.equal(C.pitWallX(none, 20), 0);
  assert.equal(limits(none, 20, 0, null).side, 0);
});

test("the station index wraps negative s and s past the lap", () => {
  const pit = pitOf({ sOut: 90, exitRoadM: 30 });
  pit.v[9] = 1;
  pit.v[1] = 1;
  pit.w[0] = 1;
  const t = road(pit);
  const pitX = HW + VERGE - 1.1;
  assert.equal(C.pitWallX(t, -10), pitX, "s=-10 rounds to station 9");
  assert.equal(C.pitWallX(t, 110), pitX, "s=110 rounds to station 1");
  assert.equal(limits(t, -10, 0, null).r, pitX);
  const exitX = HW + VERGE * 0 - 1.15;
  assert.equal(C.pitWallX(t, 0), exitX, "s=0 is 10 m past sOut=90, station 0, inside exitRoadM");
  assert.equal(limits(t, 0, 0, { s: -10, x: 0 }).r, exitX);
});

// Independent spelling of the pre-helper rule. The circuit half compares the
// live functions to this, station by station. It is the before-picture.
function spellIndex(track, s) {
  const n = track.n;
  return ((Math.round(s / track.total * n) % n) + n) % n;
}
function spellFace(track, s, exitW) {
  const p = track.pit;
  if (!p) return null;
  const k = spellIndex(track, s);
  const along = ((s - p.sOut) % track.total + track.total) % track.total;
  if (p.v[k] >= 0.98) return { k, lat: track.hw[k] + p.bands.verge, inset: 1.1, pit: true };
  if (p.w[k] >= exitW && along < p.exitRoadM)
    return { k, lat: track.hw[k] + p.bands.verge * p.v[k], inset: 1.15, pit: false };
  return null;
}
function spellLimits(track, s, x, previous, Tracks, exitW) {
  let wallR = Tracks.wallAt(track, s, 1), wallL = Tracks.wallAt(track, s, -1);
  let laneMin = 0, pitSd = 0;
  const p = track.pit;
  const pitX = previous ? previous.x : x;
  const prev = previous ? spellFace(track, previous.s, exitW) : null;
  const previousFace = prev ? prev.lat : null;
  const hit = spellFace(track, s, exitW);
  if (hit) {
    pitSd = p.side;
    const face = hit.lat;
    const inside = previousFace === null ? pitX * pitSd < face + 0.125 : pitX * pitSd < previousFace + 0.125;
    if (inside) {
      const lim = face - hit.inset;
      if (pitSd > 0) wallR = Math.min(wallR, lim); else wallL = Math.min(wallL, lim);
    } else if (hit.pit) laneMin = track.hw[hit.k] + p.off.fastIn + 1.0;
    else laneMin = face + 0.30 + 1.0;
  }
  if (track.posts && track.posts.length) {
    const postLim = {};
    Tracks.postLimits(track, s, previous ? previous.x : x, postLim);
    if (postLim.r < wallR) wallR = postLim.r;
    if (postLim.l < wallL) wallL = postLim.l;
    if (postLim.minOut > laneMin) { laneMin = postLim.minOut; pitSd = postLim.side; }
  }
  return { r: wallR, l: wallL, laneMin, side: pitSd };
}
function spellPitX(track, s, exitW) {
  const hit = spellFace(track, s, exitW);
  return hit ? track.pit.side * (hit.lat - hit.inset) : 0;
}
function spellAim(track, s, ahead, x, exitW) {
  const a = spellPitX(track, s, exitW), b = spellPitX(track, ahead, exitW);
  const w = a && (!b || Math.abs(a) < Math.abs(b)) ? a : b;
  return !w ? x : w > 0 ? Math.min(x, w - 0.35) : Math.max(x, w + 0.35);
}

function num(v) {
  if (typeof v !== "number") return String(v);
  if (Object.is(v, -0)) return "-0";
  return v.toString();
}
function same(a, b, msg) {
  assert.equal(num(a), num(b), msg);
}

// Blessed on the pre-helper tree (monza, spa, silverstone). A mismatch is a
// limit that moved. Re-read the three call sites before replacing the digest.
// #14130: re-blessed for the Lesmo 2 R=65 m fillet (monza wall limits move with the road; call sites
// unchanged; passes with js/circuits/monza.js and scenery/monza.js at base 0ee33507).
// #16383: re-blessed for silverstone alone, 15 nodes at s 3093-3149 on the right. A neon tower's limit is now its
// drawn face (js/track/scenery/city.js): the plinth stands 6.42 m out and the old limit ran 0.6 m into it. Monza and
// spa do not move; call sites unchanged; 16dc0f2451544f39 still passes with city.js at base d6e0436d.
const FACE_GOLDEN = "ddd08396d68ed531";

test("three circuits: wallLimits, previous face and pitWallX match the spelling", () => {
  const { buildContext } = require("../../tools/lib/track-build-vm.cjs");
  const env = buildContext({ assets: false });
  vm.runInContext(SRC.replace(/^const\b/gm, "var"), env.sandbox, { filename: absSrc("js/physics/contact-geometry.js") });
  const CG = env.sandbox.ContactGeometry;
  const Tracks = env.Tracks;
  const exitW = env.TrackPit.EXIT_WALL_W;
  const ids = ["monza", "spa", "silverstone"];
  const lines = [];
  let pitHits = 0, exitHits = 0, prevFlips = 0;
  const out = {};
  const post = {};
  for (const id of ids) {
    const def = Tracks.LIST.find((d) => d.id === id);
    assert.ok(def, id);
    const track = Tracks.build(def);
    try {
      assert.ok(track.pit, `${id} has a pit`);
      const n = track.n;
      for (let k = 0; k < n; k++) {
        const s = k / n * track.total;
        const face = spellFace(track, s, exitW);
        if (face && face.pit) pitHits++;
        else if (face) exitHits++;
        for (const x of [0, 30, -30]) {
          const prev = { s: s - 25, x: -x };
          for (const previous of [null, prev]) {
            const want = spellLimits(track, s, x, previous, Tracks, exitW);
            CG.wallLimits(track, s, x, out, post, previous);
            const where = `${id} s=${s.toFixed(2)} x=${x} prev=${previous ? "y" : "n"}`;
            same(out.r, want.r, where + " r");
            same(out.l, want.l, where + " l");
            same(out.laneMin, want.laneMin, where + " lane");
            same(out.side, want.side, where + " side");
            lines.push([num(out.r), num(out.l), num(out.laneMin), num(out.side)].join(" "));
            if (previous && (num(out.r) !== num(spellLimits(track, s, x, null, Tracks, exitW).r)
              || num(out.laneMin) !== num(spellLimits(track, s, x, null, Tracks, exitW).laneMin))) prevFlips++;
          }
        }
        const px = CG.pitWallX(track, s);
        same(px, spellPitX(track, s, exitW), `${id} pitWallX s=${s.toFixed(2)}`);
        const aim = CG.pitWallAim(track, s, s + 15, 0);
        same(aim, spellAim(track, s, s + 15, 0, exitW), `${id} pitWallAim s=${s.toFixed(2)}`);
        lines.push(num(px) + " " + num(aim));
      }
      for (const s of [-1, track.total + 1]) {
        const px = CG.pitWallX(track, s);
        same(px, spellPitX(track, s, exitW), `${id} wrap pitWallX ${s}`);
        CG.wallLimits(track, s, 0, out, post, { s: s - 10, x: 12 });
        const want = spellLimits(track, s, 0, { s: s - 10, x: 12 }, Tracks, exitW);
        same(out.r, want.r, `${id} wrap r ${s}`);
        same(out.l, want.l, `${id} wrap l ${s}`);
        lines.push([num(px), num(out.r), num(out.l), num(out.laneMin), num(out.side)].join(" "));
      }
    } finally {
      env.release(track);
      env.trim(0);
    }
  }
  assert.ok(pitHits > 0, "anti-vacuity: a pit face was sampled");
  assert.ok(exitHits > 0, "anti-vacuity: an exit wall was sampled");
  assert.ok(prevFlips > 0, "anti-vacuity: a previous face changed a limit");
  const digest = createHash("sha256").update(lines.join("\n")).digest("hex").slice(0, 16);
  assert.equal(digest, FACE_GOLDEN, `face golden ${digest} (pit ${pitHits}, exit ${exitHits}, flips ${prevFlips})`);
});
