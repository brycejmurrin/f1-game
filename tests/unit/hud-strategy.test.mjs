/* hud-strategy — the opt-in STRATEGY panel's pure core (js/ui/hud-strategy.js):
   tyre laps / pit loss / next stop formatting and the undercut rule, plus a
   fake-DOM tick that shows it only in a wear race and reads only. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { withI18n } from "../helpers/i18n-ctx.mjs";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/ui/hud-strategy.js"), "utf8");

function load(extra = {}) {
  const ctx = { console, PaceMath: { V_FALLBACK: 80 }, ...extra };   // PaceMath.V_FALLBACK: the vTop() a G without one reads
  vm.createContext(ctx); withI18n(ctx);
  vm.runInContext(SRC, ctx, { filename: absSrc("js/ui/hud-strategy.js") });   // a filename, so V8 coverage attributes the run to the file
  vm.runInContext("this.HudStrategy = HudStrategy;", ctx);
  return ctx.HudStrategy;
}

test("fmtLaps / fmtLoss / fmtNext", () => {
  const S = load();
  assert.equal(S.fmtLaps(12.4, 0.3), "12 L");
  assert.equal(S.fmtLaps(250, 0.1), "99 L");
  assert.equal(S.fmtLaps(3, 1), "GONE");
  assert.equal(S.fmtLaps(null, 0.2), "--");
  assert.equal(S.fmtLoss(21.4), "21 s");
  assert.equal(S.fmtLoss(NaN), "--");
  // UI hunt 2026-10-29 row 12: a "~" at --fs-micro reads as a minus on a 1x phone.
  assert.doesNotMatch(S.fmtLaps(5, 0.2) + S.fmtLoss(23), /~/);
  assert.equal(S.fmtNext(null), "--");
  assert.equal(S.fmtNext({ next: 14, code: "H", stops: 1 }), "L14 H");
  assert.equal(S.fmtNext({ next: null, stops: 1 }), "DONE");
  assert.equal(S.fmtNext({ next: null, stops: 0 }), "NO STOP");
});

const base = { hasRival: true, rivalInPit: false, rivalLapped: false, stopLeft: true, gapS: 8, lossS: 20, rivalWear: 0.6, myWear: 0.4 };
const behindBase = { hasBehind: true, behindInPit: false, stopLeft: true, gapS: 8, lossS: 20, behindWear: 0.3, myWear: 0.55, lapsToStop: 2, behindWindow: "P14", behindLap: 13 };
test("behindThreat: rival behind due in on fresher rubber while our stop is near", () => {
  const S = load();
  assert.equal(S.behindThreat(behindBase), true);
  assert.equal(S.behindThreat({ ...behindBase, behindInPit: true }), true, "already in the lane");
  assert.equal(S.behindThreat({ ...behindBase, gapS: 30 }), false, "too far back");
  assert.equal(S.behindThreat({ ...behindBase, behindWear: 0.52 }), false, "not fresher");
  assert.equal(S.behindThreat({ ...behindBase, lapsToStop: 5 }), false, "our stop too far out");
  assert.equal(S.behindThreat({ ...behindBase, myWear: 0.2 }), false, "set too fresh to care");
  assert.equal(S.behindThreat({ ...behindBase, behindWindow: "P20" }), false, "pit window not this lap");
  assert.equal(S.behindThreat({ ...behindBase, stopLeft: false }), false);
  assert.equal(S.behindThreat(null), false);
});

test("undercut: car ahead inside the pit-loss window on older tyres", () => {
  const S = load();
  assert.equal(S.undercut(base), true);
  assert.equal(S.undercut({ ...base, gapS: 25 }), false, "outside the window");
  assert.equal(S.undercut({ ...base, gapS: 20 }), true, "the window is inclusive");
  assert.equal(S.undercut({ ...base, rivalWear: 0.42 }), false, "not older by UNDERCUT_WEAR");
  assert.equal(S.undercut({ ...base, rivalWear: 0.3 }), false, "fresher than mine");
  assert.equal(S.undercut({ ...base, rivalInPit: true }), false, "already stopping");
  assert.equal(S.undercut({ ...base, rivalLapped: true }), false, "a lap up the road is not this place");
  assert.equal(S.undercut({ ...base, stopLeft: false }), false, "never invents a stop the plan has not got");
  assert.equal(S.undercut({ ...base, hasRival: false }), false);
  assert.equal(S.undercut(null), false);
});

function fakeDom() {
  const mk = (tag) => {
    const el = { tag, hidden: false, style: {}, attrs: {}, children: [], textContent: "",
      setAttribute(k, v) { el.attrs[k] = String(v); }, appendChild(c) { el.children.push(c); return c; } };
    return el;
  };
  const root = mk("div"); root.hidden = true;
  const doc = { body: { classList: { contains: () => false } }, getElementById: (id) => (id === "hud-strat" ? root : null), createElement: mk };
  return { root, doc };
}

test("tick: race + wear only; shows laps, loss, next, and the cue with the rival's code", () => {
  const { root, doc } = fakeDom();
  const S = load({ document: doc, HudElements: { isOn: () => true } });
  const p = { rank: 2, prog: 1000, speed: 50, tyre: { code: "M" }, tyreWear: 0.4, lap: 12 };
  const a = { rank: 1, prog: 1300, speed: 50, code: "VER", pitState: "none", tyreWear: 0.7 };
  const b = { rank: 3, prog: 700, speed: 50, code: "NOR", pitState: "none", tyreWear: 0.25, lap: 12 };
  let wear = true;
  const G = {
    state: "race", session: "race", cars: [a, p, b], ranked: [a, p, b], track: { total: 5000 }, vTop: () => 90,
    tyres: { on: () => wear, spent: (c) => c.tyreWear, lapsLeft: () => 9.6 },
    pits: {
      estimate: () => ({ lossS: 21 }),
      planInfo: () => ({ next: 14, code: "H", stops: 1, lapsToStop: 2 }),
      windowOf: (c) => (c === b ? "P13" : ""),
    },
  };
  const snap = JSON.stringify([p, a, b]);
  S.tick(G, p);
  assert.equal(root.hidden, false);
  const row = (k) => root.children.find((r) => r.attrs["data-k"] === k);
  const val = (k) => row(k).children[1].textContent;
  assert.equal(val("tyre"), "M 10 L");
  assert.equal(val("loss"), "21 s");
  assert.equal(val("next"), "L14 H");
  assert.equal(row("uc").hidden, false, "300 m at 50 m/s = 6 s < 21 s, older tyres");
  assert.equal(val("uc"), "VER");
  assert.equal(row("cov").hidden, false, "300 m behind at 50 m/s, fresher rival due in");
  assert.equal(val("cov"), "NOR");
  assert.match(root.attrs["aria-label"], /undercut on VER/);
  assert.match(root.attrs["aria-label"], /cover from NOR/);
  assert.equal(JSON.stringify([p, a, b]), snap, "the HUD reads only");
  b.tyreWear = 0.5; S.tick(G, p);
  assert.equal(row("cov").hidden, true, "rival no longer fresher enough");
  a.tyreWear = 0.3; S.tick(G, p);
  assert.equal(row("uc").hidden, true, "fresher rival: no cue");
  wear = false; S.tick(G, p);
  assert.equal(root.hidden, true, "TYRE WEAR off: no strategy");
  wear = true; G.session = "quali"; S.tick(G, p);
  assert.equal(root.hidden, true, "races only");
  G.session = "race"; S.tick(G, p);
  assert.equal(root.hidden, false, "control: back to a race session");
  G.practice = true; S.tick(G, p);   // PRACTICE is a flag on a race session (bug-hunt 5.5)
  assert.equal(root.hidden, true, "practice shows no strategy panel");
});

test("never reads track curvature (the arc must not reach the driver)", () => {
  assert.doesNotMatch(SRC, /curvature|kCur|Tracks\./);
});


test("estimated pit window uses only finite canonical gap minus loss", () => {
  const S = load();
  assert.equal(S.fmtWindow({ gapS: 24, lossS: 21, marginS: 999 }), "EST WINDOW +3 s");
  assert.equal(S.fmtWindow({ gapS: 17, lossS: 21 }), "EST WINDOW -4 s");
  assert.equal(S.fmtWindow({ gapS: 21, lossS: 21, caution: true }), "EST WINDOW +0 s · CAUTION");
  assert.equal(S.fmtWindow({ gapS: null, lossS: 21 }), "EST WINDOW --");
  for (const est of [null, { gapS: NaN, lossS: 21 }, { gapS: Infinity, lossS: 21 }, { gapS: -1, lossS: 21 }, { gapS: 24, lossS: 0 }, { gapS: 24, lossS: Infinity }]) assert.equal(S.fmtWindow(est), "");
});

test("estimated tyres short of planned stop has hysteresis and suppresses unknown/no stop", () => {
  const S = load(), pl = { next: 18, lapsToStop: 8 };
  assert.equal(S.tyresShort(3, pl, false), true);
  assert.equal(S.tyresShort(12, pl, true), false);
  assert.equal(S.tyresShort(7.7, pl, false), false);
  assert.equal(S.tyresShort(7.7, pl, true), true);
  assert.equal(S.tyresShort(8, pl, true), false);
  for (const left of [null, NaN, Infinity, -1]) assert.equal(S.tyresShort(left, pl, true), false);
  assert.equal(S.tyresShort(3, { next: null, lapsToStop: null }, true), false);
});

test("strategy tick updates honest window and clears tyre warning on changed or unknown plan", () => {
  const { root, doc } = fakeDom(), S = load({ document: doc });
  const p = { lap: 10, rank: 1, prog: 100, speed: 50, tyre: { code: "M" } };
  let left = 3, est = { gapS: 24, lossS: 21 }, pl = { next: 18, lapsToStop: 8 };
  const G = { state: "race", session: "race", cars: [p], ranked: [p], tyres: { on: () => true, spent: () => 0.4, lapsLeft: () => left }, pits: { estimate: () => est, lossS: () => 21, planInfo: () => pl } };
  const val = (k) => root.children.find(r => r.attrs["data-k"] === k).children[1].textContent;
  S.tick(G, p);
  assert.match(val("loss"), /EST WINDOW \+3 s/); assert.match(val("next"), /EST TYRES SHORT OF L18/);
  left = 12; S.tick(G, p); assert.equal(val("next"), "L18");
  est = null; left = null; S.tick(G, p);
  assert.equal(val("loss"), "21 s", "red flag/null estimate never falls back to a window");
  assert.equal(val("next"), "L18");
  pl = { next: null, stops: 0 }; left = 1; S.tick(G, p); assert.equal(val("next"), "NO STOP");
});

test("tick shares synchronous player reads, including computed null, and preserves standalone fallback", () => {
  const { root, doc } = fakeDom();
  let enabled = true;
  const S = load({ document: doc, HudElements: { isOn: () => enabled } });
  const p = { rank: 1, prog: 100, speed: 50, tyre: { code: "M" } };
  const calls = { spent: 0, left: 0, estimate: 0, plan: 0 };
  const plan = { next: 14, code: "H", stops: 1, lapsToStop: 2 };
  const G = { state: "race", session: "race", cars: [p], ranked: [p],
    tyres: { on: () => true, spent: () => { calls.spent++; return .4; }, lapsLeft: () => { calls.left++; return 10; } },
    pits: { estimate: () => { calls.estimate++; return { lossS: 21 }; }, planInfo: () => { calls.plan++; return plan; }, lossS: () => 21 } };
  const val = k => root.children.find(r => r.attrs["data-k"] === k).children[1].textContent;
  S.tick(G, p);
  const expected = [val("tyre"), val("loss"), val("next"), root.attrs["aria-label"]];
  assert.deepEqual(calls, { spent: 1, left: 1, estimate: 1, plan: 1 });
  S.tick(G, p, { player: p, spent: .4, left: 10, estimate: { lossS: 21 }, plan });
  assert.deepEqual([val("tyre"), val("loss"), val("next"), root.attrs["aria-label"]], expected);
  assert.deepEqual(calls, { spent: 1, left: 1, estimate: 1, plan: 1 }, "shared values cause no repeat reads");
  S.tick(G, p, { player: p, spent: .4, left: null, estimate: null, plan: null });
  assert.equal(val("next"), "--"); assert.equal(val("tyre"), "M --");
  assert.deepEqual(calls, { spent: 1, left: 1, estimate: 1, plan: 1 }, "null is computed, never a fallback request");
  S.tick(G, p, { player: {}, spent: 0, left: 99, estimate: null, plan: null });
  assert.deepEqual(calls, { spent: 2, left: 2, estimate: 2, plan: 2 }, "another player's snapshot is ignored");
  enabled = false; S.tick(G, p);
  assert.deepEqual(calls, { spent: 2, left: 2, estimate: 2, plan: 2 }, "disabled Strategy derives nothing");
  enabled = true;
  doc.body.classList.contains = k => k === "hud-prof-minimal";
  S.tick(G, p);
  assert.deepEqual(calls, { spent: 2, left: 2, estimate: 2, plan: 2 }, "profile-hidden Strategy derives nothing");
  doc.body.classList.contains = () => false;
  S.tick(G, p, { player: p, spent: .8, left: 2, estimate: { lossS: 30 }, plan: { next: 16, lapsToStop: 4 } });
  assert.equal(val("tyre"), "M 2 L"); assert.match(val("loss"), /30/); assert.match(val("next"), /L16/);
});

test("VSC lesson computes pit loss, rejoin and finish projections for every replay", () => {
  const modelPath = "learn/vsc/model.js";
  const { fixtures, evaluate, progress, compareRegimes } = vm.runInNewContext(
    fs.readFileSync(path.join(ROOT, modelPath), "utf8") + "\nVscLesson",
    {},
    { filename: absSrc(modelPath) },
  );
  const expected = {
    default: [30000, 22000, 12000, -3556, 26000, 23000],
    hardLife: [30000, 22000, 12000, -3556, 17000, 23000],
    fullField: [30000, 22000, 12000, 2000, 26000, 23000],
    earlyGreen: [30000, 22000, 17000, -8000, 22000, 23000],
    traffic: [30000, 22000, 17000, -8000, 25000, 23000],
    green: [30000, 22000, 22000, -8000, 27000, 23000],
    safetyCar: [30000, 22000, 6000, -2500, 11000, 23000],
  };
  for (const [id, times] of Object.entries(expected)) {
    const { pitTime, greenLoss, boxLoss, rejoin, boxTotal, stayTotal } = evaluate(fixtures[id]);
    assert.deepEqual([pitTime, greenLoss, boxLoss, rejoin, boxTotal, stayTotal], times, id);
  }
  const regimes = compareRegimes(fixtures.default, 30000);
  assert.deepEqual([regimes.green.loss, regimes.vsc.loss, regimes.safetyCar.loss], [22000, 12000, 6000]);
  const slower = evaluate(fixtures.default, 1000);
  assert.equal(slower.boxLoss, 13000);
  assert.equal(slower.rejoin, -4556);
  assert.equal(evaluate(fixtures.default, -3556).rejoin, 0);
  const tie = evaluate({ ...fixtures.default, boxPace: 11000 });
  assert.equal(tie.boxTotal, tie.stayTotal);
  assert.equal(slower.greenLoss, 23000, "same service time for either stop");

  const earlyGreen = evaluate(fixtures.earlyGreen);
  assert.equal(earlyGreen.cautionMetres, 200);
  assert.equal(earlyGreen.restartMetres, 200);
  assert.equal(earlyGreen.trackTime, 13000);
  assert.equal(earlyGreen.referenceTrackTime, 8000);
  assert.equal(progress(13999, fixtures.earlyGreen, earlyGreen).reference, 0);
  assert.equal(progress(22000, fixtures.earlyGreen, earlyGreen).reference, 1);
  assert.equal(progress(9000, fixtures.earlyGreen, earlyGreen).track, 0.5);
  assert.equal(progress(13000, fixtures.earlyGreen, earlyGreen).track, 1);
  assert.equal(progress(22500, fixtures.earlyGreen, earlyGreen).pitPhase, "Service");
  assert.equal(progress(22500, fixtures.earlyGreen, earlyGreen).pit, progress(24000, fixtures.earlyGreen, earlyGreen).pit);

  const roundedFinish = evaluate({ ...fixtures.default, vscSpeed: 85 });
  assert.equal(progress(roundedFinish.trackTime, { ...fixtures.default, vscSpeed: 85 }, roundedFinish).track, 1);
  const noCaution = evaluate({ ...fixtures.default, vscEnds: 0 });
  assert.equal(noCaution.boxLoss, noCaution.greenLoss);
  assert.equal(evaluate({ ...fixtures.traffic, gapBehind: 22000 }).traffic, 0);
  assert.equal(evaluate({ ...fixtures.traffic, gapBehind: 21500 }).traffic, 3000);
});

test("a null plan is no stop left: UNDERCUT and COVER stay dark (#6611 RW4)", () => {
  const { root, doc } = fakeDom();
  const calls = { gap: 0, wear: 0, window: 0, speed: 0 };
  const gaps = { gapOr: (_, __, fallback) => { calls.gap++; return fallback; } };
  const S = load({ document: doc, HudReadouts: { gaps, inPit: () => false } });
  const p = { rank: 2, prog: 1000, speed: 50, tyre: { code: "M" }, tyreWear: 0.4, lap: 12 };
  const a = { rank: 1, prog: 1300, speed: 50, code: "VER", pitState: "none", tyreWear: 0.7 };
  const b = { rank: 3, prog: 700, speed: 50, code: "NOR", pitState: "none", tyreWear: 0.25, lap: 12 };
  let plan = { next: 14, code: "H", stops: 1, lapsToStop: 2 };
  const G = {
    state: "race", session: "race", cars: [a, p, b], ranked: [a, p, b], track: { total: 5000 }, vTop: () => { calls.speed++; return 90; },
    tyres: { on: () => true, spent: (c) => { if (c !== p) calls.wear++; return c.tyreWear; }, lapsLeft: () => 9.6 },
    pits: { estimate: () => ({ lossS: 21 }), planInfo: () => plan, windowOf: (c) => { calls.window++; return c === b ? "P13" : ""; } },
  };
  const row = (k) => root.children.find((r) => r.attrs["data-k"] === k);
  S.tick(G, p);
  assert.equal(row("uc").hidden, false, "control: a stop to make lights the undercut");
  assert.equal(row("cov").hidden, false);
  const active = { ...calls }, label = root.attrs["aria-label"], originalPlan = plan;
  assert.deepEqual(active, { gap: 2, wear: 2, window: 1, speed: 1 });
  plan = null; S.tick(G, p);
  assert.equal(row("uc").hidden, true, "null plan: no undercut");
  assert.equal(row("cov").hidden, true, "null plan: no cover");
  assert.equal(root.attrs["aria-label"].includes("VER"), false);
  assert.equal(root.attrs["aria-label"].includes("NOR"), false);
  plan = { next: null, stops: 1 };
  for (let i = 0; i < 29; i++) S.tick(G, p);
  assert.equal(row("next").children[1].textContent, "DONE");
  assert.deepEqual(calls, active, "no further rival reads on 30 HUD ticks without a stop");
  plan = originalPlan; S.tick(G, p);
  assert.equal(root.attrs["aria-label"], label);
  assert.equal(row("uc").hidden, false);
  assert.equal(row("cov").hidden, false);
});

// #13112 m3: the gate runs before build(), so a panel that is off (setting, time trial, practice) makes no rows.
test("tick with isOn() false builds no root: no rows, no createElement, the host stays hidden", () => {
  const { root, doc } = fakeDom();
  let made = 0;
  const create = doc.createElement;
  doc.createElement = (t) => { made++; return create(t); };
  let on = false;
  const S = load({ document: doc, HudElements: { isOn: () => on } });
  const p = { rank: 1, prog: 100, speed: 50, tyre: { code: "M" } };
  const G = { state: "race", session: "race", cars: [p], ranked: [p],
    tyres: { on: () => true, spent: () => 0.2, lapsLeft: () => 10 }, pits: { lossS: () => 21 } };
  root.hidden = false;
  for (let i = 0; i < 5; i++) S.tick(G, p);
  assert.equal(made, 0, "no element created while the panel is off");
  assert.equal(root.children.length, 0, "no rows built");
  assert.equal(root.hidden, true, "the off gate still hides the shell host");
  S.tick({ ...G, timeTrial: true }, p);
  assert.equal(root.children.length, 0, "time trial builds nothing either");
  on = true;
  S.tick(G, p);
  assert.equal(root.children.length, 5, "control: switched on, the rows are built once");
  assert.equal(root.hidden, false);
  S.tick(G, p);
  assert.equal(root.children.length, 5, "and not rebuilt");
});
