/* hud-strategy — the opt-in STRATEGY panel's pure core (js/ui/hud-strategy.js):
   tyre laps / pit loss / next stop formatting and the undercut rule, plus a
   fake-DOM tick that shows it only in a wear race and reads only; and, at the end, the
   panel and the DAMAGE chip painted through the real js/ui/hud.js tick (#13173). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { withI18n } from "../helpers/i18n-ctx.mjs";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { canvasCtx } from "../helpers/canvas-ctx.mjs";
import gameVm from "../../tools/lib/game-vm.cjs";

const { loadJs } = gameVm;

const SRC = fs.readFileSync(path.join(ROOT, "js/ui/hud-strategy.js"), "utf8");

function load(extra = {}) {
  const ht = (el, v) => { if (!el) return; const t = el.firstChild; if (t && t.nodeType === 3 && !t.nextSibling && v) t.data = v; else el.textContent = v; };
  const ctx = { console, PaceMath: { V_FALLBACK: 80 }, Dom: extra.Dom || { writer: () => ({ hText: ht }) }, ...extra };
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
  assert.deepEqual([0, 0.2, 0.3, 0.49, 0.5, 1.4].map((n) => S.fmtLaps(n, 0.9)), ["<1 L", "<1 L", "<1 L", "<1 L", "1 L", "1 L"]);
  assert.equal(S.fmtLaps(0.3, 1), "GONE", "a spent set is GONE first");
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
  assert.equal(S.behindThreat({ ...behindBase, behindInPit: true }), false, "already in the lane: past covering, as the engineer (#14135 P6)");
  assert.equal(S.behindThreat({ ...behindBase, behindInPit: true, lapsToStop: 9, myWear: 0.1 }), false, "the lane never skips our own gates");
  assert.equal(S.behindThreat({ ...behindBase, gapS: 30 }), false, "too far back");
  assert.equal(S.behindThreat({ ...behindBase, behindWear: 0.52 }), false, "not fresher");
  assert.equal(S.behindThreat({ ...behindBase, lapsToStop: 5 }), false, "our stop too far out");
  assert.equal(S.behindThreat({ ...behindBase, myWear: 0.2 }), false, "set too fresh to care");
  assert.equal(S.behindThreat({ ...behindBase, behindWindow: "P20" }), false, "pit window not this lap");
  assert.equal(S.behindThreat({ ...behindBase, stopLeft: false }), false);
  assert.equal(S.behindThreat(null), false);
  assert.equal(S.coverReady(behindBase), true);
  assert.equal(S.coverReady({ ...behindBase, lossS: NaN }), false, "no priced stop (red flag): no cover");
  assert.equal(S.coverReady({ ...behindBase, lapsToStop: 0 }), false);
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
  assert.equal(val("loss"), "--", "red flag/null estimate: no window and no green-flag loss (#14135 P5)");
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

test("#16673: set() keeps the text node when a value changes twice", () => {
  const dom = makeDom();
  const root = dom.byId("hud-strat");
  root.hidden = true;
  const rawCreate = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = rawCreate(tag);
    if (String(tag).toLowerCase() === "b") {
      let node = null;
      Object.defineProperty(el, "textContent", {
        get: () => (node ? node.data : ""),
        set: (v) => { node = v === "" ? null : { nodeType: 3, nextSibling: null, data: String(v) }; },
      });
      Object.defineProperty(el, "firstChild", { get: () => node || null });
    }
    return el;
  };
  const sb = { console, document: dom.document, PaceMath: { V_FALLBACK: 80 }, HudElements: { isOn: () => true } };
  vm.createContext(sb);
  withI18n(sb);
  loadJs(sb, "js/ui/dom.js", { constToVar: true });
  vm.runInContext(SRC, sb, { filename: absSrc("js/ui/hud-strategy.js") });
  vm.runInContext("this.HudStrategy = HudStrategy;", sb);
  const S = sb.HudStrategy;
  const p = { rank: 1, prog: 100, speed: 50, tyre: { code: "M" }, lap: 1 };
  let left = 12;
  const G = {
    state: "race", session: "race", cars: [p], ranked: [p], track: { total: 5000 }, vTop: () => 90,
    tyres: { on: () => true, spent: () => 0.3, lapsLeft: () => left },
    pits: { estimate: () => ({ lossS: 21 }), planInfo: () => ({ next: 4, code: "H", stops: 1, lapsToStop: 2 }), lossS: () => 21 },
  };
  S.tick(G, p);
  const tyreRow = root.children.find((r) => r.getAttribute("data-k") === "tyre");
  const cell = tyreRow.children.find((c) => c.tagName === "B");
  const first = cell.firstChild;
  assert.ok(first, "precondition: the tyre value has a text node");
  const was = cell.textContent;
  left = 11;
  p.tyre = { code: "H" };
  S.tick(G, p);
  assert.notEqual(cell.textContent, was, "precondition: the tyre line changed");
  assert.equal(cell.firstChild, first, "the same text node after two updates");
});

// ---------------------------------------------------------------------------
// hud.js GLUE (#13173 m1, test-audit T2 row 3). Everything above loads hud-strategy.js alone, and
// hud-feel.test.mjs stubs HudDamage and HudStrategy, so nothing failed if updateHud stopped calling
// either. Below, the real js/ui/hud.js runs on mini-dom with the real js/race/damage.js,
// js/ui/hud-damage.js and js/ui/hud-strategy.js beside it (the hud-feel harness shape) and the test reads
// the painted #hud-damage and #hud-strat. Breaks that must turn these red: drop updateHud's
// `HudDamage.sync(player)` call, or its `dep.HudStrategy?.tick?.(…)` one. (The DAMAGE chip's glue lives
// here too: one harness, one file.)
const readRoot = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const IDLE_RPM = 5000, MAX_RPM = 15000;
// The shell's static chip and panel, from index.html itself (mini-dom makes ids on demand, empty).
const SHELL = readRoot("index.html");
const DAMAGE_HTML = /<div id="hud-damage"[^>]*>[\s\S]*?<\/div>/.exec(SHELL)[0];
const DAMAGE_PARTS = [...DAMAGE_HTML.matchAll(/data-part="(\w+)"/g)].map((m) => m[1]);

function bootHud() {
  const dom = makeDom();
  const rawCreate = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = rawCreate(tag);
    if (String(tag).toLowerCase() === "canvas") el.getContext = () => canvasCtx({});
    return el;
  };
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, WeakSet, RegExp, Date, parseFloat, parseInt, isFinite, Infinity,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: dom.document,
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    M4: { clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)) },
    PhysicsConsts: { IDLE_RPM, MAX_RPM },
    PaceMath: { V_FALLBACK: 80 },
    Ghost: { hasGhost: () => false, timeAt: () => null, at: () => null },
    GhostShare: { hasGuest: () => false, timeAt: () => null, at: () => null },
    TrackMaps: { drsZones: () => [], sectorColors: () => ["#ffd700", "#c0c0c0", "#cd9b5a"], drawStartFinish() {}, drawCarMarker() {} },
    setTimeout: () => 0, clearTimeout: () => {},
    performance: { now: () => 1000 },
  };
  sb.window = sb;
  loadDom(sb);
  withI18n(sb);
  for (const p of ["js/ui/cvd-palette.js", "js/ui/live-region.js", "js/ui/hud-skin.js", "js/ui/hud-minimap.js",
    "js/ui/hud-radio-lane.js", "js/ui/hud-readouts.js", "js/race/race-control.js", "js/ui/hud-fit.js",
    // The two panels under test, real (hud-feel stubs both).
    "js/race/damage.js", "js/ui/hud-damage.js", "js/ui/hud-strategy.js",
    "js/ui/hud.js", "js/race/overtake-mode.js"]) loadJs(sb, p, { constToVar: true });

  const $ = (id) => dom.byId(id);
  const damage = $("hud-damage"), strat = $("hud-strat");
  damage.hidden = / hidden>/.test(DAMAGE_HTML);
  strat.hidden = /<div id="hud-strat"[^>]* hidden>/.test(SHELL);
  for (const part of DAMAGE_PARTS) { const el = dom.makeElement("rect"); el.setAttribute("data-part", part); damage.appendChild(el); }
  if (DAMAGE_HTML.includes("data-dmg-text")) { const t = dom.makeElement("span"); t.setAttribute("data-dmg-text", ""); damage.appendChild(t); }
  $("minimap").getContext = () => canvasCtx({});
  const els = {
    pos: $("hud-pos"), lap: $("hud-lap"), time: $("hud-time"), best: $("hud-best"),
    speed: $("hud-speed-n"), energy: $("hud-energy-fill"), ot: $("hud-ot"), aero: $("hud-aero"),
    btnOT: $("btn-ot"), btnAero: $("btn-aero"), btnBoost: $("btn-boost"),
    gapA: $("hud-gap-ahead"), gapB: $("hud-gap-behind"), hudSectors: $("hud-sectors"),
    flag: $("hud-flag"), minimap: $("minimap"), gear: $("hud-gear"), rpmFill: $("hud-rpm-fill"), tach: $("hud-tach"),
    announceLive: $("announce-live"),
  };
  const player = {
    team: { id: "t1", color: [1, 0, 0] }, code: "YOU", rank: 1, lap: 2, lapTime: 12, best: Infinity,
    speed: 50, energy: 0.5, gear: 3, rpm: IDLE_RPM, boostOn: false, tyre: { code: "M" },
    otT: 0, otArmed: false, otE: 0, otEarned: false, aeroX: 0, xArmed: false, s: 10, prog: 10, retired: false,
  };
  const G = {
    els, player, cars: [player], ranked: [player], timeTrial: false, state: "race",
    lapsTarget: 20, track: { map: [[0, 0], [0.5, 0.5], [1, 1]], total: 1000, def: {} },
    sectorLast: [null, null, null], sectorBests: [Infinity, Infinity, Infinity], fieldSectorBests: [Infinity, Infinity, Infinity],
    aeroZones: [{}], ttRecord: Infinity,
    fmtTime: (t) => (isFinite(t) && t > 0 ? t.toFixed(2) : "-"),
    dashKph: (v) => v * 3.6, vTop: () => 90, otEnabled: () => true, cssCol: () => "#f00",
    // A wear race with a one-stop plan: the STRATEGY panel's three model reads.
    tyres: { on: () => true, spent: () => 0.3, lapsLeft: () => 12.4 },
    pits: { planInfo: () => ({ next: 4, code: "H", stops: 1, lapsToStop: 2 }), lossS: () => 21.4,
      cue: () => null, commitFrac: () => 0, info: () => ({}) },
  };
  const hud = sb.GameHud.create(G);
  // mini-dom has no descendant combinator: the row by data-k, then its <b> value.
  const stratRow = (k) => strat.querySelector(`[data-k="${k}"]`)?.querySelector("b")?.textContent ?? null;
  return { sb, G, player, damage, strat, stratRow, tick: () => hud.updateHud(true) };
}

test("index.html's chip carries the parts and the text slot hud-damage.js paints", () => {
  assert.deepEqual(DAMAGE_PARTS.filter((p) => p !== "body").sort(), ["floor", "fwL", "fwR", "knock", "rw"]);
  assert.ok(DAMAGE_HTML.includes("data-dmg-text"));
});

test("a front-wing hit reaches #hud-damage through hud.js's tick (HudDamage.sync is called)", () => {
  const { sb, player, damage, tick } = bootHud();
  tick();
  assert.equal(damage.hidden, true, "an undamaged car shows no chip");
  const r = sb.Damage.apply(sb.Damage.get(player), 3, -0.5, 0.5);   // nose, left of centre: the left wing half
  assert.ok(r.fwL > r.fwR && r.fwL >= 0.15 && !r.knock, `the hit lands on FW L, no knock (fwL ${r.fwL})`);
  tick();
  assert.equal(damage.hidden, false, "hud.js's tick un-hides the chip");
  assert.equal(damage.querySelector("[data-dmg-text]").textContent, `FW L ${Math.round(r.fwL * 10) * 10}%`);
  assert.equal(damage.querySelector('[data-part="fwL"]').getAttribute("data-lvl"), String(sb.HudDamage.level(r.fwL)));
  assert.match(damage.getAttribute("aria-label"), /front wing left \d+%/);
});

test("HUD ELEMENTS › DAMAGE off: hud.js skips the sync, so the chip is never painted", () => {
  const { sb, player, damage, tick } = bootHud();
  sb.HudElements = { isOn: (id) => id !== "damage" };
  sb.Damage.apply(sb.Damage.get(player), 3, -0.5, 0.9);
  tick(); tick();
  assert.equal(damage.hidden, true, "the gate is hudShown('damage') in updateHud");
  assert.equal(damage.querySelector("[data-dmg-text]").textContent, "", "no text built");
  sb.HudElements = { isOn: () => true };
  tick();
  assert.equal(damage.hidden, false, "back on: the next tick paints the damage already booked");
});

test("the STRATEGY panel's rows are built and filled through hud.js's tick (HudStrategy.tick is called)", () => {
  const { strat, stratRow, tick } = bootHud();
  assert.equal(strat.hidden, true, "index.html ships #hud-strat hidden");
  tick();
  assert.equal(strat.hidden, false, "a wear race shows the panel");
  assert.equal(stratRow("tyre"), "M 12 L");
  assert.equal(stratRow("loss"), "21 s");
  assert.equal(stratRow("next"), "L4 H");
  assert.match(strat.getAttribute("aria-label"), /tyres M 12 L, pit loss 21 s, next stop L4 H/);
});

test("STRATEGY reads the plan hud.js already built this tick (pitReadouts), not a second planInfo", () => {
  const { G, stratRow, tick } = bootHud();
  let plans = 0;
  const plan = G.pits.planInfo;
  G.pits.planInfo = (...a) => { plans++; return plan(...a); };
  tick();
  assert.equal(stratRow("next"), "L4 H");
  assert.equal(plans, 1, "one planInfo per tick: hud.js hands its readouts to HudStrategy.tick");
});

test("STRATEGY hidden by HUD ELEMENTS, or no tyre wear: the panel stays hidden and builds no rows", () => {
  const { sb, G, strat, stratRow, tick } = bootHud();
  sb.HudElements = { isOn: (id) => id !== "strat" };
  tick();
  assert.equal(strat.hidden, true);
  assert.equal(stratRow("tyre"), null, "an off panel builds no rows (#13112)");
  sb.HudElements = { isOn: () => true };
  G.tyres.on = () => false;
  tick();
  assert.equal(strat.hidden, true, "no wear, no strategy");
});

// ---------------------------------------------------------------------------
// #13582 PIT-WALL DELTA — js/race/pit-delta.js (pure) and its STRATEGY panel strip.
const PD_SRC = fs.readFileSync(path.join(ROOT, "js/race/pit-delta.js"), "utf8");
const confirmed = [];
function loadPD() {
  const ctx = { console, RaceEngineer: { confirm: (G, act, o) => { confirmed.push(o.refused ? [act, "refused"] : [act, o.who, o.laps]); return true; } } };
  vm.createContext(ctx);
  vm.runInContext(PD_SRC, ctx, { filename: absSrc("js/race/pit-delta.js") });
  return vm.runInContext("PitDelta", ctx);
}
const P = loadPD();
const W = P.PACE_PER_WEAR_S;

test("undercut vs the car ahead: positive when fresh tyres beat the gap, negative when not", () => {
  const base = { hasRival: true, stopLeft: true, gapS: 1.0, lossS: 21, rivalWear: 0.6, rivalLapsLeft: 2.2 };
  const up = P.undercutDelta(base);
  assert.equal(up.laps, 2);
  assert.equal(up.s, Math.round((0.6 * W * 2 - 1.0 - P.COLD_OUTLAP_S) * 10) / 10);
  assert.ok(up.s > 0, "worn rival, small gap: the undercut works");
  const down = P.undercutDelta({ ...base, gapS: 8, rivalWear: 0.2, rivalLapsLeft: 1 });
  assert.ok(down.s < 0, "fresh rival, big gap: it does not");
  assert.equal(P.undercutDelta({ ...base, rivalLapsLeft: 40 }).laps, P.MAX_LAPS, "looks at most MAX_LAPS ahead");
  assert.equal(P.undercutDelta({ ...base, rivalLapsLeft: NaN }).laps, 1, "unknown laps left: one lap");
});

test("undercut is null outside the fight", () => {
  const base = { hasRival: true, stopLeft: true, gapS: 1.0, lossS: 21, rivalWear: 0.6 };
  assert.equal(P.undercutDelta({ ...base, hasRival: false }), null);
  assert.equal(P.undercutDelta({ ...base, rivalInPit: true }), null);
  assert.equal(P.undercutDelta({ ...base, rivalLapped: true }), null);
  assert.equal(P.undercutDelta({ ...base, stopLeft: false }), null, "never invents a stop");
  assert.equal(P.undercutDelta({ ...base, gapS: 22 }), null, "outside one pit loss");
  assert.equal(P.undercutDelta({ ...base, gapS: 0 }), null);
  assert.equal(P.undercutDelta(null), null);
});

test("COLD_OUTLAP_S sits inside the VM cold out-lap lap cost (#14896)", async () => {
  const { createGame } = await import("../../tools/lib/game-vm.cjs");
  const g = await createGame({ storage: { tyreWear: "real" } });
  try {
    await g.race("monza", "day", "dry", { laps: 10 });
    const { G } = g;
    const T = vm.runInContext("TyreModel", g.ctx);
    const session = T.create({ lapsTarget: 25, track: { def: G.track.def } });
    session.setLevel("real");
    const coldM = session.gripMul({ tyreWear: 0.74, tyreTs: T._t.T_BLANKET, speed: 60, human: false, lap: 0 });
    const quali = vm.runInContext("Quali", g.ctx).create(G);
    const top = { tierV: 1, skill: 1 };
    const baseGrip = T.weatherGrip(0, 0);
    const deficit = quali.carLap(top, G.track, baseGrip * coldM, true) - quali.carLap(top, G.track, baseGrip, true);
    assert.ok(deficit >= 0.4, `VM cold out-lap costs ~${deficit.toFixed(2)} s on Monza`);
    assert.ok(P.COLD_OUTLAP_S >= 0.4 && P.COLD_OUTLAP_S <= deficit,
      `COLD_OUTLAP_S ${P.COLD_OUTLAP_S} s must sit in the VM band up to ${deficit.toFixed(2)} s`);
  } finally {
    g.close();
  }
});

test("undercut charges the cold out-lap at the rival's later stop exit (#14896)", () => {
  const d = P.undercutDelta({ hasRival: true, stopLeft: true, gapS: 2.0, lossS: 21, rivalWear: 0.9, rivalLapsLeft: 1 });
  assert.equal(d.laps, 1);
  assert.equal(d.s, Math.round((0.9 * W * 1 - 2.0 - P.COLD_OUTLAP_S) * 10) / 10);
  assert.ok(d.s < 0, "worn rival and a tight gap still lose once the cold out-lap is charged");
});

test("overcut vs the car behind: positive holds the place, negative loses it", () => {
  const base = { hasBehind: true, stopLeft: true, gapS: 2.0, lossS: 21, myWear: 0.2, myLapsLeft: 5 };
  const hold = P.overcutDelta(base);
  assert.equal(hold.laps, P.MAX_LAPS);
  assert.equal(hold.s, Math.round((2.0 + P.COLD_OUTLAP_S - 0.2 * W * 3) * 10) / 10);
  assert.ok(hold.s > 0);
  const lose = P.overcutDelta({ ...base, gapS: 0.5, myWear: 0.9, myLapsLeft: 2 });
  assert.equal(lose.laps, 2);
  assert.ok(lose.s < 0, "worn set, close rival: staying out loses the place");
  assert.equal(P.overcutDelta({ ...base, behindInPit: true }), null);
  assert.equal(P.overcutDelta({ ...base, hasBehind: false }), null);
  assert.equal(P.overcutDelta({ ...base, stopLeft: false }), null);
  assert.equal(P.overcutDelta({ ...base, gapS: 30 }), null);
});

test("fmt: signed, one decimal, a true minus, never -0.0", () => {
  assert.equal(P.fmt(1.84), "+1.8 s");
  assert.equal(P.fmt(-0.4), "\u22120.4 s");
  assert.equal(P.fmt(0), "+0.0 s");
  assert.equal(P.fmt(NaN), "--");
  assert.equal(
    P.undercutDelta({ hasRival: true, stopLeft: true, gapS: 1.5, lossS: 21, rivalWear: 0.6, rivalLapsLeft: 1 }).s,
    Math.round((0.6 * W * 1 - 1.5 - P.COLD_OUTLAP_S) * 10) / 10,
  );
});

test("gate: due once per sector key, again after reset", () => {
  const g = P.createGate();
  assert.equal(P.sectorKey(12, 1), 37);
  assert.equal(P.sectorKey(12, 9), 38, "sector index clamps to 0-2");
  assert.equal(g.due(P.sectorKey(12, 0)), true);
  assert.equal(g.due(P.sectorKey(12, 0)), false);
  assert.equal(g.due(P.sectorKey(12, 0)), false);
  assert.equal(g.due(P.sectorKey(12, 1)), true, "next sector");
  assert.equal(g.due(P.sectorKey(13, 0)), true, "next lap");
  g.reset();
  assert.equal(g.due(P.sectorKey(13, 0)), true);
});

test("live: the strip shows only while a delta is live", () => {
  assert.equal(P.live(null, null), false);
  assert.equal(P.live({ s: 1, laps: 1 }, null), true);
  assert.equal(P.live(null, { s: -1, laps: 2 }), true);
});

function stubG() {
  const calls = [];
  const G = { pits: {
    arm(c, on) { calls.push(["arm", on]); c.pitArmed = !!on; return c.pitArmed; },
    setPinnedStops(v) { calls.push(["pin", v]); },
    pinnedStops: () => 1,
  } };
  return { G, calls };
}

test("apply BOX arms the pit entry and pins nothing", () => {
  const { G, calls } = stubG(); const p = {};
  assert.deepEqual({ ...P.apply("box", G, p, { plan: { stops: 2 } }) }, { ok: true, action: "box" });
  assert.deepEqual(calls, [["arm", true]]);
  assert.equal(p.pitArmed, true);
});

test("apply STAY OUT disarms an armed stop and re-pins the plan's stop count", () => {
  const { G, calls } = stubG(); const p = { pitArmed: true };
  assert.equal(P.apply("stay", G, p, { plan: { stops: 2 } }).ok, true);
  assert.deepEqual(calls, [["arm", false], ["pin", 2]]);
  const s2 = stubG();
  P.apply("stay", s2.G, {}, { plan: { stops: 0 } });
  assert.deepEqual(s2.calls, [], "nothing armed, no stop to pin: no write");
});

test("apply COVER re-pins the plan and arms the stop", () => {
  const { G, calls } = stubG(); const p = {};
  assert.equal(P.apply("cover", G, p, { plan: { stops: 1 } }).ok, true);
  assert.deepEqual(calls, [["pin", 1], ["arm", true]]);
});

test("apply never creates a persistent pin: AUTO (no pin) stays AUTO", () => {
  const { G, calls } = stubG(); G.pits.pinnedStops = () => null;
  P.apply("stay", G, { pitArmed: true }, { plan: { stops: 2 } });
  P.apply("cover", G, {}, { plan: { stops: 2 } });
  assert.deepEqual(calls, [["arm", false], ["arm", true]]);
});

test("apply refuses an unknown action or a missing lane", () => {
  const { G, calls } = stubG();
  assert.equal(P.apply("dive", G, {}, null).ok, false);
  assert.equal(P.apply("box", {}, {}, null).ok, false);
  assert.equal(P.apply("box", G, null, null).ok, false);
  assert.deepEqual(calls, []);
  const closed = { pits: { arm: () => false } };
  assert.equal(P.apply("box", closed, {}, null).ok, false, "a closed lane is not a confirmed call");
});


const ENG_SRC = fs.readFileSync(path.join(ROOT, "js/race/engineer.js"), "utf8");
function loadEngineer() {
  const ctx = { console };
  vm.createContext(ctx);
  vm.runInContext(ENG_SRC, ctx, { filename: absSrc("js/race/engineer.js") });
  return vm.runInContext("RaceEngineer", ctx);
}

test("RaceEngineer.confirm: one COPY line per reply, at box priority", () => {
  const E = loadEngineer();
  assert.equal(E.confirmLine("box"), "COPY, BOX THIS LAP");
  assert.equal(E.confirmLine("stay", { laps: 2 }), "COPY, STAY OUT 2 LAPS");
  assert.equal(E.confirmLine("stay", { laps: 1 }), "COPY, STAY OUT 1 LAP");
  assert.equal(E.confirmLine("cover", { who: "NOR" }), "COPY, COVERING NOR · BOX THIS LAP");
  assert.equal(E.confirmLine("dive"), "");
  assert.equal(E.confirmLine("box", { refused: true }), "NEGATIVE, PIT LANE CLOSED");
  const said = [];
  const G = { announce: (m, d, k) => { said.push([m, d, k]); return true; } };
  assert.equal(E.confirm(G, "box"), true);
  assert.deepEqual(said, [["COPY, BOX THIS LAP", 2.2, "box"]]);
  assert.equal(E.confirm(G, "dive"), false);
});

function stratRig(extra = {}) {
  const { root, doc } = fakeDom();
  const said = confirmed; said.length = 0;
  const S = load({ document: doc, HudElements: { isOn: () => true }, PitDelta: P, InputHoldButtons: { hudTouchTap() {} }, ...extra });
  const p = { rank: 2, prog: 1000, speed: 50, tyre: { code: "M" }, tyreWear: 0.4, lap: 12, pitState: "none" };
  const a = { rank: 1, prog: 1300, speed: 50, code: "VER", pitState: "none", tyreWear: 0.7 };
  const b = { rank: 3, prog: 700, speed: 50, code: "NOR", pitState: "none", tyreWear: 0.25, lap: 12 };
  const calls = [];
  const G = {
    state: "race", session: "race", cars: [a, p, b], ranked: [a, p, b], track: { total: 5000 }, vTop: () => 90, sectorIdx: 0,
    tyres: { on: () => true, spent: (c) => c.tyreWear, lapsLeft: () => 9.6 },
    pits: {
      estimate: () => ({ lossS: 21 }),
      planInfo: () => ({ next: 14, code: "H", stops: 1, lapsToStop: 2 }),
      windowOf: () => "",
      arm(c, on) { calls.push(["arm", on]); c.pitArmed = !!on; return c.pitArmed; },
      setPinnedStops(v) { calls.push(["pin", v]); },
      pinnedStops: () => 1,
    },
  };
  const row = (k) => root.children.find((r) => r.attrs["data-k"] === k);
  const val = (k) => row(k).children[1].textContent;
  const btn = (act) => row("reply").children.find((c) => c.attrs["data-act"] === act);
  return { S, root, p, a, b, G, calls, said, row, val, btn };
}

test("STRATEGY + PitDelta: signed deltas ahead/behind, updated at most once per sector", () => {
  const { S, root, p, a, G, row, val } = stratRig();
  S.tick(G, p);
  const uc = P.undercutDelta({ hasRival: true, stopLeft: true, gapS: 6, lossS: 21, rivalWear: 0.7, rivalLapsLeft: 9.6 });
  const oc = P.overcutDelta({ hasBehind: true, stopLeft: true, gapS: 6, lossS: 21, myWear: 0.4, myLapsLeft: 9.6 });
  assert.equal(val("ucd"), P.fmt(uc.s) + " VER");
  assert.equal(val("ocd"), P.fmt(oc.s) + " · 3 L NOR");
  assert.equal(row("ucd").hidden, false);
  assert.equal(row("ocd").hidden, false);
  const lbl = root.attrs["aria-label"];
  assert.equal(lbl.slice(lbl.lastIndexOf(", undercut ")), ", undercut " + val("ucd") + ", overcut " + val("ocd"));
  const before = val("ucd");
  a.prog = 1100;   // 2 s up the road now
  for (let i = 0; i < 10; i++) S.tick(G, p);
  assert.equal(val("ucd"), before, "same sector: no recompute");
  G.sectorIdx = 1; S.tick(G, p);
  assert.notEqual(val("ucd"), before, "next sector: recomputed");
  assert.equal(val("ucd"), P.fmt(P.undercutDelta({ hasRival: true, stopLeft: true, gapS: 2, lossS: 21, rivalWear: 0.7, rivalLapsLeft: 9.6 }).s) + " VER");
});

test("STRATEGY + PitDelta: the reply strip shows only while a delta is live, 3 buttons", () => {
  const { S, p, a, b, G, row } = stratRig();
  S.tick(G, p);
  const strip = row("reply");
  assert.equal(strip.hidden, false);
  assert.deepEqual(strip.children.map((c) => c.textContent), ["BOX", "STAY OUT", "COVER"]);
  assert.ok(strip.children.every((c) => c.tag === "button" && c.attrs.type === "button" && c.attrs["aria-label"]));
  a.prog = 4000; b.prog = -3000;   // both far outside one pit loss
  G.sectorIdx = 1; S.tick(G, p);
  assert.equal(row("ucd").hidden, true);
  assert.equal(row("ocd").hidden, true);
  assert.equal(strip.hidden, true, "no live delta: no strip");
  a.prog = 1300; b.prog = 700; G.sectorIdx = 2; S.tick(G, p);
  assert.equal(strip.hidden, false, "live again next sector");
  p.pitState = "lane"; S.tick(G, p);
  assert.equal(strip.hidden, true, "a stop under way: nothing to answer");
});

test("#15945: a paused race (Instant Replay) takes no reply from a live strip, and answers again after resume", () => {
  const r = stratRig();
  r.S.tick(r.G, r.p);
  assert.equal(r.row("reply").hidden, false);
  r.G.paused = true;
  for (const act of ["box", "stay", "cover"]) {
    r.p.pitArmed = act === "stay";
    r.btn(act).onclick();
    assert.equal(r.p.pitArmed, act === "stay", act);
  }
  assert.deepEqual(r.calls, []);
  assert.deepEqual(r.said, []);
  r.G.paused = false;
  r.btn("box").onclick();
  assert.deepEqual(r.calls, [["arm", true]]);
  assert.deepEqual(r.said, [["box", "", 0]]);
});

test("#15945: a forced tick over replayed poses leaves the strip as the pause found it", () => {
  const r = stratRig();
  r.S.tick(r.G, r.p);
  const shot = () => JSON.stringify([r.root.attrs["aria-label"], ["tyre", "loss", "next", "ucd", "ocd"].map((k) => [r.row(k).hidden, r.val(k)]), r.row("reply").hidden]);
  const before = shot();
  r.G.paused = true;
  r.p.pitState = "box"; r.p.speed = 2;   // the replayed moment: our car in its box
  r.S.tick(r.G, r.p);
  assert.equal(shot(), before, "during the replay");
  r.p.pitState = "none"; r.p.speed = 50;
  r.G.paused = false;
  r.S.tick(r.G, r.p);
  assert.equal(shot(), before, "same sector after resume");
});

test("#15945: a strip switched on during a pause still paints", () => {
  const r = stratRig();
  r.G.paused = true;
  r.S.tick(r.G, r.p);
  assert.notEqual(r.val("tyre"), "");
  assert.equal(r.row("reply").hidden, false);
});

test("#15945: an online race runs on behind the pause card, so its strip keeps up", () => {
  const r = stratRig();
  r.G.netPlay = { active: () => true };
  r.S.tick(r.G, r.p);
  r.G.paused = true; r.p.pitState = "lane";
  r.S.tick(r.G, r.p);
  assert.equal(r.row("reply").hidden, true);
});

test("STRATEGY + PitDelta: BOX / STAY OUT / COVER apply the pit/plan act and the engineer confirms", () => {
  const r = stratRig();
  r.S.tick(r.G, r.p);
  r.btn("box").onclick();
  assert.deepEqual(r.calls, [["arm", true]]);
  assert.deepEqual(r.said, [["box", "", 0]]);
  r.calls.length = 0; r.said.length = 0;
  r.btn("stay").onclick();
  assert.deepEqual(r.calls, [["arm", false], ["pin", 1]]);
  assert.deepEqual(r.said, [["stay", "", 3]], "STAY OUT says the overcut's laps");
  r.calls.length = 0; r.said.length = 0;
  r.btn("cover").onclick();
  assert.deepEqual(r.calls, [["pin", 1], ["arm", true]]);
  assert.deepEqual(r.said, [["cover", "NOR", 0]]);
  r.p.pitArmed = false; r.p.pitState = "none";
  r.a.prog = 4000; r.b.prog = -3000; r.G.sectorIdx = 1; r.S.tick(r.G, r.p);
  r.calls.length = 0; r.said.length = 0;
  assert.equal(r.S.reply("box"), null, "a hidden strip does nothing");
  assert.deepEqual(r.calls, []);
});

test("STRATEGY + PitDelta: our own stop inside one sector hides a stale strip and BOX arms nothing (#14135 P1)", () => {
  const r = stratRig();
  r.S.tick(r.G, r.p);
  assert.equal(r.row("reply").hidden, false, "precondition: a live delta painted");
  // The stop: in the lane, served, back out on a fresh set. Same lap, same sector key.
  r.p.pitState = "lane"; r.S.tick(r.G, r.p);
  r.p.pitState = "none"; r.p.tyreWear = 0;
  r.G.pits.planInfo = () => ({ next: null, code: "", stops: 1, lapsToStop: null });
  r.S.tick(r.G, r.p);
  assert.equal(r.row("reply").hidden, true, "no stop left: no strip");
  assert.equal(r.row("ucd").hidden, true);
  assert.equal(r.row("ocd").hidden, true);
  r.calls.length = 0; r.said.length = 0;
  assert.equal(r.S.reply("box"), null);
  assert.deepEqual(r.calls, [], "BOX must not arm an unplanned second stop");
});

test("STRATEGY + PitDelta: reply() re-reads the plan before it arms (#14135 P1)", () => {
  const r = stratRig();
  r.S.tick(r.G, r.p);
  r.G.pits.planInfo = () => ({ next: null, code: "", stops: 1, lapsToStop: null });   // stop done, no tick yet
  assert.equal(r.S.reply("box").stale, true);
  assert.equal(r.S.reply("cover").ok, false);
  assert.deepEqual(r.calls, [], "nothing armed");
  assert.deepEqual(r.said, [], "nothing said: no NEGATIVE for a lane that is open");
});

test("STRATEGY + PitDelta: under a red flag the cues and deltas hide, no green-flag loss (#14135 P5)", () => {
  const r = stratRig();
  r.b.lap = 13; r.G.pits.windowOf = (c) => (c === r.b ? "P13" : "");   // a live COVER too
  r.S.tick(r.G, r.p);
  assert.equal(r.row("cov").hidden, false, "precondition: cover live");
  assert.equal(r.row("reply").hidden, false);
  r.G.cautionLevel = () => 4;
  r.G.pits.estimate = () => null;   // PitLane.estimate at flag >= 4
  r.G.pits.lossS = () => 21;        // the green-flag fallback the panel must not use
  r.S.tick(r.G, r.p);               // same sector
  assert.equal(r.val("loss"), "--");
  assert.equal(r.row("uc").hidden, true);
  assert.equal(r.row("cov").hidden, true);
  assert.equal(r.row("ucd").hidden, true);
  assert.equal(r.row("ocd").hidden, true);
  assert.equal(r.row("reply").hidden, true);
});

test("STRATEGY + PitDelta: a closed lane is said, not silent", () => {
  const r = stratRig();
  r.G.pits.arm = () => false;
  r.S.tick(r.G, r.p);
  r.btn("box").onclick();
  assert.deepEqual(r.said, [["box", "refused"]]);
});

test("#14136 P2: STAY OUT past the entry line is refused (NEGATIVE), and nothing is disarmed or pinned", () => {
  for (const st of ["lane", "box"]) {
    const r = stratRig();
    r.S.tick(r.G, r.p);
    r.p.pitArmed = true; r.p.pitState = st;
    r.calls.length = 0; r.said.length = 0;
    r.btn("stay").onclick();
    assert.deepEqual(r.calls, [], st + ": no arm or pin call");
    assert.deepEqual(r.said, [["stay", "refused"]], st + ": the engineer says NEGATIVE");
  }
});

test("STRATEGY without PitDelta keeps its five rows (no strip)", () => {
  const { root, doc } = fakeDom();
  const S = load({ document: doc, HudElements: { isOn: () => true } });
  const p = { rank: 1, prog: 100, speed: 50, tyre: { code: "M" } };
  S.tick({ state: "race", session: "race", cars: [p], ranked: [p], tyres: { on: () => true, spent: () => 0.2, lapsLeft: () => 10 }, pits: { lossS: () => 21 } }, p);
  assert.equal(root.children.length, 5);
});

// #16432 m3: with a finger on GAS iOS sends the second finger pointer events and no click. The real hudTouchTap.
test("#16432: BOX, STAY OUT and COVER answer a second finger's touch, exactly once", () => {
  for (const act of ["box", "stay", "cover"]) {
    const win = new Map(), on = (map) => (type, fn) => { if (!map.has(type)) map.set(type, []); map.get(type).push(fn); };
    const ctx = vm.createContext({ Math, Object, Array, console, window: { addEventListener: on(win) }, document: { hidden: false, addEventListener() {} } });
    vm.runInContext(fs.readFileSync(path.join(ROOT, "js/input/hold-buttons.js"), "utf8"), ctx, { filename: path.join(ROOT, "js/input/hold-buttons.js") });
    const real = vm.runInContext("InputHoldButtons", ctx), evs = new Map();
    const r = stratRig({ InputHoldButtons: { hudTouchTap(btn) {
      const map = new Map(); evs.set(btn.attrs["data-act"], map);
      Object.assign(btn, { addEventListener: on(map), getAttribute: () => null, setPointerCapture() {}, click() { btn.onclick(); },
        getBoundingClientRect: () => ({ left: 0, top: 0, right: 44, bottom: 44 }) });
      real.hudTouchTap(btn);
    } } });
    r.S.tick(r.G, r.p);
    const btn = r.btn(act);
    let at = 0;
    const send = (type) => {
      let stopped = false;
      const e = { type, target: btn, pointerId: 2, pointerType: "touch", isPrimary: false, isTrusted: true, detail: 1, clientX: 20, clientY: 20, timeStamp: at += 10,
        preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() { stopped = true; } };
      for (const fn of win.get(type) || []) fn(e);
      if (!stopped) for (const fn of evs.get(act).get(type) || []) fn(e);
      if (type === "click" && !stopped) btn.onclick();
    };
    send("pointerdown"); send("pointerup");
    assert.equal(r.said.length, 1, act + ": no click came, and it still answers");
    send("click");
    assert.equal(r.said.length, 1, act + ": the click of the same touch is not a second answer");
  }
});
