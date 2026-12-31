// #15322 fleet check, on what the emitters actually place, all 52 circuits:
//   1. wall / fence / guardrail / catchFence (#15499) panels meet their neighbours. Each panel used to be
//      as long as the centreline stride while standing further out, so the outside of
//      a bend opened up: 1 m or more on 44 circuits, 10.6 m at Korea, 16.2 m at Baku.
//   2. every braking, corner-number and speed board faces the approaching car and
//      reads left to right. They faced across the track, edge-on to the driver.
//   3. no guardrail runs through the pit complex (17 circuits had one).
// A run that is deliberately broken (a panel refused on a road or in the pit) is not
// a gap: the measurement stops at the refusal. APEX_CIRCUITS narrows the roster.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools/lib/track-build-vm.cjs"));
const MANIFEST = require(path.join(ROOT, "tools/manifest.cjs"));
const { scope } = require(path.join(ROOT, "tools/lib/circuit-scope.cjs"));

const GAP_MAX = 0.3;      // metres between two neighbouring panels, along the run
const NEAR_ROAD = 20;     // metres: a run further out is scenery, not trackside
const STRIDE = { wall: 6, fence: 5, guardrail: 4, catchFence: 12 };   // each emitter's nominal walk
// The widest stride any of them walks is 15 m (the strided street fence). Two panels of
// one call further apart than this have stations between them that an earlier run laid.
const NEXT = 16;
// Pairs the fleet must measure per kind; a stand's catch fence is short, so it has few (411).
const PAIRS_MIN = { wall: 1000, fence: 1000, guardrail: 1000, catchFence: 350 };
const CULLED_MAX = 223;   // fleet count 2026-12-29; 255 before #15322
const PANEL = /^(wall\||fence-mesh\||guardrail-rail\||catch-fence\|)/;

/** Build `id`, recording each barrier call's panels (null = refused) and each board's parts. */
function record(env, id) {
  const S = env.sandbox.SceneryStructures, calls = [], signs = [];
  let cur = null, sign = null, track;
  const vec = (v) => Array.from(v);
  env.sandbox.SceneryStructures = { ...S, create(ctx) {
    const part = (r, c, col, n) => { if (sign && r !== false) sign.parts.push({ c: vec(c), col: vec(col), n: vec(n) }); return r; };
    const api = S.create(Object.assign({}, ctx, {
      instance(key, place, ...rest) {
        const drawn = ctx.instance(key, place, ...rest);
        // 0: the road guard culled the panel, so nothing stands there.
        if (cur && PANEL.test(key)) cur.panels.push(drawn === 0 ? null : { k: rest[1].k, o: vec(place.o), t: vec(place.t), len: place.s[2] });
        if (cur && PANEL.test(key) && drawn === 0) seen.culled++;
        return drawn;
      },
      noteSuppressed(...a) { if (cur) cur.panels.push(null); return ctx.noteSuppressed(...a); },
      addBox(o, c, sz, col, b) { return part(ctx.addBox(o, c, sz, col, b), c, col, b && b[0]); },
      addCyl(o, c, r, h, col, seg, b) { return part(ctx.addCyl(o, c, r, h, col, seg, b), c, col, b && b[1]); },
    }));
    const out = Object.assign({}, api);
    for (const kind of Object.keys(STRIDE)) out[kind] = (...a) => {
      cur = { kind, side: a[2], gap: a[3], panels: [] };
      try { return api[kind](...a); } finally { calls.push(cur); cur = null; }
    };
    out.signBoard = (k, side, gap, kind, value) => {
      sign = { k, side, kind, value, parts: [] };
      try { return api.signBoard(k, side, gap, kind, value); } finally { if (sign.parts.length) signs.push(sign); sign = null; }
    };
    return out;
  } };
  try { track = env.Tracks.build(env.Tracks.LIST.find((d) => d.id === id), {}); } finally { env.sandbox.SceneryStructures = S; }
  return { track, calls, signs };
}

/** The opening between panel a's far end and panel b's near end, along the run. */
function opening(a, b) {
  const m = [a.t[0] + b.t[0], a.t[2] + b.t[2]], l = Math.hypot(m[0], m[1]) || 1;
  const d = [0, 2].map((i) => (b.o[i] - b.t[i] * b.len / 2) - (a.o[i] + a.t[i] * a.len / 2));
  return (d[0] * m[0] + d[1] * m[1]) / l;
}

/** Every neighbouring panel pair: inside a run, and where one run hands over to the next. */
function openings(calls, n, ds) {
  const out = [], lines = new Map();
  const near = calls.filter((c) => c.gap <= NEAR_ROAD);
  const add = (c, a, b) => out.push({ c, k: a.k, g: opening(a, b) });
  for (const c of near) {
    for (let i = 1; i < c.panels.length; i++) {
      const a = c.panels[i - 1], b = c.panels[i];
      if (a && b && ((b.k - a.k + n) % n) * ds < NEXT) add(c, a, b);
    }
    const key = `${c.kind}|${c.side}|${c.gap}`;
    lines.set(key, (lines.get(key) || []).concat([c]));
  }
  for (const line of lines.values()) for (const a of line) for (const b of line) {
    const e = a.panels.at(-1), s = b.panels[0];
    if (!e || !s || (a === b && a.panels.length < 2)) continue;
    const d = (s.k - e.k + n) % n;
    if (d > 0 && d <= Math.max(1, Math.round(STRIDE[a.kind] / ds))) add(a, e, s);
  }
  return out;
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const DIGIT = (p) => Math.max(...p.col) < 0.2;   // the black segments

const bad = { gap: [], end: [], sign: [], pit: [] };
const seen = { pairs: { wall: 0, fence: 0, guardrail: 0, catchFence: 0 }, culled: 0, signs: 0, pitRuns: 0, tens: 0, ends: 0 };
const IDS = scope(MANIFEST.CIRCUITS), FLEET = IDS.length === MANIFEST.CIRCUITS.length;

before(() => {
  const env = buildContext();
  for (const id of IDS) {
    const from = env.mark();
    const { track, calls, signs } = record(env, id);
    const n = track.n, pit = track.pit;
    for (const { c, k, g } of openings(calls, n, track.total / n)) {
      seen.pairs[c.kind]++;
      if (g >= GAP_MAX) bad.gap.push(`${id} ${c.kind} gap=${c.gap} side=${c.side} at ${(k / n).toFixed(3)}: ${g.toFixed(2)} m`);
    }
    // A catch fence's outer ends stay put: half a stride past the first and last station (#15499).
    for (const c of calls) {
      if (c.kind !== "catchFence" || c.panels.length < 2) continue;
      const half = Math.max(1, Math.round(STRIDE.catchFence * n / track.total)) * track.total / n / 2;
      for (const [p, dir] of [[c.panels[0], -1], [c.panels.at(-1), 1]]) {
        if (!p) continue;
        seen.ends++;
        const r = [track.rx[p.k], track.rz[p.k]], w = track.hw[p.k] + c.gap;   // the station: the anchor on the fence line
        const at = [track.px[p.k] + r[0] * c.side * w, track.pz[p.k] + r[1] * c.side * w];
        const reach = dir * ((p.o[0] - at[0]) * p.t[0] + (p.o[2] - at[1]) * p.t[2]) + p.len / 2;
        if (Math.abs(reach - half) > 0.1) bad.end.push(`${id} gap=${c.gap} side=${c.side} at ${(p.k / n).toFixed(3)}: ${(reach - half).toFixed(2)} m`);
      }
    }
    for (const s of signs) {
      seen.signs++;
      const t = [track.tx[s.k], track.ty[s.k], track.tz[s.k]], r = [track.rx[s.k], track.ry[s.k], track.rz[s.k]];
      const where = `${id} ${s.kind} ${s.value} k=${s.k} side=${s.side}`;
      // parts[0] is the post, parts[1] the panel (or the disc's rim); the marks stand proud of it.
      const [, face, ...marks] = s.parts;
      if (!face) continue;
      if (Math.abs(dot(face.n, t)) < 0.99) bad.sign.push(`${where}: face is not square to the road`);
      const proud = marks.filter((m) => dot(sub(m.c, face.c), t) < -0.01).length;
      if (!marks.length || proud !== marks.length) bad.sign.push(`${where}: ${proud}/${marks.length} marks on the driver's side`);
      // Left to right for the driver is +r. The tens digit must come first: SIGN_DIGIT
      // emits digits in order, so the first black segment belongs to the first digit.
      const digs = marks.filter(DIGIT).map((m) => dot(sub(m.c, face.c), r));
      if (s.kind !== "braking" && s.value >= 10 && digs.length) {
        seen.tens++;
        if (!(digs[0] < 0 && digs.at(-1) > 0)) bad.sign.push(`${where}: reads mirrored`);
      }
    }
    if (pit && pit.keep) for (const c of calls) {
      if (c.kind !== "guardrail" || c.side !== pit.side) continue;
      seen.pitRuns++;
      const inside = c.panels.filter((p) => p && pit.keep[p.k] > 0 && c.gap + 0.1 > pit.bands.verge && c.gap < pit.keep[p.k]);
      if (inside.length) bad.pit.push(`${id} guardrail gap=${c.gap}: ${inside.length} panels`);
    }
    env.release(track);
    env.trim(from);
  }
}, { timeout: 900000 });

const list = (rows) => `${rows.length}: ${rows.slice(0, 8).join("; ")}`;

test(`no wall, fence, guardrail or catch fence within ${NEAR_ROAD} m of the road opens a ${GAP_MAX} m gap (#15322)`, () => {
  const counts = JSON.stringify(seen.pairs);
  if (FLEET) for (const kind of Object.keys(STRIDE)) assert.ok(seen.pairs[kind] > PAIRS_MIN[kind], `too few ${kind} pairs measured: ${counts}`);
  else assert.ok(Object.values(seen.pairs).some((v) => v > 50), `too few pairs measured: ${counts}`);
  assert.equal(bad.gap.length, 0, list(bad.gap));
});

test("a catch fence's outer ends stay where they stood (#15499)", () => {
  if (FLEET) assert.ok(seen.ends > 100, `measured ${seen.ends} run ends`);
  assert.equal(bad.end.length, 0, list(bad.end));
});

// A longer panel can reach over a road and be culled whole, which reads as a deliberate
// break above. Lower this when it falls; never raise it.
test(`the road guard culls no more than ${CULLED_MAX} panels (#15322)`, (t) => {
  t.diagnostic(`${seen.culled} panels culled`);
  assert.ok(seen.culled <= CULLED_MAX, `${seen.culled} panels culled`);
});

test("every braking, corner and speed board faces the approaching car, unmirrored (#15322)", () => {
  assert.ok(seen.signs > 5 && seen.tens > 0, `measured ${seen.signs} boards, ${seen.tens} with two digits`);
  assert.equal(bad.sign.length, 0, list(bad.sign));
});

test("no guardrail runs through the pit complex (#15322)", () => {
  if (FLEET) assert.ok(seen.pitRuns > 17, `measured ${seen.pitRuns} pit-side guardrail runs`);
  assert.equal(bad.pit.length, 0, list(bad.pit));
});
