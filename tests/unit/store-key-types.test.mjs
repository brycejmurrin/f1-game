/* store-key-types.test.mjs — one storage key, one type.
 *
 * `apex26.brakeCue` was owned by TWO features at once:
 *
 *   js/input/steer-tuning.js     a slider notch, number 1-10, registered in
 *                                js/ui/settings-export.js with def 4
 *   js/ui/driving-line-opts.js   the ribbon's audio cue, the string "on"/"off"
 *
 * GameStore JSON-parses, so both round-trip at full type and each reader got the
 * other's write back verbatim. `clamp("on", 1, 10)` returns "on" — both of its
 * comparisons are false for a string — so the string reached BrakeCue.setLevel,
 * failed its `typeof v === "number"` guard and vanished, leaving the slider
 * unrestored. In the other direction `store.get(K, "off") === "on"` is false
 * against a number, so the ribbon's cue read OFF the moment the slider moved.
 * Two settings, silently breaking each other, for as long as both have existed.
 *
 * WHY A GREP WOULD NOT HAVE FOUND IT. steer-tuning writes the literal
 * `store.set("brakeCue", v)`; driving-line-opts wrote `store.set(K_CUE, ...)`
 * through a `const K_CUE = "brakeCue"` alias (since renamed to `lineBrakeCue`).
 * Scanning for the literal showed ONE writer and a clean bill of health. So this
 * walks the AST and resolves module-level string constants to their value, which
 * is the only way two aliased writers of the same key appear.
 *
 * WHAT IS ASSERTED is type agreement, not sole ownership. Keys legitimately have
 * several writers — `season`, `driver` and `track` each do — and that is fine as
 * long as everyone agrees what the value IS. A key written as a number in one
 * module and a string in another is the defect, every time.
 *
 * ONE KEY, TWO SHAPES (R3-PERSISTENCE-4). `apex26.ttlb.<track>` changed shape —
 * a v1 array repeating each lap's ~520-char class context became a v2 object
 * that stores each context once — so the last tests here pin that both shapes
 * read the same rows, that no lap is lost on the first v2 write, and the size.
 *
 * Run: node --test tests/unit/store-key-types.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import * as espree from "espree";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { walk } from "../helpers/store-key-scan.mjs";
import { ROOT } from "../helpers/root.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";
import { allocPerCall } from "../helpers/alloc-per-call.mjs";


// The literal type a written value has, or null when it is not a literal we can
// judge. A computed expression says nothing, so it is not evidence either way.
function litType(node) {
  if (!node) return null;
  if (node.type === "Literal") {
    if (node.value === null) return null;
    return typeof node.value;                       // "string" | "number" | "boolean"
  }
  // `cueOn ? "on" : "off"` — a conditional of two same-typed literals IS typed.
  if (node.type === "ConditionalExpression") {
    const a = litType(node.consequent), b = litType(node.alternate);
    return a && a === b ? a : null;
  }
  if (node.type === "UnaryExpression" && node.operator === "!") return "boolean";
  return null;
}

function scanFile(file) {
  const src = fs.readFileSync(path.join(ROOT, file), "utf8");
  let ast;
  try { ast = espree.parse(src, { ecmaVersion: 2022, loc: true }); }
  catch (e) { throw new Error(`${file}: ${e.message}`); }

  // Pass 1: module-level `const K = "literal"` so an aliased key resolves.
  const alias = new Map();
  walk(ast, (n) => {
    if (n.type !== "VariableDeclarator" || !n.id || n.id.type !== "Identifier") return;
    if (n.init && n.init.type === "Literal" && typeof n.init.value === "string")
      alias.set(n.id.name, n.init.value);
  });

  // Pass 2: every store.set(<key>, <value>) AND store.get(<key>, <default>).
  //
  // The GET side carries most of the signal, and that is not a compromise — it
  // is the better question. Only 5 of the 105 store.set call sites in js/ write
  // a literal; the rest write a computed value that claims no type. A get's
  // DEFAULT is a literal almost every time, and it is the module stating what it
  // believes the key holds. The brakeCue defect is exactly a disagreeing pair of
  // defaults: `store.get("brakeCue", 4)` against `store.get(K_CUE, "off")`.
  const out = [];
  walk(ast, (n) => {
    if (n.type !== "CallExpression") return;
    const c = n.callee;
    if (!c || c.type !== "MemberExpression" || c.computed) return;
    const how = c.property && c.property.name;
    if (how !== "set" && how !== "get") return;
    const obj = c.object;
    const onStore = obj && ((obj.type === "Identifier" && /store$/i.test(obj.name))
                         || (obj.type === "MemberExpression" && obj.property && /store$/i.test(obj.property.name)));
    if (!onStore) return;
    const [kNode, vNode] = n.arguments || [];
    if (!kNode) return;
    let key = null;
    if (kNode.type === "Literal" && typeof kNode.value === "string") key = kNode.value;
    else if (kNode.type === "Identifier" && alias.has(kNode.name)) key = alias.get(kNode.name);
    if (!key) return;                                // a computed key names no one
    const t = litType(vNode);
    if (!t) return;                                  // not a literal: no claim made
    out.push({ key, type: t, how, file, line: kNode.loc.start.line });
  });
  return out;
}

function jsFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...jsFiles(p));
    else if (e.name.endsWith(".js")) out.push(p);
  }
  return out;
}

test("no storage key is written with two different value types", () => {
  const writes = [];
  for (const f of jsFiles("js")) {
    if (f.includes("/vendor/")) continue;            // the three.js island is not ours
    writes.push(...scanFile(f));
  }
  // 57 typed calls on the tree this was written against, so the floor is under a
  // MEASUREMENT rather than a hopeful round figure — and it is doing real work:
  // it is what caught the first draft of this scanner, which saw only 5 of the
  // 105 store.set sites and would have pronounced the codebase clean.
  assert.ok(writes.length >= 50, `the scanner sees only ${writes.length} typed store calls — it has stopped seeing them`);

  const byKey = new Map();
  for (const w of writes) {
    if (!byKey.has(w.key)) byKey.set(w.key, []);
    byKey.get(w.key).push(w);
  }
  const bad = [];
  for (const [key, ws] of byKey) {
    const types = [...new Set(ws.map((w) => w.type))];
    if (types.length < 2) continue;
    bad.push(`apex26.${key} is used as ${types.join(" AND ")} — `
      + ws.map((w) => `${w.how} ${w.type} at ${w.file}:${w.line}`).join(", "));
  }
  assert.deepEqual(bad, []);
});

// The scanner is the thing most likely to be wrong, so it is asked a question it
// must get right: the exact defect this file was written for, on the code as it
// stood. If alias resolution regresses, this goes red while the sweep above
// stays green — which is the failure mode that let the bug live.
test("the scanner resolves an aliased key, which is how the defect hid", () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "sk-"));
  try {
    const f = path.relative(ROOT, path.join(dir, "probe.js"));
    fs.writeFileSync(path.join(ROOT, f),
      'const K_CUE = "brakeCue";\nconst store = GameStore.store;\n'
      + 'store.set(K_CUE, on ? "on" : "off");\nstore.set("brakeCue", 4);\n');
    const got = scanFile(f);
    assert.deepEqual(got.map((w) => `${w.how}:${w.key}:${w.type}`),
                     ["set:brakeCue:string", "set:brakeCue:number"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ── the time-trial board: v1 → v2 (R3-PERSISTENCE-4) ────────────────────────
function loadStore(seed = {}, globals = {}) {
  const disk = new Map(Object.entries(seed));
  const sb = {
    Math, JSON, Object, Array, String, Number, Map, Set, isNaN, isFinite, console,
    localStorage: makeStorage(disk),
    Log: { warn() {}, info() {} }, Teams: { LIST: [] }, ...globals,
  };
  sb.window = sb; sb.addEventListener = () => {};
  const ctx = vm.createContext(sb);
  seedSaveMigrate(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/store.js"), "utf8"), ctx, { filename: absSrc("js/core/store.js") });
  return { GameStore: vm.runInContext("GameStore", ctx), disk };
}
const host = (v) => JSON.parse(JSON.stringify(v));
// A class key the size of a real one (p6: monza's SessionRecords.current() is 516 chars).
const ctxOf = (i) => JSON.stringify({ physics: 7, circuit: "monza", layout: [1, 1200, 5793], car: ["mclaren", i, {}],
  tune: [0.84, 0, 0.94, 1.15, 0, 2.4, 0.29, 41.7, 3.6, 1, 0.58, 0] }).padEnd(516, "~");

test("TT board: a v1 array reads the same rows per class, and the first v2 write loses no lap", () => {
  const v1 = [];
  for (let i = 0; i < 12; i++) v1.push({ t: 80 + i, teamId: "mclaren", code: "NOR", name: "Lando Norris", ts: i, context: ctxOf(i % 3) });
  v1.push({ t: 79, teamId: "ferrari", code: "LEC", name: "Charles Leclerc", ts: 99 });   // an unversioned legacy lap
  v1.sort((a, z) => a.t - z.t);
  const { GameStore, disk } = loadStore({ "apex26.ttlb.monza": JSON.stringify(v1) });
  const want = (c) => v1.filter((e) => (e.context || null) === c);
  for (const c of [ctxOf(0), ctxOf(1), ctxOf(2), null]) assert.deepEqual(host(GameStore.ttBoard("monza", c)), want(c));
  assert.deepEqual(host(GameStore.ttBoard("monza")), v1, "the all-classes board");

  const lap = { t: 85.5, teamId: "mclaren", code: "NOR", name: "Lando Norris", ts: 100, context: ctxOf(1) };
  GameStore.ttBoardAdd("monza", lap);
  const stored = JSON.parse(disk.get("apex26.ttlb.monza"));
  assert.equal(stored.v, 2, "written as v2");
  assert.equal(stored.classes.length, 3, "each context once");
  const all = [...v1, lap].sort((a, z) => a.t - z.t);
  assert.deepEqual(host(GameStore.ttBoard("monza")), all, "every v1 lap survives the migration");
  for (const c of [ctxOf(0), ctxOf(1), ctxOf(2), null]) assert.deepEqual(host(GameStore.ttBoard("monza", c)), all.filter((e) => (e.context || null) === c));
});

test("TT board: a full board (10 laps x 6 classes of 516-char contexts) stays under 15 KiB", (t) => {
  const { GameStore, disk } = loadStore();
  for (let i = 0; i < 60; i++)
    GameStore.ttBoardAdd("monza", { t: 80 + i / 10, teamId: "mclaren", code: "NOR", name: "Lando Norris", ts: 1e12 + i, context: ctxOf(i % 6) });
  const chars = disk.get("apex26.ttlb.monza").length;
  assert.equal(GameStore.ttBoard("monza").length, 60);
  for (let c = 0; c < 6; c++) assert.equal(GameStore.ttBoard("monza", ctxOf(c)).length, 10);
  t.diagnostic(`full board: ${chars} chars`);
  assert.ok(chars < 15 * 1024, `the board is ${chars} chars (v1 was ~39 KiB)`);
});

test("TT board: junk in a v2 blob is dropped, not thrown on", () => {
  const { GameStore } = loadStore({ "apex26.ttlb.monza": JSON.stringify({ v: 2, classes: ["a"], laps: [null, 3, { t: -1 }, { t: 90, c: 7 }, { t: 88, c: 0 }] }) });
  assert.deepEqual(host(GameStore.ttBoard("monza")), [{ t: 90 }, { t: 88, context: "a" }], "an out-of-range class reads as the legacy class");
  assert.deepEqual(host(GameStore.ttBoard("spa")), []);
});

// isFinite coerces '89.5', true, [89.5] and {valueOf:()=>90} into numbers, so
// ttBoardAddResult used to write them; ttParseBoard then drops them on reload
// (Number.isFinite on a string / bool / array / object is false). Refuse the
// write so a non-number lap never lands on disk and then vanishes.
test("TT board: a string lap time must not write then vanish on reload", () => {
  const base = { teamId: "mclaren", code: "NOR", name: "Lando Norris", ts: 1 };
  const bad = [
    { ...base, t: "89.5" },
    { ...base, t: true },
    { ...base, t: [89.5] },
    { ...base, t: { valueOf: () => 90 } },
  ];
  for (const entry of bad) {
    const { GameStore, disk } = loadStore();
    const add = GameStore.ttBoardAddResult("monza", entry);
    assert.equal(add.ok, false, `refuses ${typeof entry.t === "object" ? "object" : JSON.stringify(entry.t)}`);
    assert.equal(add.durable, false);
    assert.equal(add.laps.length, 0);
    assert.equal(disk.has("apex26.ttlb.monza"), false, "nothing written");
    const { GameStore: reloaded } = loadStore(
      disk.has("apex26.ttlb.monza") ? { "apex26.ttlb.monza": disk.get("apex26.ttlb.monza") } : {}
    );
    assert.deepEqual(host(reloaded.ttBoard("monza")), [], "reload stays empty");
  }
  const { GameStore, disk } = loadStore();
  const good = GameStore.ttBoardAddResult("monza", { ...base, t: 89.5 });
  assert.equal(good.ok, true);
  assert.equal(good.durable, true);
  assert.equal(good.laps.length, 1);
  const { GameStore: after } = loadStore({ "apex26.ttlb.monza": disk.get("apex26.ttlb.monza") });
  assert.equal(after.ttBoard("monza").length, 1);
  assert.equal(after.ttBoard("monza")[0].t, 89.5);
});

// #12404 S2 — JSON.stringify writes NaN and ±Infinity as null, so a write that cached the raw value answered NaN
// for the session and null after a reload. write() refuses a top-level non-finite number before the cache moves.
test("store.write refuses NaN and Infinity: ok:false, nothing cached, nothing on disk", () => {
  for (const bad of [NaN, Infinity, -Infinity]) {
    const { GameStore, disk } = loadStore();
    const r = GameStore.store.write("k", bad);
    assert.equal(r.ok, false, String(bad));
    assert.equal(r.durable, false);
    assert.equal(r.reason, "non-finite");
    assert.equal(GameStore.store.get("k", 7), 7, String(bad) + ": get returns the default");
    assert.equal(disk.has("apex26.k"), false, "nothing written");
  }
  const { GameStore } = loadStore();
  assert.equal(GameStore.store.write("k", 3).ok, true, "a finite number still writes");
  assert.equal(GameStore.store.get("k", 7), 3);
});

// ── the joined key is kept, not rebuilt per read (#15553 m1) ────────────────
test("a warm store.get allocates no string (#15553)", () => {
  const files = ["js/career/save-migrate.js", "js/core/store.js"].map((f) => path.join(ROOT, f));
  // Several keys in turn: with one literal key V8 folds the join away and the old code passes too.
  const r = allocPerCall(`(() => { const s = GameStore.store, keys = ["adaptiveAssist", "shiftCue", "spotter", "colorCues"];
    for (const k of keys) s.set(k, "off");
    return (i) => { const k = keys[i & 3]; if (s.get(k, "x") !== "off" || s.getStored(k) !== "off") throw new Error("wrong value"); }; })()`, { prelude: files });
  assert.equal(r.gcInside, false, "a GC landed inside every window: the measurement is void");
  assert.equal(r.bytesPerCall, 0, `store.get + getStored allocate ${r.bytes} B over 20000 calls`);
});

test("a key with and without the apex26. prefix is one entry, and the kept keys are capped (#15553)", () => {
  const maps = [];
  class SpyMap extends Map { constructor(...a) { super(...a); maps.push(this); } }
  const { GameStore, disk } = loadStore({}, { Map: SpyMap });
  const { store } = GameStore;
  store.set("probe", 1);
  assert.equal(store.get("apex26.probe", 0), 1);
  store.set("apex26.probe", 2);
  assert.equal(store.get("probe", 0), 2);
  assert.equal(disk.get("apex26.probe"), "2");
  assert.equal(disk.has("apex26.apex26.probe"), false);

  const kept = maps.filter((m) => m.get("probe") === "apex26.probe" && m.get("apex26.probe") === "apex26.probe");
  assert.equal(kept.length, 1, "one map holds the joined keys");
  let peak = 0;
  for (let i = 0; i < 3000; i++) { store.hasOnDisk("gen." + i); peak = Math.max(peak, kept[0].size); }
  assert.ok(peak <= 512, `the key map reached ${peak} entries`);
  assert.equal(store.get("probe", 0), 2, "a key dropped at the cap still reads its entry");
});
