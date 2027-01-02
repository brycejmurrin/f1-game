/* car-fields-lifetimes-vm.test.mjs — the per-car reset table (js/race/car-fields.js RESETS, #6945 U1.1 of #6920).
 *
 * gridUp (a new race), rescuePlayer (RECOVER, the auto-rescue, an incident handback), redFlagRestart (a standing
 * re-grid) and __apex.reset() (an agent episode, #6946 U1.2) used to reset car fields with hand-kept inline runs
 * (and, for the episode, apex.js's EPISODE_TRANSIENTS list). The fields they reset now live in ONE table, each row a key, a lifetime tag, the ops that
 * reset it with a value per op, and a why note; CarFields.resetFor(c, op) applies it.
 *
 * What is pinned:
 *   1. THE HASH PROOF. A digest of every own field of all cars, after gridUp and again after G.rescuePlayer on a
 *      player placed off the road with sentinels in the rescue fields. The two constants were captured on the
 *      PRE-MIGRATION tip (16237b50) and are never regenerated in a refactor: determinism-replay-vm and
 *      agent-determinism-vm compare a replay against a replay inside one build, so a consistent behaviour change
 *      passes them. A real behaviour change to these paths updates the constants in its own PR, with the reason.
 *   2. resetFor(o, op) on a PLAIN object stamped with sentinels resets exactly the rows that name `op`, to their
 *      declared values, and leaves every other row alone (a plain object: sentinel stamps on a live car would widen
 *      its shared V8 field representations for the rest of the VM).
 *   3. On a live car resetFor adds no key (Object.keys order identical) and the car stays in fast mode.
 *   4. Every 'keep' and every 'caller' row has a why note; the ops are exactly newRace, rescue, redFlag and episode,
 *      each applied by its one call site, which writes none of its rows inline; EPISODE_TRANSIENTS is gone.
 *   5. declareNewRace (the named-store ADDs for the fields a spawned car lacks) matches the table and a real spawn,
 *      so no newRace row is silently skipped by resetFor's keyed loop over existing fields.
 *
 * Run: node --test tests/unit/car-fields-lifetimes-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import v8 from "node:v8";
import { symbolSource } from "../helpers/game-source.mjs";
import { fnSource } from "../helpers/fn-source.mjs";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const SRC = readFileSync(new URL("../../js/race/car-fields.js", import.meta.url), "utf8");
const CF = new Function(SRC.replace(/^const CarFields\b/m, "var CarFields") + "\nreturn CarFields;")();

// Captured on the pre-migration tip 16237b50 (node --test this file with APEX_PRINT_DIGEST=1). NEVER regenerate in
// a refactor: a change here means the migration changed a car field.
// All four digests re-recorded for #7440: body-attitude.js adds c.baClear (floor clearance, seeded in seed() beside
// baScrape; no RESETS row, same lifetime). With baClear excluded the four old pins still match (verified on 1bf3af1c).
// Grid and rescue re-recorded for #7399 row 15 (gripSteerCapSm in WARM_GROUPS / declareNewRace predeclare; warm
// transient, not a RESETS row).
// All four re-recorded for #8139/#8147: c.stintsAtFlag (the published stint count frozen at the flag, null at
// makeCars and gridUp beside compoundShortAtFinish). With its two init writes removed the old pins still match.
// All four re-recorded for #10446 F5 (APEX_PRINT_DIGEST=1): CarFields predeclares c._glGot / greenLaps / _glSeq
// (RaceControl.lineTransition's green-lap stamp) undefined, and a newRace row clears them; no value of an older field moves.
// All four re-recorded for #16378 (APEX_PRINT_DIGEST=1): makeCars adds c.newEngine (false; true only on the car a new
// engine sends to the back of a solo one-off grid). With that key left out of carText all four old pins still match.
// All four re-recorded for #16335 (APEX_PRINT_DIGEST=1): the digest walks into c.team, where Williams gains a label colour
// (`ink`) and the HUD caches the new label colour (`_cssColor`). With `ink` left out and `_cssColor` written as the raw
// body colour all four old pins still match, so no car state moved.
// All four re-recorded for #16674 (APEX_PRINT_DIGEST=1): CarFields predeclares c._scCaution undefined, the caution
// mark the tyre model reads. With that key left out of the hash all four old pins still match.
const DIGEST_GRID = "1acc409affeddceee05e173810bc16112ff4f1a4bc278265fdfedfdef5054bd9";
const DIGEST_RESCUE = "8fd9efeedd0b08d3ffb9c0dd20f988da6ebf09cf2c8ce40f5bff8c1481d52558";

/** Object.is-exact serialisation: -0, NaN and undefined kept apart; an object by its own key list; another car by
 * its index; the circuit by name. */
function ser(v, cars, G, depth, seen) {
  if (v === undefined) return "u";
  if (v === null) return "n";
  const t = typeof v;
  if (t === "number") return Object.is(v, -0) ? "-0" : String(v);
  if (t === "string") return JSON.stringify(v);
  if (t === "boolean") return v ? "T" : "F";
  if (t === "function") return "fn";
  if (t !== "object") return t;
  const ci = cars.indexOf(v);
  if (ci >= 0) return "car#" + ci;
  if (v === G.track) return "track";
  if (seen.has(v)) return "cyc";
  if (depth > 6) return "deep";
  seen.add(v);
  let out;
  if (ArrayBuffer.isView(v)) out = v.constructor.name + "[" + Array.from(v, (x) => ser(x, cars, G, depth + 1, seen)).join(",") + "]";
  else if (Array.isArray(v)) out = "[" + v.map((x) => ser(x, cars, G, depth + 1, seen)).join(",") + "]";
  else out = "{" + Object.keys(v).map((k) => k + ":" + ser(v[k], cars, G, depth + 1, seen)).join(",") + "}";
  seen.delete(v);
  return out;
}

// The car's own keys SORTED: the key SET and every value are pinned, not the order a key was first added in (moving
// gridUp's run into one resetFor call adds its never-seen keys in table order, around OvertakeMode.reset's ot* adds;
// that is V8 shape, which tests/unit/car-fields-vm.test.mjs pins as one fast map, not car state).
// The six per-step snapshot fields spell "no snapshot yet" as NaN since #15550 (undefined before): written as the old "u",
// so the four digests stay the pinned ones and still prove that nothing else moved. predeclare and the episode rows pin the NaN.
const NO_SNAP = new Set(["_snapProg", "_snapX", "_snapSpeed", "_preColS", "_preColX", "_preColSpd"]);
function carText(c, cars, G) {
  return Object.keys(c).sort().map((k) => k + "=" + (k === "track" ? "track" : NO_SNAP.has(k) && Number.isNaN(c[k]) ? "u" : ser(c[k], cars, G, 0, new Set()))).join("\n");
}

function digest(G) {
  const cars = [...G.cars];
  const h = createHash("sha256");
  for (const c of cars) h.update(carText(c, cars, G) + "\n--\n");
  return h.digest("hex");
}

// Sentinels in every field rescuePlayer resets, so the digest sees the reset and not a coincidental match.
const RESCUE_SENTINELS = {
  vLat: 0.37, yawRateCur: 0.21, yawVis: 0.11, steerVis: 0.13, skidIntensity: 0.4, wheelLock: 0.3, towing: 0.6,
  boostOn: true, deploying: true, xOn: true, aeroX: 0.6, xArmed: true,
  wrongT: 1.5, wrongWay: true, offT: 2.25, offCut: true, wallT: 0.75, wasOnWall: true, rescueT: 3.5,
  kerbGripSm: 0.70076, vertLoad: -0.0804,
};

async function bootRace() {
  const g = await createGame({ pinCircuits: ["monza"] });
  await g.race("monza");
  return g;
}

test("gridUp and rescuePlayer leave every car field byte-identical (digest pinned on the pre-migration tip)", async () => {
  const g = await bootRace();
  try {
    const G = g.G;
    assert.ok(G.cars.length >= 20, "a full grid");
    const grid = digest(G);
    const p = G.player;
    p.x = 9;   // off the road
    Object.assign(p, RESCUE_SENTINELS);
    G.rescuePlayer(p);
    const rescue = digest(G);
    if (process.env.APEX_PRINT_DIGEST) console.log(JSON.stringify({ grid, rescue }));
    assert.equal(grid, DIGEST_GRID, "a car field after gridUp changed");
    assert.equal(rescue, DIGEST_RESCUE, "a car field after rescuePlayer changed");
  } finally { g.close(); }
});

// ── redFlag and episode (#6946 U1.2) ──────────────────────────────────────────────────────────────────────────────

// Captured on the pre-migration tip 059e6cff (U1.1 merged; APEX_PRINT_DIGEST=1). NEVER regenerate in a refactor.
// DIGEST_REDFLAG re-recorded for #7155 (wall and side-rub scrubs scale with PACE: an intended behaviour change, not a refactor; DIGEST_EPISODE unchanged).
// Red flag and episode re-recorded with grid/rescue for #7399 row 15 (gripSteerCapSm predeclare on every car).
// DIGEST_REDFLAG re-recorded for #7642 kerb-edge ramp (Bryce D1 A) changes pre-restart car state: the 90 s lap
// runs a different order, so survivors (energy, cuts) and the re-grid slot (s, CALLER _prevS) move; same key set,
// and the other 63 redFlag rows match the old build value for value. DIGEST_EPISODE unchanged.
// DIGEST_REDFLAG re-recorded for #7798 (clear-air lane homing during the 90 s lap before the restart). DIGEST_EPISODE unchanged.
// DIGEST_REDFLAG re-recorded after the AI corridor synchronized rival acceleration. Its 90 s Monza field now
// chooses passes from tick-start observations, changing the race state that reaches the flag. The reset contract
// itself and the shorter episode digest are unchanged.
// Merge of those two (train #8126 + #7798): both change the 90 s lap, so the hash is the combined field.
// DIGEST_REDFLAG and DIGEST_EPISODE re-recorded for #8139/#8147 (c.stintsAtFlag; see DIGEST_GRID).
// merged field set: c.stintsAtFlag (#8185) + tip (#7798/#8126); orchestrator-approved
// DIGEST_EPISODE unchanged.
// Re-recorded on the sync of #8151 (Bryce pick A, DOWNFORCE 1.3, c7334290176) onto f73f2079 (APEX_PRINT_DIGEST=1): the 90 s
// Monza field reaches the flag in a different state; DIGEST_EPISODE unchanged.
// Re-recorded for #8151 39a1c712 (no AI yield to a car alongside that queues on it): the 90 s Monza field moves; DIGEST_EPISODE unchanged.
// Merged on the sync of #8151 onto the tip (c.stintsAtFlag + DOWNFORCE 1.3 + the mutual-yield fix): DIGEST_REDFLAG re-recorded, DIGEST_EPISODE is the tip value (APEX_PRINT_DIGEST=1).
// Re-recorded for #8470 (Bryce pick A, c7393057657: pathK through linked fast esses + the lag-aware on-line test): Ascari
// is inside the 90 s Monza lap, so the field reaches the flag in a different state (APEX_PRINT_DIGEST=1); DIGEST_EPISODE unchanged.
// DIGEST_REDFLAG re-recorded for #7930 m11r3 (a pull-aside waits for a corridor plan scored for the current blocker):
// the 90 s Monza field reaches the flag in a different state (APEX_PRINT_DIGEST=1). DIGEST_GRID, DIGEST_RESCUE and DIGEST_EPISODE unchanged.
// DIGEST_REDFLAG and DIGEST_EPISODE re-recorded for #10446 F5 (see DIGEST_GRID): the three green-lap keys, and
// their stamped values once a car has crossed the line. DIGEST_REDFLAG again after reset() set neutralSeq = 0
// instead of ++ (replay determinism): the stamped _glSeq values change; DIGEST_EPISODE unchanged.
// DIGEST_REDFLAG re-recorded for #12433 (PR #12675): an AI car in a wake loses grip off its wings only (PlayerForces.wakeAeroGrip), not off its whole grip; clear air is bit-identical (DirtyAir.mul returns 1, the old expression runs), so the field moves only through cars inside a wake: the 90 s Monza field reaches the flag in a different state (APEX_PRINT_DIGEST=1). DIGEST_GRID, DIGEST_RESCUE and DIGEST_EPISODE unchanged.
// DIGEST_REDFLAG re-recorded for #13751 (PR #13752, orchestrator ruling c7861431659, APEX_PRINT_DIGEST=1 on the tip merge):
// curated-turn kerbs give Monza a new kerb pair, so the 90 s field reaches the flag in a different state. With
// TrackSurface.turnCorners forced to [] both old pins return exactly; same key set (6447 = 6447), and the 38 fields
// that move are red-flag survivors (energy, steerSm, prog/_prevS re-grid slot, _snap*, kCur). DIGEST_EPISODE unchanged.
// DIGEST_REDFLAG re-recorded for #13900 (PR #13919 at a4eb78b9, AI brake look-ahead shift; orchestrator pick A extended,
// PR comment 12:15Z, APEX_PRINT_DIGEST=1): samples take ss = (node0+i)*dsN, an ulp-level change that moves the 90 s Monza
// AI field (ai-vmax-stage-trace-vm moves with it). DIGEST_GRID, DIGEST_RESCUE and DIGEST_EPISODE unchanged.
// DIGEST_REDFLAG re-recorded for #14132 (PR #14294, APEX_PRINT_DIGEST=1), was 3a0f2e81…49c6: the grip split 22/1.3 -> 18.25/1.88
// changes corner speeds, so the 90 s Monza field reaches the flag in a different state. The other three digests are unchanged.
// Again for the #14132 AI retune: the on-line rule for a car that crossed the line, AI_WING_GRIP 0.08 and EASY 0.959 / 0.95.
// DIGEST_REDFLAG re-recorded for #14966 (APEX_PRINT_DIGEST=1): the AI traffic cap holds through X-mode, so the field the red flag
// stops differs (6b592957…94b8 before); grid, rescue and episode held.
// DIGEST_REDFLAG re-recorded for #15105 (APEX_PRINT_DIGEST=1): ERS and overtake no longer carry an AI car over its traffic cap
// (0d0dfcf8…17ea before); grid, rescue and episode held.
// DIGEST_REDFLAG re-recorded for #15214 (Bryce pick A on #7148, APEX_PRINT_DIGEST=1), was a300888a…a276: Math.sqrt for Math.hypot in
// the substep, a last-bit change. 244 of 6447 rows differ, none by more than 1.7e-8; grid, rescue and episode held.
// DIGEST_REDFLAG re-recorded for #15215 (Bryce pick A on #7148, APEX_PRINT_DIGEST=1), was 3925f5ec…2bed: the AI wing's top-speed cost (AiDrive.wingDrag)
// moves the 90 s Monza field the red flag stops; grid, rescue and episode held.
// DIGEST_REDFLAG and DIGEST_EPISODE re-recorded for #16378 (c.newEngine; see DIGEST_GRID).
// DIGEST_REDFLAG and DIGEST_EPISODE re-recorded for #16335 (team label colours; see DIGEST_GRID).
const DIGEST_REDFLAG = "117ff9379f8990814090829a8d5e12be73def49417b1479ec4dbbfc86db63a55";
// DIGEST_EPISODE re-recorded for #11753 (reset() starts the player on lap 1): setting G.player.lap back to 0 after the
// final reset reproduces the old value 8b3ac309…7a37 exactly, so player.lap is the only field that moved. Re-recorded
// again (reset() also sets player._recross and incidentInvalidLap true): setting both back to undefined reproduces 574d428f….
const DIGEST_EPISODE = "7c5fec170cb4391b6c1fdf2e04de98e8f1e9995f2e967747d6a249bdb5f4fdf4";

// Stamp a sentinel into every listed field a car HAS (a number 0.37, a boolean true, a car reference the next car),
// so the digest sees each reset and each survivor, not a coincidental match. Only existing keys: never add one.
function stamp(G, keys, which) {
  const cars = G.cars;
  for (const i of which) {
    const c = cars[i];
    for (const k of keys) {
      if (!(k in c)) continue;
      const v = c[k];
      if (typeof v === "boolean") c[k] = !v;
      else if (typeof v === "number" || v === undefined || v === null) c[k] = k === "passOf" || k === "passFailOf" || k === "_qOf" || k === "_trOf" || k === "_alPrev" ? cars[(i + 1) % cars.length] : 0.37;
    }
  }
}
// What redFlagRestart and clearRacingScratch write with a plain value, and what a red flag must leave alone.
const REDFLAG_STAMP = ["speed", "accSm", "corridorAccel", "vLat", "yawRateCur", "steerVis", "aiHead", "aiBias", "aiFam",
  "hYieldT", "laneClr", "gear", "rpm", "xOn", "aeroX", "xArmed", "towing", "wake", "wheelLock", "contactT", "wrongWay",
  "wrongT", "rescueT", "rescueLastT", "digEscHeld", "offT", "offCut", "wallT", "wasOnWall", "kerbGripSm", "kerbCueT",
  "brakeStab", "axEstSm", "stuckT", "letPassT", "passOf", "passT", "passCool", "holdOff", "defendSide", "passFailOf",
  "passFailT", "errT", "pressT", "zoneKey", "queueT", "_qOf", "trailT", "_trOf", "_trYT", "_trYS", "calmUntil", "calm",
  "sbsT", "atkOn", "atkWant", "runT", "_alPrev", "paceF", "yawVis", "rPrevYawVis",
  // survivors: same race
  "energy", "phaseRoll", "flatSpot", "errCount", "cutWarn", "cuts", "penalty", "hits", "wallHits", "brakeTF", "brakeTR",
  "skidIntensity", "boostOn", "deploying", "shiftT", "steerSm", "brakeHeat", "slipDeg"];
// What apex reset()'s per-car block and its old transient list wrote, plus fields neither touches.
const EPISODE_STAMP = ["gear", "rpm", "shiftT", "steerSm", "brakeHeat", "axEstSm", "corridorAccel", "slipDeg", "aiHead",
  "aiBias", "aiFam", "stuckT", "letPassT", "passOf", "passT", "passCool", "holdOff", "defendSide", "passFailOf",
  "passFailT", "errT", "pressT", "zoneKey", "deploying", "boostOn", "xOn", "aeroX", "xArmed", "wasOnThrottle",
  "vertLoad", "laneClr", "rank", "kCur", "wasArmed", "_vmaxNow", "accSm", "onKerb", "wheelLock", "brakeTF", "brakeTR",
  "brakeFade", "contactT", "_pushD", "offroad", "queueT", "_qOf", "trailT", "_trOf", "towing", "wake", "brakeStab",
  "flatSpot", "skidIntensity", "errCount", "collideT", "_alPrev", "kTurn", "stillT", "_coastHeld", "lastLap",
  "calm", "calmUntil", "sbsT", "runT", "paceF", "kerbGripSm", "hYieldT", "wrongT", "offT", "energy"];

test("redFlagRestart and __apex.reset() leave every car field byte-identical (digests pinned on the pre-migration tip)", async () => {
  const g = await bootRace();
  let redFlag, episode;
  try {
    const G = g.G, a = g.apex;
    g.step(60 * 90);   // a lap in: the field is racing
    assert.equal(G.state, "race");
    stamp(G, REDFLAG_STAMP, [1, 5, 9, 14]);
    assert.equal(a.redFlag().state, "count");
    redFlag = digest(G);
  } finally { g.close(); }
  const g2 = await bootRace();
  try {
    const a = g2.apex;
    a.reset(0, 0, 0, 42);
    g2.step(240);   // a 4 s episode
    stamp(g2.G, EPISODE_STAMP, [0, 3, 8, 15]);
    a.reset(0, 0, 0, 42);
    episode = digest(g2.G);
  } finally { g2.close(); }
  if (process.env.APEX_PRINT_DIGEST) console.log(JSON.stringify({ redFlag, episode }));
  assert.equal(redFlag, DIGEST_REDFLAG, "a car field after redFlagRestart changed");
  assert.equal(episode, DIGEST_EPISODE, "a car field after __apex.reset() changed");
});

// ── the table ─────────────────────────────────────────────────────────────────────────────────────────────────────

test("table: one row per key, a known lifetime, a why on every row, the ops newRace, rescue, redFlag and episode", () => {
  assert.ok(CF.RESETS.length >= 150, "gridUp, rescuePlayer, redFlagRestart and reset() reset ~165 fields");
  const keys = CF.RESETS.map((r) => r.key);
  assert.equal(new Set(keys).size, keys.length, "a key listed twice");
  assert.deepEqual([...CF.OPS], ["newRace", "rescue", "redFlag", "episode"]);
  for (const r of CF.RESETS) {
    assert.ok(CF.LIVES.includes(r.life), `${r.key}: unknown lifetime ${r.life}`);
    const ops = Object.keys(r.ops);
    assert.ok(ops.length > 0, `${r.key}: a row no op resets`);
    for (const op of ops) assert.ok(CF.OPS.includes(op), `${r.key}: op ${op} has no call site yet`);
    // Every row says why, so every 'keep' and every CALLER row does.
    assert.ok(typeof r.why === "string" && r.why.length > 10, `${r.key}: no why`);
  }
  assert.throws(() => CF.resetFor({}, "restart"), /unknown op/, "an op the table does not define is an error, not a no-op");
});

// pitPlan (#7930 m6): replan() mutates the object, gridUp replaces it. newRace is CALLER so
// resetFor does not invent a plan; rescue, redFlag and episode do not name the row.
test("pitPlan is one RESETS row: newRace is CALLER, the other ops leave it, DEEP still captures it", () => {
  const rows = CF.RESETS.filter((r) => r.key === "pitPlan");
  assert.equal(rows.length, 1, "pitPlan is classified once in RESETS");
  const r = rows[0];
  assert.equal(r.life, "race");
  assert.equal(r.ops.newRace, CF.CALLER, "newRace is CALLER: gridUp writes planFor() or null");
  for (const op of ["rescue", "redFlag", "episode"]) {
    assert.equal(Object.hasOwn(r.ops, op), false, `${op} keeps the same race's plan`);
  }
  assert.match(r.why, /CALLER/, "the why names the CALLER op");
  const lists = ["DEEP", "STATE", "STATIC", "RUNTIME", "KEEP_FORWARD", "POSE"];
  assert.deepEqual(lists.filter((k) => CF.SNAPSHOT[k].includes("pitPlan")), ["DEEP"],
    "SNAPSHOT.DEEP still captures pitPlan, and no other snapshot list does");
  const plan = { sentinel: true, lapsAt: [3], seq: ["medium", "hard"] };
  const o = { pitPlan: plan };
  for (const op of CF.OPS) {
    assert.equal(CF.resetFor(o, op), o);
    assert.equal(o.pitPlan, plan, `${op} left the plan object alone`);
  }
  assert.match(symbolSource("function gridUp("), /\bc\.pitPlan = /, "gridUp still writes the plan (the newRace CALLER)");
  assert.doesNotMatch(symbolSource("function rescuePlayer("), /\bc\.pitPlan\s*=/);
  assert.doesNotMatch(symbolSource("function redFlagRestart("), /\bc\.pitPlan\s*=/);
});

/** The JS literal the declare body writes for a table value. */
const lit = (v) => (v === undefined ? "undefined" : Object.is(v, Infinity) ? "Infinity" : JSON.stringify(v));

/** declareNewRace's named stores as [key, literal] pairs, in source order. */
function declared() {
  return [...CF.declareNewRace.toString().matchAll(/if \(!\("(\w+)" in c\)\) c\.(\w+) = ([^;]+);/g)].map((m) => {
    assert.equal(m[1], m[2], "a guard names one key and stores another");
    return [m[1], m[3]];
  });
}
const newRaceRows = () => CF.RESETS.filter((r) => Object.hasOwn(r.ops, "newRace") && r.ops.newRace !== CF.CALLER);

test("declareNewRace's named stores carry the table's newRace values, in table order", () => {
  const d = declared();
  assert.ok(d.length > 0);
  const want = new Map(newRaceRows().map((r) => [r.key, lit(r.ops.newRace)]));
  for (const [k, v] of d) assert.equal(v, want.get(k), `${k}: declareNewRace stores ${v}, the table says ${want.get(k)}`);
  const order = newRaceRows().map((r) => r.key).filter((k) => d.some(([dk]) => dk === k));
  assert.deepEqual(d.map(([k]) => k), order, "declareNewRace is out of table order");
});

test("declareNewRace declares exactly the newRace fields a freshly spawned car lacks (none silently skipped)", async () => {
  const spawned = [];
  const g = await createGame({ pinCircuits: ["monza"] });
  try {
    const CFl = g.ctx.CarFields, pre = CFl.predeclare;
    CFl.predeclare = (c) => { pre(c); spawned.push(new Set(Object.keys(c))); return c; };
    await g.race("monza");
    const fresh = spawned.slice(-g.G.cars.length);
    assert.ok(fresh.length >= 20, "makeCars spawned the field through predeclare");
    const lacking = newRaceRows().map((r) => r.key).filter((k) => fresh.some((keys) => !keys.has(k)));
    assert.deepEqual(declared().map(([k]) => k), lacking,
      "a newRace row a spawned car lacks must be in declareNewRace (resetFor's keyed loop only writes fields a car has), " +
      "and one it always has must not be (regenerate declareNewRace)");
  } finally { g.close(); }
});

/** A plain object with every table key stamped with a sentinel no row writes. */
function stamped() {
  const o = {};
  for (const r of CF.RESETS) o[r.key] = { sentinel: r.key };
  return o;
}

for (const op of ["newRace", "rescue", "redFlag", "episode"]) {
  test(`resetFor(${op}) resets exactly its rows to their declared values and leaves every other row alone`, () => {
    const o = stamped();
    assert.equal(CF.resetFor(o, op), o);
    for (const r of CF.RESETS) {
      const named = Object.hasOwn(r.ops, op) && r.ops[op] !== CF.CALLER;
      if (named) assert.ok(Object.is(o[r.key], r.ops[op]), `${r.key}: ${op} should write ${lit(r.ops[op])}, got ${lit(o[r.key])}`);
      else assert.deepEqual(o[r.key], { sentinel: r.key }, `${r.key}: ${op} does not name it (or it is a CALLER row), yet it changed`);
    }
    assert.deepEqual(Object.keys(o), CF.RESETS.map((r) => r.key), "resetFor added a key to an object that had them all");
  });
}

test("resetFor on a bare object: rescue, redFlag and episode add nothing, newRace adds its rows through named stores", () => {
  for (const op of ["rescue", "redFlag", "episode"])
    assert.deepEqual(Object.keys(CF.resetFor({}, op)), [], `${op} only writes fields a car already has`);
  const fresh = CF.resetFor({}, "newRace");
  assert.deepEqual(Object.keys(fresh), declared().map(([k]) => k), "newRace adds a missing field only through declareNewRace");
});

/** %HasFastProperties, compiled with natives syntax switched on for that one compile (car-fields-vm's helper). */
function nativeFast() {
  v8.setFlagsFromString("--allow-natives-syntax");
  let f = null;
  try { f = new Function("o", "return %HasFastProperties(o)"); } catch { f = null; }
  v8.setFlagsFromString("--no-allow-natives-syntax");
  assert.ok(f, "V8 natives syntax is unavailable on this Node: the fast-mode check would be vacuous");
  return f;
}

test("on a live car after the grid, resetFor adds no key and the car stays in fast mode (its own VM: it writes values)", async () => {
  const fast = nativeFast();
  const g = await bootRace();
  try {
    const CFl = g.ctx.CarFields;
    for (const c of g.G.cars) {
      const before = Object.keys(c).join();
      for (const op of ["newRace", "rescue", "redFlag", "episode"]) {
        CFl.resetFor(c, op);
        assert.equal(Object.keys(c).join(), before, `${c.code}: resetFor(${op}) changed the car's keys`);
      }
      assert.equal(fast(c), true, `${c.code} fell into dictionary mode`);
    }
  } finally { g.close(); }
});

test("gridUp and rescuePlayer each call resetFor once and no longer write the migrated fields inline", () => {
  const grid = symbolSource("function gridUp(");
  const rescue = symbolSource("function rescuePlayer(");
  assert.equal((grid.match(/CarFields\.resetFor\(c, "newRace"\)/g) || []).length, 1);
  assert.equal((rescue.match(/CarFields\.resetFor\(c, "rescue"\)/g) || []).length, 1);
  for (const [src, op, name] of [[grid, "newRace", "gridUp"], [rescue, "rescue", "rescuePlayer"]]) {
    for (const r of CF.RESETS) {
      if (!Object.hasOwn(r.ops, op) || r.ops[op] === CF.CALLER) continue;
      assert.doesNotMatch(src, new RegExp("\\bc\\." + r.key + " = "), `${name} still writes ${r.key} inline: it is a RESETS row`);
    }
  }
});

test("redFlagRestart and __apex.reset() each call resetFor once per car and write none of their rows inline", () => {
  const red = symbolSource("function redFlagRestart(");
  const APEX = readFileSync(new URL("../../js/agent/apex.js", import.meta.url), "utf8");
  const reset = fnSource(APEX, "  reset(frac, speed, x, seed) {");
  assert.equal((red.match(/CarFields\.resetFor\(c, "redFlag"\)/g) || []).length, 1);
  assert.equal((reset.match(/CarFields\.resetFor\(c, "episode"\)/g) || []).length, 1);
  for (const [src, op, name] of [[red, "redFlag", "redFlagRestart"], [reset, "episode", "__apex.reset"]]) {
    for (const r of CF.RESETS) {
      if (!Object.hasOwn(r.ops, op) || r.ops[op] === CF.CALLER) continue;
      assert.doesNotMatch(src, new RegExp("\\bc\\." + r.key + " = "), `${name} still writes ${r.key} inline: it is a RESETS row`);
    }
  }
  assert.doesNotMatch(symbolSource("function gridUp("), /clearRacingScratch/, "clearRacingScratch's fields are newRace rows");
});

test("js/agent/apex.js no longer declares EPISODE_TRANSIENTS (the episode op is the one list)", () => {
  const APEX = readFileSync(new URL("../../js/agent/apex.js", import.meta.url), "utf8");
  assert.doesNotMatch(APEX, /\bEPISODE_TRANSIENTS\b/);
});

test("the table's IDLE_RPM is PhysicsConsts.IDLE_RPM", async () => {
  const g = await createGame({ pinCircuits: ["monza"] });
  try {
    const want = g.ctx.PhysicsConsts.IDLE_RPM;
    for (const op of ["redFlag", "episode"]) assert.equal(CF.RESETS.find((r) => r.key === "rpm").ops[op], want, op);
  } finally { g.close(); }
});

test("SimState reads its car-state lists from CarFields.SNAPSHOT, not a second copy", async () => {
  const g = await bootRace();
  try {
    const SS = g.ctx.SimState, S = g.ctx.CarFields.SNAPSHOT;
    assert.ok(SS, "SimState is loaded once a race is built");
    assert.equal(SS.DEEP, S.DEEP);
    assert.equal(SS.STATE, S.STATE);
    assert.equal(SS.KEEP_FORWARD, S.KEEP_FORWARD);
    assert.deepEqual([...SS.STATIC], [...S.STATIC]);
    assert.deepEqual([...SS.RUNTIME], [...S.RUNTIME]);
  } finally { g.close(); }
});

// ── #7732 member 1: a manual-gearbox rescue lands in the gear of its speed ────────────────────────────────────────
// rescuePlayer drops the car to 16 m/s (pace-scaled). The gear row's rescue column is CALLER: in a manual gearbox
// the rescue writes naturalGear(speed), so the car is not left in 6th with gearMult 0 until the player downshifts.
test("a manual-gearbox rescue sets the gear of its speed, and the car drives away under throttle", async () => {
  const g = await createGame({ pinCircuits: ["monza"], storage: { manual: true, steerMode: "keys" } });
  try {
    await g.race("monza");
    const G = g.G, p = G.player, PC = g.ctx.PhysicsConsts;
    assert.equal(G.recordControls().gearsManual, true, "the VM drives a manual gearbox");
    assert.equal(CF.RESETS.find((r) => r.key === "gear").ops.rescue, CF.CALLER, "the gear row's rescue column is CALLER");
    g.apex.jump(0.3, 70, 0);
    p.gear = 6; p.x = 9;
    G.rescuePlayer(p);
    let want = PC.GEARS;
    for (let k = 1; k <= PC.GEARS; k++) if (p.speed <= G.vTop() * PC.GEAR_TOP[k - 1] + 0.01) { want = k; break; }
    assert.ok(want < 6, `16 m/s sits below 6th (natural gear ${want})`);
    assert.equal(p.gear, want, "gear === naturalGear(speed) after the rescue (base: 6)");
    const v0 = p.speed;
    g.apex.setInput({ steer: 0, throttle: true });
    g.apex.step(1 / 60, 30);
    assert.ok(p.speed > v0 + 1, `thrust after the rescue: ${v0.toFixed(2)} → ${p.speed.toFixed(2)} m/s`);
  } finally { g.apex.clearInput(); g.close(); }
});

// ── #14644: vertLoad and kerb grip must not survive rescue or a red-flag restart ───────────────────────────────────
test("#14644 vertLoad is undefined after rescuePlayer and after redFlagRestart", async () => {
  const g = await bootRace();
  try {
    const G = g.G, p = G.player, a = g.apex;
    p.vertLoad = -0.0804;
    p.x = 9;
    G.rescuePlayer(p);
    assert.equal(p.vertLoad, undefined, "rescue clears vertLoad for a fresh road sample");
    g.step(120);   // clear the grid; a long lap can retire the player and skip the re-grid loop
    assert.equal(p.retired, false, "player still racing for red-flag contract");
    p.vertLoad = -0.0804;
    assert.equal(a.redFlag().state, "count");
    assert.equal(p.vertLoad, undefined, "red flag clears vertLoad for a fresh road sample");
  } finally { g.close(); }
});

test("#14644 kerbGripSm is 1 on the recover frame after rescuePlayer", async () => {
  const g = await bootRace();
  try {
    const G = g.G, p = G.player;
    p.kerbGripSm = 0.70076;
    p.x = 9;
    G.rescuePlayer(p);
    assert.equal(p.kerbGripSm, 1, "rescue clears smoothed kerb grip before tarmac");
  } finally { g.close(); }
});
