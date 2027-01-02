import { test } from "node:test";
import { i18nStub } from "../helpers/i18n-stub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { ROOT } from "../helpers/root.mjs";
import { bootCareerSaveDoor } from "../helpers/career-save-door-boot.mjs";
import { POPULATED_AFTER_FULL } from "../helpers/save-migrate-ladder-helpers.mjs";
import { screensStub } from "../helpers/screens-stub.mjs";
import { ensureGameModes } from "../helpers/game-modes-vm.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { seedNativeDownload } from "../helpers/seed-native-download.mjs";
// The real Dom.paintPressed for the hand-built Dom stubs below (#9662).
const paintPressed = vm.runInContext("Dom.paintPressed", loadDom(vm.createContext({})));

// The REAL predicate from js/data/teams.js (not a hand copy that can drift from it).
const realIsReal = (() => {
  const c = vm.createContext({ console, Math, Object, Array, Number, String, JSON });
  ensureM4(c);
  vm.runInContext(readFileSync(join(ROOT, "js/data/teams.js"), "utf8"), c, { filename: absSrc("js/data/teams.js") });
  return vm.runInContext("Teams.isReal", c);
})();

function save(round, money) {
  return {
    v: 1, flavour: "driver", year: 2026, money, rep: 30, seat: 0,
    driver: { name: "A", code: "YOU", num: 99 }, seed: 1, team: "haas",
    season: { round, pts: {}, teamPts: {}, driverCodes: {} },
    owned: [], fitted: {}, results: [], history: [], dev: {}, tdev: {},
    seats: {}, offers: [], obj: null, budgetLvl: 0, facility: 0,
    moves: [], paidSponsors: [], deal: { salary: 0, bonusPt: 0 },
  };
}

const CAL10 = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].map((id) => ({ id }));
function load(options = {}) {
  const disk = options.disk || new Map([
    ["apex26.career.driver.0", JSON.stringify(save(1, 100))],
    ["apex26.careerSlot", JSON.stringify("driver:0")],
  ]);
  const listeners = new Map();
  const team = {
    id: "haas", tier: 4, stats: {},
    drivers: [{ name: "A", code: "AAA", num: 1 }, { name: "B", code: "BBB", num: 2 }],
  };
  const mirrorRows = options.mirrorRows || [];
  const mirrorDb = {
    objectStoreNames: { contains: () => true }, close() {},
    transaction(_name, mode) {
      if (mode === "readonly") return { objectStore: () => ({
        getAll() {
          const request = {};
          queueMicrotask(() => { request.result = mirrorRows; if (request.onsuccess) request.onsuccess(); });
          return request;
        },
      }) };
      const transaction = { objectStore: () => ({
        // Bounded mirror flush inventories existing rows in the readwrite
        // transaction before applying its batch, just like actual IndexedDB.
        getAll() {
          const request = {};
          queueMicrotask(() => {
            request.result = mirrorRows.map((row) => ({ ...row }));
            if (request.onsuccess) request.onsuccess();
          });
          return request;
        },
        // B5 flush reads prev via get() before put — refuse older lsOk:true.
        get(k) {
          const request = {};
          queueMicrotask(() => {
            const row = mirrorRows.find((r) => r && r.k === k);
            request.result = row;
            if (request.onsuccess) request.onsuccess();
          });
          return request;
        },
        put() {}, delete() {},
      }) };
      // Request success handlers run before transaction completion. Queue the
      // completion after the requests synchronously issued by mirrorFlush.
      queueMicrotask(() => queueMicrotask(() => { if (transaction.oncomplete) transaction.oncomplete(); }));
      return transaction;
    },
  };
  const indexedDB = options.mirrorRows ? { open() {
    const request = {};
    queueMicrotask(() => { request.result = mirrorDb; if (request.onsuccess) request.onsuccess(); });
    return request;
  } } : undefined;
  const ctx = vm.createContext({ I18n: i18nStub(),
    Math, JSON, Object, Array, String, Number, Date, Set, Map, Promise,
    isNaN, isFinite, parseInt, console, queueMicrotask, indexedDB,
    setTimeout: options.setTimeout || setTimeout, clearTimeout: options.clearTimeout || clearTimeout,
    AbortController: options.AbortController,
    navigator: options.navigator, document: options.document,
    window: options.window || { addEventListener: (name, fn) => listeners.set(name, fn) },
    localStorage: {
      getItem: (k) => options.getItem ? options.getItem(k, disk) : disk.has(k) ? disk.get(k) : null,
      removeItem: (k) => disk.delete(k),
      key: (i) => [...disk.keys()][i] ?? null,
      get length() { return disk.size; },
      setItem: (k, v) => options.setItem
        ? options.setItem(k, String(v), disk)
        : disk.set(k, String(v)),
    },
    Log: { warn() {}, info() {} },
    // the real isReal from js/data/teams.js; a beatRival goal walks the grid through it.
    Teams: { ink: (t) => t && t.color, POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1], LIST: [team],
             byId: (id) => (id === team.id ? team : undefined), isReal: realIsReal },
    // Ten rounds: fixture saves sit at rounds up to 9, and adoption caps a round at the calendar (#14127).
    Tracks: options.tracks || { LIST: CAL10, SEASON: CAL10, seasonIndex: () => 0 },
    Parts: { CATALOG: [], getFactorySetup: () => ({}), getCost: () => 0 },
  });
  vm.runInContext(readFileSync(join(ROOT, "js/core/hash32.js"), "utf8"), ctx, { filename: absSrc("js/core/hash32.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/data/driver-ratings.js"), "utf8"), ctx, { filename: absSrc("js/data/driver-ratings.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/save-migrate.js"), "utf8"), ctx, { filename: absSrc("js/career/save-migrate.js") });
  // SaveMigrate is frozen and store.js copies migrateCareer by value, so a spy
  // swaps that one export line in store.js's source (career.js reads it there).
  let storeSrc = readFileSync(join(ROOT, "js/core/store.js"), "utf8");
  if (options.wrapMigrate) {
    const line = "migrateCareer: SaveMigrate.migrateCareer,";
    if (!storeSrc.includes(line)) throw new Error("store.js no longer exports SaveMigrate.migrateCareer by value: move the spy");
    ctx.__spyMigrate = options.wrapMigrate(vm.runInContext("SaveMigrate.migrateCareer", ctx));
    storeSrc = storeSrc.replace(line, "migrateCareer: __spyMigrate,");
  }
  vm.runInContext(storeSrc, ctx, { filename: absSrc("js/core/store.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-planning.js"), "utf8"), ctx, { filename: absSrc("js/career/career-planning.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-market.js"), "utf8"), ctx, { filename: absSrc("js/career/career-market.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career.js"), "utf8"), ctx, { filename: absSrc("js/career/career.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-objectives.js"), "utf8"), ctx, { filename: absSrc("js/career/career-objectives.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/season-cal.js"), "utf8"), ctx, { filename: absSrc("js/career/season-cal.js") });
  return {
    Career: vm.runInContext("Career", ctx), disk, ctx,
    SeasonCal: vm.runInContext("SeasonCal", ctx),
    store: vm.runInContext("GameStore.store", ctx),
    SaveMigrate: vm.runInContext("SaveMigrate", ctx),
    foreign: (key) => listeners.get("storage")({ key, newValue: disk.get(key) }),
  };
}

test("migrateCareer coerces a corrupt deal, budget level and results ledger", () => {
  // A hand-edited or truncated save: `salary: "x"` reached settleRound's
  // arithmetic as NaN, a negative budgetLvl indexed below the table, and a
  // null row in `results` threw on the history screen's first `r.round`.
  const { SaveMigrate } = load();
  const c = SaveMigrate.migrateCareer({
    v: 1, flavour: "driver", team: "haas",
    deal: { salary: "x", bonusPt: "12", left: null, years: "2" },
    budgetLvl: -3,
    results: [null, 4, { round: 1, pos: 3 }, [1, 2], "row"],
  });
  assert.equal(c.deal.salary, 0);
  assert.equal(c.deal.bonusPt, 12);
  assert.equal(c.deal.left, 0);
  assert.equal(c.deal.years, 2);
  assert.equal(c.budgetLvl, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(c.results)), [{ round: 1, pos: 3 }]);
  assert.equal(c.team, "haas");
  assert.equal(SaveMigrate.migrateCareer({ v: 1, deal: "gold", team: 7 }).deal, null,
    "a non-object deal is dropped rather than coerced field by field");
  assert.equal(SaveMigrate.migrateCareer({ v: 1, team: 7 }).team, "haas",
    "a non-string team takes Career.start's default instead of null (the title menu upper-cases it at boot)");
});

test("year falls back to the first season for a missing, zero or junk value, and truncates a float", () => {
  // `career.year | 0 || 2026`: seasonIndex() subtracts year0 from it, so a
  // NaN here would make every era-dependent rule (regulations, legends,
  // contract expiry) read as season 0 forever, silently.
  const { SaveMigrate } = load();
  const year = (v) => SaveMigrate.migrateCareer({ v: 1, year: v }).year;
  assert.equal(year(undefined), 2026);
  assert.equal(year(0), 2026);
  assert.equal(year("abc"), 2026);
  assert.equal(year(NaN), 2026);
  assert.equal(year(2027.9), 2027, "a float year truncates rather than rounds");
  assert.equal(year("2028"), 2028, "a numeric string is still a year");
  assert.equal(year(2031), 2031);
});

test("remapPoints sanitises the per-round and finish records, not only pts", () => {
  // netPts() summed season.roundPts[id] raw — a string round score became
  // "25" + 0 concatenation and a NaN standing. roundMap/finishMap already
  // guarded the standalone save's resume(); the nested career championship
  // went through remapPoints, which never applied them.
  const { SaveMigrate } = load();
  const c = SaveMigrate.migrateCareer({
    v: 1,
    season: { round: 2, pts: { "haas:0": 43 }, teamPts: {}, driverCodes: {},
      roundPts: { "haas:0": [25, "18", -4, null], bogus: "x" },
      finishes: { "haas:0": [1, "2", 0.5, -1] } },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(c.season.roundPts)), { "haas:0": [25, 18, 0, 0] },
    "digit strings coerce like scoreMap; junk and negatives still zero");
  assert.deepEqual(JSON.parse(JSON.stringify(c.season.finishes)), { "haas:0": [1, 2, 0, 0] });
  const bare = SaveMigrate.migrateCareer({ v: 1, season: { round: 0, pts: {}, teamPts: {}, driverCodes: {} } });
  assert.deepEqual(JSON.parse(JSON.stringify(bare.season.roundPts)), {});
  assert.deepEqual(JSON.parse(JSON.stringify(bare.season.finishes)), {});
});

test("legacy migration preserves its source when the destination write hits quota", () => {
  const legacy = save(3, 500);
  const disk = new Map([["apex26.career", JSON.stringify(legacy)]]);
  let attempted = false;
  const { Career } = load({
    disk,
    setItem(key, value, target) {
      if (key === "apex26.career.driver.0") {
        attempted = true;
        const err = new Error("storage is full");
        err.name = "QuotaExceededError";
        throw err;
      }
      target.set(key, value);
    },
  });

  // load() is read-only. Drive the boot writer and check the quota path ran.
  const local = Career.persistMigrations();
  assert.ok(attempted, "the destination write must actually hit quota");
  assert.equal(local.money, legacy.money, "the session can still play the cached migration");
  assert.deepEqual(JSON.parse(disk.get("apex26.career")), legacy,
    "the only durable copy must remain under its legacy key");
  assert.equal(disk.has("apex26.career.driver.0"), false,
    "the session cache must not be mistaken for a durable migration");

  // On a fresh boot with space available, migrate the original disk copy.
  load({ disk }).Career.persistMigrations();
  assert.equal(JSON.parse(disk.get("apex26.career.driver.0")).money, legacy.money);
  assert.equal(disk.get("apex26.career"), "null");
});

test("legacy migration leaves damaged slots occupied even when their JSON values are falsy", () => {
  for (const damaged of ["false", "0", '""']) {
    const disk = new Map([
      ["apex26.career", JSON.stringify(save(3, 500))],
      ["apex26.career.driver.0", damaged],
    ]);
    const { Career } = load({ disk });
    assert.equal(Career.firstFree("driver"), 1);
    Career.persistMigrations();
    assert.equal(disk.get("apex26.career.driver.0"), damaged);
    assert.equal(JSON.parse(disk.get("apex26.career.driver.1")).money, 500);
    assert.equal(disk.get("apex26.career"), "null");
  }
});

test("legacy migration fills distinct free slots and retains the next source when full", () => {
  const disk = new Map([
    ["apex26.career", JSON.stringify(save(1, 100))],
    ["apex26.career.0", JSON.stringify(save(2, 200))],
    ["apex26.career.1", JSON.stringify(save(3, 300))],
    ["apex26.career.driver.1", "false"],
  ]);
  const { Career } = load({ disk });
  Career.persistMigrations();
  assert.equal(JSON.parse(disk.get("apex26.career.driver.0")).money, 100);
  assert.equal(disk.get("apex26.career.driver.1"), "false");
  assert.equal(JSON.parse(disk.get("apex26.career.driver.2")).money, 200);
  assert.equal(Career.firstFree("driver"), -1);
  assert.equal(disk.get("apex26.career.1"), JSON.stringify(save(3, 300)));
});

// #11281 H5: a migration killed between its slot write and the legacy clear
// left the same career in both keys; the next boot copied it into slot 1.
test("an interrupted legacy migration is finished, not relocated a second time", () => {
  const legacy = save(5, 500);
  const disk = new Map([
    ["apex26.career", JSON.stringify(legacy)],
    ["apex26.career.driver.0", JSON.stringify(legacy)],
  ]);
  const { Career } = load({ disk });
  Career.persistMigrations();   // the boot step that runs migrateSlots
  assert.equal(disk.has("apex26.career.driver.1"), false, "no duplicate career in the next slot");
  assert.equal(disk.get("apex26.career"), "null", "the legacy key is cleared");
  assert.equal(JSON.parse(disk.get("apex26.career.driver.0")).money, 500, "the migrated copy stays");
});

// #11281 H6: firstFree tests occupancy only; it never builds slot summaries.
test("firstFree and start({slot}) never run migrateCareer to find a free slot", () => {
  let calls = 0;
  const disk = new Map([
    ["apex26.career.driver.0", JSON.stringify(save(1, 100))],
    ["apex26.career.driver.2", JSON.stringify({ ...save(1, 100), v: "oops" })],
    ["apex26.careerSlot", JSON.stringify("driver:0")],
  ]);
  const { Career } = load({ disk, wrapMigrate: (real) => (c) => { calls++; return real(c); } });
  Career.load();
  calls = 0;
  assert.equal(Career.firstFree("driver"), 1, "slot 0 is used, slot 1 is free");
  assert.equal(Career.firstFree("myteam"), 0);
  assert.equal(calls, 0, "firstFree reads occupancy, not migrated summaries");
  const full = new Map([...disk, ["apex26.career.driver.1", JSON.stringify(save(2, 200))]]);
  assert.equal(load({ disk: full }).Career.firstFree("driver"), -1, "a damaged slot stays used, as slotInfo reports it");
  calls = 0;
  const started = Career.start({ flavour: "myteam", slot: 1 });
  assert.ok(started, "the explicit slot starts");
  assert.equal(calls, 1, "start({slot}) reads only its target slot once");
});

test("legacy migration preserves a save when its destination set is full", () => {
  const legacy = save(8, 800);
  const disk = new Map([["apex26.career", JSON.stringify(legacy)]]);
  for (let i = 0; i < 3; i++) {
    disk.set("apex26.career.driver." + i, JSON.stringify(save(i + 1, 100 + i)));
  }
  const { Career } = load({ disk });

  Career.load();
  assert.deepEqual(JSON.parse(disk.get("apex26.career")), legacy,
    "no free slot means defer migration, not delete the overflow save");
});

// #6327: an explicit marker the ladder rejects was moved to career.driver.0,
// its legacy key cleared, and the moved slot then read as damaged: the only
// copy sat where nothing opens it. Both legacy keys keep such a save in place.
for (const source of ["apex26.career", "apex26.career.2"]) {
  test(`legacy ${source} with an invalid version marker stays at its source key`, () => {
    const bad = { ...save(4, 400), v: "oops" };
    const disk = new Map([[source, JSON.stringify(bad)]]);
    const { Career } = load({ disk });
    Career.load();
    assert.deepEqual(JSON.parse(disk.get(source)), bad, "the unreadable save is kept verbatim");
    assert.equal(disk.has("apex26.career.driver.0"), false, "no damaged slot is created from it");
  });
  test(`legacy ${source} with a future version stays at its source key`, () => {
    const newer = { ...save(4, 400), v: 99 };
    const disk = new Map([[source, JSON.stringify(newer)]]);
    const { Career } = load({ disk });
    Career.load();
    assert.deepEqual(JSON.parse(disk.get(source)), newer);
    assert.equal(disk.has("apex26.career.driver.0"), false);
  });
  test(`legacy ${source} with no or a supported marker still migrates`, () => {
    for (const v of [undefined, 1, "2"]) {
      const old = save(5, 500);
      if (v === undefined) delete old.v; else old.v = v;
      const disk = new Map([[source, JSON.stringify(old)]]);
      const { Career } = load({ disk });
      const before = new Map(disk);
      Career.load();
      assert.deepEqual(disk, before, `v=${v}: a plain load() reads the legacy key and writes nothing (#7338 C)`);
      const c = Career.persistMigrations();   // the boot step moves it
      assert.equal(disk.get(source) ?? null, "null", `v=${v}: the legacy key is cleared after the move`);
      assert.equal(JSON.parse(disk.get("apex26.career.driver.0")).money, 500, `v=${v}: moved to the slot`);
      assert.equal(c && c.money, 500, `v=${v}: and it opens`);
    }
  });
}

test("an active career refuses to overwrite a newer foreign save", () => {
  const { Career, disk, foreign } = load();
  Career.load();
  Career.engage(true);
  const key = "apex26.career.driver.0";
  disk.set(key, JSON.stringify(save(9, 900)));
  foreign(key);
  assert.equal(Career.conflicted(), true);
  Career.save();
  const winner = JSON.parse(disk.get(key));
  assert.equal(winner.season.round, 9);
  assert.equal(winner.money, 900);
});

test("#12894 R1: a foreign write on the live slot while not engaged bumps the identity revision", () => {
  const { Career, disk, foreign } = load();
  Career.load();
  const before = Career.identityRevision();
  const key = "apex26.career.driver.0";
  disk.set(key, JSON.stringify(save(9, 900)));
  foreign(key);
  assert.equal(Career.conflicted(), false, "not engaged: the foreign save is adopted, not a conflict");
  assert.equal(Career.data().season.round, 9, "the adopted save is live");
  assert.ok(Career.identityRevision() > before, "liveries and era legality re-read the adopted save");
});

test("a conflicted career refuses grant/research so RAM does not drift from disk", () => {
  const { Career, disk, foreign } = load();
  Career.load();
  Career.engage(true);
  const key = "apex26.career.driver.0";
  const money = Career.data().money;
  disk.set(key, JSON.stringify(save(9, 900)));
  foreign(key);
  assert.equal(Career.conflicted(), true);
  assert.equal(Career.grant(50), null);
  assert.equal(Career.research({ id: "wing", cost: 1 }), false);
  assert.equal(Career.acceptOffer(0), null);
  assert.equal(Career.rollover(), null);
  assert.equal(Career.renewHire(1), false);
  assert.equal(Career.hireDriver("VER", 1), false);
  assert.equal(Career.data().money, money);
  assert.equal(Career.data().owned.indexOf("wing"), -1);
});

test("settleRound refuses a conflicted save before mutating results", () => {
  const { Career, disk, foreign } = load();
  Career.load();
  Career.engage(true);
  const career = Career.data();
  career.season.round = 1;
  const before = career.results.length;
  const money = career.money;
  const key = "apex26.career.driver.0";
  disk.set(key, JSON.stringify(save(9, 900)));
  foreign(key);
  assert.equal(Career.conflicted(), true);
  const player = { team: { id: "haas" }, retired: false, cuts: 0, penalty: 0, gridPos: 3 };
  const order = [player];
  assert.equal(Career.settleRound(order, player), null);
  assert.equal(career.results.length, before, "RAM must not record a round the disk will not keep");
  assert.equal(career.money, money);
  assert.equal(JSON.parse(disk.get(key)).season.round, 9);
});

test("career scoring checks its slot before championship points mutate", () => {
  const { Career, disk, foreign } = load();
  Career.load(); Career.engage(true);
  const local = Career.data();
  const key = "apex26.career.driver.0";
  disk.set(key, JSON.stringify(save(9, 900))); foreign(key);
  const player = { driverId: "haas:0", code: "YOU", team: { id: "haas" }, retired: false };
  assert.equal(Career.scoreRound([player], player), null);
  assert.equal(local.season.round, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(local.season.pts)), {});
  assert.equal(JSON.parse(disk.get(key)).money, 900);
});

test("career scoring commits points and settlement together on an unchanged slot", () => {
  const { Career, SeasonCal, disk } = load();
  Career.load(); Career.engage(true); SeasonCal.engage("career");
  const c = Career.data();
  c.season.round = 0;
  // Classified finishers only (BUGS.md B4 / SeasonCal.award) — a still-running
  // car must not take table points. Mark finished so the P1 fixture earns 25.
  const player = { driverId: "haas:0", code: "YOU", team: { id: "haas" }, retired: false,
    finished: true, cuts: 0, penalty: 0, gridPos: 1 };
  const result = Career.scoreRound([player], player);
  assert.ok(result && result.save.ok);
  assert.equal(c.season.round, 1);
  assert.equal(c.season.pts["haas:0"], 25);
  assert.equal(c.results.length, 1);
  const durable = JSON.parse(disk.get("apex26.career.driver.0"));
  assert.equal(durable.season.round, 1);
  assert.equal(durable.results.length, 1);
});

test("a revision changing after award staging leaves the live season alias untouched", () => {
  const { Career, SeasonCal, disk, store, foreign } = load();
  Career.load(); Career.engage(true); SeasonCal.engage("career");
  const career = Career.data();
  career.season.round = 0;
  const alias = career.season, before = JSON.stringify(career);
  const key = "apex26.career.driver.0";
  const originalRev = store.keyRevision.bind(store);
  let reads = 0;
  store.keyRevision = (k) => {
    if (k === "career.driver.0" && ++reads === 2) {
      disk.set(key, JSON.stringify(save(9, 900))); foreign(key);
    }
    return originalRev(k);
  };
  const player = { driverId: "haas:0", code: "YOU", team: { id: "haas" }, retired: false };
  assert.equal(Career.scoreRound([player], player), null);
  assert.equal(reads, 2);
  assert.equal(career.season, alias);
  assert.equal(JSON.stringify(career), before);
  assert.equal(JSON.parse(disk.get(key)).money, 900);
});

test("a rejected settlement rolls back staged points and economy in place", () => {
  const { Career, SeasonCal, disk, store, foreign } = load();
  Career.load(); Career.engage(true); SeasonCal.engage("career");
  const career = Career.data();
  career.season.round = 0;
  const alias = career.season, before = JSON.stringify(career);
  const key = "apex26.career.driver.0";
  const originalRev = store.keyRevision.bind(store);
  let reads = 0;
  store.keyRevision = (k) => {
    if (k === "career.driver.0" && ++reads === 3) {
      disk.set(key, JSON.stringify(save(9, 900))); foreign(key);
    }
    return originalRev(k);
  };
  const player = { driverId: "haas:0", code: "YOU", team: { id: "haas" }, retired: false,
    cuts: 0, penalty: 0, gridPos: 1 };
  assert.equal(Career.scoreRound([player], player), null);
  assert.ok(reads >= 3);
  assert.equal(career.season, alias);
  assert.equal(JSON.stringify(career), before);
  assert.equal(Career.conflicted(), true);
  assert.equal(JSON.parse(disk.get(key)).money, 900);
});

test("a conflicted career cannot be cleared or deleted, including from a stale slot card", () => {
  const { Career, disk, foreign } = load();
  Career.load(); Career.engage(true);
  const key = "apex26.career.driver.0";
  const seen = Career.slotRevision("driver", 0);
  disk.set(key, JSON.stringify(save(9, 900))); foreign(key);
  assert.equal(Career.clear().reason, "conflict");
  assert.equal(Career.deleteSlot("driver", 0, seen).reason, "conflict");
  assert.equal(JSON.parse(disk.get(key)).money, 900);
  const other = "apex26.career.driver.1";
  disk.set(other, JSON.stringify(save(2, 200)));
  const otherSeen = Career.slotRevision("driver", 1);
  disk.set(other, JSON.stringify(save(3, 300))); foreign(other);
  assert.equal(Career.deleteSlot("driver", 1, otherSeen).reason, "conflict");
  assert.equal(JSON.parse(disk.get(other)).money, 300);
});

test("deleting another slot keeps the live save's conflict status (#10656 K3)", () => {
  const { Career, disk, foreign } = load();
  Career.load(); Career.engage(true);
  const key = "apex26.career.driver.0";
  disk.set(key, JSON.stringify(save(9, 900))); foreign(key);
  Career.save();
  const before = Career.saveStatus();
  assert.equal(before.ok, false);
  assert.equal(before.reason, "conflict");
  disk.set("apex26.career.driver.1", JSON.stringify(save(2, 200)));
  const del = Career.deleteSlot("driver", 1);
  assert.equal(del.ok, true, "the other slot's delete itself succeeds");
  assert.equal(disk.get("apex26.career.driver.1"), "null");
  assert.equal(Career.saveStatus().ok, false, "the live conflict still reads as not saved");
  assert.equal(Career.saveStatus().reason, "conflict");
  assert.equal(Career.conflicted(), true);
});

test("a stale card's refused delete of another slot leaves the live save's status alone (#10656 K3)", () => {
  const { Career, disk, foreign } = load();
  Career.load(); Career.engage(true);
  Career.save();
  assert.equal(Career.saveStatus().ok, true);
  const other = "apex26.career.driver.1";
  disk.set(other, JSON.stringify(save(2, 200)));
  const seen = Career.slotRevision("driver", 1);
  disk.set(other, JSON.stringify(save(3, 300))); foreign(other);
  assert.equal(Career.deleteSlot("driver", 1, seen).reason, "conflict");
  assert.equal(Career.saveStatus().ok, true, "the live save was not refused");
  assert.equal(Career.conflicted(), false);
});

test("quota-refused clear and deletion report session-only outcomes", () => {
  const opts = { setItem(key, value, target) {
    if (key.startsWith("apex26.career.driver.") && value === "null") {
      const err = new Error("full"); err.name = "QuotaExceededError"; throw err;
    }
    target.set(key, value);
  } };
  const a = load(opts);
  a.Career.load();
  const clear = a.Career.clear();
  assert.equal(clear.ok, true);
  assert.equal(clear.durable, false);
  assert.equal(a.Career.active(), false, "session cache still follows the requested deletion");
  assert.equal(JSON.parse(a.disk.get("apex26.career.driver.0")).money, 100, "disk still has the save");
  const b = load(opts);
  b.Career.load();
  const del = b.Career.deleteSlot("driver", 0, b.Career.slotRevision("driver", 0));
  assert.equal(del.ok, true);
  assert.equal(del.durable, false);
  assert.equal(JSON.parse(b.disk.get("apex26.career.driver.0")).money, 100);
});

// Press the REAL hub BACK (#cr-back) and read the title's STANDINGS chip.
// `standalone` is the standalone SEASON save on disk (null: none). The chip is
// shown only for a standalone season that is under way and not finished; the
// career's own progress must never reveal it.
function pressHubBack(standalone, startHidden) {
  const tracks = ["a", "b", "c"].map((id) => ({ id, name: "Circuit " + id }));
  const disk = new Map([
    ["apex26.career.driver.0", JSON.stringify(save(2, 100))],
    ["apex26.careerSlot", JSON.stringify("driver:0")],
  ]);
  if (standalone) disk.set("apex26.season", JSON.stringify(standalone));
  const { Career, ctx } = load({ disk, tracks: { LIST: tracks, SEASON: tracks, seasonIndex: () => 0 } });
  const dom = makeDom();
  ctx.document = dom.document;
  ctx.Screens = screensStub(dom.byId);   // #7924 m8a
  ctx.Dom = { paintPressed, el: (tag, cls = "", text = "") => {
    const n = dom.document.createElement(tag); n.className = cls; n.textContent = text; return n;
  } };
  ctx.ScrollFade = { refresh() {} };
  vm.runInContext('Teams.LIST[0].name = "Haas";', ctx);
  Career.load(); Career.engage(true);
  const calls = [];
  const G = { $: dom.byId, els: { overlay: dom.byId("overlay") }, cssCol: () => "#fff", soundOn: false,
    season: { round: 2 },   // the career weekend's season object, which BACK must replace
    qualiClear: () => calls.push("qualiClear"), refreshCareerButton: () => calls.push("refresh"),
    openCareer() {}, openGarage() {} };
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-planning-ui.js"), "utf8"), ctx, { filename: absSrc("js/career/career-planning-ui.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-guide.js"), "utf8"), ctx, { filename: absSrc("js/career/career-guide.js") });   // CareerGuide (#9277 m1)
  ensureGameModes(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-ui.js"), "utf8"), ctx, { filename: absSrc("js/career/career-ui.js") });
  const screen = vm.runInContext("CareerScreen", ctx).create(G);
  screen.openHub();
  const chip = dom.byId("mb-standings");
  chip.hidden = startHidden;   // callers start it opposite to what BACK must leave
  dom.byId("cr-back").onclick();
  return { chip, G, calls, dom };
}

test("slotRevision and deleteSlot tolerate a store without keyRevision", () => {
  const disk = new Map([["apex26.career.driver.0", JSON.stringify(save(1, 100))], ["apex26.careerSlot", JSON.stringify("driver:0")]]);
  const { Career, store } = load({ disk });
  delete store.keyRevision;
  assert.doesNotThrow(() => Career.slotRevision("driver", 0));
  assert.equal(Career.slotRevision("driver", 0), null);
  assert.doesNotThrow(() => Career.deleteSlot("driver", 0, null));
});

test("career hub BACK hides the title STANDINGS chip from the standalone season", () => {
  // No standalone season: the career's round-2 progress must not show the chip.
  const bare = pressHubBack(null, false);
  assert.equal(bare.dom.byId("career").hidden, true, "BACK closed the career screen");
  assert.equal(bare.G.flow, "gp");
  assert.deepEqual(bare.calls, ["qualiClear", "refresh"]);
  assert.equal(bare.G.season.round, 0, "G.season is the standalone season again, not the career's");
  assert.equal(bare.chip.hidden, true, "no standalone season under way: STANDINGS stays hidden");
  // A standalone season under way (round 1 of 3): BACK shows its chip.
  const live = pressHubBack({ round: 1, config: { trackIds: ["a", "b", "c"] },
    pts: {}, teamPts: {}, driverCodes: {} }, true);
  assert.equal(live.G.season.round, 1);
  assert.equal(live.chip.hidden, false, "a standalone season under way: STANDINGS is shown");
  // A finished standalone season (round 3 of 3): nothing left to stand in.
  const done = pressHubBack({ round: 3, config: { trackIds: ["a", "b", "c"] },
    pts: {}, teamPts: {}, driverCodes: {} }, false);
  assert.equal(done.G.season.round, 3);
  assert.equal(done.chip.hidden, true, "a finished standalone season: STANDINGS stays hidden");
  const src = readFileSync(join(ROOT, "js/career/career-ui.js"), "utf8");
  assert.match(src, /\$\("cr-go"\)\.disabled = Career\.conflicted\(\)/);
});

test("outside active play a foreign live-slot save refreshes Career's object", () => {
  const { Career, disk, foreign } = load();
  Career.load();
  const key = "apex26.career.driver.0";
  disk.set(key, JSON.stringify(save(7, 700)));
  foreign(key);
  assert.equal(Career.conflicted(), false);
  assert.equal(Career.data().season.round, 7);
  assert.equal(Career.data().money, 700);
});

test("a restored non-default career and its pointer reconcile in the current boot", async () => {
  const disk = new Map();
  const recovered = { ...save(4, 444), flavour: "myteam" };
  const { Career, store } = load({
    disk,
    mirrorRows: [
      { k: "apex26.career.myteam.2", v: JSON.stringify(recovered) },
      { k: "apex26.careerSlot", v: JSON.stringify("myteam:2") },
    ],
  });

  assert.equal(Career.load(), null, "the synchronous boot read predates IndexedDB");
  await store.mirror.ready;
  assert.equal(Career.active(), true);
  assert.equal(Career.slot().flavour, "myteam");
  assert.equal(Career.slot().i, 2);
  assert.equal(Career.data().money, 444);
  assert.equal(Career.data().season.round, 4);
});

test("the title menu refreshes after a restored career batch selects its slot", () => {
  const title = readFileSync(join(ROOT, "js/ui/title-menu.js"), "utf8");
  assert.match(title, /restoredBatch[\s\S]{0,300}refresh\(\)/);
});

// Boot the REAL TitleMenu.create(G), capture the store subscriber it registers,
// and fire it with a restored IndexedDB batch that brought `season` back.
// `open` names the session-entry screen showing (null: only the title is up).
function fireSeasonRestore(open) {
  const dom = makeDom();
  for (const id of ["race-settings", "select", "loading"]) {
    dom.document.body.appendChild(dom.byId(id));
    dom.byId(id).hidden = id !== open;
  }
  if (open === "loading-phase") { dom.byId("loading").hidden = true; dom.byId("loading").dataset.phase = "boot"; }
  const restored = { round: 4, restored: true };
  let loads = 0, refreshed = 0;
  const ctx = vm.createContext({
    document: dom.document, Log: { info() {} },
    Career: { data: () => null, inCareer: () => false },
    SeasonCal: { load: () => { loads++; return restored; } },
    Tracks: { SEASON: [] }, Teams: { ink: (t) => t && t.color, LIST: [], byId: () => undefined },
  });
  vm.runInContext(readFileSync(join(ROOT, "js/ui/title-menu.js"), "utf8"), ctx, { filename: absSrc("js/ui/title-menu.js") });
  const subs = [];
  const before = { round: 1, entry: true };
  const G = { $: dom.byId, season: before, seasonMode: false,
    store: { subscribe: (fn) => subs.push(fn), raw: () => null },
    daily: { plan: () => ({ trackName: "Monza", weather: "dry" }) },
    refreshCareerButton: () => { refreshed++; },
    openCareerSlots() {}, openCareer() {}, openTimeTrialPicker() {} };
  vm.runInContext("TitleMenu", ctx).create(G);
  assert.equal(subs.length, 1, "TitleMenu registers one store subscriber");
  subs[0]({ restoredBatch: true, keys: ["season"] });
  return { G, before, restored, loads, refreshed };
}

test("title-menu season hydrate skips when a session entry is already open", () => {
  // IndexedDB season restore must not mutate G.season during
  // select / race-settings / loading: entrySettings() was snapshotted already.
  for (const open of ["race-settings", "select", "loading", "loading-phase"]) {
    const r = fireSeasonRestore(open);
    assert.equal(r.G.season, r.before, `${open} is open: the restore leaves G.season alone`);
    assert.equal(r.loads, 0, `${open} is open: SeasonCal.load() is not called`);
    assert.equal(r.refreshed, 1, "the career button still repaints");
  }
  // Only the title is up: the restored season is hydrated.
  const idle = fireSeasonRestore(null);
  assert.equal(idle.loads, 1);
  assert.equal(idle.G.season, idle.restored, "no entry open: G.season is the restored season");
  assert.equal(idle.refreshed, 1);
});

test("missing calendar preserves exact raw JSON through reads, save, mutation and slot switch", () => {
  const original = save(1, 250);
  original.season.calIds = ["a", "gone"];
  original.season.roundPts = { "haas:0": [10, 4] };
  original.season.finishes = { "haas:0": [1, 0, 0, 1] };
  original.results = [{ r: 0, p: 1, pts: 10 }, { r: 1, p: 4, pts: 4 }];
  const raw = JSON.stringify(original, null, 2);
  const disk = new Map([["apex26.career.driver.0", raw], ["apex26.careerSlot", JSON.stringify("driver:0")]]);
  const { Career } = load({ disk });
  Career.load(); Career.engage(true);
  assert.equal(Career.inCareer(), false);
  assert.equal(Career.conflicted(), true);
  assert.equal(Career.planning().protection().raw, raw);
  assert.equal(Career.grant(99), null);
  Career.save(); Career.state(); Career.useSlot("driver", 1); Career.useSlot("driver", 0);
  assert.equal(disk.get("apex26.career.driver.0"), raw);
  assert.equal(Career.planning().adopt(), true);
  assert.deepEqual(Array.from(Career.data().season.calIds), ["a"]);
  // Scored races of a removed circuit stay as career achievements (the tip's
  // archivedCircuit rule): the round index goes, the result and its circuit id stay.
  const kept = Array.from(Career.data().results);
  assert.equal(kept.length, 2);
  assert.equal(kept[0].r, 0);
  assert.equal(kept[1].archivedCircuit, "gone");
  assert.deepEqual(Array.from(Career.data().season.finishes["haas:0"]), [1, 0, 0, 1], "partial adoption retains scored achievements and countback");
  assert.equal("r" in kept[1], false);
  assert.equal(Career.conflicted(), false);
});

test("all missing and malformed calendar stamps are read-only; explicit adoption resets progress", () => {
  for (const ids of [["gone"], ["a", "a"], "broken", null]) {
    const original = save(1, 250); original.season.calIds = ids;
    original.season.pts = { "haas:1": 25 };
    original.season.teamPts = { haas: 25 };
    original.season.roundPts = { "haas:1": [25] };
    original.season.finishes = { "haas:1": [1], "haas:0": [] };
    original.results = [{ r: 0, pts: 10, p: 1 }];
    const raw = JSON.stringify(original);
    const disk = new Map([["apex26.career.driver.0", raw]]);
    const { Career, SeasonCal } = load({ disk }); Career.load();
    assert.equal(disk.get("apex26.career.driver.0"), raw);
    assert.equal(Career.planning().adopt(), true);
    const season = Career.data().season;
    assert.equal(season.round, 0);
    for (const key of ["pts", "teamPts", "roundPts", "finishes"]) assert.deepEqual(Object.keys(season[key]), []);
    assert.equal(SeasonCal.rank(season, "haas:1", "haas:0"), 1, "discarded wins cannot break a fresh season's tie");
    assert.equal(Career.data().results.length, 0);
    assert.deepEqual(JSON.parse(disk.get("apex26.career.driver.0")).season.finishes, {});
  }
});

test("calendar adoption refuses newer stored revision and compares local versus stored without writes", () => {
  const original = save(1, 250); original.season.calIds = ["a", "gone"];
  const disk = new Map([["apex26.career.driver.0", JSON.stringify(original)]]);
  const { Career, foreign } = load({ disk }); Career.load();
  const newer = save(0, 777); disk.set("apex26.career.driver.0", JSON.stringify(newer));
  // Protected career cannot engage, so invalidation reloads immediately; emulate a
  // stale revision without event to exercise the exact-write comparison contract.
  const cmp = Career.planning().comparison();
  assert.equal(cmp.localSummary.money, 250); assert.equal(cmp.storedSummary.money, 777);
  assert.equal(JSON.parse(cmp.rawLocal).money, 250);
  // A stored copy missing season/money/rep must summarise as finite numbers (no NaN/undefined card).
  disk.set("apex26.career.driver.0", JSON.stringify({ year: 2026, team: "haas" }));
  const sparse = Career.planning().comparison().storedSummary;
  assert.deepEqual([sparse.round, sparse.money, sparse.rep], [0, 0, 0]);
  disk.set("apex26.career.driver.0", JSON.stringify(newer));
  foreign("apex26.career.driver.0");
  assert.equal(Career.planning().adopt(), false);
  assert.equal(JSON.parse(disk.get("apex26.career.driver.0")).money, 777);
});

test("v1 migration defaults Standard and original sponsor; v2 validates choices and stake", () => {
  const { SaveMigrate } = load();
  const old = save(0, 100); old.briefStake = { committed: true }; old.sponsorPicks = { "2026:0": 1 };
  const legacy = SaveMigrate.migrateCareer(old);
  assert.equal(legacy.v, SaveMigrate.CAREER_V); assert.equal(legacy.briefStake, null);
  assert.equal(Object.keys(legacy.sponsorPicks).length, 0);
  const modern = save(0, 100); modern.v = 2;
  modern.briefStake = { year: 2026, round: 0, committed: true, escrow: 99999 };
  modern.sponsorPicks = { "2026:0": 1, bad: 1, "2026:1": 8 };
  const migrated = SaveMigrate.migrateCareer(modern);
  assert.equal(migrated.briefStake.escrow, 0);
  assert.deepEqual(Object.keys(migrated.sponsorPicks), ["2026:0"]);
});

test("quota-failed calendar adoption retains original through slot switching and unsupported future versions refuse adoption", () => {
  for (const future of [false, true]) {
    const original = save(1, 250); original.season.calIds = ["a", "gone"];
    if (future) original.v = 999;
    const raw = JSON.stringify(original);
    const disk = new Map([["apex26.career.driver.0", raw]]);
    const { Career } = load({ disk, setItem(k, v, d) {
      if (k === "apex26.career.driver.0") throw new DOMException("full", "QuotaExceededError");
      d.set(k, v);
    } });
    Career.load();
    if (future) {   // a newer build's save is unsupported, not calendar-protected: never loaded, never touched
      assert.equal(Career.active(), false); assert.equal(Career.planning().adopt(), false);
      assert.equal(disk.get("apex26.career.driver.0"), raw); continue;
    }
    assert.equal(Career.planning().adopt(), false);
    assert.equal(disk.get("apex26.career.driver.0"), raw);
    Career.useSlot("driver", 1); Career.useSlot("driver", 0);
    assert.equal(Career.planning().protection().raw, raw);
    assert.equal(Career.data().season.calIds.length, 2);
    assert.equal(disk.get("apex26.career.driver.0"), raw);
  }
});

test("refused calendar adoption leaves cache and retry ownership on the original scored save", () => {
  for (const ids of [["a", "gone"], ["gone"]]) {
    const original = save(1, 250); original.season.calIds = ids;
    original.season.pts = { "haas:0": 25 }; original.season.finishes = { "haas:0": [1] };
    original.results = [{ r: 0, p: 1, pts: 25 }];
    const key = "apex26.career.driver.0", raw = JSON.stringify(original, null, 2);
    const disk = new Map([[key, raw]]); let refuse = true;
    const { Career, store } = load({ disk, setItem(k, v, d) {
      if (refuse) throw new DOMException("full", "QuotaExceededError");
      d.set(k, v);
    } });
    Career.load();
    const view = Career.data(), cached = store.get("career.driver.0"), revision = store.keyRevision("career.driver.0");
    store.write("unrelated", { session: "keep-me" });
    assert.equal(Career.planning().adopt(), false);
    assert.equal(Career.data(), view); assert.equal(Career.conflicted(), true);
    assert.equal(Career.saveStatus().durable, false);
    assert.equal(store.get("career.driver.0"), cached);
    assert.equal(store.keyRevision("career.driver.0"), revision);
    assert.deepEqual(JSON.parse(JSON.stringify(cached)), original);
    assert.deepEqual(Array.from(store.failedKeys(), (r) => r.key), ["unrelated"]);
    refuse = false;
    const retried = store.retryFailed(); assert.equal(retried.retried, 1); assert.equal(retried.durable, true);
    assert.equal(disk.get(key), raw);
    assert.deepEqual(JSON.parse(disk.get("apex26.unrelated")), { session: "keep-me" });
    Career.load();
    assert.deepEqual(Array.from(Career.data().season.calIds), ids);
    assert.equal(Career.data().results.length, 1); assert.equal(Career.data().season.pts["haas:0"], 25);
    assert.equal(Career.planning().protection().raw, raw);
    assert.equal(Career.planning().adopt(), true, "a later explicit adoption succeeds when storage recovers");
    assert.equal(Career.saveStatus().durable, true);
  }
});

test("public start preserves protected live save, refuses all protected targets, and explicit deletion frees slot", () => {
  const original = save(1, 250); original.season.calIds = ["a", "gone"];
  const raw = JSON.stringify(original, null, 2);
  const disk = new Map([["apex26.career.driver.0", raw], ["apex26.careerSlot", JSON.stringify("driver:0")]]);
  const { Career } = load({ disk }); Career.load();
  const originalView = Career.data();
  assert.equal(Career.start({ flavour: "driver", slot: 0 }), null);
  assert.equal(Career.data(), originalView);
  assert.equal(disk.get("apex26.career.driver.0"), raw);
  assert.equal(disk.get("apex26.careerSlot"), JSON.stringify("driver:0"));
  assert.ok(Career.start({ flavour: "driver", slot: 1, teamId: "haas" }));
  assert.equal(disk.get("apex26.career.driver.0"), raw);
  assert.equal(Career.start({ flavour: "driver", slot: 0 }), null);
  assert.equal(Career.slot().i, 1);
  assert.equal(disk.get("apex26.career.driver.0"), raw);
  Career.useSlot("driver", 0);
  assert.equal(Career.deleteSlot("driver", 0).durable, true);
  assert.ok(Career.start({ flavour: "driver", slot: 0, teamId: "haas" }));
});

test("explicit null stamp and huge future version preserve raw and block public overwrite", () => {
  for (const props of [{ v: 2, calIds: null }, { v: 4294967298, calIds: ["a"] }]) {
    const original = save(1, 250); original.v = props.v; original.season.calIds = props.calIds;
    const raw = JSON.stringify(original);
    const disk = new Map([["apex26.career.driver.0", raw]]);
    const { Career } = load({ disk }); Career.load();
    assert.equal(Career.conflicted(), props.v <= 2);   // a future version is unsupported (never loaded), not calendar-protected
    assert.equal(disk.get("apex26.career.driver.0"), raw);
    assert.equal(Career.start({ flavour: "driver", slot: 0 }), null);
    assert.equal(disk.get("apex26.career.driver.0"), raw);
    if (props.v > 2) assert.equal(Career.planning().adopt(), false);
  }
});

test("calendar adoption carries current paid escrow and weekend lock to the remapped round", () => {
  for (const ids of [["gone", "a"], ["gone", "alsoGone"], null]) {
    const original = save(1, 200); original.v = 2;
    original.season.calIds = ids; original.season.startedRound = 1;
    original.briefStake = { year: 2026, round: 1, committed: true, escrow: 50 };
    original.objPick = { round: 1, i: 2 };
    const disk = new Map([["apex26.career.driver.0", JSON.stringify(original)]]);
    const { Career } = load({ disk }); Career.load();
    assert.equal(Career.planning().adopt(), true);
    assert.equal(Career.data().money, 200);
    assert.equal(Career.data().briefStake.round, 0);
    assert.equal(Career.data().briefStake.escrow, 50);
    assert.equal(Career.planning().stake(0), 50);
    assert.equal(Career.objectiveLocked(), true);
    assert.equal(Career.planning().chooseStake(false), false);
    assert.equal(Career.data().objPick.round, 0);
  }
});

// Execute the actual planning UI with a small DOM; source-text references alone
// cannot prove that recovery actions download the right snapshot or require consent.
function planningUiFixture({ I18n = i18nStub(), protectedSave = false, conflict = false, locked = false, emptyCatalog = false, short = false, free = false, refuse = false } = {}) {
  class Node {
    constructor(tag, cls = "", text = "") { this.tag = tag; this.className = cls; this.textContent = text; this.children = []; this.attrs = {}; }
    appendChild(n) { n.parentNode = this; this.children.push(n); return n; }
    append(...nodes) { nodes.forEach((n) => this.appendChild(n)); }
    setAttribute(k, v) { this.attrs[k] = v; }
    click() { if (!this.disabled && this.onclick) this.onclick(); if (this.tag === "a") downloads.push({ name: this.download, blob: blobs.get(this.href) }); }
    remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((n) => n !== this); }
  }
  const downloads = [], blobs = new Map(), revoked = [], calls = { reload: [], adopt: 0, rebuild: 0, stake: [], sponsor: [], cash: [], refused: 0 };
  let adoptSucceeds = false;
  const el = (tag, cls, text) => new Node(tag, cls, text);
  const localRaw = '{"money":250,"season":{"calIds":["gone"]}}';
  const storedRaw = '{"money":777,"season":{"calIds":["a"]}}';
  const p = {
    protection: () => protectedSave ? { missing: ["gone"], raw: localRaw } : null,
    comparison: () => ({ rawLocal: localRaw, rawStored: storedRaw,
      localSummary: { year: 2026, team: "haas", round: 1, money: 250, rep: 30, results: 1 },
      storedSummary: { year: 2026, team: "haas", round: 2, money: 777, rep: 40, results: 2 } }),
    adopt: () => { calls.adopt++; return adoptSucceeds; },
    transition: () => ({ name: "POWERTRAIN FREEZE", seasons: 1, changes: [{ category: "Engine", from: "Premium", to: "Stock" }] }),
    sponsorOffers: () => [{ i: 0, chosen: true, label: "Clean 4 rounds", pay: 400 }, { i: 1, chosen: false, label: "Score 3 points", pay: 450 }],
    chooseSponsor: (i) => { calls.sponsor.push(i); return !refuse; },
    lastSponsor: () => ({ met: false, label: "Clean 4 rounds", done: 3, need: 4, pay: 400 }),
    stake: () => 0, stakeShort: () => short, chooseStake: (v) => { calls.stake.push(v); return refuse ? false : !(v && short); },
    factory: () => ({ savings: emptyCatalog ? 0 : 21, count: emptyCatalog ? 0 : 2 }),
    cash: (price, wages) => { calls.cash.push([price, wages]); return { afterPurchase: 1000 - price, wages: wages ?? 95, low: Math.max(0, 905 - price), high: 2800 - price }; },
  };
  const Career = { planning: () => p, conflicted: () => conflict, load: (opts) => calls.reload.push(opts),
    sponsor: () => ({ possible: false, start: 0 }), objectiveLocked: () => locked, round: () => 0, facilityCost: () => 3000,
    freeMoney: () => free, OBJ_BONUS: 150 };
  const CareerPlanning = { STAKE: 50 };
  const ctx = vm.createContext({ I18n, Career, CareerPlanning, Dom: { el, paintPressed }, Blob,
    document: { body: new Node("body"), createElement: (tag) => new Node(tag) },
    URL: { createObjectURL: (blob) => { const id = "blob:" + blobs.size; blobs.set(id, blob); return id; }, revokeObjectURL: (id) => revoked.push(id) },
    setTimeout: (fn) => { fn(); return 0; },
  });
  seedNativeDownload(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-planning-ui.js"), "utf8"), ctx, { filename: absSrc("js/career/career-planning-ui.js") });
  const UI = vm.runInContext("CareerPlanningUI", ctx);
  const left = new Node("div"), objective = new Node("div"), factory = new Node("button");
  const row = (label, value) => el("div", "", label + ": " + value);
  UI.append({ left, objective, factory, rebuild: () => calls.rebuild++, el, row, saveRefused: () => { calls.refused++; return true; } });
  const walk = (n) => [n, ...n.children.flatMap(walk)];
  const button = (label, root = left) => walk(root).find((n) => n.tag === "button" && n.textContent === label);
  const text = (root) => walk(root).map((n) => n.textContent).join("\n");
  return { UI, left, objective, factory, calls, downloads, revoked, button, text, localRaw, storedRaw, permitAdoption: () => { adoptSucceeds = true; } };
}

test("actual planning recovery UI exports different local/stored JSON, reloads without automatic adoption", async () => {
  const f = planningUiFixture({ conflict: true });
  assert.match(f.text(f.left), /This tab:.*250 cr/); assert.match(f.text(f.left), /Stored save:.*777 cr/);
  assert.equal(f.calls.adopt, 0); assert.equal(f.calls.reload.length, 0);
  f.button("Download this tab's JSON").click(); f.button("Download stored JSON").click();
  assert.equal(await f.downloads[0].blob.text(), f.localRaw);
  assert.equal(await f.downloads[1].blob.text(), f.storedRaw);
  assert.deepEqual(f.downloads.map((x) => x.name), ["apex26-career-local.json", "apex26-career-stored.json"]);
  assert.equal(f.revoked.length, 2); assert.equal(f.calls.adopt, 0);
  f.button("Reload stored save").click();
  // Career.load() takes no options (#11282 H1 dropped the dead {persist:false}); no onReload here, so it repaints.
  assert.equal(f.calls.reload.length, 1); assert.equal(f.calls.reload[0], undefined); assert.equal(f.calls.rebuild, 1);
  assert.equal(f.calls.adopt, 0);
});

test("actual protected UI requires two taps to adopt, reports failure and rebuilds only on success", async () => {
  const f = planningUiFixture({ protectedSave: true });
  assert.match(f.text(f.left), /read-only.*gone/);
  f.button("Download original saved JSON").click(); assert.equal(await f.downloads[0].blob.text(), f.localRaw);
  const adopt = f.button("Adopt available calendar…");
  assert.equal(f.calls.adopt, 0); adopt.click(); assert.equal(f.calls.adopt, 0);
  assert.equal(adopt.textContent, "Confirm adoption and removed-round data loss");
  assert.match(f.text(f.left), /locked stake stays locked/);
  adopt.click(); assert.equal(f.calls.adopt, 1); assert.equal(f.calls.rebuild, 0);
  assert.match(f.text(f.left), /Original remains protected/);
  f.permitAdoption(); adopt.click(); assert.equal(f.calls.adopt, 2); assert.equal(f.calls.rebuild, 1);
});

test("cash forecasts and hiring quotes follow the selected game locale", () => {
  for (const locale of ["de", "en"]) {
    const n = new Intl.NumberFormat(locale).format;
    const f = planningUiFixture({ I18n: { n } });
    const forecast = f.left.children.at(-1).children.at(-1);
    assert.equal(forecast.textContent.split(" before salary")[0],
      `${n(1000)} cr after purchase · 95 cr upcoming wages · next-round balance 905–${n(2800)} cr`);
    f.UI.cashNote(f.factory, 0, 1250);
    assert.equal(f.factory.children.at(-1).textContent,
      `${n(1000)} cr after purchase · ${n(1250)} cr / round wages · conservative next balance 905 cr (before income; floors at zero)`);
  }
});

test("actual planning cards explain lost sponsors, lock style/stake controls, and quote factory/wages", () => {
  const locked = planningUiFixture({ locked: true, emptyCatalog: true });
  assert.match(locked.text(locked.left), /TARGET LOST/); assert.match(locked.text(locked.left), /SPONSOR TARGET MISSED/);
  const offer = locked.button("SELECTED · Clean 4 rounds · 400 cr");
  assert.equal(offer.disabled, true); assert.equal(offer.attrs["aria-pressed"], "true"); offer.click();
  const committed = locked.button("Committed · 50 cr stake", locked.objective);
  assert.equal(committed.disabled, true); committed.click();
  assert.equal(locked.calls.sponsor.length, 0); assert.equal(locked.calls.stake.length, 0);
  assert.match(locked.text(locked.factory), /0 cr estimated savings.*No remaining catalog savings/);
  assert.deepEqual(locked.calls.cash[0], [3000, undefined]);
  assert.match(locked.text(locked.factory), /95 cr upcoming wages/);
  assert.match(locked.text(locked.factory), /Sponsor income is not guaranteed/);
  const open = planningUiFixture();
  open.button("Score 3 points · 450 cr").click();
  open.button("Committed · 50 cr stake", open.objective).click();
  open.button("Standard", open.objective).click();
  assert.deepEqual(open.calls.sponsor, [1]); assert.deepEqual(open.calls.stake, [true, false]);
  assert.match(open.text(open.factory), /21 cr estimated savings across 2 legal unowned/);
  open.UI.cashNote(open.factory, 75, 38);
  assert.deepEqual(open.calls.cash.at(-1), [75, 38]);
  assert.match(open.text(open.factory), /925 cr after purchase · 38 cr \/ round wages/);
  assert.match(open.text(open.left), /Premium → Stock · free to fit/);
});

// UNLIMITED funds take and return no stake, so a met committed brief pays bonus + one stake (#7750).
test("committed brief copy pays bonus plus one stake under UNLIMITED funds, two otherwise", () => {
  const std = planningUiFixture();
  assert.match(std.text(std.objective), /success pays 250 cr/);
  const free = planningUiFixture({ free: true });
  assert.match(free.text(free.objective), /success pays 200 cr/);
});

test("real CareerScreen creates and opens hub and slots with planning helper present and no leaked locals", () => {
  const original = save(0, 5000); original.flavour = "myteam";
  const disk = new Map([["apex26.career.myteam.0", JSON.stringify(original)], ["apex26.careerSlot", JSON.stringify("myteam:0")]]);
  const { Career, ctx } = load({ disk });
  const dom = makeDom();
  for (const id of ["cg-body", "ch-body"]) dom.document.body.appendChild(dom.byId(id));
  ctx.document = dom.document;
  ctx.Screens = screensStub(dom.byId);   // #7924 m8a
  ctx.Dom = { paintPressed, el: (tag, cls = "", text = "") => {
    const n = dom.document.createElement(tag); n.className = cls; n.textContent = text; return n;
  } };
  ctx.ScrollFade = { refresh() {} };
  vm.runInContext('Teams.LIST[0].name = "Haas"; Tracks.LIST[0].name = "Test Circuit"; Tracks.SEASON[0].name = "Test Circuit";', ctx);
  Career.load(); Career.engage(true);
  const G = { $: dom.byId, els: { overlay: dom.byId("overlay") }, cssCol: () => "#fff", soundOn: false };
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-planning-ui.js"), "utf8"), ctx, { filename: absSrc("js/career/career-planning-ui.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-guide.js"), "utf8"), ctx, { filename: absSrc("js/career/career-guide.js") });   // CareerGuide (#9277 m1)
  ensureGameModes(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-ui.js"), "utf8"), ctx, { filename: absSrc("js/career/career-ui.js") });
  const screen = vm.runInContext("CareerScreen", ctx).create(G);
  assert.doesNotThrow(() => screen.openHub());
  assert.equal(dom.byId("cr-title").textContent, "CAREER 2026");
  assert.equal(dom.byId("career").hidden, false);
  assert.ok(dom.byId("cr-left").querySelectorAll("h3").some((n) => n.textContent === "NEXT-ROUND CASH"));
  assert.equal(ctx.planningFactory, undefined); assert.equal(ctx.planningObjective, undefined);
  // CHANGE OBJECTIVE focuses this card, so it carries a role and a name (#14164, #14011 N19).
  const objective = dom.byId("cr-left").querySelector(".cr-objective");
  assert.equal(objective.id, "cr-objective-choices");
  assert.equal(objective.getAttribute("role"), "group");
  assert.equal(objective.getAttribute("aria-label"), "Round objective");
  assert.doesNotThrow(() => screen.openSlots("hub"));
  assert.equal(dom.byId("cr-title").textContent, "CAREER MODES");
  assert.equal(dom.byId("cr-go").hidden, true);
});

for (const flavour of ["driver", "myteam"]) for (let i = 0; i < 3; i++) {
  test(`future ${flavour}:${i} remains occupied and protected until explicit deletion`, () => {
    const key = `apex26.career.${flavour}.${i}`;
    const future = JSON.stringify({ v: 2 ** 32, flavour, money: 123, season: { config: { future: true } }, tdev: { haas: 15 } });
    const disk = new Map([[key, future], ["apex26.careerSlot", JSON.stringify(`${flavour}:${i}`)]]);
    const { Career } = load({ disk });
    assert.equal(Career.load(), null);
    assert.equal(Career.active(), false);
    const info = Career.slots(flavour)[i];
    assert.equal(info.used, true);
    assert.equal(info.unsupported, true);
    assert.notEqual(Career.firstFree(flavour), i);
    assert.equal(Career.useSlot(flavour, i), null);
    assert.equal(Career.start({ flavour, slot: i }), null);
    Career.save();
    assert.equal(disk.get(key), future);
    assert.equal(Career.deleteSlot(flavour, i).ok, true);
    assert.equal(Career.slots(flavour)[i].used, false);
  });
}

// #2193: with the live slot's localStorage key missing (evicted / cleared) but the
// IndexedDB mirror still holding it, the synchronous boot load() fell through to
// another slot and DURABLY repointed careerSlot. The restore then skipped the
// present pointer and the player landed in a different career for good.
test("a missing live slot restored from the mirror stays the selected career (#2193)", async () => {
  const disk = new Map();
  const mine = save(6, 606), other = save(2, 202);
  disk.set("apex26.careerSlot", JSON.stringify("driver:0"));
  disk.set("apex26.career.driver.1", JSON.stringify(other));
  const { Career, store } = load({
    disk,
    mirrorRows: [{ k: "apex26.career.driver.0", v: JSON.stringify(mine) }],
  });
  assert.equal(Career.load().money, 202, "boot plays the fallback slot while IndexedDB opens");
  assert.equal(disk.get("apex26.careerSlot"), JSON.stringify("driver:0"), "the pointer is not rewritten before the restore");
  await store.mirror.ready;
  await new Promise((r) => setImmediate(r));
  assert.equal(Career.slot().flavour, "driver");
  assert.equal(Career.slot().i, 0, "the restored career is selected again");
  assert.equal(Career.data().money, 606);
  assert.equal(JSON.parse(disk.get("apex26.careerSlot")), "driver:0");
});

// #14980: last session's save was refused by a full disk, so the mirror row is newer than the disk. Opening the
// career before IndexedDB answered flagged the restore's own write as a second tab: SAVE CONFLICT until a reload.
test("opening a career before the boot restore lands takes the restored save, with no conflict (#14980)", async () => {
  const older = JSON.stringify(save(1, 100));
  const row = { k: "apex26.career.driver.0", v: JSON.stringify(save(5, 555)), lsOk: false, baseline: older };
  const disk = () => new Map([["apex26.career.driver.0", older], ["apex26.careerSlot", JSON.stringify("driver:0")]]);
  const a = load({ disk: disk(), mirrorRows: [row] });
  assert.equal(a.Career.load().money, 100);
  a.Career.engage(true);
  await a.store.mirror.ready;
  await new Promise((r) => setImmediate(r));
  assert.equal(a.Career.conflicted(), false, "the restore is not a second tab");
  assert.equal(a.Career.data().money, 555, "the restored save is live");
  assert.equal(a.Career.inCareer(), true);
  a.Career.data().money = 600; a.Career.save();
  assert.equal(a.Career.saveStatus().ok, true);
  assert.equal(JSON.parse(a.disk.get("apex26.career.driver.0")).money, 600);
  // Progress saved before the restore lands is never replaced by it (the disk refuses, so the row still wins there).
  let full = false;
  const c = load({ disk: disk(), mirrorRows: [row], setItem: (k, v, d) => { if (full) throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); d.set(k, v); } });
  c.Career.load(); c.Career.engage(true);
  full = true; c.Career.data().money = 123; c.Career.save();
  await c.store.mirror.ready;
  await new Promise((r) => setImmediate(r));
  assert.equal(c.Career.data().money, 123, "session progress is not discarded");
  // A real foreign write to an engaged career is still a conflict.
  const b = load({ disk: disk(), mirrorRows: [] });
  b.Career.load(); b.Career.engage(true);
  await b.store.mirror.ready;
  b.disk.set("apex26.career.driver.0", JSON.stringify(save(7, 777)));
  b.foreign("apex26.career.driver.0");
  assert.equal(b.Career.conflicted(), true);
});

test("a fallback with nothing to restore persists the fallback pointer once the mirror settles (#2193)", async () => {
  const disk = new Map();
  disk.set("apex26.careerSlot", JSON.stringify("driver:0"));
  disk.set("apex26.career.driver.1", JSON.stringify(save(2, 202)));
  const { Career, store } = load({ disk, mirrorRows: [] });
  assert.equal(Career.persistMigrations().money, 202);   // the boot step owns the pointer write (#7338 C)
  await store.mirror.ready;
  await new Promise((r) => setImmediate(r));
  assert.equal(JSON.parse(disk.get("apex26.careerSlot")), "driver:1", "no restore came: the fallback becomes the pointer");
  assert.equal(Career.slot().i, 1);
});

// Each callback is scheduled separately, as with the browser lock task. The
// owner persists until its document is destroyed (simulated by close()).
function writerLocks() {
  let owner = null; const waiting = [];
  const grant = () => { const next = waiting.shift(); if (next) { owner = next.client; next.resolve(next.callback({ name: "apex26-career-writer" })); } };
  return {
    client() {
      const client = { request(name, options, callback) {
        assert.equal(name, "apex26-career-writer");
        assert.equal(options.mode, "exclusive");
        // The bounded second request (#5000) queues like the real manager and
        // rejects with AbortError when its signal fires first.
        if (options.signal) {
          assert.equal(options.ifAvailable, undefined, "ifAvailable and signal cannot be combined");
          return new Promise((resolve, reject) => {
            const entry = { client, callback, resolve };
            waiting.push(entry);
            options.signal.addEventListener("abort", () => {
              const at = waiting.indexOf(entry); if (at < 0) return;
              waiting.splice(at, 1); reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
            });
            if (!owner) grant();
          });
        }
        assert.equal(options.ifAvailable, true);
        return Promise.resolve().then(() => {
          if (owner) return callback(null);
          owner = client;
          return callback({ name });
        });
      }, close() { if (owner === client) { owner = null; grant(); } } };
      return client;
    },
  };
}
// The deadline of the bounded wait, fired by hand.
function writerClock() {
  const clock = { deadline: null, cleared: 0,
    setTimeout(fn, ms) { if (ms === 1500) { clock.deadline = fn; return "writer"; } return setTimeout(fn, ms); },
    clearTimeout(id) { if (id === "writer") { clock.cleared++; clock.deadline = null; } else clearTimeout(id); } };
  return clock;
}
const settle = () => new Promise((r) => setImmediate(r));

test("#5000: a reload that asks before the dying document's lock is released waits, then owns the save", async () => {
  const locks = writerLocks(), aLocks = locks.client(), clock = writerClock();
  const a = load({ navigator: { locks: aLocks } });
  await a.store.mirror.ready; a.Career.load(); a.Career.engage(true);
  a.Career.data().money = 4242; a.Career.save();
  // The reloaded document boots while the old one still holds the lock.
  const b = load({ disk: a.disk, navigator: { locks: locks.client() }, AbortController, ...clock });
  b.Career.load(); await settle();
  assert.equal(b.store.careerWriter.state, "pending", "waiting is not owning");
  assert.equal(typeof clock.deadline, "function", "the wait is bounded");
  assert.equal(b.store.write("career.driver.0", save(1, 1)).ok, false, "no career write before the lock is held");
  assert.equal(JSON.parse(a.disk.get("apex26.career.driver.0")).money, 4242);
  aLocks.close(); // the old document finally dies
  await b.store.mirror.ready;
  assert.equal(b.store.careerWriter.state, "owned");
  assert.equal(clock.cleared, 1, "the deadline timer is cancelled");
  assert.equal(b.Career.data().money, 4242, "pre-lock reads are discarded for the committed save");
  b.Career.engage(true); b.Career.data().money++; b.Career.save();
  assert.equal(b.Career.saveStatus().ok, true);
  assert.equal(JSON.parse(a.disk.get("apex26.career.driver.0")).money, 4243);
});

test("#5000: a genuine second tab still ends busy at the deadline and never takes over afterwards", async () => {
  const locks = writerLocks(), aLocks = locks.client(), clock = writerClock();
  const a = load({ navigator: { locks: aLocks } });
  await a.store.mirror.ready; a.Career.load(); a.Career.engage(true);
  const b = load({ disk: a.disk, navigator: { locks: locks.client() }, AbortController, ...clock });
  b.Career.load(); await settle();
  assert.equal(b.store.careerWriter.state, "pending");
  a.Career.data().money = 7777; a.Career.save(); // the live owner keeps playing during the wait
  clock.deadline();
  await b.store.mirror.ready;
  assert.equal(b.store.careerWriter.state, "busy");
  b.Career.data().money = 1; b.Career.save();
  assert.equal(b.Career.saveStatus().reason, "writer-busy");
  assert.equal(JSON.parse(a.disk.get("apex26.career.driver.0")).money, 7777);
  aLocks.close(); await settle();
  assert.equal(b.store.careerWriter.state, "busy", "after the deadline a losing tab must reload");
  const next = load({ disk: a.disk, navigator: { locks: locks.client() }, AbortController, ...writerClock() });
  await next.store.mirror.ready;
  assert.equal(next.store.careerWriter.state, "owned", "the aborted request left nothing queued");
});

// #10317 M1: in the Home Screen app the only other holder is the app's own previous
// document. A busy result asks once more when the app returns to visible.
function appDocument() {
  const fns = new Set();
  return { visibilityState: "visible", addEventListener: (n, fn) => { if (n === "visibilitychange") fns.add(fn); },
    removeEventListener: (n, fn) => fns.delete(fn), fire(state) { this.visibilityState = state; for (const fn of [...fns]) fn(); }, fns };
}
test("#10317: a Home Screen app busy at boot acquires the lock on the next visible return", async () => {
  const locks = writerLocks(), aLocks = locks.client(), clock = writerClock();
  const a = load({ navigator: { locks: aLocks } });
  await a.store.mirror.ready; a.Career.load(); a.Career.engage(true);
  a.Career.data().money = 5150; a.Career.save();
  const doc = appDocument();
  const b = load({ disk: a.disk, navigator: { locks: locks.client(), standalone: true }, document: doc, AbortController, ...clock });
  b.Career.load(); await settle();
  assert.equal(b.store.careerWriter.standalone, true);
  const before = doc.fns.size;   // the store's own hidden-flush listener
  clock.deadline();
  await b.store.mirror.ready;
  assert.equal(b.store.careerWriter.state, "busy", "the bounded wait still ends busy");
  assert.equal(doc.fns.size, before + 1, "one visible-return retry is armed");
  assert.equal(b.store.write("career.driver.0", save(1, 1)).ok, false);
  doc.fire("hidden");
  aLocks.close(); // the previous launch finally lets go while the app is in the background
  await settle();
  assert.equal(b.store.careerWriter.state, "busy", "no takeover while hidden");
  doc.fire("visible"); await settle(); await b.store.mirror.ready;
  assert.equal(b.store.careerWriter.state, "owned", "the return to visible re-requests and owns");
  assert.equal(doc.fns.size, before, "one retry: the listener is gone");
  b.Career.load(); b.Career.engage(true);
  assert.equal(b.Career.data().money, 5150, "pre-lock reads are discarded for the committed save");
  b.Career.data().money++; b.Career.save();
  assert.equal(b.Career.saveStatus().ok, true);
  assert.equal(JSON.parse(a.disk.get("apex26.career.driver.0")).money, 5151);
});

test("#10468: a Home Screen app whose lock is still held on return retries on the next return", async () => {
  const locks = writerLocks(), aLocks = locks.client(), clock = writerClock();
  const a = load({ navigator: { locks: aLocks } }); await a.store.mirror.ready;
  const doc = appDocument();
  const b = load({ disk: a.disk, navigator: { locks: locks.client() }, document: doc, AbortController, ...clock,
    window: { addEventListener() {}, matchMedia: (q) => ({ matches: q === "(display-mode: standalone)" }) } });
  await settle(); clock.deadline(); await b.store.mirror.ready;
  assert.equal(b.store.careerWriter.standalone, true, "display-mode: standalone counts as the app");
  doc.fire("visible"); doc.fire("visible"); doc.fire("visible"); await settle();
  assert.equal(b.store.careerWriter.state, "busy");
  assert.equal(b.store.careerWriter.retries, 4, "a burst of visible events spends one of the five retries");
  aLocks.close(); doc.fire("visible"); await settle();
  assert.equal(b.store.careerWriter.state, "owned", "a second return retries and owns (#10468 M1)");
  assert.equal(b.store.careerWriter.retries, 0, "owned: no retry left armed");
});

test("#10468: the app's retries are capped; once spent the notice says close and reopen", async () => {
  const locks = writerLocks(), clock = writerClock();
  locks.client().request("apex26-career-writer", { mode: "exclusive", ifAvailable: true }, () => new Promise(() => {}));
  const doc = appDocument();
  const h = load({ navigator: { locks: locks.client(), standalone: true }, document: doc, AbortController, ...clock });
  const before = doc.fns.size;
  await settle(); clock.deadline(); await h.store.mirror.ready;
  h.Career.load();
  const { screen, dom } = careerScreen(h);
  screen.openHub();
  const held = "Career saves are still held by the app's previous launch. ";
  const tail = " You can still read and export your saves here.";
  assert.equal(dom.byId("cr-writer-status").textContent, held + "Switch away from the app and back to try again, or close and reopen it." + tail);
  for (let i = 0; i < 5; i++) { doc.fire("hidden"); doc.fire("visible"); await settle(); }
  assert.equal(h.store.careerWriter.state, "busy");
  assert.equal(h.store.careerWriter.retries, 0);
  assert.equal(doc.fns.size, before, "the spent retry listener is gone");
  assert.equal(dom.byId("cr-writer-status").textContent, held + "Close the app fully and reopen it to try again." + tail,
    "the notice no longer promises a retry that cannot happen");
});

test("#10468: controls disabled by a busy start come back when the app regains the lock", async () => {
  const locks = writerLocks(), aLocks = locks.client(), clock = writerClock();
  const a = load({ navigator: { locks: aLocks } }); await a.store.mirror.ready;
  const doc = appDocument();
  const h = load({ disk: a.disk, navigator: { locks: locks.client(), standalone: true }, document: doc, AbortController, ...clock });
  await settle(); clock.deadline(); await h.store.mirror.ready;
  h.Career.load();
  const { screen, dom } = careerScreen(h);
  // A real element's textContent = "" drops its children; mini-dom keeps them.
  for (const id of ["cr-left", "cr-right"]) {
    const n = dom.byId(id);
    Object.defineProperty(n, "textContent", { configurable: true, get: () => "", set: (v) => { if (v === "") n.children.length = 0; } });
  }
  screen.openSlots("title");
  const buttons = () => dom.byId("cr-left").querySelectorAll("button").concat(dom.byId("cr-right").querySelectorAll("button"))
    .filter((n) => n.getAttribute("data-cr-act") !== "export" && !n.hasAttribute("data-cr-read"));   // #11601 H1: read doors stay open
  assert.ok(buttons().length > 0 && buttons().every((n) => n.disabled), "busy: every slot control is disabled");
  assert.equal(dom.byId("cr-garage").disabled, true);
  doc.fire("hidden"); aLocks.close(); await settle();
  doc.fire("visible"); await settle(); await h.store.mirror.ready; await settle();
  assert.equal(h.store.careerWriter.state, "owned");
  assert.equal(dom.byId("cr-left").querySelectorAll("#cr-writer-status").length, 0, "the busy notice is gone");
  assert.ok(buttons().length > 0 && buttons().every((n) => !n.disabled), "slot controls are enabled again");
  assert.equal(dom.byId("cr-garage").disabled, false);
});

test("#10317: a browser tab never arms the visible retry", async () => {
  const locks = writerLocks(), clock = writerClock();
  locks.client().request("apex26-career-writer", { mode: "exclusive", ifAvailable: true }, () => new Promise(() => {}));
  const doc = appDocument();
  const b = load({ navigator: { locks: locks.client() }, document: doc, AbortController, ...clock });
  const before = doc.fns.size;
  await settle(); clock.deadline(); await b.store.mirror.ready;
  assert.equal(b.store.careerWriter.state, "busy");
  assert.equal(b.store.careerWriter.standalone, false);
  assert.equal(doc.fns.size, before, "no retry listener in a browser tab");
});

// The real CareerScreen over a load() harness; G.announce is recorded.
function careerScreen(h) {
  const dom = makeDom();
  for (const id of ["cg-body", "ch-body"]) dom.document.body.appendChild(dom.byId(id));
  h.ctx.document = dom.document;
  h.ctx.Screens = screensStub(dom.byId);
  h.ctx.Dom = { paintPressed, el: (tag, cls = "", text = "") => {
    const n = dom.document.createElement(tag); n.className = cls; n.textContent = text; return n;
  } };
  h.ctx.ScrollFade = { refresh() {} };
  vm.runInContext('Teams.LIST[0].name = "Haas"; Tracks.LIST[0].name = "Test Circuit"; Tracks.SEASON[0].name = "Test Circuit";', h.ctx);
  const said = [];
  const G = { $: dom.byId, els: { overlay: dom.byId("overlay") }, cssCol: () => "#fff", soundOn: false,
    announce: (m) => said.push(m), refreshCareerButton() {}, openCareer() {} };
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-planning-ui.js"), "utf8"), h.ctx, { filename: absSrc("js/career/career-planning-ui.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-guide.js"), "utf8"), h.ctx, { filename: absSrc("js/career/career-guide.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/custom-team.js"), "utf8"), h.ctx, { filename: absSrc("js/career/custom-team.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-setup-ui.js"), "utf8"), h.ctx, { filename: absSrc("js/career/career-setup-ui.js") });
  ensureGameModes(h.ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-ui.js"), "utf8"), h.ctx, { filename: absSrc("js/career/career-ui.js") });
  return { screen: vm.runInContext("CareerScreen", h.ctx).create(G), dom, said };
}

test("#10317: the Home Screen app's busy notice names no other tab; a browser tab's still does", async () => {
  for (const standalone of [true, false]) {
    const locks = writerLocks(), clock = writerClock();
    locks.client().request("apex26-career-writer", { mode: "exclusive", ifAvailable: true }, () => new Promise(() => {}));
    const h = load({ navigator: { locks: locks.client(), standalone }, document: appDocument(), AbortController, ...clock });
    await settle(); clock.deadline(); await h.store.mirror.ready;
    h.Career.load();
    const { screen, dom } = careerScreen(h);
    screen.openHub();
    const text = dom.byId("cr-writer-status").textContent;
    assert.equal(text, standalone
      ? "Career saves are still held by the app's previous launch. Switch away from the app and back to try again, or close and reopen it. You can still read and export your saves here."
      : "Career is open in another tab. Close it, then reload this tab to play or change saves. You can still read and export your saves here.");
    if (standalone) assert.doesNotMatch(text, /\btabs?\b/i, "no other tab exists in the Home Screen app");
  }
});

// #11601 H1: the busy notice says "You can still read and export your saves here",
// so the read-only doors (CAREER RECORD, the guide) stay enabled; writes do not.
test("#11601: a writer-busy hub keeps #cr-history and #cr-guide enabled while write controls are disabled", async () => {
  const original = save(0, 5000);
  const disk = new Map([["apex26.career.driver.0", JSON.stringify(original)], ["apex26.careerSlot", JSON.stringify("driver:0")]]);
  const locks = writerLocks(), clock = writerClock();
  locks.client().request("apex26-career-writer", { mode: "exclusive", ifAvailable: true }, () => new Promise(() => {}));
  const h = load({ disk, navigator: { locks: locks.client() }, document: appDocument(), AbortController, ...clock });
  await settle(); clock.deadline(); await h.store.mirror.ready;
  assert.equal(h.store.careerWriteStatus().reason, "writer-busy");
  h.Career.load();
  const { screen, dom } = careerScreen(h);
  screen.openHub();
  assert.ok(dom.byId("cr-writer-status"), "the busy notice is up");
  assert.equal(dom.byId("cr-history").disabled, false, "CAREER RECORD is a read door");
  assert.equal(dom.byId("cr-guide").disabled, false, "the guide is a read door");
  assert.equal(dom.byId("cr-retire").disabled, true, "RETIRE writes the save");
  assert.equal(dom.byId("cr-go").disabled, true);
  screen.openSlots("hub");
  const panes = () => dom.byId("cr-left").querySelectorAll("button").concat(dom.byId("cr-right").querySelectorAll("button"));
  const guides = panes().filter((n) => /^cr-guide-(driver|myteam)$/.test(n.id));
  assert.equal(guides.length, 2, "both mode guides are built in the panes");
  assert.ok(guides.every((n) => !n.disabled), "the mode guides are read doors");
  const slots = panes().filter((n) => n.className === "cr-slot-main");
  assert.ok(slots.length > 0 && slots.every((n) => n.disabled), "slot cards still refuse while busy");
});

// #10317 M2: the boot restore skips a slot written before it finishes, so creating a
// career in that slot while the mirror is still loading would lose the restored row.
test("#10317: a new career in a slot the mirror is still restoring is refused, and the restored row survives", async () => {
  const mine = save(6, 606);
  const h = load({ disk: new Map(), mirrorRows: [{ k: "apex26.career.driver.1", v: JSON.stringify(mine) }] });
  assert.equal(h.store.recoveryStatus().pending, true, "IndexedDB is still opening");
  const { screen, dom, said } = careerScreen(h);
  screen.openSlots("title");
  const empty = dom.byId("cr-right").querySelectorAll("button").concat(dom.byId("cr-left").querySelectorAll("button"))
    .find((b) => /^SLOT 2 EMPTY .*Driver career$/.test(b.getAttribute("aria-label") || ""));
  assert.ok(empty, "slot 2 shows empty before the restore");
  empty.onclick();
  dom.byId("cr-go").onclick();
  assert.equal(said.at(-1), "Restoring your career saves from this device's backup — try again in a moment.", "the tap is refused with a message");
  assert.equal(h.disk.has("apex26.career.driver.1"), false, "nothing was written over the pending row");
  await h.store.mirror.ready; await settle();
  assert.equal(h.store.recoveryStatus().pending, false);
  assert.equal(JSON.parse(h.disk.get("apex26.career.driver.1")).money, 606, "the restored career is intact");
});

test("one lifetime writer protects saves before storage events, including a stale localStorage snapshot", async () => {
  const locks = writerLocks(), aLocks = locks.client(), bLocks = locks.client();
  const a = load({ navigator: { locks: aLocks } });
  a.Career.load(); // pre-lock snapshot must be invalidated on acquisition
  await a.store.mirror.ready;
  a.Career.engage(true);
  const stale = new Map(a.disk);
  const b = load({ disk: a.disk, navigator: { locks: bLocks }, getItem: k => stale.get(k) ?? null });
  b.Career.load(); await b.store.mirror.ready;
  assert.equal(a.store.careerWriter.state, "owned");
  assert.equal(b.store.careerWriter.state, "busy");
  a.Career.data().money = 9999; a.Career.save();
  b.Career.data().money = 101; b.Career.save();
  assert.equal(b.Career.saveStatus().reason, "writer-busy");
  assert.equal(JSON.parse(a.disk.get("apex26.career.driver.0")).money, 9999);
  assert.equal(b.store.write("career.driver.0", save(1, 3)).ok, false);
  assert.equal(b.store.rawSet("career.driver.0", "null"), false);
  assert.equal(b.store.rawDel("career.driver.0"), false);
  assert.equal(b.Career.clear().ok, false);
  assert.equal(b.Career.deleteSlot("driver", 0).ok, false);
  assert.equal(b.Career.start({ flavour: "driver", slot: 1 }), null);
  assert.equal(b.Career.grant(100), null);
  assert.equal(b.Career.data().money, 101, "refused gameplay does not mutate the readable session");
  aLocks.close();
  assert.equal(b.store.careerWriter.state, "busy", "a stale document never takes over automatically");
  const next = load({ disk: a.disk, navigator: { locks: locks.client() } });
  await next.store.mirror.ready; next.Career.load();
  assert.equal(next.Career.data().money, 9999);
  assert.equal(next.store.careerWriter.state, "owned");
  next.Career.data().money++; next.Career.save();
  assert.equal(JSON.parse(a.disk.get("apex26.career.driver.0")).money, 10000);
});

test("writer acquisition discards pre-lock reads and owner quota failures preserve session progress", async () => {
  const locks = writerLocks(); let blocked = false;
  const h = load({ navigator: { locks: locks.client() }, setItem(k, v, disk) {
    if (blocked) throw Object.assign(Error("full"), { name: "QuotaExceededError" });
    disk.set(k, v);
  } });
  h.Career.persistMigrations();   // the boot step (#7338 C)
  assert.equal(h.Career.saveStatus().reason, "writer-pending");
  h.disk.set("apex26.career.driver.0", JSON.stringify(save(5, 999)));
  await h.store.mirror.ready;
  assert.equal(h.Career.data().money, 999);
  h.Career.engage(true); blocked = true;
  // Session progress is a settlement's model (a raced round cannot be redone), so the
  // probe is a raw save(); a player DECISION such as grant() refuses instead (#5657).
  h.Career.data().money += 30; h.Career.save();
  assert.equal(h.Career.saveStatus().ok, true);
  assert.equal(h.Career.saveStatus().durable, false);
  assert.equal(h.Career.grant(10), null, "a decision is never kept session-only");
  assert.equal(h.Career.data().money, 1029);
  blocked = false; assert.equal(h.store.retryFailed().durable, true);
  assert.equal(JSON.parse(h.disk.get("apex26.career.driver.0")).money, 1029);
});

test("missing or denied browser locks fail closed while leaving career reads and other settings available", async () => {
  for (const navigator of [{}, { locks: { request: () => Promise.reject(Error("denied")) } }]) {
    const h = load({ navigator }); await h.store.mirror.ready; h.Career.persistMigrations();
    const original = h.disk.get("apex26.career.driver.0");
    assert.equal(h.Career.data().money, 100);
    assert.equal(h.Career.saveStatus().reason, "writer-unavailable");
    assert.equal(h.Career.deleteSlot("driver", 0).ok, false);
    assert.equal(h.store.write("career.driver.1", save(0, 1)).ok, false);
    assert.equal(h.disk.get("apex26.career.driver.0"), original);
    assert.equal(h.store.write("volume", 0.5).durable, true);
  }
});

test("retrySave under quota then recovery persists the next grant (#4823)", () => {
  let quota = false;
  const { Career, disk, store } = load({ setItem(key, value, target) {
    if (quota && key.startsWith("apex26.career.")) { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; }
    target.set(key, value);
  } });
  Career.load();
  Career.engage(true);
  quota = true;
  Career.grant(10);
  // what retrySave() does while storage is still full
  Career.save();
  store.retryFailed();
  assert.equal(Career.conflicted(), false, "a self-inflicted retry write is not a foreign change");
  quota = false;
  Career.grant(20);
  const diskMoney = JSON.parse(disk.get("apex26.career.driver.0")).money;
  assert.equal(diskMoney, Career.data().money, "disk follows RAM after storage frees");
  assert.equal(Career.saveStatus().ok, true);
});

test("SeasonCal keeps its revision armed across a retryFailed rewrite (#4823)", () => {
  let quota = false;
  const { SeasonCal, store } = load({ setItem(key, value, target) {
    if (quota && key.startsWith("apex26.season")) { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; }
    target.set(key, value);
  } });
  const r = SeasonCal.applyConfig ? SeasonCal.applyConfig(SeasonCal.config()) : null;
  assert.ok(r && r.season, "season started");
  quota = true;
  SeasonCal.save(r.season);
  store.retryFailed();
  quota = false;
  assert.equal(SeasonCal.save(r.season).ok !== false, true);
  assert.notEqual(SeasonCal.saveStatus && SeasonCal.saveStatus().reason, "conflict");
});

// #16648: the other tab's save is on disk, but its storage event has not reached this tab yet.
const seasonAt = (round) => ({ round, pts: { "haas:0": round * 10 }, teamPts: {}, driverCodes: {}, config: { trackIds: CAL10.map((t) => t.id) } });
const SEASON = "apex26.season";
function seasonRig(flow, over = {}) {
  const rig = { full: false };
  const disk = new Map(over.empty ? [] : [[SEASON, JSON.stringify(seasonAt(2))]]);
  Object.assign(rig, load({ disk, mirrorRows: over.mirrorRows, setItem(k, v, d) {
    if (rig.full) { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; }
    d.set(k, v);
  } }));
  rig.SeasonCal.engage(flow);
  rig.season = rig.SeasonCal.load();
  rig.round = () => JSON.parse(disk.get(SEASON)).round;
  rig.other = (n) => disk.set(SEASON, JSON.stringify(seasonAt(n)));
  return rig;
}

for (const flow of ["season", "gp"]) {
  test(`#16648 a save refuses another tab's newer season before its event arrives (${flow})`, () => {
    const h = seasonRig(flow);
    h.other(5);
    assert.equal(h.SeasonCal.save(h.season).reason, "conflict");
    assert.equal(h.SeasonCal.save(h.season).reason, "conflict", "and again");
    assert.equal(h.round(), 5);
    h.foreign(SEASON);
    assert.equal(h.SeasonCal.save(h.season).reason, "conflict", "the late event does not let it through");
    assert.equal(h.SeasonCal.clear().reason, "conflict");
    assert.equal(h.round(), 5);
    const winner = h.SeasonCal.load();
    assert.equal(winner.round, 5, "re-entering the season reads the newer one");
    winner.round = 6;
    assert.equal(h.SeasonCal.save(winner).durable, true);
    assert.equal(h.round(), 6);
  });
}

test("#16648 SETUP APPLY refuses an unannounced newer season", () => {
  const h = seasonRig("season");
  h.other(5);
  const r = h.SeasonCal.applyConfig({ ...h.SeasonCal.config(), laps: 10 });
  assert.equal(r.reason, "conflict");
  assert.equal(r.season, null);
  assert.equal(h.round(), 5);
});

test("#16648 load() reads an unannounced newer season, and its late event is no false conflict", () => {
  const h = seasonRig("season");
  h.other(5);
  const s = h.SeasonCal.load();
  assert.equal(s.round, 5);
  h.foreign(SEASON);
  assert.equal(h.SeasonCal.conflicted(), false);
  s.round = 6;
  assert.equal(h.SeasonCal.save(s).durable, true);
  assert.equal(h.round(), 6);
});

for (const empty of [false, true]) {
  test(`#16648 RETRY SAVE still lands a season refused by a full disk (${empty ? "nothing on disk, as in private browsing" : "older save on disk"})`, () => {
    const h = seasonRig("season", { empty });
    h.full = true;
    for (const round of [3, 4]) {
      h.season.round = round;
      const st = h.SeasonCal.save(h.season);
      assert.equal(st.ok, true, "a refused write is not a conflict");
      assert.equal(st.durable, false);
      assert.equal(h.store.retryFailed().durable, false);
    }
    const reloaded = h.SeasonCal.load();
    assert.equal(reloaded.round, 4, "the session keeps its own rounds");
    h.full = false;
    assert.equal(h.SeasonCal.save(reloaded).durable, true);
    assert.equal(h.store.retryFailed().durable, true);
    assert.equal(h.round(), 4);
    reloaded.round = 5;
    assert.equal(h.SeasonCal.save(reloaded).durable, true, "a normal race finish after it");
    assert.equal(h.round(), 5);
  });
}

for (const reload of [false, true]) {
  test(`#16648 RETRY SAVE does not put a refused season over another tab's newer one${reload ? " after a reload of it" : ""}`, () => {
    const h = seasonRig("season");
    h.full = true;
    h.season.round = 3;
    h.SeasonCal.save(h.season);
    h.full = false;
    h.other(5);
    const s = reload ? h.SeasonCal.load() : h.season;
    assert.equal(h.SeasonCal.save(s).reason, "conflict");
    h.store.retryFailed();   // what RETRY SAVE does next
    assert.equal(h.round(), 5);
  });
}

test("#16648 a retry refused again does not adopt another tab's bytes as its own", () => {
  const h = seasonRig("season");
  h.full = true;
  h.season.round = 3;
  h.SeasonCal.save(h.season);
  h.other(5);
  h.store.retryFailed();
  h.full = false;
  h.foreign(SEASON);
  assert.equal(h.SeasonCal.save(h.season).reason, "conflict");
  assert.equal(h.round(), 5);
});

for (const full of [false, true]) {
  test(`#16648 a season restored from the backup copy still saves${full ? " when the restore itself met a full disk" : ""}`, async () => {
    const h = seasonRig("gp", { mirrorRows: [{ k: SEASON, v: JSON.stringify(seasonAt(4)), lsOk: false, baseline: JSON.stringify(seasonAt(2)) }] });
    h.full = full;
    await h.store.mirror.ready;
    h.full = false;
    assert.equal(h.SeasonCal.save(h.season).reason, "conflict", "the season held from before the restore is older");
    const s = h.SeasonCal.load();
    assert.equal(s.round, 4);
    h.SeasonCal.engage("season");
    s.round = 5;
    assert.equal(h.SeasonCal.save(s).durable, true);
    assert.equal(h.round(), 5);
  });
}

// #16656 m1: the real retrySave, pressed inside a career, where SeasonCal.save is skipped.
function pressRetrySave(h) {
  const src = readFileSync(join(ROOT, "js/ui/select-screen.js"), "utf8");
  const from = src.indexOf("const retrySave = () => {"), to = src.indexOf("let recoveryExporting");
  assert.ok(from > 0 && to > from, "retrySave moved: repoint this cut");
  const said = [];
  Object.assign(h.ctx, { __G: { season: h.season, announce: (t) => said.push(t) }, __said: said });
  vm.runInContext(`{ const G = __G, { store } = GameStore;
    const hideSaveWarning = () => {}, showSaveWarning = (r) => __said.push("warn " + r);
    ${src.slice(from, to)}
    retrySave(); }`, h.ctx, { filename: absSrc("js/ui/select-screen.js") });
  return said;
}
function refusedThenCareer({ reload = false, refusals = 0 } = {}) {
  const h = seasonRig("season");
  h.full = true;
  h.season.round = 3;
  assert.equal(h.SeasonCal.save(h.season).durable, false);
  if (reload) h.season = h.SeasonCal.load();   // the title menu reads it again on the way
  h.SeasonCal.engage("career");
  h.Career.start({ teamId: "haas", flavour: "driver", slot: 0 });
  h.Career.engage(true);
  assert.equal(h.Career.inCareer(), true);
  for (let i = 0; i < refusals; i++) pressRetrySave(h);
  return h;
}
for (const reload of [false, true]) for (const refusals of [0, 2]) {
  const how = `${reload ? ", season read again" : ""}${refusals ? ", after retries a full disk refused" : ""}`;
  for (const event of [false, true]) {
    test(`#16656 RETRY SAVE in a career keeps another tab's newer season (event ${event ? "arrived" : "pending"}${how})`, () => {
      const h = refusedThenCareer({ reload, refusals });
      h.full = false;
      h.other(5);
      if (event) h.foreign(SEASON);
      pressRetrySave(h);
      assert.equal(h.round(), 5);
      assert.equal(h.store.writeFailed(), null, "nothing older is left to retry");
      assert.equal(h.SeasonCal.conflicted(), false, "the career can still keep its qualifying order");
      assert.equal(h.SeasonCal.load().round, 5);
    });
  }
  test(`#16656 RETRY SAVE in a career lands the refused season when no other tab saved${how}`, () => {
    const h = refusedThenCareer({ reload, refusals });
    h.full = false;
    assert.deepEqual(pressRetrySave(h), ["SAVE RESTORED"]);
    assert.equal(h.round(), 3);
    h.SeasonCal.engage("season");
    const s = h.SeasonCal.load();
    s.round = 4;
    assert.equal(h.SeasonCal.save(s).durable, true);
    assert.equal(h.round(), 4);
  });
}

test("#16648 a season save that vanished from disk can be written again", () => {
  const h = seasonRig("season");
  h.disk.delete(SEASON);
  h.season.round = 3;
  assert.equal(h.SeasonCal.save(h.season).durable, true);
  assert.equal(h.round(), 3);
});

function atFinale() {
  const rig = load({ disk: new Map([
    ["apex26.career.driver.0", JSON.stringify({ ...save(24, 100), deal: { salary: 0, bonusPt: 0, left: 1, years: 1 } })],
    ["apex26.careerSlot", JSON.stringify("driver:0")],
  ]) });
  rig.Career.load(); rig.Career.engage(true);
  return rig;
}

test("a rollover whose save is refused leaves RAM equal to disk", () => {
  const { Career, store, disk } = atFinale();
  const career = Career.data();
  const alias = career.season, before = JSON.stringify(career);
  const diskBefore = disk.get("apex26.career.driver.0");
  store._keyRev.set("apex26.career.driver.0", (store._keyRev.get("apex26.career.driver.0") || 0) + 1);
  assert.equal(Career.rollover(), null);
  assert.equal(JSON.stringify(career), before);
  assert.equal(career.season, alias);
  assert.equal(Career.conflicted(), true);
  assert.equal(disk.get("apex26.career.driver.0"), diskBefore);
  assert.equal(Career.rollover(), null, "a second rollover must not advance the year");
});

test("a rollover whose save is refused mid-way restores the career in place", () => {
  const { Career, store } = atFinale();
  const career = Career.data();
  const alias = career.season, before = JSON.stringify(career);
  const originalRev = store.keyRevision.bind(store);
  let reads = 0;
  // the entry guard reads once; bump from the second read (inside save())
  store.keyRevision = (k) => {
    if (k === "career.driver.0" && ++reads >= 2) store._keyRev.set("apex26.career.driver.0", 99);
    return originalRev(k);
  };
  assert.equal(Career.rollover(), null);
  assert.equal(JSON.stringify(career), before);
  assert.equal(career.season, alias);
  assert.equal(Career.conflicted(), true);
});

// #5073 part 2: under 50 cr the COMMITTED tap was refused by chooseStake() with no feedback at all.
test("a COMMITTED stake the balance cannot cover is a disabled, labelled button; Standard still works", () => {
  const f = planningUiFixture({ short: true });
  assert.equal(f.button("Committed · 50 cr stake", f.objective), undefined);
  const b = f.button("Committed · need 50 cr", f.objective);
  assert.equal(b.disabled, true);
  b.click();
  assert.deepEqual(f.calls.stake, []); assert.equal(f.calls.rebuild, 0);
  const std = f.button("Standard", f.objective);
  assert.equal(std.disabled, false);
  std.click();
  assert.deepEqual(f.calls.stake, [false]); assert.equal(f.calls.rebuild, 1);
  const funded = planningUiFixture();
  assert.equal(funded.button("Committed · 50 cr stake", funded.objective).disabled, false);
});

// #14947: a refused save rolls the sponsor/stake choice back; the tap must announce like the brief buttons.
test("a refused sponsor or stake tap announces saveRefused and does not rebuild as success", () => {
  const f = planningUiFixture({ refuse: true });
  f.button("Score 3 points · 450 cr").click();
  f.button("Committed · 50 cr stake", f.objective).click();
  f.button("Standard", f.objective).click();
  assert.deepEqual(f.calls.sponsor, [1]);
  assert.deepEqual(f.calls.stake, [true, false]);
  assert.equal(f.calls.refused, 3);
  assert.equal(f.calls.rebuild, 0);
});

const BUDGET_COST = (Career) => Career.state().budgetCost;
// #5575 finding 4: research() / upgradeBudget() deducted the credits, mutated the
// career in memory, ignored what save() said and returned true. A refused or
// non-durable write then showed a purchase the save did not hold until the reload.
// (A conflict or a lost writer lock is already refused up front by blocked(); the
// write that can still fail after the mutation is the storage one, pinned here.)
test("research and RAISE THE CAP refuse and roll back a non-durable write (#5575)", () => {
  let full = false;
  const disk = new Map([
    ["apex26.career.driver.0", JSON.stringify(save(1, 1e7))],
    ["apex26.careerSlot", JSON.stringify("driver:0")],
  ]);
  const { Career, ctx } = load({ disk, setItem(k, v, d) {
    if (full) { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; }
    d.set(k, v);
  } });
  // A works car under the catalogue cap, so RAISE THE CAP has a rung to sell.
  vm.runInContext(`Parts.getCost = () => 1000;
    Parts.CATALOG = [1, 2, 3].map((i) => ({ id: "c" + i, options: [{ id: "o" + i, cost: 5000 }] }));`, ctx);
  Career.load(); Career.engage(true);
  // The control: with storage healthy the same purchase succeeds and is kept.
  assert.equal(Career.research({ id: "floor", cost: 1 }), true);
  assert.equal(Career.data().owned.indexOf("floor") >= 0, true);
  const money = Career.data().money, lvl = Career.data().budgetLvl, owned = Career.data().owned.slice();
  full = true;
  assert.equal(Career.research({ id: "wing", cost: 1 }), false);
  assert.equal(Career.saveStatus().durable, false);
  assert.equal(Career.data().money, money);
  assert.deepEqual(Career.data().owned.slice(), owned);
  assert.notEqual(BUDGET_COST(Career), null, "the harness must offer a cap rung, or this proves nothing");
  assert.equal(Career.upgradeBudget(), false);
  assert.equal(Career.data().money, money);
  assert.equal(Career.data().budgetLvl, lvl);
});

test("deleteSlot removes the slot's careerSetup sheets and no other slot's (#7751)", () => {
  const disk = new Map([
    ["apex26.career.driver.0", JSON.stringify(save(1, 100))],
    ["apex26.careerSlot", JSON.stringify("driver:0")],
    ["apex26.careerSetup.driver.0.haas", JSON.stringify({ seed: 1 })],
    ["apex26.careerSetup.driver.1.haas", JSON.stringify({ seed: 1 })],
  ]);
  const { Career } = load({ disk });
  assert.equal(Career.deleteSlot("driver", 0).durable, true);
  assert.equal(disk.has("apex26.careerSetup.driver.0.haas"), false);
  assert.equal(disk.has("apex26.careerSetup.driver.1.haas"), true);
});

test("Career.load() and SeasonCal.load() leave storage byte-identical; the boot step writes once (#7338 C)", () => {
  const legacy = save(3, 300); delete legacy.v;
  const old = save(2, 202); old.v = 1;
  const disk = new Map([
    ["apex26.career", JSON.stringify(legacy)],                  // a pre-slot save migrateSlots moves
    ["apex26.careerSlot", JSON.stringify("driver:2")],          // points at an empty slot: load falls back
    ["apex26.career.driver.1", JSON.stringify(old)],            // a v1 save that climbs in memory
    ["apex26.season", JSON.stringify({ round: 1, pts: { d0: 10 }, teamPts: {}, driverCodes: {} })],   // no config snapshot yet
  ]);
  const { Career, SeasonCal, SaveMigrate } = load({ disk });
  const before = JSON.stringify([...disk]);
  for (let n = 0; n < 2; n++) {   // a menu hint, an import refresh: any number of reads
    assert.equal(Career.load().money, 202);
    assert.ok(SeasonCal.load());
  }
  assert.equal(JSON.stringify([...disk]), before, "a read writes nothing: not the legacy move, the pointer, the climbed shape or the season");
  Career.persistMigrations();
  assert.equal(disk.get("apex26.career"), "null", "the boot step moves the legacy save");
  assert.equal(JSON.parse(disk.get("apex26.careerSlot")), "driver:0", "and repoints the fallen-back pointer (to the moved save)");
  const live = JSON.parse(disk.get("apex26.career.driver.0"));
  assert.equal(live.money, 300);
  assert.equal(live.v, SaveMigrate.CAREER_V, "and persists the climbed shape");
});

test("deleting the live slot repoints careerSlot to the slot load() lands on (#7338 C review)", () => {
  const disk = new Map([
    ["apex26.career.driver.0", JSON.stringify(save(1, 100))],
    ["apex26.career.myteam.1", JSON.stringify({ ...save(2, 222), flavour: "myteam" })],
    ["apex26.careerSlot", JSON.stringify("driver:0")],
  ]);
  const { Career } = load({ disk });
  Career.load();
  assert.equal(Career.deleteSlot("driver", 0).durable, true);
  assert.equal(JSON.parse(disk.get("apex26.careerSlot")), "myteam:1", "the delete repoints; load() never writes");
  const before = disk.get("apex26.careerSlot");
  assert.equal(Career.load().money, 222);
  assert.equal(disk.get("apex26.careerSlot"), before);
});

// #11027 G417 + G421: an ended career (5-season cap) in a tab that lost the writer lock. The CAREER SUMMARY is
// read-only, so GO still opens it; the hub header reads the sealed ended.year, not the rolled-over year.
test("#11027 G417/G421: an ended career opens its summary while writerRefused, headed by ended.year", async () => {
  const ended = save(0, 100); ended.year = 2031; ended.ended = { reason: "cap", year: 2030 };
  const disk = new Map([["apex26.career.driver.0", JSON.stringify(ended)], ["apex26.careerSlot", JSON.stringify("driver:0")]]);
  const locks = writerLocks(), clock = writerClock();
  locks.client().request("apex26-career-writer", { mode: "exclusive", ifAvailable: true }, () => new Promise(() => {}));
  const h = load({ disk, navigator: { locks: locks.client() }, AbortController, ...clock });
  await settle(); clock.deadline(); await h.store.mirror.ready;
  h.Career.load();
  assert.equal(h.store.careerWriter.state, "busy", "this tab does not own the career writer");
  assert.equal(h.Career.state().ended.year, 2030);
  const { screen, dom } = careerScreen(h);
  screen.openHub();
  assert.equal(dom.byId("cr-title").textContent, "CAREER 2030", "G421: the ended hub's header is ended.year");
  const shown = [];
  h.ctx.Screens.go = ((go) => (id, ...a) => { shown.push(id); return go ? go(id, ...a) : undefined; })(h.ctx.Screens.go);
  dom.byId("cr-go").onclick();
  assert.equal(shown.at(-1), "career-history", "G417: GO opens the read-only CAREER SUMMARY");
  assert.equal(dom.byId("ch-ended").children[0].textContent, "CAREER COMPLETE · 5 SEASONS · 2030", "the summary names the same year");
});

test("#11027: REVIEW SEASON opens while writerRefused at season done", async () => {
  const disk = new Map([["apex26.career.driver.0", JSON.stringify(save(0, 100))], ["apex26.careerSlot", JSON.stringify("driver:0")]]);
  const prep = load({ disk });
  prep.Career.load(); prep.Career.engage(true); prep.SeasonCal.engage("career");
  const live = prep.Career.data();
  live.deal.left = 1;
  live.season.round = prep.Career.roundsTotal() - 1;
  const player = { driverId: "haas:0", code: "YOU", team: { id: "haas" }, finished: true, retired: false, cuts: 0, penalty: 0, gridPos: 1 };
  assert.ok(prep.Career.scoreRound([player], player)?.save.durable);
  assert.ok(prep.Career.seasonDone());
  const locks = writerLocks(), clock = writerClock();
  locks.client().request("apex26-career-writer", { mode: "exclusive", ifAvailable: true }, () => new Promise(() => {}));
  const h = load({ disk, navigator: { locks: locks.client() }, AbortController, ...clock });
  await settle(); clock.deadline(); await h.store.mirror.ready;
  h.Career.load();
  h.Career.engage(true);
  assert.ok(h.Career.seasonDone());
  assert.equal(h.store.careerWriter.state, "busy");
  const { screen, dom } = careerScreen(h);
  screen.openHub();
  assert.equal(dom.byId("cr-go").textContent, "REVIEW SEASON");
  const shown = [];
  h.ctx.Screens.go = ((go) => (id, ...a) => { shown.push(id); return go ? go(id, ...a) : undefined; })(h.ctx.Screens.go);
  dom.byId("cr-go").onclick();
  assert.equal(shown.at(-1), "career-offers", "read-only review sheet");
  assert.match(dom.byId("co-title").textContent, /SEASON REVIEW/);
});

function assertPopulatedCareerLoaded(data, careerV, label) {
  assert.ok(data, label + ": career loaded");
  assert.equal(data.v, careerV, label + ": at CAREER_V");
  assert.deepEqual(JSON.parse(JSON.stringify(data.history)), POPULATED_AFTER_FULL.history, label + ": history");
  assert.deepEqual(JSON.parse(JSON.stringify(data.tally)), POPULATED_AFTER_FULL.tally, label + ": tally");
  assert.deepEqual(data.results.map((r) => ({ r: r.r, p: r.p, pts: r.pts })), POPULATED_AFTER_FULL.results, label + ": results");
  assert.ok(POPULATED_AFTER_FULL.ownedSorted.every((id) => data.owned.includes(id)), label + ": owned has " + data.owned.join(","));
  assert.deepEqual(JSON.parse(JSON.stringify(data.dev["haas:0"])), POPULATED_AFTER_FULL.devRow, label + ": dev");
  const pts = data.season.pts || {};
  const champ = Object.values(pts).reduce((n, v) => n + v, 0);
  assert.equal(champ, 43, label + ": season championship points");
}

const FIXTURE = (name) => JSON.parse(readFileSync(join(ROOT, "tests/data/save-fixtures", name), "utf8"));

for (const [fixtureName, label] of [
  ["career-v0-populated.json", "v0 populated file"],
  ["career-v1-populated.json", "v1 populated file"],
  ["career-v2-populated.json", "v2 populated file"],
]) {
  test(`populated fixture ${fixtureName} survives SaveFile.applyDoor and Career.load`, async () => {
    const h = await bootCareerSaveDoor();
    const r = await h.loadCareerFile(FIXTURE(fixtureName));
    assert.equal(r.door.ok, true, r.door.reason || "door refused");
    assertPopulatedCareerLoaded(r.data, h.SaveMigrate.CAREER_V, label);
  });
}
