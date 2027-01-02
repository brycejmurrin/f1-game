/* hud-readouts — the race HUD's derived readouts (js/ui/hud-readouts.js) and
 * how js/ui/hud.js paints them: "+1L" gaps, ERS MJ + deploy/harvest, brake
 * bias, the blue flag, the race DELTA vs the best lap this race, the throttled
 * spoken HUD, and gear/tach/speed at frame rate under the 10 Hz gate.
 *
 * Run: node --test tests/unit/hud-readouts.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { cssRules, decl } from "../helpers/css-rules.mjs";

const read = (name) => fs.readFileSync(path.join(ROOT, name), "utf8");
const src = (p) => read(p).replace(/^const\b/gm, "var");
const SRC = read("js/ui/hud-readouts.js");

function load(extra = {}) {
  const timers = [];
  const ctx = { console, Math, Number, Float32Array, setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout() {}, ...extra };
  vm.createContext(ctx);
  // The page loads js/race/sporting-regs.js first (FULL order); blueFlag shares its predicate.
  vm.runInContext(src("js/race/sporting-regs.js"), ctx, { filename: absSrc("js/race/sporting-regs.js") });
  vm.runInContext(src("js/race/race-control.js"), ctx, { filename: absSrc("js/race/race-control.js") });   // flagCueKind reads RaceControl.ID (#7930 m5)
  loadDom(ctx);
  vm.runInContext(SRC + "; this.HudReadouts = HudReadouts;", ctx);
  return { R: ctx.HudReadouts, timers };
}

test("lapsApart / lapGapText: a lap or more is laps", () => {
  const { R } = load();
  assert.equal(R.lapsApart(4999, 5000), 0);
  assert.equal(R.lapsApart(5000, 5000), 1);
  assert.equal(R.lapsApart(10400, 5000), 2);
  assert.equal(R.lapsApart(-6000, 5000), 0);
  assert.equal(R.lapsApart(6000, 0), 0);
  assert.equal(R.lapGapText("▲", "BEA", 1, false), "▲ BEA +1L");
  assert.equal(R.lapGapText("▼", "BEA", 2, true), "▼ +2L");
  // SIGNED (R2-07): a car a lap DOWN spells "-nL", exactly as HudRelative.lapText does.
  assert.equal(R.lapGapText("▼", "BEA", -1, false), "▼ BEA -1L");
  assert.equal(R.lapGapText("▼", "BEA", -3, true), "▼ -3L");
});

test("energy: MJ of the 4 MJ store, deploy/harvest as words; the glyph is CSS (#4270 §5)", () => {
  const { R } = load({ PhysicsConsts: { ES_MJ: 4 } });
  assert.equal(R.ersState(true, 0.5, 0.6), "deploy");
  assert.equal(R.ersState(false, 0.51, 0.5), "harvest");
  assert.equal(R.ersState(false, 0.5, 0.5), "idle");
  assert.equal(R.ersState(false, 0.5, NaN), "idle");
  assert.deepEqual({ ...R.energy(0.8, "idle") }, { text: "3.2 MJ", label: "Energy 3.2 megajoules" });
  // One text length in every state: hud.js hlKey keys the fit on it, and a deploy flip was a full fit.
  assert.deepEqual(["idle", "deploy", "harvest"].map((st) => R.energy(0.5, st).text), ["2.0 MJ", "2.0 MJ", "2.0 MJ"]);
  assert.equal(R.energy(0.5, "harvest").label, "Energy 2.0 megajoules, harvesting");
  // The glyph the text lost: one slot in every state, unseen while idle, ▲ only for harvest.
  const rules = cssRules(read("css/hud.css")), N = "#hud-energy-n::before";
  assert.deepEqual([decl(rules, N, "content"), decl(rules, N, "visibility")], ['"▼ "', "hidden"]);
  assert.equal(decl(rules, "#hud-energy[data-ers] " + N, "visibility"), "visible");
  assert.equal(decl(rules, '#hud-energy[data-ers="harvest"] ' + N, "content"), '"▲ "');
});

test("bbText: the set-up sheet's half-percent steps", () => {
  const { R } = load();
  assert.equal(R.bbText(0.56), "BB 56%");
  assert.equal(R.bbText(0.585), "BB 58.5%");
  assert.equal(R.bbText(null, 0.56), "BB 56%");
});

test("spdPlate: one MPH|KPH plate — never KM/H, settings drive the unit", () => {
  // The mile is AppearanceOpts.KPH_PER_MPH (#11466); this one has no units() or speed().
  const MILE = { KPH_PER_MPH: 1.609344 };
  const { R } = load({ AppearanceOpts: MILE });
  assert.equal(R.spdUnits(), "kmh");
  assert.equal(R.spdUnit(), "KPH");
  assert.equal(R.spdUnit("mph"), "MPH");
  assert.deepEqual({ ...R.spdPlate(287.4, "kmh") }, { n: 287, unit: "KPH" });
  assert.deepEqual({ ...R.spdPlate(287.4, "mph") }, { n: 179, unit: "MPH" });
  assert.deepEqual({ ...R.spdPlate(0, "mph") }, { n: 0, unit: "MPH" });
  assert.deepEqual({ ...R.spdPlate(NaN, "kmh") }, { n: 0, unit: "KPH" });
  // Plate spelling is the short form the wheel LCD uses — not settings' "KM/H".
  assert.doesNotMatch(R.spdUnit("kmh"), /KM\/H/);
  assert.doesNotMatch(R.spdPlate(100, "kmh").unit, /KM\/H/);
  // AppearanceOpts.speed wins for the number when present (same rounding).
  const withAO = load({
    AppearanceOpts: {
      units: () => "mph",
      speed: (kph) => Math.round((Number(kph) || 0) / MILE.KPH_PER_MPH),
    },
  });
  assert.equal(withAO.R.spdUnits(), "mph");
  assert.deepEqual({ ...withAO.R.spdPlate(160.9344) }, { n: 100, unit: "MPH" });
});

test("colourblind HUD cues: flag and sector data attributes when on", () => {
  const A11y = { cuesOn: () => true };
  const { R } = load({ A11yOpts: A11y });
  assert.equal(R.flagCueKind({ level: 1 }, false), "yellow");
  assert.equal(R.flagCueKind({ level: 2 }, false), "vsc");
  assert.equal(R.flagCueKind({ level: 3 }, false), "sc");
  assert.equal(R.flagCueKind({ level: 4 }, false), "red");
  assert.equal(R.flagCueKind(null, true), "blue");
  assert.equal(R.sectorTimingKind(12.3, true, true), "session");
  assert.equal(R.sectorTimingKind(12.3, false, true), "personal");
  assert.equal(R.sectorTimingKind(12.3, false, false), "slow");
  const flag = { dataset: {} };
  R.paintFlag(flag, { caution: { level: 2 } });
  assert.equal(flag.dataset.flagCue, "vsc");
  R.paintFlag(flag, null);
  assert.equal(flag.dataset.flagCue, undefined);
  const row = { dataset: {} };
  R.paintSectorRow(row, 1.2, false, true);
  assert.equal(row.dataset.secTiming, "personal");
  A11y.cuesOn = () => false;
  R.paintSectorRow(row, 1.2, false, true);
  assert.equal(row.dataset.secTiming, undefined);
});

test("blueFlag: only a car a lap up, physically just behind, within ~1.2 s", () => {
  const { R } = load();
  const L = 5000;
  const p = { prog: 2000, speed: 60 };
  const lapper = { code: "VER", prog: 2000 + L - 50, speed: 70 };   // 50 m behind on the road, a lap up
  const sameLap = { code: "HAM", prog: 1950, speed: 70 };           // 50 m behind, same lap: a race, not a flag
  const far = { code: "LEC", prog: 2000 + L - 400, speed: 70 };     // a lap up but 400 m back
  assert.equal(R.blueFlag(p, [p, sameLap, far], L, 25), null);
  assert.equal(R.blueFlag(p, [p, sameLap, far, lapper], L, 25), lapper);
  assert.equal(R.blueFlag(p, [p, { ...lapper, retired: true }], L, 25), null);
  assert.equal(R.blueFlag({ ...p, finished: true }, [lapper], L, 25), null);
});

test("blueFlag: no HUD blue flag where race control has none — pit lane on either car", () => {
  // SportingRegs.blueFlagCar exempts a car in the pit lane; the HUD chip and its spoken
  // "BLUE FLAG, LET … THROUGH" used to show for one race control said did not apply.
  const { R } = load();
  const L = 5000;
  const p = { prog: 2000, speed: 60, pitState: "none" };
  const lapper = { code: "VER", prog: 2000 + L - 50, speed: 70, pitState: "none" };
  assert.equal(R.blueFlag(p, [p, lapper], L, 25), lapper, "control: on track, flagged");
  assert.equal(R.blueFlag(p, [p, { ...lapper, pitState: "entry" }], L, 25), null, "the lapper is in the pit lane");
  assert.equal(R.blueFlag({ ...p, pitState: "box" }, [lapper], L, 25), null, "the player is in the pit lane");
});

test("blueFlag holds a flagged lapper out to 1.6 s: a gap hovering at 1.2 s flags once, not every corner (perf hunt 8)", () => {
  const { R } = load();
  const L = 5000, p = { prog: 2000, speed: 60 };
  const at = (gapS) => ({ code: "VER", prog: 2000 + L - gapS * 70, speed: 70 });   // a lap up, gapS seconds back
  // A lapper sawing 1.1 ↔ 1.3 s behind through a sequence of corners and straights.
  const series = [1.3, 1.25, 1.15, 1.1, 1.25, 1.3, 1.15, 1.28, 1.1, 1.3, 1.22, 1.12];
  const flips = (hold) => {
    let held = null, shown = false, n = 0;
    for (const g of series) {
      const o = at(g);
      const car = R.blueFlag(p, [p, o], L, 25, hold && held ? o : null);
      held = car;
      if (!!car !== shown) { shown = !!car; n++; }
    }
    return n;
  };
  assert.equal(flips(true), 1, "with the hold: one show, no blinking");
  assert.ok(flips(false) > 3, "control: without the held car the same gap series blinks");
  assert.equal(R.blueFlag(p, [p, at(1.5)], L, 25), null, "a NEW car still needs 1.2 s to be flagged");
  const far = at(1.7);
  assert.equal(R.blueFlag(p, [p, far], L, 25, far), null, "a held car past 1.6 s loses the flag");
});

test("lapTrace: adopts a lap only when it became the new best, then interpolates", () => {
  const { R } = load();
  const tr = R.lapTrace(), L = 1000;
  const c = { lap: 0, s: 990, lapTime: 3, best: Infinity, lastLap: 0 };
  tr.sample(c, L);
  // Lap 1: 50 m/s, so t = s / 50.
  c.lap = 1;
  for (let s = 0; s <= 995; s += 5) { c.s = s; c.lapTime = s / 50; tr.sample(c, L); }
  assert.equal(tr.has(), false, "no reference until a lap completes");
  c.lap = 2; c.s = 1; c.lapTime = 0.02; c.best = 20; c.lastLap = 20; tr.sample(c, L);
  assert.equal(tr.has(), true);
  assert.ok(Math.abs(tr.timeAt(500) - 10) < 1e-3);
  assert.ok(Math.abs(tr.timeAt(2.5) - 0.05) < 1e-3, "before the first sample interpolates from the line");
  // Lap 2 is slower (40 m/s) and NOT a best: the reference stays lap 1.
  for (let s = 5; s <= 995; s += 5) { c.s = s; c.lapTime = s / 40; tr.sample(c, L); }
  c.lap = 3; c.s = 1; c.lapTime = 0.02; c.lastLap = 25; tr.sample(c, L);
  assert.ok(Math.abs(tr.timeAt(500) - 10) < 1e-3, "a slower lap never replaces the best");
  // A teleport mid-lap spoils the lap even if it would have been a best.
  c.s = 5; c.lapTime = 0.1; tr.sample(c, L);
  c.s = 600; c.lapTime = 0.2; tr.sample(c, L);
  for (let s = 605; s <= 995; s += 5) { c.s = s; c.lapTime = 0.2 + (s - 600) / 60; tr.sample(c, L); }
  c.lap = 4; c.s = 1; c.lapTime = 0.02; c.best = 7; c.lastLap = 7; tr.sample(c, L);
  assert.ok(Math.abs(tr.timeAt(500) - 10) < 1e-3, "a teleported lap is not a reference");
  tr.reset();
  assert.equal(tr.has(), false);
});

test("lapTrace: a jump back across the line with no lap counted spoils the lap; a short reverse does not", () => {
  const { R } = load();
  const L = 1000;
  // Lap 1 to s = 900, back to `back`, then on to the flag as a new best.
  const run = (back) => {
    const tr = R.lapTrace(), c = { lap: 1, s: 0, lapTime: 0, best: Infinity, lastLap: 0 };
    for (let s = 0; s <= 900; s += 5) { c.s = s; c.lapTime = s / 50; tr.sample(c, L); }
    for (let s = back; s <= 995; s += 5) { c.s = s; c.lapTime = 18 + (s - back) / 50; tr.sample(c, L); }
    c.lap = 2; c.s = 1; c.lapTime = 0.02; c.best = c.lastLap = 38; tr.sample(c, L);
    return { tr, c };
  };
  assert.equal(run(750).tr.has(), true, "control: 150 m back is a reverse, still one lap");
  const { tr, c } = run(5);
  assert.equal(tr.has(), false, "900 m back across the line is not one lap");
  // The spoil is that lap's only: the next clean best is adopted.
  for (let s = 5; s <= 995; s += 5) { c.s = s; c.lapTime = s / 50; tr.sample(c, L); }
  c.lap = 3; c.s = 1; c.lapTime = 0.02; c.best = c.lastLap = 20; tr.sample(c, L);
  assert.ok(Math.abs(tr.timeAt(500) - 10) < 1e-3, "the next lap records again");
});

test("speaker: position held 2 s, one line per 2 s, yields to the radio", () => {
  const { R, timers } = load();
  const live = { textContent: "" };
  const sp = R.speaker(live);
  const fmt = (t) => t.toFixed(1);
  const flush = () => { while (timers.length) timers.shift()(); };
  sp.tick(0, { rank: 5, of: 20, best: Infinity }, fmt);            // grid slot: baseline, silent
  sp.tick(100, { rank: 4, of: 20, best: Infinity }, fmt);
  sp.tick(1500, { rank: 3, of: 20, best: Infinity }, fmt);          // still scrapping
  assert.equal(sp.tick(3000, { rank: 3, of: 20, best: Infinity }, fmt), null, "not held 2 s yet");
  assert.equal(sp.tick(3600, { rank: 3, of: 20, best: Infinity }, fmt), "Position 3 of 20");
  flush();
  assert.equal(live.textContent, "Position 3 of 20");
  // The radio writes the region: a new line waits FOREIGN_MS after it.
  sp.tick(4000, { rank: 3, of: 20, best: 90 }, fmt);                // first best: no line
  live.textContent = "ENGINEER: BOX THIS LAP";
  sp.tick(6000, { rank: 3, of: 20, best: 88 }, fmt);
  assert.equal(sp.tick(6100, { rank: 3, of: 20, best: 88 }, fmt), null, "yields to the radio line");
  assert.equal(sp.tick(7600, { rank: 3, of: 20, best: 88 }, fmt), "New best lap, 88.0");
});

test("source: display-only — no Tracks / curvature / racing line, no car writes", () => {
  const code = SRC.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(code, /\bTracks\b|\bcurvature\b|\bkCur\b|racingLine|DrivingLine/);
  assert.doesNotMatch(code, /\b(?:c|o|player)\.(?:speed|energy|prog|s|lap|best)\s*=[^=]/);
});

// ── hud.js wiring, on the mini-dom harness (the hud-feel shape) ──────────────
function boot(opts = {}) {
  const dom = makeDom();
  if (opts.fonts) dom.document.fonts = opts.fonts;
  const rawCreate = dom.document.createElement;
  dom.document.createElement = (tag) => { const el = rawCreate(tag); if (String(tag).toLowerCase() === "canvas") el.getContext = () => new Proxy({}, { get: () => () => {}, set: () => true }); return el; };
  const timers = [];
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, WeakSet, RegExp, Date, parseFloat, parseInt, isFinite, Infinity, Float32Array,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: dom.document, innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    M4: { clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)) },
    PhysicsConsts: { IDLE_RPM: 5000, MAX_RPM: 15000, ES_MJ: 4 },
    Ghost: { hasGhost: () => false, timeAt: () => null, at: () => null },
    Teams: { ink: (t) => t && t.color },
    GhostShare: { hasGuest: () => false, timeAt: () => null, at: () => null },
    TrackMaps: { drsZones: () => [], sectorColors: () => ["#ffd700", "#c0c0c0", "#cd9b5a"], drawStartFinish() {}, drawCarMarker() {} },
    setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout: () => {},
    performance: { now: () => 1000 },
    ...(opts.sandbox || {}),
  };
  sb.window = sb;
  vm.runInNewContext(src("js/ui/live-region.js"), sb, { filename: absSrc("js/ui/live-region.js") });
  vm.runInNewContext(src("js/race/sporting-regs.js"), sb, { filename: absSrc("js/race/sporting-regs.js") });   // blueFlag's one predicate (FULL loads it first)
  loadDom(sb);
  vm.runInNewContext(src("js/race/race-control.js").replace(/^const RaceControl\b/m, "var RaceControl"), sb, { filename: absSrc("js/race/race-control.js") });   // flag LEVEL/LABEL/ID (#7930 m5)
  vm.runInNewContext(src("js/ui/hud-readouts.js"), sb, { filename: absSrc("js/ui/hud-readouts.js") });
  vm.runInNewContext(src("js/ui/hud-minimap.js"), sb, { filename: absSrc("js/ui/hud-minimap.js") });   // GameHud.create builds its HudMinimap (#1656)
  loadDom(sb);
  vm.runInNewContext(src("js/ui/hud-radio-lane.js"), sb, { filename: absSrc("js/ui/hud-radio-lane.js") });   // …and its HudRadioLane (#3261)
  loadDom(sb);
  vm.runInNewContext(src("js/ui/hud-fit.js"), sb, { filename: absSrc("js/ui/hud-fit.js") });
  vm.runInNewContext(src("js/ui/hud.js"), sb, { filename: absSrc("js/ui/hud.js") });
  vm.runInNewContext(src("js/race/overtake-mode.js"), sb, { filename: absSrc("js/race/overtake-mode.js") });
  const $ = (id) => dom.byId(id);
  const els = {
    pos: $("hud-pos"), lap: $("hud-lap"), time: $("hud-time"), best: $("hud-best"),
    speed: $("hud-speed-n"), energy: $("hud-energy-fill"), ot: $("hud-ot"), aero: $("hud-aero"),
    btnOT: $("btn-ot"), btnAero: $("btn-aero"),
    gapA: $("hud-gap-ahead"), gapB: $("hud-gap-behind"), hudSectors: $("hud-sectors"),
    flag: $("hud-flag"), minimap: $("minimap"), gear: $("hud-gear"), rpmFill: $("hud-rpm-fill"), tach: $("hud-tach"),
    announceLive: $("announce-live"),
  };
  { const box = dom.document.createElement("div"), lbl = dom.document.createElement("div");   // the shell's POS plate: label + value
    lbl.classList.add("hud-label"); lbl.textContent = "POS"; box.appendChild(lbl); box.appendChild(els.pos); }
  els.minimap.getContext = () => opts.mm || new Proxy({}, { get: () => () => {}, set: () => true });
  const mk = (o) => ({ team: { id: "t1", color: [1, 0, 0] }, lap: 1, lapTime: 12, best: Infinity, speed: 50, energy: 0.5, gear: 3, rpm: 5000,
    otT: 0, otE: 0, aeroX: 0, s: 10, prog: 10, retired: false, ...o });
  const player = mk({ code: "YOU", rank: 2, brakeBias: 0.565 });
  const rival = mk({ code: "BEA", rank: 1, prog: 10 + 1000 + 300 });
  const G = {
    els, player, cars: [rival, player], ranked: [rival, player], timeTrial: false, state: "race", session: "race",
    lapsTarget: 5, track: { map: [[0, 0], [0.5, 0.5], [1, 1]], total: 1000, def: {} },
    sectorLast: [null, null, null], sectorBests: [Infinity, Infinity, Infinity], fieldSectorBests: [Infinity, Infinity, Infinity],
    aeroZones: [{}], ttRecord: Infinity,
    fmtTime: (t) => (isFinite(t) && t > 0 ? t.toFixed(2) : "-"),
    dashKph: (v) => v * 3.6, vTop: () => 90, otEnabled: () => true, cssCol: () => "#f00",
  };
  const hud = sb.GameHud.create(G);
  const flush = () => { while (timers.length) timers.shift()(); };
  return { dom, $, els, player, rival, G, hud, sb, timers, flush, tick: () => hud.updateHud(true), frame: (ms) => hud.updateHud(false, ms) };
}

test("hud.js: a car a lap up reads +1L, not distance ÷ speed", () => {
  const { els, rival, player, tick } = boot();
  tick();
  assert.equal(els.gapA.textContent, "▲ BEA +1L");
  rival.prog = player.prog + 100; tick();
  assert.match(els.gapA.textContent, /^▲ BEA 2\.00s$/, "back to seconds (2 dp under ~10 s), with no EMA carried from the lap");
});

test("hud.js: gear, tach and speed update every frame; the clock stays at 10 Hz", () => {
  const { els, player, frame, tick } = boot();
  tick();
  player.gear = 4; player.speed = 60; player.lapTime = 13;
  frame(16);
  assert.equal(els.gear.textContent, "4");
  assert.equal(els.speed.textContent, "216");
  assert.equal(els.time.textContent, "12.00", "the lap clock is still on the 10 Hz tick");
});

test("hud.js: SPD unit plate is MPH|KPH (matches wheel LCD), not KM/H", () => {
  const { $, player, frame, sb, dom } = boot();
  // mini-dom auto-creates ids flat under body — mirror the shell tree so
  // paintInstruments can find .hud-unit beside #hud-speed-n.
  const wrap = $("hud-speed"), n = $("hud-speed-n");
  const unit = dom.document.createElement("span");
  unit.className = "hud-unit";
  unit.textContent = "KM/H";   // AppearanceOpts.applyReadability's settings copy
  wrap.appendChild(n);
  wrap.appendChild(unit);
  player.speed = 50; frame(16);
  assert.equal(n.textContent, "180");
  assert.equal(unit.textContent, "KPH", "float plate re-asserted to KPH every frame");
  // MPH setting: spdPlate reads AppearanceOpts live; number + plate flip together.
  sb.AppearanceOpts = {
    units: () => "mph",
    speed: (kph) => Math.round((Number(kph) || 0) / 1.609344),
    hudUsesTeam: () => true,
    menuAccent: () => "brand",
    applyMenuAccent() {},
    applyHudAccent() {},
  };
  assert.deepEqual({ ...sb.HudReadouts.spdPlate(160.9344) }, { n: 100, unit: "MPH" });
  player.speed = 160.9344 / 3.6; frame(16);   // dashKph(v)=v*3.6 → 160.9344
  assert.equal(n.textContent, "100");
  assert.equal(unit.textContent, "MPH");
  assert.doesNotMatch(unit.textContent, /KM\/H/);
});

test("hud.js: ENERGY number + state, BB chip, the energy fill has its own colour", () => {
  const { $, player, tick } = boot();
  tick();
  assert.equal($("hud-energy-n").textContent, "2.0 MJ");
  player.deploying = true; tick();
  assert.equal($("hud-energy-n").textContent, "2.0 MJ", "the deploy glyph is css/hud.css ::before, not text");
  assert.equal($("hud-energy").dataset.ers, "deploy");
  assert.equal($("hud-bb").textContent, "BB 56.5%");
  const css = read("css/hud.css");
  assert.match(css, /#hud-energy-fill \{ background: linear-gradient\(90deg in oklab, var\(--edit-fill\), var\(--edit-ink\)\); \}/);
});

test("hud.js: Overtake push does not set data-ers=deploy (#14971 R14)", () => {
  const { $, els, player, tick } = boot();
  player.energy = 0.5;
  player.deploying = true;
  player.otT = 2;
  tick();
  tick();
  assert.notEqual($("hud-energy").dataset.ers, "deploy");
  assert.equal(els.ot.textContent.startsWith("OVERTAKE"), true, "the OT chip stays the Overtake cue");
});

test("hud.js: race DELTA appears once a best lap exists, without a ghost", () => {
  const { $, player, G, frame, tick } = boot();
  G.cars = [player]; G.ranked = [player];
  player.lap = 1;
  for (let s = 0; s <= 995; s += 5) { player.s = s; player.lapTime = s / 50; frame(16); }
  tick();
  // The slot is RESERVED on the opening lap (invisible, data-pending), so the
  // centred tower does not re-centre when the first number arrives.
  assert.equal($("hud-delta").hidden, false, "the DELTA box keeps its place in the tower");
  assert.equal($("hud-delta").dataset.pending, "", "…invisible while nothing compares against it");
  player.lap = 2; player.s = 1; player.lapTime = 0.02; player.best = 20; player.lastLap = 20; frame(16);
  player.s = 500; player.lapTime = 10.5; tick();
  assert.equal($("hud-delta").hidden, false);
  assert.equal($("hud-delta").dataset.pending, undefined, "a number: visible");
  assert.equal($("hud-delta-n").textContent, "+0.500");
  assert.equal($("hud-delta").dataset.ref, "best");
});

test("shell: every .hud-top box has an id the hide rules key on; no nth-child left", () => {
  const shell = read("index.html"), css = read("css/hud.css"), hud = read("js/ui/hud.js");
  for (const id of ["hud-box-pos", "hud-box-lap", "hud-box-time", "hud-box-best", "hud-delta"])
    assert.match(shell, new RegExp(`class="hud-box" id="${id}"`));
  assert.doesNotMatch(css, /\.hud-box:nth-child/);
  assert.match(css, /body\[data-hud-hide~="best"\] #hud-box-best/);
  assert.doesNotMatch(hud, /innerHTML/, "#hud-delta is static markup now");
});

// ── #announce-live has ONE writer (js/ui/live-region.js) ─────────────────────
// Three voices each did "clear, then write 60 ms later" on their own timer, so
// two in one tick landed ~1 ms apart and the first was replaced before any
// reader saw it. One timer and a priority queue: flag > penalty > save > radio > spotter > HUD.
function loadRegion() {
  const timers = [];
  let t = 0;
  const live = { textContent: "" };
  let id = 0;
  const ctx = { Math, String, Object, setTimeout: (fn, ms) => { timers.push({ fn, ms, id: ++id }); return id; },
    clearTimeout: (h) => { const i = timers.findIndex((x) => x.id === h); if (i >= 0) timers.splice(i, 1); },
    performance: { now: () => t }, document: { getElementById: (id) => (id === "announce-live" ? live : null) } };
  vm.createContext(ctx);
  vm.runInContext(src("js/ui/live-region.js") + "; this.LiveRegion = LiveRegion;", ctx, { filename: absSrc("js/ui/live-region.js") });
  // Run the next timer; returns the region's text after it.
  const step = () => { const x = timers.shift(); if (x) { t += x.ms; x.fn(); } return live.textContent; };
  return { L: ctx.LiveRegion, live, step, timers, advance: (ms) => { t += ms; } };
}

test("LiveRegion: a flag and a radio call in one tick are BOTH read, the flag first", () => {
  const { L, live, step } = loadRegion();
  assert.equal(L.say("ENGINEER: BOX THIS LAP", "race"), true, "an idle region starts the line at once");
  assert.equal(live.textContent, "", "cleared first, so a repeat is still a change");
  assert.equal(L.say("RACE CONTROL: SAFETY CAR", "flag"), true, "the flag jumps a radio line that is not yet written");
  assert.equal(step(), "RACE CONTROL: SAFETY CAR", "the radio's beat was cancelled; the flag is written after its own");
  assert.deepEqual([...L.state().queued], ["radio:ENGINEER: BOX THIS LAP"], "the radio waits its turn — not lost");
  assert.equal(step(), "", "after the hold, the region clears for the next line");
  assert.equal(step(), "ENGINEER: BOX THIS LAP");
});

test("LiveRegion: a lower-priority line waits out the hold; stale HUD lines are dropped", () => {
  const { L, live, step, advance } = loadRegion();
  L.say("RACE CONTROL: YELLOW FLAG", "flag");
  step();                                            // written
  assert.equal(L.say("Position 3 of 20", "hud"), false, "the HUD waits behind a flag");
  assert.equal(L.say("Position 2 of 20", "hud"), false);
  assert.deepEqual([...L.state().queued], ["hud:Position 2 of 20"], "a newer HUD line supersedes the queued one");
  assert.equal(live.textContent, "RACE CONTROL: YELLOW FLAG", "the flag holds the region");
  step(); step();
  assert.equal(live.textContent, "Position 2 of 20");
  // A penalty arriving while a HUD line HOLDS cuts the hold short: the HUD line was already read.
  assert.equal(L.say("RACE CONTROL: 5 SECOND PENALTY", "penalty-hit"), true);
  step();
  assert.equal(live.textContent, "RACE CONTROL: 5 SECOND PENALTY");
  L.say("Position 1 of 20", "hud");
  advance(6000);                                     // read too late to mean anything
  step();
  assert.equal(L.state().phase, "idle", "a HUD line queued past its shelf life is dropped, not read late");
  assert.equal(live.textContent, "RACE CONTROL: 5 SECOND PENALTY", "the region is left as it was");
  L.say("ENGINEER: PUSH", "race"); L.reset();
  assert.deepEqual(JSON.parse(JSON.stringify(L.state())), { phase: "idle", current: null, queued: [] }, "a new session starts empty");
  assert.equal(live.textContent, "", "reset clears #announce-live so browse mode keeps no race call");
});

test("LiveRegion: a delayed write drops expired lines and starts fresh news immediately", () => {
  for (const [kind, limit] of [["hud", 4000], ["radio", 10000]]) {
    const { L, step, advance } = loadRegion();
    L.say("Old call", kind);
    advance(limit); // a suspended tab resumes before the write timer fires
    L.say("Fresh call", kind);
    assert.equal(step(), "", kind + " expired before the write");
    assert.equal(step(), "Fresh call", "no hold for the discarded line");
    step();
    assert.equal(L.state().phase, "idle");
  }
  const { L, step, advance } = loadRegion();
  L.say("Safety car", "flag");
  advance(11000);
  assert.equal(step(), "Safety car", "urgent calls have no expiry");
});

// #14714: a spotter call shared the "hud" kind, so a position readout removed a queued "car left".
test("LiveRegion: only a newer spotter call replaces a queued one, and it still goes stale", () => {
  const { L, live, step, advance } = loadRegion();
  L.say("YELLOW FLAG", "flag");
  step();                                            // written: everything below queues
  L.say("SPOTTER: Car left", "spotter");
  L.say("Position 3 of 20", "hud");
  assert.deepEqual([...L.state().queued], ["spotter:SPOTTER: Car left", "hud:Position 3 of 20"], "the readout waits behind the call");
  L.say("SPOTTER: Clear", "spotter");
  assert.deepEqual([...L.state().queued], ["spotter:SPOTTER: Clear", "hud:Position 3 of 20"], "a newer call replaces the older one only");
  step();
  assert.equal(step(), "SPOTTER: Clear");
  L.say("SPOTTER: Car right", "spotter");
  advance(4000);
  step();
  assert.equal(L.state().phase, "idle", "a call queued past its shelf life is dropped, not read late");
  assert.equal(live.textContent, "SPOTTER: Clear");
});

// UI-05 (hunt2): a flag preempting a HUD line mid-beat re-queues that older
// line, and the re-queue used to delete the NEWER HUD line already waiting.
test("LiveRegion: a HUD line pushed back by a flag never supersedes a newer queued one", () => {
  const { L, step } = loadRegion();
  L.say("P5", "hud");                                // written (beat)
  L.say("P4", "hud");                                // newer, queued
  assert.equal(L.say("YELLOW FLAG", "flag"), true, "the flag preempts the beat");
  assert.deepEqual([...L.state().queued], ["hud:P4"], "the newer position waits; the stale P5 is dropped");
  assert.equal(step(), "YELLOW FLAG");
  step();
  assert.equal(step(), "P4", "after the flag the reader hears the current position");
});

// Bug hunt 2 F11: MAX_Q's comment says a burst drops its "least urgent, OLDEST lines", but the
// queue is sorted newest-last within a priority and queue.pop() dropped the NEWEST. For a
// reader that is backwards (the stale-line rule already prefers the current news), so the
// oldest of the lowest priority goes.
test("LiveRegion: a burst past MAX_Q drops the least urgent, OLDEST line (not the newest)", () => {
  const { L } = loadRegion();
  L.say("R0", "radio");                              // written (beat) - owns the region
  for (const t of ["R1", "R2", "R3", "R4", "R5"]) L.say(t, "radio");
  assert.deepEqual([...L.state().queued], ["radio:R2", "radio:R3", "radio:R4", "radio:R5"], "R1, the oldest, was dropped");
  L.say("H1", "hud");                                // lower priority than every queued radio line...
  assert.ok(!L.state().queued.includes("hud:H1"), "...so it is the one dropped, not a radio line");
  assert.deepEqual([...L.state().queued], ["radio:R2", "radio:R3", "radio:R4", "radio:R5"]);
});

// #16647 m1: UiLayers.top() reads computed styles, and a card was shown a moment before, so asking restyles the page.
test("LiveRegion: with no dialog open a line never asks which layer is on top", () => {
  const live = { textContent: "" }, root = {}, timers = [];
  const dialog = (id, kids = []) => {
    const d = { id, twin: null, contains: (n) => n === d || kids.includes(n),
      querySelector: () => d.twin, appendChild: (n) => { d.twin = n; } };
    return d;
  };
  let open = [], top = null, asked = 0;
  const ctx = vm.createContext({ setTimeout: (fn) => timers.push(fn), clearTimeout() {},
    UiLayers: { top: () => { asked++; return top; } },
    document: { documentElement: root, querySelectorAll: (q) => (q === ":modal" ? open : []), getElementById: () => live,
      createElement: () => ({ textContent: "", setAttribute() {} }) } });
  vm.runInContext(src("js/ui/live-region.js") + "; this.LiveRegion = LiveRegion;", ctx, { filename: absSrc("js/ui/live-region.js") });
  const say = (text) => { ctx.LiveRegion.reset(); timers.length = 0; ctx.LiveRegion.say(text, "flag"); timers.shift()(); };

  say("YELLOW FLAG");
  assert.equal(live.textContent, "YELLOW FLAG");
  open = [root];
  say("GREEN FLAG");
  assert.equal(live.textContent, "GREEN FLAG", "a fullscreen page is not a dialog");
  assert.equal(asked, 0, "no dialog: nothing to rank");

  // PAUSE over the standings: #pausemenu comes first in the document but is the one on top.
  const pause = dialog("pausemenu"), standings = dialog("standings");
  open = [pause, standings]; top = pause;
  say("SAFETY CAR");
  assert.equal(pause.twin.textContent, "SAFETY CAR", "the top dialog speaks");
  assert.equal(standings.twin, null, "the covered one stays silent");
  open = [standings]; top = standings;
  say("RED FLAG");
  assert.equal(standings.twin.textContent, "RED FLAG", "a lone dialog speaks");
});

test("hud.js: the flag and the radio go through the one writer", () => {
  const hud = read("js/ui/hud.js"), game = read("js/game.js"), ro = read("js/ui/hud-readouts.js");
  const sel = read("js/ui/select-screen.js");   // the SESSION ONLY warning, the fourth voice
  for (const [name, code] of [["hud.js", hud], ["game.js", game], ["hud-readouts.js", ro], ["select-screen.js", sel]]) {
    assert.doesNotMatch(code, /setTimeout\(\(\) => \{ live\.textContent =/, `${name} must not time its own #announce-live write`);
    if (name === "hud.js") assert.match(code, /typeof LiveRegion !== "undefined"\) LiveRegion\.say\(said, "flag"\)/, "hud.js speaks flags through LiveRegion");
    else assert.match(code, /LiveRegion\.say\(/, `${name} speaks through LiveRegion`);
  }
  assert.match(read("js/race/announce-banner.js"), /LiveRegion\.say\(said, kind\)/);
  assert.match(ro, /LiveRegion\.say\(said, "hud"\)/);
  assert.match(sel, /LiveRegion\.say\(text, "save"\)/);
});

// ── the timing tower and its chips ────────────────────────────────────────────
test("hud.js: POS is session-aware — REC in a time trial, Q in qualifying, PRAC in practice, rank/field in a race", () => {
  const { els, G, tick } = boot();
  tick();
  assert.equal(els.pos.textContent, "2/2");
  G.session = "quali"; G.cars = [G.player]; tick();
  assert.equal(els.pos.textContent, "Q", "qualifying's field is the player alone: never 1/1");
  G.session = "race"; G.practice = true; G.cars = [G.rival || G.cars[0], G.player]; tick();
  assert.equal(els.pos.textContent, "PRAC", "practice ranks road order with nothing at stake");
  G.practice = false; G.timeTrial = true; tick();
  const label = () => els.pos.parentElement.querySelector(".hud-label").textContent;
  assert.equal(label(), "REC", "a time trial has no position: the plate names the record");
  assert.equal(els.pos.textContent, "\u2014", "no record yet");
  G.ttRecord = 75; tick();
  assert.equal(els.pos.textContent, "75.00");
  G.timeTrial = false; tick();
  assert.equal(label(), "POS");
});

test("hud.js: one delta in a time trial — the gaps plate keeps LAST and names a rival ghost, not a second GHOST ±s", () => {
  const { els, G, player, tick } = boot();
  G.timeTrial = true; G.cars = [player]; tick();
  assert.equal(els.gapA.textContent, "", "nothing before a lap is done");
  assert.equal(els.gapB.textContent, "", "REC moved to the POS plate");
  player.lastLap = 80; tick();
  assert.equal(els.gapA.textContent, "LAST 80.00");
  assert.doesNotMatch(els.gapA.textContent + els.gapB.textContent, /GHOST [+-]/);
});

test("hud.js: POS in the countdown is the grid slot, not '-/N' (#5883)", () => {
  const { els, player, tick } = boot();
  player.rank = 0; player.gridPos = 2; tick();   // rank is only computed once the race is green
  assert.equal(els.pos.textContent, "2/2");
  player.gridPos = undefined; tick();
  assert.equal(els.pos.textContent, "-/2", "no rank and no grid slot still reads '-'");
});

test("hud.js: the gap chips carry no sign — the arrow is the direction, as RELATIVE agrees", () => {
  const { els, rival, player, tick } = boot();
  rival.prog = player.prog + 100; tick();
  assert.match(els.gapA.textContent, /^▲ BEA \d+\.\d{1,2}s$/, "no '+' on the ahead chip (RELATIVE reads ahead as '-')");
  rival.prog = player.prog + 1000 + 300; tick();
  assert.equal(els.gapA.textContent, "▲ BEA +1L", "laps keep RELATIVE's own '+1L' (a lap up)");
});

test("hud.js: the same car lapping the player AGAIN is a new blue flag, spoken again", () => {
  const { els, rival, player, G, tick, flush } = boot();
  const live = els.announceLive;
  G.track.total = 1000; player.prog = 2000; player.speed = 60; rival.speed = 70;
  rival.prog = player.prog + 1000 - 20;              // 20 m behind on the road, a lap up
  tick(); flush();
  assert.equal(els.flag.textContent, "BLUE FLAG BEA");
  assert.equal(live.textContent, "RACE CONTROL: BLUE FLAG, LET BEA THROUGH");
  live.textContent = "";
  tick(); flush();
  assert.equal(live.textContent, "", "a steady blue flag is not re-spoken every tick");
  rival.prog = player.prog + 1000 + 200; tick(); flush();   // it is through
  assert.equal(els.flag.hidden, true);
  rival.prog = player.prog + 2000 - 20; tick(); flush();    // a lap later it comes round again
  assert.equal(live.textContent, "RACE CONTROL: BLUE FLAG, LET BEA THROUGH", "the second lapping is called too");
});

test("hud.js: the flag chip counts the give-back window down and names the car, without re-speaking the flag", () => {
  const { els, G, tick, flush } = boot();
  const live = els.announceLive;
  let cn = { level: 3, sector: -1, owed: 0, owedT: 0, owedCode: null };
  G.cautionInfo = () => cn;
  tick(); flush();
  assert.equal(els.flag.textContent, "SAFETY CAR");
  assert.equal(live.textContent, "RACE CONTROL: SAFETY CAR");
  live.textContent = "";
  cn = { ...cn, owed: 1, owedT: 4.9, owedCode: "VER" };
  tick(); flush();
  assert.equal(els.flag.textContent, "SC · LET VER BY 5s", "the window is on the chip, short enough for a phone");
  cn = { ...cn, owedT: 3.2 }; tick(); flush();
  assert.equal(els.flag.textContent, "SC · LET VER BY 4s", "…and counts down at the HUD tick");
  assert.equal(live.textContent, "", "a countdown is not a new flag: nothing re-spoken");
  cn = { ...cn, level: 2, owed: 2, owedT: 1.5 }; tick(); flush();
  assert.equal(els.flag.textContent, "VSC · LET VER +1 BY 2s", "two places owed: the first car and a count");
  // The window outlives the caution (sporting-regs keeps it): the chip stays up.
  cn = { level: 0, sector: -1, owed: 1, owedT: 0.4, owedCode: "VER" }; tick(); flush();
  assert.equal(els.flag.hidden, false, "green flag, place still owed: the chip stays");
  assert.equal(els.flag.textContent, "LET VER BY 1s");
  cn = { level: 0, sector: -1, owed: 0, owedT: 0, owedCode: null }; tick(); flush();
  assert.equal(els.flag.hidden, true, "given back (or charged): the chip goes");
});

test("hud.js: the LIMITS chip carries ANY time penalty as +Ns, a caution-pass one included", () => {
  const { $, els, player, dom, tick } = boot();
  const chip = $("hud-limits"), dots = dom.document.createElement("span");
  dots.className = "limits-dots"; chip.appendChild(dots); chip.hidden = true;
  els.hudLimits = chip;
  tick();
  assert.equal(chip.hidden, true, "no strike, no penalty: no chip");
  player.penalty = 10;                               // +10 s, overtaking under caution — no strike
  tick();
  assert.equal(chip.hidden, false, "a caution-pass penalty shows though cutWarn is 0");
  assert.equal(dots.textContent, "○○○○ +10s");
  assert.equal(chip.classList.contains("limits-warn"), true);
  player.cutWarn = 4; player.penalty = 15;           // the 4th strike's +5 s on top
  tick();
  assert.equal(dots.textContent, "●●●● +15s");
  assert.equal(chip.classList.contains("limits-hot"), true);
  assert.equal(chip.classList.contains("limits-warn"), false);
  player.cutWarn = 1; player.penalty = 0;
  tick();
  assert.equal(dots.textContent, "●○○○", "a strike with no penalty reads as before");
});

test("hud.js: resetRace clears the chips' carried state — team bar, tow, pit window, ghost tint", () => {
  const { els, G, player, rival, hud, tick } = boot();
  G.pits = { windowOf: () => "P12" };
  player.towing = 1; rival.prog = player.prog + 100;
  tick();
  assert.notEqual(els.gapA.style.getPropertyValue("--gap-team"), "");
  assert.equal(els.gapA.dataset.tow, "1");
  assert.equal(els.gapA.dataset.pit, "P12");
  hud.resetRace();
  assert.equal(els.gapA.style.getPropertyValue("--gap-team"), "", "the last race's neighbour bar is gone");
  assert.equal(els.gapA.dataset.tow, undefined);
  assert.equal(els.gapA.dataset.pit, undefined);
  assert.equal(els.gapA.style.color || "", "", "and no time-trial ghost tint survives into a race");
});

// ── round 2 (B6): R2-06 signed deltas, R2-07 lap-down spelling, S4 run-up clock, PERF-2 lane memo ──
test("R2-07: the chip behind a car a lap DOWN says -1L, REL's own spelling for it", () => {
  const { els, rival, player, G, tick } = boot();
  const rel = { Teams: { ink: (t) => t && t.color }, Math, Number, Object, Array, Infinity, isFinite };
  loadDom(rel);
  vm.runInNewContext(src("js/ui/hud-relative.js") + "; this.HudRelative = HudRelative;", rel, { filename: absSrc("js/ui/hud-relative.js") });
  const back = { ...player, code: "BEA", rank: 3, prog: player.prog - 1300, s: 0 };
  G.cars = [rival, player, back]; G.ranked = [rival, player, back];
  tick();
  assert.equal(els.gapA.textContent, "▲ BEA +1L", "a car a lap up (slot 0)");
  assert.equal(els.gapB.textContent, "▼ BEA -1L", "a car a lap down (slot 1)");
  assert.equal(els.gapB.textContent.split(" ").pop(), rel.HudRelative.lapText(-1), "chip and REL agree for a lap down");
  assert.equal(els.gapA.textContent.split(" ").pop(), rel.HudRelative.lapText(1), "and for a lap up");
});

// ── #16379: the OVERTAKE button's gap, and a time penalty counted against the car behind ──
test("#16379: the OVERTAKE button carries the cue only while Overtake is open, else OT", () => {
  const { els, sb, G, player, tick } = boot();
  tick(); assert.equal(els.btnOT.textContent, "OT");
  sb.HudReadouts.otCue.text = "0.8 \u2713";
  tick(); assert.equal(els.btnOT.textContent, "0.8 \u2713");
  G.otEnabled = () => false; tick(); assert.equal(els.btnOT.textContent, "OT", "closed");
  G.otEnabled = () => true; tick(); assert.equal(els.btnOT.textContent, "0.8 \u2713");
  player.retired = true; tick(); assert.equal(els.btnOT.textContent, "OT", "retired: no stale mark");
  player.retired = false; G.state = "cooldown"; tick(); assert.equal(els.btnOT.textContent, "OT", "after the race");
});

function withBehind(metres, over = {}) {
  const b = boot(), back = { ...b.player, code: "PIA", rank: 3, prog: b.player.prog - metres, s: 0, ...over };
  b.G.cars = [b.rival, b.player, back]; b.G.ranked = b.G.cars.slice();
  b.player.rank = 2; b.back = back;
  return b;
}
test("#16379: with no penalty the row behind is the plain gap", () => {
  const { els, tick } = withBehind(160);
  tick();
  assert.equal(els.gapB.textContent, "\u25bc PIA 3.20s");
  assert.equal(els.gapB.dataset.pen, undefined);
});
test("#16379: a penalty counts up against the gap, turns safe past it, and a second one reopens it", () => {
  const { els, player, tick, G, hud } = withBehind(160);
  player.penalty = 5; tick();
  assert.equal(els.gapB.textContent, "\u25bc 3.2 / 5.0");
  assert.equal(els.gapB.dataset.pen, "open");
  const far = withBehind(310); far.player.penalty = 5; far.tick();
  assert.equal(far.els.gapB.textContent, "\u25bc 6.2 / 5.0");
  assert.equal(far.els.gapB.dataset.pen, "safe");
  far.player.penalty = 10; far.tick();
  assert.equal(far.els.gapB.textContent, "\u25bc 6.2 / 10.0");
  assert.equal(far.els.gapB.dataset.pen, "open");
  // Nothing outside a race, and nothing with no car behind.
  G.session = "quali"; tick(); assert.equal(els.gapB.dataset.pen, undefined, "qualifying");
  G.session = "race"; G.practice = true; tick(); assert.equal(els.gapB.dataset.pen, undefined, "practice");
  G.practice = false; tick(); assert.equal(els.gapB.dataset.pen, "open");
  G.timeTrial = true; hud.resetRace(); tick(); assert.equal(els.gapB.dataset.pen, undefined, "time trial");
  G.timeTrial = false; tick(); assert.equal(els.gapB.dataset.pen, "open");
  G.ranked.pop(); tick();
  assert.equal(els.gapB.textContent, ""); assert.equal(els.gapB.dataset.pen, undefined, "no car behind");
});
test("#16379: a lapped car behind cannot take the place: -1L, and safe", () => {
  const { els, player, tick } = withBehind(1300);
  player.penalty = 30; tick();
  assert.equal(els.gapB.textContent, "\u25bc PIA -1L");
  assert.equal(els.gapB.dataset.pen, "safe");
});
test("#16379: a player stopped on track or in the pits never reads safe", () => {
  const { R } = load(), track = { total: 5000 }, b = { prog: 1000 };
  const row = (o, sec) => ({ ...R.penaltyRow({ penalty: 5, pitState: "none", ...o }, b, sec, track, "-1L", false, 25) });
  assert.deepEqual(row({ prog: 1400 }, 7), { text: "\u25bc 7.0 / 5.0", state: "safe" }, "at race pace the clock stands");
  assert.deepEqual(row({ prog: 1060 }, 7), { text: "\u25bc 2.4 / 5.0", state: "open" }, "spun: 60 m of road left is not 7 s");
  for (const pitState of ["lane", "box", "out"]) assert.equal(row({ prog: 2400, pitState }, 22).state, "open", pitState);
  assert.equal(row({ prog: 6200, pitState: "box" }, 90).state, "open", "a lap up, but still stopped");
});
test("#16379: penaltyCover / penaltyText edges, and the safe mark is a glyph as well as a colour", () => {
  const { R } = load();
  assert.equal(R.penaltyCover(5, 5, 0, {}), "open", "level on the clock is not safe");
  assert.equal(R.penaltyCover(5, 5.01, 0, {}), "safe");
  assert.equal(R.penaltyCover(5, 9, 0, { retired: true }), "", "a retired car is no threat to count");
  assert.equal(R.penaltyCover(5, 3, 0, { penalty: 10 }), "open", "its own penalty is left out");
  assert.equal(R.penaltyCover(5, NaN, 0, {}), "");
  assert.equal(R.penaltyText("\u25bc", 4.97, 5, false), "\u25bc 4.9 / 5.0", "cut, never rounded up");
  assert.equal(R.penaltyText("\u25bc", 3.2, 5, true), "\u25bc 3.2/5.0");
  const css = read("css/hud.css");
  assert.ok(css.includes('div[data-pen="safe"] { color: var(--faster); --pen-ok: " \\2713"'));
});

test("R2-06: a delta that ROUNDS to zero never paints -0.000", () => {
  for (const [off, want] of [[0.0003, "+0.000"], [-0.0003, "+0.000"], [0, "+0.000"], [0.0006, "-0.001"], [-0.0006, "+0.001"], [0.5, "-0.500"]]) {
    const { $, player, sb, tick } = boot();
    sb.Ghost.hasGhost = () => true;
    sb.Ghost.timeAt = () => player.lapTime + off;   // ghost AHEAD by `off`: delta = -off
    tick();
    assert.equal($("hud-delta-n").textContent, want, "delta " + (-off));
  }
});

test("R2-06: in a time trial the ghost delta lives in the DELTA tile alone, signed from the rounded value", () => {
  for (const [d, want] of [[-0.0003, "+0.000"], [0.0003, "+0.000"], [-0.25, "-0.250"], [0.25, "+0.250"]]) {
    const { $, els, player, G, sb, tick } = boot();
    G.timeTrial = true; G.cars = [player]; G.ranked = [player];
    sb.Ghost.hasGhost = () => true;
    sb.Ghost.timeAt = () => player.lapTime - d;
    tick();
    assert.equal($("hud-delta-n").textContent, want, "delta " + d);
    assert.equal($("hud-delta").dataset.ref, "ghost");
    assert.doesNotMatch(els.gapA.textContent, /GHOST/, "one delta: the gaps plate does not repeat it (Bryce 2026-12-17)");
  }
});

test("S4: before the first line crossing the ghost chip, delta and minimap dot do not run off the run-up clock", () => {
  const arcs = [];
  const mm = new Proxy({}, { get: (_, k) => (...a) => { if (k === "arc") arcs.push(a[2]); }, set: () => true });
  const { $, els, player, G, sb, tick } = boot({ mm });
  G.timeTrial = true; G.cars = [player]; G.ranked = [player];
  sb.Ghost.hasGhost = () => true;
  sb.Ghost.timeAt = () => 0;
  sb.Ghost.at = () => ({ s: 500, x: 0 });
  const ghostDots = () => arcs.filter((r) => r === 3.4).length;
  player.lap = 0; player.lapTime = 5.5; player.lastLap = 0; player.s = 940;   // flying-start run-up
  tick();
  assert.equal(els.gapA.textContent, "", "no GHOST -75.000s while the player sits before the line");
  assert.equal(ghostDots(), 0, "no ghost dot off the run-up clock");
  assert.equal($("hud-delta").dataset.pending, "", "DELTA stays pending");
  player.lap = 1; player.lapTime = 0.4; player.s = 20;
  tick();
  assert.equal(els.gapA.textContent, "", "lap 1: the DELTA tile carries the ghost, the gaps plate stays quiet");
  assert.ok(ghostDots() >= 1, "lap 1: the ghost dot is drawn");
  assert.notEqual($("hud-delta").dataset.pending, "");
});

test("PERF-2: a steady tick does not re-run announceLane's layout reads; a changed key does", () => {
  let cs = 0;
  const { rival, player, hud, sb } = boot({ sandbox: { getComputedStyle: () => { cs++; return { getPropertyValue: () => "" }; } } });
  const nat = () => hud.updateHud(false, 100);   // a natural 10 Hz tick (the forced path always re-clips: jump / probes)
  for (let i = 0; i < 4; i++) nat();   // fit settles, the lane is clipped once
  cs = 0;
  for (let i = 0; i < 10; i++) nat();
  assert.equal(cs, 0, "steady ticks: no getComputedStyle / rect pass from the lane");
  // Gap DIGIT / format rolloff must NOT re-key (#1723) — only empty↔non-empty.
  rival.prog = player.prog + 100;       // "+1L" → "2.00s" (both nonempty)
  nat();
  assert.equal(cs, 0, "gap digit/format rolloff does not re-clip the lane");
  cs = 0;
  sb.innerWidth = 900; nat();
  assert.ok(cs >= 1, "a resized viewport re-clips it");
  cs = 0;
  hud.updateHud(true);
  assert.equal(cs, 1, "a forced refresh always re-clips");
});

for (const mode of ["api", "class", "document"]) test(`hud.js: ${mode} hidden skips visual work, preserves lap reference and repaints on show`, () => {
  const h = boot(), { $, player, G, dom, sb, hud, frame } = h;
  h.els.hud = $("hud");
  G.cars = [player]; G.ranked = [player];
  h.tick();
  const oldSpeed = $("hud-speed-n").textContent;
  const hide = (on) => {
    if (mode === "api") h.els.hud.hidden = on;
    if (mode === "class") dom.document.body.classList.toggle("hud-hidden", on);
    if (mode === "document") dom.document.hidden = on;
  };
  hide(true);
  const css = sb.getComputedStyle;
  sb.getComputedStyle = () => { throw new Error("hidden style read"); };
  const rects = new Map();
  const walk = (el) => {
    if (!el) return;
    rects.set(el, el.getBoundingClientRect);
    el.getBoundingClientRect = () => { throw new Error("hidden rect read: " + el.id); };
    for (const c of el.children) walk(c);
  };
  walk(dom.document.documentElement);
  const before = JSON.stringify([$("hud-speed-n").textContent, $("hud-time").textContent, $("hud-pos").textContent,
    dom.document.documentElement.style._decls, dom.document.body.className]);
  player.speed = 70;
  for (let s = 0; s <= 995; s += 5) { player.s = s; player.lapTime = s / 50; frame(16); }
  player.lap = 2; player.s = 1; player.lapTime = 0.02; player.best = 20; player.lastLap = 20; frame(16);
  hud.invalidateFit();
  assert.equal(hud.syncPhoneFit(), false, "external fit probe cannot measure a hidden HUD");
  assert.equal(JSON.stringify([$("hud-speed-n").textContent, $("hud-time").textContent, $("hud-pos").textContent,
    dom.document.documentElement.style._decls, dom.document.body.className]), before, "hidden frames do not paint readouts or fit styles");
  sb.innerWidth = 844; sb.innerHeight = 390;
  hide(false);
  sb.getComputedStyle = css;
  for (const [el, rect] of rects) el.getBoundingClientRect = rect;
  player.s = 500; player.lapTime = 10.5;
  frame(1);   // visibility must bypass the remaining HUD throttle
  assert.notEqual($("hud-speed-n").textContent, oldSpeed);
  assert.equal($("hud-delta").dataset.pending, undefined);
  assert.equal($("hud-delta-n").textContent, "+0.500", "the hidden lap became the best reference");
  assert.equal($("hud-delta").dataset.ref, "best");
});

test("hud.js: hidden camera changes retain INPUTS suppression policy without painting camera classes", () => {
  const calls = [];
  const h = boot({ sandbox: { CamModes: { CAM_MODES: [{ id: "chase" }, { id: "heli" }] },
    HudInputs: { frame(...args) { calls.push(args.slice(3)); } } } });
  h.els.hud = h.$("hud"); h.els.hud.hidden = true;
  h.G.camMode = 1; h.frame(17);
  assert.deepEqual(calls.at(-1), [false, true]);
  assert.equal(h.dom.document.body.classList.contains("hud-bcam"), false);
  h.G.camMode = 0; h.frame(17);
  assert.deepEqual(calls.at(-1), [false, false]);
  h.G.hudPrefs = { ...h.G.hudPrefs, hudProfile: "minimal" }; h.frame(17);
  assert.deepEqual(calls.at(-1), [false, true]);
});

test("hud.js: hidden caution still speaks once, then show does not repeat the same flag", () => {
  const h = boot(); h.els.hud = h.$("hud"); h.els.hud.hidden = true;
  const said = [];
  h.sb.LiveRegion = { ...h.sb.LiveRegion, say: (text) => { said.push(text); } };
  h.G.cautionInfo = () => ({ level: 2 });
  h.frame(100); h.frame(100);
  assert.deepEqual(said, ["RACE CONTROL: VIRTUAL SAFETY CAR"]);
  h.els.hud.hidden = false; h.frame(1);
  assert.equal(said.length, 1);
});

test("hud.js: fonts arriving while hidden invalidate without measuring, and show repaints", () => {
  let ready, loaded;
  const h = boot({ fonts: { ready: { then(fn) { ready = fn; } },
    addEventListener(type, fn) { assert.equal(type, "loadingdone"); loaded = fn; } } });
  h.els.hud = h.$("hud"); h.tick(); h.els.hud.hidden = true;
  const css = h.sb.getComputedStyle;
  h.sb.getComputedStyle = () => { throw new Error("hidden font style read"); };
  const before = JSON.stringify(h.dom.document.documentElement.style._decls);
  const car = JSON.stringify(h.player);
  ready(); loaded(); h.frame(17);
  assert.equal(JSON.stringify(h.player), car, "sampling never advances physics");
  assert.equal(JSON.stringify(h.dom.document.documentElement.style._decls), before);
  h.els.hud.hidden = false; h.sb.getComputedStyle = css;
  h.player.speed = 80; h.frame(1);
  assert.equal(h.$("hud-speed-n").textContent, "288");
});

test("hud.js: hidden rank changes retain hold timing and speak once across show", () => {
  let now = 1000;
  const h = boot({ sandbox: { performance: { now: () => now } } });
  h.els.hud = h.$("hud"); h.els.hud.hidden = true;
  const said = [];
  h.sb.LiveRegion = { ...h.sb.LiveRegion, say: (text) => { said.push(text); } };
  h.frame(100); h.player.rank = 1; now = 1100; h.frame(100);
  now = 3099; h.frame(100);
  assert.equal(said.length, 0, "position must hold for two seconds while hidden too");
  now = 3100; h.frame(100);
  assert.deepEqual(said, ["Position 1 of 2"]);
  now = 6000; h.frame(100);
  h.els.hud.hidden = false; h.frame(1);
  assert.equal(said.length, 1, "show does not repeat the held rank");
});

test("hud.js: hidden blue-flag changes preserve per-car/per-lap speech across show", () => {
  const h = boot(); h.els.hud = h.$("hud"); h.els.hud.hidden = true;
  const said = [];
  h.sb.LiveRegion = { ...h.sb.LiveRegion, say: (text) => { said.push(text); } };
  h.G.track.total = 1000; h.player.prog = 2000; h.player.speed = 60; h.rival.speed = 70;
  h.rival.prog = h.player.prog + 1000 - 20;
  h.frame(100); h.frame(100);
  assert.deepEqual(said, ["RACE CONTROL: BLUE FLAG, LET BEA THROUGH"]);
  h.rival.prog = h.player.prog + 1200; h.frame(100); // through
  h.rival.prog = h.player.prog + 2000 - 20; h.frame(100);
  assert.equal(said.length, 2, "the later lapping is spoken while HUD-hidden");
  h.els.hud.hidden = false; h.frame(1);
  assert.equal(said.length, 2, "show does not repeat the same lapping");
});

test("hud.js: the gap chip is a time gap, steady under the player's own braking (#5678)", () => {
  const { els, rival, player, G, tick } = boot();
  G.track.total = 5000; G.raceT = 0; player.prog = 0; rival.prog = 1500; player.speed = rival.speed = 50;
  for (let n = 0; n < 400; n++) { tick(); G.raceT += 0.1; player.prog += 5; rival.prog += 5; }
  tick();
  assert.equal(els.gapA.textContent, "▲ BEA 30.0s", "1500 m at 50 m/s");
  player.speed = 15;   // braking: metres ÷ max(15, 0.26·vTop) read 64.1 s here
  for (let n = 0; n < 20; n++) { G.raceT += 0.1; player.prog += 1.5; rival.prog += 5; tick(); }
  const s = +els.gapA.textContent.match(/([\d.]+)s$/)[1];
  assert.ok(s >= 30 && s < 30 * 1.15, "within 15 % of the steady gap after 2 s at 15 m/s: " + els.gapA.textContent);
});

test("hud.js: LAP 1/N and TIME agree from lights out — the grid-to-line run is off the lap clock (#5678)", () => {
  const { els, player, G, tick } = boot();
  G.fmtTime = (t) => t.toFixed(2);
  player.lap = 0; player.lapTime = 3.33; tick();
  assert.equal(els.lap.textContent, "1/5");
  assert.equal(els.time.textContent, "0.00", "lap 0 shows the lap clock (0), not a run-up that rewinds at the line");
  player.lap = 1; player.lapTime = 0.6; tick();
  assert.equal(els.time.textContent, "0.60", "from the line the lap clock counts");
  G.session = "quali"; player.lap = 0; player.lapTime = 3.33; tick();
  assert.equal(els.time.textContent, "3.33", "qualifying's out-lap clock is untouched");
});

test("pedal feedback follows the active pedal's grip and distinguishes classic rear slip from wheelspin", () => {
  const { R } = load({ TyreModel: { CURVE_PEAK_X: 1.5, CURVE_HOLD_R: 2.5 } });
  const car = { throttleDemand: 0.6, brakeDemand: 0, wheelSpin: 0.8, wheelLock: 0.6, rearUtil: 2, frontUtil: 0.5 };
  assert.equal(R.pedalGrip(car, true), "spin");
  assert.equal(R.pedalGrip(car, false), "slip");
  car.frontUtil = 1.5;
  assert.equal(R.pedalGrip(car, false), "");
  car.wheelSpin = 0.1;
  assert.equal(R.pedalGrip(car, true), "");
  car.brakeDemand = 0.4;
  assert.equal(R.pedalGrip(car, true), "lock");
  car.wheelLock = 0;
  assert.equal(R.pedalGrip(car, false), "");
  car.throttleDemand = car.brakeDemand = 0;
  car.wheelSpin = 1;
  assert.equal(R.pedalGrip(car, true), "");
});

test("a hidden race HUD keeps the shared timing clock current through a rival's stop", () => {
  const { G, dom, player, rival, sb, frame, els } = boot();
  G.track.total = 5000;
  for (let t = 0; t <= 100; t++) {
    dom.body.classList.toggle("hud-hidden", t > 0 && t < 100);
    G.raceT = t;
    player.prog = t * 10;
    rival.prog = Math.min(t * 50, 1100);
    frame(1000);
  }
  assert.equal(sb.HudReadouts.gaps.gap(rival, player), 80);
  assert.match(els.gapA.textContent, /80\.0s/, "first restored reading discards the old display average");
});

test("hiding race readouts preserves the touch controls and ages sector indications", () => {
  const { $, G, dom, els, player, frame, tick, hud } = boot();
  G.hudPrefs = { ...G.hudPrefs, hudProfile: "standard", hudMetricsLayout: "full" };
  G.sectorLast[0] = G.sectorBests[0] = 30;
  els.workBtn = $("hud-pit-work"); els.endSessionBtn = $("hud-pit-end-session");
  G.timeTrial = true;
  G.pits = { commitFrac: () => 0, cue: () => null, canWork: c => c.pitState === "box" };
  tick();
  dom.body.classList.add("hud-hidden");
  player.pitState = "box";
  player.otArmed = true;
  G.sectorLast[0] = 31;
  hud.flashSector(0);
  frame(100);
  assert.equal(els.workBtn.hidden, false);
  assert.equal(els.endSessionBtn.hidden, false);
  assert.equal(els.btnOT.getAttribute("aria-disabled"), "false");
  assert.equal(els.btnAero.getAttribute("aria-disabled"), "true");
  player.pitState = "none"; player.xArmed = true;
  frame(4000);
  assert.equal(els.workBtn.hidden, true);
  assert.equal(els.btnAero.getAttribute("aria-disabled"), "false");
  dom.body.classList.remove("hud-hidden");
  tick();
  assert.equal(els.hudSectors.children[0].children[1].textContent, "▲31.000");
  assert.equal(hud.secFlash().flash[0], 0);
});

test("portrait Broadcast camera keeps offered pit actions without the instrument readouts", () => {
  const rules = cssRules(read("css/hud.css"));
  const strip = "body.hud-prof-broadcast.hud-bcam .hud-bottom";
  const portrait = { context: /^@media \(orientation: portrait\)$/ };
  assert.equal(decl(rules, strip, "display"), "none", "the cinematic strip is hidden by default");
  assert.equal(decl(rules, ".hud-bottom:has(> #hud-pit-actions > button:not([hidden]))", "--pit-actions-display"), "flex");
  assert.equal(decl(rules, "#hud-pit-actions", "display"), "var(--pit-actions-display, none)");
  assert.equal(decl(rules, strip, "display", portrait), "var(--pit-actions-display, none)");
  assert.equal(decl(rules, strip + " > :not(#hud-pit-actions)", "display", portrait), "none");
});

test("a split that ROUNDS to a minute spells m:ss.mmm: 59.9996 reads 1:00.000, 59.9994 still 59.999 (#12398 U3)", () => {
  const { G, els, tick } = boot();
  G.fmtTime = (t) => { const ms = Math.round(t * 1000), m = Math.floor(ms / 60000), s = (ms - m * 60000) / 1000; return m + ":" + (s < 10 ? "0" : "") + s.toFixed(3); };
  G.sectorBests[0] = 50;
  G.sectorLast[0] = 59.9996; tick();
  assert.equal(els.hudSectors.children[0].children[1].textContent, "▲1:00.000");
  G.sectorLast[0] = 59.9994; tick();
  assert.equal(els.hudSectors.children[0].children[1].textContent, "▲59.999");
});

// #15393: pedalGrip() is tested above; this proves hud.js puts the answer on the touch pedals.
test("#15393: hud.js shows wheelspin on GAS and a lock-up on BRAKE when pedal feedback is on", () => {
  const { $, els, player, tick } = boot({ sandbox: { TyreModel: { CURVE_PEAK_X: 1.5, CURVE_HOLD_R: 2.5 } } });
  els.btnThrottle = $("btn-throttle"); els.btnBrake = $("btn-brake");
  els.btnThrottle.dataset.touchFeedback = els.btnBrake.dataset.touchFeedback = "on";
  const cues = () => [els.btnThrottle.dataset.gripCue, els.btnBrake.dataset.gripCue];
  Object.assign(player, { throttleDemand: 0.6, brakeDemand: 0, wheelSpin: 0.8, wheelLock: 0.6, rearUtil: 2, frontUtil: 0.5 });
  tick();
  assert.deepEqual(cues(), ["slip", undefined], "spinning car: GAS");
  player.throttleDemand = 0; player.brakeDemand = 0.6;
  tick();
  assert.deepEqual(cues(), [undefined, "lock"], "locked car: BRAKE");
});

// #16369 m2: a piece the player switched off is display:none, so its texts are not written.
/** Every textContent / dataset / attribute / inline-style write to `el` after the call. */
function writesTo(el) {
  const log = [];
  let text = el.textContent;
  Object.defineProperty(el, "textContent", { configurable: true, get: () => text, set: (v) => { log.push("text " + v); text = v; } });
  el.dataset = new Proxy(el.dataset, {
    set: (t, k, v) => { log.push("data-" + k + " " + v); t[k] = v; return true; },
    deleteProperty: (t, k) => { log.push("data-" + k + " gone"); return delete t[k]; } });
  const style = el.style.setProperty;
  el.style.setProperty = (k, v) => { log.push(k + " " + v); return style.call(el.style, k, v); };
  for (const k of ["setAttribute", "removeAttribute"]) { const f = el[k]; el[k] = (...a) => { log.push(k + " " + a[0]); return f.apply(el, a); }; }
  return log;
}
/** The fit key's own reading of the gap chips (js/ui/hud-fit.js gapLen). */
const gapLen = (els) => els.gapA.textContent.length * 100 + els.gapB.textContent.length;

test("hud.js: GAPS off writes no gap chip and holds the layout key; back on, the text is current before the fit (#16369)", () => {
  const { els, player, rival, G, tick, dom } = boot();
  rival.prog = player.prog + 200; G.hudPrefs = { hudGapsVis: "on" };
  const behind = { ...rival, code: "PIA", rank: 3, prog: player.prog - 200 };
  G.cars.push(behind); G.ranked.push(behind);
  tick();
  assert.equal(els.gapA.textContent, "▲ BEA 4.00s");
  G.hudPrefs.hudGapsVis = "off";
  const logA = writesTo(els.gapA), logB = writesTo(els.gapB), len = gapLen(els);
  for (let i = 1; i <= 20; i++) { rival.prog = player.prog + 200 + i * 20; behind.prog = player.prog - 200 - i * 20; player.towing = i % 2; tick(); }
  assert.ok(dom.document.body.classList.contains("hud-hide-gaps"));
  assert.deepEqual([...logA, ...logB], [], "no write while hidden");
  assert.equal(gapLen(els), len, "the layout key's gap term stands still");
  // ARRANGE HUD shows the hidden plate as a ghost: it paints.
  dom.document.body.setAttribute("data-hud-arrange", ""); tick();
  assert.equal(els.gapA.textContent, "▲ BEA 12.0s");
  dom.document.body.removeAttribute("data-hud-arrange"); tick();
  rival.prog = player.prog + 300; tick();
  assert.equal(els.gapA.textContent, "▲ BEA 12.0s", "hidden again: it stands");
  // Back on: the value of this tick, not a glide from the old one, and written before fitHud measures.
  G.hudPrefs.hudGapsVis = "on";
  let atFit = null;
  Object.defineProperty(els.hudSectors, "childElementCount", { configurable: true, get: () => { atFit ??= els.gapA.textContent; return 0; } });   // read beside gapLen, for the key alone
  tick();
  assert.equal(els.gapA.textContent, "▲ BEA 6.00s");
  assert.equal(atFit, "▲ BEA 6.00s", "the layout pass read the new text");
});

test("hud.js: GAPS off from the first tick: switched on, the plate is open and written when the fit measures it (#16369)", () => {
  const { els, player, rival, G, tick, dom } = boot();
  const plate = dom.document.createElement("div");
  plate.appendChild(els.gapA); plate.appendChild(els.gapB);
  plate.dataset.empty = "";   // as index.html ships it: display none until a chip has text
  rival.prog = player.prog + 200; G.hudPrefs = { hudGapsVis: "off" };
  tick(); tick();
  assert.equal(plate.dataset.empty, "", "nothing written, still collapsed");
  G.hudPrefs.hudGapsVis = "on";
  let atFit = null;
  Object.defineProperty(els.hudSectors, "childElementCount", { configurable: true, get: () => { atFit ??= [els.gapA.textContent, "empty" in plate.dataset]; return 0; } });
  tick();
  assert.deepEqual(atFit, ["▲ BEA 4.00s", false]);
});

test("hud.js: GAPS off in a time trial leaves the LAST / RIVAL GHOST plate alone (#16369)", () => {
  const { els, player, G, tick } = boot();
  G.timeTrial = true; G.hudPrefs = { hudGapsVis: "off" }; player.lastLap = 80;
  tick();
  assert.equal(els.gapA.textContent, "");
  G.hudPrefs.hudGapsVis = "on"; tick();
  assert.equal(els.gapA.textContent, "LAST 80.00");
});

test("hud.js: TIME and DELTA off are not written, LAST OUT still paints, and both come back current (#16369)", () => {
  const off = new Set(), run = { done: false, timeLeft: () => 30, isLast: () => false };
  const { $, els, player, G, frame, tick } = boot({ sandbox: {
    HudElements: { isOn: (id) => !off.has(id) }, LastOut: { run, on: () => true } } });
  const tower = els.pos.parentNode.parentNode || { appendChild() {} };
  if (!$("hud-delta").parentNode) tower.appendChild($("hud-delta"));
  G.cars = [player]; G.ranked = [player];
  for (let s = 0; s <= 995; s += 5) { player.s = s; player.lapTime = s / 50; frame(16); }
  player.lap = 2; player.s = 1; player.lapTime = 0.02; player.best = 20; player.lastLap = 20; frame(16);
  player.s = 500; player.lapTime = 10.5; tick();
  assert.equal($("hud-delta-n").textContent, "+0.500");
  off.add("time").add("delta");
  const logs = [els.time, $("hud-delta"), $("hud-delta-n")].map(writesTo);
  for (let i = 1; i <= 10; i++) { player.s = 500 + i * 10; player.lapTime = 10.5 + i * 0.3; run.timeLeft = () => 30 - i; tick(); }
  assert.deepEqual(logs.flat(), [], "no write while hidden");
  assert.equal($("hud-lastout-n").textContent, "20", "LAST OUT runs on");
  off.clear(); tick();
  assert.equal(els.time.textContent, "13.50");
  assert.equal($("hud-delta-n").textContent, "+1.500");
});

test("hud.js: a paused race runs no tick, so GAPS, TIME and DELTA paint when ARRANGE HUD or the checklist shows them (#16369)", () => {
  const off = new Set(["time", "delta"]);
  let ticks = 0;   // a whole tick re-hides the STRATEGY / INPUTS / RELATIVE samples ARRANGE HUD just revealed
  const { $, els, player, rival, G, tick, frame, hud, dom } = boot({ sandbox: { HudElements: { isOn: (id) => !off.has(id) },
    HudStrategy: { tick() { ticks++; } }, HudInputs: { frame() { ticks++; }, reset() {} }, HudRelative: { tick() { ticks++; } } } });
  rival.prog = player.prog + 200; G.hudPrefs = { hudGapsVis: "off" };
  if (!$("hud-delta").parentNode) (els.pos.parentNode.parentNode || { appendChild() {} }).appendChild($("hud-delta"));
  for (let s = 0; s <= 995; s += 5) { player.s = s; player.lapTime = s / 50; frame(16); }   // a 20 s best lap for DELTA
  Object.assign(player, { lap: 2, s: 1, lapTime: 0.02, best: 20, lastLap: 20 }); frame(16);
  Object.assign(player, { s: 500, lapTime: 12 });
  const plate = dom.document.createElement("div");
  plate.appendChild(els.gapA); plate.appendChild(els.gapB); plate.dataset.empty = "";
  tick(); tick();
  G.paused = true; ticks = 0;
  const before = els.time.textContent;
  hud.invalidateFit();
  assert.deepEqual([els.gapA.textContent, els.time.textContent, plate.dataset.empty], ["", before, ""], "nothing shown, nothing painted");
  // ARRANGE HUD opens: the attribute, then HudLayout.apply's invalidateFit; no tick follows.
  dom.document.body.setAttribute("data-hud-arrange", "1"); hud.invalidateFit();
  assert.deepEqual([els.gapA.textContent, "empty" in plate.dataset, els.time.textContent, $("hud-delta-n").textContent], ["▲ BEA 4.00s", false, "12.00", "+2.000"]);
  assert.equal(ticks, 0, "only the pieces shown paint, not a whole tick");
  dom.document.body.removeAttribute("data-hud-arrange"); G.paused = false; tick();
  // HUD ELEMENTS: TIME ticked back on while paused.
  player.lapTime = 20; tick();
  G.paused = true; off.delete("time"); hud.invalidateFit();
  assert.equal(els.time.textContent, "20.00");
});

test("hud.js: OVERTAKE, AERO, ENERGY, BB, DAMAGE and TYRES off are not written, and each paints when it returns in a pause (#16658)", () => {
  const ALL = ["ot", "aero", "energy", "bb", "damage", "tyre"], off = new Set(ALL);
  let ticks = 0, heat = "cold", hurt = 0;
  const { $, els, player, G, tick, hud, dom } = boot({ sandbox: { HudElements: { isOn: (id) => !off.has(id) },
    HudStrategy: { tick() { ticks++; } }, HudInputs: { frame() { ticks++; }, reset() {} }, HudRelative: { tick() { ticks++; } },
    HudDamage: { sync() { $("hud-damage").textContent = "FW L " + hurt; } },
    HudTyres: { paint(el) { el.dataset.temp = heat; }, compactPlan: (pl) => pl.text } } });
  Object.assign(els, { tyre: $("hud-tyre"), tyreCode: $("hud-tyre-code"), tyreFill: $("hud-tyre-fill"), plan: $("hud-plan") });
  let plan = "BOX L9", left = 6;
  G.tyres = { on: () => true, spent: () => 0.4, lapsLeft: () => left, temperatureInfo: () => ({}) };
  G.pits = { planInfo: () => ({ text: plan, state: "now", called: true }), commitFrac: () => 0, cue: () => null };
  Object.assign(player, { tyre: { code: "M" }, energy: 0.5 });
  const written = [els.ot, els.aero, els.energy, $("hud-energy"), $("hud-energy-n"), $("hud-bb"), $("hud-damage"), els.tyre, els.tyreCode, els.tyreFill, els.plan];
  const logs = written.map(writesTo);
  for (let i = 1; i <= 5; i++) { player.energy += 0.05; player.s += 10; tick(); }   // the store harvests on every tick
  Object.assign(player, { brakeBias: 0.58 }); heat = "hot"; hurt = 40; plan = "BOX NOW"; left = 3; tick();
  assert.deepEqual(logs.flat(), [], "no write while off");
  const read = { ot: () => els.ot.textContent, aero: () => els.aero.textContent, energy: () => $("hud-energy-n").textContent, bb: () => $("hud-bb").textContent,
    damage: () => $("hud-damage").textContent, tyre: () => [els.tyreCode.textContent, els.tyre.dataset.temp, els.tyre.dataset.plan, els.plan.textContent].join(" ") };
  const want = { ot: "OT · LAP 1", aero: "CORNER MODE", energy: "3.0 MJ", bb: "BB 58%", damage: "FW L 40", tyre: "M hot now BOX NOW" };
  G.otEnabled = () => false;
  G.paused = true; ticks = 0; hud.invalidateFit();
  assert.deepEqual(logs.flat(), [], "a refit while they are still off writes none");
  for (const id of ALL) {
    const others = ALL.filter((o) => off.has(o) && o !== id), before = others.map((o) => read[o]());
    off.delete(id); hud.invalidateFit();
    assert.equal(read[id](), want[id], id + " shows its current value, still paused");
    assert.deepEqual(others.map((o) => read[o]()), before, id + " paints alone");
  }
  // ARRANGE HUD closing puts its sample's `hidden` back on the chip: the refit after it syncs DAMAGE again.
  hurt = 50; hud.invalidateFit();
  assert.equal(read.damage(), "FW L 50");
  assert.equal(ticks, 0, "no whole tick ran");
});
