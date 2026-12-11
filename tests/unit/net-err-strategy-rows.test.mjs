/* net-err-strategy-rows.test.mjs — #7929 PR D (members 4 and 5 of #7395).
 *
 * m4: every typed js/net failure is built by NetBytes.ERR. A hand-built
 *     `ok: false` literal outside bytes.js is counted and ratcheted at zero, and
 *     every code ERR is called with is a NetBytes.CODE member.
 * m5: the STRATEGY payload's ranges, enums and nested validators are NetWire
 *     rows (NetWire.STRATEGY); StrategyWire keeps encode + apply. The round trip
 *     is pinned with out-of-range and malformed payloads, and the encoded bytes
 *     of a fixed car are pinned so the wire stays byte-identical.
 *
 * Run: node --test tests/unit/net-err-strategy-rows.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const NET = path.join(ROOT, "js/net");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const load = (rel, name) => eval(read(rel) + ";" + name);
globalThis.M4 = load("js/core/mat4.js", "M4");
globalThis.NetBytes = load("js/net/bytes.js", "NetBytes");
globalThis.NetWire = load("js/net/wire-schema.js", "NetWire");
const StrategyWire = load("js/net/strategy-wire.js", "StrategyWire");
const { NetBytes, NetWire } = globalThis;

// Line comments and block comments out; strings kept (the literal is code, not text).
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const netFiles = () => fs.readdirSync(NET).filter((f) => f.endsWith(".js")).map((f) => "js/net/" + f);

// The ratchet: hand-built typed failures outside the builder. Lower only.
const OK_FALSE_LITERALS_MAX = 0;

test("m4: no js/net file hand-builds { ok: false } outside NetBytes.ERR", () => {
  const hits = [];
  for (const rel of netFiles()) {
    if (rel === "js/net/bytes.js") continue;
    code(read(rel)).split("\n").forEach((line, i) => { if (/\bok:\s*false\b/.test(line)) hits.push(`${rel}:${i + 1}`); });
  }
  assert.ok(hits.length <= OK_FALSE_LITERALS_MAX,
    `${hits.length} hand-built ok:false literal(s) (max ${OK_FALSE_LITERALS_MAX}); use NetBytes.ERR(NetBytes.CODE.X, message):\n  ${hits.join("\n  ")}`);
});

test("m4: every NetBytes.CODE.X a js/net file names exists", () => {
  const missing = [];
  for (const rel of netFiles()) {
    for (const m of code(read(rel)).matchAll(/NetBytes\.CODE\.([A-Z_]+)/g)) {
      if (!Object.prototype.hasOwnProperty.call(NetBytes.CODE, m[1])) missing.push(`${rel}: ${m[1]}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("m4: ERR keeps the literal shapes it replaced", () => {
  assert.deepStrictEqual(NetBytes.ERR(NetBytes.CODE.EMPTY), { ok: false, error: "empty" });
  assert.ok(!("message" in NetBytes.ERR(NetBytes.CODE.CLOSED)), "no message key when none is given");
  assert.deepStrictEqual(NetBytes.ERR(NetBytes.CODE.CANCELLED, ""), { ok: false, error: "cancelled", message: "" });
  assert.deepStrictEqual(NetBytes.ERR(NetBytes.CODE.CLOSED, undefined, { why: "x" }), { ok: false, error: "closed", why: "x" });
  assert.deepStrictEqual(Object.keys(NetBytes.ERR(NetBytes.CODE.BUILD_MISMATCH, "m", { mine: 1, theirs: 2 })),
    ["ok", "error", "message", "mine", "theirs"]);
  const values = Object.values(NetBytes.CODE);
  assert.equal(new Set(values).size, values.length, "CODE values are unique");
});

// ---- m5 ------------------------------------------------------------------
const wire = StrategyWire.create();
const stint = (code, lap0, lap1) => ({ code, id: "set-" + code + lap0, colour: [0.9, 0.1, 0.1], lap0, lap1 });
function car() {
  return {
    tyreWear: 0.4, tyreWearF: 0.5, tyreWearR: 0.3, tyreTs: 95, tyreTb: 110, tyreGrain: 0.1, tyreBlister: 0,
    tyreLap0: 3, tyreStints: 1, pitStops: 1, pitT: 0, tyreLapAdj: 0.2, pitWorked: 0, pitOutT: 0,
    tread: 0, pitState: "none", pitArmed: false, pitFitted: false, tyreClass: "medium",
    compoundShortAtFinish: null, tyrePhysicalOffset: 0.05,
    tyre: { id: "med-1", code: "M", life: 1, tread: 0, off: 0, colour: [1, 1, 0], mods: { speed: 1, grip: 9 } },
    pitNext: null, tyreLog: [stint("S", 0, 3), stint("M", 3, null)],
  };
}

test("m5: NetWire declares the strategy rows; StrategyWire keeps no copy", () => {
  const S = NetWire.STRATEGY;
  assert.ok(Object.isFrozen(S) && Object.isFrozen(S.FIELDS) && Object.isFrozen(S.FIELDS.tyreWear));
  assert.equal(S.STINT_MAX, 256);
  assert.deepEqual([...S.COMPOUNDS], ["S", "M", "H", "I", "W"]);
  assert.deepEqual([...S.TYRE_CLASSES], ["soft", "medium", "hard", "inter", "wet"]);
  const src = code(read("js/net/strategy-wire.js"));
  assert.doesNotMatch(src, /Math\.max\([^)]*Math\.min/, "clamps go through M4.clamp");
  assert.doesNotMatch(src, /"soft", "medium"/, "the tyre-class list is NetWire's");
  assert.doesNotMatch(src, /tyreWear:\s*\[/, "the field ranges are NetWire's");
});

test("m5: the encoded strategy state is byte-identical to the pre-move codec", () => {
  const d = wire.strategyState(car(), 7, "monza", false);
  // Recorded from strategy-wire.js at 621c9795 (before the rows moved).
  assert.equal(JSON.stringify(d), '{"version":1,"physics":"2026-09-coherence-1","wire":7,"track":"monza","fields":{"tyreWear":0.4,"tyreWearF":0.5,"tyreWearR":0.3,"tyreTs":95,"tyreTb":110,"tyreGrain":0.1,"tyreBlister":0,"tyreLap0":3,"tyreStints":1,"pitStops":1,"pitT":0,"tyreLapAdj":0.2,"pitWorked":0,"pitOutT":0},"tread":0,"pitState":"none","pitArmed":false,"pitFitted":false,"tyreClass":"medium","compoundShortAtFinish":null,"tyrePhysicalOffset":0.05,"tyre":{"id":"med-1","code":"M","life":1,"tread":0,"off":0,"colour":[1,1,0],"mods":{"speed":1}},"pitNext":null,"tyreLog":[{"code":"S","id":"set-S0","colour":[0.9,0.1,0.1],"lap0":0,"lap1":3},{"code":"M","id":"set-M3","colour":[0.9,0.1,0.1],"lap0":3,"lap1":null}]}');
});

test("m5: round trip applies a clean state and clamps out-of-range scalars", () => {
  const src = car();
  const d = wire.strategyState(src, 1, "monza", false);
  d.fields.tyreWear = 9; d.fields.pitT = -4; d.tyreClass = "hard";
  const dst = { tread: 2 };
  assert.equal(wire.applyStrategy(dst, d), true);
  assert.equal(dst.tyreWear, 3, "clamped to the row's hi");
  assert.equal(dst.pitT, 0, "clamped to the row's lo");
  assert.equal(dst.tyreTs, 95);
  assert.equal(dst.tyreClass, "hard");
  assert.equal(dst.tyre.id, "med-1");
  assert.equal(dst.tread, 0);
  assert.equal(dst.tyreLog.length, 2);
  // An unknown pit state is ignored, not adopted.
  const d2 = wire.strategyState(src, 1, "monza", true);
  d2.pitState = "teleport";
  const keep = { pitState: "lane" };
  assert.equal(wire.applyStrategy(keep, d2), true);
  assert.equal(keep.pitState, "lane");
  // Out-of-range offsets clamp on encode.
  assert.equal(wire.strategyState({ ...src, tyrePhysicalOffset: 5000 }, 1, "m", true).tyrePhysicalOffset, 1000);
});

test("m5: malformed extensions are refused before any mutation", () => {
  const base = () => wire.strategyState(car(), 1, "monza", false);
  const bad = [
    (d) => { d.tyreClass = "slick"; },
    (d) => { d.pitFitted = "yes"; },
    (d) => { d.pitNext = { id: 5 }; },
    (d) => { d.tyreLog = [{ code: "Z", id: "x", lap0: 0, lap1: null }]; },
    (d) => { d.tyreLog = Array.from({ length: 257 }, () => stint("S", 0, 1)); },
    (d) => { d.compoundShortAtFinish = 1; },
    (d) => { d.tyrePhysicalOffset = 1001; },
    (d) => { d.tyrePhysicalOffset = NaN; },
    (d) => { d.version = 2; },
    (d) => { delete d.fields; },
    // G223 (#10994): a truthy non-object fields and an invalid non-null tyre are
    // refused up front, not half-applied (pit state with no fields, tread fallback).
    (d) => { d.fields = 1; },
    (d) => { d.fields = "x"; },
    (d) => { d.tyre = { id: 5 }; },
    (d) => { d.tyre = "soft"; },
  ];
  bad.forEach((mutate, i) => {
    const d = base();
    mutate(d);
    const dst = { tyreWear: 1.5, tread: 2 };
    assert.equal(wire.applyStrategy(dst, d), false, `case ${i} is refused`);
    assert.deepEqual(dst, { tyreWear: 1.5, tread: 2 }, `case ${i} mutated nothing`);
  });
});

test("m5: nested validators bound tyre sets and stints", () => {
  const S = NetWire.STRATEGY;
  assert.equal(S.tyre({ id: "x", tread: 3, life: 1 }), null);
  assert.equal(S.tyre({ id: "x", tread: 0, life: 2 }), null);
  const t = S.tyre({ id: "y".repeat(80), tread: 1, life: 1, off: 1, colour: [2, -1, NaN], mods: { speed: 9, braking: 0 } });
  assert.equal(t.id.length, 64);
  assert.equal(t.off, 0.2);
  assert.deepEqual(t.colour, [1, 0, 0.5]);
  assert.deepEqual(t.mods, { speed: 1.5, braking: 0.5 });
  assert.equal(S.log([{ code: "S", id: "a", lap0: 2000, lap1: null }]), null);
  assert.equal(S.tyreClass("wet"), "wet");
  assert.equal(S.tyreClass("slick"), null);
});
