/* perf-sentinel.test.mjs — the crash sentinel's memory must not outlive the
 * build that earned it.
 *
 * WHY THIS EXISTS. A jetsam/OOM kill leaves no signal, so PerfGov infers one
 * from a race flag that survived to the next boot, and records "strikes" in
 * localStorage. Two strikes pin the feature floor at tier 4 and pre-drop the
 * render scale, and the only way back is finishing whole races — on a game
 * that, in safe mode, looks broken enough that nobody wants to.
 *
 * That is a one-way door, and a real device went through it: a build shipped
 * a Rapier world by accident, phones ran out of memory, and fixing the build
 * changed nothing for the devices already holding strikes. A strike is
 * evidence about CODE. Replace the code and the evidence expires.
 *
 * Run: node --test tests/unit/perf-sentinel.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { seedLogGlobal } from "../helpers/seed-log.mjs";
import { seedStoreGlobal } from "../helpers/seed-store.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
seedLogGlobal();
seedStoreGlobal();   // perf.js persists the sentinel through GameStore.store's raw lane
const SRC = fs.readFileSync(path.join(ROOT, "js/perf/governor.js"), "utf8");

// A localStorage that is just a Map, and a fresh PerfGov evaluated against it.
// The raw lane reads the `localStorage` global live on every call, so
// swapping it per test is enough.
function boot(store, build) {
  globalThis.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
  };
  globalThis.window = { __APEX_BUILD: build };
  const PerfGov = eval(SRC + ";PerfGov");
  PerfGov.init({ isMobile: true, getRenderScale: () => 1, setRenderScale: () => true });
  return PerfGov;
}

test("a race that never ended is counted as a crash", () => {
  // The mechanism itself, so the expiry below cannot pass by breaking it.
  // SENT_TICKED is the session that presented: SENT_ACTIVE alone is a menu
  // world build (loadTrackStepped) and must not spend a strike.
  const store = { "apex26.crashStrikesBuild": "900", "apex26.raceActive": "1", "apex26.raceTicked": "1" };
  const g = boot(store, 900);
  assert.equal(g.strikes(), 1, "one strike for the race that did not finish");
  assert.equal(g.tierFloor(), 2, "one strike sheds the lamp-shadow/SSR tier");
  assert.equal(store["apex26.raceActive"], undefined, "the flag is consumed, not re-counted");
});

test("two strikes pin the heavy floor — the state that looks like a broken renderer", () => {
  const g = boot({ "apex26.crashStrikesBuild": "900", "apex26.crashStrikes": "2" }, 900);
  assert.equal(g.strikes(), 2);
  assert.equal(g.tierFloor(), 4, "SSAO, god rays and bloom all shed, and the floor holds them there");
});

test("a NEW BUILD clears the strikes", () => {
  // The fix. Same device, same localStorage, code that has been replaced.
  const store = { "apex26.crashStrikesBuild": "895", "apex26.crashStrikes": "3" };
  const g = boot(store, 898);
  assert.equal(g.strikes(), 0, "strikes earned by another build say nothing about this one");
  assert.equal(g.tierFloor(), 0, "and the safe-mode floor lifts with them");
  assert.equal(store["apex26.crashStrikesBuild"], "898", "the new build is recorded");
});

test("an update mid-race is not a crash", () => {
  // The shell version guard force-reloads a stale PWA, which can land while a
  // race is running. That leaves the race flag set through a build change —
  // which is an update, not a kill, and must not cost a strike.
  const store = { "apex26.crashStrikesBuild": "895", "apex26.raceActive": "1" };
  const g = boot(store, 898);
  assert.equal(g.strikes(), 0);
});

test("within the SAME build the strikes still accumulate", () => {
  // The expiry must not defeat the sentinel: a phone dying repeatedly on one
  // build has to keep degrading.
  const store = { "apex26.crashStrikesBuild": "898", "apex26.crashStrikes": "1", "apex26.raceActive": "1", "apex26.raceTicked": "1" };
  const g = boot(store, 898);
  assert.equal(g.strikes(), 2);
  assert.equal(g.tierFloor(), 4);
});

test("clearStrikes() is the manual way out", () => {
  const store = { "apex26.crashStrikesBuild": "898", "apex26.crashStrikes": "4" };
  const g = boot(store, 898);
  assert.equal(g.tierFloor(), 4);
  g.clearStrikes();
  assert.equal(g.strikes(), 0);
  assert.equal(g.tierFloor(), 0);
  assert.equal(store["apex26.crashStrikes"], "0", "and it survives the next boot");
});

test("paying a strike down on GRAPHICS: MEDIUM releases autoTier to the new crash floor (#3294)", () => {
  // init seeds _perfTier at the crash floor; the release used to compare
  // against _floorTier(), which folds in the preset, so 2 > 2 kept it at 2.
  for (const pay of ["cleanRace", "clearStrikes"]) {
    const g = boot({ "apex26.crashStrikesBuild": "900", "apex26.crashStrikes": "1" }, 900);
    g.setUserTier(2);
    assert.equal(g.autoTier(), 2, "one strike floors autoTier at 2");
    g[pay]();
    assert.equal(g.tierFloor(), 0, `${pay} lifts the crash floor`);
    assert.equal(g.autoTier(), 0, `${pay} releases autoTier with it: bloom, SSAO, god rays come back`);
    assert.equal(g.tier(), 2, "the GRAPHICS preset still floors tier() at read time");
  }
});

test("a menu world build that never raced is not a crash", () => {
  // js/game.js loadTrackStepped arms SENT_ACTIVE for Home/flyby prep. A reload
  // during post-Quali SCENE LOADING left that flag set with no race frame.
  const store = { "apex26.crashStrikesBuild": "900", "apex26.raceActive": "1" };
  const g = boot(store, 900);
  assert.equal(g.strikes(), 0, "no tick() means no session, so no strike");
  assert.equal(g.tierFloor(), 0);
  assert.equal(store["apex26.raceActive"], undefined);
  assert.equal(store["apex26.raceTicked"], undefined);
});

test("the first race tick stamps the session so a later kill still counts", () => {
  const store = { "apex26.crashStrikesBuild": "900" };
  const g = boot(store, 900);
  g.sentinelArm(true);
  assert.equal(store["apex26.raceActive"], "1");
  assert.equal(store["apex26.raceTicked"], undefined);
  g.tick(16.7);
  assert.equal(store["apex26.raceTicked"], "1");
  g.sentinelArm(false);
  assert.equal(store["apex26.raceActive"], undefined);
  assert.equal(store["apex26.raceTicked"], undefined);
});

test("desktop never enters safe mode at all", () => {
  // The suite runs on desktop; a governor that could pin itself there would
  // make every render spec depend on the last one that crashed.
  globalThis.localStorage = {
    getItem: () => "9", setItem: () => {}, removeItem: () => {},
  };
  globalThis.window = { __APEX_BUILD: 898 };
  const PerfGov = eval(SRC + ";PerfGov");
  PerfGov.init({ isMobile: false, getRenderScale: () => 1, setRenderScale: () => true });
  assert.equal(PerfGov.strikes(), 0);
  assert.equal(PerfGov.tierFloor(), 0);
});

test("lifetime evidence counts ticked crashes once across same/new builds, excluding menus", () => {
  for (const next of [900, 901]) for (const ticked of [false, true]) {
    const store = { "apex26.crashStrikesBuild": "900", "apex26.raceActive": "1", "apex26.crashSeen": "2" };
    if (ticked) store["apex26.raceTicked"] = "1";
    const g = boot(store, next);
    assert.equal(g.crashSeen().seen, ticked ? 3 : 2);
    assert.equal(g.strikes(), ticked && next === 900 ? 1 : 0);
    if (ticked) assert.equal(g.crashSeen().lastBuild, "900");
    assert.equal(boot(store, next).crashSeen().seen, ticked ? 3 : 2);
  }
});

// #7598 (#7500 row 4): cleanRace() is the only pay-down and runs only from endRace, so a phone with strikes
// that samples maps (start, race a while, quit) kept its tier floor for the session and across boots.
test("a minute of race time pays one strike even when the race is quit, not finished (#7598)", () => {
  const store = { "apex26.crashStrikesBuild": "900", "apex26.crashStrikes": "2" };
  const g = boot(store, 900);
  assert.equal(g.tierFloor(), 4);
  g.sentinelArm(true);
  for (let i = 0; i < 3700; i++) g.tick(16.7);   // ~62 s of race frames
  g.sentinelArm(false);                         // quit to menu: no cleanRace()
  g.sentinelArm(true);                          // the next map
  assert.equal(g.strikes(), 1, "the sampled race paid a strike");
  assert.equal(store["apex26.crashStrikes"], "1", "and the pay-down is persisted");
  assert.equal(g.tierFloor(), 2, "the next race starts on the lower floor");
});

test("a tab-hide mid-race does not let one race pay twice (#7598)", () => {
  const g = boot({ "apex26.crashStrikesBuild": "900", "apex26.crashStrikes": "2" }, 900);
  g.sentinelArm(true);
  for (let i = 0; i < 3700; i++) g.tick(16.7);
  g.sentinelArm(false);                         // visibilitychange: hidden (platform-session.js)
  for (let i = 0; i < 600; i++) g.tick(16.7);   // back in the same race
  g.cleanRace();
  assert.equal(g.strikes(), 1, "one race, one strike");
  g.sentinelArm(true);
  assert.equal(g.strikes(), 1);
});

test("a short sample pays nothing, and a finished race does not pay twice (#7598)", () => {
  const g = boot({ "apex26.crashStrikesBuild": "900", "apex26.crashStrikes": "2" }, 900);
  g.sentinelArm(true);
  for (let i = 0; i < 600; i++) g.tick(16.7);   // ~10 s, then a restart re-arms
  g.sentinelArm(true);
  assert.equal(g.strikes(), 2, "ten seconds is not evidence");
  for (let i = 0; i < 3700; i++) g.tick(16.7);
  g.cleanRace();
  assert.equal(g.strikes(), 1, "one finish, one strike");
  g.sentinelArm(true);
  assert.equal(g.strikes(), 1, "the finished race's time was spent by cleanRace");
});

// #7598 (#7500 row 5): the stall watchdog's LOW used to stay until a GRAPHICS change or a reload, so one bad stall
// left every later map on LOW (and the lower DPR preset) while the menu still read HIGH.
test("the stall watchdog's forced LOW hands the player's tier back at the next race start (#7598)", () => {
  const g = boot({ "apex26.crashStrikesBuild": "900" }, 900);
  g.setUserTier(0);                // GRAPHICS HIGH
  g.sentinelArm(true);
  g.forceLow();
  assert.equal(g.userTier(), 4, "the watchdog sheds to LOW for the rest of this race");
  g.forceLow();                    // a second shed must not record LOW as the player's tier
  g.sentinelArm(false);
  assert.equal(g.userTier(), 4, "still LOW in the menu after the stalled race");
  g.sentinelArm(true);
  assert.equal(g.userTier(), 0, "the next race starts on the player's own tier");
  g.sentinelArm(false); g.sentinelArm(true);
  assert.equal(g.userTier(), 0, "and nothing is restored twice");
});

test("a GRAPHICS choice after the forced LOW wins over the restore (#7598)", () => {
  const g = boot({ "apex26.crashStrikesBuild": "900" }, 900);
  g.setUserTier(1);
  g.sentinelArm(true);
  g.forceLow();
  g.setUserTier(3);                // the player picks a preset in the menu
  g.sentinelArm(true);
  assert.equal(g.userTier(), 3, "the player's later choice is kept");
});
