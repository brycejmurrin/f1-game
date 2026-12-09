/* per-frame-scratch-7602.test.mjs — #7602 (N-05), game.js per-frame scratch.
 *
 * Member 2: trackFrom(px, pz, s) memoises its last read. The TV director's
 *   camPoseOf(player) runs playerAnchor → trackFrom on the drawn pose, and
 *   render() asks for the SAME pose in the same frame; the second read must
 *   cost no Tracks.sample and return the bit-identical (s, x), even after a
 *   caller mutated the object it was handed (trackFrom hands out _tf).
 * Member 3: entrySettings() builds its JSON only when a field moved. The intro
 *   live() polls it every 8 ms; a poll with nothing changed must not stringify,
 *   and every result must equal the original one-expression stringify.
 * Run: node --test tests/unit/per-frame-scratch-7602.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { gameSource } from "../helpers/game-source.mjs";
import { createContext, runInContext } from "node:vm";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");
const SRC = gameSource();

let g = null;
// game.js hands trackFrom to IncidentSim.create's deps (#9281 m1, no longer on G): capture it there.
let trackFrom = null;
const onEval = (rel, ctx) => {
  if (rel !== "js/physics/incident-sim.js") return;
  const m = ctx.IncidentSim;
  ctx.IncidentSim = Object.assign({}, m, { create(G, li, deps) { trackFrom = deps && deps.trackFrom; return m.create(G, li, deps); } });
};
before(async () => { g = await createGame({ onEval }); await g.race("monza", "day", "dry"); assert.equal(typeof trackFrom, "function"); });
after(() => { if (g) g.close(); });

function countSamples(fn) {
  const T = g.sandbox.Tracks, orig = T.sample;
  let n = 0;
  T.sample = function (...a) { n++; return orig.apply(this, a); };
  try { fn(); } finally { T.sample = orig; }
  return n;
}

test("member 2: a repeated trackFrom read samples nothing and is bit-identical", () => {
  const G = g.G, tr = G.track, smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
  for (const s0 of [120.25, 1700.5, tr.total - 3]) {
    g.sandbox.Tracks.sample(tr, s0, smp);
    const px = smp.p[0] + smp.r[0] * 2.5, pz = smp.p[2] + smp.r[2] * 2.5, sp = s0 + 0.7;
    let first = null;
    const n1 = countSamples(() => { const r = trackFrom(px, pz, sp); first = { s: r.s, x: r.x }; });
    assert.ok(n1 > 0, "the first read samples the track");
    const r2 = trackFrom(px, pz, sp);
    r2.s = -1; r2.x = 999;   // a caller scribbles on the handed-out object
    let again = null;
    const n2 = countSamples(() => { const r = trackFrom(px, pz, sp); again = { s: r.s, x: r.x }; });
    assert.equal(n2, 0, `s0=${s0}: the same (px, pz, s) re-read must not re-sample (base re-ran the search)`);
    assert.ok(Object.is(again.s, first.s) && Object.is(again.x, first.x), "memo read is bit-identical");
    // Any other input reads afresh.
    const n3 = countSamples(() => trackFrom(px + 0.01, pz, sp));
    assert.ok(n3 > 0, "a moved point re-reads");
  }
});

test("member 2: the director's camPoseOf then render's anchor resolve the player once", () => {
  const G = g.G, c = G.player;
  assert.ok(c && c.px != null, "race has a world-posed player");
  const p1 = G.camPoseOf(c), a = { s: p1.s, x: p1.x };
  const n = countSamples(() => { const p2 = G.camPoseOf(c); assert.ok(Object.is(p2.s, a.s) && Object.is(p2.x, a.x)); });
  // camPoseOf for the human player is playerAnchor (trackFrom) + renderPosOf; with the memo the anchor costs nothing.
  assert.equal(n, 0, `second pose of the unchanged player sampled ${n} times`);
});

// ── member 3: entrySettings, extracted and run against stubs ──────────────────
function extractEntrySettings() {
  const start = SRC.indexOf("let _nextSeasonEntryId");
  const fnAt = SRC.indexOf("function entrySettings()", start);
  const end = SRC.indexOf("\n}\n", fnAt);
  assert.ok(start > 0 && fnAt > start && end > fnAt, "entrySettings source found");
  return SRC.slice(start, end + 2);
}
const FIELDS = ["trackIdx", "flow", "session", "raceWeather", "raceTimeOfDay", "raceLaps", "teamIdx", "driverIdx",
  "difficulty", "raceGrid", "champGrid", "duelLegend", "raceTyreWear", "raceReliability", "raceDirtyAir", "raceAeroMode"];
function rig() {
  const st = { duel: "off", dmg: true, seed: 7, quali: true, net: false };
  const sb = {
    JSON: { stringify: (v) => { sb.calls++; return JSON.stringify(v); } }, calls: 0,
    WeakMap, season: null, daily: { current: () => null }, wxArc: { changeable: true, plan: null }, raceSettings: { netRoom: false },
    duelSetting: () => st.duel, DamageHandling: { isEnabled: () => st.dmg }, simSeed: () => st.seed,
    netPlay: { active: () => st.net }, SeasonCal: { quali: () => st.quali }, _seasonEntryIds: new WeakMap(),
    lastOutMode: false,   // game.js's LAST OUT let (#9563 m1), the key's last field
  };
  FIELDS.forEach((f, i) => { sb[f] = i; });
  createContext(sb);
  runInContext(extractEntrySettings() + "\nthis.entrySettings = entrySettings;", sb);
  // The original one-expression key (base game source up to #7602), for the equivalence check.
  const ref = () => JSON.stringify([sb.trackIdx, sb.flow, sb.session, sb.raceWeather, sb.raceTimeOfDay, sb.raceLaps,
    sb.teamIdx, sb.driverIdx, sb.difficulty, sb.raceGrid, sb.champGrid, st.duel, sb.duelLegend, sb.raceTyreWear,
    sb.raceReliability, sb.raceDirtyAir, st.dmg, sb.raceAeroMode, st.seed,
    sb.wxArc.changeable, sb.wxArc.plan && [sb.wxArc.plan.to, sb.wxArc.plan.dur],
    st.net, sb.raceSettings && sb.raceSettings.netRoom,
    sb.season ? sb._seasonEntryIds.get(sb.season) : null, sb.season && sb.season.round,
    sb.season && sb.season.stage, st.quali, sb.lastOutMode]);
  return { sb, st, ref };
}

test("member 3: an unchanged poll does not stringify", () => {
  const { sb, ref } = rig();
  const k0 = sb.entrySettings();
  assert.equal(k0, ref());
  const before = sb.calls;
  for (let i = 0; i < 50; i++) assert.equal(sb.entrySettings(), k0);
  assert.equal(sb.calls - before, 0, `50 unchanged polls stringified ${sb.calls - before} times (base: 50)`);
});

test("member 3: every field change yields the original key, bit for bit", () => {
  const { sb, st, ref } = rig();
  const seen = new Set();
  const check = (why) => { const k = sb.entrySettings(); assert.equal(k, ref(), why); seen.add(k); };
  check("initial");
  for (const f of FIELDS) { sb[f] = sb[f] + 100; check(f); sb[f] = f === "flow" ? "season" : NaN; check(f + " NaN/str"); }
  sb.raceLaps = -0; check("-0"); sb.raceLaps = 0; check("+0");
  sb.raceLaps = undefined; check("undefined"); sb.raceLaps = null; check("null");
  st.duel = "on"; check("duel"); st.dmg = false; check("dmg"); st.seed = 99; check("seed"); st.net = true; check("net");
  st.quali = false; check("quali"); sb.raceSettings.netRoom = true; check("netRoom"); sb.raceSettings = null; check("no settings");
  sb.wxArc.changeable = false; check("changeable");
  sb.wxArc.plan = { to: "rain", dur: 30 }; check("plan");
  sb.wxArc.plan.dur = 40; check("plan mutated in place");
  sb.wxArc.plan = { to: null, dur: null }; check("plan of nulls");
  sb.wxArc.plan = null; check("plan null"); sb.wxArc.plan = undefined; check("plan undefined"); sb.wxArc.plan = 0; check("plan 0");
  sb.wxArc.plan = true; check("plan true");
  const s1 = { round: 3, stage: "race" }; sb.season = s1; check("season");
  s1.round = 4; check("round"); s1.stage = "quali"; check("stage");
  sb.season = { round: 4, stage: "quali" }; check("a new season object gets a new id");
  sb.duelLegend = { name: "x" }; check("object field");
  sb.duelLegend.name = "y"; check("object field mutated in place");
  sb.lastOutMode = true; check("LAST OUT");
  assert.ok(seen.size > 30, "the changes produced distinct keys");
});
