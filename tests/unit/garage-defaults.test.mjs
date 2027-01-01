/* garage-defaults — the shipped garage lives in ONE file, and the store /
 * reset / export loader must keep agreeing about it.
 *
 * js/data/garage-defaults.js holds the value (from an apex26-garage-v1
 * export via tools/gen/garage-defaults.mjs). GameStore.get answers from it
 * on a miss. SettingsExport.resetGarage clears garage-shaped keys then
 * applies GarageDefaults.file(). A value the player already stored still
 * wins — existing saves are never wiped by a boot.
 *
 * Run: node --test tests/unit/garage-defaults.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";
import { check, readDefaults, isGarageKey } from "../../tools/gen/garage-defaults.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { i18nStub } from "../helpers/i18n-stub.mjs";
import { screensStub } from "../helpers/screens-stub.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

const require = createRequire(import.meta.url);
const DEFAULTS_SRC = path.join(ROOT, "js/data/garage-defaults.js");
const SETTINGS_DEFAULTS_SRC = path.join(ROOT, "js/data/settings-defaults.js");
const STORE_SRC = path.join(ROOT, "js/core/store.js");
const EXPORT_SRC = path.join(ROOT, "js/ui/settings-export.js");
const EXPORT_BODY_SRC = path.join(ROOT, "js/ui/settings-export-body.js");
const MANIFEST = path.join(ROOT, "tools/manifest.cjs");

function makeDisk(seed = {}) {
  const disk = makeStorage(seed);
  disk._m = disk._map;
  return disk;
}

// deletable: load GarageDefaults / GameStore as plain global properties (not script-scope consts) so a case can drop them.
const wrapIf = (deletable, src, name) => deletable ? `(function () {${src}\n;globalThis.${name} = ${name};})();` : src + `\n;globalThis.${name} = ${name};`;
function load(diskSeed, { deletable = false } = {}) {
  const localStorage = makeDisk(diskSeed);
  const ctx = { console, localStorage, document: { querySelector: () => null },
    Object, Array, String, Number, JSON, Math, Date, Map, Set, Error };
  ctx.window = ctx; ctx.globalThis = ctx;
  ctx.Screens ??= screensStub((id) => ctx.document?.getElementById?.(id) ?? null);   // #7924 m8a
  vm.createContext(ctx);
  seedSaveMigrate(ctx);
  vm.runInContext(fs.readFileSync(SETTINGS_DEFAULTS_SRC, "utf8")
    + "\n;globalThis.SettingsDefaults = SettingsDefaults;", ctx);
  vm.runInContext(wrapIf(deletable, fs.readFileSync(DEFAULTS_SRC, "utf8"), "GarageDefaults"), ctx);
  vm.runInContext(wrapIf(deletable, fs.readFileSync(STORE_SRC, "utf8"), "GameStore"), ctx);
  // Garage imports share the real team/catalog/custom-paint normalization.
  ctx.Log = { info() {}, warn() {}, error() {} };
  ensureM4(ctx);
  for (const [file, name] of [["js/data/teams.js", "Teams"], ["js/car/liveries.js", "Liveries"], ["js/car/custom-liveries.js", "CustomLiveries"]]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8")
      + "\n;globalThis." + name + " = " + name + ";", ctx);
  }
  vm.runInContext(fs.readFileSync(EXPORT_SRC, "utf8")
    + "\n;globalThis.SettingsExport = SettingsExport;", ctx);
  vm.runInContext(fs.readFileSync(EXPORT_BODY_SRC, "utf8"), ctx, { filename: absSrc("js/ui/settings-export-body.js") });   // the LAZY_SAVES_DATA body (#4748)
  return ctx;
}

test("every shipped garage key is garage-shaped and META matches", () => {
  const r = check();
  assert.ok(r.ok, r.problems.join("\n"));
  assert.ok(r.keys >= 30, `expected a full garage export, got ${r.keys} keys`);
});

test("the store answers from GarageDefaults on a miss, not the call-site literal", () => {
  const { GameStore, GarageDefaults } = load();
  const store = GameStore.store;
  assert.equal(store.get("team", 99), GarageDefaults.get("team"));
  assert.equal(store.get("driver", 99), GarageDefaults.get("driver"));
  // Compared as data: get() hands out a COPY of an object default (see the
  // mutation test below), and the sandbox's JSON is the host's, so the copy's
  // prototype is not the VM literal's.
  const data = (v) => JSON.parse(JSON.stringify(v));
  assert.deepEqual(data(store.get("parts.mercedes", {})), data(GarageDefaults.get("parts.mercedes")));
  assert.equal(store.get("livery.haas", "default"), GarageDefaults.get("livery.haas"));
  assert.deepEqual(data(store.get("livery.custom.williams", [])), data(GarageDefaults.get("livery.custom.williams")));
  assert.deepEqual(data(store.get("setup.mercedes", {})), data(GarageDefaults.get("setup.mercedes")));
});

test("an empty written parts sheet is a HIT, not a GarageDefaults miss", () => {
  const { GameStore, GarageDefaults } = load({ "apex26.parts.mclaren": "{}" });
  assert.deepEqual(GameStore.store.get("parts.mclaren", { x: 1 }), {});
  assert.notDeepEqual(GameStore.store.get("parts.mclaren", {}), GarageDefaults.get("parts.mclaren"));
});

test("an empty written custom-livery list is a HIT, not a GarageDefaults miss", () => {
  const { GameStore, GarageDefaults } = load({ "apex26.livery.custom.mclaren": "[]" });
  assert.deepEqual(GameStore.store.get("livery.custom.mclaren", [{ x: 1 }]), []);
  assert.notDeepEqual(GameStore.store.get("livery.custom.mclaren", []),
    GarageDefaults.get("livery.custom.mclaren"));
  const spec = fs.readFileSync(path.join(ROOT, "tests/specs/parts-liveries.spec.js"), "utf8");
  assert.match(spec, /function pinEmptyCustoms/,
    "creator tests must write [] after forget so GarageDefaults cannot refill");
});

test("pinFreePlay writes an empty factory sheet instead of deleting the parts key", () => {
  const helpers = fs.readFileSync(path.join(ROOT, "tests/helpers/shared-page.js"), "utf8");
  const pin = helpers.slice(helpers.indexOf("export async function pinFreePlay"),
    helpers.indexOf("export async function garageTeam"));
  assert.match(pin, /S\.set\("parts\." \+ id, p \|\| \{\}\)/);
  assert.equal(pin.includes("removeItem"), false, "null parts must not miss into GarageDefaults");
  const budget = fs.readFileSync(path.join(ROOT, "tests/specs/parts-budget.spec.js"), "utf8");
  // openSetup(page, team = "mclaren") pins the team it is handed (Haas for the over-budget rows, #6572).
  assert.match(budget, /async function openSetup\(page, team = "mclaren"\)[\s\S]*?pinFreePlay\(page, \{ team, click: false \}\)/);
  for (const spec of ["understeer-cue", "ui-resize", "assets-api"]) {
    const src = fs.readFileSync(path.join(ROOT, `tests/specs/${spec}.spec.js`), "utf8");
    assert.ok(src.includes("pinFactorySeat"), spec + " must pin factory McLaren before goto");
  }
});

test("a stored player value still outranks the shipped garage", () => {
  const { GameStore, GarageDefaults } = load({
    "apex26.team": "2",
    "apex26.parts.mercedes": JSON.stringify({ engine: "player_build" }),
  });
  const store = GameStore.store;
  assert.equal(store.get("team", 0), 2);
  assert.deepEqual(store.get("parts.mercedes", {}), { engine: "player_build" });
  assert.notEqual(store.get("team", 0), GarageDefaults.get("team"));
});

test("an unlisted garage key is untouched (call-site default wins)", () => {
  const { GameStore, GarageDefaults } = load();
  assert.equal(GarageDefaults.has("parts.notateam"), false);
  assert.deepEqual(GameStore.store.get("parts.notateam", { x: 1 }), { x: 1 });
});

// #7313 R11: meta() had no caller; file() already carries the export metadata.
test("GarageDefaults exports only the API its callers use", () => {
  const { GarageDefaults } = load();
  assert.deepEqual(Object.keys(GarageDefaults).sort(), ["file", "get", "has", "keys"]);
  const file = GarageDefaults.file();
  for (const k of ["exportedAt", "build", "excluded"]) assert.ok(k in file, `file() keeps ${k}`);
});

test("GarageDefaults.file() is a valid apex26-garage-v1 the loader accepts", () => {
  const { SettingsExport, GarageDefaults } = load();
  const file = GarageDefaults.file();
  assert.equal(file.format, "apex26-garage-v1");
  assert.equal(file.count, GarageDefaults.keys().length);
  const r = SettingsExport.applyGarage(file);
  assert.equal(r.ok, true);
  assert.ok(r.applied >= 30, `applied ${r.applied}`);
  assert.equal(r.skipped, 0);
});

test("resetGarage clears extras then restores the shipped garage", async () => {
  const { SettingsExport, GarageDefaults, GameStore, localStorage } = load({
    "apex26.team": "4",
    "apex26.parts.mercedes": JSON.stringify({ engine: "player_build" }),
    "apex26.customTeam": JSON.stringify({ id: "custom", name: "X", drivers: [{ name: "You", code: "YOU", num: 99 }] }),
    "apex26.difficulty": JSON.stringify("easy"), // not a garage key — must survive
  });
  const r = await SettingsExport.resetGarage();
  assert.equal(r.ok, true);
  assert.ok(r.applied >= 30);
  assert.equal(GameStore.store.get("team", 99), GarageDefaults.get("team"));
  // Compare to the literal shipped value, not GarageDefaults.get() (that read
  // is the same object the store returns when get() aliased, so it proved nothing).
  assert.equal(GameStore.store.get("parts.mercedes", {}).engine, "sig_mercedes_zero");
  assert.deepEqual(GameStore.store.get("parts.mercedes", {}), GarageDefaults.get("parts.mercedes"));
  assert.equal(localStorage.getItem("apex26.customTeam"), null, "extras not in the shipped file are cleared");
  assert.equal(JSON.parse(localStorage.getItem("apex26.difficulty")), "easy", "settings survive a garage reset");
});

test("resetGarage restores the garage when an extra-key deletion is refused (#11000 G268)", async () => {
  const seed = {
    "apex26.customTeam": JSON.stringify({ name: "Keep until deleted" }),
    "apex26.setup.extra": JSON.stringify({ arbF: 4 }),
    "apex26.parts.mercedes": JSON.stringify({ engine: "player_build" }),
  };
  const { SettingsExport, localStorage } = load(seed);
  const remove = localStorage.removeItem;
  localStorage.removeItem = (key) => {
    if (key === "apex26.customTeam") throw new Error("Removal denied");
    remove(key);
  };
  const result = await SettingsExport.resetGarage();
  assert.equal(result.ok, false, "a half-cleared garage is not a reset");
  assert.equal(result.applied, 0, "no shipped default lands over a half-cleared garage");
  assert.equal(result.failed, 1, "the refused delete is reported");
  assert.equal(result.restored, true);
  assert.equal(result.reason, "storage refused — 1 not saved");
  for (const [k, v] of Object.entries(seed)) assert.equal(localStorage.getItem(k), v, k + " is put back");
});

// #13100 m2: resetGarage read the bare GarageDefaults global after awaiting mirror.ready.
test("#13100 m2: GarageDefaults deleted during mirror.ready gives {ok:false}, not a throw, and clears nothing", async () => {
  const seed = { "apex26.customTeam": JSON.stringify({ name: "Keep" }), "apex26.difficulty": JSON.stringify("easy") };
  const ctx = load(seed, { deletable: true });
  const store = ctx.GameStore.store;
  const mirror = store.mirror;
  let release;
  store.mirror = { ...(mirror || {}), inventoryKnown: true, ready: new Promise((r) => { release = r; }) };
  const pending = ctx.SettingsExport.resetGarage();
  vm.runInContext("delete globalThis.GarageDefaults", ctx);
  release();
  const r = await pending;   // a throw here would reject
  assert.equal(r.ok, false);
  assert.equal(r.reason, "no shipped garage defaults");
  assert.equal(ctx.localStorage.getItem("apex26.customTeam"), seed["apex26.customTeam"], "a missing shipped file clears nothing");
});

test("#13100 m2: GameStore absent gives {ok:false}, not a throw", async () => {
  const ctx = load(undefined, { deletable: true });
  vm.runInContext("delete globalThis.GameStore", ctx);
  const r = await ctx.SettingsExport.resetGarage();
  assert.equal(r.ok, false);
  assert.equal(r.reason, "garage storage is unavailable");
});

test("RESET GARAGE restores the SHIPPED garage, not the player's edits (bug-hunt 1.1)", async () => {
  // The garage mutates the object store.get returns in place (p[cat] = opt.id)
  // then store.set()s it. On a miss that object used to BE the shipped DEF
  // entry, so the edit rewrote the defaults and a reset restored the edit.
  const { SettingsExport, GarageDefaults, GameStore } = load();
  const snapParts = JSON.stringify(GarageDefaults.get("parts.mercedes"));
  const snapLiv = JSON.stringify(GarageDefaults.get("livery.custom.mercedes"));
  const snapFile = JSON.stringify(GarageDefaults.file().garage);
  const store = GameStore.store;

  const p = store.get("parts.mercedes", {});
  p.engine = "player_build";
  store.set("parts.mercedes", p);
  const liv = store.get("livery.custom.mercedes", []);
  liv[0].c1[0] = 0.123;
  liv[0].name = "Edited";
  store.set("livery.custom.mercedes", liv);

  assert.equal(JSON.stringify(GarageDefaults.get("parts.mercedes")), snapParts, "get() hands out a copy");
  assert.equal(JSON.stringify(GarageDefaults.get("livery.custom.mercedes")), snapLiv, "nested arrays are copied too");
  assert.equal(JSON.stringify(GarageDefaults.file().garage), snapFile, "file() is not the edited table");

  assert.equal((await SettingsExport.resetGarage()).ok, true);
  assert.equal(JSON.stringify(store.get("parts.mercedes", {})), snapParts, "reset restores the shipped parts");
  assert.deepEqual(JSON.parse(JSON.stringify(store.get("livery.custom.mercedes", []))), JSON.parse(snapLiv), "reset restores the shipped livery");

  // file() hands out a deep copy: scribbling on it cannot reach the table.
  const f = GarageDefaults.file();
  f.garage["parts.mercedes"].engine = "x";
  f.garage["livery.custom.mercedes"][0].c1[0] = 9;
  assert.equal(JSON.stringify(GarageDefaults.file().garage), snapFile);
});

test("part and livery ids match the source export verbatim", () => {
  // Canonical export kept next to other fixtures so CI can re-check without
  // scratch/. Re-apply with: node tools/gen/garage-defaults.mjs tests/data/garage-defaults-export.json
  const srcPath = path.join(ROOT, "tests/data/garage-defaults-export.json");
  assert.ok(fs.existsSync(srcPath), "tests/data/garage-defaults-export.json missing");
  const exp = JSON.parse(fs.readFileSync(srcPath, "utf8"));
  const { def } = readDefaults();
  for (const k of Object.keys(exp.garage).sort()) {
    assert.ok(isGarageKey(k), k);
    assert.deepEqual(def[k], exp.garage[k], k);
  }
  assert.equal(Object.keys(def).length, Object.keys(exp.garage).length);
});

test("garage-defaults.js loads before the store in the manifest", () => {
  const manifest = require(MANIFEST);
  const full = manifest.FULL;
  const gi = full.indexOf("js/data/garage-defaults.js");
  const si = full.indexOf("js/core/store.js");
  assert.ok(gi >= 0, "garage-defaults.js missing from FULL");
  assert.ok(si > gi, "garage-defaults.js must precede store.js");
});

test("game.js keeps the McLaren call-site; GarageDefaults still wins on a miss", () => {
  // store.get("team", 0) on js/game.js reroutes test:circuits+collisions and
  // dropped 21 selected specs (PR #1021 run 37472255445). The miss-path team
  // is GarageDefaults.team (3, Red Bull); the call-site stays 2 so a game.js
  // edit is not required to ship the garage.
  const game = fs.readFileSync(path.join(ROOT, "js/game.js"), "utf8");
  assert.match(game, /store\.get\("team", 2\)/);
  assert.doesNotMatch(game, /store\.get\("team", 0\)/);
  const { GameStore, GarageDefaults } = load();
  assert.equal(GameStore.store.get("team", 2), GarageDefaults.get("team"));
  assert.equal(GarageDefaults.get("team"), 3);
});

test("pinFactorySeat lives on factory-seat.js, not the fixtures re-export", () => {
  // Re-exporting from fixtures.js marked ~120 specs rank-2 imported and
  // bloated the selected plan. Specs that need the pin import the helper.
  const fixtures = fs.readFileSync(path.join(ROOT, "tests/helpers/fixtures.js"), "utf8");
  assert.doesNotMatch(fixtures, /pinFactorySeat/);
  const helper = fs.readFileSync(path.join(ROOT, "tests/helpers/factory-seat.js"), "utf8");
  assert.match(helper, /export async function pinFactorySeat/);
  for (const spec of ["physics-characterization", "pit-lane", "understeer-cue", "ui-resize"]) {
    const src = fs.readFileSync(path.join(ROOT, `tests/specs/${spec}.spec.js`), "utf8");
    assert.match(src, /from "\.\.\/helpers\/factory-seat\.js"/, spec);
  }
});

test("a caller that edits what get() returned cannot rewrite the shipped default", () => {
  const { GameStore, GarageDefaults } = load();
  const store = GameStore.store;
  const before = JSON.stringify(GarageDefaults.get("parts.ferrari"));
  const p = store.get("parts.ferrari");
  assert.notEqual(p, GarageDefaults.get("parts.ferrari"), "get() must hand out a copy");
  p.engine = "PLAYER_EDIT";   // setup-sheet.js mutates the build it read, in place
  assert.equal(JSON.stringify(GarageDefaults.get("parts.ferrari")), before);
  assert.equal(store.get("parts.ferrari").engine, GarageDefaults.get("parts.ferrari").engine,
    "the next miss still answers the shipped build");
  const fresh = JSON.parse(before);
  assert.deepEqual(JSON.parse(JSON.stringify(store.get("parts.ferrari"))), fresh);
});

test("getStored answers what the player wrote, never a shipped default", () => {
  const { GameStore, GarageDefaults } = load();
  const store = GameStore.store;
  assert.ok(GarageDefaults.has("parts.legends"));
  assert.ok(store.get("parts.legends", null), "get() sees the shipped build");
  assert.equal(store.getStored("parts.legends"), undefined, "…but nothing was ever stored");
  store.set("parts.legends", { engine: "mine" });
  assert.deepEqual(JSON.parse(JSON.stringify(store.getStored("parts.legends"))), { engine: "mine" });
});

// Parts + Teams in a VM (used by the setup-sheet gate test).
function loadPartsVm() {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, String, JSON, isFinite, Map, Set });
  seedLog(ctx);
  ctx.window = ctx;
  ctx.Screens ??= screensStub((id) => ctx.document?.getElementById?.(id) ?? null);   // #7924 m8a
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js", "js/car/parts.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  return { ctx, ...vm.runInContext("({ Teams, Parts, M4 })", ctx) };
}
// A build every swap of which still ends over cap: the most expensive available option in
// every category. Built here, not read from the shipped defaults, so the gate test below does
// not depend on what the shipped builds cost (FREE BUILD is the default, which made the old
// "only while FREE BUILD ships on" tripwire unable to fail).
function overCapBuild(Teams, Parts) {
  // HAAS: the free-play cap is Parts.freeBudget(team) = works cost + BUDGET (#6572), and
  // Haas has the cheapest works car, so its dearest build is still far over its cap
  // (on McLaren the cap now covers every build).
  const team = Teams.LIST.find((t) => t.id === "haas");
  const build = {};
  for (const cat of Parts.CATALOG) {
    const avail = cat.options.filter((o) => Parts.isOptionAvailable(o, team));
    build[cat.id] = avail.reduce((a, o) => (o.cost > a.cost ? o : a), avail[0]).id;
  }
  const cost = Parts.getCost(build, team);
  let biggestSaving = 0;
  for (const cat of Parts.CATALOG) for (const o of cat.options) {
    if (!Parts.isOptionAvailable(o, team) || o.id === build[cat.id]) continue;
    biggestSaving = Math.max(biggestSaving, cost - Parts.getCost(Object.assign({}, build, { [cat.id]: o.id }), team));
  }
  return { team, key: "parts." + team.id, build, cost, biggestSaving };
}

test("setup sheet: a swap on an over-cap build is accepted only while G.unlimitedBudget", () => {
  // js/garage/setup-sheet.js rejects any swap whose total ends over cap —
  // downgrades included — unless unlimited. With the shipped builds over cap,
  // FREE BUILD is what makes a single row clickable.
  const { ctx, Teams, Parts } = loadPartsVm();
  const over = overCapBuild(Teams, Parts);
  const { team } = over, cap = Parts.freeBudget(team);
  assert.ok(over.cost - over.biggestSaving > cap,
    `the premise: no single swap can bring the build (${over.cost}) back under the cap (${cap}) — saving at most ${over.biggestSaving}`);
  const run = (unlimitedBudget) => {
    const dom = makeDom();
    const saved = [];
    const build = Object.assign({}, over.build);
    const catId = Parts.CATALOG.find((c) => c.options.length > 1
      && c.options.some((o) => o.id !== build[c.id] && Parts.isOptionAvailable(o, team))).id;
    const cat = Parts.CATALOG.find((c) => c.id === catId);
    const G = {
      $: (id) => dom.byId(id), els: { select: dom.byId("select"), overlay: dom.byId("overlay") },
      cssCol: () => "#fff", store: { get: (k, d) => (k === "garageTab" ? catId : d), set() {} },
      getTeamParts: () => build, saveTeamParts: (id, p) => saved.push([id, p[catId]]),
      getLiveryId: () => "default", saveLiveryId() {},
      getCustomLiveries: () => [], setCustomLiveries() {}, getLiveries: () => [], invalidateDecalTextures: null,
      teamIdx: Teams.LIST.indexOf(team), driverIdx: 0, soundOn: false, careerOwned: () => false, unlimitedBudget,
      peerSeats: () => [], teamSwatch: () => dom.document.createElement("span"),
      setTeamPicker() {}, openCustomize() {}, livDraftOverride: null, setupCam: { meshKey: "" }, setupPreviewOn: false,
    };
    Object.assign(ctx, {
      I18n: i18nStub(),
      document: Object.assign(Object.create(dom.document), { createTextNode: (t) => { const n = dom.document.createElement("span"); n.textContent = String(t); return n; } }),
      addEventListener() {}, removeEventListener() {}, setTimeout: () => 0, clearTimeout() {},
      MutationObserver: class { observe() {} },
      GameAudio: { uiTick() {}, uiSelect() {}, uiReject() {}, init() {} }, ScrollFade: { refresh() {} },
      Car3D: { appearanceParts: p => p, PART_STYLE_FIELDS: { aeroShape: "aero", floorShape: "floor" }, FINISH_SURFACE: { satin: {}, chrome: {} } },
      GarageExperience: { partSummary: () => () => {}, statsOf: (t) => t.stats || { speed: 85, accel: 85, cornering: 85, braking: 85 } },
      LiveryTex: { NUM_FONT_IDS: ["default", "block"], SPONSOR_PACK_IDS: ["default", "clean"] },
      PhysicsConsts: ctx.PhysicsConsts || { WET_GRIP: { rain: [1, 1.2, 1.4] } },
    });
    const tuneStore = new Map();
    ctx.GameStore = { store: { get: (key, fallback) => tuneStore.has(key) ? tuneStore.get(key) : fallback,
      set: (key, value) => value === undefined ? tuneStore.delete(key) : tuneStore.set(key, value) } };
    for (const file of ["js/garage/setup-tune.js", "js/garage/setup-experiments.js"])
      vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc(file) });
    const SetupUI = vm.runInContext(fs.readFileSync(path.join(ROOT, "js/garage/setup-sheet.js"), "utf8").replace(/^const\b/gm, "var")
      + "\n;SetupUI", ctx, { filename: absSrc("js/garage/setup-sheet.js") });
    const ui = SetupUI.create(G, G, G);   // the stub G also carries the CustomLiveries and menu deps
    ui.openSetup();
    const rows = dom.byId("cs-options").querySelectorAll(".cs-opt")
      .filter((r) => r.getAttribute("aria-pressed") === "false");
    assert.ok(rows.length > 0, "the active category lists swappable options");
    const startLen = saved.length;
    for (const r of rows) r.onclick();
    return { clicked: rows.length, accepted: saved.length - startLen, cat };
  };
  const capped = run(false), free = run(true);
  // Every swap that ends under cap is legal when capped; on a build this far over, none is.
  assert.equal(capped.accepted, 0, "capped: an over-cap build accepts no swap, downgrade or not");
  assert.equal(free.accepted, free.clicked, "G.unlimitedBudget: every swap is accepted");
});

test("a fresh install fields the first legend in his own period car, not the shipped build", async () => {
  const { createGame } = require("../../tools/lib/game-vm.cjs");
  const g = await createGame({});
  try {
    const { Legends } = g.ctx;
    const want = JSON.parse(JSON.stringify(Legends.parts(Legends.LIST[0].id)));
    assert.deepEqual(JSON.parse(JSON.stringify(g.G.getTeamParts("legends"))), want);
  } finally { g.close(); }
});

test("a fresh garage preserves the uploaded setup sheet, including deliberate tuning", () => {
  // The supplied Default.json intentionally tunes Mercedes ARBs to 6 / 5.
  // Preserve that setup rather than silently substituting the WORKS sheet.
  const { def } = readDefaults();
  const ctx = vm.createContext({
    Math, console, Object, Array, Number, JSON, isFinite,
    GameStore: { store: { get: (k, d) => (("setup." + k.replace(/^setup\./, "")) in def ? def["setup." + k.replace(/^setup\./, "")] : d), set() {} } },
    Log: { info() {}, warn() {}, debug() {}, error() {} },
  });
  ctx.window = ctx;
  ctx.Screens ??= screensStub((id) => ctx.document?.getElementById?.(id) ?? null);   // #7924 m8a
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js", "js/car/parts.js", "js/garage/setup-tune.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  const S = vm.runInContext("SetupTune", ctx);
  const shipped = Object.keys(def).filter((k) => k.startsWith("setup."));
  assert.ok(shipped.length > 0);
  for (const k of shipped) {
    const id = k.slice("setup.".length);
    for (const [field, value] of Object.entries(def[k])) {
      assert.equal(S.get(id)[field], value, `${k}.${field} must preserve the uploaded value`);
    }
  }
  assert.equal(S.isDefault("mercedes"), false, "the uploaded Mercedes tune differs from WORKS");
});
