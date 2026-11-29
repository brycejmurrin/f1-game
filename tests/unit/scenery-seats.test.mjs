// @doc Scenery seats (#5111): qatar verges trimmed not dropped, crowds kept out from under another road section, props seated on the drawn ground.
// scenery-seats.test.mjs — four engine defects from hunt lane G (2026-11-04),
// each measured in this VM on the base and failing there:
//   #5080 qatar: 53 of 620 green verges dropped whole by modelGroup's mid-box
//         road test, though 45 never touch the tarmac (now trimmed per cell).
//         Each cell of a patch the road hit must also clear the road's
//         footprint height-blind (montreal 26 faces under the hairpin).
//   #5086 a crowd standing on a tread rejBox passed as "below the road" came
//         0.1-0.3 m under ANOTHER section's asphalt (estoril 12, shanghai 8).
//   #5088 props seated from the road frame float or sink on slopes (cota
//         motorhome posts 2.1 / 6.2 m under, shanghai's shed buried, sochi's
//         plaza strips 0.7-1.1 m under at their ends).
//   #5084 jeddah: 37 street-barrier panels on 1.7-2.3 m of air beside the
//         raised road platform (now skirted to the ground).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const H = require("../../tools/lib/track-build-vm.cjs");
const { seatProbe } = require("../helpers/scenery-seat-probe.cjs");
let env = null;
const ctx = () => (env || (env = H.buildContext({})));
const def = (id) => ctx().Tracks.LIST.find((d) => d.id === id);

test("qatar's green verges near a kerb are trimmed, not dropped whole (#5080)", () => {
  const e = ctx(), m0 = e.mark(), t = e.Tracks.build(def("qatar"));
  try {
    const verge = t.modelDiagnostics.suppressed.filter((s) => /^qatar-green-verge-/.test(s.id));
    assert.ok(verge.length <= 8, `${verge.length} qatar verges suppressed (53 on the base; 8 overlap the tarmac): ` +
      verge.map((s) => `${s.id} ${s.reason}`).join(", "));
    // The pit complex still drops a patch whole.
    assert.ok(t.modelDiagnostics.suppressed.some((s) => /superseded by the pit complex/.test(s.reason)),
      "qatar's sand aprons are still superseded by the pit complex");
  } finally { e.trim(m0); e.release(t); }
});

test("a trimmed patch draws no cell under the asphalt of an embanked road (#5080)", () => {
  // rejBox skips a box whose top is >0.3 m under the road, so the per-cell
  // guard alone kept drape faces inside the road's footprint, under its
  // asphalt: montreal-park-lawn-r-10 26 faces 1.5-1.6 m under the hairpin,
  // nurburgring 18, monza 5 (0 on the base, where the patches were dropped whole).
  const e = ctx(), bad = [];
  for (const id of ["montreal", "nurburgring", "monza"]) {
    const m0 = e.mark(), t = e.Tracks.build(def(id));
    try {
      for (const p of H.shipped(e.prims.slice(m0), e.liveBufs)) {
        if (p.buf !== t.propsGeo || p.name !== "emit") continue;
        if (p.maxX - p.minX > 30 || p.maxZ - p.minZ > 30 || p.maxY - p.minY > 4) continue;
        const x = (p.minX + p.maxX) / 2, z = (p.minZ + p.maxZ) / 2;
        for (let i = 0; i < t.n; i++) {
          const j = (i + 1) % t.n, dx = t.px[j] - t.px[i], dz = t.pz[j] - t.pz[i], L2 = dx * dx + dz * dz;
          const ex = x - t.px[i], ez = z - t.pz[i];
          if (L2 < 0.01 || ex * ex + ez * ez > 2500) continue;
          const s = Math.max(0, Math.min(1, (ex * dx + ez * dz) / L2));
          const lat = Math.hypot(ex - s * dx, ez - s * dz), w = t.hw[i] + (t.hw[j] - t.hw[i]) * s;
          const under = p.maxY - (t.py[i] + (t.py[j] - t.py[i]) * s);
          // under the asphalt, not under a bridge span 3 m or more up
          if (lat < w && under < 3) { bad.push(`${id} frac ${(i / t.n).toFixed(3)} lat ${lat.toFixed(1)}/${w.toFixed(1)} top ${under.toFixed(2)}`); break; }
        }
      }
    } finally { e.trim(m0); e.release(t); }
  }
  assert.deepEqual(bad, [], `${bad.length} draped faces inside the road footprint: ${bad.join("; ")}`);
});

test("no crowd body stands flush under another road section (#5086)", () => {
  const e = ctx(), bad = [];
  for (const id of ["estoril", "shanghai"]) {
    const m0 = e.mark(), t = e.Tracks.build(def(id));
    try {
      for (const p of H.shipped(e.prims.slice(m0), e.liveBufs)) {
        if (p.buf !== t.propsGeo) continue;
        const cx = (p.minX + p.maxX) / 2, cz = (p.minZ + p.maxZ) / 2;
        for (let k = 0; k < t.n; k++) {
          const dx = cx - t.px[k], dz = cz - t.pz[k];
          if (dx * dx + dz * dz > 900) continue;
          const lat = dx * t.rx[k] + dz * t.rz[k], al = dx * t.tx[k] + dz * t.tz[k];
          if (Math.abs(lat) > t.hw[k] || Math.abs(al) > t.total / t.n / 2 + 0.01) continue;
          const top = p.maxY - (t.py[k] + t.ry[k] * lat);
          if (top >= -0.3 && top <= 0.2) bad.push(`${id} frac ${(k / t.n).toFixed(3)} lat ${lat.toFixed(1)} top ${top.toFixed(2)}`);
          break;
        }
      }
    } finally { e.trim(m0); e.release(t); }
  }
  assert.deepEqual(bad, [], `props tops within 0.3 m under the road (estoril 12, shanghai 8 on the base): ${bad.join("; ")}`);
});

test("props near the road are seated on the drawn ground, not the road frame (#5088, #5084)", () => {
  const e = ctx();
  for (const id of ["cota", "shanghai", "sochi"]) {
    const r = seatProbe(e, id);
    assert.equal(r.sunkNear, 0, `${id}: ${r.sunkNear} props buried within 40 m of the road ` +
      `(base: cota 2, shanghai 1, sochi 5): ${JSON.stringify(r.sunks)}`);
  }
  // #5088 item 1 and the issue's ratchet: nothing floats within 40 m of the road at
  // the five circuits it named. Base: kyalami 10 iron-terrace truss posts 0.5-0.6 m
  // off the falling ground (road-frame foot); the nurburgring pine and kyalami trees
  // of the report already read 0.
  for (const id of ["nurburgring", "kyalami", "cota", "shanghai", "sochi"]) {
    const r = seatProbe(e, id);
    assert.equal(r.floatNear, 0, `${id}: ${r.floatNear} props float within 40 m of the road: ${JSON.stringify(r.floats.slice(0, 4))}`);
  }
  // Jeddah's street panels (boxes): skirted to the ground. Its tree trunks are
  // a separate, pre-existing 0.5-0.8 m case (cylinders) and not this rule's.
  const j = seatProbe(e, "jeddah");
  const panels = j.floats.filter((f) => f.name === "addBox");
  assert.deepEqual(panels, [], `jeddah: ${panels.length} boxes float near the road (37 panels on the base)`);
});

test("stand terraces reuse per-lateral tier chord data within a bay (#7345 row 4)", () => {
  const prof = { invocations: 0, chordBuilds: 0, chordCacheHits: 0, kappaBuilds: 0 };
  try {
    const e = ctx();
    const jdef = def("jerez");
    jdef._tierProfile = prof;
    const m0 = e.mark();
    const t = e.Tracks.build(jdef);
    e.trim(m0);
    e.release(t);
    assert.ok(prof.invocations > 500, `curveTier ran ${prof.invocations} times on jerez terraces`);
    assert.ok(prof.kappaBuilds < prof.chordBuilds * 0.5,
      `kappa must be measured once per bay, not per tier row (kappa=${prof.kappaBuilds} chords=${prof.chordBuilds})`);
  } finally {
    const jdef = def("jerez");
    if (jdef) delete jdef._tierProfile;
  }
});
