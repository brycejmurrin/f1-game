/* CareerExperience / ResultsStory: real save and canonical verdict presentation.
 * No browser: validates source-of-truth gates and retirement/points edge cases. */
import test from "node:test";
import { absSrc } from "../helpers/abs-src.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { realCareer } from "../helpers/real-career.mjs";

function boot(extra = {}) {
  const dom = makeDom(), ctx = vm.createContext({ document: dom.document, Teams: { ink: (t) => t && t.color }, ...extra });
  for (const path of ["js/ui/dom.js", "js/career/experience.js", "js/ui/results-story.js"])
    vm.runInContext(fs.readFileSync(new URL("../../" + path, import.meta.url), "utf8"), ctx);
  return { career: vm.runInContext("CareerExperience", ctx), story: vm.runInContext("ResultsStory", ctx), dom };
}
const plain = (v) => JSON.parse(JSON.stringify(v));

// Career.scored is exercised for real in career-backup.test.mjs; the stubs below only need its shape.
const SCORED = (c) => (c.classified != null ? !!c.classified : !c.retired);

// objectiveMet calls cleanRace and ahead, which live beside it in career.js.
function predicateSrc(src) {
  const line = (decl) => {
    const i = src.indexOf(decl);
    if (i < 0) throw new Error("missing " + decl);
    return src.slice(i, src.indexOf("\n", i));
  };
  return line("const scored = ") + "\n" + line("const cleanRace = ") + "\n" + line("const ahead = ");
}

// Career.objectiveMet lives in the LAZY_CAREER module (career-objectives.js, #9277 m2); career.js hands it its own
// scored / cleanRace / ahead, so build it the same way from career.js's predicate lines.
function objectiveMetOf(careerSrc) {
  const ctx = vm.createContext({ M4: { clamp: (v, a, b) => Math.min(b, Math.max(a, v)) } });
  const src = fs.readFileSync(new URL("../../js/career/career-objectives.js", import.meta.url), "utf8");
  vm.runInContext(src + "\n;globalThis.CareerObjectives = CareerObjectives;", ctx, { filename: absSrc("js/career/career-objectives.js") });
  const preds = vm.runInContext(predicateSrc(careerSrc) + "\n({ scored, cleanRace, ahead })", ctx);
  return ctx.CareerObjectives.create(preds).objectiveMet;
}

test("career garage decoration is gated by live flow, not a loaded save", () => {
  let live = false;
  const c = { team: "custom", seat: 0, year: 2027, season: { pts: { "custom:0": 18 } },
    results: [{ p: 1 }, { p: 3 }, { p: 0 }], history: [{ wins: 2, podiums: 4, pos: 1, cPos: 1 }] };
  const { career } = boot({ Career: { ...realCareer().Career, inCareer: () => live, data: () => c,
    state: () => ({ facility: 2, facilityDiscount: 0.1 }), FACILITY_MAX: 10 } });
  assert.deepEqual(plain(career.garageMetadata()), { active: false });
  live = true;
  assert.deepEqual(plain(career.garageMetadata()), { active: true, teamId: "custom", year: 2027,
    facility: 2, facilityMax: 10, discount: 0.1, points: 18,
    wins: 3, podiums: 6, titles: 1, teamTitles: 1, seasons: 2 });
});

test("calendar stories map saved zero-based round results without inventing missing results", () => {
  const { career } = boot(), tracks = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
  const c = { season: { round: 2 }, results: [{ r: 0, p: 4, pts: 12 }] };
  const rows = plain(career.calendar(c, tracks));
  assert.deepEqual(rows.map((r) => r.state), ["complete", "complete", "next", "future"]);
  assert.deepEqual(rows[0].result, { r: 0, p: 4, pts: 12 });
  assert.equal(rows[1].result, null);
  assert.equal(rows[2].round, 3);
  c.season.round = 4;
  assert.ok(career.calendar(c, tracks).every((r) => r.state === "complete"));
});

test("result story uses canonical retirement verdict and preserves supplied classification order", () => {
  const { story } = boot();
  const cars = [{ driverId: "a", isPlayer: true, retired: true, code: "AAA" },
    { driverId: "b", code: "BBB" }, { driverId: "c", code: "CCC" }];
  const data = story.summary(cars, { dnfOf: () => null, points: [25, 18, 15], fastestLap: "a" });
  assert.equal(data.player.points, 26, "host timed a car which this guest locally retired");
  assert.equal(data.player.out, null);
  assert.deepEqual(plain(data.podium).map((p) => p.car.code), ["AAA", "BBB", "CCC"]);
});

test("classified retirement gets paid points and keeps its podium place", () => {
  const { story } = boot();
  const cars = [{ driverId: "a" }, { driverId: "b", isPlayer: true, retired: true, classified: true }];
  const data = story.summary(cars, { dnfOf: (c) => c.retired ? "engine" : null, points: [25, 18], fastestLap: "a" });
  assert.equal(data.player.points, 18);
  assert.equal(story.summary(cars, { dnfOf: (c) => c.retired ? "engine" : null,
    points: [25, 18], fastestLap: "b" }).player.points, 18, "retired fastest car receives no fastest-lap bonus");
  assert.deepEqual(plain(data.podium).map((p) => p.pos), [1, 2]);
  cars[1].dsq = "compound";
  assert.equal(story.summary(cars, { dnfOf: (c) => c.dsq ? "DSQ" : null, points: [25, 18] }).player.points, 0);
});

test("a watched replay never congratulates the followed car as the player, and duels have no podium", () => {
  const { story } = boot();
  const cars = [1, 2, 3].map((n) => ({ code: "C" + n, name: "Driver " + n, isPlayer: n === 2 }));
  const node = story.render({}, cars, { watched: true, points: [25, 18, 15] });
  assert.equal(node.children[0].children[0].textContent, "At the chequered flag");
  const duel = story.render({}, cars, { duel: true, points: [25, 18, 15] });
  assert.equal(duel.children.length, 1);
});

test("armed unscored practice reports its finish without earned points, podium or stale career settlement", () => {
  const { story } = boot();
  const cars = [1, 2, 3].map((n) => ({ driverId: "c" + n, code: "C" + n, isPlayer: n === 1 }));
  const options = { points: [25, 18, 15], fastestLap: "c1" };
  const G = { practice: true, careerSettlement: { obj: { done: true } } };
  const node = story.render(G, cars, options);
  assert.equal(node.getAttribute("aria-label"), "Practice session result");
  assert.equal(node.children[0].children[0].textContent, "Practice complete");
  assert.equal(node.children[0].children[1].textContent, "Unscored session · P1");
  assert.equal(node.children[0].children.length, 2, "no stale objective award from an earlier career result");
  assert.equal(node.children.length, 1, "no scored podium presentation");
  cars[0].retired = true; cars[0].dnf = "engine";
  assert.equal(story.render(G, cars, options).children[0].children[1].textContent, "Unscored session · engine");
  cars[0].retired = false;
  const scored = story.render({ practice: false }, cars, options);
  assert.equal(scored.children[0].children[0].textContent, "Race winner");
  assert.equal(scored.children[0].children[1].textContent, "P1 · 26 points", "real scored result keeps its actual points");
  assert.equal(scored.children.length, 2);
});

test("totals read the cumulative tally, so a trimmed history archive does not cap the record", () => {
  const career = realCareer();
  const c = { results: [{ p: 1 }], history: [{ wins: 1, podiums: 1, pos: 1, cPos: 1 }],
    tally: { seasons: 14, wins: 20, podiums: 31, titles: 13, cTitles: 6, pts: 9000 } };
  assert.deepEqual(plain(career.totals(c)), { wins: 21, podiums: 32, titles: 13, teamTitles: 6, seasons: 15 });
});

// Recorded 2026-12-06 on tip c3f7fa75, before totals fell back through Career.tallyOf.
// (a) history {wins: NaN}, no tally. (b) a tally plus one race-result win. (c) a tally and no results.
const TOTALS_TALLY = { seasons: 14, wins: 20, podiums: 31, titles: 13, cTitles: 6, pts: 9000 };
const TOTALS_PINS = [
  [{ history: [{ wins: NaN }] }, { wins: 0, podiums: 0, titles: 0, teamTitles: 0, seasons: 2 }],
  [{ tally: TOTALS_TALLY, results: [{ p: 1 }], history: [{ wins: 1, podiums: 1, pos: 1 }] },
    { wins: 21, podiums: 32, titles: 13, teamTitles: 6, seasons: 15 }],
  [{ tally: TOTALS_TALLY, results: [], history: [{ wins: 9, podiums: 9, pos: 2 }] },
    { wins: 20, podiums: 31, titles: 13, teamTitles: 6, seasons: 15 }],
];

test("totals pins stay on today's outputs", () => {
  const { totals } = realCareer();
  for (const [input, expected] of TOTALS_PINS) assert.deepEqual(plain(totals(input)), expected);
});

test("the pause card's career brief reads Career.objectiveMet on settleRound's ctx, live", async () => {
  const careerSrc = fs.readFileSync(new URL("../../js/career/career.js", import.meta.url), "utf8");
  const objectiveMet = objectiveMetOf(careerSrc);
  // objectiveStatus reads it off the façade and says nothing without it.
  assert.match(careerSrc, /objectiveLabel, objectiveMet, prizeFor, settleRound/, "Career exports objectiveMet");
  let live = true, obj = { type: "finish", value: 6 };
  const c = { team: "haas", season: { round: 3 } };
  const labels = { finish: (v) => `Finish P${v} or better`, beatMate: () => "Finish ahead of your team-mate",
    clean: () => "Clean race — no track limits, no penalty", points: () => "Score championship points",
    outQualMate: () => "Out-qualify your team-mate" };
  const { career } = boot({ Teams: { ink: (t) => t && t.color, POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1] }, Career: { scored: SCORED, inCareer: () => live, data: () => c,
    objectiveFor: (r) => (r === 3 ? obj : null), objectiveLabel: (o) => labels[o.type](o.value), objectiveMet } });
  const haas = { id: "haas" }, other = { id: "ferrari" };
  const field = Array.from({ length: 10 }, (_, i) => ({ team: i === 2 ? haas : other, gridPos: i + 1 }));
  const p = { team: haas, gridPos: 4 }, mate = field[2];
  const G = { player: p, session: "race", cars: [p, ...field], ranked: [...field.slice(0, 7), p, ...field.slice(7)] };
  assert.equal(career.objectiveStatus(G), "OBJECTIVE · TARGET P6 · NOW P8");
  G.ranked = [field[0], p, ...field.slice(1)];
  assert.equal(career.objectiveStatus(G), "OBJECTIVE · TARGET P6 · NOW P2 ✓");
  obj = { type: "points", value: 1 };
  assert.match(career.objectiveStatus(G), /CHAMPIONSHIP POINTS · ON TARGET$/, "P2 scores");
  obj = { type: "beatMate", value: 0 };
  assert.equal(career.objectiveStatus(G), "OBJECTIVE · FINISH AHEAD OF YOUR TEAM-MATE · ON TARGET");
  G.ranked = [mate, ...field.filter((f) => f !== mate), p];
  assert.equal(career.objectiveStatus(G), "OBJECTIVE · FINISH AHEAD OF YOUR TEAM-MATE · NOT YET");
  // The settlement's own verdict on the same ctx agrees.
  assert.equal(objectiveMet(obj, { pos: 11, pts: 0, player: p, mate, matePos: 1 }), false);
  obj = { type: "points", value: 1 };
  assert.match(career.objectiveStatus(G), /NOT YET$/, "P11 scores nothing");
  obj = { type: "clean", value: 0 };
  assert.match(career.objectiveStatus(G), /CLEAN SO FAR$/);
  p.cuts = 1;
  assert.match(career.objectiveStatus(G), /· MISSED$/, "a track-limits strike spends a clean brief for good");
  obj = { type: "outQualMate", value: 0 };
  assert.match(career.objectiveStatus(G), /· MISSED$/, "grid P4 behind the mate's P3");
  G.session = "quali";
  assert.equal(career.objectiveStatus(G), "OBJECTIVE · OUT-QUALIFY YOUR TEAM-MATE", "quali reads the brief alone");
  G.session = "race"; G.timeTrial = true;
  assert.equal(career.objectiveStatus(G), "", "never on a time trial");
  G.timeTrial = false; live = false;
  assert.equal(career.objectiveStatus(G), "", "a loaded save that is not being raced shows nothing");
});

test("#16090: a points brief reads ON TARGET from lap 1, never the shortened-race table", () => {
  // What the real pair answers on lap 1 of a live race: a run under two laps, which pays nothing.
  const { career } = boot({
    Teams: { ink: (t) => t && t.color, POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1] },
    RaceControl: { shortRun: () => ({ laps: 0, of: 20 }) },
    SeasonCal: { payTable: (table, _scoring, run) => (run ? [] : table) },
    Career: { scored: SCORED, inCareer: () => true, data: () => ({ team: "haas", season: { round: 1 } }),
      objectiveFor: () => ({ type: "points", value: 1 }), objectiveLabel: () => "Score championship points", objectiveMet: (_o, ctx) => ctx.pts > 0 },
  });
  const p = { team: { id: "haas" }, lap: 1 };
  const field = Array.from({ length: 11 }, () => ({ team: { id: "ferrari" }, lap: 1 }));
  const G = { player: p, session: "race", lapsTarget: 20, cars: [p, ...field], ranked: [p, ...field] };
  assert.equal(career.objectiveStatus(G), "OBJECTIVE · SCORE CHAMPIONSHIP POINTS · ON TARGET");
  G.ranked = [...field, p];
  assert.equal(career.objectiveStatus(G), "OBJECTIVE · SCORE CHAMPIONSHIP POINTS · NOT YET", "P12 is out of the points");
});

test("pause-card brief keeps a retired team-mate in order (not last-by-absence)", async () => {
  const careerSrc = fs.readFileSync(new URL("../../js/career/career.js", import.meta.url), "utf8");
  const objectiveMet = objectiveMetOf(careerSrc);
  const c = { team: "haas", season: { round: 1 } };
  const { career } = boot({
    Teams: { ink: (t) => t && t.color, POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1] },
    Career: {
      scored: SCORED, inCareer: () => true, data: () => c,
      objectiveFor: () => ({ type: "beatMate", value: 0 }),
      objectiveLabel: () => "Finish ahead of your team-mate",
      objectiveMet,
    },
  });
  const haas = { id: "haas" }, other = { id: "ferrari" };
  const p = { team: haas, prog: 900, lap: 10 };
  const mate = { team: haas, retired: true, prog: 800, lap: 9 };
  const leaders = Array.from({ length: 3 }, (_, i) => ({ team: other, prog: 1200 - i, lap: 11 }));
  // game.js drops retirements from G.ranked — mate is only in G.cars.
  const G = { player: p, session: "race", cars: [...leaders, p, mate], ranked: [...leaders, p] };
  assert.equal(career.objectiveStatus(G),
    "OBJECTIVE · FINISH AHEAD OF YOUR TEAM-MATE · ON TARGET",
    "player ahead of a retired mate by progress stays ON TARGET");
  // Swap progress so the mate retired while ahead — must NOT flip ON TARGET
  // just because ranked omitted them (old bug: matePos = ranked.length + 1).
  mate.prog = 950;
  assert.equal(career.objectiveStatus(G),
    "OBJECTIVE · FINISH AHEAD OF YOUR TEAM-MATE · NOT YET",
    "a mate who retired ahead stays ahead of the player in the live order");
  // Classified DNF still scores (settleRound's scored gate).
  const pointsCareer = boot({
    Teams: { ink: (t) => t && t.color, POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1] },
    Career: {
      scored: SCORED, inCareer: () => true, data: () => c,
      objectiveFor: () => ({ type: "points", value: 1 }),
      objectiveLabel: () => "Score championship points",
      objectiveMet,
    },
  }).career;
  p.retired = true; p.classified = true; p.prog = 700;
  G.ranked = leaders.slice();
  G.cars = [...leaders, p, mate];
  assert.match(pointsCareer.objectiveStatus(G), /ON TARGET$/,
    "classified retirement keeps championship points on the pause card");
});

test("the season story's Contract tile is a driver's: MY TEAM has no contract to run down", () => {
  const text = (n) => (n.textContent || "") + Array.from(n.children || []).map(text).join(" ");
  const story = (flavour) => {
    const { career, dom } = boot({
      Career: { calendar: () => [{ id: "monza", name: "MONZA" }], goalLabel: () => "Finish P10" },
      Tracks: { SEASON: [] }, Teams: { ink: (t) => t && t.color, LIST: [] },
    });
    const panes = {};
    for (const id of ["cr-left", "cr-right", "cr-header"]) panes[id] = dom.document.createElement("div");
    const G = { $: (id) => panes[id] || null, cssCol: () => "#000" };
    const c = { flavour, year: 2026, season: { round: 0 }, results: [],
      deal: { goal: { type: "champPos", value: 10 }, left: 1, years: 1 } };
    career.mount(G, c, {}, null);
    return text(panes["cr-right"]);
  };
  assert.equal(/1 season remaining/.test(story("driver")), true, "a driver sees the contract tile");
  assert.equal(/season remaining|Contract/.test(story("myteam")), false, "an owner does not");
});

test("#10290 C8: an empty or partial tally gives finite totals, never NaN", () => {
  const career = realCareer();
  assert.deepEqual(plain(career.totals({ tally: {}, results: [{ p: 1 }] })),
    { wins: 1, podiums: 1, titles: 0, teamTitles: 0, seasons: 1 });
  const t = career.totals({ tally: { wins: "3", seasons: 2 }, results: [] });
  for (const v of Object.values(t)) assert.ok(Number.isFinite(v), JSON.stringify(t));
  assert.equal(t.seasons, 3);
  assert.equal(t.wins, 0, "a non-number tally field counts as 0");
});

test("#10998 G253: totals() on a capped career counts the closed seasons once", () => {
  const career = realCareer();
  // Rollover already counted the last season into the tally, then the cap ended the career.
  const capped = { ended: { reason: "cap", year: 2035 }, results: [],
    tally: { seasons: 10, wins: 3, podiums: 5, titles: 1, cTitles: 0, pts: 900 } };
  assert.equal(career.totals(capped).seasons, 10, "the cap's closed seasons, no phantom current one");
  // A mid-season retirement has races this season, which no rollover counted.
  const retired = { ended: { reason: "retired", year: 2030 }, results: [{ p: 4 }],
    tally: { seasons: 4, wins: 0, podiums: 0, titles: 0, cTitles: 0, pts: 100 } };
  assert.equal(career.totals(retired).seasons, 5);
});

// #14164 (#14011 N10): the next-race facts read as separate facts, and a future calendar tile reads
// "Upcoming", not "Ahead". The objective card's role/name (N19) is pinned beside the real hub render
// in career-cross-tab.test.mjs.
const HUB_TRACKS = [{ id: "melbourne", name: "Albert Park", country: "Australia", lengthKm: 5.3 },
  { id: "suzuka", name: "Suzuka", country: "Japan", lengthKm: 5.8 }, { id: "monza", name: "Monza", country: "Italy" }];
function hubBoot() {
  const { career, dom } = boot({ Career: { calendar: () => HUB_TRACKS, objectiveLabel: () => "Finish P6",
    objectiveLocked: () => false, goalLabel: () => "" }, Tracks: { SEASON: HUB_TRACKS } });
  return { career, dom, G: { $: dom.byId, cssCol: () => "#fff" } };
}
// mini-dom keeps textContent per node, so read a row as its children's text.
const rowText = (node) => node.children.map((n) => n.textContent).join("");

test("next-race facts are separated and the team is labelled (#14164)", () => {
  const { career, G } = hubBoot();
  const card = career.raceBrief(G, { team: "alpine", season: { round: 0 } }, { rounds: 3, obj: null }, { name: "Alpine", color: [0, 0, 1] });
  assert.equal(rowText(card.querySelector('[data-career-part="facts"]')), "5.3 km · Australia · Your team · Alpine");
  const bare = career.raceBrief(G, { team: "haas", season: { round: 2 } }, { rounds: 3, obj: null }, null);
  assert.equal(rowText(bare.querySelector('[data-career-part="facts"]')), "Italy · Your team · haas", "no leading separator");
});

test("a future calendar tile reads Upcoming, not Ahead (#14164)", () => {
  const { career, dom, G } = hubBoot();
  for (const id of ["cr-left", "cr-right", "cr-header"]) dom.document.body.appendChild(dom.byId(id));
  const c = { year: 2026, team: "alpine", flavour: "driver", season: { round: 1 }, results: [{ r: 0, p: 4, pts: 12 }] };
  career.mount(G, c, { rounds: 3 }, null);
  const last = (t) => t.children.at(-1).textContent;
  assert.deepEqual(dom.byId("cr-right").querySelector('[data-career-part="calendar"]').children.map(last),
    ["P4 · 12 pts", "NEXT RACE", "Upcoming"]);
});

test("championship rows speak the team; a history row prints it, so its swatch is hidden (#16659)", () => {
  const h = realCareer(), c = h.Career.data();
  c.season.pts = { "haas:0": 10, "ferrari:1": 25 };
  c.history = [{ year: 2025, team: "ferrari", pos: 3, cPos: 1, wins: 2, podiums: 5, pts: 200 }];
  h.ui.openHub();
  const read = (id) => h.dom.byId(id).querySelectorAll(".res-row").map((r) => {
    const sw = r.querySelector(".res-swatch");
    return [r.querySelector(".res-name").textContent, sw.getAttribute("role") || "", sw.getAttribute("aria-label") || "", sw.getAttribute("aria-hidden") || ""];
  });
  assert.deepEqual(read("cr-right").map((r) => r.slice(1)), [["img", "Scuderia Ferrari", ""], ["img", "Haas", ""]]);
  h.dom.byId("cr-left").querySelector("#cr-history").onclick();
  assert.deepEqual(read("ch-body"), [["2025 · Scuderia Ferrari", "", "", "true"]]);
});

// ── #16338: the career record on its screens (career picker, garage wall, Driver Rating, hub and history) ──
// Each row is laid over a fresh career; `record` is [seasons, wins, podiums, drivers' titles, constructors' titles].
const CLOSED = [{ year: 2024, team: "haas", pos: 1, cPos: 1, wins: 4, podiums: 9, pts: 300 },
  { year: 2025, team: "haas", pos: 3, cPos: 1, wins: 2, podiums: 5, pts: 200 }];
const FULL_TALLY = { seasons: 14, wins: 20, podiums: 31, titles: 13, cTitles: 6, pts: 9000 };
// P1, a classified DNF in P3, P0 (no place), P4, P2.
const ROWS = [1, 3, 0, 4, 2].map((p, r) => ({ r, p, pts: 0, dnf: r === 1 ? "engine" : null }));
const RECORDS = [
  ["a stored tally, trimmed history", { tally: FULL_TALLY, history: CLOSED, results: [] }, [15, 20, 31, 13, 6]],
  ["a stored tally, mid-season", { tally: FULL_TALLY, history: CLOSED, results: ROWS }, [15, 21, 34, 13, 6]],
  ["no tally", { tally: undefined, history: CLOSED, results: [] }, [3, 6, 14, 1, 2]],
  ["no tally, mid-season", { tally: undefined, history: CLOSED, results: ROWS }, [3, 7, 17, 1, 2]],
  ["a first season", { tally: undefined, history: [], results: ROWS }, [1, 1, 3, 0, 0]],
  ["ended at the cap", { tally: FULL_TALLY, history: CLOSED, results: [], ended: { reason: "cap", year: 2030 } }, [14, 20, 31, 13, 6]],
  ["retired mid-season", { tally: FULL_TALLY, history: CLOSED, results: ROWS, ended: { reason: "retired", year: 2030 } }, [15, 21, 34, 13, 6]],
];
const many = (n, one, more) => n + " " + (n === 1 ? one : more);

for (const [name, save, [seasons, wins, podiums, titles, cTitles]] of RECORDS) test(`#16338 career record: ${name}`, () => {
  const h = realCareer();
  Object.assign(h.Career.data(), plain(save));
  if (!save.tally) delete h.Career.data().tally;
  const c = h.Career.data();
  assert.deepEqual(plain(h.totals(c)), { wins, podiums, titles, teamTitles: cTitles, seasons }, "garage wall");
  const slot = h.Career.slots("driver").find((s) => s.live);
  assert.deepEqual([slot.seasons, slot.wins, slot.titles], [seasons, wins, titles], "career picker");
  const races = h.licence.collect(null, { career: c }).races;
  assert.deepEqual([races.wins, races.podiums, races.finishes], [wins, podiums, c.results.filter((r) => !r.dnf).length], "Driver Rating");
  h.ui.openHub();
  const line = h.dom.byId("cr-left").querySelector(".cr-record-line");
  if (save.ended) h.dom.byId("cr-go").onclick();   // an ended hub has no record line: GO opens the summary
  else {
    assert.equal(line.textContent, [many(seasons, "season", "seasons"), many(wins, "win", "wins"), many(podiums, "podium", "podiums"),
      ...(titles ? [many(titles, "title", "titles")] : [])].join(" · "), "career hub");
    h.dom.byId("cr-left").querySelector("#cr-history").onclick();
  }
  const rows = Object.fromEntries(h.dom.byId("ch-body").querySelectorAll(".cr-row")
    .map((r) => [r.querySelector(".cr-row-k").textContent, r.querySelector(".cr-row-v").textContent]));
  assert.deepEqual([parseInt(rows.Seasons, 10), rows.Wins, rows.Podiums, rows.Championships], [seasons, String(wins), String(podiums), `${titles} drivers' · ${cTitles} constructors'`], "career history");
  // Points and starts add this season to the same closed seasons; no tally here stores its starts, so they are an estimate.
  const closed = save.tally || { seasons: save.history.length, pts: save.history.reduce((n, x) => n + x.pts, 0) };
  const starts = closed.seasons * h.Career.roundsTotal() + c.results.length;
  assert.deepEqual([rows.Points, rows["Race starts"]], [closed.pts + " pts", (closed.seasons ? "about " : "") + starts], "history points and starts");
});
