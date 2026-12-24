/* drill-brief.test.mjs — LEARN's pre-start briefing (DrillCard.brief, registry.js briefError/armBrief/brief()).
 * Bryce, 2026-12-18: the in-car drills "don't explain what to do before you begin". Every registered drill carries a
 * valid `brief`; a tier object's numbers are the numbers the card prints; a LEARN door launch holds at START.
 *
 * Run: node --test tests/unit/drill-brief.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { menuRig, rawPad, setBtn } from "../helpers/key-binds-rig.mjs";
import { ensureGameModes } from "../helpers/game-modes-vm.mjs";

const { LAZY_LEARN } = createRequire(import.meta.url)(path.join(ROOT, "tools/manifest.cjs"));
const read = f => readFileSync(path.join(ROOT, f), "utf8");
const DESCRIPTORS = LAZY_LEARN.filter(f => f.startsWith("js/learn-drills/") && /lesson: "/.test(read(f)));

/** Every LAZY_LEARN drill module, registry first, then ensureDefined (Aero and the pit duels define there). */
function loadAll() {
  const ctx = vm.createContext({ console, Log: { warn() {}, info() {}, debug() {}, error() {} } });
  ctx.globalThis = ctx;
  for (const f of ["js/learn-drills/registry.js", "js/learn-drills/drill-card.js", ...DESCRIPTORS.filter(f => !/registry|drill-card/.test(f))]) {
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  }
  const reg = vm.runInContext("DrillRegistry", ctx);
  reg.ensureDefined();
  return reg;
}

// Tiers that count stages or rounds, not a measured value: their copy names the stage, not the number.
const STAGED = new Set(["lines", "stint", "pit-duel", "pit-duel-high", "pit-duel-low"]);

test("every registered LEARN drill has a brief that fits the card", () => {
  const reg = loadAll();
  const ids = reg.ids();
  assert.ok(ids.length >= 17, "drills: " + ids.join(", "));
  for (const id of ids) {
    const d = reg.get(id);
    assert.ok(d.brief, id + " has a brief");
    assert.equal(reg.briefError(d.brief, d), "", id);
    for (const v of Object.keys(d.brief.variants || {})) assert.ok(d.variants.some(x => x.id === v), id + " variant " + v);
  }
});

test("a tier object's numbers appear in its tier lines, and a clean rule is said", () => {
  const reg = loadAll();
  for (const id of reg.ids()) {
    const d = reg.get(id), m = d.medals, t = d.brief.tiers;
    if (!m || typeof m !== "object" || STAGED.has(id)) continue;
    const missing = ["bronze", "silver", "gold"].filter(k => t[k].indexOf(String(m[k])) < 0).concat(m.goldClean && !/clean/i.test(t.gold) ? ["gold clean"] : [],
      m.allClean && !/clean/i.test(d.brief.scoring) && !["bronze", "silver"].every(k => /clean/i.test(t[k])) ? ["all clean"] : []);
    assert.deepEqual(missing, [], id + " tier lines miss their thresholds");
  }
});

test("briefError: the shape define() refuses", () => {
  const reg = loadAll();
  const ok = { title: "T", goal: "G", steps: ["a"], scoring: "S", tiers: { bronze: "b", silver: "s", gold: "g" } };
  const d = { variants: [{ id: "low" }] };
  assert.equal(reg.briefError(undefined, d), "");
  assert.equal(reg.briefError(ok, d), "");
  assert.equal(reg.briefError({ ...ok, title: "x".repeat(61) }, d), "title");
  assert.equal(reg.briefError({ ...ok, steps: [] }, d), "steps");
  assert.equal(reg.briefError({ ...ok, steps: Array(6).fill("a") }, d), "steps");
  assert.equal(reg.briefError({ ...ok, steps: ["x".repeat(111)] }, d), "steps");
  assert.equal(reg.briefError({ ...ok, tiers: { bronze: "b", silver: "s" } }, d), "tiers");
  assert.equal(reg.briefError({ ...ok, controls: { touch: "t" } }, d), "controls");
  assert.equal(reg.briefError({ ...ok, variants: { high: "h" } }, d), "variants");
  assert.equal(reg.briefError({ ...ok, variants: { low: "l" } }, d), "");
  assert.throws(() => reg.define({ id: "bad-brief", begin: () => true, brief: { ...ok, goal: "" },
    setup: { flow: "gp", session: "race", track: "monza", weather: "dry", changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "off" } }), /bad brief \(goal\)/);
});

/** registry.js + drill-card.js over mini-dom, one briefed test drill, and a G stub that records freezes and quits. */
function loadHost() {
  const dom = makeDom();
  dom.byId("pausemenu").hidden = true;
  const ctx = { document: dom.document, addEventListener() {}, removeEventListener() {}, Log: { info() {}, warn() {} },
    Tracks: { LIST: [{ id: "monza" }] }, Wind: { level: () => "calm", setLevel() {} }, UiExperience: { leavePracticePick() {} },
    MenuQuitTail: { keepFlow() {} }, structuredClone };
  vm.createContext(ctx);
  ensureGameModes(ctx);
  for (const rel of ["js/learn-drills/registry.js", "js/learn-drills/drill-card.js"]) vm.runInContext(read(rel), ctx, { filename: absSrc(rel) });
  const reg = vm.runInContext("DrillRegistry", ctx);
  reg.define({ id: "brief-probe", lesson: "aero", title: "Probe", begin: () => true,
    variants: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
    brief: { title: "Probe", goal: "Do it.", steps: ["One."], scoring: "Points.", tiers: { bronze: "1", silver: "2", gold: "3" }, variants: { b: "Run B." } },
    classes: { F3: { medals: { bronze: 7, silver: 8, gold: 9 }, tiers: { bronze: "F3 seven", silver: "F3 eight", gold: "F3 nine" } } },
    setup: { flow: "gp", session: "race", track: "monza", weather: "dry", changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "off" } });
  const log = [];
  let goal = "none";
  const G = { state: "menu", netPlay: { active: () => false }, flow: "gp", session: "race", trackIdx: 0, raceWeather: "dry",
    raceChangeable: false, raceGrid: "tier", duel: false, raceDirtyAir: "classic", frozen: false, paused: false,
    startRace: () => log.push("startRace"), quitToMenu: () => { log.push("quit"); host.end("quit"); },
    coach: { practiceGoal: () => goal, setPracticeGoal: (v) => { goal = v; return true; } },
    agentCtl: { freeze: (v) => { G.frozen = !!v; log.push("freeze " + !!v); return G.frozen; } } };
  const host = reg.create(G, { retry: () => true, setDirtyAir() {}, reopenLesson: () => log.push("reopen") });
  return { reg, host, dom, G, log, card: vm.runInContext("DrillCard", ctx) };
}
const flush = () => new Promise(r => setImmediate(r));

test("an unarmed launch (__apex, VM specs) has no briefing: brief() resolves true at once", async () => {
  const { host, card } = loadHost();
  assert.equal(host.launch("brief-probe"), true);
  assert.equal(await host.active().brief(), true);
  assert.equal(card.brief.open(), false, "no card was built");
  assert.equal(host.state().brief, null);
});

test("a LEARN door launch: brief() stays pending until START, one shared promise, then never again", async () => {
  const { reg, host, dom } = loadHost();
  reg.armBrief(true);
  assert.equal(host.launch("brief-probe"), true);
  reg.armBrief(false);
  const a = host.active();
  let settled = null;
  const p = a.brief();
  p.then(v => { settled = v; });
  assert.equal(a.brief(), p, "a pause RESTART re-enters the same promise");
  await flush();
  assert.equal(settled, null, "pending while the card is up");
  assert.equal(host.state().brief, "start");
  const card = dom.document.getElementById("drill-brief");
  assert.equal(card.isConnected, true);
  assert.equal(card.getAttribute("data-mode"), "start");
  assert.equal(dom.document.activeElement, dom.document.getElementById("drill-brief-start"), "START is focused");
  dom.document.getElementById("drill-brief-start").click();
  await flush();
  assert.equal(settled, true);
  assert.equal(card.isConnected, false);
  assert.equal(host.state().brief, null);
  assert.equal(await a.brief(), true, "read once: a RESTART starts at once");
});

test("the card shows the picked class's tier lines, at the start and from the HOW TO chip; F1 keeps the drill's own (#14699)", async () => {
  for (const [cls, own] of [["F3", true], ["GT", false], [undefined, false]]) {
    const { reg, host, dom, G } = loadHost(), make = dom.document.createElement;
    let words = "";   // mini-dom keeps no text nodes: record the strings each card appends
    dom.document.createElement = (tag) => {
      const e = make(tag), append = e.append;
      e.append = (...kids) => { words += kids.filter((k) => typeof k === "string").join(" "); append(...kids); };
      return e;
    };
    G.player = { tyreBaseMods: cls ? { drive: { id: cls } } : {} };
    reg.armBrief(true); host.launch("brief-probe"); reg.armBrief(false);
    const go = host.active().brief();
    assert.equal(words.includes("F3 nine"), own, "start, " + cls);
    words = "";
    dom.document.getElementById("drill-brief-start").click();
    await go;
    host.begin();
    dom.document.getElementById("drill-brief-chip").click();
    assert.equal(host.state().brief, "howto");
    assert.equal(words.includes("F3 nine"), own, "how to, " + cls);
  }
});

test("BACK resolves false; end() while the card is up resolves the start false", async () => {
  const { reg, host, dom } = loadHost();
  reg.armBrief(true); host.launch("brief-probe"); reg.armBrief(false);
  const back = host.active().brief();
  dom.document.getElementById("drill-brief-back").click();
  assert.equal(await back, false);
  host.end("quit");
  reg.armBrief(true); host.launch("brief-probe"); reg.armBrief(false);
  const pending = host.active().brief();
  host.end("quit");
  assert.equal(await pending, false);
  assert.equal(dom.document.getElementById("drill-brief").isConnected, false);
});

test("HOW TO chip after begin(): reopens the brief frozen; RESUME thaws; end() removes the chip", async () => {
  const { reg, host, dom, G, log } = loadHost();
  reg.armBrief(true); host.launch("brief-probe"); reg.armBrief(false);
  const a = host.active();
  const go = a.brief();
  dom.document.getElementById("drill-brief-start").click();
  assert.equal(await go, true);
  assert.equal(host.begin(), true);
  const chip = dom.document.getElementById("drill-brief-chip");
  assert.equal(chip.isConnected, true);
  chip.click();
  assert.equal(G.frozen, true);
  assert.equal(host.state().brief, "howto");
  assert.equal(dom.document.getElementById("drill-brief-start").textContent, "RESUME");
  dom.document.getElementById("drill-brief-start").click();
  assert.equal(G.frozen, false);
  assert.deepEqual(log.filter(x => x.startsWith("freeze")), ["freeze true", "freeze false"]);
  // A race the host did not freeze (a sim drill holds its own) is never thawed by the card.
  G.frozen = true;
  chip.click();
  dom.document.getElementById("drill-brief-back").click();
  assert.equal(G.frozen, true, "not ours to thaw");
  assert.ok(log.includes("quit"));
  assert.equal(chip.isConnected, false, "end() removed the chip");
  assert.equal(host.active(), null);
});

// #14759 — screens the pad could not reach: LEARN's drill cards and a WATCH replay.
// The real DrillCard over mini-dom, in a race with no layer open.
function cardRig() {
  const h = menuRig();
  let now = 0;
  h.sb.document.documentElement = { dataset: {} };
  h.sb.performance.now = () => now;
  h.tick = (ms = 16) => { now += ms; h.Input.poll(); };
  const layer = { on: null }, dom = makeDom();
  h.sb.document = dom.document;
  h.sb.document.hidden = false;
  h.sb.UiLayers = { anyOpen: () => !!layer.on, navOpen: () => !!layer.on, top: () => layer.on, inRace: () => true };
  h.sb.MenuNav = { activeLayer: () => layer.on, FOCUSABLE: "button" };
  vm.runInContext(read("js/learn-drills/drill-card.js"), h.sb, { filename: absSrc("js/learn-drills/drill-card.js") });
  vm.runInContext(read("js/learn-drills/sim-drill.js"), h.sb, { filename: absSrc("js/learn-drills/sim-drill.js") });
  const card = vm.runInContext("DrillCard", h.sb), sim = vm.runInContext("SimDrill", h.sb), log = [];
  const pad = rawPad();
  h.sb.navigator.getGamepads = () => [pad];
  h.fire("gamepadconnected", { gamepad: pad });
  h.tick();
  const press = (i) => { setBtn(pad, i, true); h.tick(); setBtn(pad, i, false); h.tick(); };
  const focus = () => dom.document.activeElement?.id;
  const brief = () => { card.brief.show({ id: "probe", brief: { title: "Probe", goal: "g", steps: ["s"], scoring: "p", tiers: { bronze: "1", silver: "2", gold: "3" } } },
    null, { mode: "start", start: () => log.push("start"), back: () => log.push("back") }); h.tick(); h.tick(450); };
  const result = (wait = 450) => { card.show({ title: "Probe", value: 1, unit: "m", medal: "gold" },
    { retry: () => log.push("retry"), back: () => log.push("back"), next: { label: "NEXT", run: () => log.push("next") } }); h.tick(); if (wait) h.tick(wait); };
  // A strategy drill's decision panel (#14838), one log entry per label.
  const panel = (labels, wait = 450) => { sim.panel({ title: "Probe", lines: [], buttons: labels.map((label) => ({ label, key: label[0].toLowerCase(), side: "left", run: () => log.push(label) })) });
    h.tick(); if (wait) h.tick(wait); };
  return { h, dom, layer, card, sim, log, pad, press, focus, brief, result, panel };
}

test("#14759 the briefing card: D-pad moves, A presses the focused button, B is BACK", () => {
  const r = cardRig();
  r.brief(); r.press(15);
  assert.equal(r.focus(), "drill-brief-back");
  r.press(14);
  assert.equal(r.focus(), "drill-brief-start");
  r.press(0);
  assert.deepEqual(r.log, ["start"]);
  r.brief(); r.press(15); r.press(0);
  r.brief(); r.press(1);
  assert.deepEqual(r.log, ["start", "back", "back"]);
});

test("#14759 the result card: every button is reachable, and B goes back to the lesson", () => {
  const r = cardRig();
  r.result(); r.press(0);
  r.result(); r.press(13); r.press(0);
  r.result(); r.press(13); r.press(13); r.press(13); r.press(0);
  r.result(); r.press(1);
  assert.deepEqual(r.log, ["retry", "next", "back", "back"]);
});

test("#14759 pedals drive with no card up, stop under one, and the press that starts the drill is not gas", () => {
  const r = cardRig();
  setBtn(r.pad, 7, true); r.h.tick();
  assert.equal(r.h.Input.throttle(), true, "no card: RT is gas");
  r.brief(); r.h.tick();
  assert.equal(r.h.Input.throttle(), false, "the card holds the car");
  setBtn(r.pad, 7, false); r.h.tick();
  setBtn(r.pad, 0, true); r.h.tick(); r.h.tick();
  assert.deepEqual(r.log, ["start"]);
  assert.equal(r.h.Input.throttle(), false, "A is still down from START");
  setBtn(r.pad, 0, false); r.h.tick(); setBtn(r.pad, 0, true); r.h.tick();
  assert.equal(r.h.Input.throttle(), true, "a fresh A press is gas again");
});

test("#14759 a direction still held from the corner does not move the result card's focus", () => {
  const r = cardRig();
  setBtn(r.pad, 15, true); r.h.tick();
  r.result(); r.h.tick(); r.h.tick(600);
  assert.equal(r.focus(), "drill-card-retry");
  setBtn(r.pad, 15, false); r.h.tick(); r.press(15);
  assert.equal(r.focus(), "drill-card-next");
});

test("#14759 a late brake, gas, shift or steer as the result card appears does not act on it", () => {
  const r = cardRig();
  r.result(0); r.press(1); r.press(0); r.press(5); r.press(15);
  assert.deepEqual(r.log, []);
  assert.equal(r.focus(), "drill-card-retry");
  r.h.tick(450); r.press(1);
  assert.deepEqual(r.log, ["back"]);
});

test("#14759 the pause menu over a card owns the pad; the card takes it back on resume", () => {
  const r = cardRig();
  r.brief(); r.h.tick();
  const resume = r.dom.document.createElement("button"); let resumed = 0;
  resume.addEventListener("click", () => resumed++);
  r.dom.document.body.append(resume);
  r.layer.on = { id: "pausemenu", contains: () => true, querySelector: () => null };
  resume.focus(); r.h.tick(); r.press(0);
  assert.equal(resumed, 1);
  assert.deepEqual(r.log, [], "the card under the menu is not pressed");
  r.layer.on = null; r.h.tick(); r.h.tick(450);
  assert.equal(r.focus(), "drill-brief-start", "focus returns to the card");
  r.press(0);
  assert.deepEqual(r.log, ["start"]);
});

test("#14759 a paired phone walks and presses the cards too", () => {
  const r = cardRig();
  r.brief();
  r.h.Input.remoteEvent("navRight");
  assert.equal(r.focus(), "drill-brief-back");
  r.h.Input.remoteEvent("navSelect");
  r.result(); r.h.Input.remoteEvent("navBack");
  assert.deepEqual(r.log, ["back", "back"]);
  r.brief();
  assert.equal(r.h.Input.remoteEvent("shiftUp"), false, "no drive edge under a card");
});

test("#14759 a WATCH replay takes the pad's play, event, speed and driver presses, not CAMERA or Start", () => {
  const r = cardRig(), seen = [];
  let live = true;
  r.h.Input.setReplayPad((b) => live && ["ok", 14, 15, 12, 13, 4, 5].includes(b) && !!seen.push(b));
  for (const b of [0, 14, 15, 12, 13, 4, 5]) r.press(b);
  assert.deepEqual(seen, ["ok", 14, 15, 12, 13, 4, 5]);
  assert.equal(r.h.Input.consumeShiftUp(), false, "a taken press is no gear shift");
  r.press(8);
  assert.equal(r.h.Input.consumeCameraCycle(), true, "the camera button still cycles");
  r.press(9);
  assert.equal(seen.length, 7);
  live = false; r.press(5);
  assert.equal(r.h.Input.consumeShiftUp(), true, "a refused press stays the car's");
  live = true;
  r.h.Input.setPadBinding("camera", 0, 0); r.press(0);
  assert.equal(seen.length, 7, "A rebound to CAMERA stays the camera's");
  r.brief(); r.press(5);
  assert.equal(seen.length, 7, "a menu owns the pad");
});

test("#14759 a wheel with no standard mapping still plays a WATCH replay and changes driver", () => {
  const r = cardRig(), seen = [];
  r.pad.mapping = ""; r.h.tick();
  r.h.Input.setReplayPad((b) => !!seen.push(b));
  for (const b of [0, 4, 5, 14]) r.press(b);
  assert.deepEqual(seen, ["ok", 4, 5, -1]);
});

test("#14838 a decision panel: D-pad moves in screen order, A presses, B only presses a leave button", () => {
  const r = cardRig(), label = () => r.dom.document.activeElement?.textContent;
  r.panel(["BOX", "STAY", "COPY"]);   // undercut.js draws COPY between the other two
  const at = { BOX: 16, STAY: 700, COPY: 360 };
  for (const b of r.sim.padNode().querySelectorAll("button")) b._rect = { left: at[b.textContent] };
  assert.equal(label(), "BOX");
  r.press(15); assert.equal(label(), "COPY");
  r.press(15); assert.equal(label(), "STAY");
  r.press(1); assert.deepEqual(r.log, [], "no leave button: B does nothing");
  r.press(0); assert.deepEqual(r.log, ["STAY"]);
  r.panel(["RETRY", "QUIT"]); r.press(1);
  r.panel(["RETRY OUT-LAP", "BACK TO LESSON"]); r.press(1);
  assert.deepEqual(r.log, ["STAY", "QUIT", "BACK TO LESSON"]);
  r.panel(["BOX"]); r.h.Input.remoteEvent("navSelect");
  assert.equal(r.log.at(-1), "BOX", "a paired phone too");
});

test("#14838 a press or direction from driving does not answer a panel as it appears", () => {
  const r = cardRig(), label = () => r.dom.document.activeElement?.textContent;
  setBtn(r.pad, 0, true); setBtn(r.pad, 15, true); r.h.tick();
  r.panel(["BOX", "STAY"], 0); r.h.tick(); r.h.tick(600);
  assert.deepEqual([r.log.length, label()], [0, "BOX"], "both still held");
  setBtn(r.pad, 0, false); setBtn(r.pad, 15, false); r.h.tick();
  r.panel(["BOX", "STAY"], 0); r.press(0); r.press(15);
  assert.deepEqual([r.log.length, label()], [0, "BOX"], "fresh, inside the arming delay");
  r.h.tick(450); r.press(0);
  assert.deepEqual(r.log, ["BOX"]);
});

test("#14838 a panel with no buttons leaves the pad to the car, and the pause menu owns it over one with", () => {
  const r = cardRig();
  r.panel([]);
  assert.equal(r.sim.padNode(), null);
  setBtn(r.pad, 7, true); r.h.tick();
  assert.equal(r.h.Input.throttle(), true);
  setBtn(r.pad, 7, false); r.h.tick();
  r.panel(["BOX"]);
  const resume = r.dom.document.createElement("button"); let resumed = 0;
  resume.addEventListener("click", () => resumed++);
  r.dom.document.body.append(resume);
  r.layer.on = { id: "pausemenu", contains: () => true, querySelector: () => null };
  resume.focus(); r.h.tick(); r.press(0);
  assert.deepEqual([resumed, r.log.length], [1, 0]);
  r.layer.on = null; r.h.tick(); r.h.tick(450); r.press(0);
  assert.deepEqual(r.log, ["BOX"]);
  r.sim.hide();
  assert.equal(r.card.padCard(), null);
});

test("#14838 the briefing card names the gamepad for a decision drill, not for a driving one", () => {
  const r = cardRig();
  const rows = (kind) => {
    const el = r.card.brief.show({ id: "probe", kind, brief: { title: "P", goal: "g", steps: ["s"], scoring: "p", tiers: { bronze: "1", silver: "2", gold: "3" } } }, null, { mode: "start", start() {}, back() {} });
    return el.querySelector("#drill-brief-controls").querySelectorAll("b").map((b) => b.textContent);
  };
  assert.deepEqual([rows("sim"), rows("lap")], [["Touch ", "Keys ", "Gamepad "], ["Touch ", "Keys "]]);
});

test("#14838 an Enter still held from the last panel does not click the next one's focused button", () => {
  const r = cardRig(), keys = [];
  r.h.sb.addEventListener = (t, fn) => { if (t === "keydown") keys.push(fn); };
  r.panel(["BOX"]);
  const cancelled = (repeat) => {
    let hit = false;
    keys.at(-1)({ key: "Enter", repeat, target: r.dom.document.activeElement, preventDefault() { hit = true; }, stopPropagation() {} });
    return hit;
  };
  assert.deepEqual([cancelled(true), cancelled(false)], [true, false]);
});
