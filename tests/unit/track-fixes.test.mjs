// track-fixes — js/editor/fixes.js (TrackFixes) over the REAL engine
// (tests/helpers/editor-vm.mjs): for each remedy a design that TrackValidate
// judges RED for that code, the one-click fix, and the re-check — the code is
// gone (or down to amber), the result is a NEW design on the 0.25 m lattice,
// point 0 is still the start (except the start remedy, which moves it), and a
// zone placed away from the edit stays on the same metre of road. apply never
// throws on garbage; fixAll clears the geometry test's tiny loop and figure-8
// within its three rounds and leaves an already-green RANDOMISE loop alone.
//
// Run: node --test tests/unit/track-fixes.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { bootEditor, ellipse, design, read, plain } from "../helpers/editor-vm.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const B = bootEditor();
vm.runInContext(read("js/editor/profile.js").replace(/^const\b/gm, "var"), B.ctx, { filename: absSrc("js/editor/profile.js") });
// fixes.js reads TrackZones at call time (zones.js follows it in LAZY_EDITOR).
vm.runInContext(read("js/editor/zones.js").replace(/^const\b/gm, "var"), B.ctx, { filename: absSrc("js/editor/zones.js") });
vm.runInContext(read("js/editor/fixes.js").replace(/^const\b/gm, "var"), B.ctx, { filename: absSrc("js/editor/fixes.js") });
const { V, S, TR } = B, F = B.ctx.TrackFixes;
const q = (v) => Math.round(v * 4) / 4;
// The VM's arrays are another realm's: compare results as plain JSON.
const apply = (...a) => { const r = F.apply(...a); return r && plain(r); };

const reds = (v, code) => v.issues.filter((i) => i.code === code && i.level === "red");
const codes = (v) => v.issues.map((i) => i.code + ":" + i.level).join(" ");
/** The world point at arc fraction f of the closed control polygon. */
function at(pts, f) {
  const N = pts.length, c = [0];
  for (let i = 0; i < N; i++) { const a = pts[i], b = pts[(i + 1) % N]; c.push(c[i] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
  const x = (((f % 1) + 1) % 1) * c[N];
  let i = 0;
  while (i < N - 1 && c[i + 1] < x) i++;
  const a = pts[i], b = pts[(i + 1) % N], t = (x - c[i]) / ((c[i + 1] - c[i]) || 1);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}
/** The world point at fraction f of the lap the ENGINE builds: the frame every zone but hwZones is read in. */
function builtAt(pts, f) {
  const tr = V.build(design({ pts })).tr;
  const x = (((f % 1) + 1) % 1) * tr.n, i = Math.floor(x) % tr.n, j = (i + 1) % tr.n, t = x - Math.floor(x);
  return [tr.px[i] + (tr.px[j] - tr.px[i]) * t, tr.pz[i] + (tr.pz[j] - tr.pz[i]) * t];
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const onLattice = (pts) => pts.every((p) => Number.isInteger(p[0] * 4) && Number.isInteger(p[1] * 4));
/** One remedy, with the invariants every result keeps. */
function fix(d, code, opts = {}) {
  const v = V.check(d);
  const issue = reds(v, code)[0];
  assert.ok(issue, `the design is RED for ${code}: ${codes(v)}`);
  assert.ok(issue.fix && F.canFix(issue), `${code} carries a fix tag`);
  const before = JSON.stringify(d);
  const r = apply(d, issue, v);
  assert.ok(r && r.design && typeof r.msg === "string" && r.msg.length > 0, `${code}: a remedy`);
  assert.equal(JSON.stringify(d), before, `${code}: the input design is not mutated`);
  assert.notEqual(r.design, d);
  assert.ok(onLattice(r.design.pts), `${code}: the result is on the 0.25 m lattice`);
  if (!opts.movesStart) assert.deepEqual(r.design.pts[0], plain(d.pts[0]), `${code}: point 0 stays the start`);
  const after = V.check(r.design);
  assert.equal(reds(after, code).length, 0, `${code} is gone or amber after the fix: ${codes(after)}`);
  return { v, r, after };
}

// ── crafted designs ─────────────────────────────────────────────────────────
// A stadium (1.3 km straights, 200 m ends) whose index 0 sits mid-corner.
function stadium() {
  const pts = [], h = 650, R = 200;
  for (let x = -h; x < h; x += 40) pts.push([x, -R]);
  for (let a = 0; a < Math.PI; a += Math.PI / 16) pts.push([h + R * Math.sin(a), -R * Math.cos(a)]);
  for (let x = h; x > -h; x -= 40) pts.push([x, R]);
  for (let a = 0; a < Math.PI; a += Math.PI / 16) pts.push([-h - R * Math.sin(a), R * Math.cos(a)]);
  return S.rotate(pts.map((p) => [q(p[0]), q(p[1])]), 41);
}
// A zig-zag of 8 m-spaced points spliced into the ellipse a quarter-lap in.
function zig(amp, sp, n) {
  const base = ellipse(36, 800, 500), k = 9, p = base[k], z = [];
  for (let m = -n; m <= n; m++) z.push([q(p[0] - m * sp), q(p[1] + (m % 2 ? amp : -amp))]);
  return base.slice(0, k).concat(z, base.slice(k + 1));
}
// A narrow spike out of the ellipse's top (a hairpin narrower than the road).
function spike(depth, w) {
  const base = ellipse(36, 800, 500), k = 9, p = base[k];
  return base.slice(0, k).concat([[q(p[0] + w), q(p[1])], [q(p[0]), q(p[1] + depth)], [q(p[0] - w), q(p[1])]], base.slice(k + 1));
}
// A 2 km × 600 m ellipse pinched at its waist until the two sides run 16 m apart.
function pinch(gap) {
  return ellipse(100, 1000, 300).map(([x, z]) => { const w = Math.exp(-(x * x) / (2 * 260 * 260)); return [q(x), q(Math.sign(z) * (Math.abs(z) - (300 - gap / 2) * w * Math.abs(z) / 300))]; });
}
function eight() {
  const e = [];
  for (let i = 0; i < 48; i++) { const t = (i / 48) * Math.PI * 2; e.push([q(900 * Math.sin(t)), q(450 * Math.sin(2 * t))]); }
  return e;
}
const zones = (extra) => Object.assign({ elevations: [{ s: 0.62, halfM: 200, rise: 4 }], hwZones: [{ s0: 0.55, s1: 0.6, hw: 6, ease: 0.025 }], bankZones: [{ frac: 0.66, angleDeg: 8, widthM: 120 }] }, extra);
/** Zones away from the edit keep their place on the road (within `tol` m). */
function zonesStay(d0, d1, tol, label, place = builtAt) {
  // The engine's nodes are ~4 m apart: 0.5 m is the sampling floor of a built place.
  const bt = Math.max(tol, 0.5);
  assert.ok(dist(place(d0.pts, d0.elevations[0].s), place(d1.pts, d1.elevations[0].s)) <= bt, `${label}: the elevation stays put`);
  assert.ok(dist(at(d0.pts, d0.hwZones[0].s0), at(d1.pts, d1.hwZones[0].s0)) <= tol, `${label}: the width zone's start stays put`);
  assert.ok(dist(at(d0.pts, d0.hwZones[0].s1), at(d1.pts, d1.hwZones[0].s1)) <= tol, `${label}: the width zone's end stays put`);
  assert.ok(dist(place(d0.pts, d0.bankZones[0].frac), place(d1.pts, d1.bankZones[0].frac)) <= bt, `${label}: the banking stays put`);
}

test("canFix: every remedied code the validator raises carries a fix tag; nothing else does", () => {
  for (const c of F.ORDER) assert.equal(F.canFix({ code: c, level: "red", fix: c }), true, c);
  for (const bad of [null, undefined, 0, "start", {}, { code: "start" }, { code: "grade", fix: "grade" }, { code: "width", fix: true }, { code: "toString", fix: 1 }]) assert.equal(F.canFix(bad), false, JSON.stringify(bad));
  const seen = new Set();
  for (const d of [design({ pts: ellipse(24, 150, 90) }), design({ pts: eight() }), design({ pts: zig(60, 8, 2) }), design({ pts: spike(200, 4) }), design({ pts: pinch(6) }), design({ pts: ellipse(240, 800, 500) }), design({ pts: stadium() })]) {
    for (const it of V.check(d).issues) {
      if (F.ORDER.includes(it.code) && !(it.code === "points" && /at least/.test(it.msg))) { assert.ok(it.fix, `${it.code}:${it.level} is tagged`); seen.add(it.code); }
      if (it.code === "clearance") assert.ok(Number.isFinite(it.s2), "clearance carries s2");
    }
  }
  for (const c of ["start", "length", "points", "kink", "radius", "fold", "crossing", "clearance"]) assert.ok(seen.has(c), `the fixtures raise ${c}`);
});

test("start: moves the line to the longest straight; the zones stay on the same road", () => {
  const d = design(zones({ pts: stadium() }));
  const { r } = fix(d, "start", { movesStart: true });
  assert.match(r.msg, /start/i);
  // A rotation of the same loop: every point survives, index 0 moved.
  assert.equal(r.design.pts.length, d.pts.length);
  const j = r.design.pts.length - d.pts.findIndex((p) => p[0] === r.design.pts[0][0] && p[1] === r.design.pts[0][1]);
  assert.deepEqual(plain(S.rotate(r.design.pts, j)), plain(d.pts), "the same points, rotated");
  zonesStay(d, r.design, 1e-6, "start");
  // Already on the longest straight: nothing to do.
  const again = V.check(r.design);
  assert.equal(apply(r.design, { code: "start", level: "amber", fix: "start", s: 0 }, again), null, "a second START is a no-op");
});

// #14918: banks are fractions of the BUILT lap; uneven spacing pulls it away from the polygon's.
test("start and smooth fixes leave every bank on its built road when the points are uneven (#14918)", () => {
  // Thin the straights to their ends (START) / splice a zig-zag into a dense ellipse (RADIUS).
  const st = stadium(), thin = st.filter((p, i) => i === 0 || Math.abs(p[0]) >= 600 || i % 9 === 0);
  for (const [code, pts] of [["start", thin], ["radius", zig(60, 8, 2)]]) {
    const d = design({ pts, bankZones: [0.05, 0.4, 0.55, 0.7, 0.9].map((frac) => ({ frac, angleDeg: 8, widthM: 60 })) });
    const { r } = fix(d, code, { movesStart: code === "start" });
    d.bankZones.forEach((z, i) => {
      const off = dist(builtAt(d.pts, z.frac), builtAt(r.design.pts, r.design.bankZones[i].frac));
      assert.ok(off <= 1, `${code}: the bank at ${z.frac} slid ${off.toFixed(2)} m`);
    });
  }
});

test("start and spacing repairs preserve full-lap road width through storage and rebuild", () => {
  const base = ellipse();
  const crowded = base.slice(0, 11).concat([[base[10][0] + 3, base[10][1] + 3]], base.slice(11));
  for (const [code, pts] of [["start", stadium()], ["spacing", crowded]]) {
    const d = design({ pts, baseHW: 8, hwZones: [{ s0: 0, s1: 1, hw: 5, ease: 0.025 }] });
    const { r } = fix(d, code, { movesStart: code === "start" });
    const stored = B.C.sanitize(r.design);
    assert.ok(stored, `${code}: repaired circuit can be stored`);
    assert.deepEqual(plain(stored.hwZones), d.hwZones, `${code}: whole-lap width survives sanitization`);
    const built = V.build(stored).tr;
    assert.ok(built && built.n, `${code}: stored circuit builds`);
    assert.ok([...built.hw].every((hw) => Math.abs(hw - 5) < 1e-6), `${code}: every rebuilt road node retains the authored half-width`);
  }
});

test("length: a short lap scales to 4 km and a long one to 6.5 km on the BUILT road; zones keep fractions", () => {
  for (const [pts, want] of [[ellipse(24, 150, 90), 4000], [ellipse(36, 1600, 1000), 6500]]) {
    const d = design(zones({ pts }));
    const { r, after } = fix(d, "length", { movesStart: true });
    assert.ok(Math.abs(after.stats.lengthM - want) <= want * 0.01, `built ${after.stats.lengthM} m ≈ ${want} m`);
    assert.equal(r.design.pts.length, d.pts.length);
    // Point 0 is the same control point, scaled about the centroid.
    const c0 = S.centroid(d.pts), c1 = S.centroid(r.design.pts);
    const h0 = Math.atan2(d.pts[0][1] - c0[1], d.pts[0][0] - c0[0]), h1 = Math.atan2(r.design.pts[0][1] - c1[1], r.design.pts[0][0] - c1[0]);
    assert.ok(Math.abs(h0 - h1) < 1e-3, "point 0 is the old start, scaled");
    assert.deepEqual(r.design.elevations, d.elevations, "zone fractions stand under a uniform scale");
    assert.deepEqual(r.design.hwZones, d.hwZones);
  }
  // A lap already in range: no remedy.
  assert.equal(apply(design(), { code: "length", level: "red", fix: "length" }, V.check(design())), null);
});

test("bounds: a loop off the map is centred (and scaled to fit) with its start kept", () => {
  const d = design(zones({ pts: ellipse(36, 800, 500).map((p) => [p[0] + 9600, p[1]]) }));
  const v = V.check(d);
  assert.ok(reds(v, "bounds").length, codes(v));
  const r = apply(d, reds(v, "bounds")[0], v);
  assert.ok(r, "a remedy");
  assert.ok(r.design.pts.every((p) => Math.abs(p[0]) <= 9500 && Math.abs(p[1]) <= 9500));
  assert.deepEqual(r.design.pts[0], [d.pts[0][0] - 9600, d.pts[0][1]], "the same start, translated");
  assert.equal(V.check(r.design).red, 0, codes(V.check(r.design)));
  // A loop wider than the map is also scaled into ±9.5 km.
  const huge = design({ pts: ellipse(36, 12000, 3000) });
  const rh = apply(huge, { code: "bounds", level: "red", fix: "bounds" }, null);
  assert.ok(rh && rh.design.pts.every((p) => Math.abs(p[0]) <= 9500 && Math.abs(p[1]) <= 9500) && /scaled/.test(rh.msg));
});

test("spacing / points: merges points under 8 m, thins to ≤ 180 with RDP, never drops point 0", () => {
  const base = ellipse(36, 800, 500);
  const crowded = design(zones({ pts: base.slice(0, 11).concat([[base[10][0] + 3, base[10][1] + 3]], base.slice(11)) }));
  const s = fix(crowded, "spacing");
  assert.equal(s.r.design.pts.length, 36);
  zonesStay(crowded, s.r.design, 0.5, "spacing");
  const dense = design(zones({ pts: ellipse(240, 800, 500) }));
  const v = V.check(dense);
  const it = reds(v, "points")[0];
  assert.ok(it && F.canFix(it), codes(v));
  const r = apply(dense, it, v);
  assert.ok(r && r.design.pts.length <= 180 && r.design.pts.length >= 8, `thinned to ${r && r.design.pts.length}`);
  assert.deepEqual(r.design.pts[0], dense.pts[0]);
  assert.ok(!V.check(r.design).issues.some((i) => i.code === "points" || i.code === "spacing"));
  // 240 points is over the registry cap, so the engine builds no lap to measure on; an even ring reads the same on the polygon.
  zonesStay(dense, r.design, 2, "points", at);
  // Too FEW points: nothing to thin.
  assert.equal(apply(design({ pts: ellipse(6) }), { code: "points", level: "red", fix: "points" }, null), null);
});

test("kink / radius / fold: relaxes the points under the issue; point 0 and far zones stay put", () => {
  for (const [code, pts] of [["radius", zig(60, 8, 2)], ["kink", spike(200, 4)], ["fold", zig(12, 9, 3)]]) {
    const d = design(zones({ pts }));
    const { r } = fix(d, code);
    assert.match(r.msg, /Smoothed/);
    zonesStay(d, r.design, 0.5, code);
  }
});

test("crossing: a bridge in sanitize's shape over the far road; refused when the span would lift both", () => {
  const d = design(zones({ pts: eight() }));
  const { v, r, after } = fix(d, "crossing");
  const b = r.design.bridges[r.design.bridges.length - 1];
  assert.deepEqual(Object.keys(b).sort(), ["halfM", "rise", "s"]);
  assert.equal(b.halfM, 160); assert.equal(b.rise, 8);
  assert.ok(b.s > 0 && b.s < 1);
  assert.deepEqual(r.design.pts, plain(d.pts), "the loop itself is untouched");
  assert.ok(after.issues.some((i) => i.code === "bridge" && i.level === "info"), codes(after));
  assert.ok(!after.issues.some((i) => i.code === "bridge" && i.level === "red"));
  const sane = B.C.sanitize(r.design);
  assert.deepEqual(sane.bridges[sane.bridges.length - 1].halfM, 160, "sanitize keeps the bridge");
  const x = reds(v, "crossing")[0];
  // The other road inside the span: no bridge can lift only one of them.
  assert.equal(apply(d, Object.assign({}, x, { s2: x.s + 100 }), v), null);
  // An existing deck already there: not a second one.
  assert.equal(apply(r.design, x, V.check(r.design)), null);
  // The bridges cap.
  const full = Object.assign({}, d, { bridges: Array.from({ length: 24 }, (_, i) => ({ s: 0.2 + i * 0.001, halfM: 20, rise: 1 })) });
  assert.equal(apply(full, x, v), null);
  // No s2 on the issue: the crossing scan finds the other road.
  const r2 = apply(d, { code: "crossing", level: "red", fix: "bridge", s: x.s }, v);
  assert.ok(r2 && r2.design.bridges.length === 1);
});

test("clearance: pushes the two close sections apart; point 0 and far zones stay put", () => {
  // pinch(6) builds a 14 m overlap mid-lap; pinch(16) builds 24 m apart, RED only
  // while the pit-opening rule ran over the whole lap (WP-G1 gates it on the pit window).
  const d = design({ pts: pinch(6), elevations: [{ s: 0.5, halfM: 200, rise: 4 }], hwZones: [{ s0: 0.45, s1: 0.55, hw: 6, ease: 0.025 }], bankZones: [{ frac: 0.05, angleDeg: 8, widthM: 120 }] });
  const { r } = fix(d, "clearance");
  assert.match(r.msg, /apart/);
  zonesStay(d, r.design, 0.5, "clearance");
});

test("apply never throws: null, garbage designs, unknown codes, missing fields", () => {
  const good = design();
  const designs = [null, undefined, 0, "x", [], {}, { pts: "x" }, { pts: [1, 2, 3] }, { pts: [[0, 0], [NaN, 1], [2, 2]] }, { pts: [[0, 0]] }, good];
  const issues = [null, undefined, 1, "start", {}, { code: "nope" }, { code: "__proto__" }, { code: "constructor" }];
  for (const c of F.ORDER) issues.push({ code: c }, { code: c, s: NaN, s2: "a" }, { code: c, level: "red", fix: c, s: 1e9, s2: -1e9 });
  for (const d of designs) for (const it of issues) for (const built of [undefined, null, {}, { tr: {} }, { total: -1 }]) {
    let r;
    assert.doesNotThrow(() => { r = apply(d, it, built); }, `${JSON.stringify(d)} / ${JSON.stringify(it)}`);
    assert.ok(r === null || (r.design && Array.isArray(r.design.pts) && typeof r.msg === "string"));
  }
  assert.doesNotThrow(() => F.fixAll(null, V.check));
  assert.doesNotThrow(() => F.fixAll({ pts: "x" }));
});

test("fixAll: the tiny loop and the figure-8 end with no RED within three rounds", () => {
  for (const [label, d] of [["tiny", design({ pts: ellipse(24, 150, 90) })], ["eight", design({ pts: eight() })]]) {
    assert.ok(V.check(d).red > 0);
    const before = JSON.stringify(d);
    const r = F.fixAll(d, V.check);
    assert.equal(JSON.stringify(d), before, `${label}: input untouched`);
    const v = V.check(r.design);
    assert.equal(v.red, 0, `${label}: ${codes(v)} after ${r.applied.join(", ")}`);
    assert.ok(r.applied.length > 0 && r.applied.every((c) => F.ORDER.includes(c)));
    assert.ok(onLattice(r.design.pts));
  }
});

test("fixAll: a green RANDOMISE loop is a no-op", () => {
  const g = TR.generate(1), d = design({ pts: g.pts, seed: 1 });
  assert.equal(V.check(d).red, 0);
  const r = F.fixAll(d, V.check);
  assert.equal(r.design, d, "the same design");
  assert.deepEqual(plain(r.applied), []);
});

test("RANDOMISE seed 0 is seed 1: one loop, one seed label (#12611)", () => {
  const a = TR.generate(0), b = TR.generate(1);
  assert.equal(a.seed, b.seed);
  assert.equal(a.seed, 1);
  assert.deepEqual(plain(a.pts), plain(b.pts));
  // generateValid(0): try 2 steps on from seed 1, never rebuilds seed 1's loop.
  const seen = [];
  TR.generateValid(0, (pts, g) => { seen.push(g.seed); return false; }, 2);
  assert.equal(seen[0], 1);
  assert.notEqual(seen[1], 1);
});

// Heights are parallel to pts by index and props are arc-fraction keyed: a remedy
// that drops or rotates points must carry both, or every later height slides one
// point down the road (~80 m measured) and a stand strands on the wrong straight.
const triples = (d) => d.pts.map((p, i) => p[0] + "," + p[1] + "," + (d.heights[i] || 0)).filter((t) => !t.endsWith(",0")).sort();
test("heights and props ride through a remedy: SPACING and START keep every (x, z, height) triple and each prop's place on the road", () => {
  // SPACING: a point 4 m past point 20 is merged away; the 36 original points keep their own heights.
  const base = ellipse(36, 800, 500), p20 = base[20];
  const crowded = base.slice(0, 21).concat([[q(p20[0] + 4), q(p20[1])]], base.slice(21));
  const heights = crowded.map((_, i) => (i === 21 ? 0 : 1 + (i % 9)));
  const props = [{ kind: "stand", s: 0.8, side: 1, gap: 18 }, { kind: "billboard", s: 0.3, side: -1, gap: 12 }];
  const d = design({ pts: crowded, heights, props });
  const { r } = fix(d, "spacing");
  assert.equal(r.design.pts.length, crowded.length - 1);
  assert.equal(r.design.heights.length, r.design.pts.length, "heights stay parallel to pts");
  assert.deepEqual(triples(r.design), triples(d), "spacing: the heights stay on their points");
  props.forEach((p, i) => assert.ok(dist(builtAt(d.pts, p.s), builtAt(r.design.pts, r.design.props[i].s)) <= 0.5, `spacing: prop ${i} stays put`));
  assert.deepEqual(plain(r.design.props.map((p) => [p.kind, p.side, p.gap])), props.map((p) => [p.kind, p.side, p.gap]), "…and keeps its kind, side and gap");
  // START: the line moves to the longest straight, heights rotate with their points, props stay on their road.
  const st = stadium(), ds = design({ pts: st, heights: st.map((_, i) => 1 + (i % 7)), props: [{ kind: "stand", s: 0.1, side: 1, gap: 18 }, { kind: "trees", s: 0.55, side: -1, gap: 24 }] });
  const { r: rs } = fix(ds, "start", { movesStart: true });
  assert.deepEqual(rs.design.heights.slice().sort((a, b) => a - b), ds.heights.slice().sort((a, b) => a - b), "start: the same heights");
  assert.deepEqual(triples(rs.design), triples(ds), "start: each height still sits on its own point");
  ds.props.forEach((p, i) => assert.ok(dist(builtAt(ds.pts, p.s), builtAt(rs.design.pts, rs.design.props[i].s)) <= 0.5, `start: prop ${i} stays put`));
});

test("FIX ALL leaves every START FROM template with no RED: Silverstone (start), Korea (fold) (clean-room 64-65), Buddh (spacing + fold, #6342)", () => {
  const I = B.ctx.TrackInsight, needed = [];
  for (const def of B.Tracks.LIST.filter((t) => !t.custom)) {
    const f = I.fromCircuit(def);
    const d = { name: def.name + " REMIX", seed: 7, theme: "parkland", baseHW: f.baseHW, pts: f.pts };
    if (!(V.check(d).red > 0)) continue;
    needed.push(def.id);
    const r = F.fixAll(d, V.check);
    assert.ok(r.verdict, def.id + ": judged");
    assert.equal(r.verdict.red, 0, def.id + " is green after FIX ALL: " + codes(r.verdict) + " via " + r.msgs.join(" | "));
  }
  for (const id of ["silverstone", "korea", "buddh"]) assert.ok(needed.includes(id), id + " still starts red (the regression it guards)");
});

test("fold: when evened() clears the fold, fixFold never runs fixSmooth — one check() in all (COTA, #11665)", () => {
  const def = B.Tracks.LIST.find((t) => t.id === "cota");
  const f = B.ctx.TrackInsight.fromCircuit(def);
  const d = { name: "COTA REMIX", seed: 7, theme: "parkland", baseHW: f.baseHW, pts: f.pts };
  const v = V.check(d), issue = reds(v, "fold")[0];
  assert.ok(issue, "COTA starts RED for fold: " + codes(v));
  const real = B.ctx.TrackValidate;
  let calls = 0;
  B.ctx.TrackValidate = Object.assign({}, real, { check: (x) => { calls++; return real.check(x); } });
  let r;
  try { r = apply(d, issue, v); } finally { B.ctx.TrackValidate = real; }
  assert.ok(r && /Evened/.test(r.msg), "evened() is the remedy: " + (r && r.msg));
  assert.equal(reds(V.check(r.design), "fold").length, 0, "the fold is gone");
  assert.equal(calls, 1, "one check() (evened's result) and none from fixSmooth");
});

test("fold: evened() never hands back more than ptsMax points — a 196-point Buddh whose fold window takes 5 inserts (#10643 E1)", () => {
  const def = B.Tracks.LIST.find((t) => t.id === "buddh");
  const f = B.ctx.TrackInsight.fromCircuit(def);
  let P = plain(f.pts);
  const segLen = (i) => { const a = P[i], b = P[(i + 1) % P.length]; return Math.hypot(b[0] - a[0], b[1] - a[1]); };
  /** Collinear points on segment i at the given metres from its start (the road keeps its line). */
  const split = (i, ms) => { const a = P[i], b = P[(i + 1) % P.length], L = segLen(i); P = P.slice(0, i + 1).concat(ms.map((m) => [q(a[0] + (b[0] - a[0]) * m / L), q(a[1] + (b[1] - a[1]) * m / L)]), P.slice(i + 1)); };
  // Short/long/short around the hairpin after the 742 m straight: the fold window
  // (c-3 .. c+2) then holds three segments over 3x a neighbour, 2 + 2 + 1 inserts.
  split(17, [130, 140]);
  split(10, [22]);
  P.splice(16, 1);
  // Pad three far straights with collinear points up to 196 (N + 4 passes the old guard).
  const far = [...P.keys()].filter((i) => i > 30).sort((a, b) => segLen(b) - segLen(a)).slice(0, 3).sort((a, b) => b - a);
  let left = 196 - P.length;
  far.forEach((i, j) => { const n = j === far.length - 1 ? left : Math.min(left, Math.floor(segLen(i) / 12) - 1), L = segLen(i); left -= n; split(i, Array.from({ length: n }, (_, k) => (k + 1) * L / (n + 1))); });
  assert.equal(P.length, 196);
  const d = { name: "Buddh 196", seed: 7, theme: "parkland", baseHW: f.baseHW, pts: P };
  const v = V.check(d), issue = reds(v, "fold")[0];
  assert.ok(issue, "the padded loop is RED for fold: " + codes(v));
  const r = apply(d, issue, v);
  assert.ok(!r || r.design.pts.length <= 200, "the fold fix stays within ptsMax: " + (r && r.design.pts.length + " points via " + r.msg));
});

test("FIX ALL on a hilly Buddh keeps every height: evened()'s inserted points blend their neighbours, no 0 m grade wall (#7714)", () => {
  const def = B.Tracks.LIST.find((t) => t.id === "buddh");
  const f = B.ctx.TrackInsight.fromCircuit(def);
  const d = { name: "Buddh REMIX", seed: 7, theme: "parkland", baseHW: f.baseHW, pts: f.pts, heights: f.pts.map(() => 12) };
  const r = F.fixAll(d, V.check);
  assert.equal(r.design.heights.length, r.design.pts.length);
  assert.ok(r.design.heights.every((h) => h === 12), "every height is still 12: " + r.design.heights.join(","));
  assert.equal(reds(r.verdict, "grade").length, 0, "no red grade: " + codes(r.verdict));
});
