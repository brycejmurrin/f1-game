/* driving-line.test.mjs — the DRIVING LINE ribbon builder as BEHAVIOUR on a
 * synthetic circuit: a stadium (two straights, two 180° turns). Pins the
 * things a player would notice and a screenshot on SwiftShader cannot prove:
 * the line moves to the inside of a corner, the speed profile brakes BEFORE
 * the corner and not at it, CORNERS mode marks the turns and not the
 * straights, and the strip is the layout the GLX pass expects. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { ROOT } from "../helpers/root.mjs";

const { createGame, loadJs } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

function load() {
  const sandbox = { window: {}, Math, Float32Array, console, M4: { clamp: (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v) } };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  for (const file of ["js/track/core/geom.js", "js/track/core/surface.js", "js/track/core/spline.js", "js/track/core/mesh.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
  }
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/render/shared/driving-line.js"), "utf8"), ctx,
    { filename: absSrc("js/render/shared/driving-line.js") });
  return vm.runInContext("DrivingLine", ctx);
}

/* A stadium: straights of `straight` m along ±z, semicircles of radius R.
   +k is a LEFT-hand turn (measured convention); this circuit turns left. */
function stadium({ straight = 600, R = 60, hw = 7 } = {}) {
  const arc = Math.PI * R, total = 2 * straight + 2 * arc;
  const sample = (s, out) => {
    s = ((s % total) + total) % total;
    let x, z, tx, tz;
    if (s < straight) { x = -R; z = s; tx = 0; tz = 1; }
    else if (s < straight + arc) { const a = (s - straight) / R; x = -R * Math.cos(a); z = straight + R * Math.sin(a); tx = Math.sin(a); tz = Math.cos(a); }
    else if (s < 2 * straight + arc) { const d = s - straight - arc; x = R; z = straight - d; tx = 0; tz = -1; }
    else { const a = (s - 2 * straight - arc) / R; x = R * Math.cos(a); z = -R * Math.sin(a); tx = -Math.sin(a); tz = -Math.cos(a); }
    out.p[0] = x; out.p[1] = 0; out.p[2] = z;
    out.t[0] = tx; out.t[1] = 0; out.t[2] = tz;
    // right = t × up  (x-right of a car heading along t)
    out.r[0] = -tz; out.r[1] = 0; out.r[2] = tx;
    out.hw = hw;
    return out;
  };
  const curvature = (s) => {
    s = ((s % total) + total) % total;
    const onArc = (s >= straight && s < straight + arc) || s >= 2 * straight + arc;
    return onArc ? 1 / R : 0;
  };
  return { id: "stadium", total, track: { n: 100, total, hw: new Float32Array(100).fill(hw) },
           sample, curvature, latMax: 22, brake: 22, accel: 7, vTop: 72, grip: 1, straight, arc, R };
}

test("the strip is the backends' layout: stride 7, two vertices per sample, closed, along runs 0 → L", () => {
  const DL = load();
  const api = stadium();
  const c = DL.build(api);
  assert.equal(DL.STRIDE, 7);
  assert.equal(c.verts.length, c.count * 7);
  assert.equal(c.count % 2, 0);
  // closed: the last pair repeats the first pair's position …
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(c.verts[i] - c.verts[(c.count - 2) * 7 + i]) < 1e-3);
  // … but its ALONG is the lap length, not 0, so the dash pattern does not jump at the line
  assert.equal(c.verts[6], 0);
  assert.ok(Math.abs(c.verts[(c.count - 2) * 7 + 6] - api.total) < 1e-3);
  // across alternates -1 / +1
  assert.equal(c.verts[3], -1); assert.equal(c.verts[10], 1);
});

test("through a left-hander the line sits INSIDE (−x of the centreline) and on a straight it is centred", () => {
  const DL = load();
  const api = stadium();
  DL.build(api);
  const c = DL._cache();
  const at = (s) => { const i = Math.round(s / c.step) % c.n; const o = i * 14; return [(c.verts[o] + c.verts[o + 7]) / 2, (c.verts[o + 2] + c.verts[o + 9]) / 2]; };
  const smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
  // mid-corner
  const sMid = api.straight + api.arc / 2;
  api.sample(sMid, smp);
  const [lx, lz] = at(sMid);
  const lateral = (lx - smp.p[0]) * smp.r[0] + (lz - smp.p[2]) * smp.r[2];
  assert.ok(lateral < -2, `mid-corner lateral ${lateral.toFixed(2)} m should be well inside (negative)`);
  // mid-straight, far from either corner
  const sStr = api.straight / 2;
  api.sample(sStr, smp);
  const [sx, sz] = at(sStr);
  const lat2 = (sx - smp.p[0]) * smp.r[0] + (sz - smp.p[2]) * smp.r[2];
  assert.ok(Math.abs(lat2) < 0.5, `mid-straight lateral ${lat2.toFixed(2)} m should be ~0`);
});

test("the speed profile brakes BEFORE the corner: the cap is reached at entry, not after", () => {
  const DL = load();
  const api = stadium();
  DL.build(api);
  const vCorner = Math.sqrt(api.latMax / (1 / api.R));   // ~36 m/s at R 60
  const entry = DL.speedAt(api.straight);
  assert.ok(Math.abs(entry - vCorner) < 1.5, `entry speed ${entry.toFixed(1)} should be the cornering cap ${vCorner.toFixed(1)}`);
  // 100 m before the corner the line is already slowing (braking zone) …
  const before = DL.speedAt(api.straight - 100);
  assert.ok(before > entry + 5 && before < api.vTop, `100 m out: ${before.toFixed(1)} between the cap and vTop`);
  // … and the braking distance is what BRAKE·0.85 buys: v² = vC² + 2·a·d
  const dNeeded = (api.vTop ** 2 - vCorner ** 2) / (2 * api.brake * 0.85);
  const farOut = DL.speedAt(api.straight - dNeeded - 20);
  assert.ok(farOut > api.vTop - 0.5, `beyond the braking distance (${dNeeded.toFixed(0)} m) the line is at vTop, got ${farOut.toFixed(1)}`);
  // and never above vTop anywhere
  const c = DL._cache();
  for (let i = 0; i < c.n; i++) assert.ok(c.v[i] <= api.vTop + 1e-3);
});

test("CORNERS mode: lit through the turn and its exit, dark mid-straight, and never a cut", () => {
  const DL = load();
  const api = stadium();
  DL.build(api);
  assert.ok(DL.zoneAt(api.straight + api.arc / 2) > 0.95, "mid-corner is a corner");
  assert.ok(DL.zoneAt(api.straight / 2 - 100) < 0.05, "mid-straight is not");
  // the braking zone before the corner counts as a corner too
  assert.ok(DL.zoneAt(api.straight - 40) > 0.6, "40 m before the corner is in the braking zone");
  // the line stays lit past track-out (the cut a screenshot showed, 2026-09-08) …
  const exit = api.straight + api.arc;
  assert.ok(DL.zoneAt(exit + 30) > 0.9, `30 m past the exit is still lit (${DL.zoneAt(exit + 30).toFixed(2)})`);
  // … and fades over tens of metres: no two samples 5 m apart differ by more than 0.15
  const c = DL._cache();
  const per5m = Math.max(1, Math.round(5 / c.step));
  for (let i = 0; i < c.n; i++) {
    const d = Math.abs(c.zone[(i + per5m) % c.n] - c.zone[i]);
    assert.ok(d <= 0.15, `zone jumps ${d.toFixed(2)} over 5 m at sample ${i}`);
  }
});

test("draw() honours the mode and reports a backend without the pass", () => {
  const DL = load();
  const api = stadium();
  const calls = [];
  const gfx = { drawDrivingLine: (verts, n, dirty, opts) => { calls.push({ n, dirty, opts }); return true; } };
  DL.setMode("off");
  assert.equal(DL.draw(gfx, api, 50), false, "OFF draws nothing");
  DL.setMode("corner");
  assert.equal(DL.draw(gfx, api, 50), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].dirty, true, "first draw uploads");
  assert.equal(calls[0].opts.cornersOnly, true);
  assert.equal(calls[0].opts.speed, 50);
  DL.draw(gfx, api, 51);
  assert.equal(calls[1].dirty, false, "the strip is uploaded once per circuit");
  DL.setMode("full");
  DL.draw(gfx, api, 52);
  assert.equal(calls[2].opts.cornersOnly, false);
  // a backend with no pass (WGX / TLX today) returns false, and the strip stays dirty for the next backend
  assert.equal(DL.draw({ drawDrivingLine: () => false }, api, 50), false);
  assert.equal(DL.draw({}, api, 50), false, "no member at all is 'no pass' too");
  assert.equal(DL.setMode("bogus"), "off", "an unknown mode is OFF");
  assert.equal(load().mode(), "full", "the shipped default is the whole lap, Forza's default");
});

test("the drill can read the hidden plan and restore the normal driving-line buffer", () => {
  const DL = load(), api = stadium();
  const uploads = [];
  const gfx = { drawDrivingLine: (_verts, _count, dirty) => { uploads.push(dirty); return true; } };
  DL.setMode("off");
  DL.prepare(api);
  assert.ok(DL.speedAt(api.straight) < DL.speedAt(100));
  assert.equal(DL.draw(gfx, api, 70), false);
  DL.setMode("full");
  DL.draw(gfx, api, 70);
  DL.draw(gfx, api, 70);
  DL.invalidateUpload();
  DL.draw(gfx, api, 70);
  assert.deepEqual(uploads, [true, false, true]);
});

// The shipped triples before the palette became data (2026-10-30): a saved
// "f1" or "safe" must draw exactly what it drew then.
const F1_COLS = [0.10, 0.95, 0.35, 1.00, 0.72, 0.10, 1.00, 0.12, 0.10];
const SAFE_COLS = [0.392, 0.561, 1.000, 0.996, 0.380, 0.000, 0.863, 0.149, 0.498];
const near = (a, b, msg) => {
  assert.equal(a.length, b.length, msg);
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-6, `${msg} [${i}] ${a[i]} vs ${b[i]}`);
};

test("LINE COLOUR palettes are data: ids, labels and order, each three finite triples in [0,1]", () => {
  const DL = load();
  assert.deepEqual([...DL.PALETTES].map((p) => p.id), ["f1", "cyan", "blue", "white", "purple", "pink", "safe"]);
  assert.deepEqual([...DL.PALETTES].map((p) => p.label),
    ["F1 GREEN", "CYAN", "BLUE", "WHITE", "PURPLE", "PINK", "COLOUR-BLIND"]);
  assert.ok(Object.isFrozen(DL.PALETTES), "the table is frozen");
  for (const p of DL.PALETTES) {
    assert.ok(Object.isFrozen(p), `${p.id} frozen`);
    for (const k of ["onPace", "lift", "brake"]) {
      assert.equal(p[k].length, 3, `${p.id}.${k} is rgb`);
      for (const c of p[k]) assert.ok(Number.isFinite(c) && c >= 0 && c <= 1, `${p.id}.${k} ${c} in [0,1]`);
    }
  }
  const byId = Object.fromEntries(DL.PALETTES.map((p) => [p.id, p]));
  near([...byId.f1.onPace, ...byId.f1.lift, ...byId.f1.brake], F1_COLS, "f1 keeps the shipped triple");
  near([...byId.safe.onPace, ...byId.safe.lift, ...byId.safe.brake], SAFE_COLS, "safe keeps the IBM triple");
  // The main-colour variants change ONLY the on-pace colour: amber and red stay F1's.
  for (const id of ["cyan", "blue", "white", "purple", "pink"]) {
    near([...byId[id].lift, ...byId[id].brake], F1_COLS.slice(3), `${id} keeps F1's lift and brake`);
    assert.notDeepEqual([...byId[id].onPace], [...byId.f1.onPace], `${id} has its own main colour`);
  }
});

test("LINE COLOUR reaches the draw as the palette's three colours, and an unknown id is F1", () => {
  const DL = load();
  const api = stadium();
  DL.build(api);
  const seen = [];
  const gfx = { drawDrivingLine: (v, n, dirty, opts) => { seen.push(Array.from(opts.cols)); return true; } };
  DL.setMode("full");
  DL.draw(gfx, api, 40);   // the shipped default before any setPalette
  assert.equal(DL.setPalette("f1"), "f1");
  DL.draw(gfx, api, 40);
  assert.equal(DL.setPalette("safe"), "safe");
  DL.draw(gfx, api, 40);
  assert.equal(DL.setPalette("pink"), "pink");
  DL.draw(gfx, api, 40);
  // An unknown value (or a stale id from a future build) must not silently
  // become the colour-blind palette or a missing colour.
  assert.equal(DL.setPalette("nonsense"), "f1");
  DL.draw(gfx, api, 40);
  assert.equal(DL.setPalette(undefined), "f1");
  near(seen[0], F1_COLS, "default draws F1");
  near(seen[1], F1_COLS, "f1 draws F1");
  near(seen[2], SAFE_COLS, "safe draws the IBM triple");
  near(seen[3], [1.00, 0.35, 0.80, ...F1_COLS.slice(3)], "pink swaps only the on-pace colour");
  near(seen[4], F1_COLS, "unknown falls back to F1");
});

// The backends' side of the palette (three colour uniforms, no 0/1 flag) is
// pinned in gfx-backend-canary.test.mjs beside the other parity pins.

test("LINE OPACITY is a multiplier the draw carries, and an unknown value is NORMAL", () => {
  const DL = load();
  const api = stadium();
  DL.build(api);
  const seen = [];
  const gfx = { drawDrivingLine: (v, n, dirty, opts) => { seen.push(opts.opacity); return true; } };
  DL.setMode("full");
  // NORMAL is 1 exactly: the shipped line must not change because the option exists.
  assert.equal(DL.opacity(), "normal");
  assert.equal(DL.opacityMul(), 1);
  DL.draw(gfx, api, 40);
  assert.equal(DL.setOpacity("subtle"), "subtle");
  DL.draw(gfx, api, 40);
  assert.equal(DL.setOpacity("solid"), "solid");
  DL.draw(gfx, api, 40);
  assert.equal(DL.setOpacity("nonsense"), "normal", "an unknown value falls back to the shipped look");
  DL.draw(gfx, api, 40);
  assert.deepEqual(seen, [1, 0.65, 1.35, 1]);
  // SUBTLE below and SOLID above, so the row reads as one axis in both directions.
  const mul = Object.fromEntries(DL.OPACITIES);
  assert.ok(mul.subtle < mul.normal && mul.normal < mul.solid);
});

test("the BRAKING CUE is the ribbon's own colour ramp as a number, and silent on the line's pace", () => {
  const DL = load();
  const api = stadium();
  // No profile baked yet: null, not 0 — "no opinion" and "on the pace" differ.
  assert.equal(DL.cue(50, 0), null);
  DL.build(api);
  const sMid = api.straight + api.arc / 2;
  // The reference is the LINE's speed here, read back, not the cornering cap
  // derived from R: the baked profile eases a little under the cap mid-corner,
  // so a car at the cap is genuinely a shade over the line and the cue is
  // right to say so. Anchoring on the derived number instead is how this test
  // first claimed a defect that was its own arithmetic.
  const vCorner = DL.speedAt(sMid);
  // On the line's pace, and under it, the layer says nothing at all.
  assert.equal(DL.cue(vCorner, sMid), 0);
  assert.equal(DL.cue(vCorner * 0.5, sMid), 0);
  // The ramp saturates with the shaders' red (1.16) but opens at 1.0, NOT at
  // their 0.98: a tone that sounds while the player is exactly on the pace is
  // one they switch off. This assertion is the reason the code says 1.0.
  assert.equal(DL.cue(vCorner * 0.99, sMid), 0, "just under the line is still silent");
  assert.equal(DL.cue(vCorner * 1.2, sMid), 1, "past 1.16 it is pinned at full");
  const mid = DL.cue(vCorner * 1.07, sMid);
  assert.ok(mid > 0.2 && mid < 0.8, `mid-ramp urgency ${mid.toFixed(3)} sits between the ends`);
  // Monotone, so the tone can only tighten as the player goes further over.
  let prev = -1;
  for (let k = 0.95; k <= 1.25; k += 0.02) {
    const u = DL.cue(vCorner * k, sMid);
    assert.ok(u >= prev, `urgency must never fall as speed rises (at ${k.toFixed(2)})`);
    prev = u;
  }
  // It is the SAME quantity on a straight, where the line's speed is vTop: a
  // car at vTop on the straight is on the pace, so the cue must be silent there
  // even though it would be screaming at that speed in the corner.
  assert.equal(DL.cue(api.vTop, api.straight / 2), 0);
  assert.ok(DL.cue(api.vTop, sMid) > 0.9, "the same speed mid-corner is a full cue");
});

test("the BRAKING CUE still works with the line hidden: cue() builds the profile draw() never did", () => {
  const DL = load();
  const api = stadium();
  const gfx = { drawDrivingLine() { throw new Error("an OFF line must not reach the backend"); } };
  DL.setMode("off");
  // game.js hands the circuit to draw() every frame and to nothing else; with the
  // line OFF it returns before building, which silenced the BRAKE CUE slider.
  assert.equal(DL.draw(gfx, api, 70), false);
  assert.equal(DL._cache().verts, null, "OFF still draws and builds nothing for the ribbon");
  const sMid = api.straight + api.arc / 2;
  const u = DL.cue(90, sMid);
  assert.notEqual(u, null, "the cue has a profile to be over");
  assert.equal(u, 1, "90 m/s mid-corner is far over the line's pace");
  assert.equal(DL.cue(api.vTop, api.straight / 2), 0, "and silent on the straight");
  // A new circuit is rebuilt for, not served from the old one's profile.
  const other = { ...stadium({ straight: 300 }), id: "other" };
  DL.draw(gfx, other, 70);
  DL.cue(50, 10);
  assert.equal(DL._cache().id, "other");
  // reset() forgets the circuit: no stale profile after a track unload.
  DL.reset();
  assert.equal(DL.cue(90, 10), null);
});

test("with a baked racing line the ribbon follows IT everywhere — `w` weighs the AI's lane, it never pulls the ribbon to the centre", () => {
  const DL = load();
  const api = stadium();
  // outside-inside-outside through the first corner, no opinion elsewhere
  api.lineAt = (s) => {
    s = ((s % api.total) + api.total) % api.total;
    const mid = api.straight + api.arc / 2;
    if (Math.abs(s - mid) < api.arc * 0.25) return { x: -5.5, w: 1 };            // apex: inside edge (−x)
    if (s > api.straight - 60 && s < api.straight) return { x: 5.5, w: 1 };     // turn-in: outside
    return { x: 5.5, w: 0 };                                                     // straight: the AI weighs its lane, the line stays out
  };
  DL.build(api);
  const c = DL._cache();
  const lat = (s) => {
    const i = Math.round(s / c.step) % c.n, o = i * 14;
    const smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 }; api.sample(i * c.step, smp);
    const x = (c.verts[o] + c.verts[o + 7]) / 2, z = (c.verts[o + 2] + c.verts[o + 9]) / 2;
    return (x - smp.p[0]) * smp.r[0] + (z - smp.p[2]) * smp.r[2];
  };
  assert.ok(Math.abs(lat(api.straight + api.arc / 2) - -5.5) < 0.3, `apex follows the baked line: ${lat(api.straight + api.arc / 2).toFixed(2)}`);
  assert.ok(Math.abs(lat(api.straight - 30) - 5.5) < 0.3, `turn-in follows the baked line: ${lat(api.straight - 30).toFixed(2)}`);
  // the line holds the outside down the straight; x·w drew it in the middle (6.8 m off at Monza)
  assert.ok(Math.abs(lat(api.straight / 2) - 5.5) < 0.3, `w = 0 still draws the line: ${lat(api.straight / 2).toFixed(2)}`);
});

test("between nodes the ribbon is a curve through the nodes' line points, not the lerped polyline's facets", () => {
  const DL = load();
  // a circle of radius R as a COARSE node polygon (~9.4 m chords): a lerped
  // frame puts the midpoint of every chord R(1 − cos(π/N)) ≈ 0.19 m inside the
  // circle — the facet a player reads as an interpolated line
  const R = 60, N = 40, total = 2 * Math.PI * R * Math.sin(Math.PI / N) / (Math.PI / N);
  const px = new Float32Array(N), pz = new Float32Array(N), rx = new Float32Array(N), rz = new Float32Array(N);
  for (let k = 0; k < N; k++) {
    const a = 2 * Math.PI * k / N;
    px[k] = R * Math.cos(a); pz[k] = R * Math.sin(a);
    rx[k] = Math.cos(a); rz[k] = Math.sin(a);          // right = outward (a left-hander)
  }
  const hw = new Float32Array(N).fill(7);
  const lerp = (u, v, f) => u + (v - u) * f;
  const sample = (s, out) => {
    s = ((s % total) + total) % total;
    const fi = s / total * N, i = Math.floor(fi) % N, j = (i + 1) % N, f = fi - Math.floor(fi);
    out.p[0] = lerp(px[i], px[j], f); out.p[1] = 0; out.p[2] = lerp(pz[i], pz[j], f);
    out.r[0] = lerp(rx[i], rx[j], f); out.r[1] = 0; out.r[2] = lerp(rz[i], rz[j], f);
    out.t[0] = -out.r[2]; out.t[1] = 0; out.t[2] = out.r[0];
    out.hw = 7;
    return out;
  };
  const api = { id: "ring", total, track: { n: N, total, hw, px, pz, rx, rz }, sample, curvature: () => 1 / R,
                lineAt: () => ({ x: 0, w: 1 }), latMax: 22, brake: 22, accel: 7, vTop: 72, grip: 1 };
  const c = DL.build(api);
  let worst = 0;
  for (let q = 0; q < c.count / 2; q++) {
    const o = q * 2 * DL.STRIDE, v = c.verts;
    const r = Math.hypot((v[o] + v[o + DL.STRIDE]) / 2, (v[o + 2] + v[o + DL.STRIDE + 2]) / 2);
    worst = Math.max(worst, Math.abs(r - R));
  }
  const sag = R * (1 - Math.cos(Math.PI / N));
  assert.ok(worst < sag / 4, `ribbon centre off the circle by ${worst.toFixed(3)} m (a lerped chord sags ${sag.toFixed(3)} m)`);
});

test("on banking the ribbon rides the road's own node-to-node LERP, LIFT above it — never the nearest node", () => {
  const DL = load();
  const api = stadium();
  const tr = api.track, n = tr.n;
  // steep, alternating banking: the nearest-node lift is up to a metre off the
  // road mesh between nodes, the case that sank chevrons into Zandvoort's tarmac
  const lift = new Float32Array(n), bsign = new Float32Array(n).fill(1);
  for (let k = 0; k < n; k++) lift[k] = k % 2 ? 2 : 0.2;
  tr.bankP = { lift, bsign };
  // the road mesh's per-node formula (js/track/core/mesh.js bankOffsetAt)
  const nodeBank = (k, o) => {
    const w = tr.hw[k]; let f = (bsign[k] * o + w) / (2 * w);
    f = f < 0 ? 0 : f > 1 ? 1 : f;
    return lift[k] * (f - 0.5);
  };
  const c = DL.build(api);
  const LIFT = 0.03, ds = api.total / c.n;
  const smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
  let between = 0, worst = 0;
  for (let q = 0; q < c.n; q++) {
    const s = q * ds;
    api.sample(s, smp);
    const fi = s / api.total * n, i = Math.floor(fi) % n, j = (i + 1) % n, f = fi - Math.floor(fi);
    if (f > 0.1 && f < 0.9) between++;
    for (let side = 0; side < 2; side++) {
      const o = (q * 2 + side) * DL.STRIDE, v = c.verts;
      const off = (v[o] - smp.p[0]) * smp.r[0] + (v[o + 2] - smp.p[2]) * smp.r[2];   // the stadium is flat: up = +y
      const road = nodeBank(i, off) + (nodeBank(j, off) - nodeBank(i, off)) * f;
      worst = Math.max(worst, Math.abs(v[o + 1] - (road + LIFT)));
    }
  }
  assert.ok(between > c.n / 2, `most samples fall between nodes (${between}/${c.n}), so the lerp is what is tested`);
  assert.ok(worst < 1e-4, `ribbon height − (lerped road + LIFT) worst ${worst.toFixed(4)} m`);
  // and the exported helper is the same number at a mid-node point
  const sMid = 10.5 * api.total / n;
  assert.ok(Math.abs(DL.bankOffset(tr, sMid, 3) - (nodeBank(10, 3) + nodeBank(11, 3)) / 2) < 1e-6);
});

test("draw with no api returns false instead of throwing (#7890)", () => {
  const DL = load();
  const gfx = { drawDrivingLine() { return true; } };
  for (const mode of ["on", "corner"]) {
    try { DL.setMode && DL.setMode(mode); } catch (e) { /* mode setter optional */ }
    assert.equal(DL.draw(gfx, null, 0), false);
    assert.equal(DL.draw(gfx, undefined, 0), false);
  }
});

// #14395: the ribbon's corner speed is the CAR's, slow to fast. "Can hold" is read off the shipped force model: the
// lateral force both axles can make at a pinned speed (gripFront + gripRear), solved for k·v² = capacity(v). The
// reference car has no garage cornering bonus (only its class's own factor), as the line has none; PLAYER_GRIP's
// headroom stays. MARGIN: never above what the car holds, and at most 15 % under it: PLAYER_GRIP's headroom, which
// v²-keyed grip compounds with speed (F1 measured 6, 8 and 12 % under). The old flat 22 read 5, 17 and 33 % under, and
// 2 % over the field's speed in the slow one.
// The garage classes corner on their own grip and wing (car-studio/handling.mjs). One race switches class on one
// circuit, so a line cached from the last class fails too: on F1's line a GT was asked for 1.40 of what it holds at R55.
const HOLD_LO = 0.85, HOLD_HI = 1.0;
test("the suggested speed is at most 15 % under what the car can hold, in a slow, a medium and a fast corner, for F1, F2, F3 and GT (#14395)", async () => {
  const { handling } = await import("../../car-studio/handling.mjs");
  let api = null;
  const g = await createGame({ track: "monza", carMeshes: false, onSandbox(S) {
    let real;   // drivingLineApi is closure-local: read it where render() hands it over
    Object.defineProperty(S, "DrivingLine", { configurable: true, get: () => real,
      set: (v) => { real = { ...v, draw: (gfx, a, sp) => { api = { ...a }; return v.draw(gfx, a, sp); } }; } });
  } });
  const cam = g.G.setupCam, prev = cam.raceModel;
  try {
    await g.race("monza");
    const G = g.G, P = G.player, V = G.vTop(), { cornerSpeed } = g.sandbox.AiDrive, DL = load(), laps = [];
    for (const c of G.cars) if (c !== P) { c.retired = true; c.x = 80; }
    for (const id of ["F1", "F2", "F3", "GT", "F1"]) {
      const drive = handling[id] || null, cls = drive?.cornering ?? 1;
      cam.raceModel = () => (drive ? { drive } : null);
      G.recomputePlayerMods();
      cam.raceModel = prev;   // the handling stays on the player; the class's body mesh is not under test
      assert.equal(P.tyreBaseMods.drive ?? null, drive, `${id}: the class is on`);
      api = null; g.pumpFrame();
      assert.ok(api, `${id}: render() handed the line its api`);
      // the game's OWN cached ribbon, not the api alone: mean suggested speed round the lap
      let sum = 0; for (let s = 0; s < G.track.total; s += 5) sum += g.sandbox.DrivingLine.speedAt(s);
      laps.push(sum);
      assert.ok(Math.abs(api.latMax - G.LAT_MAX * cls) < 1e-9, `${id}: the class's own cornering factor`);
      assert.ok(Math.abs(api.brake - g.sandbox.PhysicsConsts.BRAKE * (drive?.braking ?? 1)) < 1e-9, `${id}: braking zones use the class's brakes`);
      const capacity = (v) => {
        g.apex.jump(0, v, 0); P.mods.cornering = cls; P.axEstSm = 0;
        g.apex.setInput({ steer: 0, throttle: false });
        for (let i = 0; i < 5; i++) { P.speed = v; P.axEstSm = 0; g.step(1, 1 / 60); }
        return P.gripFront + P.gripRear;
      };
      const holds = (k) => { let lo = 5, hi = V; for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (k * m * m <= capacity(m)) lo = m; else hi = m; } return lo; };
      const rows = [];
      for (const [name, R] of [["slow", 15], ["medium", 35], ["fast", 55]]) {
        const st = stadium({ R });
        DL.reset();
        DL.build({ ...st, latMax: api.latMax, downforce: api.downforce, brake: api.brake, accel: api.accel, vTop: api.vTop, grip: api.grip });
        const line = DL.speedAt(st.straight + st.arc / 2), car = holds(1 / R);
        rows.push({ name, R, line, car, ratio: line / car });
      }
      const say = `${id}: ` + rows.map((r) => `${r.name} R${r.R}: line ${r.line.toFixed(1)}, car ${r.car.toFixed(1)}, ratio ${r.ratio.toFixed(3)}`).join(" | ");
      assert.ok(rows[0].car < 70 / 3.6 && rows[2].car < V - 1, `slow is slow and none is flat out: ${say}`);
      for (const r of rows) {
        assert.ok(r.ratio >= HOLD_LO && r.ratio <= HOLD_HI, say);
        if (!drive) assert.ok(Math.abs(r.line - cornerSpeed(1 / r.R, G.LAT_MAX, 1, V)) < 0.05, `the line is the field's own corner speed (AiDrive.cornerSpeed): ${say}`);
      }
      if (!drive) assert.ok(rows[2].line > 40, `the corners span the range: ${say}`);
    }
    assert.ok(laps[0] > laps[1] && laps[1] > laps[2] && laps[2] > laps[3], `the cached line slows F1 → F2 → F3 → GT: ${laps}`);
    assert.equal(laps[4], laps[0], "and is F1's again after the switch back");
  } finally { cam.raceModel = prev; g.close(); }
});

// #14523: the line ignored the wet (`grip = 1`). Full rain on slicks then asked for more than the car holds
// (reference car, Monza VM: R 35 1.17, R 55 1.25). Feed WET_GRIP for the live wetness and fitted tread.
function pinTread(P, fit) {
  P.wxFollow = false; P.wxMix = 1; P.wxPrev = null;
  const tread = fit === "wet" ? 2 : 0;
  P.tread = tread; if (P.tyre) P.tyre.tread = tread;
}

async function rainGame() {
  let api = null, resets = 0;
  const g = await createGame({ track: "monza", carMeshes: false, onSandbox(S) {
    let real;
    Object.defineProperty(S, "DrivingLine", { configurable: true, get: () => real,
      set: (v) => { real = { ...v,
        draw: (gfx, a, sp) => { api = { ...a }; return v.draw(gfx, a, sp); },
        reset: () => { resets++; return v.reset(); } }; } });
  } });
  return { g, api: () => api, resets: () => resets };
}

test("in full rain the line and brake cue stay at or under what the car holds, on slicks and on full wets (#14523)", async () => {
  const { g, api } = await rainGame();
  try {
    await g.race("monza", "default", "rain");
    const G = g.G, P = G.player, V = G.vTop(), DL = load();
    for (const c of G.cars) if (c !== P) { c.retired = true; c.x = 80; }
    P.mods.cornering = 1;
    assert.equal(G.trackWetness(), 1, "full rain is wetness 1");
    for (const fit of ["medium", "wet"]) {
      g.apex.tyres({ fit });
      pinTread(P, fit);
      g.pumpFrame();
      const live = api();
      assert.ok(live, `${fit}: render() handed the line its api`);
      const want = g.sandbox.TyreModel.weatherGrip(fit === "wet" ? 2 : 0, 1);
      assert.ok(Math.abs(live.grip - want) < 1e-9, `${fit}: api.grip ${live.grip} is WET_GRIP ${want}, not 1`);
      assert.notEqual(live.grip, 1, `${fit}: today's grip: 1 is the bug`);
      const capacity = (v) => {
        g.apex.jump(0, v, 0); P.mods.cornering = 1; P.axEstSm = 0;
        pinTread(P, fit);
        g.apex.setInput({ steer: 0, throttle: false });
        for (let i = 0; i < 5; i++) { P.speed = v; P.axEstSm = 0; g.step(1, 1 / 60); }
        return P.gripFront + P.gripRear;
      };
      const holds = (k) => { let lo = 5, hi = V; for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (k * m * m <= capacity(m)) lo = m; else hi = m; } return lo; };
      const rows = [];
      for (const [name, R] of [["medium", 35], ["fast", 55]]) {
        const st = stadium({ R });
        DL.reset();
        DL.build({ ...st, latMax: live.latMax, downforce: live.downforce, brake: live.brake, accel: live.accel, vTop: live.vTop, grip: live.grip });
        const line = DL.speedAt(st.straight + st.arc / 2), car = holds(1 / R);
        const cueAtHold = DL.cue(car, st.straight + st.arc / 2);
        rows.push({ name, R, line, car, ratio: line / car, cueAtHold });
        DL.reset();
        DL.build({ ...st, latMax: live.latMax, downforce: live.downforce, brake: live.brake, accel: live.accel, vTop: live.vTop, grip: 1 });
        const dryLine = DL.speedAt(st.straight + st.arc / 2);
        if (fit === "medium") assert.ok(dryLine / car > 1, `${fit} ${name}: grip: 1 still asks too much (${(dryLine / car).toFixed(3)})`);
      }
      const say = `${fit}: ` + rows.map((r) => `${r.name} R${r.R}: line ${r.line.toFixed(1)}, car ${r.car.toFixed(1)}, ratio ${r.ratio.toFixed(3)}, cue@hold ${r.cueAtHold}`).join(" | ");
      for (const r of rows) {
        assert.ok(r.ratio <= 1, say);
        assert.ok(r.line <= r.car, say);
        assert.ok(r.cueAtHold != null, say);
        if (r.line < r.car) assert.ok(r.cueAtHold > 0, `${say} — cue must already be sounding at the hold speed`);
      }
    }
  } finally { g.close(); }
});

// #15216: a wet road takes the whole grip loss from the pedal, so the ribbon must start braking earlier too:
// with the dry budget it left less road than the car needs to slow for the corner.
test("in full rain the line leaves the car room to brake, on slicks and on full wets (#15216)", async () => {
  const { g, api } = await rainGame();
  try {
    await g.race("monza", "default", "rain");
    const G = g.G, P = G.player, DL = load(), V0 = 50, V1 = 30;
    for (const c of G.cars) if (c !== P) { c.retired = true; c.x = 80; }
    for (const fit of ["medium", "wet"]) {
      g.apex.tyres({ fit });
      pinTread(P, fit);
      g.pumpFrame();
      const live = api();
      g.apex.jump(0, V0, 0); P.speed = V0;
      g.apex.setInput({ steer: 0, throttle: false, brake: true });
      let car = 0;
      for (let i = 0; i < 1200 && P.speed > V1; i++) { pinTread(P, fit); g.step(1, 1 / 60); car += P.speed / 60; }
      g.apex.setInput({ steer: 0, throttle: false, brake: false });
      assert.ok(P.speed <= V1 && car > 0, `${fit}: the car slowed to ${V1}`);
      const room = (brake) => {
        const st = stadium({ R: 20 });   // a hairpin: its cap sits under V1 on both tyres
        DL.reset();
        DL.build({ ...st, latMax: live.latMax, downforce: live.downforce, brake, accel: live.accel, vTop: live.vTop, grip: live.grip });
        let s = st.straight;
        while (s > 0 && DL.speedAt(s) < V1) s--;
        const at = s;
        while (s > 0 && DL.speedAt(s) < V0) s--;
        assert.ok(s > 0 && at < st.straight, `${fit}: the line passes ${V0} and ${V1} before the corner`);
        return at - s;
      };
      const line = room(live.brake), dry = room(live.brake / live.grip);
      const say = `${fit}: car ${car.toFixed(1)} m, line ${line} m, dry budget ${dry} m`;
      assert.ok(line >= car, say);
      if (fit === "medium") assert.ok(dry < car, `${say}: the dry budget was the bug`);
    }
  } finally { g.close(); }
});

test("the line does not rebuild while wetness changes inside one 0.05 step (#14523)", async () => {
  const { g, api, resets } = await rainGame();
  try {
    await g.race("monza");
    const G = g.G, P = G.player;
    for (const c of G.cars) if (c !== P) { c.retired = true; c.x = 80; }
    g.apex.tyres({ fit: "medium" });
    pinTread(P, "medium");
    g.apex.weather("dry");
    g.pumpFrame();
    const DL = g.sandbox.DrivingLine;
    const verts0 = DL._cache().verts, speeds0 = Array.from(DL._cache().v), grip0 = api().grip, n0 = resets();
    assert.ok(verts0, "the dry line is built");
    g.apex.weatherArc("dry", "rain", 80);
    let wet = G.trackWetness();
    for (let i = 0; i < 240 && !(wet > 0.004 && wet < 0.02); i++) {
      pinTread(P, "medium");
      g.step(1, 1 / 60); g.pumpFrame();
      wet = G.trackWetness();
    }
    assert.ok(wet > 0.004 && wet < 0.02, `wetness moved inside the first step: ${wet}`);
    assert.equal(Math.round(wet * 20), 0, "still the dry 0.05 step");
    assert.equal(resets(), n0, "no rebuild inside the step");
    assert.equal(DL._cache().verts, verts0, "the cached strip is the same object");
    assert.equal(api().grip, grip0, "grip stays the step's grip");
    assert.deepEqual(Array.from(DL._cache().v), speeds0, "the line's speeds stand");
    assert.equal(DL._cache().stale, false, "…with no refresh pending");
    for (let i = 0; i < 600 && Math.round(G.trackWetness() * 20) === 0; i++) {
      pinTread(P, "medium");
      g.step(1, 1 / 60); g.pumpFrame();
    }
    assert.ok(Math.round(G.trackWetness() * 20) >= 1, `crossed into the next step: ${G.trackWetness()}`);
    assert.notEqual(api().grip, grip0, "a new wetness step is a new grip");
    assert.notDeepEqual(Array.from(DL._cache().v), speeds0, "…and moves the line's speeds");
    assert.equal(resets(), n0, "…without a full rebuild (#16369)");
    g.apex.weather("rain");
    pinTread(P, "medium");
    g.pumpFrame();
    const slickGrip = api().grip;
    let slickSum = 0; for (let s = 0; s < G.track.total; s += 5) slickSum += DL.speedAt(s);
    g.apex.tyres({ fit: "wet" });
    pinTread(P, "wet");
    g.pumpFrame();
    let wetSum = 0; for (let s = 0; s < G.track.total; s += 5) wetSum += DL.speedAt(s);
    assert.ok(api().grip > slickGrip, `a tyre change rebuilds: slick ${slickGrip} → wet ${api().grip}`);
    assert.ok(wetSum > slickSum, `full wets lift the rain line: ${slickSum.toFixed(0)} → ${wetSum.toFixed(0)}`);
  } finally { g.close(); }
});

// #16369 m1: a wetness step changes grip and nothing else, so the samples, positions and strip must stand.
test("a grip-only change re-reads no sample and equals a full rebuild bit for bit (#16369)", () => {
  const DL = load(), base = stadium();
  let calls = 0;
  const api = { ...base, sample: (s, o) => { calls++; return base.sample(s, o); }, curvature: (s) => { calls++; return base.curvature(s); } };
  const gfx = { dirty: [], drawDrivingLine(v, n, dirty) { this.dirty.push(dirty); return true; } };
  DL.setMode("full");
  DL.draw(gfx, api, 50); DL.draw(gfx, api, 50);
  const built = calls, { verts, v, zone } = DL._cache(), before = Float32Array.from(v), zoneBefore = Float32Array.from(zone);
  const s = base.straight + base.arc / 2;
  for (const grip of [0.62, 0.9, 1]) {
    api.grip = grip; api.brake = base.brake * grip;
    DL.regrip(api);
    const cue = DL.cue(36, s), at = DL.speedAt(s);   // read before any draw: the brake cue must not see the old grip
    DL.draw(gfx, api, 50);
    const full = load();
    full.build({ ...base, grip, brake: base.brake * grip });
    const want = full._cache(), got = DL._cache();
    assert.equal(calls, built, `grip ${grip}: no sample or curvature read`);
    assert.ok(got.verts === verts && got.v === v && got.zone === zone, `grip ${grip}: the same arrays`);
    for (const key of ["v", "zone", "verts"]) {
      const bytes = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
      assert.ok(bytes(got[key]).equals(bytes(want[key])), `grip ${grip}: ${key} is a full rebuild's, bit for bit`);
    }
    assert.equal(at, full.speedAt(s), `grip ${grip}: speedAt`);
    assert.equal(cue, full.cue(36, s), `grip ${grip}: cue`);
    if (grip === 0.62) {
      assert.notDeepEqual(Array.from(v), Array.from(before), "the grip moved the speeds");
      assert.notDeepEqual(Array.from(zone), Array.from(zoneBefore), "…and the braking zones");
    }
  }
  DL.draw(gfx, api, 50);
  assert.deepEqual(gfx.dirty, [true, false, true, true, true, false], "one upload a change, none when nothing changed");
});

test("a grip change on a circuit not built yet leaves the next draw to build it (#16369)", () => {
  const DL = load(), api = { ...stadium(), grip: 0.7 };
  DL.regrip(api);
  assert.equal(DL.speedAt(0), null);
  DL.prepare(api);
  const full = load(); full.build(api);
  assert.deepEqual(Array.from(DL._cache().v), Array.from(full._cache().v));
});

test("a race getting wet keeps the built strip across the 0.05 wetness steps (#16369)", async () => {
  const { g, api, resets } = await rainGame();
  try {
    await g.race("monza");
    const G = g.G, P = G.player;
    for (const c of G.cars) if (c !== P) { c.retired = true; c.x = 80; }
    g.apex.tyres({ fit: "medium" });
    pinTread(P, "medium");
    g.apex.weather("dry");
    g.pumpFrame();
    const DL = g.sandbox.DrivingLine, verts0 = DL._cache().verts, v0 = Array.from(DL._cache().v), n0 = resets(), grips = new Set([api().grip]);
    g.apex.weatherArc("dry", "rain", 20);
    for (let i = 0; i < 900 && grips.size < 5; i++) {
      pinTread(P, "medium");
      g.step(1, 1 / 60); g.pumpFrame();
      grips.add(api().grip);
    }
    assert.ok(grips.size >= 5, `the grip stepped: ${[...grips]}`);
    assert.equal(resets(), n0, "no full rebuild");
    assert.equal(DL._cache().verts, verts0, "the same strip");
    const live = api(), full = load();
    full.build(live);
    assert.deepEqual(Array.from(DL._cache().v), Array.from(full._cache().v), "at the live grip's speeds");
    assert.notDeepEqual(Array.from(DL._cache().v), v0);
  } finally { g.close(); }
});

// #16464 m1: the ribbon had no fog, so it stayed bright down a road that faded out. Each renderer's real draw takes a
// frame, and its own shader lines are then RUN on what it uploaded: the alpha of a chevron's centre at `pos`.
const src = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
/** One whole source file in its own context; `tail` is the value wanted from it. */
const loadOne = (f, tail) => loadJs(vm.createContext({ Math, Float32Array, window: {} }), f, { tail: `;${tail}` });
const mix = (a, b, t) => a + (b - a) * t, clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const step = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const xyzw = (a) => ({ x: a[0], y: a[1], z: a[2], w: a[3] });
/** Run a GLSL/WGSL fog block (`from` … `to`) and then the coverage expression with the edge and zone factors at 1. */
function shaderAlpha(text, { from, to, cover, f, vars }) {
  const a = text.indexOf(from), block = a < 0 ? "" : text.slice(a, text.indexOf(to, a));
  const js = (s) => s.replace(/\b(?:float|let) /g, "var ").replace(/vec3<f32>/g, "vec3").replace(/length\((\w+) - aPos\)/g, "distTo($1)");
  const ctx = { ...vars, o: {}, vClear: 1, a: 1, op: 1, exp: Math.exp, max: Math.max, min: Math.min, mix, clamp, smoothstep: step, vec3: (x, y, z) => ({ x, y, z }),
    distTo: (e) => Math.hypot(e.x - vars.aPos.x, e.y - vars.aPos.y, e.z - vars.aPos.z) };
  const code = `${js(block)}; var in_ = o; ${cover.exec(text)[0].replace("in.", "in_.")}`;
  return vm.runInNewContext(code, ctx, { filename: absSrc(f) });
}
const LINE_ALPHA = {
  GLX(frame, pos) {
    const f = "js/render/glx/shaders/glsl-fx.js", g = "js/render/glx/glx.js", KNOBS = { fogDensityMul: 1, mistDensity: 1, mistHeight: 0.3 }, u = {};
    // begin()'s own captures, run on this frame. Not glx-mock: this is a sweep suite, and what a helper names becomes its trigger.
    const captures = src(g).match(/_particleFog\.(?:density|height|mist|mistHeight) = [^;]+;/g).join("");
    const _particleFog = { density: 0, height: 0, mist: 0, mistHeight: 0 };
    vm.runInNewContext(captures, { _particleFog, frame, T: frame.tune, PostCommon: { knob: (T, k) => T?.[k] ?? KNOBS[k] } }, { filename: absSrc(g) });
    // The uniforms glx.js itself looks up: a name missing there is a location WebGL ignores.
    const lineU = vm.runInNewContext(/\blocs\(lineProg, (\[[^\]]+\])/.exec(src(g))[1], {}, { filename: absSrc(g) }).reduce((o, k) => ({ ...o, [k]: k }), {});
    const gl = new Proxy({}, { get: (t, k) => (/^uniform[34]f$/.test(k) ? (loc, ...v) => { if (loc) u[loc] = xyzw(v); } : () => {}) }), no = () => {};
    vm.runInNewContext(`(${fnSource(src(g), "function drawDrivingLine(verts, vertCount, dirty, opts) {")})`, {
      gl, _particleFog, frameEye: frame.eye, frameViewProj: null, lineProg: {}, lineU, lineK: {}, lineCap: 1e6, lineVBO: 0, lineVAO: 0,
      LINE_COLS_F1: 0, ROAD_BIAS: 0, ctxGone: () => false, frontCCW: no, useProg: no, lineSet: (k, v) => { u[k] = v; }, lineCols: () => false, setBlend: no, setDepthMask: no, setPolyOffset: no, bindVAO: no,
    }, { filename: absSrc(g) })(new Float32Array(28), 4, true, { speed: 40, opacity: 1 });
    const S = loadOne(f, "window.GLXShaders");
    return shaderAlpha(S.LINE_VS + S.LINE_FS, { from: "float dist =", to: "gl_Position", cover: /min\(a \* 0\.85[^;]+(?=\);)/, f, vars: { ...u, aPos: xyzw(pos) } });
  },
  WGX(frame, pos) {
    const f = "js/render/webgpu/wgx.js", g = "js/render/webgpu/wgsl-fx.js", T = frame.tune || {}, _lineU = new Float32Array(36);
    // The frame writer's own captures, run on this frame: a field it drops stays at 0 here too.
    const captures = src(f).match(/_particleFrame\.(?:fog|mist)(?!Color)\w* = [^;]+;/g).join("");
    const _particleFrame = { fogDensity: 0, fogHeight: 0, mist: 0, mistHeight: 0 }, d = { 78: (frame.groundMist || 0) * (T.mistDensity ?? 1), 79: T.mistHeight ?? 0.3 };
    vm.runInNewContext(captures, { _particleFrame, d, fogDensity: frame.fogDensity * (T.fogDensityMul ?? 1), fogHeight: T.fogHeight ?? frame.fogHeight }, { filename: absSrc(f) });
    const draw = vm.runInNewContext(`(${fnSource(src(f), "function drawDrivingLine(verts, vertCount, dirty, opts) {")})`, {
      _fxReady: true, pLine: {}, lineVBO: {}, _lineCap: 1e6, lineUBO: {}, lineFxBG: {}, _lineU, LINE_COLS_F1: new Float32Array(9), device: { queue: { writeBuffer() {} } },
      litPass: { draw() {} }, _setPipe() {}, _setBG0() {}, _setVB0() {}, frameVPGpu: new Float32Array(16), frameEye: frame.eye,
      _particleFrame,
    }, { filename: absSrc(f) });
    draw(new Float32Array(28), 4, false, { speed: 40, opacity: 1 });
    const at = (o) => xyzw(_lineU.subarray(o, o + 4)), U = { params: at(16), params2: at(20), colOnPace: at(24), colLift: at(28), colBrake: at(32) };
    const S = loadOne(g, "WGSLFx");
    return shaderAlpha(S.LINE, { from: "let eye =", to: "o.clip", cover: /min\(a \* 0\.85[^;]+(?=\);)/, f: g, vars: { U, aPos: xyzw(pos) } });
  },
  // The real fx() on a small numeric TSL: a node is a lazy number or vector, so updateFrame's uniforms reach the graph.
  TLX(frame, pos) {
    const f = "js/render/three/tsl-fx.js";
    const val = (x) => (x && x.ev ? x.ev() : x && x.isV ? [x.x, x.y, x.z] : x);
    const each = (fn, a) => { const v = a.map(val), n = v.find(Array.isArray); return n ? n.map((_, i) => fn(...v.map((q) => (Array.isArray(q) ? q[i] : q)))) : fn(...v); };
    const OPS = { add: (a, b) => a + b, sub: (a, b) => a - b, mul: (a, b) => a * b, div: (a, b) => a / b, negate: (a) => -a, oneMinus: (a) => 1 - a };
    const FNS = { exp: Math.exp, max: Math.max, min: Math.min, abs: Math.abs, floor: Math.floor, smoothstep: step, mix };
    const node = (ev) => new Proxy({ ev }, { get: (t, k, self) => (k in t || typeof k === "symbol" ? t[k]
      : OPS[k] ? (...a) => node(() => each(OPS[k], [self, ...a])) : "xyz".includes(k) ? node(() => val(self)["xyz".indexOf(k)]) : () => self) });
    const TSL = new Proxy({
      Fn: (fn) => () => node(() => val(fn())), uniform: (v) => { const n = node(() => val(n.value)); n.value = v; return n; },
      attribute: (k) => node(() => ({ lineAcross: 0, lineAlong: 3, lineZone: 1, lineSpeed: 50 })[k]),   // 3 m: a chevron's tip
      float: (x) => node(() => val(x)), vec3: (x) => node(() => val(x)), varying: (x) => x, length: (x) => node(() => Math.hypot(...val(x))),
      positionGeometry: node(() => pos), cameraPosition: node(() => frame.eye),
    }, { get: (t, k) => t[k] || (FNS[k] ? (...a) => node(() => each(FNS[k], a)) : () => node(() => 0)) });
    class Vector3 { constructor(x, y, z) { this.set(x, y, z); this.isV = true; } set(x, y, z) { Object.assign(this, { x, y, z }); } }
    const THREE = { Vector3, MeshBasicNodeMaterial: class {} };
    const fx = loadOne(f, "window.TLXShaders.fx")(THREE, TSL, { chunks: {} });
    fx.updateFrame(frame);
    return val(fx.lineMat.opacityNode);
  },
};
const FOG_TUNE = { fogDensityMul: 1.5, fogHeight: 0.05, mistDensity: 2, mistHeight: 0.5 };
/** The road's average mist patch, smoothstep(0.35, 0.72, cloudFBM), measured over two octaves of value noise (0.14). */
const PATCH_MEAN = (() => {
  let seed = 7, sum = 0;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647, n = 200000;
  const noise = () => { const x = step(0, 1, rnd()), y = step(0, 1, rnd()); return mix(mix(rnd(), rnd(), x), mix(rnd(), rnd(), x), y); };
  for (let i = 0; i < n; i++) sum += step(0.35, 0.72, 0.5 * noise() + 0.25 * noise());
  return Math.round(sum / n * 100) / 100;
})();
/** LIT_FS: how much of a road point's own colour is left (1 clear … 0 lost), the mist at its mean patch. */
function roadLeft(dist, rise, D, H, K, band) {
  const fd = dist * D * Math.exp(-Math.max(rise, 0) * H), heavy = step(1.1, 1.5, K);
  const mist = K * Math.exp(-Math.max(rise + 5, 0) * (0.09 / band)) * mix(PATCH_MEAN, 0.55 + 0.45 * PATCH_MEAN, heavy) * clamp((dist - 8) / 45, 0, 1);
  return Math.exp(-fd * fd) * (1 - clamp(mist, 0, 0.45 + 0.2 * heavy));
}

for (const [name, alpha] of Object.entries(LINE_ALPHA)) {
  test(`#16464: the line fades into fog and mist with the road, and is untouched in clear air (${name})`, () => {
    const eye = [3, 20, -7];
    for (const pos of [[3, 19, 1], [60, 19, -7], [200, 45, 90], [-400, 12, 700]]) {
      const dist = Math.hypot(...pos.map((v, i) => v - eye[i])), rise = pos[1] - eye[1];
      assert.ok(Math.abs(alpha({ eye, fogDensity: 0, fogHeight: 0.018 }, pos) - 0.85) < 1e-9, `no fog at ${dist | 0} m changes nothing`);
      for (const tune of [null, FOG_TUNE]) for (const groundMist of [0, 0.34, 0.9]) {
        const road = tune ? roadLeft(dist, rise, 0.009, 0.05, groundMist * 2, 0.5) : roadLeft(dist, rise, 0.006, 0.018, groundMist, 0.3);
        const got = alpha({ eye, fogDensity: 0.006, fogHeight: 0.018, groundMist, tune }, pos) / 0.85;
        assert.ok(Math.abs(got - road) < 1e-4, `${dist | 0} m, mist ${groundMist}, ${tune ? "tuned" : "default"}: ${got} vs the road's ${road}`);
      }
    }
    // Fog weather as shipped (density 0.006, mist 1.67): bright by the car, well down where the road washes out.
    const wx = (x) => alpha({ eye, fogDensity: 0.006, fogHeight: 0.018, groundMist: 1.67 }, [3 + x, 19, -7]) / 0.85;
    assert.ok(wx(8) > 0.98 && wx(60) < 0.65 && wx(200) < 0.2, `8 m ${wx(8)}, 60 m ${wx(60)}, 200 m ${wx(200)}`);
  });
}
