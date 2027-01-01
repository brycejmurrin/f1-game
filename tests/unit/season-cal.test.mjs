/* season-cal.test.mjs — the SEASON calendar/format model, in a VM.
 *
 * js/career/season-cal.js is pure rules with no DOM, so like career-settle.test.mjs
 * and race-control.test.mjs it loads whole into a VM with stub GameStore / Tracks
 * / Teams and is driven directly. Playwright buys nothing here and costs 20 s a
 * case.
 *
 * THE RULE THIS FILE EXISTS FOR is the two-gate split in the module header: the
 * CALENDAR follows the player whenever the flow is not "career", but the FORMAT
 * follows the player ONLY in "season". A single "not career" gate compiles, ships
 * and silently gives a one-off Grand Prix the season's sprint distance and its
 * points table — nothing in the browser suite would notice, because both look
 * like an ordinary race. `format accessors are neutral outside a season` below is
 * the assertion that catches it.
 *
 * Run: node --test tests/unit/season-cal.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

// Eight championship circuits and three classics — enough shape to test slicing,
// ordering and "a classic is a legal round" without carrying all 40 defs.
function trackDefs() {
  const season = ["bahrain", "jeddah", "melbourne", "suzuka", "imola", "monaco", "montreal", "monza"]
    .map((id) => ({ id, name: id.toUpperCase(), classic: false }));
  const classics = ["kyalami", "estoril", "adelaide"]
    .map((id) => ({ id, name: id.toUpperCase(), classic: true }));
  return { LIST: season.concat(classics), SEASON: season };
}

// `const SeasonCal` lands in the context's global LEXICAL scope, not on the
// global object — read it back by evaluating its name (same shape as
// career-settle.test.mjs).
function load(stored0, tracks0, extra) {
  const stored = new Map(Object.entries(stored0 || {}));
  const subscribers = [];
  const revisions = new Map();
  let clearRevision = 0;
  const tracks = tracks0 || trackDefs();
  const notify = (change) => subscribers.forEach((fn) => fn(change));
  const bump = (key) => revisions.set(key, (revisions.get(key) || 0) + 1);
  const write = (k, v) => {
    stored.set(k, v);
    bump(k);
    notify({ key: k, local: true, durable: true });
    return { ok: true, durable: true, reason: null };
  };
  const ctx = vm.createContext({
    Math, JSON, Object, Array, String, Number, Set, Map, isNaN, isFinite, parseInt, console,
    GameStore: {
      store: {
        get: (k, d) => (stored.has(k) ? stored.get(k) : d),
        set: (k, v) => write(k, v).durable,
        write,
        keyRevision: (k) => clearRevision + ":" + (revisions.get(k) || 0),
        subscribe: (fn) => { subscribers.push(fn); return () => {}; },
      },
    },
    Tracks: tracks,
    Teams: { ink: (t) => t && t.color, POINTS },
    ...(extra || {}),
    // award() calls Career.scored at call time (career.js loads first in the shell).
    // Same formula as Career.scored; a harness Career.scored wins if one is passed.
    Career: {
      scored: (c) => (c.classified != null ? !!c.classified : !c.retired),
      ...((extra && extra.Career) || {}),
    },
  });
  seedLog(ctx);
  seedSaveMigrate(ctx);   // season-cal delegates roundMap/finishMap to SaveMigrate
  vm.runInContext(readFileSync(join(ROOT, "js/career/season-cal.js"), "utf8"), ctx, { filename: absSrc("js/career/season-cal.js") });
  // Load M4 after SeasonCal to exercise the shuffle's call-time dependency.
  vm.runInContext(readFileSync(join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  return {
    S: vm.runInContext("SeasonCal", ctx), stored, tracks, store: ctx.GameStore.store,
    writes: (key) => revisions.get(key) || 0,   // how many times `key` was written (bumps count too)
    foreign: (key) => {
      if (key == null) clearRevision++;
      else bump(key);
      notify({ key, foreign: true, clear: key == null });
    },
  };
}

// A classified field, finishing in the order given. Points / finishes / FL need
// `finished` (BUGS.md B4); retired cars stay at 0 even if they crossed the line.
function field(n, retired) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const isRet = !!(retired || []).includes(i);
    out.push({
      driverId: "d" + i, code: "D" + i, team: { id: "t" + i },
      finished: !isRet, retired: isRet,
    });
  }
  return out;
}

// ── the config ────────────────────────────────────────────────────────────────

test("a fresh config is the built-in championship calendar", () => {
  const { S, tracks } = load();
  const c = S.config();
  assert.deepEqual(c.trackIds, tracks.SEASON.map((t) => t.id));
  assert.equal(c.quali, true);
  assert.equal(c.sprint, false);
  assert.equal(c.points, "modern");
});

test("normalise drops unknown ids, collapses duplicates and keeps order", () => {
  const { S } = load();
  const c = S.normalize({ trackIds: ["monza", "nowhere", "monza", "kyalami"] });
  assert.deepEqual(c.trackIds, ["monza", "kyalami"]);
});

test("an empty or unusable calendar falls back rather than leaving zero rounds", () => {
  const { S, tracks } = load();
  assert.deepEqual(S.normalize({ trackIds: [] }).trackIds, tracks.SEASON.map((t) => t.id));
  assert.deepEqual(S.normalize({ trackIds: ["nowhere"] }).trackIds, tracks.SEASON.map((t) => t.id));
  assert.deepEqual(S.normalize(null).trackIds, tracks.SEASON.map((t) => t.id));
});

test("out-of-range format values fall back instead of shipping into a race", () => {
  const { S } = load();
  const c = S.normalize({ laps: 999, points: "gibberish", quali: "yes", sprint: "yes" });
  assert.equal(c.laps, S.DEFAULT_LAPS);
  assert.equal(c.points, "modern");
  assert.equal(c.quali, true, "only an explicit false turns qualifying off");
  assert.equal(c.sprint, false, "only an explicit true turns the sprint on");
});

test("setConfig persists the NORMALISED config, not what it was handed", () => {
  const { S, stored } = load();
  S.setConfig({ trackIds: ["monza", "monza", "nope"], laps: 10, points: "classic" });
  assert.deepEqual(stored.get("seasonCfg").trackIds, ["monza"]);
  assert.equal(stored.get("seasonCfg").laps, 10);
});

test("a foreign calendar write invalidates SeasonCal's own resolved cache", () => {
  const { S, stored, foreign } = load({ seasonCfg: { trackIds: ["monza"] } });
  assert.equal(S.track(0).id, "monza");
  stored.set("seasonCfg", { trackIds: ["kyalami"] });
  foreign("seasonCfg");
  assert.equal(S.track(0).id, "kyalami");
});

test("an active season keeps its saved rules when seasonCfg changes elsewhere", () => {
  const { S, stored, foreign } = load({
    seasonCfg: { trackIds: ["kyalami"], points: "modern", sprint: false },
    season: {
      round: 0, pts: {}, teamPts: {}, driverCodes: {},
      config: { trackIds: ["monza"], points: "classic", sprint: true, laps: 10 },
    },
  });
  S.engage("season");
  const season = S.load();
  assert.equal(S.track(0).id, "monza");
  assert.deepEqual(S.pointsTable(), S.CLASSIC_POINTS);
  assert.equal(S.sprintOn(), true);
  assert.equal(Object.isFrozen(season.config), true);
  assert.equal(Object.isFrozen(season.config.trackIds), true);

  stored.set("seasonCfg", { trackIds: ["suzuka"], points: "modern", sprint: false });
  foreign("seasonCfg");
  assert.equal(S.track(0).id, "monza", "the in-progress calendar is a save property");
  assert.deepEqual(S.pointsTable(), S.CLASSIC_POINTS, "scoring cannot change under banked points");
  assert.equal(S.sprintOn(), true);
});

test("load migrates a legacy season by snapshotting its current config; the boot step persists it", () => {
  const { S, stored, writes } = load({
    seasonCfg: { trackIds: ["monza", "monaco"], points: "classic", drop: 2 },
    season: { round: 1, pts: { d0: 10 }, teamPts: {}, driverCodes: {} },
  });
  S.engage("season");
  const season = S.load();
  assert.deepEqual(Array.from(season.config.trackIds), ["monza", "monaco"]);
  assert.equal(season.config.points, "classic");
  assert.equal(season.config.drop, 2);
  assert.equal(writes("season"), 0, "a read never writes (#7338 C)");
  // game.js boot: migrate-and-save once, unless the read was lossy.
  if (!S.lastLoadLossy()) S.save(season, { migration: true });
  assert.equal(stored.get("season").config, season.config,
    "the one-time migration is durable, not repeated on every reload");
});

test("a foreign season save conflicts before standings mutate or stale data writes", () => {
  const { S, stored, foreign } = load({
    seasonCfg: { trackIds: ["monza", "monaco"] },
    season: { round: 0, pts: {}, teamPts: {}, driverCodes: {} },
  });
  S.engage("season");
  const local = S.load();
  const winner = { round: 1, pts: { d0: 25 }, teamPts: { t0: 25 }, driverCodes: { d0: "D0" }, config: local.config };
  stored.set("season", winner);
  foreign("season");

  assert.equal(S.conflicted(), true);
  assert.equal(S.award(local, field(2)), null);
  assert.equal(local.round, 0, "a result that cannot be saved must not enter RAM");
  assert.equal(S.save(local).reason, "conflict");
  assert.equal(S.clear().reason, "conflict", "finishing locally cannot delete the other tab's winner");
  assert.equal(stored.get("season"), winner);
});

test("a refused award clears last round's fastest-lap recipient, so the sheet paints no stale +FL", () => {
  // award() returned on the save conflict BEFORE `delete season.lastFl`, and the
  // results sheet still showed +FL (+1 pt) for last round's holder (bug hunt 2026-10-05 G9).
  const { S, stored, foreign } = load({
    seasonCfg: { trackIds: ["monza", "monaco"], flPoint: true },
    season: { round: 1, pts: { d0: 26 }, teamPts: {}, driverCodes: {}, lastFl: "d0" },
  });
  S.engage("season");
  const local = S.load();
  assert.equal(local.lastFl, "d0", "precondition: last round's recipient is on the season");
  stored.set("season", { round: 2, pts: {}, teamPts: {}, driverCodes: {}, config: local.config });
  foreign("season");
  assert.equal(S.award(local, field(2), "d0"), null, "the conflict refuses the award");
  assert.equal(local.lastFl, undefined, "…and no +FL survives it");
  assert.equal(local.pts.d0, 26, "standings untouched");
});

test("setup apply refuses a foreign season before changing active rules", () => {
  const { S, stored, foreign } = load({ seasonCfg: { trackIds: ["monza"], points: "modern" },
    season: { round: 0, pts: {}, teamPts: {}, driverCodes: {} } });
  S.engage("season");
  const local = S.load();
  const winner = { round: 1, pts: { d0: 25 }, teamPts: {}, driverCodes: {}, config: local.config };
  stored.set("season", winner); foreign("season");
  const result = S.applyConfig({ trackIds: ["kyalami"], points: "classic" });
  assert.equal(result.reason, "conflict");
  assert.equal(result.season, null);
  assert.equal(S.track(0).id, "monza");
  assert.equal(stored.get("season"), winner);
  assert.equal(stored.get("seasonCfg").points, "modern");
});

test("unchanged setup preserves the first qualifying grid without writing the save", () => {
  const { S, stored, writes } = load();
  S.engage("season");
  const season = S.restart();
  Object.assign(season, { seed: 42, qualiTrack: "bahrain", qualiMode: "season", qualiSeat: "t0:d0",
    qualiOrder: [{ id: "d0", t: 80, human: true }, { id: "d1", t: 81 }] });
  S.save(season);
  const before = JSON.stringify(stored.get("season")), revision = writes("season");
  const result = S.applyConfig({ ...S.config(), trackIds: [...S.config().trackIds] });
  assert.equal(result.ok, true);
  assert.equal(result.season, season);
  assert.equal(JSON.stringify(stored.get("season")), before);
  assert.equal(writes("season"), revision, "no-op APPLY does not write or advance the revision");
  assert.equal(S.hasProgress(season), false, "qualifying alone must not unlock scored standings");
  const changed = S.applyConfig({ ...S.config(), laps: 10 });
  assert.equal(changed.season.qualiOrder, undefined, "an intentional changed setup still starts fresh");
  assert.equal(changed.season.config.laps, 10);
});

test("a refused save (invalid) is not inherited by a no-op APPLY as STORAGE IS FULL", () => {
  const { S } = load();
  S.engage("season");
  const season = S.restart();
  assert.equal(S.save(null).durable, false, "invalid save is refused");
  const result = S.applyConfig({ ...S.config(), trackIds: [...S.config().trackIds] });
  assert.equal(result.ok, true);
  assert.equal(result.season, season);
  assert.equal(result.durable, true, "nothing was written, so nothing is session-only");
});

test("#11945 A2: a refused season write (ok:false) leaves the rules and season unchanged; quota still adopts", () => {
  const { S, store } = load();
  S.engage("season");
  const season = S.restart();
  const before = JSON.stringify(S.config());
  const write = store.write;
  store.write = () => ({ ok: false, durable: false, reason: "invalid" });
  const next = { ...S.config(), sprint: !S.config().sprint };
  const refused = S.applyConfig(next);
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "invalid");
  assert.equal(refused.season, null, "no season is handed back to adopt");
  assert.equal(JSON.stringify(S.config()), before, "the config is unchanged");
  store.write = (key, value) => { write(key, value); return { ok: true, durable: false, reason: "QuotaExceededError" }; };
  const quota = S.applyConfig(next);
  assert.notEqual(quota.season, null, "a quota failure still adopts the new season");
  assert.notEqual(quota.season, season);
  assert.equal(quota.durable, false);
  assert.equal(S.config().sprint, next.sprint, "the quota case adopts the new rules");
});

test("unchanged setup preserves round and sprint progress, and session-only save status", () => {
  for (const progress of [{ round: 2 }, { round: 0, stage: "race" }]) {
    const { S, writes, store } = load({ seasonCfg: { sprint: true } });
    S.engage("season");
    const season = Object.assign(S.restart(), progress, { pts: { d0: 8 }, seed: 42 });
    const write = store.write;
    store.write = (key, value) => { write(key, value); return { ok: true, durable: false, reason: "QuotaExceededError" }; };
    S.save(season);
    const revision = writes("season");
    const result = S.applyConfig(S.config());
    assert.equal(result.season, season);
    assert.equal(result.season.pts.d0, 8);
    assert.equal(result.durable, false, "a no-op must not announce a failed save as durable");
    assert.equal(result.reason, "QuotaExceededError");
    assert.equal(writes("season"), revision);
  }
});

test("unchanged setup starts a new championship after every round is complete", () => {
  const { S, stored, writes } = load({ seasonCfg: { trackIds: ["monza", "monaco"] } });
  S.engage("season");
  const completed = Object.assign(S.restart(), { round: 2, pts: { d0: 50 }, seed: 42 });
  S.save(completed);
  const revision = writes("season");
  assert.equal(S.canRace(completed), false);
  const result = S.applyConfig(S.config());
  assert.equal(result.ok, true);
  assert.notEqual(result.season, completed);
  assert.equal(result.season.round, 0);
  assert.deepEqual(Object.keys(result.season.pts), []);
  assert.equal(result.season.seed, undefined);
  assert.equal(S.canRace(result.season), true);
  assert.equal(S.trackIndex(result.season.round), 7, "new season selects Monza, not an invalid final-round index");
  assert.equal(writes("season"), revision + 1);
  assert.equal(stored.get("season"), result.season);
});

test("setup comparison uses saved rules, not mutable preferences, and compares every setup field", () => {
  const { S, stored, writes } = load();
  S.engage("season");
  const season = S.restart();
  S.save(season);
  const saved = season.config;
  for (const change of [{ trackIds: [...saved.trackIds].reverse() }, { quali: false }, { sprint: true },
    { sprint: "rounds", sprintIds: ["monza"] }, { laps: 10 }, { points: "classic" }, { flPoint: true }, { drop: 2 }]) {
    assert.equal(S.matchesConfig(season, { ...saved, ...change }), false, JSON.stringify(change));
  }
  S.setConfig({ ...saved, laps: 10 });
  assert.equal(S.matchesConfig(season, S.config()), false, "APPLY of different preferences restarts the saved rules");
  const revision = writes("season");
  assert.equal(S.applyConfig(saved).season, season, "choosing the saved setup keeps its progress");
  assert.equal(writes("season"), revision);
  assert.equal(stored.get("seasonCfg").laps, saved.laps, "preferences follow the applied setup");
});

test("unchanged setup still refuses a foreign save, then preserves the reloaded winner", () => {
  const { S, stored, foreign, writes } = load();
  S.engage("season");
  const local = S.load();
  const winner = { ...local, round: 2, pts: { d0: 25 } };
  stored.set("season", winner); foreign("season");
  const revision = writes("season");
  assert.equal(S.applyConfig(S.config()).reason, "conflict");
  assert.equal(stored.get("season"), winner);
  assert.equal(writes("season"), revision);
  const reloaded = S.load();
  assert.equal(S.applyConfig(S.config()).season, reloaded);
  assert.equal(reloaded.round, 2);
});

// ── the calendar gate ─────────────────────────────────────────────────────────

test("the calendar is the player's in season AND in gp, but never in career", () => {
  const { S, tracks } = load({ seasonCfg: { trackIds: ["monza", "kyalami", "monaco"] } });
  for (const flow of ["season", "gp"]) {
    S.engage(flow);
    assert.equal(S.rounds(), 3, flow);
    assert.equal(S.track(0).id, "monza", flow);
  }
  // gp matters on its own: js/game.js reads the calendar at boot and on the title
  // screen, where the flow is still "gp" and the standalone save is what it means.
  S.engage("career");
  assert.equal(S.rounds(), tracks.SEASON.length);
  assert.equal(S.track(0).id, "bahrain");
});

test("trackIndex is a Tracks.LIST index and a classic is a legal round", () => {
  const { S, tracks } = load({ seasonCfg: { trackIds: ["kyalami", "monza"] } });
  S.engage("season");
  assert.equal(S.trackIndex(0), tracks.LIST.findIndex((t) => t.id === "kyalami"));
  assert.equal(S.trackIndex(1), tracks.LIST.findIndex((t) => t.id === "monza"));
  assert.equal(S.trackIndex(2), -1, "past the last round is -1, as Tracks.seasonIndex was");
});

// ── the format gate — see the file header ─────────────────────────────────────

test("format accessors are neutral outside a season, whatever the config holds", () => {
  const { S } = load({ seasonCfg: { quali: false, sprint: true, points: "classic", laps: 25 } });
  for (const flow of ["gp", "career"]) {
    assert.equal(S.engage(flow), undefined);
    assert.equal(S.quali(), true, `${flow} must still qualify when asked to`);
    assert.equal(S.stage(null), "race", `${flow} has no sprint leg`);
    assert.equal(S.lapsFor(58, null), 58, `${flow} keeps the distance it was given`);
    assert.equal(S.formatLaps(3), 3, `${flow} opens #rs-laps on its own default`);
    assert.deepEqual(S.pointsTable(), POINTS, `${flow} pays the modern table`);
  }
  S.engage("season");
  assert.equal(S.quali(), false);
  assert.equal(S.stage(null), "sprint");
  assert.equal(S.formatLaps(3), 25);
  assert.deepEqual(S.pointsTable(), S.CLASSIC_POINTS);
});

test("a sprint is a third of the race distance, never shorter than two laps", () => {
  const { S } = load({ seasonCfg: { sprint: true } });
  S.engage("season");
  assert.equal(S.lapsFor(57, null), 19);
  assert.equal(S.lapsFor(3, null), 2, "a 3-lap season must not out-run its own sprint");
  assert.equal(S.lapsFor(57, { round: 0, stage: "race" }), 57, "the GP leg is full distance");
});

// ── the weekend stage machine ─────────────────────────────────────────────────

test("a sprint scores its own table and does NOT advance the round", () => {
  const { S } = load({ seasonCfg: { sprint: true } });
  S.engage("season");
  const season = S.blank();
  const scored = S.award(season, field(4));
  assert.equal(scored, "sprint");
  assert.equal(S.lastLeg(), "sprint");
  assert.equal(season.round, 0, "the weekend is not over");
  assert.equal(season.stage, "race", "…and the Grand Prix is what comes next");
  assert.equal(season.pts.d0, 8);
  assert.equal(season.pts.d1, 7);
});

test("the Grand Prix leg then scores the full table and closes the round", () => {
  const { S } = load({ seasonCfg: { sprint: true } });
  S.engage("season");
  const season = S.blank();
  S.award(season, field(4));
  const scored = S.award(season, field(4));
  assert.equal(scored, "race");
  assert.equal(season.round, 1);
  assert.equal(season.stage, undefined, "…and the next weekend starts at its sprint");
  assert.equal(season.pts.d0, 8 + 25, "both legs of one weekend pay");
  assert.equal(season.teamPts.t0, 8 + 25);
});

test("quali() is the one 'does this session qualify' predicate (#7151: the qualiNext alias is gone)", () => {
  const { S } = load({ seasonCfg: { sprint: true } });
  assert.equal(S.qualiNext, undefined, "callers read quali(); no second name for the same rule");
});

test("a sprint weekend qualifies TWICE: SPRINT QUALIFYING, then again for the GP (FIA 2026 SR B2.2.1)", () => {
  const { S } = load({ seasonCfg: { sprint: true } });
  S.engage("season");
  const season = S.blank();
  assert.equal(S.quali(season), true, "the weekend opens with sprint qualifying");
  assert.equal(S.qualiLabel(season), "SPRINT QUALIFYING");
  const grid = { qualiOrder: [{ id: "d0", t: 80 }], qualiTrack: "bahrain", qualiMode: "season", qualiSeat: "d0|t0" };
  Object.assign(season, grid);
  S.award(season, field(4));
  assert.equal(season.qualiOrder, undefined, "the sprint spends its session: the GP cannot grid off it");
  assert.equal(season.qualiTrack, undefined);
  assert.equal(season.qualiMode, undefined, "S7: the mode stamp goes with the order it described");
  assert.equal(season.qualiSeat, undefined, "the sprint seat stamp goes with its grid");
  assert.equal(S.quali(season), true, "...so the Grand Prix qualifies again");
  assert.equal(S.qualiLabel(season), "QUALIFYING");
  Object.assign(season, grid);
  S.award(season, field(4));
  for (const key of Object.keys(grid)) assert.equal(season[key], undefined, key);
  assert.equal(S.quali(season), true, "the next weekend qualifies again");
  assert.equal(S.qualiLabel(season), "SPRINT QUALIFYING");
});

test("a season with qualifying off never qualifies, sprint or not; outside a season the label is plain", () => {
  const { S } = load({ seasonCfg: { sprint: true, quali: false } });
  S.engage("season");
  const season = S.blank();
  assert.equal(S.quali(season), false);
  S.award(season, field(3));
  assert.equal(S.quali(season), false, "the GP leg does not qualify either");
  S.engage("gp");
  assert.equal(S.qualiLabel(season), "QUALIFYING", "outside a season there is no sprint session");
});

test("a retirement scores nothing while the cars above keep their points", () => {
  const { S } = load();
  S.engage("season");
  const season = S.blank();
  S.award(season, field(4, [1]));
  assert.equal(season.pts.d0, 25);
  assert.equal(season.pts.d1, 0, "retired P2 scores nothing");
  assert.equal(season.pts.d2, 15, "P3 still earns what P3 earns");
});

test("cars still running at the flag are classified by position, and may take the FL point", () => {
  // endRace ends the session 2.2 s after the human finishes and orders the
  // still-running cars by progress, so they are classified, as the results
  // sheet shows. The fastest-lap point follows: requiring c.finished paid it
  // only to cars within ~2.2 s of the player.
  const { S } = load({ seasonCfg: { flPoint: true } });
  S.engage("season");
  const season = S.blank();
  const cars = field(4);
  cars[1].finished = false;   // still running when the session ends
  cars[2].finished = false;
  S.award(season, cars, "d1");
  assert.equal(season.pts.d0, 25);
  assert.equal(season.pts.d1, 19, "a running car scores its classified position, plus the FL point");
  assert.equal(season.pts.d2, 15);
  assert.equal(season.pts.d3, 12);
  assert.equal(season.lastFl, "d1", "a car running at the flag earns the FL point");
  assert.equal(season.finishes.d1[1], 1, "countback counts the classified position");
  assert.equal(season.finishes.d0[0], 1);
});

test("the sprint leg draws retirements on a different key from the Grand Prix", () => {
  const { S } = load({ seasonCfg: { sprint: true } });
  S.engage("season");
  const season = { round: 4 };
  assert.notEqual(S.drawRound(season), S.drawRound({ round: 4, stage: "race" }),
    "sharing season.round would retire the same cars twice in one weekend");
  // …and nothing else moves: a career and a no-sprint season keep the old key.
  S.engage("career");
  assert.equal(S.drawRound(season), 4);
});

test("a no-qualifying sprint weekend no longer grids the GP off the sprint result", () => {
  // The grid is the championship order now (js/race/sporting-regs.js champOrder,
  // FIA 2026 SR B2.5.4(a)); the sprint result is not written for it any more.
  const { S } = load({ seasonCfg: { sprint: true, quali: false } });
  S.engage("season");
  const season = S.blank();
  const sprintResult = field(3);
  S.award(season, [sprintResult[2], sprintResult[0], sprintResult[1]]);
  assert.equal(season.stage, "race");
  assert.equal(season.sprintOrder, undefined, "no sprint grid is persisted");
  assert.equal(S.grid, undefined, "the sprint-result grid is gone from the API");
  assert.equal(season.pts.d2, 8, "...and the sprint's points (which the championship grid reads) are paid");
});

// ── the save ──────────────────────────────────────────────────────────────────

test("resume repairs a partial save; finished stays; only past-calendar blanks", () => {
  const { S } = load({ seasonCfg: { trackIds: ["monza", "monaco"] } });
  S.engage("season");
  assert.deepEqual(S.resume(null), S.blank());
  // round === rounds() is a finished championship — keep standings readable.
  const done = S.resume({ round: 2, pts: { d0: 100 }, teamPts: { t0: 100 }, driverCodes: {} });
  assert.equal(done.round, 2, "finished championship is not wiped on re-entry");
  assert.equal(done.pts.d0, 100);
  assert.equal(S.resume({ round: 5 }).round, 0, "past a shortened calendar blanks");
  const partial = S.resume({ round: 1, pts: { d0: 25 } });
  assert.equal(partial.round, 1);
  assert.equal(Object.keys(partial.teamPts).length, 0, "the missing halves are filled, not thrown away");
  assert.equal(partial.pts.d0, 25, "…and the ones that were there are not touched");
});

test("a completed season is readable but cannot be scored again", () => {
  const { S } = load({ seasonCfg: { trackIds: ["monza", "monaco"] } });
  S.engage("season");
  const done = S.resume({ round: 2, pts: { d0: 50 }, teamPts: { t0: 50 }, driverCodes: {} });
  assert.equal(S.canRace(done), false);
  assert.equal(S.award(done, field(3)), null);
  assert.equal(done.round, 2);
  assert.equal(done.pts.d0, 50);
});

test("resume rejects non-integer rounds and normalises score-map shapes", () => {
  const { S } = load({ seasonCfg: { trackIds: ["monza", "monaco"] } });
  S.engage("season");
  assert.equal(S.resume({ round: 1.5, pts: { d0: 99 } }).round, 0);
  assert.equal(S.resume({ round: "1", pts: { d0: 99 } }).round, 0);
  const repaired = S.resume({ round: 1, pts: { d0: "25", bad: Infinity }, teamPts: [], driverCodes: [] });
  assert.equal(repaired.pts.d0, 25);
  assert.equal(repaired.pts.bad, undefined);
  assert.equal(Object.keys(repaired.teamPts).length, 0);
  assert.equal(Object.keys(repaired.driverCodes).length, 0);
});

test("an OLD mid-weekend save (sprint result as the GP grid) still loads, and its sprintOrder is dropped", () => {
  const { S } = load({ seasonCfg: { sprint: true, quali: false } });
  S.engage("season");
  const old = { round: 0, stage: "race", sprintOrder: ["d2", "d0", "d1"], pts: { d2: 8, d0: 7, d1: 6 },
    teamPts: {}, driverCodes: {} };
  const back = S.resume(old);
  assert.equal(back.stage, "race", "the Grand Prix is still what is owed");
  assert.equal(S.stage(back), "race");
  assert.equal(back.sprintOrder, undefined, "the legacy grid field is dropped, nothing reads it");
  assert.equal(back.pts.d2, 8, "...and the sprint's points stand");
  S.award(back, field(3));
  assert.equal(back.round, 1, "the weekend closes normally");
});

test("an OLD mid-weekend save that qualified once keeps its order for the GP (no forced re-quali)", () => {
  // quali-model restores season.qualiOrder; resume must not strip it, or an
  // old weekend would silently lose the grid it already qualified for.
  const { S } = load({ seasonCfg: { sprint: true } });
  S.engage("season");
  const back = S.resume({ round: 0, stage: "race", qualiOrder: [{ id: "d0", t: 80 }], qualiTrack: "bahrain",
    pts: { d0: 8 }, teamPts: {}, driverCodes: {} });
  assert.equal(back.qualiOrder.length, 1);
  assert.equal(back.qualiTrack, "bahrain");
});

test("resume keeps a mid-weekend stage, so a reload cannot re-pay a sprint", () => {
  const { S } = load({ seasonCfg: { sprint: true } });
  S.engage("season");
  const back = S.resume({ round: 0, stage: "race", pts: { d0: 8 }, teamPts: {}, driverCodes: {} });
  assert.equal(back.stage, "race");
  assert.equal(S.stage(back), "race", "the Grand Prix is still what is owed");
});

test("STANDINGS is offered as soon as a sprint has paid, not only after a round", () => {
  const { S } = load({ seasonCfg: { sprint: true } });
  S.engage("season");
  assert.equal(S.hasProgress(null), false);
  assert.equal(S.hasProgress({ round: 0 }), false);
  assert.equal(S.hasProgress({ round: 0, stage: "race" }), true);
  assert.equal(S.hasProgress({ round: 3 }), true);
});

// ── presets ───────────────────────────────────────────────────────────────────

test("presets slice the championship, and CLASSICS is the retired list", () => {
  const { S, tracks } = load();
  assert.equal(S.presetIds("full").length, tracks.SEASON.length);
  assert.equal(S.presetIds("5").length, 5);
  assert.deepEqual(S.presetIds("classics"), tracks.LIST.filter((t) => t.classic).map((t) => t.id));
  assert.equal(S.presetIds("999").length, tracks.SEASON.length, "a preset cannot invent circuits");
});

test("shuffled returns a permutation and leaves its input alone", () => {
  const { S } = load();
  const ids = S.presetIds("full");
  const before = ids.slice();
  const out = S.shuffled(ids);
  assert.deepEqual(ids, before, "the caller's array is not the working copy");
  assert.deepEqual(out.slice().sort(), before.slice().sort());
});

test("shuffled is deterministic when given an explicit seed", () => {
  const { S } = load();
  const ids = S.presetIds("full");
  const run1 = S.shuffled(ids, 42);
  const run2 = S.shuffled(ids, 42);
  const run3 = S.shuffled(ids, 99);
  assert.deepEqual(run1, run2, "identical seeds must produce identical permutations");
  assert.notDeepEqual(run1, run3, "different seeds should produce different permutations");
});

test("seeded shuffle preserves the original permutations and signed 32-bit wrapping", () => {
  const { S } = load();
  const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const seed42 = ["c", "h", "b", "a", "g", "f", "d", "e"];
  const seed0 = ["e", "h", "d", "f", "g", "b", "a", "c"];
  for (const seed of [42, 2 ** 32 + 42, 42 - 2 ** 32]) assert.deepEqual(S.shuffled(ids, seed), seed42);
  for (const seed of [0, 2 ** 32]) assert.deepEqual(S.shuffled(ids, seed), seed0);
  assert.deepEqual(ids, ["a", "b", "c", "d", "e", "f", "g", "h"]);
});

test("shuffle copies before coercing the seed once even for zero or one item", () => {
  const { S } = load();
  for (const items of [[], ["a"]]) {
    const order = [];
    const ids = { slice() { order.push("slice"); return items.slice(); } };
    const seed = { valueOf() { order.push("seed"); return 42; } };
    assert.deepEqual(S.shuffled(ids, seed), items);
    assert.deepEqual(order, ["slice", "seed"]);
  }
  const failure = new Error("slice failed");
  assert.throws(() => S.shuffled({ slice() { throw failure; } }, {
    valueOf() { assert.fail("coerced the seed before copying"); },
  }), { message: failure.message });
});

test("nullish seeds draw from the live Math.random method with its receiver", () => {
  for (const seed of [null, undefined]) {
    const receivers = [];
    const math = Object.create(Math);
    const { S } = load(null, null, { Math: math });
    math.random = function () {
      receivers.push(this);
      math.random = function () { receivers.push(this); return 0; };
      return 0.99;
    };
    const ids = ["a", "b", "c", "d"];
    assert.deepEqual(S.shuffled(ids, seed), ["b", "c", "a", "d"]);
    assert.deepEqual(receivers, [math, math, math]);
  }
});

test("shuffle draws before looking up Math.floor for the swap", () => {
  const math = Object.create(Math);
  const { S } = load(null, null, { Math: math });
  math.random = () => {
    math.floor = Math.floor;
    return 0;
  };
  math.floor = () => assert.fail("looked up floor before drawing");
  assert.deepEqual(S.shuffled(["a", "b"]), ["b", "a"]);
});

test("equal points fall to countback, not to who scored first", () => {
  const { S } = load({ seasonCfg: { sprint: false } });
  S.engage("season");
  const season = S.blank();
  // Round 1: d0 wins, d1 second. Round 2: d1 wins, d0 second. Round 3: d2 wins,
  // d1 third, d0 fourth — so d0 and d1 each hold one win and one second, and the
  // third round is what separates them.
  S.award(season, field(4));                                   // d0 d1 d2 d3
  S.award(season, [field(4)[1], field(4)[0], field(4)[2], field(4)[3]]);   // d1 d0 d2 d3
  S.award(season, [field(4)[2], field(4)[3], field(4)[1], field(4)[0]]);   // d2 d3 d1 d0
  assert.equal(season.pts.d0, 25 + 18 + 12);
  assert.equal(season.pts.d1, 18 + 25 + 15);
  // Array.from, not .map: the histogram is sparse and .map skips holes.
  assert.equal(JSON.stringify(Array.from(season.finishes.d0, (v) => v || 0)), "[1,1,0,1]");
  const order = Object.keys(season.pts).sort((a, b) => S.rank(season, a, b));
  assert.equal(order[0], "d1", "d1 58 pts beats d0 55 on points");
  // Now force a dead heat on points and let countback decide: one win and one
  // second each, then d1's third beats d0's fourth.
  season.pts.d0 = season.pts.d1;
  assert.equal(S.rank(season, "d0", "d1"), 1, "equal points: d1's 1-1-1 beats d0's 1-1-0-1 on the third place");
  assert.equal(S.rank(season, "d1", "d0"), -1, "and the comparison is antisymmetric");
  const tied = Object.keys(season.pts).filter((k) => k === "d0" || k === "d1").sort((a, b) => S.rank(season, a, b));
  assert.equal(tied.join(","), "d1,d0", "insertion order (d0 first) no longer decides");
  // A retired classification records no finish; a sprint records none either.
  const s2 = S.blank();
  S.award(s2, field(2, [1]));
  assert.equal(s2.finishes.d1, undefined, "a DNF is not a finish");
});

test("a saved season without finishes normalises to an empty map", () => {
  const { S } = load();
  S.engage("season");
  if (typeof S.resume === "function") {
    const season = S.resume({ round: 1, pts: { d0: 25 }, teamPts: { t0: 25 }, driverCodes: { d0: "D0" } });
    // (Object.keys, not deepEqual: the season object comes from the VM realm and
    // strict deepEqual compares prototypes across realms.)
    if (season) assert.equal(Object.keys(season.finishes).length, 0, "finishes present and empty on a pre-countback save");
  }
  assert.equal(S.rank({ pts: { a: 1, b: 1 } }, "a", "b"), -1, "no finishes at all: the id breaks the tie, stably");
  assert.equal(S.rank({ pts: { a: 1, b: 1 } }, "b", "a"), 1);
});

// ── scoring variants: the fastest-lap point and dropped scores ────────────────

test("the fastest-lap point pays +1 to a top-ten finisher only, and never on a sprint", () => {
  const { S } = load({ seasonCfg: { flPoint: true } });
  S.engage("season");
  const season = S.blank();
  S.award(season, field(12), "d11");                 // P12 set the fastest lap: nothing
  assert.equal(season.pts.d11 || 0, 0);
  assert.equal(season.lastFl, undefined, "no recipient this round");
  S.award(season, field(12), "d3");                  // P4 again: 12 + 12 + 1
  assert.equal(season.pts.d3, 12 + 12 + 1);
  assert.equal(season.teamPts.t3, 12 + 12 + 1, "the constructor gets it too");
  assert.equal(season.lastFl, "d3");
  assert.equal(season.pts.d0, 25 + 25, "the winner's points are untouched");

  const sp = load({ seasonCfg: { flPoint: true, sprint: true } });
  sp.S.engage("season");
  const wk = sp.S.blank();
  sp.S.award(wk, field(4), "d0");                    // the sprint leg pays no FL point
  assert.equal(wk.pts.d0, 8);
  assert.equal(wk.lastFl, undefined);
  sp.S.award(wk, field(4), "d0");                    // the Grand Prix leg does
  assert.equal(wk.pts.d0, 8 + 25 + 1);
});

test("under the CLASSIC table the fastest-lap point pays only inside the scoring six", () => {
  // `i < 10` was the 2019–2024 rule because the top ten WERE the points; SEASON
  // SETUP combines CLASSIC (10-6-4-3-2-1) with the FL point, and a P8 car
  // scored a championship point from a non-scoring position.
  const { S } = load({ seasonCfg: { flPoint: true, points: "classic" } });
  S.engage("season");
  assert.deepEqual(S.pointsTable(), S.CLASSIC_POINTS);
  const season = S.blank();
  S.award(season, field(12), "d7");                  // P8 set the fastest lap
  assert.equal(season.pts.d7 || 0, 0, "P8 scores nothing under the classic table");
  assert.equal(season.lastFl, undefined, "no recipient this round");
  S.award(season, field(12), "d5");                  // P6 still scores it
  assert.equal(season.pts.d5, 1 + 1 + 1);
  assert.equal(season.lastFl, "d5");
});

test("a retired fastest-lap setter earns nothing, and a career never pays the point", () => {
  const { S } = load({ seasonCfg: { flPoint: true } });
  S.engage("season");
  const season = S.blank();
  S.award(season, field(3, [0]), "d0");
  assert.equal(season.pts.d0 || 0, 0);
  assert.equal(season.lastFl, undefined);
  S.engage("career");
  const c = S.blank();
  S.award(c, field(3), "d0");
  assert.equal(c.pts.d0, 25, "career pays the plain table whatever the season format says");
});

test("a race nobody took the flag in pays the shortened-race scale by the leader's laps (FIA SR Art. 6.5/6.6)", () => {
  // The only human retiring ends the session 2.2 s later (RaceControl.finishDelay):
  // the AI field was paid the FULL table from a lap-1 snapshot (bug hunt 2026-10-05 G1).
  const { S } = load({ seasonCfg: { flPoint: true } });
  S.engage("season");
  const pay = (laps, of, fl) => { const s = S.blank(); S.award(s, field(11), fl, laps == null ? null : { laps, of }); return s; };
  assert.equal(pay(1, 10).pts.d0 || 0, 0, "under two laps: no points");
  assert.deepEqual([0, 4, 5].map((i) => pay(2, 10).pts["d" + i] || 0), [6, 1, 0], "2 laps to 25 %: column 1, top five");
  assert.deepEqual([0, 8, 9].map((i) => pay(4, 10).pts["d" + i] || 0), [13, 1, 0], "25-50 %: column 2, top nine");
  assert.deepEqual([0, 3, 6, 9].map((i) => pay(5, 10).pts["d" + i] || 0), [19, 10, 4, 1], "50-75 %: column 3 (19-14-12-10-8-6-4-3-2-1)");
  // All three columns against the FIA 2026 Section A Art. A2.2.1 table (#10629).
  const col = (laps) => Array.from(S.payTable([25, 18, 15, 12, 10, 8, 6, 4, 2, 1], "race", { laps, of: 100 }));
  assert.deepEqual(col(10), [6, 4, 3, 2, 1], "A2.2.1 column 1 (2 laps to < 25 %)");
  assert.deepEqual(col(30), [13, 10, 8, 6, 5, 4, 3, 2, 1], "A2.2.1 column 2 (25 % to < 50 %)");
  assert.deepEqual(col(60), [19, 14, 12, 10, 8, 6, 4, 3, 2, 1], "A2.2.1 column 3 (50 % to < 75 %)");
  assert.equal(pay(8, 10).pts.d0, 25, "75 % or more: the full table");
  assert.equal(pay(null).pts.d0, 25, "a race that saw the flag is never shortened");
  assert.equal(pay(4, 10, "d0").lastFl, undefined, "no fastest-lap point below 50 %");
  assert.equal(pay(5, 10, "d0").pts.d0, 19 + 1, "the point is back from 50 %");
  assert.deepEqual(Array.from(S.payTable(S.SPRINT_POINTS, "sprint", { laps: 2, of: 5 })), [], "a sprint pays nothing below 50 %");
  assert.equal(S.payTable(S.SPRINT_POINTS, "sprint", { laps: 3, of: 5 }), S.SPRINT_POINTS, "and the full sprint table from 50 %");
  assert.deepEqual(Array.from(S.payTable(S.CLASSIC_POINTS, "race", { laps: 5, of: 10 })), [5, 3, 2, 1.5, 1, 0.5], "the classic table pays half below 75 %");
  // FIA 2026 A2.2.1 (#10446 F5): two leader laps WITHOUT a SC or VSC, else nothing.
  const payRun = (run) => { const s = S.blank(); S.award(s, field(11), null, run); return s; };
  assert.equal(payRun({ laps: 4, greenLaps: 0, of: 10 }).pts.d0 || 0, 0, "4 laps all under SC/VSC: no points");
  assert.equal(payRun({ laps: 4, greenLaps: 1, of: 10 }).pts.d0 || 0, 0, "one green lap is not enough");
  assert.deepEqual([0, 8, 9].map((i) => payRun({ laps: 4, greenLaps: 2, of: 10 }).pts["d" + i] || 0), [13, 1, 0],
    "the same run with 2 green laps pays the short-race column");
  assert.deepEqual(Array.from(S.payTable(S.SPRINT_POINTS, "sprint", { laps: 3, greenLaps: 1, of: 5 })), [], "a sprint too");
});

test("roundLaps: NEXT ROUND's distance is the format's laps clamped to the circuit's FULL; a sprint weekend's GP keeps its own", () => {
  const { S } = load({ seasonCfg: { laps: 57 } });
  S.engage("season");
  const season = S.blank();
  assert.equal(S.roundLaps(57, season, 52), 52, "clamped to a shorter FULL");
  assert.equal(S.roundLaps(52, season, 66), 57, "a value clamped at a short circuit does not stick: back to the format's 57");
  assert.equal(S.roundLaps(57, season, null), 57, "no FULL known: the format distance");
  const sp = load({ seasonCfg: { laps: 57, sprint: true } });
  sp.S.engage("season");
  const wk = sp.S.blank();
  sp.S.award(wk, field(3));                               // the sprint pays; the GP is next, same circuit
  assert.equal(sp.S.roundLaps(25, wk, 66), 25, "mid-weekend: the Grand Prix keeps the weekend's distance");
});

test("DROP WORST 2 ranks on the best rounds — countback and the gross total are both kept", () => {
  const { S } = load({ seasonCfg: { drop: 2 } });        // 8 rounds → the best 6 count
  S.engage("season");
  const season = S.blank();
  const d0 = { driverId: "d0", code: "D0", team: { id: "t0" }, finished: true };
  const d1 = { driverId: "d1", code: "D1", team: { id: "t1" }, finished: true };
  for (let r = 0; r < 6; r++) S.award(season, [d0, d1]);           // d0 25×6, d1 18×6
  assert.equal(S.netPts(season, "d0"), 150, "inside the counting rounds net is gross");
  assert.equal(S.rank(season, "d0", "d1") < 0, true);
  for (let r = 0; r < 2; r++) S.award(season, [d1, { ...d0, retired: true, finished: false }]);   // d1 wins twice, d0 out
  assert.equal(season.pts.d1, 108 + 50, "gross: d1 leads");
  assert.equal(season.pts.d0, 150);
  assert.equal(S.netPts(season, "d1"), 25 + 25 + 18 * 4, "d1's two 18s drop");
  assert.equal(S.netPts(season, "d0"), 150, "d0's two zeros drop");
  assert.equal(S.rank(season, "d0", "d1") < 0, true, "d0 leads on counting points");
  assert.deepEqual(JSON.parse(JSON.stringify(season.roundPts.d0)), [25, 25, 25, 25, 25, 25, 0, 0]);   // VM realm: compare plain data
});

test("an old save without roundPts normalises to {} and a bad lastFl is dropped", () => {
  const { S } = load({ seasonCfg: { drop: 3 } });
  S.engage("season");
  const s = S.resume({ round: 1, pts: { d0: 25 }, lastFl: 5 });
  assert.deepEqual(JSON.parse(JSON.stringify(s.roundPts)), {});
  assert.equal(s.lastFl, undefined);
  assert.equal(S.netPts(s, "d0"), 25, "no per-round record: the gross total stands");
  const c = S.normalize({ flPoint: "yes", drop: 7 });
  assert.equal(c.flPoint, false, "only an explicit true turns the fastest-lap point on");
  assert.equal(c.drop, 0, "an unknown drop count falls back to all rounds counting");
});

// ── 2026 REAL: the calendar as raced, with per-round sprints ─────────────────

// The REAL circuit roster, read from the circuit files themselves (id +
// classic flag), in CIRCUITS / LAZY_CIRCUIT order — so "every id exists" is
// checked against what ships, not against the eight-circuit stub above.
// Title boots GENERATED js/track/circuit-meta.js; full defs are tagless
// (LAZY_CIRCUIT), so reading index.html script tags no longer finds them.
function realTracks() {
  const MANIFEST = createRequire(import.meta.url)(join(ROOT, "tools/manifest.cjs"));
  const files = MANIFEST.LAZY_CIRCUIT || MANIFEST.CIRCUITS.map(MANIFEST.circuitPath);
  const LIST = files.map((f) => {
    const s = readFileSync(join(ROOT, f), "utf8");
    return { id: /\bid:\s*"([^"]+)"/.exec(s)[1], name: f, classic: /\bclassic:\s*true/.test(s) };
  });
  return { LIST, SEASON: LIST.filter((t) => !t.classic) };
}
const REAL_ORDER = ["albert_park", "shanghai", "suzuka", "miami", "montreal", "monaco", "catalunya",
  "redbull", "silverstone", "spa", "hungaroring", "zandvoort", "monza", "madrid", "baku", "sepang",
  "singapore", "cota", "mexico", "interlagos", "vegas", "qatar", "abudhabi"];
const REAL_SPRINTS = ["shanghai", "miami", "montreal", "silverstone", "zandvoort", "singapore"];

test("2026 REAL: every round is a shipped circuit, in calendar order, 23 rounds", () => {
  const tracks = realTracks();
  assert.ok(tracks.LIST.length > 40, "precondition: the circuit tags were found");
  const { S } = load(null, tracks);
  const ids = S.presetIds("real2026");
  assert.deepEqual([...ids], REAL_ORDER);
  for (const id of ids) assert.ok(tracks.LIST.some((t) => t.id === id), id + " is in Tracks.LIST");
  for (const gone of ["bahrain", "jeddah", "istanbul", "portimao"]) assert.ok(!ids.includes(gone), gone + " is not a 2026 round");
  // Dates ascend (Baku and Vegas race on a Saturday; `to` is the last day).
  const days = S.REAL_2026.map((r) => r.to);
  assert.deepEqual([...days], [...days].sort(), "rounds are in date order");
  assert.equal(S.REAL_2026.find((r) => r.id === "sepang").to, "2026-10-04", "Bahrain GP at Sepang");
});

test("2026 REAL: exactly the six real sprint weekends, per round", () => {
  const { S } = load(null, realTracks());
  const p = S.preset("real2026");
  assert.equal(p.sprint, "rounds");
  assert.deepEqual([...p.sprintIds], REAL_SPRINTS);
  S.setConfig(p);
  S.engage("season");
  const season = S.restart();
  const sprinted = [];
  for (let r = 0; r < S.rounds(); r++) {
    season.round = r;
    delete season.stage;
    if (S.stage(season) === "sprint") sprinted.push(S.track(r).id);
  }
  assert.deepEqual(sprinted, REAL_SPRINTS);
  season.round = 0;
  assert.equal(S.stage(season), "race", "Australia is a plain Grand Prix");
  // China sprints, then its Grand Prix closes the round; Japan does not sprint.
  season.round = 1;
  assert.equal(S.stage(season), "sprint");
  assert.equal(S.award(season, field(10)), "sprint");
  assert.equal(S.midWeekend(season), true);
  assert.equal(S.award(season, field(10)), "race");
  assert.equal(season.round, 2);
  assert.equal(S.stage(season), "race", "Japan is a plain Grand Prix");
  // Outside a season the format is neutral whatever the config says.
  S.engage("gp");
  season.round = 1;
  assert.equal(S.stage(season), "race");
});

test("2026 REAL leaves the other presets and old configs exactly as they were", () => {
  const { S, tracks } = load();
  assert.deepEqual([...S.PRESETS.map((p) => p.id)], ["real2026", "full", "12", "8", "5", "classics"]);
  assert.deepEqual(JSON.parse(JSON.stringify(S.preset("full"))), { trackIds: tracks.SEASON.map((t) => t.id) },
    "a calendar preset sets no format");
  assert.deepEqual([...S.preset("8").trackIds], tracks.SEASON.map((t) => t.id).slice(0, 8));
  // An old boolean config normalises to what it meant, with no sprint rounds.
  const on = S.normalize({ trackIds: ["monza"], sprint: true });
  assert.equal(on.sprint, true);
  assert.deepEqual([...on.sprintIds], []);
  assert.equal(S.normalize({ sprint: false }).sprint, false);
  const mixed = S.normalize({ sprint: "rounds", sprintIds: ["monza", "nowhere", "monza", 7] });
  assert.equal(mixed.sprint, "rounds");
  assert.deepEqual([...mixed.sprintIds], ["monza"]);
  // A global sprint still sprints every round.
  S.setConfig({ sprint: true });
  S.engage("season");
  const season = S.restart();
  season.round = 5;
  assert.equal(S.stage(season), "sprint");
  // "rounds" with no marked rounds is simply no sprints.
  const { S: S2 } = load({ seasonCfg: { sprint: "rounds" } });
  S2.engage("season");
  assert.equal(S2.stage(S2.restart()), "race");
});

test("2026 REAL survives a save/load round-trip, sprint rounds and all", () => {
  const tracks = realTracks();
  const { S, stored } = load(null, tracks);
  S.engage("season");
  const res = S.applyConfig(S.preset("real2026"));
  assert.equal(res.ok, true);
  const saved = JSON.parse(JSON.stringify(stored.get("season")));
  const cfg = JSON.parse(JSON.stringify(stored.get("seasonCfg")));
  assert.equal(saved.config.sprint, "rounds");
  assert.deepEqual(saved.config.sprintIds, REAL_SPRINTS);
  assert.deepEqual(cfg.trackIds, REAL_ORDER);
  // A fresh module over the same storage resumes the same season rules.
  const { S: T } = load({ season: saved, seasonCfg: cfg }, tracks);
  T.engage("season");
  const s = T.load();
  assert.equal(T.rounds(), 23);
  s.round = 11;
  assert.equal(T.track(11).id, "zandvoort");
  assert.equal(T.stage(s), "sprint");
  assert.ok(Object.isFrozen(s.config.sprintIds), "the frozen season rules include the sprint rounds");
});

test("the 2026 REAL calendar names its rounds as raced: Bahrain GP at Sepang, Barcelona-Catalunya GP", () => {
  const tracks = realTracks();
  const { S } = load(null, tracks);
  S.engage("season");
  assert.equal(S.applyConfig(S.preset("real2026")).ok, true);
  const byId = (id) => tracks.LIST.find((t) => t.id === id);
  assert.equal(S.gpName(byId("sepang")), "Bahrain GP");
  assert.equal(S.gpName(byId("catalunya")), "Barcelona-Catalunya GP");
  assert.equal(S.gpName(byId("madrid")), byId("madrid").gp || "", "the Spanish GP is Madrid's");
  assert.equal(S.gpName(byId("monza")), byId("monza").gp || "", "every other round keeps its circuit's name");
  // An edited calendar is no longer 2026 as raced: the circuit's own name again.
  assert.equal(S.applyConfig(S.preset("full")).ok, true);
  assert.equal(S.gpName(byId("sepang")), byId("sepang").gp || "");
});

test("#9720: Season picker shows the active round name and standalone GP keeps the circuit name", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const edited = REAL_ORDER.with(0, REAL_ORDER[1]).with(1, REAL_ORDER[0]);
  for (const [door, trackIds, trackId, expected] of [
    ["mb-season", REAL_ORDER, "sepang", "Bahrain GP"],
    ["mb-season", REAL_ORDER, "catalunya", "Barcelona-Catalunya GP"],
    ["mb-season", REAL_ORDER, "monza", "Italian GP"],
    ["mb-season", edited, "sepang", "Malaysian GP"],
    ["mb-race", REAL_ORDER, "sepang", "Malaysian GP"],
  ]) {
    const season = { round: trackIds.indexOf(trackId), pts: {}, teamPts: {}, config: { trackIds } };
    const g = await createGame({ carMeshes: false, storage: { trackId, season } });
    try {
      const { G, sandbox: S } = g;
      S.document.createElement("div").appendChild(G.els.selTracks);   // the picker toolbar is a sibling of the circuit strip
      S.document.getElementById(door).click();
      assert.equal(S.Tracks.LIST[G.trackIdx]?.id, trackId);
      assert.equal(G.els.selPreviewGp.textContent, expected, `${door}: ${trackId}`);
    } finally { g.close(); }
  }
});

// Clean-room fix 43: a CAREER on the real-2026 calendar listed two "Spanish GP"
// rounds and a "Malaysian GP" at Sepang, because the 2026 names were applied in
// season mode only. A career races Career.calendar(), so the test is that list.
test("a career on the 2026 REAL calendar uses the same Grand Prix names as season mode", () => {
  const tracks = realTracks();
  const byId = (id) => tracks.LIST.find((t) => t.id === id);
  const real = REAL_ORDER.map(byId);
  const { S } = load(null, tracks, { Career: { calendar: () => real } });
  S.engage("career");
  assert.equal(S.gpName(byId("sepang")), "Bahrain GP");
  assert.equal(S.gpName(byId("catalunya")), "Barcelona-Catalunya GP");
  assert.equal(S.gpName(byId("monza")), byId("monza").gp || "");
  // An explicit calendar (the next-race card passes the career's) decides alone.
  assert.equal(S.gpName(byId("sepang"), REAL_ORDER), "Bahrain GP");
  assert.equal(S.gpName(byId("sepang"), REAL_ORDER.slice(1)), byId("sepang").gp || "", "an edited calendar keeps the circuit's name");
  // A career on the 24-round default calendar is not 2026 as raced.
  const { S: D } = load(null, tracks, { Career: { calendar: () => tracks.SEASON } });
  D.engage("career");
  assert.equal(D.gpName(byId("sepang")), byId("sepang").gp || "");
  // A quick race (flow "gp") keeps the circuit's own name.
  const { S: Q } = load(null, tracks, { Career: { calendar: () => real } });
  assert.equal(Q.gpName(byId("sepang")), byId("sepang").gp || "");
});

// ── bug hunt 2026-09-29: persistence ──────────────────────────────────────────

test("a tab that left the championship cannot write its stale season over another tab's newer rounds", () => {
  // The foreign-write branch for flow "gp" nulled seasonRevision, switching off
  // save()'s guard: a GP's qualifying (persistSeason) or retrySave then wrote
  // this tab's old season object over the other tab's progress.
  const { S, stored, foreign } = load({
    seasonCfg: { trackIds: ["monza", "monaco"] },
    season: { round: 0, pts: {}, teamPts: {}, driverCodes: {} },
  });
  S.engage("season");
  const local = S.load();
  S.engage("gp");                                   // back to the title / a one-off GP
  const winner = { round: 1, pts: { d0: 25 }, teamPts: { t0: 25 }, driverCodes: { d0: "D0" }, config: local.config };
  stored.set("season", winner);
  foreign("season");
  assert.equal(S.save(local).reason, "conflict", "the stale object is refused");
  assert.equal(stored.get("season"), winner, "the other tab's rounds survive");
  S.engage("season");
  assert.equal(S.load().round, 1, "re-entering the championship reads the newer season");
});

test("load() never writes, and flags a season this build could not read whole (an unknown circuit id)", () => {
  // A stale cached shell or a renamed circuit: normalize drops the id, the
  // calendar shrinks, and writing that back erased the circuit for good — or
  // blanked a finished season whose round now exceeded the shorter calendar.
  const inProgress = { round: 1, pts: { d0: 25 }, teamPts: {}, driverCodes: {}, config: { trackIds: ["monza", "monaco", "nosuch"] } };
  const a = load({ season: inProgress });
  a.S.engage("season");
  a.S.load();
  assert.equal(a.writes("season"), 0, "an in-progress season with an unknown round is not written back");
  // Boot's migrate-and-save (game.js) reads this: it wrote the loss back anyway.
  assert.equal(a.S.lastLoadLossy(), true, "the lossy verdict is readable after load()");
  const finished = { round: 3, pts: { d0: 75 }, teamPts: {}, driverCodes: {}, config: { trackIds: ["monza", "monaco", "nosuch"] } };
  const b = load({ season: finished });
  b.S.engage("season");
  b.S.load();
  assert.equal(b.writes("season"), 0, "a finished season is not blanked on disk");
  assert.equal(b.stored.get("season").pts.d0, 75);
  const whole = load({ season: { round: 1, pts: { d0: 25 }, teamPts: {}, driverCodes: {} } });
  whole.S.engage("season");
  whole.S.load();
  assert.equal(whole.writes("season"), 0, "load() itself never writes (#7338 C)");
  assert.equal(whole.S.lastLoadLossy(), false, "so boot's migrate-and-save persists a season read whole");
});

test("a missing final round ends the playable calendar without spending the stored weekend", () => {
  const raw = { round: 1, stage: "race", qualiOrder: ["d0"], qualiTrack: "nosuch", qualiSeat: "d0|t0",
    qualiMode: "season", config: { trackIds: ["monza", "nosuch"], sprint: true } };
  const before = JSON.stringify(raw);
  const { S, stored } = load({ season: raw });
  S.engage("season");
  const s = S.load();
  assert.equal(s.round, S.rounds());
  assert.equal(S.canRace(s), false);
  for (const key of ["stage", "qualiOrder", "qualiTrack", "qualiMode", "qualiSeat"]) assert.equal(s[key], undefined, key);
  assert.equal(S.save(s).reason, "unknown circuit");
  assert.equal(S.clear().reason, "unknown circuit");
  assert.equal(JSON.stringify(stored.get("season")), before);
});

test("a season with an unknown circuit races the stored round's circuit and is never saved shrunk", () => {
  // The stored round indexes the FULL calendar. Shrunk to the ids this build
  // knows, round 2 of [monza, nosuch, monaco, imola] pointed at imola (skipping
  // monaco), and endRace's SeasonCal.save wrote the 3-round calendar back.
  const raw = { round: 2, pts: { d0: 25 }, teamPts: {}, driverCodes: {}, config: { trackIds: ["monza", "nosuch", "monaco", "imola"] } };
  const a = load({ season: raw });
  a.S.engage("season");
  const season = a.S.load();
  assert.equal(season.round, 1, "the round is re-read as the known circuits already raced");
  assert.equal(a.S.track(season.round).id, "monaco", "the next round is the circuit the save named");
  const res = a.S.save(season);
  assert.equal(res.ok, false, "a shrunk read is refused, not written back");
  assert.equal(a.writes("season"), 0, "the stored 4-round calendar is never overwritten");
  // A finished season stays finished (not blanked by round > rounds()).
  const done = load({ season: { round: 4, pts: { d0: 100 }, teamPts: {}, driverCodes: {}, config: { trackIds: ["monza", "nosuch", "monaco", "imola"] } } });
  done.S.engage("season");
  const fin = done.S.load();
  assert.equal(fin.round, 3);
  assert.equal(fin.pts.d0, 100);
  // A new season (restart) is a new object and saves normally.
  const fresh = a.S.restart();
  assert.equal(a.S.save(fresh).ok, true);
  // A save read whole keeps its round and saves exactly as before.
  const whole = load({ season: { round: 2, pts: {}, teamPts: {}, driverCodes: {}, config: { trackIds: ["monza", "monaco", "imola"] } } });
  whole.S.engage("season");
  const w = whole.S.load();
  assert.equal(w.round, 2);
  assert.equal(whole.S.save(w).ok, true);
});

test("returning to the menu after a season finale preserves a calendar this build could not read whole", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  for (const futureRound of [true, false]) {
    const trackIds = ["monza", "monaco"];
    if (futureRound) trackIds.push("future-track");
    const saved = { round: 1, pts: { d0: 25 }, teamPts: {}, driverCodes: {}, config: { trackIds } };
    const g = await createGame({ carMeshes: false, storage: { season: saved } });
    try {
      const { G } = g, S = g.sandbox.SeasonCal;
      G.flow = "season";
      G.season = S.load();
      assert.equal(S.award(G.season, field(2)), "race");
      assert.equal(S.save(G.season).ok, !futureRound);
      G.els.resNext.onclick();
      assert.equal(G.els.results.dataset.resultsView, "champion");
      G.els.resNext.onclick();
      assert.equal(G.state, "menu");
      const disk = JSON.parse(g.sandbox.localStorage.getItem("apex26.season"));
      assert.deepEqual(disk, futureRound ? saved : null);
    } finally { g.close(); }
  }
});

test("a calendar shrunk by an unknown circuit keeps roundPts aligned with the remapped round", () => {
  // resume() re-read `round` as the known circuits raced but left roundPts on
  // the stored indexes: netPts (dropped scores) read the wrong rounds, and the
  // next award landed in a slot already used (bug hunt 2026-10-05 G10).
  const raw = { round: 3, pts: { d0: 25 + 1 + 18 }, teamPts: {}, driverCodes: {},
    roundPts: { d0: [25, 1, 18] },   // monza 25, the unknown circuit 1, monaco 18
    config: { trackIds: ["monza", "nosuch", "monaco", "imola"], drop: 2 } };
  const a = load({ season: raw });
  a.S.engage("season");
  const season = a.S.load();
  assert.equal(season.round, 2, "monza and monaco raced");
  assert.deepEqual(Array.from(season.roundPts.d0), [25, 18], "round 0 monza, round 1 monaco; the dropped circuit's round leaves");
  a.S.award(season, field(2));                                     // imola: d0 wins
  assert.deepEqual(Array.from(season.roundPts.d0), [25, 18, 25], "imola lands in its own slot, not on top of monaco's");
});

test("rankTeams: points, then the team's tier, then the id — one order for every constructors' table", () => {
  const { S } = load();
  const season = { teamPts: { b: 10, a: 10, c: 12, z: 10 } };
  assert.deepEqual(["a", "b", "c", "z"].sort((x, y) => S.rankTeams(season, x, y)), ["c", "a", "b", "z"],
    "no tier known: points then id");
  // Both CONSTRUCTORS tables use the shared renderer and Career's comparator.
  const results = readFileSync(join(ROOT, "js/ui/results-sheet.js"), "utf8");
  assert.match(results, /SeasonCal\.rankTeams\(season, a, b\)/);
  assert.match(results, /appendConstructorStandings\(G, els\.resultsTable, season, 5\)/);
  assert.match(results, /appendConstructorStandings\(G, body, season\)/);
  assert.match(readFileSync(join(ROOT, "js/career/career.js"), "utf8"), /SeasonCal\.rankTeams\(career\.season, a\.id, b\.id\)/);
});

test("boot's migrate-and-save never writes back a season load() refused (game.js)", async () => {
  // The REAL boot in the game VM over a stored season naming a circuit this
  // build does not know: the stored calendar survives byte for byte, and boot
  // does not even try to save the lossy read (no refused save, no warning).
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const lossy = { round: 1, pts: { d0: 25 }, teamPts: {}, driverCodes: {}, config: { trackIds: ["monza", "monaco", "nosuch"] } };
  const writes = [];
  const g = await createGame({ carMeshes: false, storage: { season: lossy }, onSandbox(sandbox) {
    const ls = sandbox.localStorage, set = ls.setItem.bind(ls);
    ls.setItem = (k, v) => { if (k === "apex26.season") writes.push(v); return set(k, v); };
  } });
  try {
    const SC = g.sandbox.SeasonCal;
    assert.equal(SC.lastLoadLossy(), true, "boot's load() read the unknown circuit as lossy");
    assert.equal(writes.length, 0, "boot wrote nothing to apex26.season");
    assert.deepEqual(JSON.parse(g.sandbox.localStorage.getItem("apex26.season")), lossy, "the stored season keeps its unknown circuit");
    assert.notEqual(SC.saveStatus().reason, "unknown circuit", "boot never attempted to save the lossy read");
    assert.equal(g.record.console.filter(([, m]) => /SeasonCal\.save refused/.test(m)).length, 0, "no refused-save warning at boot");
  } finally { g.close(); }
});

test("mid-weekend reads the season's own config: the title menu (flow gp) still says AFTER THE SPRINT", () => {
  const { S } = load({ seasonCfg: { sprint: true } });
  S.engage("season");
  const season = S.blank();
  assert.equal(S.award(season, field(10)), "sprint");
  assert.equal(S.midWeekend(season), true);
  S.engage("gp");   // quitToMenu / boot: STANDINGS opens from the title in flow gp
  assert.equal(S.midWeekend(season), true, "a sprint scored, the Grand Prix not yet run");
  season.stage = "sprint";
  assert.equal(S.midWeekend(season), false);
});

test("title-menu STANDINGS ranks on counting points: the season's own drop rule applies outside season flow", () => {
  // mb-standings runs in flow "gp" (after quitToMenu or boot), where the live
  // rules are the one-off's: netPts fell back to GROSS points and showed a
  // driver ahead on counting points behind.
  const { S } = load({ seasonCfg: { drop: 2 } });
  S.engage("season");
  const season = S.blank();
  const d0 = { driverId: "d0", code: "D0", team: { id: "t0" }, finished: true };
  const d1 = { driverId: "d1", code: "D1", team: { id: "t1" }, finished: true };
  for (let r = 0; r < 6; r++) S.award(season, [d0, d1]);
  for (let r = 0; r < 2; r++) S.award(season, [d1, { ...d0, retired: true, finished: false }]);
  S.engage("gp");
  assert.equal(S.netPts(season, "d1"), 25 + 25 + 18 * 4, "d1's two 18s still drop");
  assert.equal(S.rank(season, "d0", "d1") < 0, true, "d0 still leads on counting points");
});

// review-race-career-data #9: the results sheet sorted constructors by points
// alone (insertion order on a tie) and Career.teamStandings by points then
// tier, so two screens could name different P5s. One comparator now,
// SeasonCal.rankTeams: points, then the team's countback, then tier, then id.
test("constructors rank by points, then the team's countback, then tier, then id — one rule everywhere", () => {
  const { S } = load();
  const season = {
    teamPts: { ferrari: 30, haas: 30, alpine: 30, williams: 0, audi: 0 },
    // "team:seat" ids: haas's two cars hold a win; ferrari two seconds; alpine one second.
    finishes: { "haas:1": [1], "ferrari:0": [0, 1], "ferrari:1": [0, 1], "alpine:0": [0, 1], "williams:0": [0, 0, 0, 1] },
  };
  const order = ["alpine", "audi", "ferrari", "williams", "haas"].sort((a, b) => S.rankTeams(season, a, b));
  assert.equal(order.join(","), "haas,ferrari,alpine,williams,audi",
    "a win beats two seconds; two seconds beat one; any finish beats none; then the id");
  assert.equal(S.rankTeams(season, "haas", "haas"), 0);
  assert.equal(["b", "a"].sort((x, y) => S.rankTeams({ teamPts: { b: 5, a: 5 } }, x, y)).join(","), "a,b", "no finishes, no tiers: the id, stably");
  // Both tables that print constructors use it.
  const sheet = readFileSync(join(ROOT, "js/ui/results-sheet.js"), "utf8");
  assert.doesNotMatch(sheet, /Object\.entries\(season\.teamPts\)/, "no private constructors sort left in the results sheet");
  assert.match(sheet, /SeasonCal\.rankTeams\(/);
  const career = readFileSync(join(ROOT, "js/career/career.js"), "utf8");
  const ts = career.slice(career.indexOf("function teamStandings"), career.indexOf("function expectedConstructor"));
  assert.match(ts, /SeasonCal\.rankTeams\(/);
});

// review-race-career-data #10: outside a career the luck seed was the SESSION's
// (fresh per page load), so reloading re-rolled a planned retirement and the
// qualifying draw. A standalone season now stamps and saves its own.
test("a standalone season stamps its own luck seed once, saves it, and a reload keeps it", () => {
  const { S, stored } = load();
  S.engage("season");
  const season = S.restart();
  assert.equal(season.seed, undefined, "nothing stamped before the first draw");
  assert.equal(S.luckSeed(season, 1234), 1234, "the first stamp of a page load IS the session seed");
  assert.equal(S.luckSeed(season, 999), 1234, "later draws read the stamp, whatever the session seed now is");
  assert.equal(stored.get("season").seed, 1234, "saved with the season at once — not at the next award");
  // A reload: a fresh module over the same disk, a different session seed.
  const again = load(Object.fromEntries(stored));
  again.S.engage("season");
  const back = again.S.load();
  assert.equal(again.S.luckSeed(back, 777), 1234, "the reload replays the same luck");
  // A NEW championship in the same page load is not the last one's luck again.
  const next = S.restart();
  const n = S.luckSeed(next, 1234);
  assert.notEqual(n, 1234);
  assert.ok(Number.isInteger(n) && n > 0);
  // Junk on disk is dropped, then stamped fresh.
  const junk = load({ season: { round: 0, pts: {}, teamPts: {}, driverCodes: {}, seed: -5 } });
  junk.S.engage("season");
  assert.equal(junk.S.load().seed, undefined);
  // game.js and quali-model route every (seed, round, driver) draw through it.
  const game = readFileSync(join(ROOT, "js/game.js"), "utf8");
  assert.match(game, /const luckSeed = \(\) =>[^\n]*SeasonCal\.luckSeed\(season, simSeed\(\)\)/);
  assert.equal((game.match(/Career\.seasonSeed\(\)/g) || []).length, 1, "one career-or-season seed site in game.js");
  assert.match(readFileSync(join(ROOT, "js/race/quali-model.js"), "utf8"), /SeasonCal\.luckSeed\(G\.season, G\.simSeed\(\)\)/);
});

// UI-02 (hunt2): the champion banner and the results sheet's DRIVERS list
// ranked G.cars — this race's grid — while points are keyed by SEAT. A Season
// raced partly as MY TEAM (custom:0) then switched to McLaren kept custom:0's
// points in season.pts, off the grid: the banner crowned NOR while STANDINGS
// (season.pts) showed the custom seat P1. Both now rank the season table.
test("the champion is the season.pts leader even when that seat is no longer on the grid", () => {
  const { S } = load();
  S.engage("season");
  const season = S.blank();
  Object.assign(season, { round: 3, pts: { "custom:0": 60, "mclaren:0": 40, "ferrari:0": 30 }, driverCodes: { "custom:0": "YOU" } });
  const mk = (tag) => ({ tagName: tag, children: [], style: {}, className: "", textContent: "", attrs: {},
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k] ?? null; },
    append(...c) { this.children.push(...c); }, appendChild(c) { this.children.push(c); return c; } });
  const els = { resultsTitle: mk("h2"), resultsTable: mk("div"), resNext: mk("button") };
  const said = [];
  const G = {
    els, season, soundOn: false, cssCol: () => "#f00", announce: (m) => said.push(m),
    cars: [
      { driverId: "mclaren:0", code: "NOR", name: "Norris", team: { name: "McLaren", color: [1, 0.5, 0] }, isPlayer: true },
      { driverId: "ferrari:0", code: "LEC", name: "Leclerc", team: { name: "Ferrari", color: [1, 0, 0] } },
    ],
  };
  const ctx = vm.createContext({ document: { createElement: mk, getElementById: () => null }, SeasonCal: S, Teams: { ink: (t) => t && t.color, LIST: [], POINTS }, GameAudio: {} });
  seedLog(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/race/stewards-report.js"), "utf8") + ";this.StewardsReport = StewardsReport;", ctx, { filename: absSrc("js/race/stewards-report.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/ui/results-coach.js"), "utf8") + ";this.ResultsCoach = ResultsCoach;", ctx, { filename: absSrc("js/ui/results-coach.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/ui/results-sheet.js"), "utf8") + ";this.GameResultsSheet = GameResultsSheet;", ctx, { filename: absSrc("js/ui/results-sheet.js") });
  ctx.GameResultsSheet.create(G).buildChampion();
  assert.deepEqual(said, ["YOU IS WORLD CHAMPION!"], "the table leader, not the best car on the final grid");
  const ranking = els.resultsTable.children.find((r) => r.getAttribute("role") === "list"
    && r.getAttribute("aria-label") === "Final driver standings");
  assert.ok(ranking, "the champion retains a named final standings list");
  const rows = ranking.children.filter((r) => /res-row/.test(r.className));
  assert.deepEqual(rows.map((r) => r.children[2].textContent), ["YOU", "NOR", "LEC"], "FINAL STANDINGS is every seat that scored");
  assert.deepEqual(rows.map((r) => / you$/.test(r.className)), [false, true, false], "the player's row is marked, as on every other table");
  assert.doesNotMatch(els.resultsTable.children[1].style.cssText, /#aaa/, "the team line reads theme tokens");
  const sheet = readFileSync(join(ROOT, "js/ui/results-sheet.js"), "utf8");
  assert.match(sheet, /const all = seasonTable\(cars, season\)\.slice\(0, 10\);/, "the results DRIVERS list ranks the same table");
});

test("repeated menu loads preserve unknown calendar ids and keep every lossy view unsavable", () => {
  const raw = { round: 2, pts: { d0: 25 }, teamPts: {}, driverCodes: {},
    config: { trackIds: ["monza", "unknown", "monaco", "imola"] } };
  const before = JSON.stringify(raw);
  const { S, stored, writes } = load({ season: raw });
  const bootSeason = S.load();
  S.engage("season");
  const menuSeason = S.load();
  assert.equal(menuSeason.round, 1);
  assert.equal(S.track(menuSeason.round).id, "monaco");
  assert.equal(S.lastLoadLossy(), true);
  assert.equal(JSON.stringify(stored.get("season")), before, "normalization never mutates the raw cache");
  assert.equal(S.save(bootSeason).ok, false, "a retained boot reference cannot save after menu re-entry");
  assert.equal(S.save(menuSeason).ok, false);
  assert.equal(writes("season"), 0);
  assert.equal(S.save(S.restart()).ok, true, "an intentional new season still replaces the old one");
});

test("an all-unknown calendar cannot be saved when its fallback has the same length", () => {
  const raw = { round: 1, pts: { d0: 25 }, config: { trackIds: trackDefs().SEASON.map((t) => "old-" + t.id) } };
  const before = JSON.stringify(raw);
  const { S, stored, writes } = load({ season: raw });
  for (let i = 0; i < 2; i++) {
    const season = S.load();
    assert.equal(S.lastLoadLossy(), true);
    assert.equal(S.save(season).ok, false);
  }
  assert.equal(writes("season"), 0);
  assert.equal(JSON.stringify(stored.get("season")), before);
});


test("an empty saved calendar retains the existing lossy-read protection", () => {
  const raw = { round: 0, pts: { d0: 25 }, config: { trackIds: [] } };
  const { S, stored, writes } = load({ season: raw });
  const season = S.load();
  assert.equal(S.lastLoadLossy(), true);
  assert.equal(S.save(season).ok, false);
  assert.equal(writes("season"), 0);
  assert.equal(stored.get("season").config.trackIds.length, 0);
});

// bug-hunt 1.6: `season !== copy` is also true when resume() fell back to a
// rebuilt blank season (a round past the calendar), which marked that season
// lossy and refused every later save with "unknown circuit" although the build
// knew every circuit. Lossy comes from unknown ids only.
test("a season rebuilt blank because its round is out of range is NOT lossy (bug-hunt 1.6)", () => {
  for (const raw of [
    { round: 99, pts: { d0: 5 }, teamPts: {}, driverCodes: {}, config: { trackIds: ["monza", "monaco"] } },
    { round: 99, pts: {}, teamPts: {}, driverCodes: {} },
    { round: -3, pts: {}, teamPts: {}, driverCodes: {}, config: { trackIds: ["monza", "monaco"] } },
  ]) {
    const { S, writes } = load({ season: raw });
    S.engage("season");
    const season = S.load();
    assert.equal(S.lastLoadLossy(), false, "every id is known: the fallback is a clean season");
    assert.equal(S.save(season).reason, null, "later saves are not refused");
    assert.ok(writes("season") >= 1);
  }
  // ...while an unknown id on the same out-of-range season stays lossy.
  const bad = load({ season: { round: 99, pts: {}, teamPts: {}, driverCodes: {}, config: { trackIds: ["monza", "nosuch"] } } });
  bad.S.engage("season");
  const s = bad.S.load();
  assert.equal(bad.S.lastLoadLossy(), true);
  assert.equal(bad.S.save(s).reason, "unknown circuit");
});

// bug-hunt 1.3: netPts looped `round` times; an imported 1e9 froze the tab.
test("netPts is bounded by the stored per-round row, not by season.round (bug-hunt 1.3)", () => {
  const { S } = load({ seasonCfg: { drop: 2 } });
  S.engage("season");
  const hostile = { round: 2e7, pts: { d0: 40 }, roundPts: { d0: [25, 10, 5] }, config: { drop: 2, trackIds: ["monza", "monaco", "imola"] } };
  const t0 = Date.now();
  const n = S.netPts(hostile, "d0");
  assert.ok(Date.now() - t0 < 200, "netPts must not loop season.round times");
  assert.equal(n, 25, "keep = 3 - 2 = 1 round: the best one");
  // a row shorter than keep never produces NaN
  const short = { round: 2e7, pts: { d0: 3 }, roundPts: { d0: [3] }, config: { drop: 1, trackIds: ["a", "b", "c", "d"] } };
  assert.equal(S.netPts(short, "d0"), 3);
});

// ── #5877 (decision B): the player's points follow the player ───────────────────
// Points are keyed by seat (teamId:driverIndex) and the team setting is shared with
// single races, so a team change left the player's points on the old seat for the AI
// now in it. game.js's grid build calls seatPlayer(season, player.driverId) in a season.
function seatField(ids, player) {
  return ids.map((id) => ({ driverId: id, code: id === player ? "YOU" : id.toUpperCase().slice(0, 3),
    team: { id: id.split(":")[0] }, finished: true, retired: false, isPlayer: id === player }));
}

test("a team change moves the player's points to the new seat; the displaced AI keeps its own", () => {
  const { S } = load();
  S.engage("season");
  const season = S.blank();
  assert.equal(S.seatPlayer(season, "redbull:0"), false, "the first grid adopts the seat");
  S.award(season, seatField(["haas:0", "redbull:0", "ferrari:0"], "redbull:0"));   // P2 for the player, 18
  const mine = season.pts["redbull:0"], theirs = season.pts["haas:0"];
  assert.ok(mine > 0 && theirs > 0);
  assert.equal(S.seatPlayer(season, "haas:0"), true, "switching to Haas moves the tally");
  assert.equal(season.pts["haas:0"], mine, "the player's points are on the seat they now drive");
  assert.equal(season.pts["redbull:0"], undefined, "the AI back in the Red Bull has none of them");
  assert.equal(season.pts["haas:0:parked"], theirs, "the Haas driver the player displaced keeps theirs");
  assert.equal(season.driverCodes["haas:0"], "YOU");
  assert.equal(season.driverCodes["haas:0:parked"], "HAA");
  assert.equal(JSON.stringify(season.finishes["haas:0"]), "[null,1]", "the P2 countback moved too");
  assert.equal(S.seatPlayer(season, "redbull:0"), true, "and back again");
  assert.equal(season.pts["redbull:0"], mine);
  assert.equal(season.pts["haas:0"], theirs, "the Haas driver is back in the Haas with their points");
  assert.equal(season.pts["haas:0:parked"], undefined);
  assert.equal(season.you, "redbull:0");
});

test("a save from before #5877 (no `you`) adopts the current seat without moving a point", () => {
  const { S } = load({ season: { round: 1, pts: { "redbull:0": 18, "haas:0": 25 }, teamPts: {}, driverCodes: {}, finishes: {}, roundPts: {} } });
  S.engage("season");
  const season = S.load();
  assert.equal(season.you, undefined);
  assert.equal(S.seatPlayer(season, "redbull:0"), false);
  assert.deepEqual({ ...season.pts }, { "redbull:0": 18, "haas:0": 25 }, "nothing reset, nothing moved");
  assert.equal(season.you, "redbull:0");
  const again = S.resume(JSON.parse(JSON.stringify(season)));
  assert.equal(again.you, "redbull:0", "the seat survives a save round trip");
});

test("hunt #5694 B1: sprintIds is a set over the calendar — order, stale ids and mode do not change the setup", () => {
  const { S, tracks } = load();
  const ids = tracks.SEASON.map((t) => t.id);
  const [a, b, c] = [ids[1], ids[3], ids[5]];
  const base = { ...S.config(), trackIds: ids, sprint: "rounds" };
  const n = S.normalize({ ...base, sprintIds: [c, a, "nowhere", b] });
  assert.deepEqual([...n.sprintIds], [a, b, c], "calendar order, unknown id dropped");
  assert.deepEqual([...S.normalize({ ...base, trackIds: [a, c], sprintIds: [b, c] }).sprintIds], [c],
    "an id no longer in the calendar is dropped");
  assert.deepEqual([...S.normalize({ ...base, sprint: false, sprintIds: [a] }).sprintIds], []);
  assert.deepEqual([...S.normalize({ ...base, sprint: true, sprintIds: [a] }).sprintIds], []);
  S.engage("season");
  S.setConfig({ ...base, sprintIds: [a, b] });
  const season = S.restart();
  S.save(season);
  assert.equal(S.matchesConfig(season, { ...base, sprintIds: [b, a] }), true, "SPRINT→GP→SPRINT reorder is a no-op");
  assert.equal(S.matchesConfig(season, { ...base, sprintIds: [a] }), false, "dropping a sprint round is a change");
  S.setConfig({ ...base, sprint: false, sprintIds: [] });
  const off = S.restart();
  S.save(off);
  assert.equal(S.matchesConfig(off, { ...base, sprint: false, sprintIds: [a] }), true, "a stale id with sprints off is a no-op");
});

test("#6605 r4: a parked AI seat's finishes count for its own team, not a phantom id", () => {
  const { S } = load();
  // "haas:1:parked" is a parked AI seat (#5877); its win belongs to haas.
  const season = {
    teamPts: { haas: 10, ferrari: 10 },
    finishes: { "haas:1:parked": [1], "ferrari:0": [0, 1] },
  };
  assert.ok(S.rankTeams(season, "haas", "ferrari") < 0, "haas's parked win beats ferrari's second");
});

test("rounds/canRace read the season's own calendar, not the setup cfg (#7752)", () => {
  const { S } = load({ seasonCfg: { trackIds: ["monza", "monaco", "imola", "suzuka", "bahrain"] } });
  const ids = Array.from({ length: 24 }, (_, i) => ["monza", "monaco", "imola", "suzuka"][i % 4]);
  const season = { round: 8, config: { trackIds: ids } };
  assert.equal(S.rounds(season), 24);
  assert.equal(S.canRace(season), true);
  assert.equal(S.rounds(), 5, "no season: the setup calendar");
  assert.equal(S.canRace({ round: 24, config: { trackIds: ids } }), false, "finished is still finished");
});

test("rounds(season) ignores a season config in career flow (#7752)", () => {
  const { S } = load({});
  S.engage("career");
  const season = { round: 0, config: { trackIds: ["monza", "monaco"] } };
  assert.equal(S.rounds(season), S.rounds());
});

test("removing the current round does not spend the next circuit's sprint or qualifying", () => {
  for (const trackIds of [["monza", "nosuch", "monaco"], ["monza", "monza", "monaco"], ["nosuch"]]) {
    const round = trackIds.length === 1 ? 0 : 1;
    const a = load({ season: { round, stage: "race", qualiOrder: ["d0"], qualiTrack: trackIds[round],
      qualiMode: "race", qualiSeat: "d0|t0", config: { trackIds, sprint: true } } });
    a.S.engage("season");
    const s = a.S.load();
    assert.equal(a.S.track(s.round).id, round ? "monaco" : "bahrain");
    assert.equal(a.S.stage(s), "sprint");
    assert.equal(a.S.midWeekend(s), false);
    for (const key of ["qualiOrder", "qualiTrack", "qualiMode", "qualiSeat"]) assert.equal(s[key], undefined, key);
    assert.equal(a.S.save(s).reason, "unknown circuit");
  }
  const b = load({ season: { round: 2, stage: "race", qualiOrder: ["d0"],
    qualiSeat: "d0|t0", qualiMode: "season", qualiTrack: "monaco", config: { trackIds: ["monza", "nosuch", "monaco"], sprint: true } } });
  b.S.engage("season");
  const s = b.S.load();
  assert.equal(b.S.track(s.round).id, "monaco");
  assert.equal(b.S.stage(s), "race");
  assert.equal(b.S.midWeekend(s), true);
  assert.equal(s.qualiOrder[0], "d0");
  assert.equal(s.qualiSeat, "d0|t0");
  assert.equal(s.qualiMode, "season");
  assert.equal(s.qualiTrack, "monaco");
  assert.equal(b.S.save(s).reason, "unknown circuit");
  assert.equal(b.stored.get("season").stage, "race");
});

// #12468 P2: rank() is a comparator; with `drop` set netPts allocated and sorted
// per compare. A sort now runs the dropped-score path once per id: count the
// per-round reads through a Proxy row (the gross-only fast path reads none).
test("#12468 P2: a standings sort with drop reads each driver's rounds once, same order", () => {
  const { S } = load({ seasonCfg: { drop: 2 } });        // 8 rounds → the best 6 count
  S.engage("season");
  const ids = Array.from({ length: 12 }, (_, k) => "d" + k);
  const plain = { round: 8, pts: {}, roundPts: {}, finishes: {}, config: { drop: 2, trackIds: Array.from({ length: 8 }, (_, r) => "t" + r) } };
  ids.forEach((id, k) => {
    const row = Array.from({ length: 8 }, (_, r) => ((k * 7 + r * 5) % 26));
    plain.roundPts[id] = row;
    plain.pts[id] = row.reduce((a, b) => a + b, 0);
  });
  const expected = ids.slice().sort((a, b) => S.netPts(plain, b) - S.netPts(plain, a) || (a < b ? -1 : 1));
  const reads = new Map(ids.map((id) => [id, 0]));
  const counted = { ...plain, roundPts: {} };
  for (const id of ids) counted.roundPts[id] = new Proxy(plain.roundPts[id], {
    get(t, k) { if (typeof k === "string" && /^\d+$/.test(k)) reads.set(id, reads.get(id) + 1); return t[k]; },
  });
  const got = ids.slice().reverse().sort((a, b) => S.rank(counted, a, b));
  assert.deepEqual(got, expected, "the dropped-score order is unchanged");
  for (const id of ids) assert.equal(reads.get(id), 8, id + ": its 8 rounds are read once per sort, not per compare");
});

test("#12468 P2: an award between two sorts in one turn re-ranks; a null season still ranks by id", () => {
  const { S } = load({ seasonCfg: { drop: 2 } });
  S.engage("season");
  const season = { round: 8, pts: { a: 60, b: 50 }, roundPts: { a: [10, 10, 10, 10, 10, 10, 0, 0], b: [25, 25, 0, 0, 0, 0, 0, 0] },
    finishes: {}, config: { drop: 2, trackIds: ["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7"] } };
  assert.deepEqual(["b", "a"].sort((x, y) => S.rank(season, x, y)), ["a", "b"], "a: 60 net, b: 50");
  season.roundPts.b.push(25); season.pts.b += 25; season.round = 9;   // same turn, b scores again
  season.config.trackIds.push("t8");
  assert.deepEqual(["a", "b"].sort((x, y) => S.rank(season, x, y)), ["b", "a"], "b: 75 net now leads");
  assert.deepEqual(["b", "a"].sort((x, y) => S.rank(null, x, y)), ["a", "b"], "no season: the id order");
});

// #14981: normalize() rewrites unknown laps / points / drop to defaults. The
// lossy check used to look only at circuit ids, so boot saved those defaults
// over a newer build's rules.
test("an unknown stored points, laps or drop value makes lastLoadLossy true and nothing is written", () => {
  for (const config of [
    { trackIds: ["monza", "monaco"], points: "sprint9" },
    { trackIds: ["monza", "monaco"], laps: 77 },
    { trackIds: ["monza", "monaco"], drop: 9 },
  ]) {
    const raw = { round: 1, pts: { d0: 25 }, teamPts: {}, driverCodes: {}, config };
    const before = JSON.stringify(raw);
    const { S, stored, writes } = load({ season: raw });
    S.engage("season");
    const season = S.load();
    assert.equal(S.lastLoadLossy(), true, JSON.stringify(config) + ": unknown rule is lossy");
    assert.equal(S.save(season).ok, false, JSON.stringify(config) + ": the rewritten rules are not saved");
    assert.equal(writes("season"), 0, JSON.stringify(config) + ": disk is untouched");
    assert.equal(JSON.stringify(stored.get("season")), before);
  }
  const whole = load({ season: { round: 1, pts: { d0: 25 }, teamPts: {}, driverCodes: {},
    config: { trackIds: ["monza", "monaco"], laps: 5, points: "classic", drop: 2 } } });
  whole.S.engage("season");
  whole.S.load();
  assert.equal(whole.S.lastLoadLossy(), false, "offered laps, points and drop stay a clean read");
});

// #16165: normalize() returns a fixed key set, so the boot save dropped a rule only a newer build knows.
test("a stored season keeps a config key this build does not know, and can still be cleared", () => {
  const config = { trackIds: ["monza", "monaco"], laps: 5, points: "classic", drop: 2, reverseGrid: { top: 10 } };
  const { S, stored } = load({ season: { round: 1, pts: { d0: 25 }, teamPts: {}, driverCodes: {}, config } });
  S.engage("season");
  for (let i = 0; i < 3; i++) {
    const season = S.load();
    assert.equal(S.lastLoadLossy(), false);
    assert.equal(S.save(season).ok, true);
    assert.deepEqual(JSON.parse(JSON.stringify(stored.get("season").config.reverseGrid)), { top: 10 });
  }
  assert.equal(stored.get("season").config.laps, 5);
  assert.equal("reverseGrid" in S.restart().config, false, "a new championship runs the setup's own rules");
  S.load();
  assert.equal(S.clear().ok, true);
  assert.equal(stored.get("season"), null);
});

test("a lossy season announces UPDATE REQUIRED on entry and SESSION ONLY after a refused round save", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const lossy = { round: 0, pts: {}, teamPts: {}, driverCodes: {},
    config: { trackIds: ["monza", "monaco", "nosuch"] } };
  const g = await createGame({ carMeshes: false, storage: { season: lossy } });
  try {
    const { G } = g;
    const $ = (id) => g.sandbox.document.getElementById(id);
    const said = () => String($("announce-text")?.textContent || "") + " " + String($("announce-live")?.textContent || "");
    const shelf = g.sandbox.document.createElement("div");   // VM DOM leaves the picker list unparented
    if (!G.els.selTracks.parentNode) { shelf.appendChild(G.els.selTracks); g.sandbox.document.body.appendChild(shelf); }
    $("mb-season").onclick();
    assert.match(said(), /UPDATE REQUIRED/, "season entry names the unread save");
    await g.race("monza", "day", "dry", { laps: 1 });
    G.flow = "season";
    G.season = g.sandbox.SeasonCal.load();
    G.endRace();
    assert.equal(G.state, "results");
    const sheet = String(G.els.resultsTable?.textContent || "");
    assert.match(said() + " " + sheet, /SESSION ONLY|not been saved/i, "the refused round save is visible");
    assert.ok($("res-settle-unsaved") || /SESSION ONLY|not been saved/i.test(sheet),
      "the results sheet carries the session-only notice");
    assert.deepEqual(JSON.parse(g.sandbox.localStorage.getItem("apex26.season")), lossy,
      "the unknown circuit stays on disk");
  } finally { g.close(); }
});

for (const [how, name] of [["seen", "changed from a second store before the flag"],
  ["untold", "changed by another tab whose event has not arrived (#16648)"],
  ["refused", "whose write is refused after the round scored"]]) test(`a season ${name}: the sheet names the raced round and says NOT SAVED (#16434)`, async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const seen = how === "seen";
  const g = await createGame({ carMeshes: false });
  try {
    const { G, sandbox: sb } = g, disk = sb.localStorage;
    await g.race("monza", "day", "dry", { laps: 1 });
    G.flow = "season";
    G.season = sb.SeasonCal.restart();
    assert.equal(sb.SeasonCal.save(G.season).ok, true, "precondition: this tab owns the season");
    const other = how === "refused" ? disk.getItem("apex26.season") : JSON.stringify({ ...JSON.parse(disk.getItem("apex26.season")), round: 1, pts: { d0: 25 } });
    const store = vm.runInContext("GameStore", g.ctx).store;
    disk.setItem("apex26.season", other);
    if (seen) store.onForeignWrite({ key: "apex26.season", newValue: other, storageArea: disk });
    else if (how === "refused") store.write = () => ({ ok: false, durable: false, reason: "TypeError" });   // the store's own refusal: nothing written
    assert.equal(sb.SeasonCal.conflicted(), seen, "precondition");
    G.endRace();
    assert.equal(G.state, "results");
    assert.equal(G.season.round, seen ? 0 : 1, "award() refuses a conflict it knows of; else the round advanced in memory");
    assert.equal(G.els.resultsTitle.textContent.split(" — ")[0], "ROUND 1", "the round that was raced, not ROUND 0");
    const box = [...G.els.resultsTable.children].find((e) => e.className === "res-settle");
    assert.deepEqual([...box.children].slice(0, 2).map((e) => e.textContent), ["ROUND 1 NOT SAVED",
      seen ? "This championship changed in another tab. This result was not added to the standings."
        : `This championship ${how === "untold" ? "changed in another tab" : "could not be saved"}. The points below are lost when you reload.`]);
    assert.equal(disk.getItem("apex26.season"), other, "the stored season stands");
  } finally { g.close(); }
});

test("a double tap on VIEW CHAMPION keeps the champion sheet and the season; a later press goes to the menu (#16381 w2)", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ carMeshes: false });
  const sb = g.sandbox, realNow = sb.performance.now;
  try {
    const { G } = g, store = sb.localStorage;
    await g.race("monza", "day", "dry", { laps: 1 });
    G.flow = "season";
    G.season = sb.SeasonCal.blank();
    G.season.round = sb.SeasonCal.rounds(G.season) - 1;
    G.endRace();
    assert.equal(G.state, "results");
    assert.ok(store.getItem("apex26.season"), "precondition: the finished season is stored");
    let skip = 0;
    sb.performance.now = () => realNow.call(sb.performance) + skip;
    const tap = () => {   // the VM's dispatchEvent does not honour a stop, so the button's own handler runs by hand
      const b = G.els.resNext, onclick = b.onclick;
      const e = { type: "click", isTrusted: true, detail: 1, stopImmediatePropagation() { this.stopped = true; } };
      b.onclick = null; b.dispatchEvent(e); b.onclick = onclick;
      if (!e.stopped) onclick.call(b, e);
    };
    tap();
    assert.equal(G.els.results.dataset.resultsView, "champion", "the first tap opens the champion");
    skip += 150; tap();
    assert.equal(G.state, "results", "the second tap of a double tap does not leave the sheet");
    assert.equal(G.els.results.dataset.resultsView, "champion");
    assert.ok(G.season && store.getItem("apex26.season"), "the season is kept");
    skip += 400; tap();
    assert.equal(G.state, "menu", "a later press is MAIN MENU");
    assert.equal(JSON.parse(store.getItem("apex26.season")), null, "and clears the finished season, as before");
  } finally { sb.performance.now = realNow; g.close(); }
});

test("#16444: project() gives award()'s table for the same order, and leaves the season alone", () => {
  for (const [name, cfg, run] of [["a normal round", {}], ["the fastest-lap point", { flPoint: true }], ["a sprint", { sprint: true }],
    ["dropped rounds", { drop: 2 }], ["classic points", { points: "classic" }], ["a short race", {}, { laps: 20, of: 50 }]]) {
    const { S } = load({ seasonCfg: cfg });
    S.engage("season");
    const season = S.blank(), cars = field(12, [7]);
    const orders = [cars, cars.slice().reverse(), [cars[3], ...cars.filter((c) => c !== cars[3])]];
    for (let leg = 0; S.canRace(season); leg++) {
      const order = orders[leg % 3], before = JSON.stringify(season), last = S.lastLeg();
      const sim = S.project(season, order, "d3", run);
      assert.equal(JSON.stringify(season), before, name + ": the season is unchanged");
      assert.equal(S.lastLeg(), last);
      S.award(season, order, "d3", run);
      for (const k of ["pts", "teamPts", "roundPts", "finishes", "round", "stage"]) assert.equal(JSON.stringify(sim[k]), JSON.stringify(season[k]), `${name}, leg ${leg}: ${k}`);
      const table = (x) => Object.keys(x.pts).sort((a, b) => S.rank(x, a, b));
      assert.deepEqual(table(sim), table(season), name);
      assert.equal(S.leader(sim), table(season)[0]);
    }
  }
});

test("#16444: titlePlace is the lowest place that wins the title, countback included", () => {
  const { S } = load();
  S.engage("season");
  const season = S.blank(), order = field(12);   // d0 leads on the road; d1 is the driver asking
  const at = (pts, finishes = {}) => S.titlePlace(Object.assign(season, { pts, finishes }), order, "d1", null);
  assert.equal(at({ d0: 100, d1: 120 }), 7, "d0 wins for 125: P7's 6 is 126, P8's 4 is 124");
  assert.equal(at({ d0: 100, d1: 119 }, { d1: [3] }), 7, "level on 125, and d1 has more wins");
  assert.equal(at({ d0: 100, d1: 119 }, { d0: [3] }), 6, "level on 125, and d0 has more wins");
  assert.equal(at({ d0: 100, d1: 200 }), 12, "any place will do");
  assert.equal(at({ d0: 100, d1: 10 }), 0, "not even a win");
  assert.equal(S.titlePlace(season, order, "nobody", null), 0);
});

for (const won of [true, false]) test(`#16444: a career's last round ${won ? "won as champion shows the champion screen, then the hub" : "without the title goes straight to the hub"}`, async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ carMeshes: false });
  const sb = g.sandbox, realNow = sb.performance.now;
  try {
    const { G } = g, { Career, SeasonCal } = sb;
    await g.race("monza", "day", "dry", { laps: 1 });   // the helper races a one-off, so the career starts after it
    Career.start({ flavour: "driver", teamId: G.player.team.id, seed: 42 });
    Career.engage(true); SeasonCal.engage("career");
    G.flow = "career"; G.season = Career.data().season;
    G.season.round = Career.roundsTotal() - 1;
    G.season.pts[won ? G.player.driverId : G.cars.find((c) => c !== G.player).driverId] = 900;
    G.endRace();
    assert.equal(G.state, "results");
    assert.equal(Career.seasonDone(), true, "precondition: the last round scored");
    const money = Career.data().money, year = Career.data().year;
    let skip = 0;
    sb.performance.now = () => realNow.call(sb.performance) + skip;
    const tap = () => {
      const b = G.els.resNext, onclick = b.onclick;
      const e = { type: "click", isTrusted: true, detail: 1, stopImmediatePropagation() { this.stopped = true; } };
      b.onclick = null; b.dispatchEvent(e); b.onclick = onclick;
      if (!e.stopped) onclick.call(b, e);
    };
    tap();
    if (won) {
      assert.equal(G.state, "results");
      assert.equal(G.els.results.dataset.resultsView, "champion");
      assert.equal(G.els.resNext.textContent, "RETURN TO CAREER");
      const list = [...G.els.resultsTable.children].find((el) => el.getAttribute("data-ranking") === "drivers");
      assert.match(list.children[0].className, /\bp1 you\b/, "your winning row is a podium row: a phone keeps it on the sheet");
      skip += 150; tap();
      assert.equal(G.state, "results", "the second tap of a double tap stays");
      skip += 400; tap();
    }
    assert.equal(G.state, "menu", "the career hub's state");
    assert.equal(Career.data().money, money, "no money moved on the way");
    assert.equal(Career.data().year, year, "the season has not rolled over yet");
    assert.ok(Career.rollover(), "it rolls over once");
    assert.equal(Career.rollover(), null, "and only once");
  } finally { sb.performance.now = realNow; g.close(); }
});
