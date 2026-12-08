// kerb-berm-surface — designer kerb styles (flat/sausage/rumble) change the
// kerb ribbon height profile, and def.berms raises the outer terrain on a
// banked corner. Shipped circuits without those fields stay on engine defaults.
//
// Run: node --test tests/unit/kerb-berm-surface.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";
import { bootEditor, design, ellipse } from "../helpers/editor-vm.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools/track/verify-track.cjs"));

let Tracks = null;
const engine = () => { Tracks = Tracks || buildContext(null, { quiet: true }); return Tracks; };

/** Build a shipped circuit with optional def overrides (kerbStyle / berms). */
function buildShip(id, extra) {
  const T = engine();
  const base = T.LIST.find((d) => d.id === id);
  assert.ok(base, id);
  const def = Object.assign({}, base, extra || {});
  return { def, track: T.build(def), Surface: T._vmContext.TrackSurface };
}

/** Kerb ribbon ring stats from palette-matched verts (pairs = one ring). */
function kerbRingStats(track, def) {
  const g = track.roadGeo, pal = def.palette;
  const ka = pal.kerbA, kb = pal.kerbB;
  const near = (i, c) => {
    const r = g.col[i * 3], gg = g.col[i * 3 + 1], b = g.col[i * 3 + 2];
    return Math.abs(r - c[0]) < 1e-3 && Math.abs(gg - c[1]) < 1e-3 && Math.abs(b - c[2]) < 1e-3;
  };
  const isKerb = (i) => near(i, ka) || near(i, kb);
  // buildKerbs emits rings as consecutive vert pairs; collect |ΔY| across rails
  // and along successive rings (skipping coincident stripe-boundary dups).
  let railSum = 0, railN = 0, alongSum = 0, alongN = 0, meanY = 0, n = 0;
  let prevMid = null;
  for (let i = 0; i + 1 < g.pos.length / 3; i++) {
    if (!isKerb(i) || !isKerb(i + 1)) continue;
    // A ring is two verts; skip if they are not a left/right pair (same colour stripe).
    const y0 = g.pos[i * 3 + 1], y1 = g.pos[(i + 1) * 3 + 1];
    const mid = 0.5 * (y0 + y1);
    railSum += Math.abs(y0 - y1); railN++;
    meanY += mid; n++;
    if (prevMid != null) {
      const d = Math.abs(mid - prevMid);
      // Coincident stripe-boundary copies share a position (d ≈ 0); skip those.
      if (d > 1e-5) { alongSum += d; alongN++; }
    }
    prevMid = mid;
    i++; // consume the pair
  }
  assert.ok(n > 100, "expected kerb rings, got " + n);
  return { meanY: meanY / n, railDelta: railSum / railN, alongDelta: alongN ? alongSum / alongN : 0, n };
}

test("kerbStyle sausage rises higher than flat; rumble varies along the ribbon", () => {
  const f = buildShip("monza", { kerbStyle: "flat" });
  const s = buildShip("monza", { kerbStyle: "sausage" });
  const r = buildShip("monza", { kerbStyle: "rumble" });
  const sf = kerbRingStats(f.track, f.def);
  const ss = kerbRingStats(s.track, s.def);
  const sr = kerbRingStats(r.track, r.def);
  assert.ok(ss.meanY > sf.meanY + 0.003, `sausage mean ${ss.meanY.toFixed(4)} > flat ${sf.meanY.toFixed(4)}`);
  // Sausage crowns the outer rail — larger |ΔY| across the two rails.
  assert.ok(ss.railDelta > sf.railDelta + 0.005, `sausage rail Δ ${ss.railDelta.toFixed(4)} > flat ${sf.railDelta.toFixed(4)}`);
  // Rumble corrugates along the lap — larger mean |ΔY| between successive rings.
  assert.ok(sr.alongDelta > sf.alongDelta + 0.01, `rumble along Δ ${sr.alongDelta.toFixed(4)} > flat ${sf.alongDelta.toFixed(4)}`);
});

test("berms:true lifts outer terrain on a banked node; berms:false does not", () => {
  // Custom banked loop through the designer codec path (toRaw → fromRaw).
  const { Tracks: T, C } = bootEditor();
  const mk = (berms) => {
    const it = C.sanitize(design({
      pts: ellipse(48, 700, 450),
      bankZones: [{ frac: 0.25, angleDeg: 18, widthM: 160 }],
      berms,
      kerbStyle: "flat",
    }));
    const def = T._vmContext.TrackDef.fromRaw(C.toRaw(it));
    void def.points;
    const track = T.build(def);
    return { def, track, Surface: T._vmContext.TrackSurface };
  };
  const on = mk(true);
  const off = mk(false);
  assert.equal(on.def.berms, true);
  assert.equal(off.def.berms, false);
  const bp = on.track.bankP;
  assert.ok(bp, "bank profile present");
  let kBank = -1;
  for (let k = 0; k < on.track.n; k++) if (bp.lift[k] > 1) { kBank = k; break; }
  assert.ok(kBank >= 0, "a banked node exists");
  const outer = bp.bsign[kBank];
  assert.ok(outer === 1 || outer === -1, "outer side signed");
  const pOn = on.Surface.profile(on.def, on.track);
  const pOff = off.Surface.profile(off.def, off.track);
  const yOn = pOn.heightAt(kBank, 8, outer);
  const yOff = pOff.heightAt(kBank, 8, outer);
  const yIn = pOn.heightAt(kBank, 8, -outer);
  assert.ok(yOn > yOff + 0.3, `outer berm ${yOn.toFixed(2)} > off ${yOff.toFixed(2)}`);
  assert.ok(yOn > yIn + 0.2, `outer berm ${yOn.toFixed(2)} > inner ${yIn.toFixed(2)}`);
});

/** Kerb triangles by the sign of their XZ area: the road winding's sign vs the folded one (#9519 m1). */
function kerbTriSigns(track, def) {
  const g = track.roadGeo, P = g.pos, ka = def.palette.kerbA, kb = def.palette.kerbB;
  const near = (i, c) => Math.abs(g.col[i * 3] - c[0]) < 1e-3 && Math.abs(g.col[i * 3 + 1] - c[1]) < 1e-3 && Math.abs(g.col[i * 3 + 2] - c[2]) < 1e-3;
  const isKerb = (i) => g.trk[i * 3 + 2] === 0 && (near(i, ka) || near(i, kb));   // buildKerbSteps writes trk hw = 0
  let up = 0, folded = 0;
  for (let t = 0; t < g.idx.length; t += 3) {
    const a = g.idx[t], b = g.idx[t + 1], c = g.idx[t + 2];
    if (!isKerb(a) || !isKerb(b) || !isKerb(c)) continue;
    const ex1 = P[b * 3] - P[a * 3], ez1 = P[b * 3 + 2] - P[a * 3 + 2], ex2 = P[c * 3] - P[a * 3], ez2 = P[c * 3 + 2] - P[a * 3 + 2];
    const ny = ez1 * ex2 - ex1 * ez2;
    if (Math.abs(ny) < 1e-6) continue;   // a rail pulled onto its partner: zero area, not folded
    if (ny > 0) up++; else folded++;
  }
  return { up, folded };
}

test("kerb rails take the road's fold clamp: a kink tighter than the rail narrows the strip, never folds it", () => {
  // A triangle traced every 40 m: its three Catmull-Rom corners are tighter than the kerb's outer rail
  // (hw + 1.1 m). Before the clamp this build had 20 folded kerb triangles at the acute corner.
  const T = engine(), ctx = T._vmContext;
  const raw0 = ctx.TrackDefs.find((d) => d.id === "monza");
  const pts = [];
  for (const [p, q] of [[[0, 0], [900, 0]], [[900, 0], [0, 350]], [[0, 350], [0, 0]]]) {
    const m = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 40);
    for (let i = 0; i < m; i++) pts.push([p[0] + (q[0] - p[0]) * i / m, p[1] + (q[1] - p[1]) * i / m]);
  }
  const raw = Object.assign({}, raw0, { id: "fold_probe", path: { len: 2200, pts }, turns: null, sectors: null, kerbs: null, bankZones: null, elevations: null, bridges: null, hwZones: null });
  const def = ctx.TrackDef.fromRaw(raw);
  void def.points;
  const { up, folded } = kerbTriSigns(T.build(def), def);
  assert.ok(up > 50, `the probe lays kerbs (${up} up-facing triangles)`);
  assert.equal(folded, 0, `${folded} folded kerb triangles`);
});

test("the kerb mask covers exactly the painted kerb quads, never a node past a kerb's end (#9519 m4)", () => {
  // onKerb reads node floor(s/ds), so node k is on the paint iff the quad k..k+1 is laid. The mask once marked
  // k0..k1 inclusive while ribbon() laid quads k0..k1-1: every kerb read one node (~4 m) longer than drawn.
  for (const id of ["monza", "suzuka"]) {
    const { def, track } = buildShip(id);
    const g = track.roadGeo, n = track.n, ds = track.total / n, ka = def.palette.kerbA, kb = def.palette.kerbB;
    const near = (i, c) => Math.abs(g.col[i * 3] - c[0]) < 1e-3 && Math.abs(g.col[i * 3 + 1] - c[1]) < 1e-3 && Math.abs(g.col[i * 3 + 2] - c[2]) < 1e-3;
    const isKerb = (i) => g.trk[i * 3 + 2] === 0 && (near(i, ka) || near(i, kb));
    const quads = { L: new Uint8Array(n), R: new Uint8Array(n) };
    for (let t = 0; t < g.idx.length; t += 3) {
      const tri = [g.idx[t], g.idx[t + 1], g.idx[t + 2]];
      if (!tri.every(isKerb)) continue;
      const a = Math.min(...tri.map((i) => g.trk[i * 3]));   // the span's start arc (unwrapped, k·ds)
      const k = ((Math.floor(a / ds + 1e-6) % n) + n) % n;
      quads[g.trk[tri[0] * 3 + 1] > 0 ? "R" : "L"][k] = 1;
    }
    for (const [side, mask] of [["L", track.kerbL], ["R", track.kerbR]]) {
      let laid = 0, extra = 0, missing = 0, first = -1;
      for (let k = 0; k < n; k++) {
        laid += quads[side][k];
        if (mask[k] && !quads[side][k]) { extra++; if (first < 0) first = k; }
        if (!mask[k] && quads[side][k]) missing++;
      }
      assert.ok(laid > 20, `${id} ${side}: kerb quads found (${laid})`);
      assert.equal(extra, 0, `${id} ${side}: ${extra} mask nodes past a kerb's last quad (first k${first})`);
      assert.equal(missing, 0, `${id} ${side}: ${missing} kerb quads the mask misses`);
    }
  }
});

test("shipped circuit without kerbStyle/berms still builds (defaults)", () => {
  const { def, track } = buildShip("monza");
  assert.equal(def.kerbStyle, undefined);
  assert.equal(def.berms, undefined);
  // Kerbs must contribute real geometry: the default build has kerb rings (palette
  // matched) and the same vertex count as an explicit "flat" kerbStyle on the same def.
  const stats = kerbRingStats(track, def);
  assert.ok(stats.n > 100, `default build has kerb rings (${stats.n})`);
  const flat = buildShip("monza", { kerbStyle: "flat" });
  assert.equal(track.roadGeo.pos.length, flat.track.roadGeo.pos.length, "default kerb style == flat vertex count");
});
