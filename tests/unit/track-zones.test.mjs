// TrackZones (js/editor/zones.js): arc-fraction zones and per-node heights
// follow an edit of the control polygon. The screen calls this module; the
// functions moved out of designer.js unchanged. Pure VM, no DOM.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { bootEditor, design, plain } from "../helpers/editor-vm.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
function load() {
  const ctx = { console, Math, Object, Array, Map, Number };
  vm.createContext(ctx);
  for (const f of ["js/core/mat4.js", "js/editor/shape.js", "js/editor/zones.js"]) {
    vm.runInContext(readFileSync(join(root, f), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  }
  return { Z: ctx.TrackZones, S: ctx.TrackShape };
}

function square() {
  return [[0, 0], [100, 0], [100, 100], [0, 100]];
}

test("editor wrapping preserves lap seams, fractional indices and invalid inputs", () => {
  const { Z, S } = load();
  assert.deepEqual([1.25, -0.25, 1, -1, -0, Number.EPSILON / 2].map(Z.wrap01), [0.25, 0.75, 0, 0, 0, 0]);
  assert.deepEqual([-0.5, -1, 4, -4, 4.5].map((i) => S.wrapI(i, 4)), [3.5, 3, 0, 0, 0.5]);
  assert.deepEqual([Z.wrap01(undefined), Z.wrap01(Infinity), S.wrapI(0, 0), S.wrapI(NaN, 4)], [NaN, NaN, NaN, NaN]);
  const c = Z.cumArc(square());
  assert.equal(c.join(","), "0,100,200,300,400");
});

test("withZones: REVERSE flips prop side and swaps a range; a full-lap width stays", () => {
  const { Z } = load();
  const d = {
    hwZones: [{ s0: 0.1, s1: 0.2, hw: 5 }, { s0: 0, s1: 1, hw: 6 }],
    bankZones: [{ frac: 0.25, angleDeg: 5, widthM: 40 }],
    props: [{ s: 0.25, side: 1, kind: "tree" }],
  };
  const next = Z.withZones(d, null, (f) => 1 - f, true);
  assert.equal(next.bankZones[0].frac, 0.75);
  assert.equal(next.bankZones[0].angleDeg, 5);
  assert.equal(next.hwZones[0].hw, 5);
  assert.ok(Math.abs(next.hwZones[0].s0 - 0.8) < 1e-12);
  assert.ok(Math.abs(next.hwZones[0].s1 - 0.9) < 1e-12);
  assert.equal(next.hwZones[1].s0, 0);
  assert.equal(next.hwZones[1].s1, 1);
  assert.equal(next.hwZones[1].hw, 6);
  assert.equal(next.props[0].s, 0.75);
  assert.equal(next.props[0].side, -1);
});

test("withZones: a dropped prop list is absent, the same way a default look is", () => {
  const { Z } = load();
  const next = Z.withZones({ props: [{ s: 0.2, side: 1 }] }, null, () => null, false);
  assert.equal(Object.hasOwn(next, "props"), false);
});

test("remapZones: an unchanged loop is the same design; a rotated start shifts fractions", () => {
  const { Z, S } = load();
  const pts = square();
  const d = { pts, bankZones: [{ frac: 0.25, angleDeg: 4, widthM: 30 }], heights: [0, 10, 0, 0] };
  assert.equal(Z.remapZones(d, pts, pts.slice()), d);
  const turned = S.rotate(pts, 1);
  const next = Z.remapZones(d, pts, turned, false);
  assert.equal(next.bankZones[0].frac, 0);
  assert.deepEqual(next.heights, [10, 0, 0, 0]);
});

test("remapHeights: a new point blends the heights either side; a brand-new start keeps zone fractions", () => {
  const { Z } = load();
  const oldPts = [[0, 0], [100, 0], [100, 100]];
  const d = { heights: [0, 10, 0], bankZones: [{ frac: 0.2, angleDeg: 3, widthM: 20 }] };
  const inserted = [[0, 0], [50, 0], [100, 0], [100, 100]];
  const moved = Z.remapZones(d, oldPts, inserted, false);
  assert.equal(moved.heights[1], 5);
  assert.equal(moved.heights[0], 0);
  assert.equal(moved.heights[2], 10);
  const fresh = [[5, 5], [100, 0], [100, 100]];
  const held = Z.remapZones(d, oldPts, fresh, false);
  assert.equal(held.bankZones, d.bankZones);
  assert.ok(Array.isArray(held.heights) && held.heights.length === 3);
});

// Hunt #5743 D1: tapping the road to INSERT a point used to map every point
// zone on the split segment to null — bridges, elevations, banks and props gone.
test("remapZones: an insert mid-segment keeps every point zone on that segment, in place", () => {
  const { Z } = load();
  const old = [[0, 0], [400, 0], [400, 400], [0, 400]];            // 1600 m square
  const neu = [[0, 0], [200, 0], [400, 0], [400, 400], [0, 400]];  // insert at (200, 0)
  const d = {
    bridges: [{ s: 0.0625 }], elevations: [{ s: 0.1, h: 4 }],
    props: [{ s: 0.05, side: 1, kind: "tree" }], bankZones: [{ frac: 0.11, angleDeg: 5, widthM: 40 }],
    hwZones: [{ s0: 0.02, s1: 0.2, hw: 6 }],
  };
  const r = Z.remapZones(d, old, neu);
  // Counts here; the place on the built road is the #14918 test's.
  assert.equal(r.bridges.length, 1);
  assert.equal(r.elevations.length, 1);
  assert.equal(r.elevations[0].h, 4);
  assert.equal(r.props.length, 1);
  assert.equal(r.bankZones.length, 1);
  // Width zones live on the polygon, and the new point is ON the old segment: s stays exact.
  assert.ok(Math.abs(r.hwZones[0].s0 - 0.02) < 1e-12 && Math.abs(r.hwZones[0].s1 - 0.2) < 1e-12);
});

test("remapZones: an off-line insert splits by the point's foot; the closing segment too", () => {
  const { Z } = load();
  const old = [[0, 0], [400, 0], [400, 400], [0, 400]];
  // (100, 300): foot at t = 0.25 of 0→1. New lap: 316.23 + 360.56 + 400 + 400 + 400.
  const neu = [[0, 0], [100, 300], [400, 0], [400, 400], [0, 400]];
  const r = Z.remapZones({ hwZones: [{ s0: 0.03125, s1: 0.125, hw: 5 }], bridges: [{ s: 0.03125 }, { s: 0.125 }] }, old, neu);   // t = 0.125 and 0.5
  const a = Math.hypot(100, 300), b = Math.hypot(300, 300), L = a + b + 1200;
  assert.ok(Math.abs(r.hwZones[0].s0 - (0.5 * a) / L) < 1e-9, String(r.hwZones[0].s0));
  assert.ok(Math.abs(r.hwZones[0].s1 - (a + b / 3) / L) < 1e-9, String(r.hwZones[0].s1));
  assert.equal(r.bridges.length, 2, "no point zone on the split segment is dropped");
  // Closing segment (0,400)→(0,0): an insert appended at the end of the list.
  const c = Z.remapZones({ hwZones: [{ s0: 0.8, s1: 0.9, hw: 5 }], props: [{ s: 0.9, side: 1 }] }, old, old.concat([[0, 200]]));
  assert.equal(c.props.length, 1);
  assert.ok(Math.abs(c.hwZones[0].s1 - 0.9) < 1e-12);
  // A delete still drops what sat on the removed stretch.
  const del = Z.remapZones({ bridges: [{ s: 0.3 }] }, old, [[0, 0], [400, 0], [0, 400]]);
  assert.equal(del.bridges.length, 0);
});

// #11028 G427: a width zone with one end on the delete's edge and the other inside the removed span
// clamped both ends onto one point (s0 === s1): a pinch in preview that vanished on save. It is dropped.
test("remapZones: a width zone squeezed to zero length at the edit's edge is dropped (#11028 G427)", () => {
  const { Z } = load();
  const old = [[0, 0], [400, 0], [400, 400], [0, 400]];   // point 1 at s 0.25, point 2 at 0.5
  const neu = [[0, 0], [400, 0], [0, 400]];               // delete point 2: (0.25, 0.75) is removed
  const r = Z.remapZones({ hwZones: [{ s0: 0.25, s1: 0.4, hw: 5 }, { s0: 0.05, s1: 0.4, hw: 6 }] }, old, neu);
  assert.equal(r.hwZones.length, 1, JSON.stringify(r.hwZones));
  assert.equal(r.hwZones[0].hw, 6, "a zone that keeps length is clipped, not dropped");
  assert.ok(r.hwZones[0].s1 - r.hwZones[0].s0 > 0.1);
});

// #14811: a move changes the lap length, so every fraction shifts; unlike a stamp it has no
// "inside" to drop, so the zones on the two segments beside the moved point stay too.
test("moveZones: a move drops no zone inside the moved segments and keeps the rest on their ground", () => {
  const { Z } = load();
  const old = [];
  for (let i = 0; i < 40; i++) { const a = i / 40 * 2 * Math.PI; old.push([600 * Math.cos(a), 400 * Math.sin(a)]); }
  const neu = old.map((p, i) => (i === 10 ? [p[0] + 30, p[1] + 60] : p));
  const cO = Z.cumArc(old), cN = Z.cumArc(neu), at = (c, k, t) => (c[k] + t * (c[k + 1] - c[k])) / c[40];
  const ks = [3, 9, 10, 30];   // 9 and 10 are the segments the moved point ends
  const d = {
    heights: old.map((_, i) => i),
    bankZones: ks.map((k) => ({ frac: at(cO, k, 0.5), angleDeg: -k, widthM: 40 })),
    elevations: ks.map((k) => ({ s: at(cO, k, 0.5), h: k })),
    bridges: ks.map((k) => ({ s: at(cO, k, 0.5) })),
    props: ks.map((k) => ({ s: at(cO, k, 0.5), side: 1, kind: "tree" })),
    hwZones: [{ s0: at(cO, 9, 0.25), s1: at(cO, 10, 0.5), hw: 5 }, { s0: at(cO, 9, 0.2), s1: at(cO, 9, 0.6), hw: 6 }, { s0: 0, s1: 1, hw: 7 }],
  };
  const r = Z.moveZones(d, old, neu);
  for (const key of ["bankZones", "elevations", "bridges", "props"]) assert.equal(r[key].length, ks.length, key + ": none dropped");
  assert.deepEqual([...r.bankZones].map((z) => z.angleDeg), ks.map((k) => -k), "angles untouched, order kept");
  assert.equal(r.heights, d.heights, "heights stay with their points");
  // Width zones live on the polygon: the same share of the same segment, exactly.
  assert.equal(r.hwZones.length, 3);
  const eq = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} vs ${b}`);
  eq(r.hwZones[0].s0, at(cN, 9, 0.25), "s0"); eq(r.hwZones[0].s1, at(cN, 10, 0.5), "s1");
  eq(r.hwZones[1].s0, at(cN, 9, 0.2), "inside s0"); eq(r.hwZones[1].s1, at(cN, 9, 0.6), "inside s1");
  assert.deepEqual([r.hwZones[2].s0, r.hwZones[2].s1], [0, 1], "a full-lap width stays full");
  // Moving back is the way home, and a move of nothing changes nothing.
  const back = Z.moveZones(r, neu, old);
  back.bankZones.forEach((z, i) => eq(z.frac, d.bankZones[i].frac, "round trip"));
  Z.moveZones(d, old, old).props.forEach((p, i) => eq(p.s, d.props[i].s, "no move"));
  assert.equal(Z.moveZones(d, old, old.slice(1)), d, "another point count is not a move");
});

// #14918: banks, elevations, bridges and props are fractions of the BUILT lap, so every edit must
// leave them on the same point of the road the ENGINE builds, not the same share of the polygon.
test("insert, delete, stamp and a start move leave every point zone on its built road (#14918)", () => {
  const { Z, S } = load(), B = bootEditor(), q = (v) => Math.round(v * 4) / 4;
  const build = (pts) => B.V.build(design({ pts })).tr;
  const place = (tr, f) => {
    const x = (((f % 1) + 1) % 1) * tr.n, i = Math.floor(x) % tr.n, j = (i + 1) % tr.n, t = x - Math.floor(x);
    return [tr.px[i] + (tr.px[j] - tr.px[i]) * t, tr.pz[i] + (tr.pz[j] - tr.pz[i]) * t];
  };
  for (const seed of [7, 23]) {
    const pts = plain(B.TR.generateValid(seed).pts), N = pts.length, i = Math.floor(N / 2), a = pts[i], b = pts[i + 1];
    const put = (off, t = 0.5) => { const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); return [q(a[0] + t * dx - dz / l * off), q(a[1] + t * dz + dx / l * off)]; };
    const mid = Z.cumArc(pts)[i] / Z.cumArc(pts)[N], t0 = build(pts);
    const fs = Array.from({ length: 40 }, (_, k) => k / 40), far = fs.filter((f) => Math.abs(f - mid) * t0.total > 250);
    // …and zones ON the split segment: the new point's foot decides where they go.
    const c = Z.cumArc(pts), seg = [0.1, 0.25, 0.4, 0.7].map((t) => (c[i] + t * (c[i + 1] - c[i])) / c[N]);
    const zones = (l) => ({ bankZones: l.map((frac) => ({ frac, angleDeg: 5, widthM: 40 })), elevations: l.map((s) => ({ s, rise: 2 })), bridges: l.map((s) => ({ s })), props: l.map((s) => ({ s, side: 1 })) });
    const splice = (at, n, ...add) => { const p = pts.slice(); p.splice(at, n, ...add); return p; };
    const j = Math.floor(N / 3);
    // An on-line insert leaves the road where it was, so zones right beside it are held as well.
    const cases = [
      ["insert off the line", far, splice(i + 1, 0, put(24))], ["insert on the line", fs, splice(i + 1, 0, put(0))],
      ["insert on the line, off its middle", seg, splice(i + 1, 0, put(0, 0.25))],
      ["delete", far, splice(i, 1)], ["stamp", far, splice(i, 2, [q(a[0] + 20), q(a[1] + 20)], [q(b[0] + 15), q(b[1] - 15)])],
      ["start", fs, S.rotate(pts, j)],
    ];
    for (const [what, l, neu] of cases) {
      const d = zones(l), t1 = build(neu);
      const r = what === "start" ? Z.onStart(pts, j, (at) => Z.withZones(d, null, at, false)) : Z.remapZones(d, pts, neu);
      for (const [key, k] of [["bankZones", "frac"], ["elevations", "s"], ["bridges", "s"], ["props", "s"]]) {
        assert.equal(r[key].length, l.length, `${what}: ${key} kept`);
        l.forEach((f, n) => {
          const p = place(t0, f), o = place(t1, r[key][n][k]), off = Math.hypot(p[0] - o[0], p[1] - o[1]);
          assert.ok(off <= 1, `seed ${seed}, ${what}: ${key} at ${f} slid ${off.toFixed(2)} m`);
        });
      }
    }
  }
});
