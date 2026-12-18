// helmets.test.mjs — one readable helmet per driver, and none of them the
// colour of the car it sits in.
//
// The helmet used to be the team's own paint: a papaya dome in a papaya
// McLaren, invisible at every distance the game is played at, and identical
// for both drivers in the team. js/car/helmets.js gives each race number a
// design — a base plus zones in (latitude, azimuth) — which js/car/car3d.js
// paints per vertex into the car mesh. This pins the properties that make that
// worth doing: every driver has one, every one separates from its own car, and
// the pieces the geometry depends on stay where car3d expects them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const load = (p, name) => new Function(read(p) + "; return " + name + ";")();
const Helmets = load("js/car/helmets.js", "Helmets");
const Teams = new Function(read("js/core/mat4.js") + ";\n" + read("js/data/teams.js") + "; return Teams;")();

const loadLegends = () => load("js/core/mat4.js", "M4") && new Function(read("js/core/mat4.js") + "; " + read("js/data/legends.js") + "; return Legends;")();

const grid = () => {
  const out = [];
  for (const t of Teams.LIST) for (const d of t.drivers) out.push({ ...d, team: t.short, teamC: t.color });
  return out;
};
// The same "too close to the car" test the module uses to decide on the alt.
const dist = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

test("every driver on the grid has a hand-made design, not a generated one", () => {
  const missing = grid().filter((d) => !Helmets.DESIGNS[d.num]).map((d) => `${d.code} #${d.num}`);
  assert.deepEqual(missing, [], "add the number to DESIGNS in js/car/helmets.js");
  assert.equal(Object.keys(Helmets.DESIGNS).length, grid().length, "one design per seat, no orphans");
});

test("no helmet is the colour of the car it sits in", () => {
  // The whole point of the module: a helmet that matches its own car is
  // invisible in the only views that show it.
  const blend = [];
  for (const d of grid()) {
    const des = Helmets.designFor(d.num, d.teamC);
    if (dist(des.base, d.teamC) < 0.30) blend.push(`${d.code} (${d.team}) base ${des.base.map((x) => x.toFixed(2))}`);
  }
  assert.deepEqual(blend, [], "pick a base that separates from the team colour, or give the design an `alt`");
});

test("a design that WOULD blend falls back to its alt, and the alt is a real escape", () => {
  // A custom or career team can be painted anything, so the fallback has to
  // work — this drives each design with its OWN base as the car colour.
  for (const num of Object.keys(Helmets.DESIGNS).map(Number)) {
    const d = Helmets.DESIGNS[num];
    assert.ok(d.alt, `#${num} has no alt`);
    const shifted = Helmets.designFor(num, d.base);
    assert.equal(shifted.shifted, true, `#${num} did not fall back when the car matched its base`);
    assert.ok(dist(shifted.base, d.base) >= 0.30, `#${num}'s alt is too close to its own base`);
  }
});

test("a shifted design's styled mark never paints in the shell colour (#13097)", () => {
  // With no HELMET ACCENT, styled() takes the design's alt as the mark; a shifted
  // design moved its alt onto the shell, so the mark must come from elsewhere.
  for (const num of Object.keys(Helmets.DESIGNS).map(Number)) {
    const shifted = Helmets.designFor(num, Helmets.DESIGNS[num].base);
    for (const style of Helmets.STYLES.slice(1)) {
      const s = Helmets.styled(shifted, style);
      assert.ok(dist(s.alt, s.base) >= 0.30, `#${num} ${style}: mark ${s.alt} is the shell ${s.base}`);
    }
  }
  // the issue's literal case: a car merely NEAR the driver's base, on a grid and a generated lid
  const nudge = (c) => [Math.min(1, c[0] + 0.05), c[1], c[2]];
  for (const num of [3, 99, 412]) {
    const des = Helmets.designFor(num, nudge(Helmets.designFor(num).base));
    assert.equal(des.shifted, true, `#${num} did not shift`);
    const s = Helmets.styled(des, "stripe");
    assert.ok(dist(s.alt, s.base) >= 0.30, `#${num} stripe: mark ${s.alt} is the shell ${s.base}`);
  }
});

test("every colour is a real rgb triple in range, and every zone kind exists", () => {
  const ok = (c, where) => {
    assert.ok(Array.isArray(c) && c.length === 3, `${where}: not an rgb triple`);
    for (const v of c) assert.ok(typeof v === "number" && v >= 0 && v <= 1, `${where}: ${v} out of 0..1`);
  };
  for (const num of Object.keys(Helmets.DESIGNS)) {
    const d = Helmets.DESIGNS[num];
    ok(d.base, `#${num} base`);
    ok(d.alt, `#${num} alt`);
    ok(d.visor, `#${num} visor`);
    for (const z of d.zones) {
      assert.ok(Helmets.ZONES[z.k], `#${num}: no zone kind "${z.k}"`);
      ok(z.c, `#${num} zone ${z.k}`);
    }
  }
});

test("the painter answers for every point of the shell, and paints more than the base", () => {
  for (const num of Object.keys(Helmets.DESIGNS).map(Number)) {
    const des = Helmets.designFor(num, null);
    const paint = Helmets.painter(des);
    const seen = new Set();
    for (let t = 0; t <= 1.0001; t += 0.05) {
      for (let az = 0; az < 360; az += 5) {
        const c = paint(Math.min(1, t), az);
        assert.ok(Array.isArray(c) && c.length === 3, `#${num}: no colour at t=${t.toFixed(2)} az=${az}`);
        seen.add(c.join(","));
      }
    }
    // a design nobody can tell from a plain ball is not a design
    assert.ok(seen.size >= 3, `#${num} paints only ${seen.size} colour(s) — its zones do not land on the shell`);
  }
});

test("the visor is an aperture over the eyes: front only, and neither the crown nor the chin", () => {
  assert.equal(Helmets.isVisor(0.05, 0), false, "the crown is paint");
  assert.equal(Helmets.isVisor(0.30, 0), false, "the brow is paint — the aperture is not up on the forehead");
  assert.equal(Helmets.isVisor(0.53, 0), true, "straight ahead is visor");
  assert.equal(Helmets.isVisor(0.53, 180), false, "the back of the head is paint");
  assert.equal(Helmets.isVisor(0.53, 110), false, "the temples are paint");
  assert.equal(Helmets.isVisor(0.95, 0), false, "the chin bar is paint");
  // symmetric about the nose, and wrapping 0 rather than clipping at 359
  for (const az of [10, 25, 40]) assert.equal(Helmets.isVisor(0.53, az), Helmets.isVisor(0.53, 360 - az), `asymmetric at ${az}`);
  // a LENS: widest across the eyes, closing toward the brow and the nose
  const width = (t) => { let n = 0; for (let az = 0; az < 360; az++) if (Helmets.isVisor(t, az)) n++; return n; };
  assert.ok(width(0.53) > width(0.43) && width(0.53) > width(0.64), "the aperture is widest in the middle, not a rectangle");
});

test("shell() marks the visor as glass and the paint as paint", () => {
  const shell = Helmets.shell(Helmets.designFor(44, null));
  const eye = shell(0.53, 0), crown = shell(0.05, 0);
  assert.equal(eye.glass, true);
  assert.equal(crown.glass, false);
  assert.deepEqual([...eye.c], [...Helmets.DESIGNS[44].visor], "the aperture wears the design's visor tint");
});

test("the shell holds the proportions traced off the reference photographs", () => {
  // Not a judgement call any more. SHAPE's W comes off a straight-on front
  // shot and its F/B off the median of eleven side-on portraits, so what this
  // pins is what those photographs measured: 0.25 m tall, four fifths as wide
  // as it is tall, a quarter longer than it is tall, fattest just below the
  // middle, and ending at a neck rim rather than tapering to a point.
  const out = { pos: [], nrm: [], col: [], mat: [], idx: [] };
  Helmets.build(out, 0, 0.63, -0.075, Helmets.designFor(44, null), { paint: 1, glass: 2 });
  let minY = Infinity, maxY = -Infinity, maxX = 0, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < out.pos.length; i += 3) {
    minY = Math.min(minY, out.pos[i + 1]); maxY = Math.max(maxY, out.pos[i + 1]);
    maxX = Math.max(maxX, Math.abs(out.pos[i]));
    minZ = Math.min(minZ, out.pos[i + 2]); maxZ = Math.max(maxZ, out.pos[i + 2]);
  }
  const h = maxY - minY, w = 2 * maxX, d = maxZ - minZ;
  assert.ok(h > 0.24 && h < 0.31, `height ${h.toFixed(3)} is not head-sized`);
  assert.ok(w > 0.18 && w < 0.24, `width ${w.toFixed(3)} is not head-sized`);
  assert.ok(h > w, "a helmet is taller than it is wide");
  assert.ok(d > w, "and a little deeper than it is wide");
  // the widest ring is at the ears, above the bottom of the shell
  const widest = Helmets.SHAPE.W.indexOf(Math.max(...Helmets.SHAPE.W));
  assert.ok(Helmets.SHAPE.T[widest] > 0.3 && Helmets.SHAPE.T[widest] < 0.75, "widest at the ears, not at the rim");
  assert.ok(d / h > 1.18 && d / h < 1.32, `length:height ${(d / h).toFixed(2)} — the photographs measured 1.21`);
  // FATTEST LOW. Both extremes sit level with the jaw, not up at the brow.
  // Four earlier hand-drawn tables put the maximum reach at the chin instead
  // and the profile read as a bus front.
  for (const col of ["F", "B"]) {
    const a = Helmets.SHAPE[col], t = Helmets.SHAPE.T[a.indexOf(Math.max(...a))];
    assert.ok(t > 0.5 && t < 0.75, `${col} reaches furthest at t=${t}, not at 55-70% of the height`);
  }
  // ONE HUMP, NO STEPS. The old table stepped the outline — a proud brow, a
  // recessed aperture, a chin bar jutting out under it. The photographs show
  // none of that: the silhouette rises once and falls once.
  for (const col of ["W", "F", "B"]) {
    const a = Helmets.SHAPE[col];
    // a 2 mm deadband: the traced width holds a genuine flat band across the
    // widest part of the shell, and reading each equal row as a turn would
    // count that plateau as a step
    let turns = 0, dir = 0;
    for (let i = 1; i < a.length; i++) {
      const d = a[i] - a[i - 1];
      if (Math.abs(d) <= 0.002) continue;
      if (dir && Math.sign(d) !== dir) turns++;
      dir = Math.sign(d);
    }
    assert.ok(turns <= 1, `${col} changes direction ${turns} times — the outline is stepped, not a single curve`);
  }
  // the neck rim is a flat cut: narrower than the widest ring, but still a
  // real opening rather than the point every view rounds off to in a photo
  const wMax = Math.max(...Helmets.SHAPE.W), wRim = Helmets.SHAPE.W[Helmets.SHAPE.W.length - 1];
  assert.ok(wRim < wMax * 0.8, "the shell does not taper in to the neck");
  assert.ok(wRim > wMax * 0.35, "the rim closes to a slit — the photo rounds off below it, the shell should not follow");
  // a closed, well-formed surface: every index in range, no degenerate normals
  const n = out.pos.length / 3;
  assert.ok(out.idx.every((i) => i >= 0 && i < n), "index out of range");
  for (let i = 0; i < out.nrm.length; i += 3) {
    const m = Math.hypot(out.nrm[i], out.nrm[i + 1], out.nrm[i + 2]);
    assert.ok(Math.abs(m - 1) < 1e-6, `normal ${i / 3} is not unit (${m})`);
  }
  assert.ok(out.mat.includes(2), "the visor vertices carry the glass surface");
});

test("a number off the grid gets a design of its own, stable and distinct", () => {
  const a = Helmets.generated(101), b = Helmets.generated(101), c = Helmets.generated(102);
  assert.deepEqual(a.base, b.base, "the same driver keeps the same head between sessions");
  assert.deepEqual(a.zones.map((z) => z.k), b.zones.map((z) => z.k));
  assert.equal(a.generated, true);
  assert.ok(a.zones.length > 0, "a generated design still has marks");
  assert.notDeepEqual([a.base, a.zones.length], [c.base, c.zones.length], "two career drivers do not share a helmet");
  const paint = Helmets.painter(Helmets.designFor(101, [0.5, 0.5, 0.5]));
  assert.ok(Array.isArray(paint(0.4, 40)));
});

test("a legend or MY TEAM driver never wears a 2026 driver's design, whatever number he carries", () => {
  const Legends = loadLegends();
  const gridNames = new Set(Object.values(Helmets.DESIGNS).map((d) => d.name));
  const seen = new Set();
  for (const l of Legends.LIST) {
    // num 1 is the neutral fallback (Norris on the grid), 12 Senna (Antonelli), 5 Mansell (Bortoleto).
    const d = Helmets.designFor(l.num || 1, null, l.code);
    assert.equal(d.generated, true, `${l.code} got a hand-made grid design (${d.name})`);
    assert.ok(!gridNames.has(d.name), `${l.code} wears ${d.name}'s lid`);
    assert.equal(d.name, l.code);
    assert.deepEqual(Helmets.designFor(l.num || 1, null, l.code).base, d.base, "stable between calls");
    seen.add(JSON.stringify([d.base, d.zones.map((z) => z.k + z.c)]));
  }
  // generated() draws from a 12-colour wheel, so a dozen keys can share a head (birthday bound,
  // ~7-8 distinct expected); the floor guards a hash that collapses to a handful.
  assert.ok(seen.size >= 6, `legend helmets collapse: ${seen.size} distinct of ${Legends.LIST.length}`);
  // No key = the old behaviour, so the 2026 grid is untouched.
  assert.equal(Helmets.designFor(1, null).name, "NOR");
});

test("car3d keys the helmet on the legend / custom driver, not the number", () => {
  const car3d = read("js/car/car3d.js");
  const src = car3d.match(/function helmetKey\(opts\) \{[\s\S]*?\n  \}\n/);
  assert.ok(src, "car3d has helmetKey(opts)");
  assert.match(car3d, /Helmets\.designFor\(opts && opts\.num, c1, helmetKey\(opts\)\)/);
  const Legends = loadLegends();
  const helmetKey = new Function("Legends", src[0] + "; return helmetKey;")(Legends);
  assert.equal(helmetKey({ teamId: "mclaren", num: 1 }), null, "a 2026 team keeps its hand-made design");
  assert.equal(helmetKey({ teamId: "legend_fangio", num: 1 }), "FAN");
  assert.equal(helmetKey({ teamId: "legends", num: 12 }), "SEN", "a unique number names the legend in the player's slot");
  assert.equal(helmetKey({ teamId: "legends", num: 1 }), "LGD#1", "the shared neutral 1 is not Norris");
  assert.equal(helmetKey({ teamId: "custom", num: 44 }), "custom#44", "MY TEAM #44 is not Hamilton's lid");
  assert.equal(helmetKey({ teamId: "legends", num: 3, helmetKey: "VET" }), "VET", "an explicit key wins");
  const des = Helmets.designFor(44, null, helmetKey({ teamId: "custom", num: 44 }));
  assert.equal(des.generated, true);
});

test("car3d builds the helmet through Helmets, and keeps no head geometry of its own", () => {
  const car3d = read("js/car/car3d.js");
  assert.match(car3d, /Helmets\.build\(out,/, "and hands the mesh to Helmets to fill");
  assert.doesNotMatch(car3d, /HELMET_ACCENT/, "the old eight-colour accent table is gone, not orphaned");
  assert.doesNotMatch(car3d, /function addDome\(/, "the hemisphere builder went with it — Helmets owns the shell");
});

test("the profile is a spline through the traced rows, not nineteen straight segments", () => {
  // Joining the rows with straight lines creased the shell at every one of
  // them, worst at the crown, where it drew a flat cap with a hard rim. The
  // check is that the slope does not jump as t crosses a row.
  const T = Helmets.SHAPE.T;
  const fwd = (t) => Helmets.pointAt(t, 0)[2];
  const worst = { jump: 0, t: null };
  for (let i = 1; i < T.length - 1; i++) {
    const t = T[i], e = 0.004;
    const before = (fwd(t) - fwd(t - e)) / e, after = (fwd(t + e) - fwd(t)) / e;
    const jump = Math.abs(after - before) / Math.max(0.02, Math.abs(before), Math.abs(after));
    if (jump > worst.jump) { worst.jump = jump; worst.t = t; }
  }
  assert.ok(worst.jump < 0.5, `slope jumps ${worst.jump.toFixed(2)}x across the row at t=${worst.t} — tab() is interpolating linearly`);
});

// ── the paint is a picture, not a grid ───────────────────────────────────────
// The mottled designs used to be a hash per (ring, slice) cell. That matched
// the DENSITY of a mottled helmet and none of its STRUCTURE, so it rendered as
// a scatter of axis-aligned rectangles — and RAISING the mesh resolution made
// it worse, because the speckle itself was the subject. These pin the two
// properties that fixed it, so neither can quietly regress to grid noise.

test("the mottle draws connected strokes, not one-cell speckle", () => {
  // Run LENGTH does not discriminate: a 30%-density cell hash has a mean ink
  // run of 1/(1-0.3) = 1.4 cells, and the doodle measures 1.3 — a test on that
  // would have passed either way. What actually separates them is COHERENCE
  // BETWEEN RINGS: a level set's strokes carry from one ring to the next, and
  // an independent per-cell hash agrees only at chance, d^2 + (1-d)^2.
  // Measured on the DOODLE ALONE: a whole design also carries a cap, bands, a
  // keyline and the visor, whose edges are ring-to-ring disagreements too, and
  // they drag the figure to 67% whatever the doodle does.
  for (const num of [1, 10, 27]) {
    const zone = (Helmets.designFor(num, [0.9, 0.35, 0.05]).zones || []).find((z) => z.k === "mottle");
    assert.ok(zone, `#${num} has no mottle zone — this test is checking nothing`);
    const skin = Helmets.shell({ name: "M", base: [1, 1, 1], alt: [0, 0, 0], visor: [0, 0, 0], zones: [zone] });
    const dt = 1 / Helmets.RINGS, cell = 360 / Helmets.SLICES;
    const ink = (t, az) => skin(t, ((az % 360) + 360) % 360).c[0] < 0.5;
    let same = 0, n = 0, on = 0;
    for (let t = 0.12; t < 0.55; t += dt)
      for (let az = 0; az < 360; az += cell) { if (ink(t, az) === ink(t + dt, az)) same++; if (ink(t, az)) on++; n++; }
    const d = on / n, chance = d * d + (1 - d) * (1 - d);
    assert.ok(same / n > chance + 0.12,
      `#${num}: ring-to-ring agreement ${(100 * same / n).toFixed(0)}% against ${(100 * chance).toFixed(0)}% at chance — the pattern is independent per cell, not a stroke`);
  }
});

test("the mottle is resolution-free — the same doodle at any tessellation", () => {
  // Scoped to the MOTTLE. Bands and keylines snap to ring lines ON PURPOSE, so
  // their edges land exactly on mesh edges and come out crisp; they are
  // supposed to move with the grid. The doodle is not.
  const src = read("js/car/helmets.js");
  const mk = (text) => new Function(text + "; return Helmets;")();
  const alt = mk(src.replace(/const RINGS = \d+, SLICES = \d+;/, "const RINGS = 26, SLICES = 40;"));
  assert.equal(alt.SLICES, 40, "the rebuild did not take — the test is checking nothing");
  // Take the zone from a real design: ZONES holds the PREDICATES, not the
  // constructors, so ZONES.mottle(...) returns false and a shell built from it
  // has no doodle at all — a version of this test built that way compared two
  // blank shells and passed without checking anything.
  const only = (H) => {
    const z = (H.designFor(1, [0.9, 0.35, 0.05]).zones || []).find((x) => x.k === "mottle");
    assert.ok(z, "#1 has no mottle zone — this test is checking nothing");
    return H.shell({ name: "M", base: [1, 1, 1], alt: [0, 0, 0], visor: [1, 1, 1], zones: [z] });
  };
  const a = only(Helmets), b = only(alt);
  for (let t = 0.10; t < 0.90; t += 0.017)
    for (let az = 0; az < 360; az += 7)
      assert.deepEqual(b(t, az).c, a(t, az).c, `the doodle moved with the grid at t=${t.toFixed(3)} az=${az}`);
});

test("a quad splits only where the paint changes, and never moves the shell", () => {
  const S = { paint: 7, glass: 9, aero: false };   // the shell alone: the aero lofts sit OFF it by design (tested below)
  const build = (design) => {
    const out = { pos: [], nrm: [], col: [], mat: [], idx: [] };
    Helmets.build(out, 0, 0, 0, design, S);
    return out;
  };
  const base = Helmets.RINGS * Helmets.SLICES * 2;
  // A shell with no zones still has the visor and the neck trim, so it splits a
  // little; what it must not do is split everywhere.
  const flat = build({ name: "FLAT", base: [1, 1, 1], alt: [1, 1, 1], visor: [0, 0, 0], zones: [] });
  assert.ok(flat.idx.length / 3 < base * 1.5,
    `an unpainted shell emitted ${flat.idx.length / 3} against ${base} — the split is firing on quads whose corners agree`);
  // ...and a real design must split, or the whole mechanism is dead code.
  const nor = build(Helmets.designFor(1, [0.9, 0.35, 0.05]));
  assert.ok(nor.idx.length / 3 > base * 1.5, `#1 emitted ${nor.idx.length / 3} triangles — the split is not firing`);

  // Every vertex the split adds must lie ON the shell: this is a PAINT change,
  // and geometry that moved would be a silhouette change nothing else guards.
  // Y is monotone in t, so bisect t from the height, then check the radius.
  let worst = 0;
  for (let i = 0; i < nor.pos.length; i += 3) {
    const p = [nor.pos[i], nor.pos[i + 1], nor.pos[i + 2]];
    const az = Math.atan2(p[0], p[2]);
    let lo = 0, hi = 1;
    for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (Helmets.pointAt(m, az)[1] > p[1]) lo = m; else hi = m; }
    const q = Helmets.pointAt((lo + hi) / 2, az);
    worst = Math.max(worst, Math.hypot(q[0] - p[0], q[2] - p[2]));
  }
  assert.ok(worst < 1e-6, `a vertex sits ${worst.toExponential(2)} m off the shell — subdivision moved the geometry`);
});

test("maxSplit 0 is the unsplit grid, even on a busy design", () => {
  const base = Helmets.RINGS * Helmets.SLICES * 2;
  const out = { pos: [], nrm: [], col: [], mat: [], idx: [] };
  Helmets.build(out, 0, 0, 0, Helmets.designFor(1, [0.9, 0.35, 0.05]), { paint: 7, glass: 9, maxSplit: 0, aero: false });
  assert.equal(out.idx.length / 3, base, `maxSplit 0 emitted ${out.idx.length / 3}, not the ${base}-tri grid`);
});

test("simplePaint keeps the shell and visor without evaluating detailed zones per triangle", () => {
  let zoneCalls = 0;
  Helmets.ZONES.__testCount = () => { zoneCalls++; return false; };
  try {
    const design = {
      name: "FIELD", base: [0.8, 0.2, 0.1], alt: [0.1, 0.2, 0.8],
      visor: [0.02, 0.03, 0.04], zones: [{ k: "__testCount", c: [1, 1, 1] }],
    };
    const out = { pos: [], nrm: [], col: [], mat: [], idx: [] };
    Helmets.build(out, 0, 0, 0, design,
      { paint: 7, glass: 9, maxSplit: 0, simplePaint: true, aero: false });
    assert.equal(out.idx.length / 3, Helmets.FIELD_RINGS * Helmets.FIELD_SLICES * 2,
      "simple field paint must use the lower-detail shell intended for tens of pixels");
    assert.ok(out.idx.length / 3 < Helmets.RINGS * Helmets.SLICES,
      "field detail must stay below half the player helmet's base triangles");
    assert.ok(out.mat.includes(9), "the analytic visor still uses glass");
    assert.equal(zoneCalls, 0,
      "field helmets are tens of pixels wide; detailed artwork must not execute per triangle");
  } finally {
    delete Helmets.ZONES.__testCount;
  }
});

// THE AERO A REAL LID CARRIES (helmets.js buildAero): the chase camera sees the
// back and the top of the head, and a bare traced ovoid there reads as a ball.
// What is pinned is that each part exists where it belongs, stays a small loft
// rooted on the shell, and never moves the traced proportions above.
test("the lid carries a rear gurney, a top intake and a visor strip, all small and on the shell", () => {
  const S = { paint: 7, glass: 9 };
  const make = (aero, extra = {}) => {
    const out = { pos: [], nrm: [], col: [], mat: [], idx: [] };
    Helmets.build(out, 0, 0, 0, Helmets.designFor(44, null), { ...S, aero, ...extra });
    return out;
  };
  const bare = make(false), full = make(undefined);
  const aero = { pos: full.pos.slice(bare.pos.length), nrm: full.nrm.slice(bare.nrm.length), col: full.col.slice(bare.col.length) };
  const tris = (full.idx.length - bare.idx.length) / 3;
  // 160 -> 278 with the 2026 parts (#12965: chin bar, HANS anchors, tear-offs, peak).
  // The 4 mm endplate fins were measured at 4 px on the 852×393 lid frame and removed (#12966).
  assert.ok(tris > 60 && tris <= 286, `aero costs ${tris} triangles — tests/unit/car-wing-foil.test.mjs carries the body ceiling`);
  // where each part is: off the centre plane at the back, on the centreline on top, across the front
  const verts = [];
  for (let i = 0; i < aero.pos.length; i += 3) verts.push(aero.pos.slice(i, i + 3));
  const crownY = Helmets.SHAPE.Y[0] * 1.107;
  assert.ok(verts.some((p) => p[2] < -0.12 && p[1] > 0.02), "a gurney across the upper back");
  assert.ok(verts.some((p) => Math.abs(p[0]) < 0.03 && p[1] > crownY - 0.05 && p[2] > 0.03), "an intake on the crown's front");
  assert.ok(verts.some((p) => p[2] > 0.13 && Math.abs(p[0]) < 0.02 && p[1] < 0.06), "a strip over the eye port");
  assert.ok(verts.some((p) => p[2] > 0.06 && Math.abs(p[0]) > 0.08 && p[1] < 0.06), "...running round toward the temples");
  // small: nothing more than 2 cm off the traced shell, and the lid's extent is the shell's
  let worst = 0;
  for (const p of verts) {
    const az = Math.atan2(p[0], p[2]);
    let lo = 0, hi = 1;
    for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (Helmets.pointAt(m, az)[1] > p[1]) lo = m; else hi = m; }
    const q = Helmets.pointAt((lo + hi) / 2, az);
    worst = Math.max(worst, Math.hypot(q[0] - p[0], q[2] - p[2]));
  }
  assert.ok(worst < 0.02, `an aero vertex stands ${(worst * 1000).toFixed(1)} mm off the shell — a loft, not a lump`);
  const ext = (o, k, f) => f(...o.pos.filter((_, i) => i % 3 === k));
  for (const k of [0, 1, 2]) {
    assert.ok(ext(full, k, Math.max) <= ext(bare, k, Math.max) + 1e-9 && ext(full, k, Math.min) >= ext(bare, k, Math.min) - 1e-9,
      `axis ${k}: the aero pushes past the traced shell's extent`);
  }
  for (let i = 0; i < aero.nrm.length; i += 3) assert.ok(Math.abs(Math.hypot(aero.nrm[i], aero.nrm[i + 1], aero.nrm[i + 2]) - 1) < 1e-6, "aero normals are unit");
  assert.ok(aero.col.every((c) => c >= 0 && c <= 1), "aero paint stays in display range");
  // field and shadow builds keep the silhouette parts, drop the strip, and never run the design's zones
  let zoneCalls = 0;
  Helmets.ZONES.__aeroCount = () => { zoneCalls++; return false; };
  try {
    const design = { name: "F", base: [0.8, 0.2, 0.1], alt: [0.1, 0.2, 0.8], visor: [0, 0, 0], zones: [{ k: "__aeroCount", c: [1, 1, 1] }] };
    const out = { pos: [], nrm: [], col: [], mat: [], idx: [] }, shell = { pos: [], nrm: [], col: [], mat: [], idx: [] };
    Helmets.build(out, 0, 0, 0, design, { ...S, maxSplit: 0, simplePaint: true });
    Helmets.build(shell, 0, 0, 0, design, { ...S, maxSplit: 0, simplePaint: true, aero: false });
    const fieldAero = (out.idx.length - shell.idx.length) / 3;
    assert.ok(fieldAero > 0 && fieldAero < tris, `field aero ${fieldAero} keeps the gurney and intake, without the strip (${tris})`);
    assert.equal(zoneCalls, 0, "field aero paints the base, not the zones");
  } finally {
    delete Helmets.ZONES.__aeroCount;
  }
});

test("car3d's helmet note describes the lid helmets.js builds", () => {
  const car3d = read("js/car/car3d.js");
  assert.doesNotMatch(car3d, /carries its own ridge over the aperture and its own aero lip at the back/,
    "the traced shell has no aero lip — helmets.js buildAero adds the gurney, intake and visor strip");
  assert.match(car3d, /buildAero/, "the comment at the helmet build points at where the aero lives");
});

test("helmet-sheet.mjs --help exits 0 without rasterising", () => {
  const r = spawnSync(process.execPath, ["tools/car/helmet-sheet.mjs", "--help"], {
    encoding: "utf8", cwd: ROOT, timeout: 5000,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Usage:.*helmet-sheet/);
  // Help must not actually bake a sheet (no output path / write line).
  assert.doesNotMatch(r.stdout, /wrote |artifacts\/|scratch\//i);
});

// ---- the 2026 lid's parts (#12965), counted part by part: buildAero's spoiler, peak, chin bar, HANS, tear-offs ----
const SP = { paint: 20, glass: 32, carbon: 21, rubber: 22, metal: 23 };
const empty = () => ({ pos: [], nrm: [], col: [], mat: [], idx: [] });
const make = (num, extra = {}) => Helmets.build(empty(), 0, 0, 0, Helmets.designFor(num, null), { ...SP, ...extra });
// The aero run of a build as triangles: three corners, the colour and surface of the first.
function aeroTris(num, extra = {}) {
  const bare = make(num, { ...extra, aero: false }), full = make(num, extra);
  const v0 = bare.pos.length / 3, out = [];
  for (let v = v0; v < full.pos.length / 3; v += 3) {
    const P = (k) => full.pos.slice((v + k) * 3, (v + k) * 3 + 3);
    out.push({ p: [P(0), P(1), P(2)], c: full.col.slice(v * 3, v * 3 + 3), mat: full.mat[v] });
  }
  return out;
}
const cen = (t) => [0, 1, 2].map((k) => (t.p[0][k] + t.p[1][k] + t.p[2][k]) / 3);
const Y = (t) => Helmets.SHAPE.Y.reduce((a, y, i) => (Math.abs(Helmets.SHAPE.T[i] - t) < Math.abs(Helmets.SHAPE.T[a] - t) ? i : a), 0);
const yAt = (t) => Helmets.SHAPE.Y[Y(t)] * 1.107;
const DARK = [0.05, 0.05, 0.06];
const same = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 1e-9);

test("every new part is on full builds, finite, and on the surface it names", () => {
  const tr = aeroTris(44);
  for (const t of tr) for (const p of t.p) for (const x of p) assert.ok(Number.isFinite(x), "a non-finite aero vertex");
  const by = (m) => tr.filter((t) => t.mat === m);
  // HANS anchors are the only metal: 2 posts x (4 sides + a top) x 2 triangles, low on each side, behind the ear
  const met = by(SP.metal);
  assert.equal(met.length, 20, `${met.length} metal triangles, not two 10-triangle anchor posts`);
  for (const t of met) { const c = cen(t); assert.ok(Math.abs(c[0]) > 0.07 && c[2] < 0 && c[1] < yAt(0.7), `anchor triangle at ${c.map((x) => x.toFixed(3))}`); }
  assert.ok(met.some((t) => cen(t)[0] > 0) && met.some((t) => cen(t)[0] < 0), "one anchor each side");
  // carbon: the spoiler (back, high), the strip and peak (front, over the lens) and the vents (front, chin)
  const cf = by(SP.carbon).map(cen);
  assert.ok(cf.filter((c) => c[2] < -0.06 && c[1] > 0.02).length >= 24, "a carbon spoiler across the upper back");
  assert.ok(cf.filter((c) => c[2] > 0.03 && c[1] > yAt(0.66)).length >= 90, "a carbon strip and peak along the brow");
  const vents = tr.filter((t) => t.mat === SP.carbon && same(t.c, DARK) && cen(t)[2] > 0.1 && cen(t)[1] < yAt(0.70));
  assert.equal(vents.length, 12, `${vents.length} vent triangles, not three intakes of two slats`);
  // the chin bar: the design's own paint, across the front below the visor
  const chin = tr.filter((t) => t.mat === SP.paint && cen(t)[2] > 0.06 && cen(t)[1] < yAt(0.68) && cen(t)[1] > yAt(0.82));
  assert.ok(chin.length >= 48, `chin bar has ${chin.length} paint triangles`);
  // tear-offs: three stepped films each side of the lens, on the glass surface
  const film = by(SP.glass);
  assert.equal(film.length, 36, `${film.length} film triangles, not 2 sides x 3 layers x 3 segments`);
  assert.ok(film.every((t) => cen(t)[2] > 0.02), "the films sit on the front of the lid");
  // the pull tab sticks out at the driver's LEFT only (negative x: azimuth 270)
  const tab = tr.filter((t) => t.mat === SP.paint && same(t.c, [0.90, 0.90, 0.92]));
  assert.equal(tab.length, 2, "one tear-off tab");
  assert.ok(tab.every((t) => cen(t)[0] < -0.05), "the tab is on the driver's left");
});

test("the gasket and neck roll are rubber; without a rubber id they fall back to paint", () => {
  const full = make(44, { aero: false });
  const rub = full.mat.filter((m) => m === SP.rubber).length;
  assert.ok(rub > 0 && rub % 3 === 0, `the shell has ${rub} rubber vertices`);
  const bare = Helmets.build(empty(), 0, 0, 0, Helmets.designFor(44, null), { paint: 7, glass: 9, aero: false });
  assert.deepEqual([...new Set(bare.mat)].sort(), [7, 9], "a build with no surface table stays paint and glass");
});

test("CarMaterials supplies the carbon, rubber and metal ids when S does not", () => {
  const [H, CM] = new Function(read("js/car/helmets.js") + "\n" + read("js/car/car-materials.js") + "; return [Helmets, CarMaterials];")();
  const out = H.build(empty(), 0, 0, 0, H.designFor(16, null), { paint: CM.SURFACES.paint, glass: CM.SURFACES.visor });
  for (const k of ["carbon", "rubber", "metal"]) assert.ok(out.mat.includes(CM.SURFACES[k]), `no ${k} surface on the lid`);
});

test("the field and shadow lid costs what it did before the 2026 parts, all paint", () => {
  // 52 = the gurney (6 quads + their undersides + 2 end caps) and the top intake (4 x 3 quads + the mouth).
  for (const num of [1, 44, 99]) {
    const tr = aeroTris(num, { simplePaint: true, maxSplit: 0 });
    assert.equal(tr.length, 52, `#${num} field aero is ${tr.length} triangles`);
    assert.ok(tr.every((t) => t.mat === SP.paint), "field aero stays on the paint surface");
  }
});

test("every grid design paints its chin bar in its own colours, never blank", () => {
  for (const num of Object.keys(Helmets.DESIGNS).map(Number)) {
    const d = Helmets.DESIGNS[num], pal = [d.base, ...d.zones.map((q) => q.c)];
    const chin = aeroTris(num).filter((t) => t.mat === SP.paint && cen(t)[2] > 0.06 && cen(t)[1] < yAt(0.68) && cen(t)[1] > yAt(0.82));
    assert.ok(chin.length >= 48, `#${num}: chin bar missing`);
    for (const t of chin) assert.ok(pal.some((c) => same(c.map((x) => Math.min(x, 1)), t.c)), `#${num}: chin colour ${t.c} is not the design's`);
  }
});
