/* panel-dock.test.mjs — MOVE / FOLD for the instant-replay dock and ADJUST BACKGROUND (#10923).
 *
 * PanelDock (js/ui/panel-dock.js) owns the state (edge top|bottom, folded), its one stored key, the drag clamp and
 * the snap, and the grip / fold buttons. Pins: the pure maths, persistence per panel id, the folded-height budget
 * at 852x393, a grip drag that never leaks a pointer to the stage underneath, and the CSS / caller wiring.
 * Also the CSS that stands the driving controls down behind the replay dock and sizes its small controls (#15779).
 * No browser: a VM with mini-dom.
 *
 * Run: node --test tests/unit/panel-dock.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";
import { cssRules, rulesFor, declares } from "../helpers/css-rules.mjs";

const read = (p) => fs.readFileSync(new URL("../../" + p, import.meta.url), "utf8");
const SRC = read("js/ui/panel-dock.js").replace(/^const PanelDock/m, "var PanelDock");

function boot({ storage = [], h = 393 } = {}) {
  const dom = makeDom(), store = new Map(storage);
  const ctx = vm.createContext({ window: { innerWidth: 852, innerHeight: h }, document: dom.document, localStorage: makeStorage(store) });
  vm.runInContext(SRC, ctx, { filename: absSrc("js/ui/panel-dock.js") });
  return { P: ctx.PanelDock, doc: dom.document, store };
}
const ev = (type, o = {}) => {
  const e = { type, button: 0, pointerId: 1, clientY: 0, cancelable: true, stopped: false, prevented: false, ...o };
  e.stopPropagation = () => { e.stopped = true; };
  e.preventDefault = () => { e.prevented = true; };
  return e;
};
// mini-dom dispatches to an element's own listeners; collect them so a test can fire by hand.
function listeners(el) {
  const map = new Map(), add = el.addEventListener?.bind(el);
  el.addEventListener = (t, fn, o) => { (map.get(t) || map.set(t, []).get(t)).push(fn); add?.(t, fn, o); };
  return (e) => { for (const fn of map.get(e.type) || []) fn(e); return e; };
}
function panelIn(doc, id) {
  const p = doc.createElement("div");
  p.id = id;
  p.getBoundingClientRect = () => ({ top: 330, height: 56, bottom: 386 });
  doc.body.appendChild(p);
  return p;
}

test("parse / serialize: a stored value round-trips; anything else is the bottom, open default", () => {
  const { P } = boot();
  assert.deepEqual({ ...P.parse("top:f") }, { edge: "top", fold: true });
  assert.deepEqual({ ...P.parse("bottom") }, { edge: "bottom", fold: false });
  for (const bad of [null, undefined, "", "left", "top:x", 3, "TOP"]) assert.deepEqual({ ...P.parse(bad) }, { edge: "bottom", fold: false }, String(bad));
  for (const s of [{ edge: "top", fold: true }, { edge: "top", fold: false }, { edge: "bottom", fold: true }]) assert.deepEqual({ ...P.parse(P.serialize(s)) }, s);
  assert.deepEqual({ ...P.readAll("[1]") }, {});
  assert.deepEqual({ ...P.readAll("{bad") }, {});
});

test("clampDrag keeps the panel inside the viewport; snap picks the nearer edge", () => {
  const { P } = boot();
  const vh = 393, h = 56;
  assert.equal(P.clampDrag("bottom", 40, h, vh), 0, "a bottom panel cannot go below the floor");
  assert.equal(P.clampDrag("bottom", -1000, h, vh), -(vh - h), "nor above the ceiling");
  assert.equal(P.clampDrag("top", -40, h, vh), 0);
  assert.equal(P.clampDrag("top", 1000, h, vh), vh - h);
  assert.equal(P.snap("bottom", -100, h, vh), "bottom", "a short lift stays at the bottom");
  assert.equal(P.snap("bottom", -200, h, vh), "top", "past half way it snaps to the top");
  assert.equal(P.snap("top", 200, h, vh), "bottom");
  assert.equal(P.snap("top", 100, h, vh), "top");
  assert.equal(P.flip("top"), "bottom");
  assert.equal(P.flip("bottom"), "top");
});

test("a folded bar (one 44 px row plus padding) covers at most 20% of 852x393; two open rows do not", () => {
  const { P } = boot();
  assert.equal(P.FOLD_MAX, 0.2);
  const pad = 2 * 8 * 0.67, border = 2;
  assert.ok(P.foldFits(44 + pad + border, 393), "folded replay / editor bar fits the budget");
  assert.ok(!P.foldFits(3 * 44 + pad, 393), "the open replay dock (scrub + two rows) is what the fold is for");
});

test("attach: grip and fold buttons, state on the panel, persisted per id in apex26.panelDock", () => {
  const { P, doc, store } = boot({ storage: [["apex26.panelDock", JSON.stringify({ frame: "top" })]] });
  const replay = panelIn(doc, "pm-replay-dock"), frame = panelIn(doc, "pfe-bar");
  const r = P.attach(replay, { id: "replay", label: "replay controls" });
  const f = P.attach(frame, { id: "frame", label: "background controls" });
  assert.equal(P.attach(replay, { id: "replay" }), null, "attach is idempotent (showDock runs per replay)");
  assert.equal(replay.firstChild, r.tools, "tools lead the panel (first in tab order)");
  assert.equal(replay.dataset.pdEdge, "bottom");
  assert.equal(frame.dataset.pdEdge, "top", "the stored edge is read back per id");
  assert.equal(r.grip.getAttribute("type"), "button");
  assert.equal(r.fold.getAttribute("aria-expanded"), "true");
  assert.equal(r.fold.getAttribute("aria-controls"), "pm-replay-dock");
  assert.match(r.grip.getAttribute("aria-label"), /^Move replay controls to the top/);
  r.set({ fold: true });
  assert.equal(replay.dataset.pdFold, "1");
  assert.equal(r.fold.getAttribute("aria-expanded"), "false");
  assert.match(r.fold.getAttribute("aria-label"), /^Expand/);
  assert.deepEqual(JSON.parse(store.get("apex26.panelDock")), { frame: "top", replay: "bottom:f" }, "one key, both panels");
  f.set({ edge: "bottom" });
  assert.deepEqual(JSON.parse(store.get("apex26.panelDock")), { frame: "bottom", replay: "bottom:f" });
  r.set({ fold: false });
  assert.equal(replay.dataset.pdFold, undefined);
});

test("keyboard: Enter/Space on the grip (a click) flips the edge; arrows snap; fold toggles", () => {
  const { P, doc } = boot();
  const panel = panelIn(doc, "pm-replay-dock");
  const r = P.attach(panel, { id: "replay", label: "replay controls" });
  // attach already bound its listeners; re-read them through a fresh wrapper on a second panel instead.
  const p2 = panelIn(doc, "pfe-bar");
  const fireGrip = { fn: null }, fireFold = { fn: null };
  const origCreate = doc.createElement.bind(doc);
  let n = 0;
  doc.createElement = (tag) => { const el = origCreate(tag); if (tag === "button") { const fire = listeners(el); (n++ === 0 ? fireGrip : fireFold).fn = fire; } return el; };
  const k = P.attach(p2, { id: "frame", label: "background controls" });
  doc.createElement = origCreate;
  fireGrip.fn(ev("click"));
  assert.equal(p2.dataset.pdEdge, "top", "a tap / Enter / Space flips to the top");
  const down = fireGrip.fn(ev("keydown", { key: "ArrowDown" }));
  assert.equal(p2.dataset.pdEdge, "bottom");
  assert.ok(down.prevented && down.stopped, "the arrow is the grip's, not MenuNav's or the stage's");
  const again = fireGrip.fn(ev("keydown", { key: "ArrowDown" }));
  assert.equal(again.prevented, false, "at the bottom already: ArrowDown is left to spatial focus");
  fireFold.fn(ev("click"));
  assert.equal(k.state().fold, true);
  assert.equal(r.state().edge, "bottom", "panels are independent");
});

test("drag: the grip owns its pointers (no leak to the photo pan or the scrub), and a release snaps", () => {
  const { P, doc } = boot();
  const panel = panelIn(doc, "pfe-bar");
  const origCreate = doc.createElement.bind(doc);
  let fire = null;
  doc.createElement = (tag) => { const el = origCreate(tag); if (tag === "button" && !fire) { el.setPointerCapture = () => {}; fire = listeners(el); } return el; };
  const k = P.attach(panel, { id: "frame", label: "background controls" });
  doc.createElement = origCreate;
  const down = fire(ev("pointerdown", { clientY: 360 }));
  assert.ok(down.stopped && down.prevented, "pointerdown never reaches the stage");
  const jitter = fire(ev("pointermove", { clientY: 356 }));
  assert.ok(jitter.stopped);
  assert.equal(panel.dataset.pdDrag, undefined, `under ${P.SLOP} px is still a tap`);
  const move = fire(ev("pointermove", { clientY: 120 }));
  assert.ok(move.stopped && move.prevented, "pointermove never pans the photo underneath");
  assert.equal(panel.dataset.pdDrag, "1");
  assert.equal(panel.style.getPropertyValue("--pd-dy"), "-240px", "the panel follows the finger");
  const up = fire(ev("pointerup", { clientY: 120 }));
  assert.ok(up.stopped);
  assert.equal(k.state().edge, "top", "released above half way: snapped to the top");
  assert.equal(panel.dataset.pdDrag, undefined);
  fire(ev("click"));
  assert.equal(k.state().edge, "top", "the click that ends a drag does not flip it back");
  fire(ev("click"));
  assert.equal(k.state().edge, "bottom", "the next tap does");
});

test("drag: a lost pointer capture mid-drag ends it without a snap (#11465 H2)", () => {
  const { P, doc } = boot();
  const panel = panelIn(doc, "pfe-bar");
  const origCreate = doc.createElement.bind(doc);
  let fire = null, captured = false;
  doc.createElement = (tag) => {
    const el = origCreate(tag);
    if (tag === "button" && !fire) {
      el.setPointerCapture = () => { captured = true; };
      el.hasPointerCapture = () => captured;
      fire = listeners(el);
    }
    return el;
  };
  const k = P.attach(panel, { id: "frame", label: "background controls" });
  doc.createElement = origCreate;
  fire(ev("pointerdown", { clientY: 360 }));
  fire(ev("pointermove", { clientY: 120 }));
  assert.equal(panel.dataset.pdDrag, "1");
  fire(ev("lostpointercapture", { clientY: 120 }));
  assert.equal(panel.dataset.pdDrag, "1", "a stale event cannot end a newly captured drag");
  captured = false;
  fire(ev("lostpointercapture", { clientY: 120 }));
  assert.equal(panel.dataset.pdDrag, undefined, "the drag flag is cleared");
  assert.equal(panel.style.getPropertyValue("--pd-dy"), "", "the drag offset is cleared");
  assert.equal(k.state().edge, "bottom", "a lost capture is no release: no snap");
  fire(ev("pointermove", { clientY: 60 }));
  assert.equal(panel.dataset.pdDrag, undefined, "a later move does not resume the ended drag");
  fire(ev("click"));
  assert.equal(k.state().edge, "top", "the first keyboard or pad click still flips the panel");
});

test("drag: pointer cancellation leaves the next grip click available", () => {
  const { P, doc } = boot();
  const panel = panelIn(doc, "pfe-bar");
  const origCreate = doc.createElement.bind(doc);
  let fire = null;
  doc.createElement = (tag) => { const el = origCreate(tag); if (tag === "button" && !fire) { el.setPointerCapture = () => {}; fire = listeners(el); } return el; };
  const k = P.attach(panel, { id: "frame", label: "background controls" });
  doc.createElement = origCreate;
  fire(ev("pointerdown", { clientY: 360 }));
  fire(ev("pointermove", { clientY: 120 }));
  fire(ev("pointercancel", { pointerId: 2 }));
  assert.equal(panel.dataset.pdDrag, "1", "an unrelated pointer cannot cancel the active drag");
  fire(ev("pointercancel"));
  assert.equal(panel.dataset.pdDrag, undefined);
  assert.equal(k.state().edge, "bottom", "cancellation does not snap the panel");
  fire(ev("click"));
  assert.equal(k.state().edge, "top", "the first keyboard or pad click flips the panel");
});

test("storage failure: attach still works on defaults", () => {
  const dom = makeDom();
  const ctx = vm.createContext({ window: { innerHeight: 393 }, document: dom.document,
    localStorage: { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } } });
  vm.runInContext(SRC, ctx, { filename: absSrc("js/ui/panel-dock.js") });
  const p = dom.document.createElement("div");
  dom.document.body.appendChild(p);
  const r = ctx.PanelDock.attach(p, { id: "replay" });
  r.set({ edge: "top", fold: true });
  assert.equal(p.dataset.pdEdge, "top");
});

test("fold: a focused control that the fold hides hands focus to the fold button", () => {
  const { P, doc } = boot();
  const panel = panelIn(doc, "pfe-bar");
  const cancel = doc.createElement("button");
  panel.appendChild(cancel);
  const r = P.attach(panel, { id: "frame" });
  cancel.focus();
  r.set({ fold: true });
  assert.equal(doc.activeElement, r.fold);
});

test("wiring: both panels attach through PanelDock, lazy, and their CSS folds to the Done-when controls", () => {
  const replay = read("js/camera/replay-buf.js"), editor = read("js/ui/photo-frame-editor.js");
  const dialogs = read("css/dialogs.css"), exp = read("css/experience.css"), manifest = read("tools/manifest.cjs");
  const load = 'ScriptLoader.create().load(["js/ui/panel-dock.js"]';
  const need = [
    [replay, 'PanelDock.attach(d, { id: "replay"'], [replay, load], [editor, 'PanelDock.attach(bar, { id: "frame"'], [editor, load],
    // folded replay: scrub + play; folded editor: zoom + DONE; both dock top; 44 px grip and fold, no page gesture
    [dialogs, '#pm-replay-dock[data-pd-fold] > :not([data-pd="tools"], #pm-replay-play, #pm-replay-scrub) { display: none; }'],
    [exp, '#pfe-bar[data-pd-fold] #pfe-actions > :not(#pfe-done) { display: none; }'],
    [dialogs, '#pm-replay-dock[data-pd-edge="top"]'], [exp, '#pfe-bar[data-pd-edge="top"]'],
    [dialogs, 'min-width: max(44px, var(--tap)); min-height: max(44px, var(--tap)); padding: 0;\n  touch-action: none;'],
  ];
  const missing = need.filter(([src, s]) => !src.includes(s)).map(([, s]) => s);
  if (manifest.indexOf('"js/ui/panel-dock.js"') > manifest.indexOf('"js/ui/photo-frame-editor.js",')) missing.push("LAZY_UI_PRESETS: panel-dock before its editor");
  assert.deepEqual(missing, []);
});

test("#15779: while the replay dock is up no driving control can be hit, and none of them moves", () => {
  const rules = cssRules(read("css/touch-controls.css"));
  const [gate, flag, ...more] = rulesFor(rules, /^body:has\(> #pm-replay-dock:not\(\[hidden\]\)\)/);
  assert.ok(gate, "a rule keyed on the shown dock");
  assert.equal(more.length, 0);
  // WORK ON CAR, END SESSION and the strategy reply live in css/hud.css: they read the flag body carries meanwhile.
  assert.deepEqual([...flag.decls], [["--replay-hides", "hidden"]]);
  const hud = cssRules(read("css/hud.css"));
  for (const sel of ["#hud-pit-actions", "#hud-strat", "#hud-mirror-chip"]) assert.ok(declares(hud, sel, "visibility", "var(--replay-hides, inherit)"), sel);
  // Visibility alone: display, position or size here would change what BACK TO PAUSE restores.
  assert.deepEqual([...gate.decls], [["visibility", "hidden"]]);
  const covered = gate.selector.match(/:is\((.*)\)$/)[1].split(",").map((x) => x.trim());
  const html = read("index.html");
  const buttons = [...html.matchAll(/<button id="(btn-[a-z-]+|shift-[a-z]+|pausebtn)"( class="touchbtn)?/g)];
  assert.ok(buttons.length >= 10, "read the shell's race buttons: " + buttons.length);
  const live = buttons.filter((m) => !(m[2] ? covered.includes(".touchbtn") : covered.includes("#" + m[1]))).map((m) => m[1]);
  assert.deepEqual(live, ["btn-cam"], "only the camera button stays: it re-frames the replay");
  for (const sel of [".dock", "#tear-off-btn"]) assert.ok(covered.includes(sel), sel);
});

test("#15779: the replay dock's rate and moment picker are full targets, and an empty picker is not shown", () => {
  const rules = cssRules(read("css/dialogs.css"));
  assert.ok(declares(rules, "#pm-replay-dock #pm-replay-rate", "min-width", "max(44px, var(--tap))"));
  assert.ok(declares(rules, "#pm-replay-tag", "min-height", "var(--tap-paint)"));
  assert.ok(declares(rules, "#pm-replay-tag", "min-width", "min(9rem, 100%)"));
  assert.ok(declares(rules, "#pm-replay-tag:empty", "display", "none"));
});
