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

test("A1: Shanghai start-straight lamps, pit-wall blocks and broadcast compound stand around the start line", () => {
  const { track, rec } = buildSpied("shanghai", (api, r) => {
    r.lamps = []; r.blocks = []; r.compound = [];
    return {
      // The start-straight lamp pole: addCyl radius 0.1, height 9.0 (only that run draws this pole).
      addCyl(out, c, rad, h, ...rest) {
        if (rad === 0.1 && h === 9.0) r.lamps.push(c);
        return api.addCyl(out, c, rad, h, ...rest);
      },
      place(k, side, dist, size, ...rest) {
        if (side === 1 && dist === 10 && (size[2] === 12 || size[2] === 12.2)) r.blocks.push(api.anchor(k, side, dist).c);
        return api.place(k, side, dist, size, ...rest);
      },
      broadcastCompound(k, side, dist, ...rest) {
        r.compound.push(api.anchor(k, side, dist).c);
        return api.broadcastCompound(k, side, dist, ...rest);
      },
    };
  });
  assert.ok(rec.lamps.length >= 8, `start-straight lamp poles drawn (got ${rec.lamps.length})`);
  assert.equal(rec.blocks.length, 2, "pit-wall block + red band placed");
  assert.ok(rec.compound.length >= 1, "broadcast compound placed");
  // Start-straight window: the racing frame's s = 0 is the start line; the props sit from
  // sl(0.975) to sl(0.04), so allow a 0.06-lap window either side of it.
  const WIN = 0.06;
  for (const [name, list] of [["lamp", rec.lamps], ["block", rec.blocks], ["compound", rec.compound]]) {
    for (const c of list) {
      const f = racingFrac(track, c);
      assert.ok(fracDist(f, 0) <= WIN, `${name} at racing frac ${f.toFixed(3)} is outside the start-straight window ±${WIN}`);
    }
  }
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
