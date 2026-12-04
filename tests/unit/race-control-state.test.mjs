/* race-control-state.test.mjs — race control's state is ONE object (#7397 P3,
 * #7931 member 1): `st = blankState()` in js/race/race-control.js, reset() is a
 * fresh blank, snapshot()/load() copy it whole. The four closure lets reset()
 * leaves alone are named here and in sim-state-coverage.test.mjs. Pure VM. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import * as espree from "espree";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SRC = readFileSync(join(ROOT, "js/race/race-control.js"), "utf8");

function load() {
  const ctx = withM4(vm.createContext({ Math, JSON, Object, Array, String, Number, isNaN, isFinite, console,
    DebrisWorld: { active: () => false, hazards: () => null } }));
  seedLog(ctx);
  vm.runInContext(SRC, ctx, { filename: absSrc("js/race/race-control.js") });
  return vm.runInContext("RaceControl", ctx);
}
function makeCtx() {
  const saved = new Map([["caution", true]]);
  return { state: "race", ranked: [{ lap: 3 }], raceT: 10,
    netPlay: { active: () => false, ownsRaceControl: () => true, reportCaution() {} },
    store: { get: (k, d) => (saved.has(k) ? saved.get(k) : d), set: (k, v) => saved.set(k, v) } };
}
// A value unlike the blank one for every field, nested objects included.
function dirty(blank) {
  const out = {};
  for (const [k, v] of Object.entries(blank)) {
    if (k === "caution") out[k] = { level: 3, sector: 2, frac: 0.5, total: 4, sectors: [1, 2, 1], sinceT: 12.5, cause: "SAFETY CAR", phase: "x" };
    else if (k === "stopPic") out[k] = { level: 1, sector: 0, frac: 0.25, cause: "YELLOW", n: 1 };
    else if (typeof v === "number") out[k] = 7;
    else if (typeof v === "boolean") out[k] = !v;
    else if (typeof v === "string") out[k] = "dirty";
    else if (v === null) out[k] = 5;
    else throw new Error("unclassified field " + k);
  }
  return out;
}
const plain = (v) => JSON.parse(JSON.stringify(v));

test("the state object names every field reset() clears, and only those", () => {
  const RC = load();
  assert.deepEqual(Object.keys(RC.blankState()).sort(), [
    "capHoldLevel", "capHoldT", "caution", "flagAgeT", "flagPeak", "held", "heldCause", "holdOwned",
    "lowGripNoted", "otHoldLap", "queryT", "replayOwned", "restartWanted", "scriptCause", "scriptHeld",
    "sent", "stopOwned", "stopPic", "stopQueryT", "stormAtStart", "stormLastT", "stormSince", "wxHeld", "wxR"]);
  assert.notEqual(RC.blankState(), RC.blankState(), "a fresh object each call");
  assert.notEqual(RC.blankState().caution, RC.blankState().caution);
});

test("createControl keeps exactly four closure lets outside the state object", () => {
  const ast = espree.parse(SRC, { ecmaVersion: 2022 });
  let fn = null;
  (function find(n) {
    if (!n || typeof n !== "object" || fn) return;
    if (n.type === "FunctionDeclaration" && n.id && n.id.name === "createControl") { fn = n; return; }
    for (const v of Object.values(n)) Array.isArray(v) ? v.forEach(find) : find(v);
  })(ast);
  const lets = [];
  (function walk(n) {
    if (!n || typeof n !== "object") return;
    if (n.type === "VariableDeclaration" && n.kind === "let") for (const d of n.declarations) lets.push(d.id.name);
    if (/Function/.test(n.type) && n !== fn) return;   // a nested function's own lets are its locals
    for (const v of Object.values(n)) Array.isArray(v) ? v.forEach(walk) : walk(v);
  })(fn);
  // enabled: the player's CAUTIONS setting (the store), kept across a reset.
  // _s8Done: the once-per-display-frame stamp. gripWin/gripMemo: stepGrip's per-step memo.
  assert.deepEqual(lets.sort(), ["_s8Done", "enabled", "gripMemo", "gripWin", "st"]);
});

test("dirty every field, reset: the state equals a fresh machine's", () => {
  const RC = load();
  const rc = RC.create(makeCtx());
  const fresh = plain(RC.create(makeCtx()).snapshot());
  assert.deepEqual(plain(rc.snapshot()), fresh);
  const d = dirty(RC.blankState());
  assert.equal(rc.load(d), true);
  assert.deepEqual(plain(rc.snapshot()), d, "load() takes every field");
  assert.equal(rc.level, 3); assert.equal(rc.restartQueued, true);
  rc.reset();
  assert.deepEqual(plain(rc.snapshot()), fresh);
  assert.equal(rc.level, 0); assert.equal(rc.restartQueued, false);
  assert.equal(rc.enabled, true, "the CAUTIONS setting is not race state");
});

test("snapshot() and load() copy: neither aliases the live state", () => {
  const RC = load();
  const rc = RC.create(makeCtx());
  rc.apply({ level: 2, sector: -1, total: 3, sectors: [1, 1, 1], sinceT: 4, cause: "VSC" });
  const snap = rc.snapshot();
  snap.caution.level = 0; snap.caution.sectors[0] = 9;
  assert.equal(rc.level, 2);
  assert.deepEqual(rc.info().sectors, [1, 1, 1]);
  const src = rc.snapshot();
  rc.reset();
  assert.equal(rc.load(src), true);
  src.caution.level = 0;
  assert.equal(rc.level, 2, "load() took a copy");
  assert.equal(rc.load(src), true, "a snapshot loads twice");
  assert.equal(rc.level, 0);
});

test("a round trip restores the flag the HUD reads", () => {
  const RC = load();
  const rc = RC.create(makeCtx());
  rc.apply({ level: 3, sector: -1, total: 5, sectors: [2, 2, 1], sinceT: 8, cause: "SAFETY CAR", phase: "" });
  rc.hold(2, "SCRIPT");
  const info = plain(rc.info());
  const snap = rc.snapshot();
  rc.reset();
  assert.equal(rc.info().level, 0);
  rc.load(snap);
  assert.deepEqual(plain(rc.info()), info);
});

test("load() refuses what is not a race-control state", () => {
  const RC = load();
  const rc = RC.create(makeCtx());
  rc.apply({ level: 1, sector: 1 });
  for (const bad of [null, undefined, 3, "x", {}, { level: 2 }]) assert.equal(rc.load(bad), false);
  assert.equal(rc.level, 1, "a refused load leaves the state alone");
  // A snapshot missing fields (an older shape) fills them from a blank state.
  assert.equal(rc.load({ caution: { level: 2, sector: -1, frac: 0, total: 0, sectors: [0, 0, 0], sinceT: 0, cause: "VSC", phase: "" } }), true);
  assert.equal(rc.level, 2);
  assert.equal(rc.snapshot().otHoldLap, null);
});
