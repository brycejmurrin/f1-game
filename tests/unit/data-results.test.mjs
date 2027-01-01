/* data-results.test.mjs — the RESULTS tab renders a session, not a race.
 *
 * The data hub could only ever show the LAST GRAND PRIX: Jolpica's
 * /last/results is the only thing the old tab called, so "how did FP2 at Monza
 * go" had no answer anywhere in the app. RESULTS reads OpenF1's session_result
 * instead, and that endpoint changes SHAPE with the session — `duration` and
 * `gap_to_leader` are scalars for practice, sprint and race and [Q1,Q2,Q3]
 * arrays for qualifying. Every bug in this module is a shape bug, so this
 * drives the real render path with each of the three shapes and reads the
 * cells back out.
 *
 * Run: node --test tests/unit/data-results.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { seedDom } from "../helpers/seed-dom.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { evalRealRace } from "../helpers/eval-real-race.mjs";
import { makeDataTabDom } from "../helpers/data-tab-dom.mjs";

import { ROOT } from "../helpers/root.mjs";

test("lap row key handler leaves descendant button activation to the browser", () => {
  const source = fs.readFileSync(path.join(ROOT, "js/data/real-race-tab.js"), "utf8");
  const line = source.split("\n").find((line) => line.includes('tr.addEventListener("keydown"'));
  let handler, toggles = 0, prevented = 0;
  const tr = { addEventListener(type, fn) { handler = fn; } };
  vm.runInNewContext(line.trim(), { tr, toggle() { toggles++; } });
  for (const key of ["Enter", " "]) {
    handler({ key, target: {}, preventDefault() { prevented++; } });
    assert.equal(toggles, 0); assert.equal(prevented, 0);
  }
  for (const key of ["Enter", " "]) handler({ key, target: tr, preventDefault() { prevented++; } });
  assert.equal(toggles, 2); assert.equal(prevented, 2);
});

test("pit duel uses observed crossings and suppresses incomplete or lap-down timing", () => {
  const ctx = vm.createContext({});
  evalRealRace(ctx);
  const S = vm.runInContext("DataRealRaceScript", ctx);
  const driver = (num, offset) => ({ num, code: "D" + num, laps: [10, 10, 10, 10, 10], lapStart: [0, 10, 20, 30, 40].map((t) => t + offset), lapsDone: 5, pits: [2], stints: [{ c: "SOFT", from: 1 }, { c: "HARD", from: 3 }] });
  const script = { laps: 5, drivers: [driver(1, 2), driver(2, 0)], cautions: [{ from: 2, to: 2 }], rain: [false, false, true] };
  script.drivers[0].lapStart[2] = 21;
  let r = S.pitDuel(script, 1, 2, 2, 2);
  assert.equal(r.available, true); assert.equal(r.gapBefore, 2); assert.equal(r.gapAfter, 1); assert.equal(r.change, -1);
  assert.equal(r.caution, true); assert.equal(r.rain, true); assert.equal(r.startLap, 1);
  script.drivers[0].laps[1] = null;
  assert.equal(S.pitDuel(script, 1, 2, 2, 2).available, false);
  script.drivers[0].laps[1] = 10; script.drivers[0].dnf = true;
  assert.equal(S.pitDuel(script, 1, 2, 2, 2).available, false);
  script.drivers[0].dnf = false; script.drivers[0].lapStart[1] = 30;
  assert.equal(S.pitDuel(script, 1, 2, 2, 2).reason, "Unavailable: possible lap-down mismatch.");
});

test("feed coverage records windows and gaps without implying retirement", () => {
  const ctx = vm.createContext({});
  evalRealRace(ctx);
  const S = vm.runInContext("DataRealRaceScript", ctx);
  const script = { drivers: [{ num: 1, code: "A" }, { num: 2, code: "B", dnf: true }, { num: 3, code: "C", dns: true }] };
  const rows = S.traceDetails(script, { cars: { 1: Float32Array.from([-2, 0, 0, 0, 1, 1, 6, 2, 2]) }, failed: [2] });
  assert.equal(rows[0].start, -2); assert.equal(rows[0].end, 6); assert.equal(rows[0].count, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(rows[0].gaps)), [[0, 6]]); assert.equal(rows[0].retired, false);
  assert.equal(rows[1].count, 0); assert.equal(rows[1].retry, true); assert.equal(rows[1].retired, true); assert.equal(rows[2].dns, true);
});

function loadModule(api) {
  const sb = { Math, Array, Object, Number, String, Boolean, isFinite, console, Promise, F1API: { placeLabel: (c, n, sep) => [c, n].filter(Boolean).join(sep || ", "), ...api } };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  seedDom(ctx);   // results.js formats lap times through Dom.fmtLap
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/data/tab-utils.js"), "utf8"), ctx, { filename: absSrc("js/data/tab-utils.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/data/results.js"), "utf8"), ctx, { filename: absSrc("js/data/results.js") });
  return vm.runInContext("DataResults", ctx);
}

// A DOM stand-in with exactly the surface results.js touches. Deliberately not
// jsdom: the assertions are about which text lands in which cell, and a plain
// tree makes that a direct read instead of a query-selector hunt.
function makeDom() {
  const dom = makeDataTabDom("results");
  return { ...dom, el: (...args) => Object.assign(dom.el(...args), { style: {} }) };
}

function find(node, pred, out = []) {
  if (pred(node)) out.push(node);
  node.children.forEach((c) => find(c, pred, out));
  return out;
}
const hasCls = (n, c) => (n.cls || "").split(" ").indexOf(c) !== -1;
// el() writes textContent, so every cell reads back as a STRING — the
// expectations below quote the numeric columns for that reason.
// Cut bands (one full-width cell) are EXCLUDED here and asserted separately by
// cuts(); folding them into rows() would let a band land in the wrong place
// without any assertion noticing.
function rows(tree) {
  return find(tree, (n) => n.tag === "tr" && n.children.some((c) => c.tag === "td") && !hasCls(n, "dh-cut"))
    .map((tr) => tr.children.map((td) => (td.tag === "td" && td.children.length
      ? td.children.map((c) => c.text).filter(Boolean).join(" ")
      : td.text)));
}
// Each band's text plus the position of the row directly above it, so "the cut
// fell in the right PLACE" is assertable and not just "a band exists".
function cuts(tree) {
  const trs = find(tree, (n) => n.tag === "tr" && n.children.some((c) => c.tag === "td"));
  const out = [];
  trs.forEach((tr, i) => {
    if (!hasCls(tr, "dh-cut")) return;
    const above = trs[i - 1];
    out.push([above ? above.children[0].text : null, tr.children[0].text]);
  });
  return out;
}
function pills(tree) {
  return find(tree, (n) => hasCls(n, "dh-pill")).map((b) => b.text);
}
function clickPill(tree, label) {
  const b = find(tree, (n) => hasCls(n, "dh-pill") && n.text === label)[0];
  assert.ok(b, `no pill labelled ${label}`);
  b.fire("click");
}
function headers(tree) {
  const hr = find(tree, (n) => n.tag === "tr" && n.children.some((c) => c.tag === "th"))[0];
  return hr ? hr.children.map((th) => th.text) : [];
}

const DRIVERS = [
  { num: 63, code: "RUS", name: "George Russell", team: "Mercedes" },
  { num: 16, code: "LEC", name: "Charles Leclerc", team: "Ferrari" },
  { num: 1, code: "NOR", name: "Lando Norris", team: "McLaren" }
];

async function render(meta, results, drivers = DRIVERS, extraApi = {}) {
  const api = {
    sessionResult: () => Promise.resolve(results),
    sessionDrivers: () => Promise.resolve(drivers),
    ...extraApi
  };
  const dom = makeDom();
  const mod = loadModule(api);
  const sel = { sessionKey: meta.sessionKey, meta };
  const { loadResults } = mod.create({
    el: dom.el, clear: dom.clear,
    emptyMsg: (t) => dom.el("div", "dh-empty", t),
    spinner: () => dom.el("div", "dh-loading"),
    sel,
    ensureSession: () => Promise.resolve(meta),
    buildPicker: () => dom.el("div", "dh-picker"),
    invalidateOther: () => {},
    teamChip: (code) => dom.el("span", "dh-codechip", code),
    fmtDateTime: (iso) => iso,
    NO_RESULT_MSG: "NOTHING YET"
  });
  const tree = await loadResults();
  // renderBody's fetch settles a microtask later than loadResults resolves.
  await new Promise((r) => setTimeout(r, 0));
  return tree;
}

test("a practice session classifies on best lap, with no points column", async () => {
  const tree = await render(
    { sessionKey: 11355, name: "Practice 2", type: "Practice", circuit: "Monza", country: "Italy", dateStart: "2026-09-04T14:00:00+00:00" },
    [
      { pos: 1, num: 63, laps: 31, points: null, dnf: false, dns: false, dsq: false, duration: 82.559, gap: 0 },
      { pos: 2, num: 16, laps: 29, points: null, dnf: false, dns: false, dsq: false, duration: 82.679, gap: 0.12 }
    ]
  );
  assert.deepEqual(headers(tree), ["POS", "DRIVER", "TEAM", "LAPS", "BEST", "GAP"]);
  const r = rows(tree);
  assert.deepEqual(r[0], ["1", "RUS George Russell", "Mercedes", "31", "1:22.559", "—"]);
  assert.deepEqual(r[1], ["2", "LEC Charles Leclerc", "Ferrari", "29", "1:22.679", "+0.120"]);
});

test("qualifying spreads the [Q1,Q2,Q3] array across three columns", async () => {
  const tree = await render(
    { sessionKey: 11349, name: "Qualifying", type: "Qualifying" },
    [
      { pos: 1, num: 1, laps: 21, points: null, dnf: false, dns: false, dsq: false,
        duration: [72.695, 71.628, 71.163], gap: [0.085, 0, 0] },
      { pos: 2, num: 16, laps: 14, points: null, dnf: false, dns: false, dsq: false,
        duration: [73.4, null, null], gap: [0.7, null, null] }
    ]
  );
  assert.deepEqual(headers(tree), ["POS", "DRIVER", "TEAM", "Q1", "Q2", "Q3"]);
  // #15790: the time columns carry no data-col, so their headers name the side their cells sit on.
  const right = find(tree, (n) => n.tag === "th" && n["data-align"] === "right").map((n) => n.text);
  assert.deepEqual(right, ["Q1", "Q2", "Q3"]);
  const r = rows(tree);
  assert.deepEqual(r[0].slice(3), ["1:12.695", "1:11.628", "1:11.163"]);
  // Knocked out in Q1: the empty slots read as dashes, not as "0.000".
  assert.deepEqual(r[1].slice(3), ["1:13.400", "—", "—"]);
});

// The real Zandvoort 2026 qualifying, trimmed to eight cars but keeping every
// property that matters: Q1's order is NOT the classification's order (car 81
// set the fastest Q1 lap and finished 4th), the per-round gap is to THAT
// round's leader, and the field thinned 8 -> 6 -> 5 rather than by any fixed
// count — 2026 keeps 16 through Q1 where 2025 kept 15, which is exactly why
// nothing here may be derived from a cutoff.
const ZANDVOORT = [
  { pos: 1, num: 1,  laps: 21, points: null, dnf: false, dns: false, dsq: false, duration: [72.695, 71.628, 71.163], gap: [0.085, 0.0,   0.0] },
  { pos: 2, num: 63, laps: 20, points: null, dnf: false, dns: false, dsq: false, duration: [72.924, 71.959, 71.265], gap: [0.314, 0.331, 0.102] },
  { pos: 3, num: 12, laps: 21, points: null, dnf: false, dns: false, dsq: false, duration: [73.022, 71.915, 71.296], gap: [0.412, 0.287, 0.133] },
  { pos: 4, num: 81, laps: 19, points: null, dnf: false, dns: false, dsq: false, duration: [72.610, 71.641, 71.305], gap: [0.0,   0.013, 0.142] },
  { pos: 5, num: 44, laps: 18, points: null, dnf: false, dns: false, dsq: false, duration: [72.673, 71.970, 71.494], gap: [0.063, 0.342, 0.331] },
  { pos: 6, num: 10, laps: 17, points: null, dnf: false, dns: false, dsq: false, duration: [73.115, 72.616, null],   gap: [0.505, 0.988, null] },
  { pos: 7, num: 55, laps: 16, points: null, dnf: false, dns: false, dsq: false, duration: [73.574, null,   null],   gap: [0.964, null,  null] },
  { pos: 8, num: 77, laps: 15, points: null, dnf: false, dns: false, dsq: false, duration: [74.371, null,   null],   gap: [1.761, null,  null] }
];
const Z_DRIVERS = [
  { num: 1,  code: "VER", name: "Max Verstappen",  team: "Red Bull Racing" },
  { num: 63, code: "RUS", name: "George Russell",  team: "Mercedes" },
  { num: 12, code: "ANT", name: "Kimi Antonelli",  team: "Mercedes" },
  { num: 81, code: "PIA", name: "Oscar Piastri",   team: "McLaren" },
  { num: 44, code: "HAM", name: "Lewis Hamilton",  team: "Ferrari" },
  { num: 10, code: "GAS", name: "Pierre Gasly",    team: "Alpine" },
  { num: 55, code: "SAI", name: "Carlos Sainz",    team: "Williams" },
  { num: 77, code: "BOT", name: "Valtteri Bottas", team: "Cadillac" }
];
const QUALI_META = { sessionKey: 11349, name: "Qualifying", type: "Qualifying" };

test("the overall qualifying table bands the field where each cut fell", async () => {
  const tree = await render(QUALI_META, ZANDVOORT, Z_DRIVERS);
  assert.deepEqual(pills(tree), ["OVERALL", "Q1", "Q2", "Q3"]);
  // Under P5 (last of the Q3 runners) and under P6 (the only Q2 casualty here),
  // each naming the round the group BELOW it went out in — not the round it
  // never reached, which is the plausible-looking way to get this wrong.
  assert.deepEqual(cuts(tree), [["5", "ELIMINATED IN Q2 · P6 MAY HAVE ADVANCED WITHOUT A TIME"], ["6", "ELIMINATED IN Q1 · P7 MAY HAVE ADVANCED WITHOUT A TIME"]]);
});

// #12555 T2: an unclassified (DSQ) qualifier sorts last and can head the shallower group: the band must not print "Pnull".
test("the cut band names an unclassified car without a position", async () => {
  const dsq = { pos: null, num: 77, laps: 5, points: null, dnf: false, dns: false, dsq: true, duration: [80, null, null], gap: [null, null, null] };
  const tree = await render(QUALI_META, ZANDVOORT.slice(0, 6).concat([dsq]), Z_DRIVERS);
  const bands = cuts(tree);
  assert.deepEqual(bands, [["5", "ELIMINATED IN Q2 · P6 MAY HAVE ADVANCED WITHOUT A TIME"], ["6", "ELIMINATED IN Q1 · AN UNCLASSIFIED CAR MAY HAVE ADVANCED WITHOUT A TIME"]]);
  for (const [, text] of bands) assert.ok(!/null/i.test(text), "no band prints null: " + text);
});

test("a qualifying DSQ remains visible even with a retained fastest time", async () => {
  const dsq = { ...ZANDVOORT[7], pos: null, dsq: true, duration: [71.5, null, null], gap: [0, null, null] };
  const tree = await render(QUALI_META, ZANDVOORT.slice(0, 7).concat(dsq), Z_DRIVERS);
  const car = () => rows(tree).find((r) => r[1].includes("Bottas"));
  const overall = car()[0];
  const posWidth = (t) => find(t, (n) => n.tag === "th" && n.text === "POS")[0].style?.width || "";
  assert.ok(posWidth(tree), "POS widens so DSQ clears the driver chip");
  assert.equal(posWidth(await render(QUALI_META, ZANDVOORT, Z_DRIVERS)), "", "an ordinary field keeps the stylesheet width");
  clickPill(tree, "Q1");
  assert.deepEqual([overall, car()[0], car()[3], car()[4]], ["DSQ", "1", "1:11.500", "DSQ"]);
});

test("a qualifying DSQ takes no podium styling in either view, and its neighbours keep theirs", async () => {
  // Position kept by the feed, so the overall row would otherwise be styled as a pole.
  const dsq = { ...ZANDVOORT[3], pos: 1, dsq: true };
  const tree = await render(QUALI_META, [dsq].concat(ZANDVOORT.slice(1, 3)), Z_DRIVERS);
  const podiums = () => find(tree, (n) => n.tag === "tr" && n.children.some((c) => c.tag === "td") && !hasCls(n, "dh-cut"))
    .map((n) => ["dh-lr-p1", "dh-lr-p2", "dh-lr-p3"].filter((c) => hasCls(n, c)).join());
  assert.deepEqual(podiums(), ["", "dh-lr-p2", "dh-lr-p3"]);
  clickPill(tree, "Q1");
  assert.deepEqual(podiums(), ["", "dh-lr-p2", "dh-lr-p3"]);
});

test("a round view re-sorts on THAT round's time, not the classification", async () => {
  const tree = await render(QUALI_META, ZANDVOORT, Z_DRIVERS);
  const controls = find(tree, (n) => hasCls(n, "dh-pill"));
  clickPill(tree, "Q1");
  find(tree, (n) => hasCls(n, "dh-pill")).forEach((button, i) => {
    assert.equal(button, controls[i], "round buttons stay mounted in order");
  });
  assert.deepEqual(controls.map((button) => button["aria-pressed"]), ["false", "true", "false", "false"]);
  assert.equal(hasCls(controls[1], "active"), true);
  assert.deepEqual(headers(tree), ["POS", "DRIVER", "TEAM", "Q1", "GAP"]);
  const r = rows(tree);
  // Piastri set the fastest Q1 lap and finished P4; Verstappen took pole from
  // third in Q1. Those two orders differing is the whole point of this view.
  assert.deepEqual(r.map((x) => x[1]), [
    "PIA Oscar Piastri", "HAM Lewis Hamilton", "VER Max Verstappen", "RUS George Russell",
    "ANT Kimi Antonelli", "GAS Pierre Gasly", "SAI Carlos Sainz", "BOT Valtteri Bottas"
  ]);
  // Gap is to THIS round's leader, so the pole-sitter reads +0.085 here.
  assert.deepEqual(r[0].slice(3), ["1:12.610", "—"]);
  assert.deepEqual(r[2].slice(3), ["1:12.695", "+0.085"]);
  assert.deepEqual(cuts(tree), [["6", "ELIMINATED IN Q1 · SAI MAY HAVE ADVANCED WITHOUT A TIME"]]);
});

test("a round view lists only the cars that ran that round", async () => {
  const tree = await render(QUALI_META, ZANDVOORT, Z_DRIVERS);
  clickPill(tree, "Q2");
  const r = rows(tree);
  assert.equal(r.length, 6, "the two knocked out in Q1 are not in Q2");
  assert.deepEqual(r.map((x) => x[1]), [
    "VER Max Verstappen", "PIA Oscar Piastri", "ANT Kimi Antonelli",
    "RUS George Russell", "HAM Lewis Hamilton", "GAS Pierre Gasly"
  ]);
  assert.deepEqual(cuts(tree), [["5", "ELIMINATED IN Q2 · GAS MAY HAVE ADVANCED WITHOUT A TIME"]]);
});

test("the final round has no cut band and can be left again", async () => {
  const tree = await render(QUALI_META, ZANDVOORT, Z_DRIVERS);
  clickPill(tree, "Q3");
  assert.equal(rows(tree).length, 5);
  assert.deepEqual(cuts(tree), [], "nobody is eliminated in the last round");
  clickPill(tree, "OVERALL");
  assert.deepEqual(headers(tree), ["POS", "DRIVER", "TEAM", "Q1", "Q2", "Q3"]);
  assert.equal(rows(tree).length, 8);
});

// A red-flagged session that never reached Q3 must offer the rounds it RAN.
// Offering an empty Q3 pill is the same class of bug as assuming how many cars
// each round keeps.
test("only the rounds that ran get a pill", async () => {
  const tree = await render(QUALI_META, ZANDVOORT.map((r) => ({
    ...r, duration: [r.duration[0], r.duration[1], null], gap: [r.gap[0], r.gap[1], null]
  })), Z_DRIVERS);
  assert.deepEqual(pills(tree), ["OVERALL", "Q1", "Q2"]);
});

test("a race shows points and formats the winner's distance as a clock", async () => {
  const tree = await render(
    { sessionKey: 11353, name: "Race", type: "Race" },
    [
      { pos: 1, num: 1, laps: 72, points: 25, dnf: false, dns: false, dsq: false, duration: 7484.859, gap: 0 },
      { pos: 2, num: 16, laps: 72, points: 18, dnf: false, dns: false, dsq: false, duration: 7496.395, gap: 11.536 }
    ]
  );
  assert.deepEqual(headers(tree), ["POS", "DRIVER", "TEAM", "LAPS", "TIME", "GAP", "PTS"]);
  const r = rows(tree);
  assert.equal(r[0][4], "2:04:44.859");
  assert.deepEqual(r[0].slice(5), ["—", "25"]);
  assert.deepEqual(r[1].slice(4), ["2:04:56.395", "+11.536", "18"]);
});

// OpenF1 sends duration null and gap_to_leader "+1 LAP" for a lapped finisher
// (session 9590, Imola 2024). The label is the gap; it must not be dropped for
// want of a time, and a retirement keeps its empty gap.
test("a lapped finisher shows its +1 LAP label in the GAP column", async () => {
  const tree = await render(
    { sessionKey: 9590, name: "Race", type: "Race" },
    [
      { pos: 1, num: 1, laps: 53, points: 25, dnf: false, dns: false, dsq: false, duration: 4480.727, gap: 0 },
      { pos: 14, num: 63, laps: 52, points: 0, dnf: false, dns: false, dsq: false, duration: null, gap: "+1 LAP" },
      { pos: null, num: 16, laps: 40, points: 0, dnf: true, dns: false, dsq: false, duration: null, gap: "+13 LAPS" }
    ]
  );
  const r = rows(tree);
  assert.deepEqual(r[1].slice(4, 6), ["—", "+1 LAP"]);
  assert.deepEqual(r[2].slice(4, 6), ["DNF", "—"], "a retirement keeps an empty gap");
});

// A DSQ keeps the duration the car completed; the status row's gap stays
// empty either way (#7315), numeric or a lap label.
test("a disqualified row shows no gap, with a duration or a lap label", async () => {
  const tree = await render(
    { sessionKey: 9591, name: "Race", type: "Race" },
    [
      { pos: 1, num: 1, laps: 53, points: 25, dnf: false, dns: false, dsq: false, duration: 5387.7, gap: 0 },
      { pos: null, num: 63, laps: 53, points: 0, dnf: false, dns: false, dsq: true, duration: 5400, gap: 12.3 },
      { pos: null, num: 16, laps: 52, points: 0, dnf: false, dns: false, dsq: true, duration: 5401, gap: "+1 LAP" }
    ]
  );
  const r = rows(tree);
  assert.deepEqual(r[1].slice(4, 6), ["DSQ", "—"]);
  assert.deepEqual(r[2].slice(4, 6), ["DSQ", "—"]);
});

// #16493: the feed can keep a position on a DSQ row; it must not read as a podium.
test("a race, sprint or practice DSQ takes no podium styling and reads DSQ", async () => {
  const metas = [
    { sessionKey: 9591, name: "Race", type: "Race" },
    { sessionKey: 11348, name: "Sprint", type: "Race" },
    { sessionKey: 11355, name: "Practice 2", type: "Practice" }
  ];
  const row = { laps: 53, points: 0, dnf: false, dns: false, dsq: false, duration: 5400, gap: 0 };
  for (const meta of metas) {
    for (const pos of [1, 2, 3]) {
      const field = [1, 2, 3].map((n) => ({ ...row, pos: n, num: [1, 63, 16][n - 1], dsq: n === pos }));
      const tree = await render(meta, field);
      const got = find(tree, (n) => n.tag === "tr" && n.children.some((c) => c.tag === "td"))
        .map((n) => [n.children[0].text, ["dh-lr-p1", "dh-lr-p2", "dh-lr-p3"].filter((c) => hasCls(n, c)).join()]);
      const want = [1, 2, 3].map((n) => n === pos ? ["DSQ", ""] : [String(n), "dh-lr-p" + n]);
      assert.deepEqual(got, want, `${meta.name}, DSQ at P${pos}`);
      const th = find(tree, (n) => n.tag === "th" && n.text === "POS")[0];
      assert.ok(th.style?.width, "POS widens so DSQ clears the driver chip");
    }
  }
});

// A sprint arrives as session_name "Sprint" with session_type "Race". Reading
// the TYPE alone is right here by luck; reading the NAME alone puts it in the
// practice branch and loses the points column, which is the whole reason a
// sprint result is interesting.
test("a sprint keeps the points column", async () => {
  const tree = await render(
    { sessionKey: 11348, name: "Sprint", type: "Race" },
    [{ pos: 1, num: 63, laps: 24, points: 8, dnf: false, dns: false, dsq: false, duration: 1825.318, gap: 0 }]
  );
  assert.deepEqual(headers(tree), ["POS", "DRIVER", "TEAM", "LAPS", "TIME", "GAP", "PTS"]);
  assert.equal(rows(tree)[0][4], "30:25.318");   // under the hour: no leading "0:"
});

// "Sprint Qualifying" is a THREE-PART session like any other qualifying, so it
// must take the Q1/Q2/Q3 branch even though its name starts with "Sprint" —
// and its rounds are SQ1-SQ3, which is what the session actually ran.
test("sprint qualifying is a qualifying, and its rounds are named SQ", async () => {
  const tree = await render(
    { sessionKey: 11344, name: "Sprint Qualifying", type: "Qualifying" },
    [{ pos: 1, num: 1, laps: 9, points: null, dnf: false, dns: false, dsq: false,
       duration: [70.1, 69.9, 69.5], gap: [0, 0, 0] },
     { pos: 2, num: 63, laps: 8, points: null, dnf: false, dns: false, dsq: false,
       duration: [70.4, 70.2, null], gap: [0.3, 0.3, null] }]
  );
  assert.deepEqual(headers(tree), ["POS", "DRIVER", "TEAM", "SQ1", "SQ2", "SQ3"]);
  assert.deepEqual(pills(tree), ["OVERALL", "SQ1", "SQ2", "SQ3"]);
  assert.deepEqual(cuts(tree), [["1", "ELIMINATED IN SQ2 · P2 MAY HAVE ADVANCED WITHOUT A TIME"]]);
});

// 2023 Azerbaijan Sprint Shootout (OpenF1 session 9278, #2099): Norris (P10)
// advanced to SQ3 and Sargeant (P15) to SQ2 but set no time there. The provider
// has no "advanced" flag, so a band must not claim the next car was knocked out
// where the times cannot prove it.
test("a qualifier who advanced but set no later time is not asserted eliminated", async () => {
  const mk = (pos, num, d) => ({ pos, num, laps: 10, points: null, dnf: false, dns: false, dsq: false,
    duration: d, gap: d.map(() => 0) });
  const tree = await render(
    { sessionKey: 9278, name: "Sprint Shootout", type: "Qualifying" },
    [mk(1, 1, [102.8, 102.5, 101.7]), mk(2, 63, [103.8, 102.9, 101.8]),
     mk(3, 16, [103.9, 103.4, null]),            // Norris-shaped: through to SQ3, no SQ3 time
     mk(4, 11, [104.2, 103.4, null]),
     mk(5, 55, [104.0, null, null]),             // Sargeant-shaped: through to SQ2, no SQ2 time
     mk(6, 44, [104.5, null, null])],
    [{ num: 16, code: "NOR", name: "N", team: "T" }, { num: 55, code: "SAR", name: "S", team: "T" }]
  );
  const c = cuts(tree);
  // The band names the car it cannot place instead of asserting it went out.
  assert.deepEqual(c, [["2", "ELIMINATED IN SQ2 · P3 MAY HAVE ADVANCED WITHOUT A TIME"],
                       ["4", "ELIMINATED IN SQ1 · P5 MAY HAVE ADVANCED WITHOUT A TIME"]]);
  clickPill(tree, "SQ2");
  assert.deepEqual(cuts(tree).map((x) => x[1]), ["ELIMINATED IN SQ2 · NOR MAY HAVE ADVANCED WITHOUT A TIME"]);
});

test("retirements sort last and say why in the time column", async () => {
  const tree = await render(
    { sessionKey: 11353, name: "Race", type: "Race" },
    [
      { pos: null, num: 16, laps: 45, points: 0, dnf: true, dns: false, dsq: false, duration: null, gap: null },
      { pos: 1, num: 63, laps: 72, points: 25, dnf: false, dns: false, dsq: false, duration: 5400, gap: 0 },
      { pos: null, num: 1, laps: 0, points: 0, dnf: false, dns: true, dsq: false, duration: null, gap: null }
    ]
  );
  const r = rows(tree);
  assert.equal(r[0][0], "1", "the classified finisher leads the table");
  assert.deepEqual(r.slice(1).map((x) => x[0]), ["—", "—"]);
  assert.deepEqual(r[1].slice(4, 6), ["DNF", "—"]);
  assert.deepEqual(r[2].slice(4, 6), ["DNS", "—"]);
});

// 2024 Belgian GP (OpenF1 session 9574, #2100): Russell was disqualified but the
// provider kept his completed duration, so the time cell hid the DSQ.
test("a DSQ / DNS / DNF that keeps a duration still says why", async () => {
  const tree = await render(
    { sessionKey: 9574, name: "Race", type: "Race" },
    [
      { pos: 1, num: 16, laps: 44, points: 25, dnf: false, dns: false, dsq: false, duration: 4796.5, gap: 0 },
      { pos: null, num: 63, laps: 44, points: 0, dnf: false, dns: false, dsq: true, duration: 4797.04, gap: null },
      { pos: null, num: 1, laps: 20, points: 0, dnf: true, dns: false, dsq: false, duration: 2500, gap: null },
      { pos: null, num: 2, laps: 0, points: 0, dnf: false, dns: true, dsq: false, duration: 99, gap: null }
    ]
  );
  const r = rows(tree);
  assert.equal(r[0][4], "1:19:56.500", "an ordinary finisher keeps its time");
  assert.deepEqual(r.slice(1).map((x) => x[4]).sort(), ["DNF", "DNS", "DSQ"]);
  assert.ok(r.slice(1).every((x) => x[5] === "—"), "no gap beside a status");
});

// OpenF1 answers HTTP 404 {"detail":"No results found."} for a session that has
// not published (measured 2026-10-15, session_result?session_key=11392, #2185).
// The REAL transport resolves that as [] — the ORDINARY state for a session that
// just finished, so it must read as "not yet", never as an error.
function realApiOver404() {
  const src = ["api-transport", "api"].map((n) => fs.readFileSync(path.join(ROOT, "js/data", n + ".js"), "utf8")).join("\n");
  const ctx = vm.createContext({
    fetch: async () => ({ ok: false, status: 404, headers: { get: () => null },
      text: async () => '{"detail":"No results found."}' }),
    AbortController, Date, setTimeout: (f) => setImmediate(f), clearTimeout() {},
    localStorage: { length: 0, getItem: () => null, setItem() {}, key: () => null, removeItem() {} },
  });
  seedLog(ctx);
  vm.runInContext(src + ";globalThis.__api=F1API", ctx);
  return ctx.__api;
}

test("an unpublished session (OpenF1 404 'No results found.') shows the empty-tab copy, not an error", async () => {
  const real = realApiOver404();
  const meta = { sessionKey: 11392, name: "Qualifying", type: "Qualifying" };
  const tree = await render(meta, null, DRIVERS, { sessionResult: (k) => real.sessionResult(k, 60e3) });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(find(tree, (n) => hasCls(n, "dh-empty")).length, 1);
  assert.equal(find(tree, (n) => hasCls(n, "dh-empty"))[0].text, "NOTHING YET");
});

// api.js resolves the unpublished case with an empty list, so a REJECTED
// session_result can only be the fetch failing. Saying "no results yet" there
// tells the player to stop trying, which is the opposite of the truth.
test("a failed fetch does not read as an unpublished session", async () => {
  const dom = makeDom();
  const meta = { sessionKey: 7, name: "Race", type: "Race" };
  const { loadResults } = loadModule({
    sessionResult: () => Promise.reject(new Error("429")),
    sessionDrivers: () => Promise.resolve(DRIVERS)
  }).create({
    el: dom.el, clear: dom.clear,
    emptyMsg: (t) => dom.el("div", "dh-empty", t),
    spinner: () => dom.el("div", "dh-loading"),
    sel: { sessionKey: 7, meta },
    ensureSession: () => Promise.resolve(meta),
    buildPicker: () => dom.el("div", "dh-picker"),
    invalidateOther: () => {},
    teamChip: (code) => dom.el("span", "dh-codechip", code),
    fmtDateTime: (iso) => iso,
    NO_RESULT_MSG: "NOTHING YET"
  });
  const tree = await loadResults();
  await new Promise((r) => setTimeout(r, 0));
  const msg = find(tree, (n) => hasCls(n, "dh-empty"));
  assert.equal(msg.length, 1);
  assert.notEqual(msg[0].text, "NOTHING YET");
  assert.equal(msg[0].text, "Couldn't load this session's classification. Pick it again in a moment — the free F1 API rate-limits hard.");
});

// #9045 C3: a row that throws in paint() reached no error arm; the slot sat cleared on "loading".
test("a malformed session_result row shows the error card, not a blank slot", async () => {
  const tree = await render({ sessionKey: 7, name: "Race", type: "Race" }, [null]);
  const msg = find(tree, (n) => hasCls(n, "dh-empty"));
  assert.equal(msg.length, 1);
  assert.match(msg[0].text, /Couldn't load this session's classification/);
  assert.equal(find(tree, (n) => hasCls(n, "dh-loading")).length, 0);
});

// /drivers is a separate request and a separate failure. Losing it must cost
// names and colours, not the classification itself.
test("a missing driver list still classifies by car number", async () => {
  const api = {
    sessionResult: () => Promise.resolve([{ pos: 1, num: 44, laps: 20, points: null, dnf: false, dns: false, dsq: false, duration: 80.5, gap: 0 }]),
    sessionDrivers: () => Promise.reject(new Error("429"))
  };
  const dom = makeDom();
  const meta = { sessionKey: 5, name: "Practice 1", type: "Practice" };
  const { loadResults } = loadModule(api).create({
    el: dom.el, clear: dom.clear,
    emptyMsg: (t) => dom.el("div", "dh-empty", t),
    spinner: () => dom.el("div", "dh-loading"),
    sel: { sessionKey: 5, meta },
    ensureSession: () => Promise.resolve(meta),
    buildPicker: () => dom.el("div", "dh-picker"),
    invalidateOther: () => {},
    teamChip: (code) => dom.el("span", "dh-codechip", code),
    fmtDateTime: (iso) => iso,
    NO_RESULT_MSG: "NOTHING YET"
  });
  const tree = await loadResults();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(rows(tree)[0], ["1", "#44 Car 44", "—", "20", "1:20.500", "—"]);
});

test("RESULTS header remaps a moved venue through placeLabel", async () => {
  const tree = await render(
    { sessionKey: 1, name: "Race", type: "Race", circuit: "Kuala Lumpur", country: "Bahrain", dateStart: "2026-10-04T12:00:00Z" },
    [{ pos: 1, num: 1, laps: 57, points: 25, dnf: false, dns: false, dsq: false, duration: 5400, gap: 0 }],
    DRIVERS,
    { placeLabel: (c, n) => (c === "Kuala Lumpur" && n === "Bahrain" ? "Kuala Lumpur, Malaysia" : [c, n].filter(Boolean).join(", ")) }
  );
  const metaEl = find(tree, (n) => hasCls(n, "dh-lr-meta"))[0];
  assert.ok(metaEl, "the session header meta line exists");
  assert.equal(metaEl.text, "Kuala Lumpur, Malaysia · 2026-10-04T12:00:00Z");
});

// #11370 D1: F1API.cancelAll() is global — the hub closing, or the Race / Telemetry tab, rejects a
// Results fetch still in flight with {cancelled:true}. That is no failure: no FETCH_FAIL card, no
// "failed" outcome, and the node expires so the next show rebuilds it.
test("a cancelled Results fetch neither paints the failure card nor publishes failed", async () => {
  const dom = makeDom();
  const meta = { sessionKey: 7, name: "Race", type: "Race" };
  const outcomes = [];
  const cancelled = Object.assign(new Error("Cancelled request"), { cancelled: true });
  const { loadResults } = loadModule({
    sessionResult: () => Promise.reject(cancelled),
    sessionDrivers: () => Promise.resolve(DRIVERS)
  }).create({
    el: dom.el, clear: dom.clear,
    emptyMsg: (t) => dom.el("div", "dh-empty", t),
    spinner: () => dom.el("div", "dh-loading"),
    sel: { sessionKey: 7, meta },
    ensureSession: () => Promise.resolve(meta),
    buildPicker: () => dom.el("div", "dh-picker"),
    invalidateOther: () => {},
    teamChip: (code) => dom.el("span", "dh-codechip", code),
    fmtDateTime: (iso) => iso,
    NO_RESULT_MSG: "NOTHING YET",
    onOutcome: (w) => outcomes.push(w.tabOutcome.status)
  });
  const tree = await loadResults();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(find(tree, (n) => hasCls(n, "dh-empty")).length, 0, "no failure card");
  assert.deepEqual(outcomes.filter((s) => s === "failed"), [], "no failed outcome");
  assert.equal(tree.tabOutcome.status, "loading");
  assert.ok(Date.now() >= tree.nextFlipAt, "the hub rebuilds the node on its next show");
});
