// Sponsor wordmarks on the track walls and ad boards (#15313): the shipped
// build of a street and of permanent circuits lays each one ON its board, facing
// the track, readable, and clear of the face. Every name is an invented one.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { buildContext } = require("../../tools/lib/track-build-vm.cjs");
const ctx = buildContext({});
const Ads = ctx.sandbox.SceneryAds;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// Distance along `d` from `o` to triangle abc, or null.
function hit(o, d, a, b, c) {
  const e = sub(b, a), f = sub(c, a), p = cross(d, f), det = dot(e, p);
  if (Math.abs(det) < 1e-9) return null;
  const t = sub(o, a), u = dot(t, p) / det, q = cross(t, e), v = dot(d, q) / det;
  if (u < -1e-4 || v < -1e-4 || u + v > 1.0001) return null;
  return dot(f, q) / det;
}

// The props triangles by 8 m XZ cell.
function propIndex(geo) {
  const cells = new Map(), P = geo.pos, I = geo.idx;
  const v = (i) => [P[I[i] * 3], P[I[i] * 3 + 1], P[I[i] * 3 + 2]];
  for (let i = 0; i < I.length; i += 3) {
    const T = [v(i), v(i + 1), v(i + 2)], xs = T.map((q) => q[0]), zs = T.map((q) => q[2]);
    const x0 = Math.floor(Math.min(...xs) / 8), x1 = Math.floor(Math.max(...xs) / 8);
    const z0 = Math.floor(Math.min(...zs) / 8), z1 = Math.floor(Math.max(...zs) / 8);
    if ((x1 - x0) * (z1 - z0) > 400) continue;   // landform slabs: no board
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const k = x + "," + z;
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k).push(T);
    }
  }
  return (p) => cells.get(Math.floor(p[0] / 8) + "," + Math.floor(p[2] / 8)) || [];
}

function check(id, night, detail = 0) {
  const t = ctx.Tracks.build(ctx.Tracks.LIST.find((d) => d.id === id), { night: !!night, detail });
  const near = propIndex(t.propsGeo);
  let count = 0;
  const fights = new Set();
  for (const [key, m] of t.graph.meshes) {
    if (!key.startsWith("ad|")) continue;
    assert.ok(Ads.NAMES.includes(key.slice(3)), key);
    for (const pl of m.places) {
      count++;
      const [X, Y, Z] = pl.axes, o = [pl.x, pl.y, pl.z], where = `${id} ${key} at ${o.map((c) => c.toFixed(1))}`;
      // Straight out from its face lies road (two roads can run back to back, so the nearest node may be the other one's).
      let road = false;
      for (let d = 0; d <= 120 && !road; d += 2) {
        const x = o[0] + Z[0] * d, z = o[2] + Z[2] * d;
        for (let i = 0; i < t.n && !road; i++) road = Math.hypot(t.px[i] - x, t.pz[i] - z) < t.hw[i];
      }
      assert.ok(road, `${where}: faces the track`);
      // Seen from in front (looking along -Z) the viewer's right is up x Z.
      assert.ok(dot(X, cross([0, 1, 0], Z)) > 0 && Y[1] > 0 && dot(cross(X, Y), Z) > 0, `${where}: reads left to right, upright`);
      // Each extreme corner of the lettering has its own board PROUD behind it, and no parallel face in its plane.
      const P = m.geo.pos;
      let hx = 0;
      for (let i = 0; i < P.length; i += 3) hx = Math.max(hx, Math.abs(P[i]));
      for (const [x, y] of [[-hx, -0.5], [hx, -0.5], [-hx, 0.5], [hx, 0.5], [0, 0]]) {
        const p = o.map((c, a) => c + X[a] * x + Y[a] * y), back = Z.map((c) => -c);
        let board = false;
        for (const T of near(p)) {
          const d = hit(p, back, ...T);
          if (d == null || Math.abs(d) > 0.1) continue;
          const f = cross(sub(T[1], T[0]), sub(T[2], T[0])), facing = dot(f, Z) / Math.hypot(...f);
          if (Math.abs(d - Ads.PROUD) < 0.005 && facing > 0.99) board = true;
          // coplanar-audit's pair: same-facing planes within 2 cm. A prop standing against the board may cross it.
          else if (facing > 0.999 && Math.abs(d) < 0.02) fights.add(where);
        }
        assert.ok(board, `${where}: corner ${x.toFixed(2)},${y} is over its own board, ${Ads.PROUD} m clear of the face`);
      }
    }
  }
  return { t, count, fights: [...fights] };
}

test("a street circuit and permanent circuits carry wordmarks on their boards, facing the track and not mirrored", () => {
  for (const [id, min, detail] of [["monaco", 200, 1], ["monaco", 60], ["silverstone", 20], ["spa", 10]]) {
    const { count, fights } = check(id, false, detail);
    assert.ok(count >= min, `${id}: ${count} wordmarks`);
    // This is a detail-0 build: names stand LITE_M apart, and none behind a circuit's own walls (flushMarks).
    // The two on monaco and one on silverstone are another prop's slab already laid across the board itself.
    assert.ok(fights.length <= count * 0.003, `${id}: z-fights a parallel face: ${fights.join("; ")}`);
  }
});

test("at night no wordmark outshines the board paint around it", () => {
  const { t, count } = check("baku", true, 1);
  assert.ok(count > 300);
  for (const [key, m] of t.graph.meshes) if (key.startsWith("ad|"))
    for (const p of m.places) assert.ok(Math.max(...p.tint) <= 0.95, key);
  const wall = t.graph.nodes.filter((n) => n.meta.kind === "streetBarrier").map((n) => Math.max(...n.col));
  const lit = [...t.graph.meshes].flatMap(([k, m]) => k.startsWith("ad|") ? m.places.filter((p) => p.y < 40).map((p) => Math.max(...p.tint)) : []);
  assert.ok(lit.filter((c) => c <= 0.45).length > lit.length * 0.9, "the wall's ink is dimmed with the wall");
  assert.ok(Math.max(...wall) <= 0.45);
});

test("every name is on the invented list the cars wear, and a circuit carries three", () => {
  // js/car/liverytex.js's own invented default pack. A name added here is a deliberate choice: never a real brand.
  assert.deepEqual([...Ads.NAMES], ["APEXFIN", "NEXUS", "VOLTARC", "MERIDIAN", "HYPERGRID", "QUANTA"]);
  for (const d of ctx.Tracks.LIST) assert.equal(new Set(Ads.sponsorsOf(d.id)).size, 3, d.id);
});

test("each wordmark mesh is flat, front-facing and has every glyph", () => {
  for (const name of Ads.NAMES) for (const lite of [false, true]) {
    const g = Ads.wordmark(name, lite);
    assert.ok(g.idx.length / 3 < (lite ? 64 : 90), `${name}: ${g.idx.length / 3} triangles`);
    if (lite) assert.ok(g.idx.length < Ads.wordmark(name).idx.length && Math.abs(g.w - Ads.wordmark(name).w) < 1e-9, `${name}: cheaper, same width`);
    for (let i = 0; i < g.idx.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((j) => g.pos.slice(g.idx[i + j] * 3, g.idx[i + j] * 3 + 3));
      assert.ok(cross(sub(b, a), sub(c, a))[2] > 0, `${name}: triangle ${i / 3} faces +Z`);
    }
  }
});

test("the ink contrasts with its board, and a dimmed board dims its light ink", () => {
  for (const bg of [[0.76, 0.1, 0.12], [0.98, 0.98, 1], [0.96, 0.76, 0.06], [0.05, 0.08, 0.2]]) {
    const ink = Ads.inkOn(bg), l = (c) => 0.2126 * c[0] ** 2.2 + 0.7152 * c[1] ** 2.2 + 0.0722 * c[2] ** 2.2 + 0.05;
    assert.ok(Math.max(l(ink), l(bg)) / Math.min(l(ink), l(bg)) > 4, String(bg));
  }
  assert.ok(Math.max(...Ads.inkOn([0.1, 0.1, 0.2], 0.45)) < 0.45);
  // An undimmed board (a permanent circuit's hoarding) at night: light ink no brighter than the board or the glow's floor.
  for (const bg of [[0.1, 0.1, 0.2], [0.7, 0.1, 0.12]])
    assert.ok(Math.max(...Ads.inkOn(bg, 1, true)) <= Math.max(0.5, ...bg) + 1e-9, String(bg));
});

test("a mark behind a wall is not laid; one in the open, or above the wall, is", () => {
  const n = 40, track = { n, px: Array.from({ length: n }, (_, i) => i * 4), py: new Array(n).fill(0), pz: new Array(n).fill(0) };
  const lay = (y, wall) => {
    const places = [], graph = { meshModel() {}, meshPlace: (...a) => places.push(a) };
    const ads = Ads.create({ graph, def: { id: "x" }, ds: 4, night: false, terrainYAt: () => -1, track, lite: true });
    ads.adMark({ c: [80, y, 9], n: [0, 0, -1], u: [0, 1, 0], t: [1, 0, 0], w: 8, h: 1, bg: [0.1, 0.1, 0.2], k: 20, side: 1 });
    // A 1.1 m wall at z 7, longer than any sightline, and a spare tail the count leaves out.
    const rec = [];
    if (wall) for (const x of [76, 80, 84]) ctx.sandbox.TrackGeom.lightBox(rec, {}, [x, 0.55, 7], [120, 1.1, 0.2]);
    [...ads.flushMarks(rec.concat(new Array(36).fill(1)), rec.length)];
    return places.length;
  };
  const laid = { open: lay(0.5, false), behind: lay(0.5, true), above: lay(3, true) };
  assert.ok(laid.open === 1 && laid.behind === 0 && laid.above === 1, JSON.stringify(laid));
});

test("detail 0 spaces the names out on each side and keeps every sponsor; higher detail lays them all", () => {
  const n = 400, line = (f) => Array.from({ length: n }, (_, i) => f(i));
  const track = { n, px: line((i) => i * 4), py: line(() => 0), pz: line(() => 0) };
  const lay = (lite) => {
    const places = [], graph = { meshModel() {}, meshPlace: (key, x, y, z) => places.push({ key, x, z }) };
    const ads = Ads.create({ graph, def: { id: "x" }, ds: 4, night: false, terrainYAt: () => -1, track, lite });
    for (const side of [-1, 1]) for (let k = 0; k < n; k += 2)
      ads.adMark({ c: [k * 4, 0.5, side * 9], n: [0, 0, -side], u: [0, 1, 0], t: [1, 0, 0], w: 8, h: 1, bg: [0.1, 0.1, 0.2], k, side });
    [...ads.flushMarks([], 0)];
    return places;
  };
  const all = lay(false), few = lay(true), gaps = [];
  for (const s of [-1, 1]) { const xs = few.filter((p) => p.z * s > 0).map((p) => p.x).sort((a, b) => a - b); xs.forEach((x, i) => gaps.push((xs[i + 1] ?? xs[0] + n * 4) - x)); }
  // Mugello has one NEXUS board a driver can see, beside a bigger one of another sponsor.
  const mugello = [1, 0].map((detail) => [...ctx.Tracks.build(ctx.Tracks.LIST.find((d) => d.id === "mugello"), { detail }).graph.meshes.keys()].filter((k) => k.startsWith("ad|")).sort().join());
  const got = [all.length, Math.min(...gaps), Math.max(...gaps) < 2 * Ads.LITE_M, new Set(few.map((p) => p.key)).size, mugello[1], mugello[1].split(",").length];
  assert.ok(got.join() === [400, Ads.LITE_M, true, 3, mugello[0], 3].join(), got.join(" "));
});
