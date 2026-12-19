/* lap-format-rollover.test.mjs — a clock or delta that rounds AFTER it splits prints "1:60.00" / "-0.000".
 *
 * Round 2 hunt (R2-05, R2-06): six copy-pasted m:ss formatters split seconds first, so toFixed carried a
 * 59.996 into "60.00"; two signed-delta readouts took their sign from the unrounded value ("-0.00s").
 * Dom.fmtLap / fmtRaceClock already round first; these are the copies that now do too.
 *
 * Run: node --test tests/unit/lap-format-rollover.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fnSource } from "../helpers/fn-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { evalRealRace } from "../helpers/eval-real-race.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

function model() {
  const ctx = vm.createContext({ Math, Number, String, Array, Object, isFinite });
  vm.runInContext(read("js/core/mat4.js"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(read("js/data/telemetry-model.js"), ctx, { filename: absSrc("js/data/telemetry-model.js") });
  return vm.runInContext("DataTelemetryModel", ctx);
}
const evalFn = (src) => vm.runInContext("(" + src + "\n)", vm.createContext({ Math, isFinite }));

test("telemetry summaryTime rounds before it splits", () => {
  const { summaryTime } = model();
  assert.equal(summaryTime(119.996), "2:00.00");
  assert.equal(summaryTime(59.999), "1:00.00");
  assert.equal(summaryTime(75.5), "1:15.50");
  assert.equal(summaryTime(9.044), "0:09.04");
  assert.equal(summaryTime(-1), "—");
});

test("telemetry signed() takes the sign from the rounded value", () => {
  const { signed } = model();
  assert.equal(signed(-0.0003, 2), "+0.00");
  assert.equal(signed(0.004, 2), "+0.00");
  assert.equal(signed(-0.006, 2), "-0.01");
  assert.equal(signed(0.12, 2), "+0.12");
  assert.equal(signed(-1.234, 2), "-1.23");
});

test("the metrics overlay clock rounds before it splits", () => {
  const fmtTime = evalFn(fnSource(read("js/perf/metrics-panel.js"), "function fmtTime(t)"));
  assert.equal(fmtTime(119.9996), "2:00.000");
  assert.equal(fmtTime(59.9996), "1:00.000");
  assert.equal(fmtTime(83.456), "1:23.456");
  assert.equal(fmtTime(null), "—");
});

// The replay pair delegates to Dom.fmtLap(+t, "—", 3, true) since #9207: evaluate the module whole over a real Dom.
function realReplayFmtLap() {
  const ctx = seedDom(vm.createContext({ Math, isFinite, M4: { clamp: (v, a, b) => Math.max(a, Math.min(b, v)) }, PaceMath: { V_FALLBACK: 80 } }));
  seedLog(ctx);
  vm.runInContext(read("js/race/real-replay.js"), ctx, { filename: absSrc("js/race/real-replay.js") });
  return vm.runInContext("RealReplay", ctx).fmtLap;
}

test("the replay's lap clock rounds before it splits", () => {
  const fmtLap = realReplayFmtLap();
  assert.equal(fmtLap(119.9996), "2:00.000");
  assert.equal(fmtLap(112.263), "1:52.263");
  assert.equal(fmtLap(0), "—");
});

test("the track designer's estimate rounds before it splits", () => {
  const line = read("js/editor/designer.js").match(/^ *const fmtLap = (.*);.*$/m);
  assert.ok(line, "designer.js still declares fmtLap on one line");
  const ctx = seedDom(vm.createContext({ Math, isFinite }));
  const fmtLap = vm.runInContext("(" + line[1] + "\n)", ctx, { filename: absSrc("js/editor/designer.js") });
  assert.equal(fmtLap(119.96), "2:00.0");
  assert.equal(fmtLap(81.23), "1:21.2");
  assert.equal(fmtLap(0), "—");
});

test("the results sheet rounds the PB delta before choosing a tie, sign or colour", () => {
  const dom = makeDom();
  const ctx = vm.createContext({
    document: dom.document,
    Ghost: { hasGhost: () => false, snapshot: () => null },
    GhostShare: { hasGuest: () => false }, GhostChallengeCard: { strip: () => null },
  });
  seedLog(ctx);
  vm.runInContext(read("js/race/stewards-report.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/race/stewards-report.js") });
  // results-sheet.js reads the lazy ResultsCoach at eval time (#7923 m9b carved it out).
  vm.runInContext(read("js/ui/results-coach.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/ui/results-coach.js") });
  vm.runInContext(read("js/ui/results-sheet.js"), ctx, { filename: absSrc("js/ui/results-sheet.js") });
  const { create } = vm.runInContext("GameResultsSheet", ctx);
  let best = 80;
  const els = {
    resultsTitle: dom.byId("results-title"),
    resNext: dom.byId("res-next"),
  };
  const api = create({
    els,
    track: { def: { id: "monza", name: "Monza" } },
    fmtTime: (t) => t.toFixed(3),
    records: { acceptedBest: () => best, acceptedPriorBest: () => 80, board: () => [] },
  });
  const samples = [
    [79.9996, "TIED", ""],
    [80.0004, "TIED", ""],
    [79.9994, "-0.001s", "var(--faster)"],
    [80.0006, "+0.001s", "var(--slower-ink)"],
  ];
  for (const [time, text, color] of samples) {
    best = time;
    els.resultsTable = dom.document.createElement("div");
    api.buildTTResults();
    const row = els.resultsTable.children.find((item) => item.children[0]?.textContent === "VS PRIOR PB");
    assert.ok(row, `PB comparison row at ${time}`);
    const marker = row.children[1];
    assert.equal(marker.textContent, text, `PB comparison at ${time}`);
    assert.equal(marker.style.color || "", color, `PB comparison colour at ${time}`);
  }
});

// #5897: the Daily history printed raw seconds ("83.163s") where every other lap reads m:ss.mmm.
test("the Daily history prints laps as m:ss.mmm", () => {
  const SRC = read("js/ui/title-menu.js");
  const ctx = vm.createContext({ Math, Number, String, Array, Object, Date, isFinite, WeakMap });
  vm.runInContext(read("js/ui/dom.js"), ctx, { filename: absSrc("js/ui/dom.js") });
  vm.runInContext(fnSource(SRC, "function lapStr(t) {") + "\n" + fnSource(SRC, "function dailyHistory(daily) {"), ctx,
    { filename: absSrc("js/ui/title-menu.js") });
  ctx.daily = { data: () => ({ days: { "2026-11-19": { classes: { standard: { best: 83.163 } } }, "2026-11-18": { best: 119.9996 } } }) };
  const rows = vm.runInContext("dailyHistory(daily)", ctx);
  assert.equal(rows[0].text, "Saved class 1: 1:23.163");
  assert.equal(rows[1].text, "Day best (legacy / mixed classes): 2:00.000");
});

// #6614 gardener carve 8: Dom.fmtLap is home. #9207: the real-race-script and real-replay copies became
// Dom.fmtLap(+t, "—", 3, true); their rows below are unchanged (m: prefix under a minute, numeric strings).
const FMT_LAP_EDGE = [
  -1, -0, 0, 0.0005, 0.9995, 58.402, 59.9996, 60, 3599.9996, NaN, Infinity, null, undefined, "58.4",
];
const edgeLabel = (v) => (Object.is(v, -0) ? "-0" : typeof v === "string" ? JSON.stringify(v) : String(v));
const edgeRun = (f) => FMT_LAP_EDGE.map((v) => { try { return f(v); } catch { return "THROWS"; } });
function edgeTable(name, f, want) {
  const got = edgeRun(f);
  FMT_LAP_EDGE.forEach((v, i) => assert.equal(got[i], want[i], `${name}(${edgeLabel(v)})`));
}

test("#6614 Dom.fmtLap golden edge values (home)", () => {
  const { Dom } = seedDom(vm.createContext({ Math, isFinite }));
  edgeTable("Dom.fmtLap", (v) => Dom.fmtLap(v),
    [null, null, null, "0.001", "1.000", "58.402", "1:00.000", "1:00.000", "60:00.000",
      null, null, null, null, null]);
});

test("#6614 real-race-script fmtLap golden edge values (copy; Infinity guard)", () => {
  const ctx = seedDom(vm.createContext({ Math, Number, String, Array, Object, isFinite, Date, SeasonCal: { REAL_2026: [] } }));
  evalRealRace(ctx);
  const fmtLap = (v) => { ctx.__v = v; return vm.runInContext("DataRealRaceScript.fmtLap(__v)", ctx); };
  edgeTable("DataRealRaceScript.fmtLap", fmtLap,
    ["—", "—", "—", "0:00.001", "0:01.000", "0:58.402", "1:00.000", "1:00.000", "60:00.000",
      "—", "—", "—", "—", "0:58.400"]);
});

test("#6614 real-replay fmtLap golden edge values (copy; Infinity guard)", () => {
  const fmtLap = realReplayFmtLap();
  edgeTable("RealReplay.fmtLap", fmtLap,
    ["—", "—", "—", "0:00.001", "0:01.000", "0:58.402", "1:00.000", "1:00.000", "60:00.000",
      "—", "—", "—", "—", "0:58.400"]);
});
