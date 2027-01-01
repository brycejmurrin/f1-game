/* share-card-data.test.mjs — pure, privacy-bounded card models. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedHash32 } from "../helpers/seed-hash32.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";

function boot() {
  const ctx = vm.createContext({ Object, Array, String, Number, JSON, Math, isFinite });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/share-code.js"), "utf8"), ctx, { filename: absSrc("js/ui/share-code.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/results-story.js"), "utf8"), ctx, { filename: absSrc("js/ui/results-story.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/share/share-card-data.js"), "utf8"), ctx, { filename: absSrc("js/share/share-card-data.js") });
  return ctx;
}
function load() {
  return vm.runInContext("ShareCardData", boot());
}

test("fromCabinet returns a frozen rating card listing earned trophies", () => {
  const data = load();
  const model = data.fromCabinet(
    { rating: 42, tierLabel: "CLUB" },
    [{ label: "FIRST WIN", kind: "badge" }, { label: "CLUB PROFILE FRAME", kind: "trophy" }],
  );
  assert.equal(model.kind, "cabinet");
  assert.equal(model.hero.value, "42");
  assert.equal(model.rows.length, 2);
  assert.equal(model.rows[0].name, "FIRST WIN");
  assert.deepEqual(Object.keys(model).sort(), [...data._test.MODEL_KEYS].sort());
});

test("fromDaily returns a frozen JSON-safe model with only the card schema", () => {
  const data = load();
  const model = data.fromDaily(
    { day: "2026-10-17", trackId: "spa", trackName: "Spa\u0000-Francorchamps", weather: "wet", tod: "dusk" },
    { best: 81.345, secret: "drop me" },
    "gold",
    4,
    { link: "https://example.test/#share=APXD1.x", displayName: "  DRIVER 7\u0007  " },
  );
  assert.deepEqual(Object.keys(model), Array.from(data._test.MODEL_KEYS));
  assert.equal(model.kind, "daily");
  assert.equal(model.trackName, "Spa-Francorchamps");
  assert.equal(model.hero.value, "1:21.345");
  assert.equal(model.hero.medal, "GOLD");
  assert.equal(model.hero.streak, 4);
  assert.equal(model.display.name, "DRIVER 7", "C0 controls are stripped, not replaced with spaces");
  assert.equal(model.secret, undefined);
  assert.ok(Object.isFrozen(model) && Object.isFrozen(model.hero) && Object.isFrozen(model.display));
  assert.deepEqual(JSON.parse(JSON.stringify(model)), JSON.parse(JSON.stringify(model)));
});

test("fromDaily titles an Evening Run plan EVENING RUN, the Daily DAILY CHALLENGE (#8664)", () => {
  const data = load();
  const plan = { day: "2026-12-04", trackId: "monza", trackName: "Monza", weather: "dry", tod: "night" };
  assert.equal(data.fromDaily({ ...plan, evening: true }, { best: 80 }, null, 0).title, "EVENING RUN");
  assert.equal(data.fromDaily(plan, { best: 80 }, null, 0).title, "DAILY CHALLENGE");
});

test("fromDaily keeps a weekly plan's ISO week and titles it WEEKLY CHALLENGE (#11549)", () => {
  const data = load();
  const model = data.fromDaily({ day: "2026-W50", variant: "weekly", trackId: "monza", trackName: "Monza", weather: "dry", tod: "day" }, { best: 80 }, null, 0);
  assert.equal(model.title, "WEEKLY CHALLENGE");
  assert.equal(model.dayKey, "2026-W50");
  assert.equal(model.subtitle.split(" · ")[0], "2026-W50");
  assert.equal(data.fromDaily({ day: "2026-W50", weekly: true, trackId: "monza" }, {}, null, 0).title, "WEEKLY CHALLENGE");
});

test("fromDaily defaults to anonymous DRIVER and rejects dishonest values", () => {
  const data = load();
  const model = data.fromDaily(
    { day: "bad", trackId: "x".repeat(100), trackName: "FORMULA 1", weather: "rain", tod: "night" },
    { best: -1 },
    "platinum",
    -5,
  );
  assert.equal(model.dayKey, null);
  assert.equal(model.trackId.length, 48);
  assert.equal(model.hero.value, "NO LAP");
  assert.equal(model.hero.medal, null);
  assert.equal(model.hero.streak, null);
  assert.equal(model.display.name, "DRIVER");
  assert.doesNotMatch(JSON.stringify(model), /FORMULA 1/i);
});

// share hunt (#4638) item 2: share links are QR payloads — keep the URL intact and accept HTTPS.
test("fromDaily keeps share links intact (no trademark rewrite) and accepts HTTPS", () => {
  const data = load();
  const plan = { day: "2026-10-17", trackId: "spa", trackName: "Spa", weather: "wet", tod: "dusk" };
  const entry = { best: 81.345 };
  const rewritten = data.fromDaily(plan, entry, "gold", 1, {
    link: "https://example.test/formula1/daily?q=formula1",
  });
  assert.equal(rewritten.link, "https://example.test/formula1/daily?q=formula1");
  const https = data.fromDaily(plan, entry, "gold", 1, { link: "HTTPS://Example.TEST/card" });
  assert.equal(https.link, "HTTPS://Example.TEST/card");
  const host = data.fromDaily(plan, entry, "gold", 1, { link: "http://formula1.example.test/x" });
  assert.equal(host.link, "http://formula1.example.test/x");
  assert.equal(data.fromDaily(plan, entry, "gold", 1, { link: "javascript:alert(1)" }).link, null);
  assert.equal(data.fromDaily(plan, entry, "gold", 1, { link: "ftp://example.test/x" }).link, null);
  // #11947 C2: a link past the 512 QR cap is dropped, not cut into a broken URL.
  const long = "https://example.test/#share=" + "A".repeat(600 - 28);
  assert.equal(long.length, 600);
  assert.equal(data.fromDaily(plan, entry, "gold", 1, { link: long }).link, null);
  const edge = "https://example.test/#share=" + "A".repeat(512 - 28);
  assert.equal(data.fromDaily(plan, entry, "gold", 1, { link: edge }).link, edge, "exactly 512 still fits");
  // Titles still rewrite the mark; only the link path is exempt.
  assert.equal(data.fromDaily({ ...plan, trackName: "FORMULA 1" }, entry, "gold", 1, {}).trackName, "GRAND PRIX");
});

const car = (code, extra) => Object.assign({ code, name: code + " Driver", driverId: code.toLowerCase(),
  team: { name: "Team " + code, color: [1, 0, 0] } }, extra);
const plain = (v) => JSON.parse(JSON.stringify(v));
const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

test("fromRace keeps the classified podium and adds the player's row from outside it", () => {
  const data = load();
  const order = ["AAA", "BBB", "CCC", "DDD", "EEE", "YOU"].map((c) => car(c, { isPlayer: c === "YOU" }));
  const model = data.fromRace(order, { points: POINTS, trackId: "spa", trackName: "Spa", fastestLap: "bbb",
    color: () => "rgb(255,0,0)", title: "Formula 1 race" });
  assert.deepEqual(Object.keys(model), Array.from(data._test.MODEL_KEYS));
  assert.equal(model.kind, "race");
  assert.deepEqual(plain(model.rows.map((r) => [r.pos, r.code, r.value, r.you])),
    [[1, "AAA", "+25 PTS", false], [2, "BBB", "+19 PTS", false], [3, "CCC", "+15 PTS", false], [6, "YOU", "+8 PTS", true]]);
  assert.equal(model.rows[0].teamColor, "rgb(255,0,0)");
  assert.match(model.subtitle, /FASTEST LAP BBB/);
  assert.doesNotMatch(JSON.stringify(model), /FORMULA\s*1/i);
  assert.ok(Object.isFrozen(model.rows) && Object.isFrozen(model.rows[0]));
});

test("a late retirement keeps its classified podium place and points on the exported card", () => {
  const ctx = vm.createContext({});
  const raceFile = absSrc("js/race/race-control.js");
  vm.runInContext(fs.readFileSync(raceFile, "utf8"), ctx, { filename: absSrc("js/race/race-control.js") });
  const control = vm.runInContext("RaceControl", ctx);
  const winner = car("WIN", { lap: 11, finished: true });
  const near = car("TWO", { lap: 10, retired: true, dnf: "engine" });
  const early = car("YOU", { lap: 4, retired: true, dnf: "engine", isPlayer: true });
  const order = control.classify([winner, near, early], [winner], [], [near, early]);
  const data = load();
  const model = data.fromRace(order, { points: POINTS, fastestLap: near.driverId });
  assert.deepEqual(plain(model.rows.map((r) => [r.pos, r.code, r.value])), [
    [1, "WIN", "+25 PTS"], [2, "TWO", "DNF · +18 PTS"], [3, "YOU", "DNF"],
  ]);
  assert.equal(data.fromRace(order).rows[1].value, "DNF");
});

test("a LAST OUT elimination exports as the place it earned, a real retirement still reads DNF (#14562)", () => {
  const data = load();
  const order = [car("WIN"), car("YOU", { isPlayer: true, retired: true, dnf: "eliminated", classified: true }),
    car("CCC", { retired: true, dnf: "engine", classified: true })];
  // The sheet passes its own dnfOf; without one the card reads the car.
  for (const dnfOf of [undefined, (c) => c.retired ? c.dnf : null]) {
    assert.deepEqual(plain(data.fromRace(order, { dnfOf, points: POINTS, fastestLap: "you" }).rows.map((r) => [r.pos, r.code, r.value])),
      [[1, "WIN", "+25 PTS"], [2, "YOU", "+18 PTS"], [3, "CCC", "DNF · +15 PTS"]]);
    assert.deepEqual(plain(data.fromRace(order, { dnfOf }).rows.map((r) => r.value)), ["", "", "DNF"]);
  }
});

test("fromRace drops a DNF/DSQ car from the podium and labels an out player row", () => {
  const data = load();
  const order = [car("AAA"), car("BBB", { dsq: "one dry compound" }), car("CCC"), car("DDD"),
    car("YOU", { isPlayer: true, retired: true, dnf: "engine" })];
  const dnfOf = (c) => c.retired ? c.dnf : c.dsq ? "DSQ — " + c.dsq : null;
  const model = data.fromRace(order, { dnfOf, points: POINTS, color: () => "javascript:alert(1)" });
  assert.deepEqual(plain(model.rows.map((r) => [r.pos, r.code, r.value])), [[1, "AAA", "+25 PTS"], [3, "CCC", "+15 PTS"], [5, "YOU", "DNF"]]);
  assert.equal(model.rows[0].teamColor, null, "only hex or rgb() colours reach the canvas");
  const dsq = data.fromRace([car("YOU", { isPlayer: true, dsq: "x" })], { dnfOf });
  assert.equal(dsq.rows[0].value, "DSQ");
  const nc = data.fromRace([car("AAA"), car("YOU", { isPlayer: true, classified: false })]);
  assert.equal(nc.rows.at(-1).value, "NC");
  assert.equal(data.fromRace(null).rows.length, 0);
});

test("fromSeason clamps to ten rows and keeps a lower-ranked player as the tenth", () => {
  const data = load();
  const standings = Array.from({ length: 14 }, (_, i) => ({ code: "D" + i, name: "Driver " + i,
    teamColor: "#123456", value: (200 - i * 10) + " pts", you: i === 12 }));
  const model = data.fromSeason(standings, { round: 6, rounds: 24 });
  assert.equal(model.rows.length, data._test.MAX_ROWS);
  assert.equal(model.rows[9].code, "D12");
  assert.equal(model.rows[9].pos, 13);
  assert.equal(model.rows[9].you, true);
  assert.equal(model.rows[0].value, "200 PTS");
  assert.equal(model.subtitle, "AFTER ROUND 6 / 24");
  const top = data.fromSeason(standings.map((r, i) => ({ ...r, you: i === 2 })), { round: 24, rounds: 24 });
  assert.equal(top.rows[9].code, "D9");
  assert.equal(top.title, "FINAL CHAMPIONSHIP");
});

test("fromSeason names the sprint and its round while the Grand Prix is still to come (#15380)", () => {
  const data = load(), rows = [{ code: "AAA", value: "8 pts" }];
  assert.equal(data.fromSeason(rows, { round: 0, rounds: 24, sprint: true }).subtitle, "AFTER THE SPRINT, ROUND 1 / 24");
  assert.equal(data.fromSeason(rows, { round: 6, rounds: 24, sprint: false }).subtitle, "AFTER ROUND 6 / 24");
});

function loadCareer() {
  const stored = new Map();
  const ctx = vm.createContext({
    Math, JSON, Object, Array, String, Number, Date, isNaN, isFinite, console,
    GameStore: { CAREER_V: 3, store: { get: (k, d) => (stored.has(k) ? stored.get(k) : d), set: (k, v) => stored.set(k, v) },
      seasonDriverId: (teamId, i) => teamId + ":" + i, migrateCareer: (c) => c },
    Teams: { POINTS, isReal: (t) => !!t && !t.custom && !t.legends,
      LIST: [{ id: "custom", tier: 2, custom: true, color: 0xff2222, drivers: [{ name: "You", code: "YOU", num: 99 }] },
        { id: "haas", tier: 4, color: 0xffffff, drivers: [{ name: "A", code: "AAA", num: 1 }, { name: "B", code: "BBB", num: 2 }] }] },
    Parts: { getFactorySetup: () => ({}), getCost: () => 1000, CATALOG: [] },
    Tracks: { LIST: [], SEASON: [] },
    DriverRatings: { get: (code) => ({ code, pace: 80, craft: 75, awareness: 75, consistency: 75, experience: 50 }),
      overall: () => 80, AXES: ["pace", "craft", "awareness", "consistency", "experience"] },
  });
  seedLog(ctx);
  seedHash32(ctx);
  seedSaveMigrate(ctx);
  for (const file of ["js/core/mat4.js", "js/career/career-market.js", "js/career/career.js", "js/career/season-cal.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
  }
  return vm.runInContext("Career", ctx);
}

test("fromCareerYear reads a real rollover() history entry", () => {
  const Career = loadCareer();
  Career.start({ flavour: "driver", teamId: "haas", seed: 5, seat: 0, slot: 0 });
  Career.engage(true);
  const c = Career.data();
  c.season.pts["haas:0"] = 120;
  c.season.teamPts = { haas: 140 };
  c.results.push({ p: 1 }, { p: 3 }, { p: 7 });
  c.season.round = 24;
  Career.rollover();
  const entry = c.history.at(-1);
  const model = load().fromCareerYear(entry, { teamName: "Haas", teamColor: "rgb(255,255,255)" });
  assert.equal(model.kind, "career");
  assert.equal(model.title, "CAREER · SEASON " + entry.year);
  assert.equal(model.trackName, "HAAS");
  assert.equal(model.hero.value, "P" + entry.pos + " · " + entry.pts + " PTS");
  assert.deepEqual(plain(model.rows.map((r) => r.name)), ["WORLD CHAMPION", "CONSTRUCTORS", "WINS / PODIUMS"]);
  assert.equal(model.rows[2].value, "1 / 2");
  assert.equal(model.rows[1].value, "P" + entry.cPos + " · " + entry.cPts + " PTS");
  assert.equal(model.subtitle, entry.pos === 1 ? "WORLD CHAMPION" : "");
  const empty = load().fromCareerYear(null);
  assert.equal(empty.hero.value, "—");
  assert.equal(empty.display.name, "DRIVER");
});

// A synthetic lap: 5 km at a speed that dips through two corners, sampled at 10 Hz.
function ghostLap(scale, tail) {
  const t = [], s = [], x = [];
  let at = 0, dist = 0;
  while (dist < 5000) {
    t.push(+at.toFixed(3)); s.push(+dist.toFixed(2)); x.push(0);
    const v = (70 - 35 * Math.exp(-(((dist - 1500) / 200) ** 2)) - 30 * Math.exp(-(((dist - 3800) / 150) ** 2))) / scale;
    dist += v * 0.1; at += 0.1;
  }
  return { time: +(at + (tail || 0)).toFixed(3), t, s, x };
}

test("fromGhost resamples to <= 120 points and ends on the exact finish delta", () => {
  const data = load();
  const a = ghostLap(1), b = ghostLap(1.01, 0.0004);
  const model = data.fromGhost(a, b, { trackId: "spa", trackName: "Spa", link: "https://example.test/#share=APXC1.l.spa~-~81345", rivalName: "rival" });
  assert.deepEqual(Object.keys(model), Array.from(data._test.MODEL_KEYS));
  assert.equal(model.kind, "ghost");
  assert.equal(model.title, "LAP VS RIVAL");
  const c = model.chart;
  assert.ok(c.s.length <= data._test.CHART_POINTS && c.s.length >= 100);
  assert.equal(c.a.length, c.s.length); assert.equal(c.b.length, c.s.length); assert.equal(c.d.length, c.s.length);
  assert.equal(c.s[0], 0); assert.equal(c.s.at(-1), 1);
  assert.ok(c.s.every((v, i) => i === 0 || v > c.s[i - 1]), "distance is monotonic");
  assert.ok(Math.abs(c.d.at(-1) - (a.time - b.time)) <= 0.001, "finish delta = a.time - b.time within 1 ms");
  assert.ok(c.d[Math.floor(c.d.length / 2)] < 0, "the faster lap is ahead mid-lap");
  assert.ok(Math.min(...c.a) < 140 && Math.max(...c.a) > 240, "speed is ds/dt in km/h (35 → 70 m/s) and shows the corners");
  assert.match(model.hero.value, /^−\d\.\d{3}$/);
  assert.deepEqual(plain(model.rows.map((r) => [r.name, r.value])), [["YOU", data.lapTime(a.time)], ["RIVAL", data.lapTime(b.time)]]);
  assert.ok(Object.isFrozen(c) && Object.isFrozen(c.a));
});

// #7923 row 4. Recorded on tip 5f486952 before lapTime called ShareCode.clock.
// 0, NaN and -1 stay NO LAP (clock itself would format them). 59.9996 rounds to the next minute.
test("lapTime keeps the NO LAP guard and the clock formula (#7923)", () => {
  const ctx = boot();
  const data = vm.runInContext("ShareCardData", ctx);
  const ShareCode = vm.runInContext("ShareCode", ctx);
  const table = [
    [0, "NO LAP"],
    [NaN, "NO LAP"],
    [-1, "NO LAP"],
    [23.456, "0:23.456"],
    [59.9996, "1:00.000"],
    [90.4, "1:30.400"],
  ];
  for (const [value, want] of table) {
    assert.equal(data.lapTime(value), want, String(value));
    if (want !== "NO LAP") assert.equal(data.lapTime(value), ShareCode.clock(value), String(value));
  }
  assert.equal(ShareCode.clock(0), "0:00.000", "the guard stays in lapTime; clock itself formats a zero");
});

// #7923 row 7. Two samples, queried at the midpoint. span > 1e-6 blends every one of
// 0.05, 0.1 and 0.2. Ghost.timeAt holds 0.05 and 0.1 (sample span 0.1) and blends 0.2.
// That 1e-6 gate is a chart time axis, not the ghost sample gate: do not unify them.
test("timeAt blends a two-point span above 1e-6, including spans the ghost holds (#7923)", () => {
  const data = load();
  const at = (span) => data.timeAt({ s: [0, span], t: [0, 10] }, span / 2);
  // 0.05 and 0.1 blend here. Ghost.timeAt holds both (sample span 0.1) and blends only 0.2.
  assert.deepEqual([0.05, 0.1, 0.2].map(at), [5, 5, 5]);
  assert.equal(at(1e-7), 0, "a span of 1e-7 is not a time-axis blend");
});

test("fromGhost alone draws one trace; a broken lap yields no chart", () => {
  const data = load();
  const solo = data.fromGhost(ghostLap(1), null, {});
  assert.equal(solo.title, "PERSONAL BEST LAP");
  assert.equal(solo.chart.b, null); assert.equal(solo.chart.d, null);
  assert.equal(solo.hero.value, data.lapTime(ghostLap(1).time));
  const broken = data.fromGhost({ time: 80, t: [0, 2, 1], s: [0, 1, 2] }, null, {});
  assert.equal(broken.chart, null);
  assert.equal(broken.rows.length, 0);
  assert.equal(broken.hero.value, "NO LAP");
  assert.doesNotMatch(JSON.stringify(data.fromGhost(ghostLap(1), null, { trackName: "Formula 1 GP" })), /FORMULA\s*1/i);
});

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/;
const CTRL_OR_BIDI = /[\u0000-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

test("text strips control and bidi characters from card copy (#16310)", () => {
  const data = load();
  const plan = { day: "2026-12-18", trackId: "monza", trackName: "Mon\u202Eza\u0007", weather: "dry", tod: "day" };
  const model = data.fromDaily(plan, { best: 90 }, null, 0, { displayName: "\u200B\u202EA\u0007L" });
  assert.ok(!CTRL_OR_BIDI.test(model.trackName));
  assert.ok(!CTRL_OR_BIDI.test(model.display.name));
  assert.equal(model.trackName, "Monza");
  assert.equal(model.display.name, "AL");
});

test("text trim keeps a trailing emoji whole at the track-name cap (#13507 m2)", () => {
  const data = load();
  const emoji = "\u{1F3C1}"; // 🏁 (one code point; two UTF-16 units)
  const raw = "X".repeat(71) + emoji;
  const model = data.fromDaily({ day: "2026-12-18", trackId: "t", trackName: raw }, { best: 90 }, null, 0, {});
  assert.equal(Array.from(model.trackName).length, 72);
  assert.ok(model.trackName.endsWith(emoji));
  assert.doesNotMatch(model.trackName, LONE_SURROGATE);
});

test("fromGhost with no valid own lap is a solo LAP card, never VS/DELTA (#10657 S1)", () => {
  const data = load();
  const model = data.fromGhost({ time: 80, t: [0, 2, 1], s: [0, 1, 2] }, ghostLap(1), { rivalName: "rival" });
  assert.equal(model.title, "PERSONAL BEST LAP");
  assert.equal(model.hero.label, "LAP");
  assert.equal(model.chart, null, "no ghost trace or delta series");
  assert.equal(model.rows.length, 0, "no rival row without an own lap");
});
