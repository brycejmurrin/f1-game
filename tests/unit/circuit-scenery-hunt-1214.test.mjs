// circuit-scenery-hunt-1214.test.mjs — three scenery placement fixes from hunt #11802 (#11805).
//
//   A1 Shanghai: the start-straight lamp pairs, the pit-wall blocks and the broadcast compound were keyed
//      in the raw scenery frame (K(0.99), along(0.00, 0.04)), and Shanghai's sceneryStartFrac (0.1525)
//      put them a sector away, inside the T1-T3 snail. Keyed through sl() they stand on the pit straight.
//   A2 Imola: `along(s0, s1)` takes an END frac, but the pit-straight lead-in was written as a span,
//      `along(0.92, 0.03)`, which walked across the wrap and doubled the 0.95-0.10 run on side -1.
//   A3 Silverstone: the Copse lamp post and a baked k_lightpostmodern stood 1 m apart at k(0.03), side 1.
//
// Each circuit's real scenery closure runs inside the verify-track VM build, behind a spy api that
// records where the props land. Pure Node, no browser.
//
// Run: node --test tests/unit/circuit-scenery-hunt-1214.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { buildContext } = require("../../tools/track/verify-track.cjs");

// Build `id` with its scenery closure called through `spy(api)` (an object whose own keys
// override the real api). Returns the track and whatever the spy recorded.
function buildSpied(id, makeSpy) {
  const Tracks = buildContext(null, { quiet: true });
  const sandbox = Tracks._vmContext;
  const def = Tracks.LIST.find((d) => d.id === id);
  const orig = def.scenery || (sandbox && sandbox.TrackScenery && sandbox.TrackScenery[id]);
  assert.equal(typeof orig, "function", `${id} scenery closure resident in the VM`);
  const rec = { api: null };
  def.scenery = (api) => {
    rec.api = api;
    const spyApi = Object.assign(Object.create(api), makeSpy(api, rec));
    return orig(spyApi);
  };
  const track = Tracks.build(def);
  return { track, rec };
}

// World xz -> racing-lap frac of the nearest centreline node (engine nodes run in the racing frame).
function racingFrac(track, c) {
  let best = 0, bd = Infinity;
  for (let i = 0; i < track.n; i++) {
    const d = (track.px[i] - c[0]) ** 2 + (track.pz[i] - c[2]) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return best / track.n;
}
const fracDist = (a, b) => Math.abs(((a - b + 1.5) % 1) - 0.5);
const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);

test("A1: Shanghai start-straight lamps, pit-wall blocks and broadcast compound stand on the pit straight, clear of the garages and stand", () => {
  const { track, rec } = buildSpied("shanghai", (api, r) => {
    r.lamps = []; r.blocks = []; r.compound = []; r.obst = [];
    // Big pit-straight structures (garages, glazed storey, pit building, stand soffit, hospitality,
    // building()): their xz footprint as an oriented rectangle, from the basis the call passes.
    const obst = (c, s, b, tag) => { if (b && (s[0] >= 8 || s[2] >= 8)) r.obst.push({ c, r: b[0], t: b[2], hr: s[0] / 2, ht: s[2] / 2, tag }); };
    return {
      addBox(out, c, s, col, b, ...rest) { obst(c, s, b, "addBox " + s.join("x")); return api.addBox(out, c, s, col, b, ...rest); },
      seat: Object.assign(Object.create(api.seat), {
        box(out, c, s, col, b, ...rest) { obst(c, s, b, "seat.box " + s.join("x")); return api.seat.box(out, c, s, col, b, ...rest); },
      }),
      building(k, side, dist, w, d, ...rest) {
        const a = api.anchor(k, side, dist);
        r.obst.push({ c: a.c, r: a.r, t: a.t, hr: w / 2, ht: d / 2, tag: "building" });
        return api.building(k, side, dist, w, d, ...rest);
      },
      // The start-straight lamp pole: addCyl radius 0.1, height 9.0 (only that run draws this pole).
      addCyl(out, c, rad, h, ...rest) {
        if (rad === 0.1 && h === 9.0) r.lamps.push(c);
        return api.addCyl(out, c, rad, h, ...rest);
      },
      // The pit-wall block and its red band: the corners and centre of the footprint.
      place(k, side, dist, size, ...rest) {
        if (side === 1 && dist === 10 && (size[2] === 12 || size[2] === 12.2)) {
          const a = api.anchor(k, side, dist);
          for (const fr of [-0.5, 0, 0.5]) for (const ft of [-0.5, 0, 0.5])
            r.blocks.push([a.c[0] + (a.r[0] * size[0] * fr + a.t[0] * size[2] * ft), 0,
                           a.c[2] + (a.r[2] * size[0] * fr + a.t[2] * size[2] * ft)]);
        }
        return api.place(k, side, dist, size, ...rest);
      },
      // The compound: every vertex it writes into out.pos.
      broadcastCompound(k, side, dist, ...rest) {
        const from = api.out.pos.length, v = api.broadcastCompound(k, side, dist, ...rest);
        for (let i = from; i < api.out.pos.length; i += 3) r.compound.push([api.out.pos[i], 0, api.out.pos[i + 2]]);
        return v;
      },
    };
  });
  assert.ok(rec.lamps.length >= 8, `start-straight lamp poles drawn (got ${rec.lamps.length})`);
  assert.equal(rec.blocks.length, 18, "pit-wall block + red band placed");
  assert.ok(rec.compound.length >= 1, "broadcast compound placed");
  // The pit straight: from the last turn (T16) round to T1, through the start line at racing 0.
  const turns = rec.api.def.turns, T16 = turns[turns.length - 1], T1 = turns[0];
  const onStraight = (f) => f >= T16 || f <= T1;
  for (const [name, list] of [["lamp", rec.lamps], ["block", rec.blocks], ["compound", rec.compound]]) {
    for (const c of list) {
      const f = racingFrac(track, c);
      assert.ok(onStraight(f), `${name} at racing frac ${f.toFixed(3)} is off the pit straight (T16 ${T16} .. T1 ${T1})`);
    }
  }
  // None of them stands inside a garage, the pit building, the stand or a hospitality block.
  assert.ok(rec.obst.length > 50, `pit-straight structures recorded (got ${rec.obst.length})`);
  const dot = (a, b) => a[0] * b[0] + a[2] * b[2];
  const hits = new Map();
  for (const [name, list] of [["lamp", rec.lamps], ["block", rec.blocks], ["compound", rec.compound]])
    for (const p of list) for (const o of rec.obst) {
      const d = [p[0] - o.c[0], 0, p[2] - o.c[2]];
      if (Math.abs(dot(d, o.r)) < o.hr && Math.abs(dot(d, o.t)) < o.ht) hits.set(`${name} in ${o.tag}`, (hits.get(`${name} in ${o.tag}`) || 0) + 1);
    }
  assert.deepEqual([...hits], [], "an A1 prop stands inside a pit-straight structure");
});

test("A2: Imola's halogen lamps over 0.95-0.03 on side -1 are one run, not two", () => {
  const { rec } = buildSpied("imola", (api, r) => {
    r.posts = [];
    return {
      lampPost(o) {
        if (o && o.kind === "halogen" && o.side === -1) r.posts.push({ k: o.k, pos: o.pos });
        return api.lampPost(o);
      },
    };
  });
  const n = rec.api.n;
  // `k` is the scenery-frame node the along() run handed the callback; the runs are authored in that frame.
  const inWin = rec.posts.filter((p) => { const f = p.k / n; return f >= 0.95 || f <= 0.03; });
  assert.ok(inWin.length >= 4, `the pit-straight run registers lamps (got ${inWin.length})`);
  // One run stepped every 18 m: no two posts closer than half a step. Two interleaved runs
  // (18 m and 24 m strides) put pairs a few metres apart.
  let minGap = Infinity;
  for (let i = 0; i < inWin.length; i++)
    for (let j = i + 1; j < inWin.length; j++) minGap = Math.min(minGap, dist2(inWin[i].pos, inWin[j].pos));
  assert.ok(minGap >= 9, `two lamp runs overlap over 0.95-0.03 (closest pair ${minGap.toFixed(1)} m apart)`);
});

test("A3: Silverstone has one lamp post within 3 m of node k(0.03), side 1", () => {
  const { rec } = buildSpied("silverstone", (api, r) => {
    r.posts = [];
    return {
      // Procedural lamp columns (radius 0.18, 12 m) and baked light-post models.
      addCyl(out, c, rad, h, ...rest) {
        if (rad === 0.18 && h === 12) r.posts.push(c);
        return api.addCyl(out, c, rad, h, ...rest);
      },
      bakedModel(id, k, side, dist, ...rest) {
        if (/^k_lightpost/.test(id)) r.posts.push(api.anchor(k, side, dist).c);
        return api.bakedModel(id, k, side, dist, ...rest);
      },
    };
  });
  const n = rec.api.n;
  const ref = rec.api.anchor(Math.round(0.03 * n) % n, 1, 8.5).c;
  const near = rec.posts.filter((c) => dist2(c, ref) <= 3);
  assert.equal(near.length, 1, `lamp posts within 3 m of k(0.03) side 1: ${near.length}`);
});

// Audit js-circuits-02: the start-light beam and its five lights were centred on the LEFT post, so the
// 50 m girder ran ~25 m into the left field and the lights hung over the verge. Everything the cluster
// draws (posts, beam, lights) is symmetric about the road centre and no wider than the posts.
test("A4: Silverstone's start-light cluster is centred over the road, not on its left post", () => {
  const { rec } = buildSpied("silverstone", (api, r) => {
    r.verts = []; r.from = -1;
    return {
      overheadSpan(o, ...rest) {
        const v = api.overheadSpan(o, ...rest);
        if (o && o.id === "silverstone-start-gantry") { r.from = api.out.pos.length; r.frac = o.frac; }
        return v;
      },
      groundPatch(k, side, dist, size, col, o, ...rest) {
        const P = api.out.pos._data || api.out.pos;   // the props buffer grows in place: { length, _data }
        if (r.from >= 0 && !r.verts.length)
          for (let i = r.from; i < api.out.pos.length; i += 3) r.verts.push([P[i], P[i + 1], P[i + 2]]);
        return api.groundPatch(k, side, dist, size, col, o, ...rest);
      },
    };
  });
  assert.ok(rec.verts.length > 100, `cluster vertices captured (got ${rec.verts.length})`);
  const n = rec.api.n, kb = Math.round(rec.frac * n) % n;
  const L = rec.api.anchor(kb, -1, 0), R = rec.api.anchor(kb, 1, 0);
  const mid = [(L.c[0] + R.c[0]) / 2, 0, (L.c[2] + R.c[2]) / 2], hw = dist2(L.c, R.c) / 2;
  const lat = rec.verts.map((p) => (p[0] - mid[0]) * R.r[0] + (p[2] - mid[2]) * R.r[2]);
  const mean = lat.reduce((a, b) => a + b, 0) / lat.length, far = Math.max(...lat.map(Math.abs));
  assert.ok(Math.abs(mean) < 1, `cluster centre is ${mean.toFixed(1)} m off the road centre`);
  assert.ok(far < hw + 4, `cluster reaches ${far.toFixed(1)} m from the centre (posts at ${(hw + 2.4).toFixed(1)} m)`);
});

test("Sepang limestone crests overlap in azimuth from Turn 1", () => {
  const crests = [];
  const { track } = buildSpied("sepang", (api) => ({
    ridge(x, z, y, angle, length, width, height, ...args) {
      const before = api.out.pos.length;
      const result = api.ridge(x, z, y, angle, length, width, height, ...args);
      // Only the outer limestone ring rises above the plantation canopy.
      if (height > 30 && api.out.pos.length > before) crests.push({ x, z, angle, length });
      return result;
    },
  }));
  const k = Math.round(track.n * track.def.turns[0]);
  const spans = crests.map(({ x, z, angle, length }) => {
    const dx = length / 2 * Math.cos(angle), dz = length / 2 * Math.sin(angle);
    const bearing = sign => Math.atan2(z + sign * dz - track.pz[k], x + sign * dx - track.px[k]);
    const start = bearing(-1), end = bearing(1);
    return [start, end < start ? end + 2 * Math.PI : end];
  }).sort((a, b) => a[0] - b[0]);
  assert.ok(spans.length > 1, "limestone hills emitted");
  for (let i = 0; i < spans.length; i++) {
    const next = i + 1 < spans.length ? spans[i + 1][0] : spans[0][0] + 2 * Math.PI;
    assert.ok(next <= spans[i][1], `sky gap at ${next} radians from T1`);
  }
});
