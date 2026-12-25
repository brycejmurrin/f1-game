/* livery-sanitiser-pin.test.mjs — #7052 (gardener js/ui 1, #6548 item 7).
 * Two copies of cleanLivery guarded the same hostile input: SettingsExport's
 * (garage file import, strict enum) and ShareCode's (pasted APXL code, lax).
 * Bryce chose the stricter one (7b). This table runs the SAME inputs through both
 * doors: the file door (SettingsExport.garageValue) and the code door
 * (ShareCode.encode livery). After the re-point they must agree on every row.
 * Run: node --test tests/unit/livery-sanitiser-pin.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { loadJs } from "../../tools/lib/game-vm.cjs";
import { makeStorageFaults } from "../helpers/storage-faults.mjs";
import { seedStore } from "../helpers/seed-store.mjs";

const run = (ctx, rel) => loadJs(ctx, rel);
const j = (v) => JSON.parse(JSON.stringify(v));

function boot() {
  const sb = {
    Math, Object, Array, Number, JSON, Map, Set, Date, String, Blob, TextEncoder, TextDecoder, Uint8Array, btoa, atob, URL,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    module: { exports: {} },
    location: { origin: "https://x.test", pathname: "/", href: "https://x.test/", hash: "" },
    history: { state: null, replaceState() {} },
    Teams: { LIST: [{ id: "ferrari" }], liveryEnumOk: (k, v) => (k === "finish" ? ["matte", "gloss"].includes(v) : !(v in Object.prototype)) },
    Liveries: { FIELDS: new Array(40).fill(0) },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  ensureM4(ctx);
  run(ctx, "js/ui/settings-export.js");
  run(ctx, "js/ui/share-code.js");
  const SE = vm.runInContext("SettingsExport", ctx);
  const SC = sb.module.exports;
  const viaFile = (l) => { const r = SE.garageValue("livery.custom.ferrari", [l]); return r && r[0] ? j(r[0]) : null; };
  const viaCode = (l) => { const e = SC.encode("livery", { team: "ferrari", id: "mine", livery: l }); return e.ok ? j(SC.decode(e.code).livery) : null; };
  return { viaFile, viaCode };
}
const base = { id: "mine", c1: [1, 0, 0], c2: [0, 0, 1] };
const ROWS = [
  ["clean livery", { ...base, name: "N", finish: "matte" }],
  ["colour clamp 1e9/-5", { ...base, c1: [1e9, -5, 3] }],
  ["bad enum string", { ...base, finish: "constructor" }],
  ["unknown pill value", { ...base, finish: "chrome" }],
  ["over-64 id", { ...base, id: "x".repeat(65) }],
  ["64-char id", { ...base, id: "x".repeat(64) }],
  ["proto key", JSON.parse('{"id":"mine","c1":[1,0,0],"c2":[0,0,1],"__proto__":[1,1,1]}')],
  ["non-finite colour", { ...base, c1: [NaN, 0, 0] }],
  ["array", [base]],
];
for (const [label, livery] of ROWS) {
  test(`both doors agree: ${label}`, () => {
    const { viaFile, viaCode } = boot();
    assert.deepEqual(viaCode(livery), viaFile(livery));
  });
}
test("strict enum: an unknown pill is dropped through both doors", () => {
  const { viaFile, viaCode } = boot();
  const l = { ...base, finish: "chrome" };
  assert.equal("finish" in viaFile(l), false);
  assert.equal("finish" in viaCode(l), false);
});
test("clamps 1e9 / -5 to the unit cube; an over-64 id is refused", () => {
  const { viaFile, viaCode } = boot();
  const l = { ...base, c1: [1e9, -5, 3] };
  assert.deepEqual(viaFile(l).c1, [1, 0, 1]);
  assert.deepEqual(viaCode(l).c1, [1, 0, 1]);
  assert.equal(viaFile({ ...base, id: "x".repeat(65) }), null);
  assert.equal(viaCode({ ...base, id: "x".repeat(65) }), null);
});

test("saveLiveryId keeps a plain livery pick for the session when setItem throws (#14983)", () => {
  const { storage: localStorage, set: setStorageFaults } = makeStorageFaults();
  setStorageFaults({ write: true });
  const sb = {
    Math, Object, Array, Number, JSON, Map, Set, Date, String, console,
    localStorage, window: null,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    Teams: { LIST: [{ id: "mclaren", color: [1, 0.5, 0], color2: [0, 0, 0] }] },
    Liveries: { forTeam: (t) => [{ id: "default", c1: t.color, c2: t.color2 }], migratePaint: (l) => l, FIELDS: ["c1", "c2"], UNIVERSAL: [], BY_TEAM: {} },
    SettingsExport: undefined,
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  seedStore(ctx);
  run(ctx, "js/car/custom-liveries.js");
  const api = vm.runInContext("CustomLiveries.create({ store: GameStore.store })", ctx);
  assert.equal(api.saveLiveryId("mclaren", "team_alt"), true);
  assert.equal(api.getLiveryId("mclaren"), "team_alt");
});

test("getCustomLiveries sanitises hostile stored rows on read (#14983)", () => {
  const disk = { rev: 0,
    get(k, d) {
      if (k === "livery.custom.mclaren") {
        return [
          { id: "good", name: "OK", c1: [1, 0, 0], c2: [0, 0, 1], finish: "matte" },
          { id: "bad_finish", name: "Bad", c1: [1, 0, 0], c2: [0, 0, 1], finish: 7 },
          { id: "bad_c2", name: "Bad2", c1: [1, 0, 0], c2: "not-an-array" },
        ];
      }
      return d;
    },
    set() { return true; },
    write() { return { ok: true, durable: true }; },
  };
  const sb = {
    Math, Object, Array, Number, JSON, Map, Set, Date, String,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    Teams: { LIST: [{ id: "mclaren", color: [1, 0.5, 0], color2: [0, 0, 0] }],
      liveryEnumOk: (k, v) => (k === "finish" ? ["matte", "gloss"].includes(v) : !(v in Object.prototype)) },
    Liveries: { forTeam: (t) => [{ id: "default", c1: t.color, c2: t.color2 }], migratePaint: (l) => l, FIELDS: new Array(40).fill(0), UNIVERSAL: [], BY_TEAM: {} },
  };
  sb.disk = disk;
  const ctx = vm.createContext(sb);
  ensureM4(ctx);
  run(ctx, "js/ui/settings-export.js");
  run(ctx, "js/car/custom-liveries.js");
  const api = vm.runInContext("CustomLiveries.create({ store: disk })", ctx);
  const rows = api.getCustomLiveries("mclaren");
  assert.equal(rows.length, 2, "wrong-typed finish and c2 rows are repaired or dropped");
  assert.equal(rows[0].id, "good");
  assert.equal(rows[0].finish, "matte");
  assert.deepEqual(rows[1].c2, [0, 0, 1]);
  assert.equal("finish" in rows[1], false, "a numeric finish is stripped like import sanitisation");
  assert.doesNotThrow(() => api.getLiveries({ id: "mclaren", color: [1, 0.5, 0], color2: [0, 0, 0] }));
});
