/* retired-card.test.mjs — W34 row 2: a retired solo player gets a RETIRED card
 * whose SKIP TO RESULTS clicks the pause menu's own #pm-skip-results, and the
 * driving controls hide (body[data-retired-wait]). The RaceControl adapter drives it.
 * Run: node --test tests/unit/retired-card.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const SRC = readFileSync(join(ROOT, "js/race/retired-card.js"), "utf8");

function fakeDom() {
  const nodes = {};
  const mk = (tag) => ({ tag, id: "", hidden: false, clicks: 0, listeners: {}, attrs: {}, children: [], textContent: "",
    addEventListener(t, f) { this.listeners[t] = f; }, click() { this.clicks++; },
    setAttribute(k, v) { this.attrs[k] = v; }, append(...c) { this.children.push(...c); } });
  const attrs = new Set();
  const index = (el) => { if (el.id) nodes[el.id] = el; for (const c of el.children) index(c); };
  nodes["pm-skip-results"] = mk("button");
  const document = { getElementById: (id) => nodes[id] || null, createElement: mk,
    body: { appendChild: index, toggleAttribute: (a, on) => (on ? attrs.add(a) : attrs.delete(a)) } };
  return { nodes, attrs, document };
}

function load(dom, now = { t: 0 }, globals = {}) {
  const frames = [];
  const ctx = vm.createContext({ document: dom.document, performance: { now: () => now.t },
    requestAnimationFrame: (f) => { frames.push(f); return frames.length; }, Date, ...globals });
  seedLog(ctx); loadDom(ctx);
  for (const f of ["js/core/mat4.js", "js/race/real-race-boot.js", "js/race/race-control.js"]) vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });   // RealRace.watching (#7883 R4)
  vm.runInContext(SRC, ctx, { filename: absSrc("js/race/retired-card.js") });
  return { RC: vm.runInContext("RetiredCard", ctx), frames, now };
}

const view = (over = {}) => Object.assign({ state: "race", session: "race", net: false, watch: false, timeTrial: false,
  player: { retired: true, finished: false } }, over);

test("wanted: a finished or retired player in a solo Grand Prix", () => {
  const { RC } = load(fakeDom());
  assert.equal(RC.wanted(view()), true);
  assert.equal(RC.wanted(view({ player: { retired: false } })), false, "still racing");
  assert.equal(RC.wanted(view({ player: { finished: true } })), true, "finished");
  assert.equal(RC.wanted(view({ player: { finished: true }, pending: true })), false, "penalty still pending");
  assert.equal(RC.wanted(view({ net: true })), false, "a room: the host's classification");
  assert.equal(RC.wanted(view({ watch: true })), false);
  assert.equal(RC.wanted(view({ session: "quali" })), false);
  assert.equal(RC.wanted(view({ state: "results" })), false);
  assert.equal(RC.wanted(view({ player: null })), false);
});

test("tick shows the card, hides the driving controls, and its button clicks the pause menu's SKIP TO RESULTS", () => {
  const dom = fakeDom();
  const { RC } = load(dom);
  RC.tick(view());
  assert.equal(dom.nodes["retired-card"].hidden, false);
  assert.ok(dom.attrs.has("data-retired-wait"));
  dom.nodes["retired-skip"].listeners.click();
  assert.equal(dom.nodes["pm-skip-results"].clicks, 1, "the same path as the pause-menu item");
  RC.tick(view({ state: "results" }));
  assert.equal(dom.nodes["retired-card"].hidden, true);
  assert.ok(!dom.attrs.has("data-retired-wait"));
});

test("a finisher sees Skip when the penalty wait clears", () => {
  const dom = fakeDom();
  const { RC } = load(dom);
  const v = view({ player: { finished: true }, pending: true });
  RC.tick(v);
  assert.equal(RC.shown, false);
  v.pending = false;
  RC.tick(v);
  assert.equal(dom.nodes["retired-card"].children[0].textContent, "FINISHED");
  dom.nodes["retired-skip"].listeners.click();
  assert.equal(dom.nodes["pm-skip-results"].clicks, 1);
});

test("the card hides itself when race ticks stop (pause, quit) and returns on the next tick", () => {
  const dom = fakeDom();
  const { RC, frames, now } = load(dom);
  RC.tick(view());
  now.t = 1000;
  frames.shift()();
  assert.equal(RC.shown, false, "no race tick for 1 s: hidden");
  RC.tick(view());
  assert.equal(RC.shown, true);
});

test("the card is built once, with a real button, as a status region", () => {
  const dom = fakeDom();
  const { RC } = load(dom);
  RC.tick(view()); RC.tick(view({ state: "results" })); RC.tick(view());
  assert.equal(dom.nodes["retired-skip"].tag, "button");
  assert.equal(dom.nodes["retired-skip"].textContent, "SKIP TO RESULTS");
  assert.equal(dom.nodes["retired-card"].attrs.role, "status");
});

test("tickG reads the façade: a retired player in a solo race shows; a room or WATCH does not", () => {
  const dom = fakeDom();
  const { RC } = load(dom);
  const G = { state: "race", session: "race", timeTrial: false, player: { retired: true, finished: false },
    netPlay: { active: () => false }, realRace: { isWatch: () => false, status: () => assert.fail("a race tick must not format the field") } };
  RC.tickG(G); assert.equal(RC.shown, true);
  G.netPlay.active = () => true; RC.tickG(G); assert.equal(RC.shown, false);
  G.netPlay.active = () => false; G.realRace.isWatch = () => true; RC.tickG(G); assert.equal(RC.shown, false);
});

test("ordinary racing leaves the retirement controls unmounted until needed", () => {
  const dom = fakeDom();
  const { RC } = load(dom);
  const v = view({ player: { retired: false } });
  RC.tick(v);
  assert.equal(dom.nodes["retired-card"], undefined);
  v.player.retired = true;
  RC.tick(v);
  assert.equal(dom.nodes["retired-card"].hidden, false);
});

test("HUD preview edits the actual finish card without claiming a race finish or settling one", () => {
  const dom = fakeDom(), { RC } = load(dom);
  RC.preview(true);
  const card = dom.nodes["retired-card"];
  assert.equal(card.hidden, false);
  assert.equal(card.children[0].textContent, "FINISHED");
  assert.equal(RC.shown, false);
  assert.equal(dom.attrs.has("data-retired-wait"), false);
  dom.nodes["retired-skip"].listeners.click();
  assert.equal(dom.nodes["pm-skip-results"].clicks, 0);
  RC.preview(false);
  assert.equal(card.hidden, true);
  RC.tick(view());
  assert.equal(card.hidden, false);
  assert.equal(card.children[0].textContent, "RETIRED");
  dom.nodes["retired-skip"].listeners.click();
  assert.equal(dom.nodes["pm-skip-results"].clicks, 1);
});

test("a pause holds the card: no race tick for 1 s with G paused keeps it shown, and it does not log a hide (#11572 H2)", () => {
  const dom = fakeDom();
  const { RC, frames, now } = load(dom);
  const G = { state: "race", session: "race", timeTrial: false, paused: false, player: { retired: true, finished: false },
    netPlay: { active: () => false }, realRace: { isWatch: () => false } };
  RC.tickG(G); assert.equal(RC.shown, true);
  G.paused = true;
  now.t = 1000; frames.shift()();
  now.t = 5000; frames.shift()();
  assert.equal(RC.shown, true, "paused past STALE_MS: still shown");
  assert.ok(dom.attrs.has("data-retired-wait"));
  G.paused = false;
  now.t = 5100; frames.shift()();
  assert.equal(RC.shown, true, "resume restarts the stale clock from the pause, not from the last race tick");
  now.t = 6000; frames.shift()();
  assert.equal(RC.shown, false, "ticks still stopped after resume: hidden");
});

test("a quit from the pause menu still hides the card: a paused G off the race is stale", () => {
  const dom = fakeDom();
  const { RC, frames, now } = load(dom);
  const G = { state: "race", session: "race", timeTrial: false, paused: false, player: { retired: true, finished: false },
    netPlay: { active: () => false }, realRace: { isWatch: () => false } };
  RC.tickG(G);
  G.paused = true; G.state = "menu";
  now.t = 1000; frames.shift()();
  assert.equal(RC.shown, false);
});

test("a pause with NO frames (hidden tab) does not hide the card on the first frame after resume", () => {
  const dom = fakeDom();
  const on = {};
  dom.document.addEventListener = (t, f) => { on[t] = f; };
  const { RC, frames, now } = load(dom);
  const G = { state: "race", session: "race", timeTrial: false, paused: false, player: { retired: true, finished: false },
    netPlay: { active: () => false }, realRace: { isWatch: () => false } };
  RC.tickG(G);
  now.t = 100; frames.shift()();   // a visible frame, then pause and the tab hides: no frame sees the pause
  dom.document.hidden = true; G.paused = true;    // the game auto-pauses on hide
  now.t = 5000; dom.document.hidden = false; on.visibilitychange();
  G.paused = false; frames.shift()();
  assert.equal(RC.shown, true, "first frame after the pause restarts the stale clock");
});

test("a LEARN medal card keeps the FINISHED card and its SKIP away, and RETRY's next finish shows it again (#14490)", () => {
  const dom = fakeDom();
  let up = false;
  const { RC } = load(dom, undefined, { DrillRegistry: { cardUp: () => up } });
  const G = { state: "race", session: "race", timeTrial: false, player: { retired: false, finished: true, penalty: 0 },
    netPlay: { active: () => false }, realRace: { isWatch: () => false }, drills: () => assert.fail("a race tick must not make the drill host") };
  RC.tickG(G);
  assert.equal(dom.nodes["retired-card"].hidden, false, "no medal card: the way out");
  up = true; RC.tickG(G);
  assert.equal(dom.nodes["retired-card"].hidden, true);
  assert.ok(!dom.attrs.has("data-retired-wait"));
  up = false; RC.tickG(G);
  assert.equal(dom.nodes["retired-card"].hidden, false);
});

test("a LAST OUT elimination titles the card ELIMINATED, a car failure RETIRED (#14779)", () => {
  for (const [dnf, title] of [["eliminated", "ELIMINATED"], ["engine", "RETIRED"]]) {
    const dom = fakeDom(), { RC } = load(dom);
    RC.tick(view({ player: { retired: true, finished: false, dnf } }));
    assert.equal(dom.nodes["retired-card"].children[0].textContent, title);
  }
});
