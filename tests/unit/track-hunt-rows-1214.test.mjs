/* track-hunt-rows-1214.test.mjs — the shipped-circuit checks behind batch #11826 (hunt #11811).
 *
 * T1: on monaco, every node under two or more non-linked corner windows reads the TIGHTEST of
 *     those windows' own lineK (each window baked alone). The synthetic both-orders case is in
 *     tests/unit/track-line.test.mjs.
 * T2: on catalunya's pit straight (pit.keep > 0), the camera ground clamp reads the levelled
 *     apron, surface.heightAt(k, d, pit.side), not the un-flattened slope beside it (within 5 cm).
 *
 * Pure Node: tools/lib/track-build-vm.cjs runs the real track build; the camera solver is the
 * shared camera-rig fixture with the real Tracks swapped in.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { loadRig } from "../helpers/camera-rig.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools", "lib", "track-build-vm.cjs"));
const B = buildContext();
const build = (id) => { const t = B.release(B.Tracks.build(B.Tracks.LIST.find((d) => d.id === id))); B.trim(0); return t; };

test("monaco: no node under overlapping corner windows reads looser than the tightest window (#11826 T1)", () => {
  const TL = B.sandbox.TrackLine, t = build("monaco");
  const n = t.n, L = t.total, ds = L / n, cs = t.lineCorners, wrap = (v) => ((v % L) + L) % L;
  const shipped = Float32Array.from(t.lineK);
  // linked fast esses ease on purpose (#8470): the same pairing rule as line.js linkedCorners
  const sorted = cs.slice().sort((a, b) => a.sApex - b.sApex), linked = new Set(), kLim = 1 / TL.ESS_MIN_R;
  for (let ci = 0; ci < sorted.length && sorted.length > 1; ci++) {
    const a = sorted[ci], b = sorted[(ci + 1) % sorted.length];
    if (Math.sign(a.k) === Math.sign(b.k) || Math.abs(a.k) > kLim || Math.abs(b.k) > kLim) continue;
    if (wrap(b.s0 - a.s0) < wrap(a.s1 - a.s0)) { linked.add(a); linked.add(b); }
  }
  const nodes = (c, visit) => {
    const i0 = Math.floor(c.s0 / L * n), len = ((Math.floor(c.s1 / L * n) - i0) % n + n) % n;
    for (let q = 0; q <= len; q++) visit((i0 + q) % n);
  };
  const tight = new Float32Array(n), cover = new Uint8Array(n), nearLinked = new Uint8Array(n);
  for (const c of cs) if (linked.has(c)) nodes(c, (i) => { nearLinked[i] = 1; });
  for (const c of cs) {
    if (linked.has(c)) continue;
    t.lineCorners = [c]; TL.bakePathK(t, ds);
    nodes(c, (i) => { if (Math.abs(t.curv[i]) < 1e-6) return; cover[i]++; tight[i] = Math.max(tight[i], Math.abs(t.lineK[i])); });
  }
  t.lineCorners = cs; TL.bakePathK(t, ds);
  assert.deepEqual([...t.lineK], [...shipped], "re-baking reproduces the shipped table");
  const loose = [];
  let shared = 0;
  for (let i = 0; i < n; i++) {
    if (cover[i] < 2 || nearLinked[i]) continue;
    shared++;
    if (Math.abs(t.lineK[i]) < tight[i] - 1e-6) loose.push(`${i}: ${Math.abs(t.lineK[i]).toFixed(5)} < ${tight[i].toFixed(5)}`);
  }
  assert.ok(shared > 0, "monaco has overlapping non-linked windows to check");
  assert.deepEqual(loose, [], `${loose.length} of ${shared} shared nodes looser than their tightest window`);
});

test("catalunya: the camera floor over the pit apron reads the levelled ground (#11826 T2)", () => {
  const t = build("catalunya"), pit = t.pit;
  // the HEIGHT knob pushed far down: the eye rides the clamp, so eye.y - MIN_CLEAR is the ground it read
  const rig = loadRig({ CamTune: { get: () => 0, cornerLead: () => null, cornerHang: () => null, speedFov: () => 1,
    bob: () => 1, apply: (_m, eye, _t, fov) => { eye[1] -= 30; return fov; } } });
  rig.ctx.Tracks = B.Tracks;
  const MIN_CLEAR = 0.8, fr = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 }, pr = {};
  let rows = 0, worst = { err: 0 }, levelled = 0;
  for (let k = 0; k < t.n; k++) {
    if (!(pit.keep[k] > 0 && pit.w[k] > 0.99)) continue;
    for (const mode of ["side", "pitwall"]) {
      const s = k / t.n * t.total;
      B.Tracks.sample(t, s, fr);
      const eye = rig.cams.vantage(t, mode, s, pit.side * fr.hw, 30, 0, { snap: true }).eye;
      B.Tracks.project(t, eye[0], eye[2], null, eye[1], pr);
      B.Tracks.sample(t, pr.s, fr);
      const lat = (eye[0] - fr.p[0]) * fr.r[0] + (eye[2] - fr.p[2]) * fr.r[2], beyond = Math.abs(lat) - fr.hw;
      const ke = Math.round(pr.s / t.total * t.n) % t.n;
      if (Math.sign(lat) !== pit.side || beyond <= 0 || !(pit.keep[ke] > 0)) continue;
      rows++;
      const want = t.surface.heightAt(ke, beyond, pit.side), got = eye[1] - MIN_CLEAR, err = Math.abs(got - want);
      if (Math.abs(want - t.surface.heightAt(ke, beyond)) > 0.1) levelled++;
      if (err > worst.err) worst = { err, k: ke, mode, beyond: +beyond.toFixed(2), got: +got.toFixed(3), want: +want.toFixed(3) };
    }
  }
  assert.ok(rows > 50, `pit-side eyes past the road edge: ${rows}`);
  assert.ok(levelled > 0, "some sampled spots sit where the apron levelling differs from the bare slope");
  assert.ok(worst.err <= 0.05, `floor vs heightAt(k, d, pit.side) off by ${worst.err.toFixed(3)} m: ${JSON.stringify(worst)}`);
});
