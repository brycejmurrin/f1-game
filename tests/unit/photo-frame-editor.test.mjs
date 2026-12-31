/* photo-frame-editor.test.mjs — ADJUST BACKGROUND (#10272): the Home photo's per-slot frame.
 *
 * PhotoStudio (js/ui/photo-studio.js) owns the stored frame: strict parse, clamp, the CSS it paints and
 * the reset when a slot gets a new image. PhotoFrameEditor (js/ui/photo-frame-editor.js) owns the gesture
 * maths (pan, pinch, wheel, keys), the CANCEL/DONE session and the dialog. No browser: a VM with mini-dom.
 *
 * Run: node --test tests/unit/photo-frame-editor.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";

const read = (p) => fs.readFileSync(new URL("../../" + p, import.meta.url), "utf8");
const STUDIO = read("js/ui/photo-studio.js").replace(/^const PhotoStudio/m, "var PhotoStudio");
const EDITOR = read("js/ui/photo-frame-editor.js").replace(/^const PhotoFrameEditor/m, "var PhotoFrameEditor");
const IMG_L = "data:image/jpeg;base64,TEFORFNDQVBF", IMG_P = "data:image/jpeg;base64,UE9SVFJBSVQ=";
const KEY = { landscape: "apex26.photoBackground", portrait: "apex26.photoBackgroundPortrait" };
const FKEY = { landscape: "apex26.photoBackgroundFrame", portrait: "apex26.photoBackgroundPortraitFrame" };

function boot({ w = 852, h = 393, storage = [], aspect = 4 / 3, failDecode = false, media = null } = {}) {
  const dom = makeDom(), store = new Map(storage), winEvents = new Map(), events = [];
  const win = { innerWidth: w, innerHeight: h,
    addEventListener: (t, fn) => { if (!winEvents.has(t)) winEvents.set(t, new Set()); winEvents.get(t).add(fn); },
    removeEventListener: (t, fn) => winEvents.get(t)?.delete(fn),
    dispatchEvent: (e) => events.push(e) };
  const decodes = { n: 0 };
  class Image { set src(v) { decodes.n++; this._src = v; this.naturalWidth = aspect * 300; this.naturalHeight = 300; queueMicrotask(() => (failDecode ? this.onerror : this.onload)?.()); } get src() { return this._src; } }
  const ctx = vm.createContext({ window: win, document: dom.document, Image, ...(media && { matchMedia: (q) => ({ matches: media(q) }) }),
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    localStorage: makeStorage(store),
    GameStore: { store: { rawSet: (k, v) => { store.set(k, String(v)); return true; }, rawDel: (k) => { store.delete(k); return true; } } },
    Log: { info() {}, warn() {} } });
  withM4(ctx);   // the real js/core/mat4.js: M4.clamp
  vm.runInContext(STUDIO, ctx, { filename: absSrc("js/ui/photo-studio.js") });
  vm.runInContext(EDITOR, ctx, { filename: absSrc("js/ui/photo-frame-editor.js") });
  const resize = (nw, nh) => { win.innerWidth = nw; win.innerHeight = nh; for (const fn of winEvents.get("resize") || []) fn({ type: "resize" }); };
  const fire = (type, detail) => { for (const fn of [...(winEvents.get(type) || [])]) fn({ type, detail }); };
  return { P: ctx.PhotoStudio, E: ctx.PhotoFrameEditor, dom, store, win, events, resize, fire, decodes };
}
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} vs ${b}`);
const tick = () => new Promise((r) => setImmediate(r));
const plain = (f) => ({ x: f.x, y: f.y, zoom: f.zoom });

test("parseFrame: missing, malformed and out-of-range text is the default frame", () => {
  const { P } = boot();
  for (const bad of [null, undefined, "", "0.5,0.5", "a,b,c", "0.5,0.5,1,2", "1.2,0.5,1", "0.5,-0.1,1", "0.5,0.5,0.9", "0.5,0.5,4.5", "NaN,0.5,1", "1e3,0,1"]) {
    assert.deepEqual(plain(P.parseFrame(bad)), { x: 0.5, y: 0.5, zoom: 1 }, String(bad));
  }
  assert.deepEqual(plain(P.parseFrame("0.25,1,3.5")), { x: 0.25, y: 1, zoom: 3.5 });
  assert.deepEqual(plain(P.parseFrame("0,0,4")), { x: 0, y: 0, zoom: 4 }, "the edges are in range");
});

test("clampFrame pins a gesture write into range; junk fields take the default", () => {
  const { P } = boot();
  assert.deepEqual(plain(P.clampFrame({ x: -3, y: 9, zoom: 99 })), { x: 0, y: 1, zoom: 4 });
  assert.deepEqual(plain(P.clampFrame({ x: NaN, y: "1", zoom: 0.2 })), { x: 0.5, y: 0.5, zoom: 1 });
  assert.deepEqual(plain(P.clampFrame(null)), { x: 0.5, y: 0.5, zoom: 1 });
});

test("frameCss: the default frame paints exactly today's cover / center", () => {
  const { P } = boot();
  assert.deepEqual(plain2(P.frameCss(P.DEFAULT_FRAME, 852, 393, 4 / 3)), { size: "cover", pos: "center" });
  assert.deepEqual(plain2(P.frameCss({ x: 0.5, y: 0.5, zoom: 1 }, 393, 852, 0)), { size: "cover", pos: "center" }, "even before the image decodes");
  assert.deepEqual(plain2(P.frameCss({ x: 0.2, y: 0.5, zoom: 1 }, 852, 393, 4 / 3)), { size: "cover", pos: "20% 50%" });
  // A 4:3 photo on the wide phone covers by width: zoom scales the width.
  assert.deepEqual(plain2(P.frameCss({ x: 0.5, y: 0.5, zoom: 2 }, 852, 393, 4 / 3)), { size: "200% auto", pos: "50% 50%" });
  // On the tall phone the same photo covers by height.
  assert.deepEqual(plain2(P.frameCss({ x: 0.5, y: 0.5, zoom: 2 }, 393, 852, 4 / 3)), { size: "auto 200%", pos: "50% 50%" });
  // Zoomed but aspect unknown: still covers, never a letterbox.
  assert.equal(P.frameCss({ x: 0.5, y: 0.5, zoom: 2 }, 852, 393, 0).size, "cover");
});
function plain2(c) { return { size: c.size, pos: c.pos }; }

test("each slot keeps its own frame, and a new image resets only that slot's frame", () => {
  const { P, store } = boot({ storage: [[KEY.landscape, IMG_L], [KEY.portrait, IMG_P]] });
  assert.ok(P.setFrame({ x: 0.1, y: 0.2, zoom: 2 }, "landscape"));
  assert.ok(P.setFrame({ x: 0.9, y: 0.8, zoom: 3 }, "portrait"));
  assert.deepEqual(plain(P.frame("landscape")), { x: 0.1, y: 0.2, zoom: 2 });
  assert.deepEqual(plain(P.frame("portrait")), { x: 0.9, y: 0.8, zoom: 3 });
  assert.ok(P.setBackground(IMG_P, "landscape"));
  assert.equal(store.has(FKEY.landscape), false, "a new landscape image starts centred at zoom 1");
  assert.deepEqual(plain(P.frame("landscape")), { x: 0.5, y: 0.5, zoom: 1 });
  assert.deepEqual(plain(P.frame("portrait")), { x: 0.9, y: 0.8, zoom: 3 }, "the other slot keeps its frame");
  assert.ok(P.setBackground("", "portrait"));
  assert.equal(store.has(FKEY.portrait), false, "clearing a slot drops its frame too");
  assert.ok(P.setFrame(P.DEFAULT_FRAME, "landscape"));
  assert.equal(store.has(FKEY.landscape), false, "the default frame is no key at all");
  assert.equal(P.setFrame({ x: 0, y: 0, zoom: 2 }, "sideways"), false, "an unknown slot writes nothing");
});

test("a fallback orientation paints with the source slot's frame", () => {
  const { P } = boot({ w: 393, h: 852, storage: [[KEY.landscape, IMG_L], [FKEY.landscape, "0.1000,0.3000,2.0000"], [FKEY.portrait, "0.9000,0.9000,3.0000"]] });
  assert.equal(P.shownSlot(), "landscape", "portrait has no image: the landscape one shows");
  assert.deepEqual(plain(P.frame()), { x: 0.1, y: 0.3, zoom: 2 }, "and with its own frame, not portrait's stale one");
});

// ── Gesture maths. 852 x 393 screen, 4:3 photo: cover is 852 x 639, so 246 px of vertical overflow at zoom 1. ──
const CW = 852, CH = 393, AR = 4 / 3;
const covers = (E, f) => { const b = E.box(f, CW, CH, AR); return b.left <= 1e-6 && b.top <= 1e-6 && b.left + b.W >= CW - 1e-6 && b.top + b.H >= CH - 1e-6; };

test("pan moves the image with the finger and stops at the edge, at any zoom", () => {
  const { E, P } = boot();
  const f0 = { ...P.DEFAULT_FRAME };
  const down = E.pan(f0, 0, 50, CW, CH, AR);   // drag down 50 px: the top edge comes 50 px closer
  near(E.box(down, CW, CH, AR).top, E.box(f0, CW, CH, AR).top + 50, "image follows the finger");
  near(down.x, 0.5, "no horizontal overflow at zoom 1 on this axis: x is kept");
  const top = E.pan(f0, 0, 5000, CW, CH, AR);
  assert.equal(top.y, 0, "a pan past the top edge stops at it");
  for (const zoom of [1, 2.5, 4]) {
    for (const [dx, dy] of [[9999, 9999], [-9999, -9999], [9999, -9999], [-9999, 9999]]) {
      const f = E.pan({ x: 0.5, y: 0.5, zoom }, dx, dy, CW, CH, AR);
      assert.ok(covers(E, f), `zoom ${zoom} pan ${dx},${dy} keeps the screen covered`);
    }
  }
});

test("pinch keeps the image point under the fingers' midpoint and scales by the spread", () => {
  const { E } = boot();
  const f = { x: 0.5, y: 0.5, zoom: 1 }, mid = { x: 300, y: 200 };
  const before = E.box(f, CW, CH, AR), u = (mid.x - before.left) / before.W, v = (mid.y - before.top) / before.H;
  const g = E.pinch(f, { ...mid, d: 100 }, { ...mid, d: 200 }, CW, CH, AR);
  near(g.zoom, 2, "spread doubled: zoom doubled");
  const after = E.box(g, CW, CH, AR);
  near(after.left + u * after.W, mid.x, "x under the midpoint holds");
  near(after.top + v * after.H, mid.y, "y under the midpoint holds");
  const capped = E.pinch(g, { ...mid, d: 10 }, { ...mid, d: 1000 }, CW, CH, AR);
  assert.equal(capped.zoom, 4, "zoom caps at 4");
  const floor = E.pinch(g, { ...mid, d: 1000 }, { ...mid, d: 10 }, CW, CH, AR);
  assert.equal(floor.zoom, 1, "and never below cover");
  assert.ok(covers(E, floor));
});

test("wheel: a notch zooms about the pointer; line and page modes scale the delta", () => {
  const { E } = boot();
  const f = { x: 0.5, y: 0.5, zoom: 1 };
  near(E.wheel(f, { deltaY: -100, deltaMode: 0 }, 426, 196, CW, CH, AR).zoom, Math.exp(0.2), "one 100 px notch in");
  near(E.wheel(f, { deltaY: -3, deltaMode: 1 }, 426, 196, CW, CH, AR).zoom, Math.exp(48 * 0.002), "3 lines = 48 px");
  near(E.wheel(f, { deltaY: -10, deltaMode: 0, ctrlKey: true }, 426, 196, CW, CH, AR).zoom, Math.exp(0.1), "trackpad pinch is steeper");
  assert.equal(E.wheel(f, { deltaY: 100 }, 426, 196, CW, CH, AR).zoom, 1, "out from cover stays at cover");
});

test("keys: arrows step 6% of the short side, + / - / PageUp / PageDown zoom about the centre, others are not ours", () => {
  const { E } = boot();
  const f = { x: 0.5, y: 0.5, zoom: 2 }, step = Math.round(CH * 0.06);
  const right = E.key(f, "ArrowRight", CW, CH, AR);
  near(E.box(right, CW, CH, AR).left, E.box(f, CW, CH, AR).left + step, "ArrowRight moves the image right one step");
  const up = E.key(f, "ArrowUp", CW, CH, AR);
  near(E.box(up, CW, CH, AR).top, E.box(f, CW, CH, AR).top - step, "ArrowUp moves it up");
  near(E.key(f, "+", CW, CH, AR).zoom, 2 * E.ZOOM_STEP, "+");
  near(E.key(f, "PageUp", CW, CH, AR).zoom, 2 * E.ZOOM_STEP, "PageUp (pad right trigger)");
  near(E.key(f, "-", CW, CH, AR).zoom, 2 / E.ZOOM_STEP, "-");
  near(E.key(f, "PageDown", CW, CH, AR).zoom, 2 / E.ZOOM_STEP, "PageDown (pad left trigger)");
  assert.equal(E.key(f, "Tab", CW, CH, AR), null);
  assert.equal(E.key(f, "Enter", CW, CH, AR), null);
});

test("session: CANCEL restores the saved frames, DONE writes only the slots that changed, rotation follows the shown slot", () => {
  const { E, P, store, win } = boot({ storage: [[KEY.landscape, IMG_L], [KEY.portrait, IMG_P], [FKEY.portrait, "0.2000,0.2000,2.0000"]] });
  const s = E.session(P);
  assert.equal(s.slot(), "landscape");
  s.set({ x: 0, y: 1, zoom: 3 });
  assert.ok(s.changed());
  s.cancel();
  assert.deepEqual(plain(s.frame()), { x: 0.5, y: 0.5, zoom: 1 }, "cancel drops the working frame");
  assert.equal(s.changed(), false);
  s.set({ x: 0.3, y: 0.4, zoom: 1.5 });
  win.innerWidth = 393; win.innerHeight = 852;
  assert.equal(s.follow(), "portrait", "rotating to portrait edits the portrait slot");
  assert.deepEqual(plain(s.frame()), { x: 0.2, y: 0.2, zoom: 2 });
  const portraitBefore = store.get(FKEY.portrait);
  assert.ok(s.done());
  assert.deepEqual(plain(P.frame("landscape")), { x: 0.3, y: 0.4, zoom: 1.5 }, "the landscape edit is written");
  assert.equal(store.get(FKEY.portrait), portraitBefore, "the untouched portrait frame is not rewritten");
});

// #10483: portrait with only a landscape image. The frame belongs to the IMAGE (image-relative x / y and a zoom over
// cover), and the portrait screen paints the landscape frame (the fallback test above), so the editor edits that
// frame: what you see is what is saved. It never writes the empty portrait slot, and an untouched DONE writes nothing.
test("portrait fallback: the editor edits the shown landscape frame only; an untouched DONE overwrites nothing", () => {
  const storage = [[KEY.landscape, IMG_L], [FKEY.landscape, "0.1000,0.3000,2.0000"]];
  const a = boot({ w: 393, h: 852, storage });
  const s0 = a.E.session(a.P);
  assert.equal(s0.slot(), "landscape", "the session starts on the slot whose image portrait shows");
  assert.equal(s0.changed(), false);
  assert.ok(s0.done());
  assert.equal(a.store.get(FKEY.landscape), "0.1000,0.3000,2.0000", "opening and DONE leaves the landscape frame byte-identical");
  assert.equal(a.store.has(FKEY.portrait), false, "and writes no portrait frame");
  assert.equal(a.events.length, 0, "no frame event either");

  const b = boot({ w: 393, h: 852, storage });
  const s = b.E.session(b.P);
  s.set({ x: 0.7, y: 0.6, zoom: 1.5 });
  assert.ok(s.done());
  assert.deepEqual(plain(b.P.frame("landscape")), { x: 0.7, y: 0.6, zoom: 1.5 }, "the edit lands on the frame portrait paints");
  assert.deepEqual(plain(b.P.frame()), { x: 0.7, y: 0.6, zoom: 1.5 }, "so the portrait screen shows exactly what was framed");
  assert.equal(b.store.has(FKEY.portrait), false, "the empty portrait slot gets no frame");
});

test("the editor dialog: labelled, Escape door is CANCEL, cancel restores the saved frame and returns focus", async () => {
  const { E, P, dom, store } = boot({ storage: [[KEY.landscape, IMG_L], [FKEY.landscape, "0.1000,0.1000,2.0000"]] });
  const opener = dom.makeElement("button"); dom.body.appendChild(opener); opener.focus();
  const closed = [];
  assert.equal(E.open({ opener, onClose: (r) => closed.push(r) }), true);
  const dlg0 = dom.byId("photo-frame-editor");
  assert.equal(dlg0.style.getPropertyValue("--pfe-size"), "cover", "until the photo decodes, a zoomed frame paints cover");
  await tick();
  const dlg = dom.byId("photo-frame-editor");
  assert.equal(dlg.tagName, "DIALOG");
  assert.equal(dlg.getAttribute("aria-labelledby"), "pfe-title");
  assert.equal(dom.byId("pfe-title").textContent, "ADJUST BACKGROUND");
  assert.equal(dlg.getAttribute("aria-describedby"), "pfe-help");
  assert.equal(dlg.getAttribute("data-esc-close"), "pfe-cancel", "TopModal's Escape and Back press CANCEL");
  assert.equal(dom.byId("pfe-cancel").textContent, "CANCEL");
  assert.equal(dom.byId("pfe-stage").getAttribute("data-nav"), "own", "MenuNav leaves the stage's arrows to it");
  assert.equal(dom.byId("pfe-zoom").getAttribute("aria-valuetext"), "2.00 times");
  assert.equal(dlg.style.getPropertyValue("--pfe-size"), "200% auto");
  assert.equal(dom.document.activeElement, dom.byId("pfe-stage"), "focus lands on the framing area");
  // A drag, then the dialog's native cancel (Escape on <dialog>, the pad's B).
  dom.dispatch(dom.byId("pfe-stage"), { type: "pointerdown", pointerId: 1, button: 0, clientX: 100, clientY: 100 });
  dom.dispatch(dom.byId("pfe-stage"), { type: "pointermove", pointerId: 1, clientX: 160, clientY: 130 });
  assert.notEqual(dlg.style.getPropertyValue("--pfe-pos"), "10% 10%", "the drag repaints live");
  const ev = { type: "cancel" };
  dom.dispatch(dlg, ev);
  assert.equal(ev.defaultPrevented, true, "the native close is replaced by CANCEL");
  assert.deepEqual(closed, ["cancel"]);
  assert.equal(store.get(FKEY.landscape), "0.1000,0.1000,2.0000", "CANCEL leaves the saved frame");
  assert.equal(dom.document.activeElement, opener, "focus returns to the opener");
  assert.equal(dlg.parentNode, null, "the dialog is removed");
  assert.equal(E.isOpen(), false);
});

test("rotating during a pinch cannot carry landscape contacts into the portrait crop", async () => {
  const { E, P, dom, resize } = boot({ storage: [[KEY.landscape, IMG_L], [KEY.portrait, IMG_P]] });
  E.open({});
  await tick();
  const stage = dom.byId("pfe-stage");
  const touch = (type, pointerId, clientX) => dom.dispatch(stage, { type, pointerType: "touch", pointerId, clientX, clientY: 100, button: 0 });
  touch("pointerdown", 1, 100);
  touch("pointerdown", 2, 200);
  touch("pointermove", 2, 250);
  resize(393, 852);
  touch("pointermove", 2, 325);
  touch("pointercancel", 1, 100);
  touch("pointerup", 2, 325);
  dom.byId("pfe-done").click();
  assert.equal(P.frame("landscape").zoom, 1.5);
  assert.equal(P.frame("portrait").zoom, 1, "only a new gesture may edit portrait");
});

test("after orientation clears a pinch, a fresh pinch on the restored slot still works", async () => {
  const { E, P, dom, resize } = boot({ storage: [[KEY.landscape, IMG_L], [KEY.portrait, IMG_P]] });
  E.open({});
  await tick();
  const stage = dom.byId("pfe-stage");
  const touch = (type, pointerId, clientX) => dom.dispatch(stage, { type, pointerType: "touch", pointerId, clientX, clientY: 100, button: 0 });
  touch("pointerdown", 1, 100);
  touch("pointerdown", 2, 200);
  touch("pointermove", 2, 250);
  resize(393, 852);
  touch("pointerup", 1, 100);
  touch("pointerup", 2, 250);
  resize(852, 393);
  touch("pointerdown", 3, 100);
  touch("pointerdown", 4, 200);
  touch("pointermove", 4, 300);
  touch("pointerup", 3, 100);
  touch("pointerup", 4, 300);
  dom.byId("pfe-done").click();
  assert.equal(P.frame("landscape").zoom, 3, "a new landscape pinch stacks on the saved 1.5× frame");
  assert.equal(P.frame("portrait").zoom, 1);
});

test("same-orientation resize during a pinch keeps the active pointer gesture", async () => {
  const { E, dom, resize } = boot({ storage: [[KEY.landscape, IMG_L]] });
  E.open({});
  await tick();
  const stage = dom.byId("pfe-stage");
  const zoom = dom.byId("pfe-zoom");
  const pinch = (type, pointerId, clientX) => dom.dispatch(stage, { type, pointerId, clientX, clientY: 100, button: 0 });
  pinch("pointerdown", 1, 100);
  pinch("pointerdown", 2, 200);
  pinch("pointermove", 2, 250);
  assert.equal(+zoom.value, 150, "pinch is live");
  resize(800, 393);
  pinch("pointermove", 2, 300);
  assert.ok(+zoom.value > 150, "the pinch continues after a width-only resize");
  pinch("pointerup", 1, 100);
  pinch("pointerup", 2, 300);
  assert.equal(E.isOpen(), true);
});

test("losing one captured finger ends a pinch and lets the remaining finger pan", async () => {
  const { E, P, dom } = boot({ storage: [[KEY.landscape, IMG_L]] });
  E.open({});
  await tick();
  const stage = dom.byId("pfe-stage");
  const pointer = (type, pointerId, clientX) => dom.dispatch(stage, { type, pointerId, clientX, clientY: 100, button: 0 });
  pointer("pointerdown", 1, 100);
  pointer("pointerdown", 2, 200);
  pointer("pointermove", 2, 300);
  assert.equal(dom.byId("pfe-zoom").value, "200", "spreading the two fingers zooms in");
  pointer("lostpointercapture", 1, 100);
  const dlg = dom.byId("photo-frame-editor"), before = dlg.style.getPropertyValue("--pfe-pos");
  pointer("pointermove", 2, 250);
  pointer("pointerup", 2, 250);
  assert.notEqual(dlg.style.getPropertyValue("--pfe-pos"), before, "the remaining finger pans");
  dom.byId("pfe-done").click();
  assert.equal(P.frame("landscape").zoom, 2, "the released finger cannot change the saved zoom");
});

test("RESET moves focus to the stage when it disables itself while focused (#14821)", () => {
  const { E, dom } = boot({ storage: [[KEY.landscape, IMG_L]] });
  E.open({});
  const stage = dom.byId("pfe-stage"), reset = dom.byId("pfe-reset"), done = dom.byId("pfe-done");
  const slider = dom.byId("pfe-zoom");
  slider.value = "150";
  dom.dispatch(slider, { type: "input" });
  assert.equal(reset.disabled, false);
  reset.focus();
  assert.equal(dom.document.activeElement, reset);
  reset.click();
  assert.equal(reset.disabled, true, "RESET centres the frame and disables itself");
  assert.equal(dom.document.activeElement, stage, "keyboard focus stays inside the dialog on the stage");
  reset.focus();
  reset.click();
  assert.equal(dom.document.activeElement, stage, "stage still takes focus when stage.focus exists");
  stage.setAttribute("tabindex", "-1");
  stage.tabIndex = -1;
  reset.focus();
  reset.click();
  assert.equal(dom.document.activeElement, done, "DONE is the fallback when the stage cannot take focus");
});

test("RESET does not move focus when it was not focused (#14821)", () => {
  const { E, dom } = boot({ storage: [[KEY.landscape, IMG_L]] });
  E.open({});
  const stage = dom.byId("pfe-stage"), reset = dom.byId("pfe-reset");
  const slider = dom.byId("pfe-zoom");
  slider.value = "150";
  dom.dispatch(slider, { type: "input" });
  assert.equal(dom.document.activeElement, stage, "open leaves focus on the stage");
  reset.click();
  assert.equal(reset.disabled, true);
  assert.equal(dom.document.activeElement, stage, "a RESET click without RESET focused leaves focus put");
});

test("the editor: keys and the slider edit, RESET centres, DONE saves", () => {
  const { E, P, dom } = boot({ storage: [[KEY.landscape, IMG_L]] });
  E.open({});
  const stage = dom.byId("pfe-stage"), reset = dom.byId("pfe-reset");
  assert.equal(reset.disabled, true, "nothing to reset at the default frame");
  const k = { type: "keydown", key: "+" };
  dom.dispatch(stage, k);
  assert.equal(k.defaultPrevented, true);
  assert.equal(dom.byId("pfe-zoom").value, "115", "the zoom slider follows the + key");
  const slider = dom.byId("pfe-zoom"); slider.value = "300";
  dom.dispatch(slider, { type: "input" });
  assert.equal(reset.disabled, false);
  dom.dispatch(stage, { type: "keydown", key: "ArrowLeft" });
  dom.dispatch(stage, { type: "keydown", key: "Enter" });
  assert.equal(dom.document.activeElement, dom.byId("pfe-done"), "Enter hands focus to DONE");
  dom.byId("pfe-done").click();
  const saved = P.frame("landscape");
  near(saved.zoom, 3, "DONE writes the framed zoom");
  assert.ok(saved.x > 0.5, "and the left step (the image moves left: more of its right side shows)");
  E.open({});
  dom.byId("pfe-reset").click();
  dom.byId("pfe-done").click();
  assert.deepEqual(plain(P.frame("landscape")), { x: 0.5, y: 0.5, zoom: 1 }, "RESET then DONE is the default frame");
});

test("the editor refuses to open with no background photo", () => {
  const { E, dom } = boot();
  assert.equal(E.open({}), false);
  assert.equal(dom.body.children.some((n) => n.tagName === "DIALOG"), false);
  assert.equal(E.isOpen(), false);
});


test("a new photo under the open editor closes it as CANCEL; its own frame write does not", () => {
  const { E, fire } = boot({ storage: [[KEY.landscape, IMG_L]] });
  const closed = [];
  E.open({ onClose: (r) => closed.push(r) });
  fire("apex26:photo-background", { slot: "landscape", available: true, frame: true });
  assert.equal(E.isOpen(), true, "a frame write is not a new image");
  fire("apex26:photo-background", { slot: "landscape", available: true });
  assert.deepEqual(closed, ["cancel"]);
  assert.equal(E.isOpen(), false);
});

test("DONE that fails on the second slot rolls the first back, so CANCEL restores both slots (#10999 G257)", () => {
  const { E, P } = boot({ storage: [[KEY.landscape, IMG_L], [KEY.portrait, IMG_P], [FKEY.landscape, "0.3000,0.3000,2.0000"]] });
  const before = { landscape: plain(P.frame("landscape")), portrait: plain(P.frame("portrait")) };
  let shown = "landscape";
  const writes = [];
  const api = { frame: P.frame, orient: () => shown, shownSlot: () => shown,
    setFrame: (f, slot) => { writes.push(slot); return slot === "portrait" ? false : P.setFrame(f, slot); } };
  const s = E.session(api);
  s.set({ x: 0.1, y: 0.1, zoom: 1.5 });
  shown = "portrait"; s.follow();
  s.set({ x: 0.9, y: 0.9, zoom: 1.2 });
  assert.equal(s.done(), false, "the portrait write failed");
  assert.deepEqual(writes, ["landscape", "portrait", "landscape"], "the landscape write is rolled back");
  assert.deepEqual(plain(P.frame("landscape")), before.landscape, "storage holds the pre-DONE landscape frame");
  s.cancel();
  assert.deepEqual(plain(s.frame()), before.portrait, "CANCEL restores the portrait slot");
  shown = "landscape"; s.follow();
  assert.deepEqual(plain(s.frame()), before.landscape, "and the landscape slot");
  assert.deepEqual(plain(P.frame("landscape")), before.landscape);
  assert.deepEqual(plain(P.frame("portrait")), before.portrait);
});

test("a rollback that cannot write keeps the new frame as saved, so CANCEL does not claim to undo it", () => {
  const { E, P } = boot({ storage: [[KEY.landscape, IMG_L], [KEY.portrait, IMG_P]] });
  let shown = "landscape", n = 0;
  const api = { frame: P.frame, orient: () => shown, shownSlot: () => shown,
    setFrame: (f, slot) => (++n === 1 ? P.setFrame(f, slot) : false) };
  const s = E.session(api);
  s.set({ x: 0.1, y: 0.1, zoom: 1.5 });
  shown = "portrait"; s.follow();
  s.set({ x: 0.9, y: 0.9, zoom: 1.2 });
  assert.equal(s.done(), false);
  s.cancel();
  shown = "landscape"; s.follow();
  assert.deepEqual(plain(s.frame()), plain(P.frame("landscape")), "the session's saved frame matches storage");
  assert.deepEqual(plain(P.frame("landscape")), { x: 0.1, y: 0.1, zoom: 1.5 });
});

// G254: Photo Studio ADJUST opens the editor over live photo mode. photo-cam's window capture handler must leave the
// focused stage's Arrow and Space keys alone, or it flies the hidden camera and the stage never sees them.
function bootPhotoCam() {
  const dom = makeDom(), listeners = new Map();
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, Promise, Date, Error, parseFloat, parseInt, isFinite,
    document: dom.document,
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
    removeEventListener(type, fn) { const l = listeners.get(type); const i = l ? l.indexOf(fn) : -1; if (i >= 0) l.splice(i, 1); },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, requestAnimationFrame: () => 0,
    getComputedStyle: () => ({ display: "block", visibility: "visible" }),
    navigator: { getGamepads: () => [], maxTouchPoints: 5, userAgent: "node" },
    matchMedia: () => ({ matches: true, addEventListener() {} }),
    screen: { orientation: { type: "landscape-primary", angle: 0, addEventListener() {} } },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { search: "" }, performance: { now: () => 0 }, innerWidth: 1000, innerHeight: 600,
    GameAudio: { uiSelect() {}, uiTick() {} }, PerfGov: { tier: () => 0, setAutoRes() {} },
    GameStore: { store: { get(_k, d) { return d; }, set() { return true; }, rev: 0 } }, Teams: { LIST: [] },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  loadDom(ctx);
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/camera/offsets.js", "js/input/bindings.js", "js/input/pad-menu.js",
    "js/input/haptics.js", "js/input/pedal-travel.js", "js/input/hold-buttons.js", "js/input/input.js",
    "js/render/shared/driving-line.js", "js/camera/photo-cam.js"]) vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  for (const id of ["pc-move", "pc-look"]) { const nub = dom.document.createElement("div"); nub.className = "pc-nub"; dom.byId(id).appendChild(nub); }
  const photomode = vm.runInContext("Photomode", ctx), photoState = photomode.createState();
  photoState.cam = { pos: [0, 0, 0], pitch: 0, yaw: 0, fov: 60 };
  const api = photomode.create({ $: (id) => dom.byId(id), gfx: {}, applyResMode() {}, snapGameCam() {}, camEye: [0, 0, 0], camTgt: [0, 0, -1], camFov: 60 }, { photoState });
  const send = (e) => { for (const fn of [...(listeners.get(e.type) || [])]) fn(e); return e; };
  return { dom, api, send };
}

test("Arrow and Space keys reach the frame-editor stage while photo mode is live (#10999 G254)", () => {
  const { dom, api, send } = bootPhotoCam();
  api.enterPhotoMode();
  const dlg = dom.document.createElement("dialog"); dlg.id = "photo-frame-editor";
  const stage = dom.document.createElement("div"); stage.id = "pfe-stage"; stage.setAttribute("tabindex", "0");
  dlg.appendChild(stage); dom.document.body.appendChild(dlg); stage.focus();
  send({ type: "focusin", target: stage });
  const ev = (code, type = "keydown") => ({ code, type, target: stage, prevented: false, stopped: false,
    preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } });
  for (const code of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"]) {
    const e = send(ev(code));
    assert.equal(e.prevented || e.stopped, false, code + " is the stage's, not the camera's");
  }
  const k = api.input.keys;
  assert.equal(k.pu || k.pd || k.yl || k.yr || k.up, false, "the hidden camera does not fly");
  stage.blur();
  const fly = send(ev("ArrowUp"));
  assert.equal(fly.prevented, true, "with the editor unfocused the arrow is a camera control again");
});

test("imageAspect caches a failed decode: one Image per source, not one per gesture", async () => {
  const { P, decodes } = boot({ failDecode: true });
  assert.equal(P.imageAspect(IMG_L), 0);
  await tick();
  for (let i = 0; i < 5; i++) assert.equal(P.imageAspect(IMG_L), 0);
  assert.equal(decodes.n, 1);
});

test("#16042: the help names keys only where there is a mouse and keyboard", () => {
  const help = (media) => {
    const b = boot({ storage: [[KEY.landscape, IMG_L]], media });
    b.E.open({});
    return b.dom.byId("pfe-help").textContent;
  };
  assert.equal(help((q) => /pointer: coarse/.test(q)), "Drag to move · pinch or use the ZOOM slider");
  for (const desk of [() => false, null]) assert.equal(help(desk), "Drag to move · pinch or scroll to zoom · arrows move, + and − zoom.");
});
