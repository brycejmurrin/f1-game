/* real-race-script.test.mjs — one real Grand Prix's OpenF1 timing becomes a race SCRIPT, in a VM.
 *
 * js/data/real-race-tab.js turns nine OpenF1 bodies into the compact script
 * js/race/real-race.js replays. The fixture is the 2026 Azerbaijan GP as
 * OpenF1 published it (tests/fixtures/openf1-baku-2026-race.json; pits and laps
 * are raw rows re-recorded 2026-12-17, #13167, see its `_provenance`; the other
 * bodies are trimmed to the fields the builder reads): 22 drivers, 51 laps, two safety-car windows,
 * seven retirements. The things that matter, in order:
 *
 *  1. THE GRID IS THE PRE-START SNAPSHOT, not the classification — OpenF1 has
 *     no starting_grid endpoint, so the first /position row per driver is it.
 *  2. A SAFETY CAR IS A WINDOW ON THE LEADER'S LAP: "DEPLOYED" opens it,
 *     "IN THIS LAP" closes it; two in a row are two windows, not one.
 *  3. THE CIRCUIT IS RESOLVED BY NAME FIRST, then country — Italy has two.
 *  4. The tab's JUMP IN hands RealRace the script, the seat and the distance.
 *
 * Run: node --test tests/unit/real-race-script.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import { i18nStub } from "../helpers/i18n-stub.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { bootDataRealRace, makeDataTabDom } from "../helpers/data-tab-dom.mjs";
import { ROOT } from "../helpers/root.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";
import { ensureGameModes } from "../helpers/game-modes-vm.mjs";

const FIXTURE = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/fixtures/openf1-baku-2026-race.json"), "utf8"));
const host = (v) => JSON.parse(JSON.stringify(v));
function positionRows(script, num = script.drivers[0].num) {
  const d = script.drivers.find((driver) => driver.num === num);
  const end = Math.max(...d.lapStart.map((start, i) => start != null && d.laps[i] > 0 ? start + d.laps[i] : 0));
  return Array.from({ length: 102 }, (_, i) => ({ date: script.t0 + end * 1000 * i / 101, x: i * 10, y: i * 10 }));
}

const TRACKS = [
  { id: "monza", name: "MONZA", country: "Italy" }, { id: "imola", name: "IMOLA", country: "Italy", classic: true },
  { id: "baku", name: "BAKU", country: "Azerbaijan" }, { id: "cota", name: "COTA", country: "USA" },
  { id: "miami", name: "MIAMI", country: "USA" }, { id: "singapore", name: "SINGAPORE", country: "Singapore" },
  { id: "bahrain", name: "BAHRAIN", country: "Bahrain" }, { id: "sepang", name: "SEPANG", country: "Malaysia", classic: true },
];

// The shipped calendar, evaluated from season-cal.js itself: a hand-copied window would pass while the real one drifts.
function realCalendar() {
  const src = fs.readFileSync(path.join(ROOT, "js/career/season-cal.js"), "utf8");
  const m = src.match(/const REAL_2026 = Object\.freeze\(\[[\s\S]*?\]\.map\([^\n]*\)\);/);
  assert.ok(m, "REAL_2026 is still a const in season-cal.js");
  return vm.runInContext(m[0] + "; REAL_2026", vm.createContext({ Object }));
}

// The replay pair formats laps through Dom.fmtLap (#9207): a real Dom for the sandboxes below.
const domFor = () => seedDom(vm.createContext({ Math, isFinite })).Dom;
const load = (extra = {}) => bootDataRealRace({ Dom: domFor(), ...extra }, { placeLabel: true, teams: true });

function rawBaku() {
  const raw = host(FIXTURE);
  raw.session.meeting_name = FIXTURE.meeting_name;
  return raw;
}

test("WATCH downloads cannot launch a replaced view and keep the seat selected when requested", async () => {
  for (const detached of [true, false]) {
    let resolveLocation, open = true, closed = 0;
    const launches = [];
    const { D, S, F } = load({ F1API: { locationData: () => new Promise((resolve) => { resolveLocation = resolve; }) },
      RealRace: { launch: (script, options) => { launches.push({ script, options }); return {}; } } });
    const tab = D.create({ isOpen: () => open, close: () => { closed++; open = false; } });
    const slot = { isConnected: true }, script = { sessionKey: 1, t0: 100000, laps: 1, drivers: [{ num: 1, lapStart: [0], laps: [30] }] };
    tab.setSeat("AAA"); tab.watch(script, slot, 1, false);
    for (let i = 0; i < 6; i++) await Promise.resolve();
    assert.equal(typeof resolveLocation, "function");
    tab.setSeat("BBB");
    if (detached) { slot.isConnected = false; open = false; open = true; }
    resolveLocation(Array.from({ length: 102 }, (_, i) => ({ date: 100000 + i * 1000, x: i * 10, y: i * 10 })));
    for (let i = 0; i < 30; i++) await Promise.resolve();
    assert.equal(closed, detached ? 0 : 1);
    assert.equal(launches.length, detached ? 0 : 1);
    if (!detached) assert.equal(launches[0].options.seat, "AAA");
  }
});

test("WATCH can start after the followed driver's retirement while JUMP IN still protects its seat", () => {
  const { D, S, F, ctx, Teams } = load({ Tracks: { LIST: TRACKS }, RealReplay: { create: () => ({ stop() {} }) } });
  ensureM4(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/real-race-pace.js"), "utf8"), ctx, { filename: absSrc("js/race/real-race-pace.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/real-race-boot.js"), "utf8"), ctx, { filename: absSrc("js/race/real-race-boot.js") });   // the FULL stub the body reads
  ensureGameModes(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/real-race.js"), "utf8"), ctx, { filename: absSrc("js/race/real-race.js") });
  const R = vm.runInContext("RealRace", ctx);
  const seated = Teams.LIST.find((t) => !t.custom && !t.legends && t.drivers && t.drivers.length);
  const driver = { num: 1, code: seated.drivers[0].code, teamId: seated.id, dnf: true, lapsDone: 5 };
  const script = { trackId: "monza", laps: 50, drivers: [driver] };
  const director = R.create({});
  assert.equal(director.isWatch(), false, "ordinary solo has no recorded pose owner");
  assert.equal(director.stage(script, { watch: true, traces: {}, seat: driver.code, startLap: 40 }).startLap, 40);
  assert.equal(director.isWatch(), true, "WATCH reserves poses before the replay is armed");
  director.stop();
  assert.equal(director.isWatch(), false, "leaving WATCH releases pose ownership");
  assert.equal(director.stage(script, { seat: driver.code, startLap: 40 }).startLap, 5);
  assert.equal(director.isWatch(), false, "JUMP IN retains ordinary instant replay");
});

test("the 2026 Baku race builds into a 22-driver, 51-lap script with the pre-start grid", () => {
  const { D, S, F, findTeam } = load();
  const s = host(S.build(rawBaku(), findTeam, TRACKS));
  assert.equal(s.v, S.SCRIPT_V);
  assert.equal(s.laps, 51);
  assert.equal(s.sessionKey, 11377);
  assert.equal(s.name, "Azerbaijan Grand Prix");
  assert.equal(s.trackId, "baku");
  assert.equal(s.tod, "day", "11:00 UTC + 04:00 is mid-afternoon");
  assert.equal(s.weather, "dry");
  assert.equal(s.drivers.length, 22);
  // Grid order first — the snapshot taken on the grid, not the finishing order.
  assert.deepEqual(s.drivers.slice(0, 3).map((d) => d.code), ["RUS", "LEC", "PIA"]);
  assert.equal(s.drivers[s.drivers.length - 1].code, "STR");
  assert.equal(s.drivers[0].grid, 1);
  assert.equal(s.drivers[21].grid, 22);
  const rus = s.drivers.find((d) => d.code === "RUS");
  assert.equal(rus.num, 63);
  assert.equal(rus.teamId, "mercedes");
  assert.equal(rus.pos, 1);
  assert.equal(rus.dnf, false);
  assert.equal(rus.laps.length, 51);
  assert.equal(rus.laps[0], 112.263);
  assert.deepEqual(rus.stints, [{ c: "MEDIUM", from: 1, to: 31, age: 2 }, { c: "SOFT", from: 32, to: 36, age: 0 }, { c: "SOFT", from: 37, to: 51, age: 0 }], "the mediums were two laps old from qualifying");
  assert.equal(s.complete, true, "a classified race with every lap in");
  assert.equal(s.rain.length, 52, "rain flag per real lap");
  assert.ok(s.rain.every((r) => r === false), "Baku 2026 was dry throughout");
  assert.deepEqual(rus.pits, [31, 36]);
  // Every real team lands on a roster team — the 2026 grid is the game's grid.
  assert.ok(s.drivers.every((d) => d.teamId), "every driver has a roster team");
  assert.equal(new Set(s.drivers.map((d) => d.teamId)).size, 11);
});

test("retirements carry the lap they stopped on; a missing lap time ends the row", () => {
  const { D, S, F, findTeam } = load();
  const s = host(S.build(rawBaku(), findTeam, TRACKS));
  const str = s.drivers.find((d) => d.code === "STR");
  assert.equal(str.dnf, true);
  assert.equal(str.lapsDone, 7);
  assert.equal(str.pos, null);
  assert.equal(str.laps[7], null, "lap 8 (the retirement lap) has no duration");
  assert.equal(s.drivers.filter((d) => d.dnf).length, 7);
});

test("the race-control feed becomes safety-car windows on the leader's lap", () => {
  const { D, S, F } = load();
  const s = host(S.cautionsFor(FIXTURE.raceControl));
  assert.deepEqual(s, [
    { level: 3, from: 31, to: 35, cause: "SAFETY CAR" },
    { level: 3, from: 36, to: 38, cause: "SAFETY CAR" },
  ]);
  // A VSC pairs DEPLOYED with ENDING; a red flag is a one-lap marker; an unclosed window ends where it opened.
  const mixed = S.cautionsFor([
    { lap_number: 3, category: "SafetyCar", message: "VIRTUAL SAFETY CAR DEPLOYED" },
    { lap_number: 4, category: "SafetyCar", message: "VIRTUAL SAFETY CAR ENDING" },
    { lap_number: 10, category: "Flag", flag: "RED", message: "RED FLAG" },
    { lap_number: 20, category: "SafetyCar", message: "SAFETY CAR DEPLOYED" },
    { lap_number: 21, category: "Other", message: "LAPPED CARS MAY NOW OVERTAKE THE SAFETY CAR: 77" },
  ]);
  assert.deepEqual(host(mixed), [
    { level: 2, from: 3, to: 4, cause: "VSC" },
    { level: 4, from: 10, to: 10, cause: "RED FLAG" },
    { level: 3, from: 20, to: 20, cause: "SAFETY CAR" },
  ]);
});

test("the circuit resolves by name before country, and the weather and hour read off the session", () => {
  const { D, S, F } = load();
  assert.equal(S.trackIdFor({ country_name: "Italy", circuit_short_name: "Monza" }, TRACKS), "monza");
  assert.equal(S.trackIdFor({ country_name: "Italy", circuit_short_name: "Imola" }, TRACKS), "imola");
  const unknown = { country_name: "Italy", circuit_short_name: "Nowhere" };
  assert.equal(S.trackIdFor(unknown, TRACKS), "monza", "the country's current circuit, not the classic");
  assert.equal(S.trackIdFor(unknown, TRACKS, { exact: true }), null, "a circuit overlay needs a matched venue");
  assert.equal(S.trackIdFor({ country_name: "United States", circuit_short_name: "Austin" }, TRACKS), "cota");
  assert.equal(S.trackIdFor({ country_name: "Azerbaijan", circuit_short_name: "Baku" }, TRACKS), "baku");
  assert.equal(S.trackIdFor({ country_name: "Nowhere", circuit_short_name: "X" }, TRACKS), null);
  // The 2026 Bahrain GP ran at Sepang: OpenF1 names it "Kuala Lumpur" in country "Bahrain". The date window
  // (SeasonCal.REAL_2026) gives the circuit; the country fallback alone would grid it on Sakhir.
  const moved = { country_name: "Bahrain", circuit_short_name: "Kuala Lumpur", date_start: "2026-10-04T07:00:00+00:00", gmt_offset: "08:00:00" };
  assert.equal(load({ SeasonCal: { REAL_2026: realCalendar() } }).S.trackIdFor(moved, TRACKS), "sepang", "by date window");
  assert.equal(S.trackIdFor(moved, TRACKS), "sepang", "no calendar loaded: the venue alias still says Sepang");
  assert.equal(S.trackIdFor({ country_name: "Bahrain", circuit_short_name: "Sakhir", date_start: "2026-02-20T09:00:00+00:00" }, TRACKS), "bahrain",
    "an ordinary Sakhir session stays on Sakhir");
  assert.equal(load({ SeasonCal: { REAL_2026: realCalendar() } }).S.trackIdFor({ country_name: "Italy", circuit_short_name: "Monza", date_start: "2026-10-03T09:00:00+00:00" }, TRACKS), "monza",
    "an exact circuit name beats the date window");
  assert.equal(S.todFor({ date_start: "2026-10-11T12:00:00+00:00", gmt_offset: "08:00:00" }), "night", "Singapore at 20:00 local");
  assert.equal(S.todFor({ date_start: "2026-03-01T15:00:00+00:00", gmt_offset: "03:00:00" }), "dusk", "Bahrain at 18:00 local");
  assert.equal(S.todFor({ date_start: "nope" }), "default");
  assert.equal(S.weatherFor([{ rainfall: 0 }, { rainfall: 0 }]), "dry");
  assert.equal(S.weatherFor([{ rainfall: 1 }, { rainfall: 0 }, { rainfall: 0 }]), "wet");
  assert.equal(S.weatherFor([{ rainfall: 1 }, { rainfall: 1 }, { rainfall: 0 }]), "rain");
  assert.deepEqual(host(S.gridFor([{ driver_number: 1, position: 5, date: "2026-10-04T12:00:02Z" }, { driver_number: 1, position: 2, date: "2026-10-04T12:00:01Z" }, { driver_number: 4, position: 1, date: "2026-10-04T12:00:03Z" }])), { 1: 2, 4: 1 });
});

test("#11001 G275/G276: a non-numeric gmt_offset reads as UTC; the grid snapshot orders by parsed time", () => {
  const { D, S, F } = load({ SeasonCal: { REAL_2026: realCalendar() } });
  const utc = { country_name: "Italy", circuit_short_name: "Nowhere", date_start: "2026-10-04T12:00:00+00:00", gmt_offset: "UTC" };
  assert.doesNotThrow(() => S.trackIdFor(utc, TRACKS), "localDay builds a valid day instead of an Invalid Date");
  assert.equal(S.todFor(utc), "day", "noon UTC is day, not the NaN fall-through to night");
  // "" sorted first as a string; ".5Z" sorted before "Z"; "+01:00" misordered against "Z".
  assert.deepEqual(host(S.gridFor([
    { driver_number: 1, position: 20, date: "" },
    { driver_number: 1, position: 3, date: "2026-10-04T12:00:00Z" },
    { driver_number: 1, position: 8, date: "2026-10-04T12:00:00.500Z" },
    { driver_number: 4, position: 6, date: "2026-10-04T12:30:00Z" },
    { driver_number: 4, position: 2, date: "2026-10-04T13:00:00+01:00" },
    { driver_number: 5, position: 9, date: "" },
  ])), { 1: 3, 4: 2, 5: 9 }, "dated rows win, earliest instant first; an undated-only driver keeps its row");
});

test("#11001 G273: a cancelled positions download keeps its loaded cars on retry", async () => {
  const t0 = Date.parse("2026-09-20T11:00:00Z"), requested = [];
  let live = true, snapshot = null;
  const F1API = { locationData: async (_session, num) => {
    requested.push(num);
    await new Promise((resolve) => setImmediate(resolve));
    return Array.from({ length: 102 }, (_, i) => ({ date: t0 + i * 1000, x: 100 + i, y: 200 + i }));
  } };
  const { D, S, F } = load({ F1API });
  const script = { sessionKey: 7, t0, complete: true, drivers: [1, 2, 3, 4, 5, 6].map((num) => ({ num, lapStart: [0], laps: [30] })) };
  await assert.rejects(F.fetchTraces(script, (done, _total, tr) => { snapshot = tr; if (done === 2) live = false; }, null, { current: () => live }), { name: "AbortError" });
  assert.equal(snapshot.complete, false, "the set handed out mid-download is not marked complete");
  const kept = Object.keys(snapshot.cars).length;
  assert.ok(kept >= 2, "cars loaded before the cancel are in the partial set");
  const before = requested.length;
  const done = await F.fetchTraces(script, null, snapshot);
  assert.equal(done.complete, true);
  assert.equal(requested.length - before, 6 - kept, "the retry fetches only the cars the cancel left out");
});

test("#11001 G274: a lap-1 retiree with no timed lap does not block caching the positions", async () => {
  const records = new Map();
  const indexedDB = { open() {
    const rq = {};
    queueMicrotask(() => {
      rq.result = { transaction() {
        const tx = { objectStore: () => ({
          get(key) { const read = {}; queueMicrotask(() => { read.result = records.get(key); read.onsuccess(); queueMicrotask(() => { if (tx.oncomplete) tx.oncomplete(); }); }); return read; },
          put(value, key) { records.set(key, value); queueMicrotask(() => tx.oncomplete()); },
        }) }; return tx;
      } }; rq.onsuccess();
    }); return rq;
  } };
  const t0 = Date.parse("2026-09-20T11:00:00Z"), requested = [];
  const F1API = { locationData: async (_session, num) => {
    requested.push(num);
    return num === 2 ? [{ date: t0, x: 0, y: 0 }] : Array.from({ length: 102 }, (_, i) => ({ date: t0 + i * 1000, x: i * 10, y: i * 10 }));
  } };
  const { D, S, F } = load({ indexedDB, F1API });
  const script = { sessionKey: 11, t0, complete: true, drivers: [
    { num: 1, lapStart: [0, 60], laps: [60, 40] },
    { num: 2, lapStart: [null], laps: [null], lapsDone: 0 },   // out on lap 1: no lap start at all
  ] };
  const first = await F.fetchTraces(script);
  assert.equal(first.complete, true, "the retiree's short trace is not a failure");
  assert.deepEqual(host(first.failed), []);
  assert.ok(records.has("11"), "the set is cached");
  await F.fetchTraces(script);
  assert.deepEqual(requested, [1, 2], "the cached set is served on the next open");
});

// A car a lap down finishes one lap short: its crossing row ends at its own last lap. It is RUNNING, not out
// (R2-04); only a retirement stops. fmtLap rounds before it splits (R2-05).
test("a lapped finisher stays on the final lap board as '+N LAP'; a retirement stays OUT; fmtLap never prints :60", () => {
  const { D, S, F, ctx } = load();
  ensureM4(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/real-race-pace.js"), "utf8"), ctx, { filename: absSrc("js/race/real-race-pace.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/real-race-boot.js"), "utf8"), ctx, { filename: absSrc("js/race/real-race-boot.js") });   // the FULL stub the body reads
  ensureGameModes(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/real-race.js"), "utf8"), ctx, { filename: absSrc("js/race/real-race.js") });
  const lap = (n, t) => Array.from({ length: n }, () => t);
  const script = { laps: 5, drivers: [
    { num: 1, code: "WIN", laps: lap(5, 90), pits: [], stints: [], dnf: false },
    { num: 2, code: "SEC", laps: lap(5, 91), pits: [], stints: [], dnf: false },
    { num: 3, code: "LAP", laps: lap(4, 100), pits: [], stints: [], dnf: false },
    { num: 4, code: "DNF", laps: lap(2, 95), lapsDone: 2, pits: [], stints: [], dnf: true } ] };
  const before = host(S.lapBoard(script, 4));
  assert.deepEqual(before.map((r) => r.code), ["WIN", "SEC", "LAP", "DNF"]);
  assert.equal(before.find((r) => r.code === "LAP").down, 0, "still on the lead lap at lap 4");
  const board = host(S.lapBoard(script, 5));
  const lapped = board.find((r) => r.code === "LAP");
  assert.equal(lapped.out, false, "a finisher a lap down is not OUT");
  assert.equal(lapped.down, 1);
  assert.equal(lapped.gap, null, "and its gap is not a time");
  assert.deepEqual(board.map((r) => r.code), ["WIN", "SEC", "LAP", "DNF"], "classified order: lead lap, lapped, then the retirement");
  assert.equal(board.find((r) => r.code === "DNF").out, true);
  const pinned = JSON.stringify(host(S.raceBook(script)));
  assert.equal(host(S.raceBook(script))[4].leader, "WIN");
  // #12555 T1: raceBook builds the race-wide pace table once, not once per lap (O(L²) → O(L)). RealRace is frozen,
  // so a second realm gets a counting stub that forwards to the real table; the book must match the frozen realm's.
  const calls = { n: 0 };
  const stub = { cumTable: (s) => { calls.n++; return two.ctx.RealRacePace.cumTable(s); } };
  const two = load({ RealRace: stub });
  ensureM4(two.ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/real-race-pace.js"), "utf8"), two.ctx, { filename: absSrc("js/race/real-race-pace.js") });
  vm.runInContext("globalThis.RealRacePace = RealRacePace;", two.ctx);
  const book = host(two.S.raceBook(script));
  assert.equal(calls.n, 1, "one cumTable call per raceBook");
  assert.equal(JSON.stringify(book), pinned, "the book is unchanged by the shared table");
  assert.equal(S.fmtLap(119.9996), "2:00.000");
  assert.equal(S.fmtLap(59.9996), "1:00.000");
  assert.equal(S.fmtLap(112.263), "1:52.263");
});

test("a built script's padded laps: a lapped finisher reads +1 LAP; an untimed lap on the lead lap stays an approximate gap", () => {
  const { S, findTeam, ctx } = load();
  ensureM4(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/real-race-pace.js"), "utf8"), ctx, { filename: absSrc("js/race/real-race-pace.js") });
  vm.runInContext("globalThis.RealRacePace = RealRacePace;", ctx);
  const board = (edit) => {
    const raw = rawBaku();
    const per = raw.drivers.find((d) => d.name_acronym === "PER").driver_number;
    edit(raw, per);
    const script = S.build(raw, findTeam, TRACKS);
    assert.equal(script.drivers.find((d) => d.num === per).laps.length, 51, "padded to the race distance");
    return host(S.lapBoard(script, 51, ctx.RealRacePace.cumTable(script))).find((r) => r.num === per);
  };
  const finish = (raw, num, laps) => Object.assign(raw.result.find((r) => r.driver_number === num), { number_of_laps: laps, dnf: false, dns: false, dsq: false });
  const lapped = board((raw, num) => { finish(raw, num, 50); raw.laps = raw.laps.filter((l) => l.driver_number !== num || l.lap_number <= 50); });
  assert.equal(lapped.out, false);
  assert.equal(lapped.down, 1);
  assert.equal(lapped.gap, null);
  for (const untimed of [20, 51]) {
    const row = board((raw, num) => { finish(raw, num, 51); for (const l of raw.laps) if (l.driver_number === num && l.lap_number === untimed) l.lap_duration = null; });
    assert.equal(row.down, 0, "lap " + untimed + " untimed, but the car finished on the lead lap");
    assert.ok(row.gap > 0 && row.gapApproximate, JSON.stringify(row));
  }
});

test("rain by lap aligns the weather samples to the leader's lap windows; an unfinished race is not complete", () => {
  const { D, S, F, findTeam } = load();
  const laps = [
    { driver_number: 1, lap_number: 1, date_start: "2026-01-01T10:00:00Z" }, { driver_number: 1, lap_number: 2, date_start: "2026-01-01T10:02:00Z" },
    { driver_number: 1, lap_number: 3, date_start: "2026-01-01T10:04:00Z" }, { driver_number: 2, lap_number: 3, date_start: "2026-01-01T10:04:30Z" },
  ];
  const wx = [{ date: "2026-01-01T09:50:00Z", rainfall: 1 }, { date: "2026-01-01T10:02:30Z", rainfall: 1 }, { date: "2026-01-01T10:05:00Z", rainfall: 0 }, { date: "bad", rainfall: 1 }];
  assert.deepEqual(host(S.rainByLap(laps, wx, 4)), [false, false, true, false, false], "only lap 2's window saw rain (the pre-race sample is before lap 1)");
  assert.equal(S.rainByLap([{ driver_number: 1, lap_number: 1 }], wx, 4), null, "no lap timestamps: no alignment");
  // An untimed lap in the middle: rain inside lap 2's window stays on lap 2 (it must not slide onto untimed lap 3).
  const gap = [
    { driver_number: 1, lap_number: 1, date_start: "2026-01-01T10:00:00Z" }, { driver_number: 1, lap_number: 2, date_start: "2026-01-01T10:02:00Z" },
    { driver_number: 1, lap_number: 4, date_start: "2026-01-01T10:06:00Z" },
  ];
  assert.deepEqual(host(S.rainByLap(gap, [{ date: "2026-01-01T10:03:00Z", rainfall: 1 }], 4)), [false, false, true, false, false], "rain in lap 2's window is lap 2's, not the untimed lap 3's");
  // An untimed lap 1: rain before lap 2 starts is lap 1's.
  const first = [{ driver_number: 1, lap_number: 2, date_start: "2026-01-01T10:02:00Z" }];
  assert.deepEqual(host(S.rainByLap(first, [{ date: "2026-01-01T10:01:00Z", rainfall: 1 }], 2)), [false, true, false], "an untimed lap 1 can be wet");
  // A race still running: laps partial, no classification -> plays as far as it goes, never cached.
  const raw = rawBaku();
  raw.result = [];
  raw.laps = raw.laps.filter((l) => l.lap_number <= 20);
  const s = host(S.build(raw, findTeam, TRACKS));
  assert.equal(s.laps, 20);
  assert.equal(s.complete, false);
  const store = new Map();
  const localStorage = makeStorage(store);
  const F1API = { OPENF1: "https://api.openf1.org/v1", forgetSession: (key, paths) => paths.forEach((x) => localStorage.removeItem("apex26.api.https://api.openf1.org/v1" + x + "session_key=" + key)) };
  const { F: cache } = load({ localStorage, F1API });
  store.set(cache.CACHE_KEY + "11377", JSON.stringify(s));
  assert.equal(cache.cached(11377), null, "an incomplete script is never served from the cache");
});

test("the script cache round-trips through localStorage and rejects a stale shape", () => {
  const store = new Map();
  const localStorage = makeStorage(store);
  const { D, S, F, findTeam } = load({ localStorage });
  assert.equal(F.cached(11377), null);
  const s = S.build(rawBaku(), findTeam, TRACKS);
  store.set(F.CACHE_KEY + "11377", JSON.stringify(s));
  assert.equal(host(F.cached(11377)).laps, 51);
  store.set(F.CACHE_KEY + "11377", JSON.stringify({ v: 1, laps: 51, drivers: [], complete: true }));
  assert.equal(F.cached(11377), null, "an older script version is refetched");
  store.set(F.CACHE_KEY + "11377", "{not json");
  assert.equal(F.cached(11377), null);
});

// Hunt #5694 B3: a complete script assembled right after the flag never
// expired, so post-race penalties and DSQs never reached HIGHLIGHTS.
test("a complete script fetched within a day of the race is provisional; one fetched later is final", () => {
  const store = new Map();
  const localStorage = makeStorage(store);
  const { D, S, F, findTeam } = load({ localStorage });
  const s = host(S.build(rawBaku(), findTeam, TRACKS));
  const H = 3600 * 1000, now = Date.now();
  const put = (fetchedAt, dateStart) => store.set(F.CACHE_KEY + "11377",
    JSON.stringify({ ...s, fetchedAt: new Date(fetchedAt).toISOString(), dateStart: new Date(dateStart).toISOString() }));
  put(now - 2 * H, now - 3 * H);   // fetched 1 h after the start, 2 h ago
  assert.equal(F.cached(11377), null, "a provisional script past its 30 min is refetched");
  put(now - 10 * 60 * 1000, now - 3 * H);   // fetched 10 min ago, still provisional
  assert.equal(host(F.cached(11377)).laps, 51, "a provisional script is reused for 30 min");
  put(now - 30 * 24 * H, now - 32 * 24 * H);   // fetched two days after the race
  assert.equal(host(F.cached(11377)).laps, 51, "a script fetched a day or more after the start is final");
  store.set(F.CACHE_KEY + "11377", JSON.stringify({ ...s, fetchedAt: undefined }));
  assert.equal(host(F.cached(11377)).laps, 51, "an older cache without dates is final, not refetched forever");
});

// One script per watched session (~45 KB) with no eviction filled the 5 MB origin
// quota after ~115 sessions and starved every save: the cache keeps the newest
// CACHE_MAX, most recently used first, and prunes any written before the index.
test("the script cache keeps only the newest CACHE_MAX sessions, LRU by use", () => {
  const store = new Map();
  const localStorage = makeStorage(store);
  const { D, S, F, findTeam } = load({ localStorage });
  const base = host(S.build(rawBaku(), findTeam, TRACKS));
  for (let i = 0; i < 5; i++) store.set(F.CACHE_KEY + "legacy" + i, JSON.stringify(base));   // written before the index existed
  store.set("apex26.settings", "{}");
  const scripts = () => [...store.keys()].filter((k) => k.startsWith(F.CACHE_KEY));
  for (let i = 0; i < 200; i++) {
    F.remember({ ...base, sessionKey: 1000 + i });
    assert.ok(scripts().length <= F.CACHE_MAX, "at most CACHE_MAX scripts after write " + i);
  }
  assert.equal(scripts().length, F.CACHE_MAX);
  assert.ok(!scripts().some((k) => k.includes("legacy")), "pre-index scripts are pruned");
  assert.ok(store.has(F.CACHE_KEY + "1199") && !store.has(F.CACHE_KEY + "1191"));
  // a cache hit is a use: the oldest kept session survives the next write, the next-oldest goes
  assert.equal(host(F.cached(1192)).laps, 51);
  F.remember({ ...base, sessionKey: 2000 });
  assert.ok(store.has(F.CACHE_KEY + "1192"), "the session just read is kept");
  assert.ok(!store.has(F.CACHE_KEY + "1193"), "the least recently used one is evicted");
  assert.equal(store.get("apex26.settings"), "{}", "other keys are untouched");
});

// A DOM stand-in with the surface the tab touches (the data-results.test.mjs shape).
function makeDom() {
  return makeDataTabDom("script");
}

function pendingWatchHarness() {
  const requests = [], launches = [];
  let opened = true;
  const { D, S, F } = load({
    // cancelAll: cancel() drops a download's queued requests (a no-op here, so
    // the stale completions below still arrive and must be discarded).
    F1API: { locationData: () => new Promise((resolve) => requests.push(resolve)), cancelAll() {} },
    RealRace: { launch: (script, opts) => { launches.push({ script, opts }); return true; } },
  });
  const dom = makeDom();
  const tab = D.create({ el: dom.el, clear: dom.clear, sel: {},
    ensureSession: () => new Promise(() => {}), isOpen: () => opened,
    close: () => { opened = false; tab.cancel(); } });
  const script = (sessionKey) => ({ sessionKey, laps: 2, t0: Date.parse("2026-01-01T00:00:00Z"),
    drivers: [{ num: 1, lapStart: [null, 0, 60], laps: [null, 60, 60] }] });
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  return { tab, requests, launches, script, flush, reopen: () => { opened = true; } };
}

async function launchRecoveryHarness(failPositions = false, pendingPositions = false) {
  const store = new Map(), launches = [], order = [];
  let opened = true, result = false, requests = 0, cancels = 0;
  const { D, S, F, findTeam } = load({ Tracks: { LIST: TRACKS },
    localStorage: { getItem: (k) => store.get(k) || null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    F1API: { locationData: () => {
      requests++;
      if (failPositions) return Promise.reject(new Error("offline"));
      if (pendingPositions) return new Promise(() => {});
      return Promise.resolve(positionRows(script));
    }, cancelAll() { cancels++; } },
    RealRace: { replay: () => null, launch: (script, opts) => {
      order.push("launch"); launches.push({ script, opts, opened });
      if (result instanceof Error) throw result;
      return result;
    } },
  });
  const script = S.build(rawBaku(), findTeam, TRACKS);
  script.drivers = script.drivers.slice(0, 1);
  F.remember(script);
  const dom = makeDom(), flush = () => new Promise((resolve) => setImmediate(resolve));
  const tab = D.create({ el: dom.el, clear: dom.clear, emptyMsg: (t) => dom.el("div", null, t), spinner: () => dom.el("div"),
    sel: { meta: { sessionKey: script.sessionKey, name: "Race", type: "Race" } },
    ensureSession: () => Promise.resolve(), buildPicker: () => dom.el("div"),
    teamChip: (c) => dom.el("span", null, c), fmtDateTime: (v) => v, findTeam,
    isOpen: () => opened, close: () => { order.push("close"); opened = false; tab.cancel(); } });
  const tree = await tab.loadRealRace(); await flush();
  const nodes = (n) => [n, ...n.children.flatMap(nodes)];
  const status = nodes(tree).find((n) => n.role === "status");
  assert.ok(status, "the real replay status is rendered");
  return { tab, script, launches, order, status, flush, nodes: nodes(tree),
    opened: () => opened, requests: () => requests, cancels: () => cancels, result: (v) => { result = v; } };
}

test("hunt #5694 B6: a refused WATCH launch leaves JUMP IN's picked lap alone", async () => {
  const h = await launchRecoveryHarness();
  h.tab.loadTraces(h.script, null, null); await h.flush();
  assert.equal(h.tab.setStartLap(7), 7);
  h.result(null);
  assert.equal(h.tab.watch(h.script, null, 1, true), false, "the reel launch is refused");
  h.result({ seat: h.script.drivers[0].code });
  assert.equal(h.tab.jumpIn(h.script, h.script.drivers[0].code), true);
  assert.equal(h.launches.at(-1).opts.startLap, 7, "JUMP IN still starts from the lap the player picked");
  h.result(null);
  h.tab.jumpIn(h.script, h.script.drivers[0].code, 3);
  h.result({ seat: h.script.drivers[0].code });
  h.tab.jumpIn(h.script, h.script.drivers[0].code);
  assert.equal(h.launches.at(-1).opts.startLap, 7, "#8160: a refused JUMP IN must not move the picked lap");
});

test("hunt #5694 B7: REFRESH THIS SESSION drops a positions download in flight", async () => {
  const h = await launchRecoveryHarness(false, true);
  h.tab.loadTraces(h.script, null, null); await h.flush();
  assert.equal(h.requests(), 1, "a download is in flight");
  const before = h.cancels();
  const refresh = h.nodes.find((n) => n.text === "REFRESH THIS SESSION");
  assert.ok(refresh, "the refresh control is rendered");
  try { refresh.onclick(); } catch (e) { /* the fixture has no raw timing endpoints */ }
  assert.equal(h.cancels(), before + 1, "the queued /location requests are cancelled");
  assert.equal(h.nodes.find((n) => n.text === "CANCEL DOWNLOAD").hidden, true, "the download no longer reads as running");
});

test("leaving REFRESH THIS SESSION cancels pending timing without releasing a newer load", async () => {
  const raw = rawBaku(), pending = new Set();
  const endpoints = { sessions: [raw.session], drivers: raw.drivers, laps: raw.laps, stints: raw.stints,
    pit: raw.pits, overtakes: raw.overtakes, race_control: raw.raceControl, weather: raw.weather,
    session_result: raw.result, position: raw.positions, team_radio: raw.teamRadio };
  let cancels = 0, pickSession;
  const { D, S, F, findTeam } = load({ Tracks: { LIST: TRACKS }, localStorage: makeStorage(new Map()), F1API: {
    OPENF1: "https://example.invalid",
    request(url) {
      const endpoint = new URL(url).pathname.split("/").at(-1);
      return new Promise((resolve, reject) => {
        pending.add({ resolve: () => resolve(endpoints[endpoint]), reject });
      });
    },
    meetings: async () => [],
    cancelAll() { cancels++; pending.clear(); },   // deliberately allow a queued callback to arrive late
  } });
  const script = S.build(raw, findTeam, TRACKS);
  const meta = { sessionKey: script.sessionKey, name: "Race", type: "Race" };
  F.remember(script);
  const dom = makeDom(), flush = () => new Promise((resolve) => setImmediate(resolve));
  const tab = D.create({ el: dom.el, clear: dom.clear, emptyMsg: (t) => dom.el("div", null, t), spinner: () => dom.el("div"),
    sel: { meta }, ensureSession: async () => {}, buildPicker: (pick) => { pickSession = pick; return dom.el("div"); },
    teamChip: (c) => dom.el("span", null, c), fmtDateTime: (v) => v, findTeam, isOpen: () => true });
  const nodes = (n) => [n, ...n.children.flatMap(nodes)];
  const refresh = (tree) => nodes(tree).find((n) => n.text === "REFRESH THIS SESSION");
  const startRefresh = (tree) => {
    refresh(tree).onclick();
    assert.equal(pending.size, 11, "the manual refresh starts all timing requests");
  };
  let tree = await tab.loadRealRace(); await flush();
  tab.cancel();
  assert.equal(cancels, 0, "the idle tab does not cancel other work");

  tree = await tab.loadRealRace(); await flush();
  startRefresh(tree);
  const abandoned = [...pending];
  pickSession(meta); await flush();
  assert.equal(cancels, 1, "replacing the picker selection cancels the old refresh");
  assert.equal(pending.size, 0);
  startRefresh(tree);
  const latest = refresh(tree);
  for (const request of abandoned) request.resolve();
  await flush();
  assert.equal(refresh(tree), latest, "a late success cannot repaint the replacement");
  const cancelled = [...pending];
  tab.cancel();
  assert.equal(cancels, 2, "leaving the tab still cancels the replacement refresh");
  assert.equal(pending.size, 0);
  for (const request of cancelled) request.reject(new Error("cancelled"));
  await flush();
  assert.equal(latest.disabled, true, "the old refresh cannot repaint its error after tab exit");

  tree = await tab.loadRealRace(); await flush();
  startRefresh(tree);
  for (const request of pending) request.reject(new Error("offline"));
  pending.clear(); await flush();
  assert.equal(refresh(tree).disabled, false, "the failed refresh can be retried");
  assert.ok(nodes(tree).some((n) => /previous replay is still available/.test(n.textContent)));
  tab.cancel();
  assert.equal(cancels, 2, "a settled refresh no longer owns cancellation");

  tree = await tab.loadRealRace(); await flush();
  startRefresh(tree);
  const failed = pending.values().next().value;
  pending.delete(failed); failed.reject(new Error("one endpoint failed"));
  await flush();
  assert.equal(refresh(tree).disabled, false, "retry is available even while the failed batch drains");
  assert.equal(pending.size, 10);
  tab.cancel();
  assert.equal(cancels, 3, "leaving after an endpoint error cancels the ten outstanding siblings");
  assert.equal(pending.size, 0);

  tree = await tab.loadRealRace(); await flush();
  startRefresh(tree);
  const firstRequest = pending.values().next().value;
  pending.delete(firstRequest); firstRequest.reject(new Error("one endpoint failed"));
  await flush();
  const draining = [...pending];
  refresh(tree).onclick();
  assert.equal(pending.size, 21, "the retry shares the current session with the draining batch");
  for (const request of draining) { pending.delete(request); request.resolve(); }
  await flush();
  assert.equal(pending.size, 11);
  tab.cancel();
  assert.equal(cancels, 4, "the older drain does not release the current retry's cancellation");
  assert.equal(pending.size, 0);
});

test("WATCH launch failures keep cached and downloaded positions retryable in the open Hub", async (t) => {
  for (const cached of [false, true]) for (const throws of [false, true]) {
    await t.test(`${cached ? "cached" : "downloaded"} positions, ${throws ? "throw" : "refusal"}`, async () => {
      const h = await launchRecoveryHarness();
      if (cached) { h.tab.loadTraces(h.script, null, null); await h.flush(); }
      h.result(throws ? new Error("launch fixture failure") : null);
      assert.doesNotThrow(() => h.tab.watch(h.script, null, 1, true));
      await h.flush(); // An unhandled launch rejection fails this node:test case.
      assert.equal(h.launches.length, 1);
      assert.equal(h.opened(), true, "a failed launch must not dismiss the Hub");
      assert.deepEqual(h.order, ["launch"]);
      assert.match(h.status.textContent, /could not start.*try again/i);
      assert.equal(h.nodes.find((n) => n.text === "HIGHLIGHTS").disabled, false);
      const positions = h.tab.traces();
      assert.ok(positions, "usable downloaded positions survive the failed launch");
      h.result({ watch: true });
      assert.equal(h.tab.watch(h.script, null, 1, true), true);
      assert.equal(h.requests(), 1, "retry launches with the loaded positions without another download");
      assert.equal(h.launches[1].opts.traces, positions);
      assert.ok(h.launches.every((l) => l.opened), "the launch is accepted before closing the Hub");
      assert.deepEqual(h.order, ["launch", "launch", "close"]);
      assert.equal(h.opened(), false);
    });
  }
});

test("JUMP IN launch refusal and exception keep its entry point open for retry", async (t) => {
  for (const throws of [false, true]) await t.test(throws ? "throw" : "refusal", async () => {
    const h = await launchRecoveryHarness();
    h.result(throws ? new Error("jump in fixture failure") : null);
    assert.equal(h.tab.jumpIn(h.script, h.script.drivers[0].code), false);
    assert.equal(h.opened(), true);
    assert.match(h.status.textContent, /could not start.*try again/i);
    h.result({ seat: h.script.drivers[0].code });
    assert.equal(h.tab.jumpIn(h.script, h.script.drivers[0].code), true);
    assert.deepEqual(h.order, ["launch", "launch", "close"]);
    assert.equal(h.requests(), 0, "driving does not require a positions download");
  });
});

test("pending WATCH snapshots its seat, camera, session and lap before positions arrive", async () => {
  const h = pendingWatchHarness(), script = h.script(10);
  h.tab.setSeat("AAA"); h.tab.setWatchCamera("heli");
  assert.equal(h.tab.watch(script, null, 2, true), true);
  await h.flush();
  assert.equal(h.requests.length, 1);
  h.tab.setSeat("BBB"); h.tab.setWatchCamera("chase"); h.tab.setStartLap(1);
  h.requests[0](positionRows(script));
  await h.flush();
  assert.equal(h.launches.length, 1);
  const launch = h.launches[0];
  assert.equal(launch.script.sessionKey, 10);
  assert.equal(launch.opts.seat, "AAA");
  assert.equal(launch.opts.camera, "heli");
  assert.equal(launch.opts.startLap, 2);
  assert.equal(launch.opts.reel, true);
});

test("cancel/reopen and session replacement discard stale WATCH completions", async () => {
  const h = pendingWatchHarness();
  h.tab.watch(h.script(10), null, 1, false);
  await h.flush();
  h.tab.cancel(); h.reopen();
  h.tab.watch(h.script(11), null, 2, false);
  await h.flush();
  assert.equal(h.requests.length, 2);
  h.requests[0](positionRows(h.script(10))); await h.flush();
  assert.equal(h.launches.length, 0);
  assert.equal(h.tab.traces(), null, "stale positions must not replace current state");
  h.requests[1](positionRows(h.script(11))); await h.flush();
  assert.equal(h.launches.length, 1);
  assert.equal(h.launches[0].script.sessionKey, 11);
  const second = pendingWatchHarness();
  second.tab.watch(second.script(20), null, 1, false);
  await second.flush();
  second.tab.loadRealRace(); // a newly selected session invalidates in-flight work
  second.requests[0]([]); await second.flush();
  assert.equal(second.launches.length, 0);
});

function evalHub(ctx) {
  // Mirror the lazy Data Hub roster: tab-utils binds before the Hub.
  for (const f of ["js/data/tab-utils.js", "js/data/session-select.js", "js/data/hub.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
}

test("the hub cancels pending WATCH immediately when year or Grand Prix changes", () => {
  const dom = makeDom();
  let deps, cancellations = 0, repaints = 0;
  const ctx = vm.createContext({ I18n: i18nStub(),
    Dom: { el: (...args) => { const node = dom.el(...args); node.classList = { toggle() {} }; return node; } },
    F1API: { meetings: () => new Promise(() => {}), sessionsForMeeting: () => new Promise(() => {}) },
    DataSchedule: { create: () => ({}) }, DataStandings: { create: () => ({}) },
    DataResults: { create: () => ({}) }, DataLive: { create: () => ({}) },
    DataTelemetry: { create: () => ({}) }, DataExport: { create: () => ({}) },
    DataRealRace: { create: (d) => { deps = d; return { cancel: () => { cancellations++; } }; } },
  });
  evalHub(ctx);
  const picker = deps.buildPicker(() => { repaints++; });
  const years = picker.children[0].children;
  const otherYear = years.find((button) => Number(button.text) !== deps.sel.year);
  assert.ok(otherYear);
  otherYear.fire("click");
  assert.equal(cancellations, 1, "cancel occurs before the pending meetings request answers");
  const grandPrix = picker.children[1].children[0].children[1];
  grandPrix.value = "42";
  grandPrix.fire("change");
  assert.equal(cancellations, 2, "cancel occurs before the pending sessions request answers");
  assert.equal(repaints, 0, "new session metadata has not arrived yet");
});
function find(node, pred, out = []) { if (pred(node)) out.push(node); node.children.forEach((c) => find(c, pred, out)); return out; }

// Execute the hub's public open/tab-click path, including its rendered-node
// cache, with deferred WATCH loads rather than asserting source strings.
function hubWatchHarness() {
  const dom = makeDom(), requests = [];
  let cancellations = 0, scheduleLoads = 0;
  function el(...args) {
    const node = dom.el(...args);
    node.classList = { add() {}, toggle() {} };
    node.style = {};
    node.focus = () => {}; node.scrollIntoView = () => {};
    node.querySelector = () => null;
    Object.defineProperty(node, "firstChild", { get: () => node.children[0] || null });
    node.removeChild = (child) => {
      const i = node.children.indexOf(child);
      if (i >= 0) node.children.splice(i, 1);
      child.parent = null;
      return child;
    };
    return node;
  }
  const schedule = el("div", "schedule-result"), root = el("div");
  const ctx = vm.createContext({ I18n: i18nStub(),
    Dom: { el }, navigator: { onLine: true }, queueMicrotask,
    document: { activeElement: null, getElementById: () => null, addEventListener() {} },
    DataSchedule: { create: () => ({ loadSchedule: () => { scheduleLoads++; return Promise.resolve(schedule); } }) },
    DataStandings: { create: () => ({}) }, DataResults: { create: () => ({}) },
    DataLive: { create: () => ({ stopLiveAuto() {}, disarmLiveAuto() {} }) },
    DataTelemetry: { create: () => ({ closeTelemPopup() {} }) },
    DataExport: { create: () => ({}) },
    DataRealRace: { create: () => ({
      cancel: () => { cancellations++; },
      loadRealRace: () => new Promise((resolve) => requests.push(resolve)),
    }) },
  });
  seedLog(ctx);
  evalHub(ctx);
  const hub = vm.runInContext("DataHub", ctx);
  hub.init(root);
  const panel = find(root, (node) => node.id === "dh-panel")[0];
  const click = (id) => find(root, (node) => node.id === "dh-tab-" + id)[0].fire("click");
  return { hub, panel, requests, click, el, schedule,
    flush: () => new Promise((resolve) => setImmediate(resolve)),
    cancellations: () => cancellations, scheduleLoads: () => scheduleLoads };
}

test("leaving and returning to WATCH rebuilds its cancelled controller while other tabs stay cached", async () => {
  const h = hubWatchHarness();
  h.hub.open("race");
  assert.equal(h.requests.length, 1);
  const first = h.el("div", "first-watch");
  h.requests[0](first); await h.flush();
  assert.equal(h.panel.children[0], first);
  h.click("schedule"); await h.flush();
  assert.ok(h.cancellations() > 0, "leaving WATCH cancels its controller");
  assert.equal(h.panel.children[0], h.schedule);
  h.click("race");
  assert.equal(h.requests.length, 2, "return builds a fresh WATCH controller, not its cancelled cached DOM");
  const fresh = h.el("div", "fresh-watch");
  h.requests[1](fresh); await h.flush();
  assert.equal(h.panel.children[0], fresh);
  h.click("schedule"); await h.flush();
  assert.equal(h.panel.children[0], h.schedule);
  assert.equal(h.scheduleLoads(), 1, "the schedule still uses its normal rendered-node cache");
});

test("a WATCH load completing after leaving cannot repopulate its invalidated tab cache", async () => {
  const h = hubWatchHarness();
  h.hub.open("race");
  h.click("schedule"); await h.flush();
  const stale = h.el("div", "cancelled-watch");
  h.requests[0](stale); await h.flush();
  assert.equal(h.panel.children[0], h.schedule, "the cancelled load cannot replace the active tab");
  h.click("race");
  assert.equal(h.requests.length, 2, "late completion must not become a reusable cached WATCH node");
  assert.notEqual(h.panel.children[0], stale);
  const fresh = h.el("div", "current-watch");
  h.requests[1](fresh); await h.flush();
  assert.equal(h.panel.children[0], fresh);
});

test("the RACE IT tab: the entry list, DRIVE AS, the race lap by lap, and JUMP IN at any lap in any seat", async () => {
  const launches = [];
  const store = new Map();
  const localStorage = makeStorage(store);
  const raw = rawBaku();
  const bodyFor = (url) => {
    if (url.includes("/sessions?")) return [raw.session];
    if (url.includes("/drivers?")) return raw.drivers;
    if (url.includes("/laps?")) return raw.laps;
    if (url.includes("/stints?")) return raw.stints;
    if (url.includes("/pit?")) return raw.pits;
    if (url.includes("/overtakes?")) return raw.overtakes;
    if (url.includes("/race_control?")) return raw.raceControl;
    if (url.includes("/weather?")) return raw.weather;
    if (url.includes("/session_result?")) return raw.result;
    if (url.includes("/position?")) return raw.positions;
    return [];
  };
  const requested = [];
  const F1API = {
    OPENF1: "https://api.openf1.org/v1",
    forgetSession: (key, paths) => paths.forEach((x) => localStorage.removeItem("apex26.api.https://api.openf1.org/v1" + x + "session_key=" + key)),
    request: (url, ttl, opts) => { requested.push({ url, ttl, opts }); return Promise.resolve(bodyFor(url)); },
    meetings: () => Promise.resolve([{ meetingKey: 1295, name: "Azerbaijan Grand Prix" }]),
    sessionsForMeeting: () => Promise.resolve([{ sessionKey: 11373, meetingKey: 1295, name: "Qualifying", type: "Qualifying" }, { sessionKey: 11377, meetingKey: 1295, name: "Race", type: "Race" }]),
  };
  const RealRace = { replay: () => null, launch: (script, opts) => { launches.push({ script, opts }); return { ok: true }; },
    // Two seats for the test: Russell and Leclerc; every other driver has no roster seat.
    mapField: (script) => script.drivers.filter((d) => d.num === 63 || d.num === 16).map((d) => ({ driverId: d.teamId + ":0", num: d.num, teamId: d.teamId, di: 0 })) };
  const Teams = { LIST: [] };
  const Tracks = { LIST: TRACKS };
  const { D, S, F, findTeam, ctx } = load({ localStorage, F1API, RealRace, Teams, Tracks });
  // The lap board needs the director's cumulative table: the real module, in the same realm.
  ensureM4(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/real-race-pace.js"), "utf8"), ctx, { filename: absSrc("js/race/real-race-pace.js") });
  vm.runInContext("RealRace.cumTable = RealRacePace.cumTable;", ctx);   // the stub forwards RealRacePace's table
  const dom = makeDom();
  let closed = 0;
  const deps = {
    el: dom.el, clear: dom.clear, emptyMsg: (t) => dom.el("div", "dh-empty", t), spinner: () => dom.el("div", "dh-loading"),
    sel: { meetingKey: 1295, sessionKey: 11373, meta: { sessionKey: 11373, meetingKey: 1295, name: "Qualifying", type: "Qualifying" } },
    ensureSession: () => Promise.resolve(), buildPicker: () => dom.el("div", "dh-picker"),
    teamChip: (code) => dom.el("span", "dh-codechip", code), fmtDateTime: (iso) => iso, findTeam, close: () => { closed++; },
  };
  const tab = D.create(deps);
  const tree = await tab.loadRealRace();
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal(requested.length, 0, "the Qualifying pick does not fetch Race timing implicitly");
  const openRace = find(tree, (n) => n.tag === "button" && n.text === "Open Race")[0];
  assert.ok(openRace, "the player must open the named Race");
  openRace.fire("click");
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal(deps.sel.sessionKey, 11373, "viewing Race preserves the shared Qualifying pick");
  assert.ok(find(tree, (n) => n.text?.includes("Viewing Race · selected session: Qualifying")).length);
  const laps = requested.find((r) => r.url.includes("/laps?"));
  assert.ok(laps && laps.opts && laps.opts.cache === false, "the 480 KB laps body is fetched uncached");
  assert.ok(requested.some((r) => r.url.includes("/overtakes?")), "the passes are fetched");
  assert.ok(requested.every((r) => r.url.includes("session_key=11377")), "the RACE session, not the qualifying the picker held");
  const tables = find(tree, (n) => n.tag === "table");
  // Select by table meaning rather than its position among optional analysis cards.
  const entry = tables.find((table) => find(table, (n) => n.tag === "th" && n.text === "GRID").length);
  assert.ok(entry, "the entry-list table");
  const rows = find(entry, (n) => n.tag === "tr" && n.children.some((c) => c.tag === "td"));
  assert.equal(rows.length, 22);
  assert.equal(rows[0].children[0].text, "P1");
  assert.equal(rows[0].children[4].text, "P1");
  assert.equal(rows[21].children[4].text, "DNF L7");
  const pills = find(tree, (n) => n.tag === "button" && /LAPS/.test(n.text || ""));
  assert.deepEqual(pills.map((p) => p.text), ["51 LAPS (FULL)", "26 LAPS", "10 LAPS", "5 LAPS"]);
  const buttons = find(entry, (n) => n.tag === "button" && n.text === "JUMP IN");
  assert.equal(buttons.length, 2, "only the drivers with a roster seat can be raced");
  const noSeat = find(entry, (n) => n.tag === "button" && n.disabled === true);
  assert.equal(noSeat.length, 20);
  assert.equal(noSeat[0].text, "no seat in this roster");
  assert.equal(buttons[1]["aria-label"], "JUMP IN — race as Charles LECLERC");
  // DRIVE AS: the seated drivers, grid order.
  const picker = find(tree, (n) => n.tag === "select" && n["aria-label"] === "DRIVER")[0];
  assert.deepEqual(picker.children.map((o) => o.text), ["GRID P1 · RUS · George RUSSELL", "GRID P2 · LEC · Charles LECLERC"]);
  const camera = find(tree, (n) => n.tag === "select" && n["aria-label"] === "WATCH CAMERA")[0];
  assert.ok(camera, "WATCH camera has an accessible label");
  assert.deepEqual(camera.children.map((o) => o.value), ["auto", "side", "heli", "tcam", "chase"]);
  assert.equal(camera.children.find((o) => o.selected).value, "auto", "the TV director is the opening WATCH shot (js/race/broadcast.js)");
  // LAP BY LAP (the first table): 51 rows naming the leader, what happened, the fastest, with a JUMP IN (START on lap 1).
  const lapTable = tables.find((table) => find(table, (n) => n.tag === "th" && n.text === "WHAT HAPPENED").length);
  assert.ok(lapTable, "the lap-story table");
  const lapRows = find(lapTable, (n) => n.tag === "tr" && n.children.some((c) => c.tag === "td"));
  assert.equal(lapRows.length, 51);
  assert.equal(lapRows[0].children[0].text, "L1");
  assert.equal(lapRows[0].children[1].text, "RUS");
  assert.ok(/PIA passed LEC for P2/.test(lapRows[0].children[2].text), lapRows[0].children[2].text);
  assert.ok(/^[A-Z]{3} 1:\d\d\.\d{3}$/.test(lapRows[0].children[3].text), lapRows[0].children[3].text);
  assert.equal(find(lapRows[0], (n) => n.tag === "button")[0].text, "START");
  for (const [index, action] of [[0, "START"], [1, "JUMP IN"]]) {
    const button = find(lapRows[index], (n) => n.tag === "button")[0];
    assert.equal(button["aria-label"], action + " at lap " + (index + 1));
  }
  assert.ok(/STR OUT/.test(lapRows[7].children[2].text), "lap 8: " + lapRows[7].children[2].text);
  assert.ok(/^SAFETY CAR/.test(lapRows[30].children[2].text), "lap 31: " + lapRows[30].children[2].text);
  assert.ok(/pit: /.test(lapRows[30].children[2].text), "the stops under the safety car");
  assert.ok(/NOR OUT/.test(lapRows[35].children[2].text) && /GAS OUT/.test(lapRows[35].children[2].text), "lap 36: " + lapRows[35].children[2].text);
  // Opening a lap builds its classification on demand: gaps, intervals, lap times, sets, the cars out.
  const nested = () => find(lapTable, (n) => n.tag === "table" && n !== lapTable);
  assert.equal(nested().length, 0);
  const lapKeydown = lapRows[30].listeners.keydown[0];
  for (const target of find(lapRows[30], (n) => n.tag === "button")) {
    for (const key of ["Enter", " "]) {
      let prevented = false;
      lapKeydown({ key, target, preventDefault() { prevented = true; } });
      assert.equal(prevented, false, "nested launch buttons retain native " + key + " activation");
      assert.equal(lapRows[30]["aria-expanded"], "false", "button keys never toggle the lap classification");
    }
  }
  lapRows[30].fire("click");
  const board = nested()[0];
  assert.ok(board, "the lap-31 board");
  assert.equal(lapRows[30]["aria-expanded"], "true");
  for (const [key, expanded] of [[" ", "false"], ["Enter", "true"]]) {
    let prevented = false;
    lapKeydown({ key, target: lapRows[30], preventDefault() { prevented = true; } });
    assert.equal(prevented, true, "the lap row itself still owns its activation keys");
    assert.equal(lapRows[30]["aria-expanded"], expanded);
  }
  const watchButton = find(lapRows[30], (n) => n.tag === "button" && n.text === "WATCH")[0];
  for (const key of ["Enter", " "]) lapRows[30].fire("keydown", { key, target: watchButton, preventDefault() { assert.fail("descendant keyboard defaults must remain available"); } });
  assert.equal(lapRows[30]["aria-expanded"], "true");
  const lap31 = board.parent.parent;
  assert.equal(lap31.dataset.hubPart, "selected-lap");
  lapRows[1].fire("click");
  const lap2 = nested().map(table => table.parent.parent).find(row => row !== lap31);
  assert.equal(lap31.dataset.hubPart, undefined);
  assert.equal(lap2.dataset.hubPart, "selected-lap");
  lapRows[1].fire("click");
  assert.equal(lap2.hidden, true);
  assert.equal(lap2.dataset.hubPart, undefined);
  assert.equal(lap31.dataset.hubPart, "selected-lap");
  const boardRows = find(board, (n) => n.tag === "tr" && n.children.some((c) => c.tag === "td"));
  assert.equal(boardRows.length, 22);
  assert.equal(boardRows[0].children[0].text, "P1"); assert.equal(boardRows[0].children[1].text, "RUS"); assert.equal(boardRows[0].children[2].text, "");
  assert.ok(/^\+\d+\.\d{3}$/.test(boardRows[1].children[2].text), "P2 carries a gap: " + boardRows[1].children[2].text);
  assert.equal(boardRows[0].children[5].text, "M");
  assert.equal(boardRows[0].children[6].text, "IN", "Russell's in-lap");
  assert.equal(boardRows[21].children[0].text, "OUT");
  assert.equal(boardRows[21].children[1].text, "STR");
  assert.equal(boardRows[21].children[2].text, "L7");
  // JUMP IN on lap 31 as the DRIVE AS pick (Leclerc); the row click does not fire from the button.
  tab.setSeat("LEC");
  find(lapRows[30], (n) => n.tag === "button")[0].fire("click");
  assert.equal(closed, 1, "the hub closes before the race starts");
  assert.equal(launches.length, 1);
  assert.equal(launches[0].opts.seat, "LEC");
  assert.equal(launches[0].opts.laps, 51);
  assert.equal(launches[0].opts.startLap, 31);
  assert.equal(launches[0].script.trackId, "baku");
  assert.ok(store.has(F.CACHE_KEY + "11377"), "the compact script is remembered");
  // An entry-list JUMP IN starts from the grid in that driver's seat; a condensed distance changes only the lap count.
  tab.setDistance(0.2);
  tab.setStartLap(1);
  buttons[0].fire("click");
  assert.equal(launches[1].opts.laps, 10);
  assert.equal(launches[1].opts.startLap, 1);
  assert.equal(launches[1].opts.seat, "RUS");
});

// #16083 D2: upright, css/data.css hid distance, driver, camera and the pit duel outright.
test("an upright phone reaches distance, driver, camera and pit duel in one fold, and JUMP IN runs the picked distance", async () => {
  const launches = [], observers = [];
  const page = { dataset: { shape: "tall", width: "narrow" } };
  class MutationObserver {
    constructor(fn) { this.fn = fn; this.on = false; observers.push(this); }
    observe(node, opts) { assert.equal(node, page); assert.deepEqual(host(opts.attributeFilter), ["data-shape", "data-width"]); this.on = true; }
    disconnect() { this.on = false; }
  }
  const { D, S, F, findTeam } = load({ Tracks: { LIST: TRACKS }, localStorage: makeStorage(new Map()), F1API: { cancelAll() {} },
    document: { body: page }, MutationObserver,
    RealRace: { replay: () => null, launch: (script, opts) => { launches.push(opts); return true; } } });
  const script = S.build(rawBaku(), findTeam, TRACKS);
  F.remember(script);
  const dom = makeDom();
  // appendChild MOVES a node, as the real one does.
  const el = (...args) => {
    const n = dom.el(...args), add = n.appendChild;
    n.appendChild = (c) => { if (c.parent) c.parent.children = c.parent.children.filter((x) => x !== c); return add(c); };
    return n;
  };
  const tab = D.create({ el, clear: (n) => { n.children = []; }, emptyMsg: (t) => el("div", null, t), spinner: () => el("div"),
    sel: { meta: { sessionKey: script.sessionKey, name: "Race", type: "Race" } }, ensureSession: () => Promise.resolve(), buildPicker: () => el("div"),
    teamChip: (c) => el("span", null, c), fmtDateTime: (v) => v, findTeam, close() {} });
  const tree = await tab.loadRealRace();
  await new Promise((resolve) => setImmediate(resolve));
  const part = (name) => find(tree, (n) => n.dataset.hubPart === name)[0];
  const lapPills = (root) => find(root, (n) => n.tag === "button" && / LAPS/.test(n.text || ""));
  const reach = (root) => ({ distance: lapPills(root).length, driver: find(root, (n) => n["aria-label"] === "DRIVER").length,
    camera: find(root, (n) => n["aria-label"] === "WATCH CAMERA").length, duel: find(root, (n) => n.dataset.hubPart === "pit-duel").length });
  const all = { distance: 4, driver: 1, camera: 1, duel: 1 }, none = { distance: 0, driver: 0, camera: 0, duel: 0 };

  const fold = part("race-options");
  assert.ok(fold, "the MORE OPTIONS fold exists");
  assert.equal(fold.tag, "details");
  assert.equal(fold.children[0].tag, "summary");
  assert.deepEqual([fold.hidden, fold.open], [false, false], "shown, and closed at first");
  assert.deepEqual(reach(fold), all);
  assert.deepEqual(reach(tree), all, "moved, not copied");
  assert.equal(find(fold, (n) => n.dataset.hubPart === "replay").length, 0, "WATCH stays outside the fold");

  fold.open = true; fold.fire("toggle");
  lapPills(fold).find((b) => b.text === "10 LAPS").fire("click");
  assert.notEqual(part("race-options"), fold, "picking a distance redraws the card");
  assert.equal(part("race-options").open, true, "the redraw keeps the fold open");
  assert.equal(lapPills(tree).find((b) => b.text === "10 LAPS")["aria-pressed"], "true");
  find(part("drive-race"), (n) => n.cls === "dh-livebtn")[0].fire("click");
  assert.equal(launches.at(-1).laps, 10, "JUMP IN races the chosen distance");

  assert.equal(observers.filter((o) => o.on).length, 1, "a redraw replaces its observer");
  page.dataset.shape = "wide"; page.dataset.width = "wide"; observers.at(-1).fn();
  assert.equal(part("race-options").hidden, true, "no fold outside the narrow upright layout");
  assert.deepEqual(reach(part("race-options")), none);
  assert.equal(reach(part("drive-race")).distance, 4, "distance is back in the DRIVE card");
  assert.deepEqual(reach(part("watch-race")), { ...none, driver: 1, camera: 1 }, "driver and camera are back in the WATCH card");
  assert.deepEqual(reach(tree), all);
  page.dataset.shape = "tall"; page.dataset.width = "narrow"; observers.at(-1).fn();
  assert.deepEqual(reach(part("race-options")), all, "turning the phone back folds them again");
  tab.cancel();
  assert.equal(observers.filter((o) => o.on).length, 0, "leaving the tab stops the observer");
});

test("the passes, the lap board and the race book read straight off the real timing", () => {
  const { D, S, F, findTeam, ctx } = load();
  ensureM4(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/real-race-pace.js"), "utf8"), ctx, { filename: absSrc("js/race/real-race-pace.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/real-race-boot.js"), "utf8"), ctx, { filename: absSrc("js/race/real-race-boot.js") });   // the FULL stub the body reads
  ensureGameModes(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/real-race.js"), "utf8"), ctx, { filename: absSrc("js/race/real-race.js") });
  const s = S.build(rawBaku(), findTeam, TRACKS);
  assert.equal(s.passes.length, 128, "OpenF1's 160 overtakes dated onto laps, minus the 32 on either side of a car retiring that lap");
  assert.ok(!s.passes.some((p) => p.lap === 36 && (p.over === 4 || p.over === 10)), "the field streaming past Norris and Gasly as they stopped is not passing them");
  const l1 = s.passes.filter((p) => p.lap === 1);
  assert.equal(l1.length, 18, "eighteen passes on the opening lap");
  assert.deepEqual([l1[0].lap, l1[0].by, l1[0].over, l1[0].pos], [1, 81, 16, 2]);
  assert.ok(l1[0].t > 10 && l1[0].t < 20 && l1[0].frac > 0.1 && l1[0].frac < 0.15, "Piastri took P2 thirteen seconds after the lights, an eighth of the way round: " + JSON.stringify(l1[0]));
  assert.equal(s.passes.filter((p) => p.lap === 36).length, 26, "the restart lap after the second safety car, without the two stopped cars");
  const board = host(S.lapBoard(s, 51));
  assert.equal(board[0].code, "RUS"); assert.equal(board[0].pos, 1); assert.equal(board[0].gap, 0);
  assert.equal(board[1].code, "VER");
  const sum = (num) => s.drivers.find((d) => d.num === num).laps.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(board[1].gap - (sum(3) - sum(63))) < 1e-6, "the gap is the difference of the crossing times");
  assert.equal(board.filter((r) => r.out).length, 7);
  assert.equal(board[board.length - 1].code, "STR");
  assert.ok(host(S.lapBoard(s, 31)).find((r) => r.code === "RUS").pitIn, "Russell's in-lap");
  assert.ok(host(S.lapBoard(s, 32)).find((r) => r.code === "RUS").pitOut, "his out-lap");
  const book = host(S.raceBook(s));
  assert.equal(book.length, 51);
  assert.equal(book[30].flag, "SAFETY CAR"); assert.equal(book[29].flag, "");
  assert.deepEqual(book[7].out, ["STR"]);
  assert.equal(book[0].leader, "RUS");
  assert.ok(book[0].fastest && book[0].fastest.t > 100);
  assert.ok(book.every((b) => b.rain === false));
  assert.equal(S.fmtLap(112.263), "1:52.263");
  assert.equal(S.fmtLap(null), "—");
  // forgetRaw drops the ten cached bodies of an unfinished race and leaves other sessions' alone.
  const store = new Map();
  const localStorage = makeStorage(store);
  const F1API = { OPENF1: "https://api.openf1.org/v1", forgetSession: (key, paths) => paths.forEach((x) => localStorage.removeItem("apex26.api.https://api.openf1.org/v1" + x + "session_key=" + key)) };
  const { F: cache } = load({ localStorage, F1API });
  store.set("apex26.api.https://api.openf1.org/v1/session_result?session_key=11377", "{}");
  store.set("apex26.api.https://api.openf1.org/v1/laps?session_key=11377", "{}");
  store.set("apex26.api.https://api.openf1.org/v1/weather?session_key=11373", "{}");
  cache.forgetRaw(11377);
  assert.deepEqual([...store.keys()], ["apex26.api.https://api.openf1.org/v1/weather?session_key=11373"]);
});

test("a superseded positions load stops issuing per-car requests (#10176)", async () => {
  const requested = [];
  let live = true;
  const t0 = Date.parse("2026-09-20T11:00:00Z");
  let answered = 0;
  const F1API = { locationData: async (_session, num) => {
    requested.push(num);
    await new Promise((resolve) => setImmediate(resolve));
    if (++answered === 2) live = false;   // supersession arrives after 2 cars' responses, not mid-issue
    return Array.from({ length: 102 }, (_, i) => ({ date: t0 + i * 1000, x: 100 + i, y: 200 + i }));
  } };
  const { D, S, F } = load({ F1API });
  const drivers = Array.from({ length: 20 }, (_, i) => ({ num: i + 1, lapStart: [0], laps: [30] }));
  await assert.rejects(F.fetchTraces({ sessionKey: 9, t0, drivers }, null, null, { current: () => live }), { name: "AbortError" });
  assert.ok(requested.length <= 5, "superseded after 2 cars: only requests already in flight, not all 20 (got " + requested.length + ")");
});

test("real position retries retain successful cars, report partial failures, and never mix race sessions", async () => {
  const requested = [], progress = [];
  let rejectSecond = true;
  const t0 = Date.parse("2026-09-20T11:00:00Z");
  const F1API = { locationData: async (session, num) => {
    requested.push([session, num]);
    if (num === 2 && rejectSecond) throw new Error("network interrupted");
    return Array.from({ length: 102 }, (_, i) => ({ date: t0 + i * 1000, x: 100 + i, y: 200 + i }));
  } };
  const { D, S, F } = load({ F1API });
  const script = { sessionKey: 7, t0, drivers: [{ num: 1, lapStart: [0], laps: [30] }, { num: 2, lapStart: [0], laps: [30] }] };
  const partial = await F.fetchTraces(script, (done, total) => progress.push([done, total]));
  assert.deepEqual(host(partial.failed), [2]);
  assert.equal(partial.cars[1].length, 306); assert.equal(partial.cars[2].length, 0);
  assert.deepEqual(progress, [[1, 2], [2, 2]], "progress reports stable totals despite a failed car request");
  rejectSecond = false;
  const ready = await F.fetchTraces(script, null, partial);
  assert.deepEqual(requested, [[7, 1], [7, 2], [7, 2]], "retry downloads only the failed driver");
  assert.equal(ready.cars[1], partial.cars[1], "the successful car's positions are retained");
  assert.equal(ready.cars[2].length, 306); assert.deepEqual(host(ready.failed), []);
  await F.fetchTraces({ ...script, sessionKey: 8 }, null, ready);
  assert.deepEqual(requested.slice(-2), [[8, 1], [8, 2]], "another race gets its own positions");
  rejectSecond = true;
  await assert.rejects(F.fetchTraces({ ...script, drivers: [script.drivers[1]] }), /positions did not load/, "a completely failed load cannot masquerade as cached positions");
});

test("position caches refresh when race coverage grows, and never persist unfinished timing", async () => {
  const records = new Map(), requested = [];
  const indexedDB = { open() {
    const rq = {};
    queueMicrotask(() => {
      rq.result = { transaction() {
        const tx = { objectStore: () => ({
          get(key) { const read = {}; queueMicrotask(() => { read.result = records.get(key); read.onsuccess(); queueMicrotask(() => { if (tx.oncomplete) tx.oncomplete(); }); }); return read; },
          put(value, key) { records.set(key, value); queueMicrotask(() => tx.oncomplete()); },
        }) }; return tx;
      } }; rq.onsuccess();
    }); return rq;
  } };
  const t0 = Date.parse("2026-10-04T12:00:00Z");
  const script = (laps, complete) => ({ sessionKey: 123, t0, complete,
    drivers: [{ num: 1, lapStart: Array.from({ length: laps }, (_, i) => i * 60), laps: Array(laps).fill(60) }] });
  const { D, S, F } = load({ indexedDB, F1API: { locationData: async (_key, num, start, end, options) => {
    requested.push({ num, start, end, options });
    return Array.from({ length: 102 }, (_, i) => ({ date: t0 + (Date.parse(end) - t0) * i / 101, x: 100 + i, y: 200 + i }));
  } } });
  const early = await F.fetchTraces(script(1, false));
  assert.equal(early.cars[1][303], 150);
  assert.equal(records.size, 0, "an unfinished race remains usable but is not persisted");
  // A legacy IndexedDB record is what existing players already have installed.
  records.set("123", { v: F.TRACE_V, sessionKey: 123, t0, cars: early.cars });
  const fullScript = script(10, true), full = await F.fetchTraces(fullScript, null, early);
  assert.equal(requested.length, 2, "neither the legacy DB record nor incomplete in-memory retry wins");
  assert.equal(full.cars[1][303], 690, "the complete race has its complete request window");
  assert.ok(requested.every((r) => r.options.cache === false), "raw HTTP cache cannot reintroduce truncated positions");
  await F.fetchTraces(fullScript);
  assert.equal(requested.length, 2, "a completed matching cache avoids another download");
  await F.fetchTraces(script(11, true));
  assert.equal(requested.length, 3, "a longer window invalidates even a formerly complete record");
  await F.fetchTraces({ ...script(11, true), t0: t0 + 1000 });
  assert.equal(requested.length, 4, "a corrected lights-out timestamp invalidates the old trace clock");
  const withDriver = { ...script(11, true), t0: t0 + 1000 };
  withDriver.drivers.push({ ...withDriver.drivers[0], num: 2 });
  await F.fetchTraces(withDriver);
  assert.deepEqual(requested.slice(-2).map((r) => r.num), [1, 2], "a newly published driver invalidates the old roster");
});

test("WATCH and JUMP IN reject stale in-memory coverage; reopening drops unfinished positions", async () => {
  const calls = [], launches = [], flush = () => new Promise((resolve) => setImmediate(resolve));
  const t0 = Date.parse("2026-10-04T12:00:00Z");
  const { D, S, F } = load({ F1API: { locationData: async (_key, _num, _start, end) => {
    calls.push(end); return Array.from({ length: 102 }, (_, i) => ({ date: t0 + (Date.parse(end) - t0) * i / 101, x: 100 + i, y: 200 + i }));
  } }, RealRace: { launch: (_script, options) => { launches.push(options); return true; } } });
  const earlyScript = { sessionKey: 42, t0, complete: false, laps: 1, drivers: [{ num: 1, lapStart: [0], laps: [60] }] };
  const fullScript = { ...earlyScript, complete: true, laps: 10, drivers: [{ num: 1, lapStart: [0], laps: [600] }] };
  const early = await F.fetchTraces(earlyScript);
  const tab = D.create({ isOpen: () => true, close: () => tab.cancel() });
  tab.setTraces(early); tab.jumpIn(fullScript, "AAA");
  assert.equal(launches.at(-1).traces, null, "JUMP IN never seeds cars from the earlier race window");
  tab.watch(fullScript, null, 1, false); await flush();
  assert.equal(calls.length, 2, "WATCH refetches instead of immediately launching stale memory");
  assert.equal(launches.at(-1).traces.cars[1][303], 690);
  tab.watch(fullScript, null, 1, false); await flush();
  assert.equal(calls.length, 2, "matching completed memory still reuses positions");
  tab.setTraces(early); tab.jumpIn(earlyScript, "AAA");
  assert.equal(launches.at(-1).traces, early, "JUMP IN captures usable incomplete positions before closing their view");
  assert.equal(tab.traces(), null, "close/picker lifecycle cannot retain unfinished positions forever");
});

test("race scripts read lane_duration after OpenF1 removes pit_duration", () => {
  const { D, S, F, findTeam } = load();
  const raw = rawBaku();
  raw.pits = [{ driver_number: 63, lap_number: 31, lane_duration: 22.2, pit_duration: 99 },
    { driver_number: 63, lap_number: 36, pit_duration: 23.4 }];
  const script = host(S.build(raw, findTeam, TRACKS));
  assert.deepEqual(script.drivers.find((d) => d.num === 63).pitDur, [22.2, 23.4]);
});

test("the recorded Baku pit rows carry lane_duration, and the replay uses it over a drifted legacy pit_duration", () => {
  // #13167: the fixture's pits are the raw OpenF1 rows (both keys, equal today), so the replay runs the field the
  // builder reads first. Drifting every recorded pit_duration proves which operand wins on all 36 real stops.
  assert.ok(FIXTURE.pits.length >= 30 && FIXTURE.pits.every((p) => typeof p.lane_duration === "number"),
    "the recording carries OpenF1's lane_duration on every stop");
  const { D, S, F, findTeam } = load();
  const raw = host(FIXTURE);
  for (const p of raw.pits) p.pit_duration = p.lane_duration + 50;
  const script = host(S.build(raw, findTeam, TRACKS));
  let stops = 0;
  for (const d of script.drivers) {
    const want = FIXTURE.pits.filter((p) => p.driver_number === d.num).map((p) => p.lane_duration);
    assert.deepEqual(d.pitDur || [], want, `driver ${d.num}: pitDur is the recorded lane_duration`);
    stops += want.length;
  }
  assert.ok(stops >= 30, `the recorded stops reached the script (${stops})`);
});

test("complete timing covers every classified distance, including retired and explicitly untimed laps", () => {
  const { D, S, F, findTeam } = load();
  const raw = host(FIXTURE);
  assert.equal(S.build(raw, findTeam, TRACKS).complete, true);
  const winner = raw.result.find((r) => r.position === 1).driver_number;
  raw.laps = raw.laps.filter((l) => l.driver_number === winner);
  assert.equal(S.build(raw, findTeam, TRACKS).complete, false, "the winner alone cannot poison the cache");
  const valid = host(FIXTURE);
  valid.laps.find((l) => l.lap_number === 1).lap_duration = null;
  assert.equal(S.build(valid, findTeam, TRACKS).complete, true, "a published untimed lap is still coverage");
  const placeholder = host(valid);
  placeholder.laps.find((l) => l.driver_number === winner && l.lap_number === 2).lap_duration = null;
  assert.equal(S.build(placeholder, findTeam, TRACKS).complete, false, "mid-race placeholders must refetch");
  const dns = valid.drivers[1].driver_number;
  const result = valid.result.find((r) => r.driver_number === dns);
  result.dns = true; result.number_of_laps = 0;
  valid.laps = valid.laps.filter((l) => l.driver_number !== dns);
  assert.equal(S.build(valid, findTeam, TRACKS).complete, true, "DNS needs no lap timing");
});

// #9469: `complete` indexes the raw lap rows once instead of scanning all of them
// per lap per driver. A large synthetic body (the Baku race plus 6000 repeat
// rows) pins the verdict, and a counting Proxy proves the rows are walked a
// bounded number of times (the old scan read ~600 000 rows here).
test("complete on a large lap body reads each raw row a bounded number of times", () => {
  const { D, S, F, findTeam } = load();
  const big = (mutate) => {
    const raw = host(FIXTURE);
    raw.laps = raw.laps.concat(Array.from({ length: 6000 }, (_, i) => host(FIXTURE.laps[i % FIXTURE.laps.length])));
    if (mutate) mutate(raw);
    let reads = 0;
    raw.laps = new Proxy(raw.laps, { get(t, k, r) { if (typeof k === "string" && /^\d+$/.test(k)) reads++; return Reflect.get(t, k, r); } });
    const script = S.build(raw, findTeam, TRACKS);
    return { complete: script.complete, reads, rows: raw.laps.length };
  };
  const full = big();
  assert.equal(full.complete, true, "duplicate rows do not change a complete race");
  assert.ok(full.reads <= 8 * full.rows, `${full.reads} row reads for ${full.rows} rows`);
  const winner = FIXTURE.result.find((r) => r.position === 1).driver_number;
  const gap = big((raw) => { raw.laps = raw.laps.filter((l) => !(l.driver_number === winner && l.lap_number === 30)); });
  assert.equal(gap.complete, false, "one missing winner lap still blocks the cache");
});

test("empty and two-point location responses cannot become a complete replay cache", async () => {
  const t0 = Date.parse("2026-09-20T11:00:00Z");
  const script = { sessionKey: 7, t0, complete: true, drivers: [{ num: 1, laps: [60], lapStart: [0] }, { num: 2, dns: true, laps: [], lapStart: [] }] };
  let rows = [], requests = [];
  const { D, S, F } = load({ F1API: { locationData: async (_, num) => { requests.push(num); return rows; } } });
  await assert.rejects(F.fetchTraces(script), /positions did not load/);
  rows = [{ date: t0, x: 0, y: 0 }, { date: t0 + 1000, x: 100, y: 100 }];
  await assert.rejects(F.fetchTraces(script), /positions did not load/);
  rows = Array.from({ length: 102 }, (_, i) => ({ date: t0 + i * 1000, x: i * 10, y: i * 10 }));
  assert.equal((await F.fetchTraces(script)).complete, true);
  assert.deepEqual(requests, [1, 1, 1], "DNS is exempt and unavailable responses retry");
});

test("reading an old trace cache refreshes recency before capacity eviction", async () => {
  const records = new Map(), requested = [];
  const indexedDB = { open() {
    const rq = {};
    queueMicrotask(() => { rq.result = { transaction() {
      const tx = { abort() { tx.onabort?.(); } };
      const request = (value) => { const r = {}; queueMicrotask(() => { r.result = value; r.onsuccess?.(); }); return r; };
      tx.objectStore = () => ({ get: (k) => request(records.get(k)),
        put: (v, k) => { records.set(k, v); return request(k); }, delete: (k) => { records.delete(k); return request(k); },
        getAllKeys: () => request([...records.keys()]),
      });
      setImmediate(() => tx.oncomplete?.()); return tx;
    } }; rq.onsuccess(); }); return rq;
  } };
  const t0 = 100000;
  const script = (sessionKey) => ({ sessionKey, t0, complete: true, drivers: [{ num: 1, laps: [120], lapStart: [0] }] });
  const { D, S, F } = load({ indexedDB, F1API: { locationData: async (key) => {
    requested.push(key); return positionRows(script(key));
  } } });
  for (let k = 1; k <= 8; k++) await F.fetchTraces(script(k));
  const old = records.get("1"); await F.fetchTraces(script(1));
  await F.fetchTraces(script(9));
  assert.equal(records.get("1"), old, "reading recency does not rewrite the large body");
  assert.equal(records.has("2"), false, "the unread oldest race is evicted");
  assert.deepEqual(requested, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test("session picker cancels owned WATCH requests before selecting and repainting", async () => {
  const dom = makeDom(), order = []; let deps;
  const ctx = vm.createContext({ I18n: i18nStub(),
    Dom: { el: (...args) => { const node = dom.el(...args); node.classList = { toggle() {} }; return node; } },
    F1API: { meetings: async () => [{ meetingKey: 42 }], sessionsForMeeting: async () => [{ sessionKey: 1, type: "race" }, { sessionKey: 2, type: "practice" }] },
    DataSchedule: { create: () => ({}) }, DataStandings: { create: () => ({}) }, DataResults: { create: () => ({}) },
    DataLive: { create: () => ({}) }, DataTelemetry: { create: () => ({}) }, DataExport: { create: () => ({}) },
    DataRealRace: { create: (d) => { deps = d; return { cancel: () => order.push(["cancel", deps.sel.sessionKey]) }; } },
  });
  evalHub(ctx);
  const picker = deps.buildPicker((m) => order.push(["paint", m.sessionKey]));
  for (let i = 0; i < 10; i++) await Promise.resolve();
  const session = find(picker, (n) => n.tag === "select")[1];
  session.value = "2"; session.fire("change");
  assert.deepEqual(order, [["cancel", 1], ["paint", 2]], "cancel transport before advancing the selected session");
});

test("a dense winner cannot permanently cache a full-distance peer's sparse positions", async () => {
  const t0 = 100000, requests = []; let sparse = true;
  const script = { sessionKey: 8, t0, complete: true, drivers: [1, 2].map((num) => ({ num, lapStart: [0], laps: [600] })) };
  const { D, S, F } = load({ F1API: { locationData: async (_, num) => {
    requests.push(num); return Array.from({ length: num === 2 && sparse ? 2 : 102 }, (_, i) => ({ date: t0 + i * 600000 / 101, x: i * 10, y: i * 10 }));
  } } });
  const partial = await F.fetchTraces(script);
  assert.equal(partial.complete, false); assert.deepEqual(host(partial.failed), [2]);
  sparse = false; const full = await F.fetchTraces(script, null, partial);
  assert.equal(full.complete, true); assert.deepEqual(requests, [1, 2, 2]);
});

test("positions accessible action follows LOAD and failed RETRY", async () => {
  const h = await launchRecoveryHarness(true);
  const button = h.nodes.find((n) => n.tag === "button" && n.text === "LOAD POSITIONS");
  assert.ok(button);
  assert.match(button["aria-label"], /^LOAD POSITIONS/);
  button.fire("click");
  await h.flush();
  assert.equal(button.textContent, "RETRY POSITIONS");
  assert.match(button["aria-label"], /^RETRY POSITIONS/);
});

test("dense truncated WATCH windows remain retryable, including matching memory records", async () => {
  const t0 = 100000, script = { sessionKey: 91, t0, complete: true,
    drivers: [{ num: 1, lapStart: [0], laps: [600] }, { num: 2, lapStart: [0], laps: [30], retired: true }] };
  let from = 0, until = 600, calls = 0;
  const { D, S, F } = load({ F1API: { locationData: async (_, num) => {
    calls++;
    const end = num === 2 ? 30 : until, start = num === 2 ? 0 : from;
    return Array.from({ length: 102 }, (_, i) => ({ date: t0 + (start + (end - start) * i / 101) * 1000, x: 100 + i, y: 200 + i }));
  } } });
  const full = await F.fetchTraces(script);
  assert.equal(full.complete, true, "a genuine early retirement only needs its own distance");
  for (const [start, end] of [[0, 101], [100, 600], [100, 201]]) {
    from = start; until = end;
    const partial = await F.fetchTraces(script);
    assert.equal(partial.complete, false);
    assert.deepEqual(host(partial.failed), [1]);
    from = 0; until = 600;
    const before = calls;
    const repaired = await F.fetchTraces(script, null, partial);
    assert.equal(repaired.complete, true);
    assert.equal(calls - before, 1, "only the truncated car is refetched");
  }
  const corrupt = { ...full, cars: { ...full.cars, 1: full.cars[1].slice(0, 306) } };
  // Preserve enough samples to defeat a count-only check, but corrupt its clock.
  for (let i = 0; i < corrupt.cars[1].length; i += 3) corrupt.cars[1][i] /= 6;
  const before = calls;
  assert.equal((await F.fetchTraces(script, null, corrupt)).complete, true);
  assert.ok(calls > before, "matching coverage metadata cannot bless truncated old memory");
});

test("a matching complete IndexedDB record still needs actual per-driver temporal coverage", async () => {
  const records = new Map();
  const indexedDB = { open() {
    const rq = {};
    queueMicrotask(() => { rq.result = { transaction() {
      const tx = {};
      const request = (value) => { const r = {}; queueMicrotask(() => { r.result = value; r.onsuccess?.(); }); return r; };
      tx.objectStore = () => ({ get: (k) => request(records.get(k)), put: (v, k) => { records.set(k, v); return request(k); } });
      setImmediate(() => tx.oncomplete?.()); return tx;
    } }; rq.onsuccess(); }); return rq;
  } };
  const script = { sessionKey: 93, t0: 100000, complete: true, drivers: [{ num: 1, lapStart: [0], laps: [600] }] };
  let requests = 0;
  const { D, S, F } = load({ indexedDB, F1API: { locationData: async () => { requests++; return positionRows(script); } } });
  await F.fetchTraces(script);
  const saved = records.get("93");
  for (let i = 0; i < saved.cars[1].length; i += 3) saved.cars[1][i] /= 6;
  await F.fetchTraces(script);
  assert.equal(requests, 2, "a legacy count-only complete record is repaired by a real download");
  await F.fetchTraces(script);
  assert.equal(requests, 2, "the repaired record is reusable");
});

test("WATCH packing sorts valid positions and keeps the first valid duplicate timestamp", () => {
  const { D, S, F } = load();
  const packed = F.packTrace([{ date: 102000, x: 30, y: 40 }, { date: NaN, x: 1, y: 2 },
    { date: 100000, x: 10, y: 20 }, { date: 101000, x: null, y: 30 },
    { date: 101000, x: 20, y: 30 }, { date: 101000, x: 999, y: 999 }], 100000);
  assert.deepEqual(Array.from(packed), [0, 1, 2, 1, 2, 3, 2, 3, 4]);
});

test("SC ending notice keeps its inclusive lap but releases only at TRACK CLEAR", () => {
  const { D, S, F } = load();
  const rows = [
    { lap_number: 31, date: "2026-01-01T11:58:05Z", message: "SAFETY CAR DEPLOYED" },
    { lap_number: 35, date: "2026-01-01T12:09:15Z", message: "SAFETY CAR IN THIS LAP" },
    { lap_number: 36, date: "2026-01-01T12:11:14Z", message: "TRACK CLEAR" },
  ];
  const secs = (d) => Date.parse(d) / 1000;
  const [w] = S.cautionsFor(rows, secs);
  assert.equal(w.to, 35);
  assert.equal(w.tEnding, secs(rows[1].date));
  assert.equal(w.tTo - w.tEnding, 119);
  assert.equal(S.cautionsFor(rows.slice(0, 2), secs)[0].tTo, null, "notice alone has no exact release");
  assert.equal(S.cautionsFor([rows[0], rows[2]])[0].to, 36, "release without notice retains the last caution lap");
});

// W23 #8: the venue aliases were written against names OpenF1 never sends.
// Every circuit_short_name of https://api.openf1.org/v1/meetings?year=2026
// (2026-11-10) resolves WITHOUT the date window — the calendar only knows 2026,
// so 2023–2025 sessions rely on names alone. Ids/names as js/circuits/ ships them.
test("every 2026 OpenF1 circuit_short_name resolves to its game circuit by name alone", () => {
  const { D, S, F } = load();
  const roster = [
    ["catalunya", "CATALUNYA", "Spain"], ["madrid", "MADRID", "Spain"], ["abudhabi", "ABU DHABI", "UAE"],
    ["bahrain", "BAHRAIN", "Bahrain"], ["albert_park", "ALBERT PARK", "Australia"], ["shanghai", "SHANGHAI", "China"],
    ["suzuka", "SUZUKA", "Japan"], ["jeddah", "JEDDAH", "Saudi Arabia"], ["miami", "MIAMI", "USA"],
    ["montreal", "MONTREAL", "Canada"], ["monaco", "MONACO", "Monaco"], ["redbull", "RED BULL RING", "Austria"],
    ["silverstone", "SILVERSTONE", "UK"], ["spa", "SPA", "Belgium"], ["hungaroring", "HUNGARORING", "Hungary"],
    ["zandvoort", "ZANDVOORT", "Netherlands"], ["monza", "MONZA", "Italy"], ["baku", "BAKU", "Azerbaijan"],
    ["sepang", "SEPANG", "Malaysia", true], ["singapore", "SINGAPORE", "Singapore"], ["cota", "COTA", "USA"],
    ["mexico", "MEXICO CITY", "Mexico"], ["interlagos", "INTERLAGOS", "Brazil"], ["vegas", "LAS VEGAS", "USA"],
    ["qatar", "QATAR", "Qatar"],
  ].map(([id, name, country, classic]) => ({ id, name, country, classic: !!classic }));
  const openf1 = {
    "Sakhir": "bahrain", "Melbourne": "albert_park", "Shanghai": "shanghai", "Suzuka": "suzuka", "Jeddah": "jeddah",
    "Miami": "miami", "Montreal": "montreal", "Monte Carlo": "monaco", "Catalunya": "catalunya", "Spielberg": "redbull",
    "Silverstone": "silverstone", "Spa-Francorchamps": "spa", "Hungaroring": "hungaroring", "Zandvoort": "zandvoort",
    "Monza": "monza", "Madring": "madrid", "Baku": "baku", "Kuala Lumpur": "sepang", "Singapore": "singapore",
    "Austin": "cota", "Mexico City": "mexico", "Interlagos": "interlagos", "Las Vegas": "vegas", "Lusail": "qatar",
    "Yas Marina Circuit": "abudhabi",
  };
  for (const [name, id] of Object.entries(openf1)) {
    assert.equal(S.trackIdFor({ circuit_short_name: name, country_name: "Nowhere" }, roster), id, name);
  }
  assert.equal(S.trackIdFor({ circuit_short_name: "Madring", country_name: "Spain" }, roster), "madrid",
    "Madrid's Spanish GP is not Spain's first circuit");
});

// #6603: the 30-min provisional rebuild read the 7-day raw cache, so a penalty
// published after the first build never reached the rebuilt script. The
// network is stubbed: a test never fetches.
test("a provisional rebuild refetches the stewards' bodies; the rest stay cached; offline serves the old script", async () => {
  const store = new Map();
  const localStorage = makeStorage(store);
  const BODY = { sessions: "session", drivers: "drivers", laps: "laps", stints: "stints", pit: "pits", overtakes: "overtakes",
    race_control: "raceControl", weather: "weather", session_result: "result", position: "positions", team_radio: "teamRadio" };
  const live = rawBaku();
  const cache = new Map(), network = [];
  let offline = false;
  const F1API = {
    request(url, _ttl, opts) {
      const useCache = !(opts && opts.cache === false);
      if (useCache && cache.has(url)) return Promise.resolve(cache.get(url));
      network.push(url);
      if (offline) return Promise.reject(new Error("offline"));
      const key = BODY[url.match(/\/v1\/(\w+)\?/)[1]];
      const body = host(key === "session" ? [live.session] : live[key]);
      if (useCache) cache.set(url, body);
      return Promise.resolve(body);
    },
    forget: (url) => cache.delete(url),
    OPENF1: "https://api.openf1.org/v1",
    forgetSession: (key, paths) => paths.forEach((x) => cache.delete("https://api.openf1.org/v1" + x + "session_key=" + key)),
    meetings: () => Promise.resolve([]),
    cancelAll() {},
  };
  const { D, S, F, ctx, findTeam } = load({ localStorage, F1API });
  const url = (p) => vm.runInContext("DataRealRaceFetch.OPENF1", ctx) + "/" + p + "?session_key=11377";
  // The first build, two hours after lights out: the winner still classified P1.
  for (const p of Object.keys(BODY)) if (p !== "laps" && p !== "position") cache.set(url(p), host(p === "sessions" ? [live.session] : live[BODY[p]]));
  const first = host(S.build(rawBaku(), findTeam, TRACKS));
  const winner = first.drivers.find((d) => d.pos === 1).num;
  const H = 3600 * 1000, now = Date.now();
  const putProvisional = () => store.set(F.CACHE_KEY + "11377", JSON.stringify({ ...first,
    fetchedAt: new Date(now - 31 * 60 * 1000).toISOString(), dateStart: new Date(now - 3 * H).toISOString() }));
  putProvisional();
  // Five hours after the start the stewards disqualify the winner.
  // OpenF1 reclassifies: the winner loses the position, everyone behind moves up one.
  live.result = live.result.map((r) => (r.driver_number === winner ? { ...r, dsq: true, position: null }
    : r.position > 1 ? { ...r, position: r.position - 1 } : r));
  live.raceControl = live.raceControl.concat([{ date: new Date(now - H).toISOString(), category: "Other", message: "CAR " + winner + " DISQUALIFIED" }]);
  const tab = D.create({});
  const rebuilt = host(await tab.scriptFor(11377));
  assert.equal(rebuilt.provenance, "fetched");
  const sent = (p) => network.indexOf(url(p)) >= 0;
  assert.deepEqual(["session_result", "race_control", "pit", "overtakes", "team_radio"].map(sent), [true, true, true, true, true],
    "the classification, race control and the late-filled feeds went out uncached (#13110 m2)");
  assert.deepEqual(["sessions", "drivers", "stints", "weather"].filter(sent), [], "the rest stays on the 7-day cache (rate limits)");
  const d = rebuilt.drivers.find((x) => x.num === winner);
  assert.equal(d.dsq, true, "the post-race DSQ reached the rebuilt script");
  assert.equal(rebuilt.complete, true, "the reclassified race is still complete");
  assert.notEqual(rebuilt.drivers.find((x) => x.pos === 1).num, winner, "P2 inherits the win");
  assert.deepEqual(host(cache.get(url("session_result"))), host(live.result), "the shared cache holds the stewards' latest");
  // A fresh provisional script is reused with no request.
  network.length = 0;
  store.set(F.CACHE_KEY + "11377", JSON.stringify({ ...rebuilt, fetchedAt: new Date(now - 60 * 1000).toISOString(), dateStart: new Date(now - 3 * H).toISOString() }));
  assert.equal(host(await tab.scriptFor(11377)).provenance, "cached");
  assert.deepEqual(network, []);
  // Offline at the next rebuild: the provisional script beats no race.
  putProvisional();
  offline = true;
  const served = host(await tab.scriptFor(11377));
  assert.deepEqual([served.provenance, served.laps], ["cached", first.laps]);
});

test("UI hunt: successful timing refresh retires WATCH queued against the old script", async () => {
  const raw = rawBaku();
  const slots = { sessions: [raw.session], drivers: raw.drivers, laps: raw.laps, stints: raw.stints, pit: raw.pits,
    overtakes: raw.overtakes, race_control: raw.raceControl, weather: raw.weather,
    session_result: raw.result, position: raw.positions, team_radio: raw.teamRadio };
  let finishTiming, finishPositions;
  const timing = new Promise(ok => { finishTiming = ok; });
  const positions = new Promise(ok => { finishPositions = ok; });
  const store = new Map(), launches = [];
  const { D, S, F, findTeam } = load({ Tracks: { LIST: TRACKS },
    localStorage: { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) },
    F1API: {
      OPENF1: "https://api.openf1.org/v1",
      request: url => timing.then(() => slots[new URL(url).pathname.split("/").at(-1)] || []),
      meetings: async () => [],
      locationData: () => positions,
      cancelAll() {},
    },
    RealRace: { replay: () => null, launch(script) { launches.push(script); return true; } },
  });
  const old = S.build(raw, findTeam, TRACKS);
  old.drivers = old.drivers.slice(0, 1);
  F.remember(old);
  const dom = makeDom();
  const tab = D.create({ el: dom.el, clear: dom.clear, emptyMsg: t => dom.el("div", null, t), spinner: () => dom.el("div"),
    sel: { meta: { sessionKey: old.sessionKey, name: "Race", type: "Race" } }, ensureSession: async () => {}, buildPicker: () => dom.el("div"),
    teamChip: c => dom.el("span", null, c), fmtDateTime: v => v, findTeam, isOpen: () => true });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const tree = await tab.loadRealRace(); await flush();
  const nodes = n => [n, ...n.children.flatMap(nodes)];
  nodes(tree).find(n => n.text === "REFRESH THIS SESSION").onclick();
  tab.watch(old, null, 1, false);
  await flush();
  finishTiming(); await flush();
  assert.ok(nodes(tree).some(n => n.text?.includes("Loaded OpenF1 timing")), "the refreshed data has painted");
  finishPositions(positionRows(old)); await flush();
  assert.equal(launches.length, 0, "the old WATCH request cannot close the Hub or launch after repaint");
});

test("#14104 a label says what the weather feed observed: no usable reading is unavailable, never dry", () => {
  const { S, findTeam } = load();
  const make = (weather) => host(S.build({ ...rawBaku(), weather }, findTeam, TRACKS));
  const duel = (s) => host(S.pitDuel(s, 63, 31, 16, 31));
  const base = make([]), start = (lap) => Math.min(...base.drivers.map((d) => d.lapStart[lap - 1]).filter((t) => t != null));
  const at = (sec, rainfall) => ({ date: new Date(base.t0 + sec * 1000).toISOString(), rainfall });
  const inDuel = start(31) + 5, end = Math.max(...base.drivers.map((d) => (d.lapStart[50] || 0) + (d.laps[50] || 0)));
  const cases = [
    // name, rows, race label, duel rain
    ["empty", [], null, null],
    ["null-only", [at(inDuel, null)], null, null],
    ["not a rainfall", [at(inDuel, "x"), at(inDuel, -1), { rainfall: 0 }, null], null, null],
    ["pre-race only", [at(-1800, 0), at(-900, 1)], null, null],
    ["post-race only", [at(end + 60, 0), at(end + 120, 1)], null, null],
    ["the last seconds of the last lap", [at(end - 5, 0)], "dry", null],
    ["in the race, outside the duel", [at(start(5) + 5, 0)], "dry", null],
    ["rain outside the duel", [at(start(5) + 5, 1)], "rain", null],
    ["valid zero in the duel", [at(inDuel, 0)], "dry", false],
    ["rain in the duel", [at(inDuel, 0.2), at(inDuel + 10, 0)], "wet", true],
    ["a wet grid does not wet a dry race", [at(-900, 1), at(inDuel, 0)], "dry", false],
  ];
  for (const [name, rows, label, rain] of cases) {
    const s = make(rows), d = duel(s);
    assert.equal(S.weatherLabel(s), label, name + ": race label");
    assert.equal(d.rain, rain, name + ": duel rain");
    assert.ok(Math.abs(d.change - 7.273) < 1e-6, name + ": the gap is timing, not weather");
    assert.deepEqual([d.before, d.after], [30, 32], name);
    assert.equal(s.weather, S.weatherFor(rows), name + ": the played weather still comes from every row");
    assert.deepEqual(s.rain, host(S.rainByLap(rawBaku().laps, rows, 51)), name + ": the played rain is untouched");
  }
  assert.equal(make([]).weather, "dry", "no reading at all still plays dry");
  assert.deepEqual(host(S.raceBook(make([at(inDuel, 1)]))).filter((b) => b.rain).map((b) => b.lap), [31], "the lap list marks the wet lap only");
  assert.ok(S.raceBook(make([at(end + 60, 1)])).every((b) => !b.rain), "post-race rain is not the last lap's");

  // A script cached before `observed` existed: its rain is evidence, its dry is not.
  const legacy = (rows) => { const s = make(rows); delete s.observed; return s; };
  const dry = legacy([at(inDuel, 0)]), wet = legacy([at(inDuel, 1)]);
  assert.deepEqual([S.weatherLabel(dry), duel(dry).rain], [null, null]);
  assert.deepEqual([S.weatherLabel(wet), duel(wet).rain], ["rain", true]);
  assert.ok(Math.abs(duel(dry).change - 7.273) < 1e-6);
});

test("#14104 an unpublished lap 1 start leaves lap 1 unobserved, but still plays its rain", () => {
  const { S, findTeam } = load();
  const raw = rawBaku();
  for (const l of raw.laps) if (l.lap_number === 1) l.date_start = null;
  raw.weather = [{ date: "2026-09-26T10:30:00Z", rainfall: 1 }];
  const s = host(S.build(raw, findTeam, TRACKS));
  assert.equal(s.rain[1], true);
  assert.equal(S.weatherLabel(s), null);
});
