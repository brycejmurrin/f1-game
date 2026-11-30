// Hungaroring pit-straight identity (#3317).
//
// Day/dry dual_lite orbit@0 used to read a neat European fir rank opposite a
// dark pit slab — not the straw-olive amphitheatre + white 2025 multi-storey
// paddock. Two mechanisms:
//   • forestEdge gap 8 on authored 0–0.18 / side +1 (near fir belt)
//   • Lombardy poplar row authored 0.23–0.34 / side +1 / gap 70 sat in the
//     S/F orbit sightline across the bowl (Cartesian ~44 m off the start
//     tangent) and read as firs
// Charcoal garage doors on hungaroring-pit-complex dominated the track face.
//
// This rebuilds hungaroring in track-build-vm and asserts:
//   1. No tall slim FOLIAGE within 55 m Cartesian of the S/F tangent on the
//      tribune side (orbit@0 sightline across the bowl) — the survey failure
//      mode. (Nearest-node gap checks false-positive pit-side Lombardy rows
//      that sit beside a parallel stretch of the bowl.)
//   2. hungaroring-pit-complex still emits (required landmark).
//   3. Source dressPit keeps pale glazing (no charcoal door RGB).

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import fs from "fs";
import path from "path";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { buildContext } = require(path.join(ROOT, "tools/lib/track-build-vm.cjs"));

const MAT_FOLIAGE = 6;

function atStart(track) {
  const i = 0;
  const p = [track.px[i], track.py[i], track.pz[i]];
  let tv = [track.tx[i], 0, track.tz[i]];
  let rv = [track.rx[i], 0, track.rz[i]];
  const fl = Math.hypot(tv[0], tv[2]) || 1;
  const rl = Math.hypot(rv[0], rv[2]) || 1;
  tv = [tv[0] / fl, 0, tv[2] / fl];
  rv = [rv[0] / rl, 0, rv[2] / rl];
  return { p, tv, rv, hw: track.hw[i], n: track.n };
}

function isSlimFir(pr) {
  const h = pr.maxY - pr.minY;
  const w = Math.max(pr.maxX - pr.minX, pr.maxZ - pr.minZ);
  return h > 7 && h / Math.max(w, 0.1) > 3.5;
}

function nearestRacing(track, cx, cz) {
  const n = track.n;
  let best = 0, bestD = 1e9;
  for (let k = 0; k < n; k += 2) {
    const d = Math.hypot(track.px[k] - cx, track.pz[k] - cz);
    if (d < bestD) { bestD = d; best = k; }
  }
  return { racing: best / (n - 1), dNode: bestD, k: best };
}

test("hungaroring pit-straight clears fir-rank foliage (#3317)", () => {
  const env = buildContext();
  const def = env.Tracks.LIST.find((d) => d.id === "hungaroring");
  assert.ok(def, "hungaroring def");
  const from = env.mark();
  const track = env.Tracks.build(def, {});
  const prims = env.prims.slice(from);
  const { p, tv, rv, hw } = atStart(track);

  let slimInOrbitSight = 0;
  const hits = [];
  for (const pr of prims) {
    if (pr.mat !== MAT_FOLIAGE || !isSlimFir(pr)) continue;
    const cx = (pr.minX + pr.maxX) / 2;
    const cz = (pr.minZ + pr.maxZ) / 2;
    const lat = (cx - p[0]) * rv[0] + (cz - p[2]) * rv[2];
    if (lat <= 0) continue; // tribune side opposite the paddock
    const gap = Math.abs(lat) - hw;
    const along = (cx - p[0]) * tv[0] + (cz - p[2]) * tv[2];
    const { racing } = nearestRacing(track, cx, cz);

    // Orbit@0 sightline: Cartesian near the S/F tangent on the tribune side.
    if (Math.abs(along) < 130 && gap < 55) {
      slimInOrbitSight++;
      if (hits.length < 10) {
        hits.push({ gap: +gap.toFixed(1), along: +along.toFixed(0), racing: +racing.toFixed(3) });
      }
    }
  }

  assert.equal(slimInOrbitSight, 0,
    `S/F orbit sightline has ${slimInOrbitSight} tall slim FOLIAGE within gap 55 (fir rank across the bowl): ${JSON.stringify(hits)}`);

  env.release(track);
});

test("hungaroring-pit-complex still emits; dressPit stays pale (#3317)", () => {
  const env = buildContext();
  const def = env.Tracks.LIST.find((d) => d.id === "hungaroring");
  let sawPit = false;
  const orig = env.sandbox.TrackScenery.hungaroring;
  env.sandbox.TrackScenery.hungaroring = function (api) {
    const real = api.modelGroup;
    api.modelGroup = function (id, ...rest) {
      if (id === "hungaroring-pit-complex") sawPit = true;
      return real.call(this, id, ...rest);
    };
    return orig(api);
  };
  const track = env.Tracks.build(def, {});
  assert.ok(sawPit, "hungaroring-pit-complex modelGroup must still emit");
  env.release(track);

  // Pale-glaze contract without assertPins source pins (#1682): charcoal door
  // RGB must stay out of dressPit; GLAZE literal must stay in.
  const src = fs.readFileSync(path.join(ROOT, "js/circuits/scenery/hungaroring.js"), "utf8");
  const dressStart = src.indexOf("const dressPit");
  const dressEnd = src.indexOf("modelGroup(\"hungaroring-pit-complex\"");
  assert.ok(dressStart >= 0 && dressEnd > dressStart, "dressPit block present");
  const dress = src.slice(dressStart, dressEnd);
  assert.equal(/\[0\.18,\s*0\.19,\s*0\.22\]/.test(dress), false,
    "dressPit must not use charcoal technical door RGB");
  assert.equal(/\[0\.26,\s*0\.28,\s*0\.32\]/.test(dress), false,
    "dressPit must not use charcoal garage door RGB");
  assert.equal(/\[0\.78,\s*0\.84,\s*0\.90\]/.test(dress), true,
    "dressPit must keep pale glazing on the track face");
});

// ── Trackside pin (trackside accuracy pass, 2026-11-30, PR #7766) ──
// Pirelli: gravel at T3/T8/T9 replaced by asphalt run-off; T4 exit gravel with
// asphalt beyond; T11 astroturf; FIA 2025: concrete blocks + fence at T14 left.
// Sources in the block header of js/circuits/scenery/hungaroring.js. Built in
// the VM: every run-off drapeRun must EMIT boxes, all on the corner's outside
// (turn direction read from the built centreline, not the source), and the
// T14 wall must stand without moving the driving limit (barL/barR) anywhere.
const HU_ASPHALT = "0.33,0.33,0.34";
function buildHu({ armcoAtT14 = false } = {}) {
  const env = buildContext();
  const def = env.Tracks.LIST.find((d) => d.id === "hungaroring");
  const runs = [];
  const orig = env.sandbox.TrackScenery.hungaroring;
  env.sandbox.TrackScenery.hungaroring = function (api) {
    const realRun = api.drapeRun, realWall = api.wall;
    api.drapeRun = function (s, side, gap, sz, col, ...rest) {
      const from = env.mark();
      const r = realRun.call(this, s, side, gap, sz, col, ...rest);
      runs.push({ s, racing: (((s + api.def._sceneryShift) % 1) + 1) % 1, side, gap, col: col.join(","), prims: env.prims.slice(from) });
      return r;
    };
    // armcoAtT14: the base geometry — armco where the T14 concrete now stands.
    api.wall = function (s0, s1, side, gap, h, ...rest) {
      const t14 = (((api.def.turns[13] - api.def._sceneryShift) % 1) + 1) % 1;
      if (side === -1 && Math.abs(s0 - t14) < 1e-3) {
        runs.t14Wall = { s0, s1, gap };
        if (armcoAtT14) return api.guardrail(s0, s1, side, gap, [0.62, 0.64, 0.66]);
      }
      return realWall.call(this, s0, s1, side, gap, h, ...rest);
    };
    runs.turns = api.def.turns;
    return orig(api);
  };
  const track = env.Tracks.build(def, {});
  return { env, track, runs };
}
// Outside of turn t: -1 (left) when the centreline bends toward +r (right).
function outsideOf(track, k) {
  const n = track.n, a = (k - 8 + n) % n, b = (k + 8) % n;
  const bend = (track.tx[b] - track.tx[a]) * track.rx[k] + (track.tz[b] - track.tz[a]) * track.rz[k];
  return bend > 0 ? -1 : 1;
}
function lateralOf(track, pr) {
  const cx = (pr.minX + pr.maxX) / 2, cz = (pr.minZ + pr.maxZ) / 2;
  const { k } = nearestRacing(track, cx, cz);
  return { lat: (cx - track.px[k]) * track.rx[k] + (cz - track.pz[k]) * track.rz[k], hw: track.hw[k] };
}

test("hungaroring: T3/T8/T9 asphalt run-off is emitted on each corner's outside", () => {
  const { env, track, runs } = buildHu();
  // track.* arrays and def.turns are racing-frame; drapeRun's s is authored.
  const n = track.n;
  for (const t of [3, 8, 9]) {
    const apexK = Math.round(runs.turns[t - 1] * n) % n;
    const out = outsideOf(track, apexK);
    const dk = (r) => { const d = (Math.round(r.racing * n) - apexK + n) % n; return Math.min(d, n - d); };
    const run = runs.filter((r) => r.col === HU_ASPHALT && r.gap === 2.2 && dk(r) < 0.02 * n)
      .sort((a, b) => dk(a) - dk(b))[0];
    assert.ok(run, `T${t}: an asphalt drapeRun near the apex`);
    assert.equal(run.side, out, `T${t}: run-off on the outside (${out})`);
    assert.ok(run.prims.length >= 3, `T${t}: run-off emits boxes, got ${run.prims.length}`);
    for (const pr of run.prims) {
      const { lat, hw } = lateralOf(track, pr);
      assert.ok(Math.sign(lat) === out && Math.abs(lat) > hw,
        `T${t}: box at lateral ${lat.toFixed(1)} m (hw ${hw.toFixed(1)}) must sit off the road on side ${out}`);
    }
  }
  env.release(track);
});

test("hungaroring: T14 concrete replaces the armco on the left without moving the driving limit", () => {
  const withWall = buildHu();
  assert.ok(withWall.runs.t14Wall, "the T14 wall is authored at the T14 apex");
  const t14 = withWall.runs.turns[13];
  const spans = withWall.track.props.spans;
  const near = () => JSON.stringify(spans.filter((r) => r.side === -1 && Math.abs(r.s0 - t14) < 0.05));
  const wall = spans.find((r) => r.kind === "wall" && r.side === -1 && r.gap === 8 && Math.abs(r.s0 - t14) < 0.01);
  assert.ok(wall, `T14 wall span at turn frac ${t14}: ${near()}`);
  const spanM = (((wall.s1 - wall.s0) % 1) + 1) % 1 * withWall.track.total;
  assert.ok(spanM > 90 && spanM < 130, `T14 wall runs ~110 m, got ${spanM.toFixed(0)}`);
  // Racing-frame span membership, wrap-aware.
  const covers = (r, s) => ((s - r.s0 + 1) % 1) < ((r.s1 - r.s0 + 1) % 1);
  const mid = (wall.s0 + (((wall.s1 - wall.s0) % 1) + 1) % 1 / 2) % 1;
  for (const s of [wall.s0 + 0.002, mid, wall.s1 - 0.002]) {
    const armco = spans.filter((r) => r.kind === "guardrail" && r.side === -1 && covers(r, s % 1));
    assert.equal(armco.length, 0, `no armco under the T14 concrete at ${s.toFixed(3)}: ${JSON.stringify(armco)}`);
    assert.ok(spans.some((r) => r.kind === "fence" && r.side === -1 && r.gap === 10 && covers(r, s % 1)),
      `the gap-10 catch fence stays continuous behind the concrete at ${s.toFixed(3)}`);
  }
  assert.ok(spans.some((r) => r.kind === "guardrail" && r.side === -1 && r.gap === 8 && covers(r, (wall.s1 + 0.01) % 1)),
    "armco resumes after the concrete");
  const armco = buildHu({ armcoAtT14: true });
  assert.ok(armco.runs.t14Wall, "the armco build swapped the T14 wall");
  const moved = [];
  for (let k = 0; k < withWall.track.n; k++) {
    for (const arr of ["barL", "barR"]) {
      if (withWall.track[arr][k] !== armco.track[arr][k]) moved.push(`${arr}[${k}] ${armco.track[arr][k]}→${withWall.track[arr][k]}`);
    }
  }
  assert.deepEqual(moved, [], "concrete at the armco's gap: the driving limit must not move");
  withWall.env.release(withWall.track);
  armco.env.release(armco.track);
});
