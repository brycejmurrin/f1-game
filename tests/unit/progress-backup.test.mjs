// progress-backup.test.mjs — #5992: the `progress` section of the SAVES & DATA settings file
// (js/ui/progress-backup.js). Season setup, circuit mastery, ghosts, onboarding marks and the
// player's own circuits were in no export. Each round-trips device A → JSON → device B, and an
// import onto a device that already has progress MERGES instead of overwriting it.
// Run: node --test tests/unit/progress-backup.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { bootEditor, design, ellipse } from "../helpers/editor-vm.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { read } from "../helpers/root.mjs";

/** One device: the real GameStore over its own localStorage, plus ProgressBackup. */
function device(disk = {}, globals = {}, { loadMastery = true, acceptWrite } = {}) {
  const map = new Map(Object.entries(disk).map(([k, v]) => ["apex26." + k, JSON.stringify(v)]));
  const sb = {
    Math, Object, Array, Number, JSON, Map, Set, Date, String, setTimeout: () => 0, clearTimeout() {},
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    localStorage: {
      get length() { return map.size; },
      key(i) { return Array.from(map.keys())[i]; },
      getItem(k) { const v = map.get(k); return v === undefined ? null : v; },
      setItem(k, v) {
        if (acceptWrite && !acceptWrite(k)) throw new Error("storage refused the write");
        map.set(k, String(v));
      },
      removeItem(k) { map.delete(k); },
    },
  };
  sb.window = sb;
  Object.assign(sb, globals);
  const ctx = vm.createContext(sb);
  seedSaveMigrate(ctx);
  vm.runInContext(read("js/core/store.js"), ctx, { filename: absSrc("js/core/store.js") });
  if (loadMastery) vm.runInContext(read("js/race/mastery-store.js"), ctx, { filename: absSrc("js/race/mastery-store.js") });
  ensureM4(ctx);
  vm.runInContext(read("js/ui/progress-backup.js").replace(/^const\b/m, "var"), ctx, { filename: absSrc("js/ui/progress-backup.js") });
  vm.runInContext(read("js/car/ghost-share.js").replace(/^const GhostShare\b/m, "var GhostShare"), ctx, { filename: absSrc("js/car/ghost-share.js") });
  const GameStore = vm.runInContext("GameStore", ctx);
  const disk1 = (k) => { const v = map.get("apex26." + k); return v === undefined ? undefined : JSON.parse(v); };
  const P = ctx.ProgressBackup, plain = (v) => JSON.parse(JSON.stringify(v));   // results cross the VM realm
  return { P: { collect: () => plain(P.collect()), apply: (bag) => plain(P.apply(bag)), ghostOk: P.ghostOk }, GameStore, disk: disk1, ctx };
}
const viaFile = (bag) => JSON.parse(JSON.stringify(bag));

function trace(time, n = 10) {
  const t = [], s = [], x = [];
  // At most 5 km, so the average speed is a car's; x is padded so an entry keeps the JSON size of a 50 m step.
  const step = Math.min(50, 5000 / (n - 1));
  for (let i = 0; i < n; i++) {
    t.push(+(time * i / (n - 1)).toFixed(3)); s.push(Math.floor(i * step));
    x.push(+("0.5" + "1".repeat(String(i * 50).length - String(s[i]).length)));
  }
  return { time, t, s, x, _used: 1 };
}
const SEASON = { v: 1, rounds: ["bahrain", "jeddah", "monza"], laps: 5, sprint: false, quali: true };
const MASTERY = { version: 1, entries: [{ key: "monza:lap:all", best: 81.2, completed: 3 }, { key: "spa:brake:all", best: 42, completed: 1 }] };

test("every progress kind round-trips onto an empty device", () => {
  const a = device({ seasonCfg: SEASON, circuitMastery: MASTERY, "ghost.v1": { monza: trace(82), "v2:spa:x": trace(104) },
    onboarded: 13, onboardRaces: 2, pitTaught: 1 });
  const file = viaFile(a.P.collect());
  assert.deepEqual(Object.keys(file).sort(), ["circuitMastery", "ghosts", "onboardRaces", "onboarded", "pitTaught", "seasonCfg"]);
  const b = device();
  const r = b.P.apply(file);
  assert.deepEqual(r, { applied: 6, skipped: 0, rejected: 0, failed: 0 });
  assert.deepEqual(b.disk("seasonCfg"), SEASON, "season setup");
  assert.deepEqual(b.disk("circuitMastery"), MASTERY, "circuit mastery");
  assert.deepEqual(Object.keys(b.disk("ghost.v1")).sort(), ["monza", "v2:spa:x"], "ghosts");
  assert.equal(b.disk("ghost.v1").monza.time, 82);
  assert.equal(b.disk("onboarded"), 13); assert.equal(b.disk("onboardRaces"), 2); assert.equal(b.disk("pitTaught"), 1);
  assert.deepEqual(viaFile(b.P.collect()), file, "and B exports what A did");
});

test("a current Monza Time Trial ghost survives Settings backup and restore", () => {
  // Captured from Ghost.context() after starting a default Monza Time Trial in the game VM.
  const id = 'v2:monza:{"car":["mclaren",0.9674,{"accel":0.991,"braking":1.3712223189515544,"cornering":1.6517649787938937,"speed":0.9895},'
    + '0.8148148148148147,0.7826086956521737,0.5714285714285714,0,0.56,0],"circuit":"monza",'
    + '"controls":{"aero":"manual","autoThrottle":false,"gearsManual":false,"steerMode":"buttons"},"difficulty":"hard","layout":[2,1444,5777.579011126656],'
    + '"physics":"2026-11-signed-road-gravity-1","tod":"day","tune":[0.8396192830323017,0,0.94,1.15,0,2.111111111111111,0.35,55,4.2,1,0.58,0],'
    + '"tyreWear":"off","weather":"dry","weatherPlan":null,"wind":"off"}';
  const lap = trace(86);
  const a = device({ "ghost.v1": { [id]: lap } });
  const file = viaFile(a.P.collect());
  assert.deepEqual(file.ghosts, { [id]: lap });
  const b = device();
  assert.deepEqual(b.P.apply(file), { applied: 1, skipped: 0, rejected: 0, failed: 0 });
  assert.deepEqual(b.disk("ghost.v1"), file.ghosts);
});

test("a ghost map near the UTF-8 storage budget round-trips without skipping laps", () => {
  const ghosts = Object.fromEntries(Array.from({ length: 8 }, (_, i) => ["c" + i, trace(90, 3700)]));
  const bytes = Buffer.byteLength(JSON.stringify(ghosts));
  assert.ok(bytes > 480 * 1024 && bytes <= 512 * 1024, bytes);
  const a = device({ "ghost.v1": ghosts }, { TextEncoder });
  const b = device({}, { TextEncoder });
  assert.deepEqual(b.P.apply(viaFile(a.P.collect())), { applied: 1, skipped: 0, rejected: 0, failed: 0 });
  assert.deepEqual(b.disk("ghost.v1"), ghosts);
});

test("overlong or malformed class IDs are rejected in exports and imports", () => {
  const lap = trace(90);
  const ghosts = {
    ["v2:monza:" + JSON.stringify({ tune: "x".repeat(4096) })]: lap,
    ["v2:monza:{" + "x".repeat(300) + "}"]: lap,
    ["v2::" + JSON.stringify({ tune: "x".repeat(300) })]: lap,
    ["__proto__"]: lap,
  };
  const a = device({ "ghost.v1": ghosts });
  assert.deepEqual(a.P.collect(), {});
  const b = device();
  assert.deepEqual(b.P.apply(viaFile({ ghosts })), { applied: 0, skipped: 0, rejected: 4, failed: 0 });
  assert.equal(b.disk("ghost.v1"), undefined);
});

test("an empty device exports no progress section keys, and an old file without one imports nothing", () => {
  const a = device();
  assert.deepEqual(a.P.collect(), {});
  assert.deepEqual(a.P.apply(undefined), { applied: 0, skipped: 0, rejected: 0, failed: 0 });
  assert.deepEqual(a.P.apply({}), { applied: 0, skipped: 0, rejected: 0, failed: 0 });
});

test("import merges with the device's own progress instead of overwriting it", () => {
  const b = device({ circuitMastery: { version: 1, entries: [{ key: "monza:lap:all", best: 80.5, completed: 1 }, { key: "imola:lap:all", best: 77, completed: 2 }] },
    "ghost.v1": { monza: trace(81), imola: trace(78) }, onboarded: 2, onboardRaces: 5, pitTaught: 0 });
  const file = viaFile({ circuitMastery: MASTERY, ghosts: { monza: trace(82), spa: trace(104) }, onboarded: 13, onboardRaces: 2, pitTaught: 1 });
  const r = b.P.apply(file);
  const m = new Map(b.disk("circuitMastery").entries.map((e) => [e.key, e]));
  assert.deepEqual(m.get("monza:lap:all"), { key: "monza:lap:all", best: 80.5, completed: 3 }, "the better best, the larger count");
  assert.ok(m.has("imola:lap:all") && m.has("spa:brake:all"), "local and imported keys both kept");
  const g = b.disk("ghost.v1");
  assert.equal(g.monza.time, 81, "the faster local ghost stays"); assert.equal(g.spa.time, 104, "a new circuit's ghost is added");
  assert.ok(g.imola, "an untouched local ghost stays");
  assert.equal(b.disk("onboarded"), 15, "a mark seen on either device stays seen");
  assert.equal(b.disk("onboardRaces"), 5); assert.equal(b.disk("pitTaught"), 1);
  assert.equal(r.rejected, 0); assert.equal(r.failed, 0);
  assert.deepEqual(b.P.apply(file), { applied: 0, skipped: 6, rejected: 0, failed: 0 }, "a second import changes nothing (1 mastery, 2 ghosts, 3 marks)");
});

test("mastery export keeps legacy rows and import trims the ordered tail when it writes", () => {
  const local = Array.from({ length: 63 }, (_, i) => ({ key: `k${i}`, best: 100 + i, completed: 3 }));
  const updated = { key: "k2", best: 90, completed: 5 };
  const added = { key: "k63", best: 120, completed: 2 };
  const legacy = { version: 1, entries: [...local, added] };
  assert.deepEqual(device({ circuitMastery: legacy }).P.collect().circuitMastery, legacy);

  const stored = { version: 1, entries: local };
  let durable = false;
  const b = device({ circuitMastery: stored }, {}, { acceptWrite: (key) => durable || key !== "apex26.circuitMastery" });
  const file = viaFile({ circuitMastery: { version: 1, entries: [updated, added] } });
  const expected = { version: 1, entries: [local[1], updated, ...local.slice(3), added] };
  assert.deepEqual(b.P.apply(file), { applied: 0, skipped: 0, rejected: 0, failed: 1 });
  assert.deepEqual(b.disk("circuitMastery"), stored, "a refused write leaves disk unchanged");
  assert.deepEqual(b.P.collect().circuitMastery, expected, "the session retains the trimmed merge");
  durable = true;
  assert.deepEqual(b.P.apply(file), { applied: 1, skipped: 0, rejected: 0, failed: 0 });
  assert.deepEqual(b.disk("circuitMastery"), expected, "the identical retry writes the exact ordered tail");
  assert.deepEqual(b.P.apply(file), { applied: 0, skipped: 1, rejected: 0, failed: 0 });
});

test("mastery import sums legacy aliases per device and takes the higher count across devices", () => {
  const key = "c2|spa|mclaren:lap:all";
  const legacy = { version: 1, entries: [
    { key: '{"circuit":"spa","car":["mclaren"]}:lap:all', best: 80, completed: 3 },
    { key: '{"circuit":"spa","car":["mclaren"],"tune":[1]}:lap:all', best: 78, completed: 4 },
  ] };
  assert.deepEqual(device({ circuitMastery: legacy }).P.collect().circuitMastery.entries, [{ key, best: 78, completed: 7 }]);

  const b = device({ circuitMastery: { version: 1, entries: [{ key, best: 82, completed: 8 }] } });
  assert.deepEqual(b.P.apply(viaFile({ circuitMastery: legacy })), { applied: 1, skipped: 0, rejected: 0, failed: 0 });
  assert.deepEqual(b.disk("circuitMastery").entries, [{ key, best: 78, completed: 8 }]);
});

test("onboarding-only import and malformed mastery input need no MasteryStore binding", () => {
  const b = device({}, {}, { loadMastery: false });
  assert.deepEqual(b.P.apply({ onboarded: 1 }), { applied: 1, skipped: 0, rejected: 0, failed: 0 });
  assert.deepEqual(b.P.apply({ circuitMastery: { version: 2, entries: [] } }), { applied: 0, skipped: 0, rejected: 1, failed: 0 });
  assert.deepEqual(b.P.collect(), { onboarded: 1 });
});

test("hostile or broken values are refused, never written", () => {
  const b = device({ seasonCfg: SEASON });
  const r = b.P.apply({ seasonCfg: [1], circuitMastery: { version: 2, entries: [] }, ghosts: { monza: { time: -1, t: [], s: [], x: [] }, ["x".repeat(300)]: trace(80) },
    onboarded: -1, onboardRaces: 1.5, pitTaught: "yes" });
  assert.deepEqual(r, { applied: 0, skipped: 0, rejected: 7, failed: 0 });
  assert.deepEqual(b.disk("seasonCfg"), SEASON); assert.equal(b.disk("ghost.v1"), undefined); assert.equal(b.disk("onboarded"), undefined);
  assert.equal(b.P.ghostOk(trace(80)), true);
  const backwards = trace(80); backwards.t[3] = 0;
  assert.equal(b.P.ghostOk(backwards), false, "a trace whose clock runs backwards is no ghost");
});

test("#16069: an imported ghost meets the share link's bounds, or the player's own ghost stays", () => {
  const LIST = [{ id: "monza", lengthKm: 5.793 }];
  const lap = (time, len = 5793) => ({ time, t: Array.from({ length: 10 }, (_, i) => time * i / 9), s: Array.from({ length: 10 }, (_, i) => len * i / 9), x: Array(10).fill(0.5) });
  const mine = lap(82), cls = 'v2:monza:{"a":1}';
  const fakes = {
    "a claimed time the trace does not reach": { ...lap(80), time: 0.5 },
    "a whole lap in 20 s": lap(20),
    "a trace shorter than the circuit": lap(60, 3000),
    "a car 500 m off the line": { ...lap(80), x: Array(10).fill(500) },
  };
  for (const [what, fake] of Object.entries(fakes)) {
    const b = device({ "ghost.v1": { monza: mine, [cls]: mine } }, { Tracks: { LIST } });
    assert.deepEqual(b.P.apply(viaFile({ ghosts: { monza: fake, [cls]: fake } })), { applied: 0, skipped: 0, rejected: 2, failed: 0 }, what);
    assert.deepEqual(b.disk("ghost.v1"), { monza: mine, [cls]: mine }, what);
  }
  const b = device({ "ghost.v1": { monza: mine } }, { Tracks: { LIST } });
  assert.equal(b.P.apply(viaFile({ ghosts: { monza: lap(81) } })).applied, 1);
  assert.equal(b.disk("ghost.v1").monza.time, 81, "a real faster lap still wins");
  const out = device({ "ghost.v1": { monza: mine, [cls]: lap(20) } }, { Tracks: { LIST } }).P.collect();
  assert.deepEqual(Object.keys(out.ghosts), ["monza"], "a file never carries a ghost an import refuses");
});

test("imported ghosts never push the store past the 512 KiB ghost budget", () => {
  const b = device({ "ghost.v1": { local: trace(70, 4000) } }, { TextEncoder });
  const big = {};
  for (let i = 0; i < 12; i++) big["c" + i] = trace(90, 4000);
  const r = b.P.apply(viaFile({ ghosts: big }));
  assert.ok(r.skipped > 0, "some imported ghosts did not fit");
  const g = b.disk("ghost.v1");
  assert.ok(g.local, "the device's own ghost is never evicted by an import");
  assert.ok(Buffer.byteLength(JSON.stringify(g)) <= 512 * 1024);
});

test("custom circuits travel in their apex26.tracks collection and merge through CustomTracks", () => {
  const src = bootEditor(), dst = bootEditor();
  assert.equal(src.C.upsert(design({ name: "BACKUP LOOP", pts: ellipse(36, 820, 500) })).ok, true);
  const a = device({}, { CustomTracks: src.C }), b = device({}, { CustomTracks: dst.C });
  const file = viaFile(a.P.collect());
  assert.equal(file.circuits.format, "apex26.tracks");
  assert.equal(file.circuits.items.length, 1);
  assert.deepEqual(b.P.apply(file), { applied: 1, skipped: 0, rejected: 0, failed: 0 });
  assert.deepEqual(Array.from(dst.C.list(), (it) => it.name), ["BACKUP LOOP"]);
  assert.deepEqual(b.P.apply(file), { applied: 0, skipped: 1, rejected: 0, failed: 0 }, "an existing design wins");
  assert.deepEqual(b.P.apply({ circuits: { format: "apex26.tracks", v: 9, items: [] } }), { applied: 0, skipped: 0, rejected: 1, failed: 0, circuitNote: "Custom circuits omitted (format)" });
});

test("restore screens circuits one design at a time: the good one lands, the bad one is skipped and named (#11226)", async () => {
  const ok = design({ name: "GOOD LOOP", pts: ellipse(36, 820, 500) });
  const short = design({ name: "TOO SHORT", pts: ellipse(36, 300, 200) });
  const file = viaFile({ format: "apex26.tracks", v: 1, items: [short, ok] });
  const dst = bootEditor();
  const V = dst.ctx.TrackValidate;
  assert.equal(V.check(ok).ok, true, "fixture: a raceable loop");
  assert.equal(V.check(short).ok, false, "fixture: fails today's track rules");
  // Editor resident: the bad design never refuses the collection.
  const b = device({}, { CustomTracks: dst.C, TrackValidate: V });
  const r = b.P.apply({ circuits: file });
  assert.deepEqual({ ...r, circuitNote: undefined }, { applied: 1, skipped: 0, rejected: 1, failed: 0, circuitNote: undefined });
  const why = V.check(short).issues.find((x) => x.level === "red").msg;
  assert.equal(r.circuitNote, "Custom circuits skipped: TOO SHORT (" + why + ")", "the note names the skipped design and why");
  assert.deepEqual(Array.from(dst.C.list(), (it) => it.name), ["GOOD LOOP"], "only the good design is restored");
  // An unreadable row is skipped by position, not a refusal of the rest.
  const odd = bootEditor();
  const r2 = device({}, { CustomTracks: odd.C, TrackValidate: odd.ctx.TrackValidate }).P.apply({ circuits: viaFile({ format: "apex26.tracks", v: 1, items: [ok, { pts: [] }] }) });
  assert.deepEqual(r2, { applied: 1, skipped: 0, rejected: 1, failed: 0, circuitNote: "Custom circuits skipped: circuit 2 (unreadable or out of bounds)" });
  // Editor bundle not loaded: registry checks admit both, and judgeStored flags only the bad one.
  const lazy = bootEditor();
  assert.deepEqual(device({}, { CustomTracks: lazy.C }).P.apply({ circuits: file }), { applied: 1, skipped: 0, rejected: 0, failed: 0 });
  const byName = new Map(Array.from(lazy.C.list(), (it) => [it.name, it]));
  assert.deepEqual(Array.from(byName.keys()).sort(), ["GOOD LOOP", "TOO SHORT"]);
  // The sweep's ensureEditor resolves once the lazy bundle "loads" (bootEditor already evaluated it).
  lazy.ctx.ApexRoster = { LAZY_EDITOR: ["js/editor/validate.js"] };
  lazy.C.create({ soundOn: false }, { load: async () => true });
  assert.equal(await lazy.C.judgeStored(), 2);
  assert.ok(lazy.C.stale(byName.get("TOO SHORT").id), "judgeStored flags the failing design");
  assert.equal(lazy.C.stale(byName.get("GOOD LOOP").id), null);
});

test("circuit-only restore counts the registry's duplicate-write retry by durability", () => {
  const collection = { format: "apex26.tracks", v: 1, items: [] };
  let durable = false;
  const b = device({}, { CustomTracks: { importCollection: () => ({ ok: true, added: 0, retried: true, durable }) } });
  assert.deepEqual(b.P.apply({ circuits: collection }), { applied: 0, skipped: 0, rejected: 0, failed: 1 });
  durable = true;
  assert.deepEqual(b.P.apply({ circuits: collection }), { applied: 1, skipped: 0, rejected: 0, failed: 0 });
});

test("LEARN medals survive Progress transfer and merge without inflating attempts", () => {
  const key = "learnMedals.v1";
  const source = device({ [key]: { "aero|classic": { best: 17, medal: "gold", n: 1 }, "grip|dry": { best: 5, medal: null, n: 2 } } });
  const target = device({ [key]: { "aero|classic": { best: 22, medal: "silver", n: 4 } } });
  const progress = viaFile(source.P.collect());
  assert.equal(target.P.apply(progress).applied, 1);
  assert.deepEqual(target.disk(key), { "aero|classic": { best: 22, medal: "gold", n: 4 }, "grip|dry": { best: 5, medal: null, n: 2 } });
  assert.equal(target.P.apply(progress).applied, 0);
});

test("#10482: an oversized TT medal object is truncated at the circuit and class caps", () => {
  const row = Object.fromEntries(Array.from({ length: 100 }, (_, i) => ["cls" + i, "gold"]));
  const medals = Object.fromEntries(Array.from({ length: 300 }, (_, i) => ["c" + i, row]));
  const out = device({ "ttMedals.v1": medals }).P.collect().ttMedals;
  assert.equal(Object.keys(out).length, 256, "circuits capped at 256");
  assert.equal(Object.keys(out.c0).length, 64, "classes capped at 64 per circuit");
  const b = device();
  b.P.apply({ ttMedals: medals });
  assert.equal(Object.keys(b.disk("ttMedals.v1")).length, 256, "an import is capped too");
  const junk = Object.fromEntries([...Array.from({ length: 300 }, (_, i) => ["j" + i, null]), ["monza", { all: "gold" }]]);
  assert.deepEqual(device({ "ttMedals.v1": junk }).P.collect().ttMedals, { monza: { all: "gold" } }, "the cap counts kept rows");
  const full = device({ "ttMedals.v1": Object.fromEntries(Array.from({ length: 256 }, (_, i) => ["c" + i, { all: "bronze" }])) });
  full.P.apply({ ttMedals: { extra: { all: "gold" }, c0: { all: "gold" } } });
  const merged = full.disk("ttMedals.v1");
  assert.equal(Object.keys(merged).length, 256, "a merge stays at the cap");
  assert.equal(merged.c0.all, "gold", "an existing circuit still upgrades");
});

test("#10825: TT medal ids named like Object.prototype members merge as own keys", () => {
  const ids = ["toString", "constructor", "hasOwnProperty", "valueOf"];
  const local = { monza: { all: "bronze" } };
  const d = device({ "ttMedals.v1": local });
  // The sandbox's Object global is the host's; {} literals use the context's own prototype.
  const proto = vm.runInContext("Object.getPrototypeOf({})", d.ctx);
  const protoNames = () => JSON.stringify(ids.map((k) => Object.getOwnPropertyNames(proto[k])).concat([Object.getOwnPropertyNames(proto)]));
  const before = protoNames();
  const r = d.P.apply({ ttMedals: { toString: { all: "gold" }, constructor: { toString: "silver", all: "gold" }, monza: { constructor: "gold" } } });
  assert.equal(r.applied, 1);
  const out = d.disk("ttMedals.v1");
  assert.deepEqual(out.toString, { all: "gold" }, "a circuit id 'toString' keeps its medal");
  assert.deepEqual(out.constructor, { toString: "silver", all: "gold" }, "a circuit id 'constructor' keeps its medals");
  assert.deepEqual(out.monza, { all: "bronze", constructor: "gold" }, "a class key 'constructor' keeps its medal");
  assert.equal(protoNames(), before, "no Object.prototype member gains a property");
  // The class cap counts own keys only: an inherited name must not bypass it.
  const fullRow = Object.fromEntries(Array.from({ length: 64 }, (_, i) => ["cls" + i, "bronze"]));
  const capped = device({ "ttMedals.v1": { monza: fullRow } });
  capped.P.apply({ ttMedals: { monza: { toString: "gold", constructor: "gold", cls0: "gold" } } });
  const row = capped.disk("ttMedals.v1").monza;
  assert.equal(Object.keys(row).length, 64, "the 64-class cap holds");
  assert.equal(row.cls0, "gold", "an existing class still upgrades");
  assert.equal(Object.hasOwn(row, "toString"), false, "an inherited name does not skip the cap");
  // The circuit cap counts own keys only.
  const fullMap = Object.fromEntries(Array.from({ length: 256 }, (_, i) => ["c" + i, { all: "bronze" }]));
  const fullDev = device({ "ttMedals.v1": fullMap });
  const fullRes = fullDev.P.apply({ ttMedals: { toString: { all: "gold" }, constructor: { all: "gold" } } });
  assert.equal(fullRes.skipped, 1, "a full map takes no inherited-name circuit");
  assert.equal(vm.runInContext("Object.hasOwn(Object.getPrototypeOf({}).toString, 'all')", fullDev.ctx), false);
  const merged = fullDev.disk("ttMedals.v1");
  assert.equal(Object.keys(merged).length, 256, "the 256-circuit cap holds");
  assert.equal(Object.hasOwn(merged, "toString"), false);
  // Ghosts: an id named like a prototype member merges as an own key too.
  const g = device();
  g.P.apply({ ghosts: { toString: trace(80) } });
  assert.equal(g.disk("ghost.v1").toString.time, 80, "a ghost id 'toString' keeps its lap");
});

// #10482 guard units (here because a new test file needs tests/groups.json, outside this batch's scope): the STRATEGY
// pin reads (pit-strategy.js, the session-stub PitLane) and TitleMenu.wireEarly must not throw when a global they read
// is missing or throws. Test VMs set G.store without loading GameStore.

const fakeStore = () => {
  const values = new Map();
  return { values, get: (k, d) => (values.has(k) ? values.get(k) : d), set: (k, v) => { values.set(k, v); return true; } };
};

test("PitStrategy pin reads do not throw with G.store set and no GameStore global", () => {
  const ctx = vm.createContext({ M4: { clamp: (v, a, b) => Math.max(a, Math.min(b, v)) }, PitGeom: { STRAIGHT_V: 80 } });
  vm.runInContext(read("js/race/pit-strategy.js"), ctx, { filename: absSrc("js/race/pit-strategy.js") });
  const G = { store: fakeStore(), track: { def: { id: "monza" } } };
  const s = vm.runInContext("PitStrategy", ctx).create(G, {});
  assert.equal(s.pinnedStops("monza"), null);
  assert.doesNotThrow(() => s.setPinnedStops(1, "monza"));
  assert.equal(G.store.values.size, 0, "no GameStore, no write");
});

test("the title PitLane stub's pin reads do not throw with G.store set and no GameStore global", () => {
  const ctx = vm.createContext({});
  vm.runInContext(read("js/race/session-stub.js"), ctx, { filename: absSrc("js/race/session-stub.js") });
  const lane = vm.runInContext("PitLane", ctx).create({ store: fakeStore() });
  assert.equal(lane.pinnedStops("monza"), null);
  assert.doesNotThrow(() => lane.setPinnedStops(2, "monza"));
});

test("the title PitLane stub still reads the pin through GameStore when it is loaded", () => {
  const ctx = vm.createContext({});
  vm.runInContext(read("js/race/session-stub.js"), ctx, { filename: absSrc("js/race/session-stub.js") });
  const calls = [];
  ctx.GameStore = { pitPlan: { get: (_G, id) => (calls.push(["get", id]), 1), set: (_G, v, id) => calls.push(["set", v, id]) } };
  const lane = vm.runInContext("PitLane", ctx).create({});
  assert.equal(lane.pinnedStops("spa"), 1);
  lane.setPinnedStops(0, "spa");
  assert.deepEqual(calls, [["get", "spa"], ["set", 0, "spa"]]);
});

test("TitleMenu.wireEarly still wires HELP when PedalTravel.watchButtonProfile throws", () => {
  const door = { id: "mb-help", removeAttribute() {}, setAttribute() {}, getAttribute: () => null, hasAttribute: () => false }, camera = { prepend(node) { this.hint = node; } };
  const sheet = { hidden: true, addEventListener() {}, querySelector: () => camera };
  const doc = { createTextNode: data => ({ data }), getElementById: id => (id === door.id ? door : null) };
  const warned = [];
  const ctx = vm.createContext({
    Log: { info() {}, warn: (...a) => warned.push(a.join(" ")) },
    PedalTravel: { watchButtonProfile() { throw new Error("migrate failed"); } },
  });
  vm.runInContext(read("js/ui/title-menu.js"), ctx, { filename: absSrc("js/ui/title-menu.js") });
  const TitleMenu = vm.runInContext("TitleMenu", ctx);
  assert.doesNotThrow(() => TitleMenu.wireEarly(doc, sheet, null));
  assert.equal(typeof door.onclick, "function", "HELP is wired");
  door.onclick();
  assert.equal(sheet.hidden, false, "HELP opens");
  assert.equal(warned.length, 1, "the throw is logged once");
});

// #10715 (S1): LOAD FILE measured the 512 KiB budget by stringifying the WHOLE merged map once per incoming
// ghost, rejected ones included: O(N·size). The running byte total stringifies each ghost once and keeps
// the same applied / skipped verdicts, with TextEncoder and on its 2-bytes-per-unit fallback.
test("50 imported ghosts against a near-full budget: same verdicts, each ghost stringified once", () => {
  const incoming = {};
  for (let i = 0; i < 50; i++) incoming["c" + i] = trace(90 + i / 10, 40 + 37 * (i % 9));
  // Each device's own map sits close enough to its budget that only part of the import fits.
  // Verdicts pinned from the pre-#10715 whole-map loop on the same fixture.
  const range = (a, z) => Array.from({ length: z - a + 1 }, (_, i) => "c" + (a + i));
  for (const [encoder, n, kept, skipped] of [[{ TextEncoder }, 1900, range(0, 48), 2], [{}, 1100, [...range(0, 14), "c18", "c19", "c27"], 33]]) {
    const local = {};
    for (let i = 0; i < 12; i++) local["l" + i] = trace(80 + i, n);
    local.l0 = trace(95, n);   // a slower local lap the import may replace
    const bag = { ...incoming, l0: trace(85, n), l1: trace(99, n) };   // faster replaces; slower is skipped
    let chars = 0, armed = false;
    const spy = { parse: JSON.parse, stringify: (...a) => { const s = JSON.stringify(...a); if (armed && typeof s === "string") chars += s.length; return s; } };
    const b = device({ "ghost.v1": local }, { ...encoder, JSON: spy });
    const file = viaFile({ ghosts: bag });
    armed = true;
    const r = b.P.apply(file);
    armed = false;
    const g = b.disk("ghost.v1");
    const bytes = encoder.TextEncoder ? Buffer.byteLength(JSON.stringify(g)) : JSON.stringify(g).length * 2;
    assert.ok(bytes <= 512 * 1024, "the merged map stays inside the budget");
    assert.deepEqual(r, { applied: 1, skipped, rejected: 0, failed: 0 });   // the slower l1 plus each ghost that did not fit
    assert.deepEqual(Object.keys(g).filter((k) => k[0] === "c").sort(), kept.sort());
    assert.equal(g.l0.time, 85, "the faster imported lap replaced the local one"); assert.equal(g.l1.time, 81, "the faster local lap stays");
    const once = JSON.stringify(local).length + JSON.stringify(bag).length;
    assert.ok(chars < 4 * once, `stringified ${chars} chars for ${once} chars of ghosts: O(N), not O(N·size)`);
  }
});

// #11027 G419: LEARN medals rank on DrillCard's own table, which has no platinum. A crafted platinum row is
// rejected on import (and dropped on export), so it can neither hide the LEARN badge nor outrank a real gold.
test("#11027 G419: a platinum learnMedals import is rejected; a real gold merges beside it", () => {
  const key = "learnMedals.v1";
  const b = device({ [key]: { "aero|classic": { best: 10, medal: "silver", n: 1 } } });
  const r = b.P.apply({ learnMedals: { "aero|classic": { best: 30, medal: "platinum", n: 2 } } });
  assert.equal(r.rejected, 1, "the only row was a platinum: nothing valid to merge");
  assert.deepEqual(b.disk(key), { "aero|classic": { best: 10, medal: "silver", n: 1 } }, "the stored row is untouched");
  b.P.apply({ learnMedals: { "aero|classic": { best: 30, medal: "platinum", n: 2 }, "grip|dry": { best: 4, medal: "gold", n: 1 } } });
  assert.deepEqual(b.disk(key), { "aero|classic": { best: 10, medal: "silver", n: 1 }, "grip|dry": { best: 4, medal: "gold", n: 1 } });
  assert.equal("learnMedals" in device({ [key]: { "aero|classic": { best: 30, medal: "platinum", n: 2 } } }).P.collect(), false,
    "a stored platinum row does not travel either");
});

test("every registry progress row is carried by collect() or named in EXCLUDED (#13123)", () => {
  const rctx = vm.createContext({ console, Math, JSON, Object, Array, Number, String, Map, Set, isFinite, RegExp,
    Teams: { LIST: [] }, Log: { warn() {}, info() {} } });
  seedSaveMigrate(rctx);
  vm.runInContext(read("js/core/save-schema-registry.js"), rctx, { filename: absSrc("js/core/save-schema-registry.js") });
  const R = vm.runInContext("SaveSchemaRegistry", rctx);
  const progress = R.exactKeys().filter((k) => R.resolve(k).section === "progress").sort();
  assert.equal(R.resolve("inputGhost.v1").section, "progress");
  assert.ok(progress.length >= 9, progress.join());

  const seeded = device({ seasonCfg: SEASON, circuitMastery: MASTERY, "ttMedals.v1": { monza: { all: "gold" } },
    "learnMedals.v1": { "monza|brake": { best: 1.2, medal: "gold", n: 1 } }, onboarded: 1, onboardRaces: 1, pitTaught: 1 },
  { CustomTracks: { exportCollection: () => ({ items: [{ id: "t1" }] }) } });
  const P = seeded.ctx.ProgressBackup;
  const carried = { ...P.CARRIED }, excluded = { ...P.EXCLUDED };
  const bagKeys = new Set(Object.keys(seeded.P.collect()));
  for (const k of Object.keys(excluded)) {
    assert.ok(!(k in carried), k + " is both carried and excluded");
    assert.ok(typeof excluded[k] === "string" && excluded[k].length > 0, k + " needs a reason");
  }
  for (const k of Object.keys(carried)) assert.ok(bagKeys.has(carried[k]), k + " → " + carried[k] + " missing from collect()");
  for (const k of progress) assert.ok(k in carried || k in excluded, k + ": registry progress row neither carried nor excluded");
  assert.deepEqual(Object.keys(excluded), ["inputGhost.v1"]);
});

for (const [bagKey, storeKey, medals] of [
  ["ttMedals", "ttMedals.v1", { monza: { all: "gold" } }],
  ["learnMedals", "learnMedals.v1", { "monza|brake-1": { best: 42, medal: "gold", n: 3 } }],
]) {
  test(`a refused ${bagKey} write is retried by the same import`, () => {
    let durable = false;
    const b = device({}, {}, { acceptWrite: (key) => durable || key !== "apex26." + storeKey });
    const file = viaFile({ [bagKey]: medals });
    assert.deepEqual(b.P.apply(file), { applied: 0, skipped: 0, rejected: 0, failed: 1 });
    assert.equal(b.disk(storeKey), undefined, "a refused write leaves disk unchanged");
    durable = true;
    assert.deepEqual(b.P.apply(file), { applied: 1, skipped: 0, rejected: 0, failed: 0 });
    assert.deepEqual(b.disk(storeKey), medals, "the identical retry writes the medals");
  });
}
