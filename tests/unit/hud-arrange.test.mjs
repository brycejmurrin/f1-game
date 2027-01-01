/* hud-arrange.test.mjs — ARRANGE HUD (js/ui/hud-arrange.js), the on-screen
 * editor for MOVE & SIZE. Pure maths only: a drag becomes a share-of-screen
 * offset, a pinch a stepped size, overlapping rects a clash list.
 * Fail-before: without the module the pause card has no editor and the slider
 * fold is the only way to place a piece. Run: node --test tests/unit/hud-arrange.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { loadUiShape } from "../helpers/ui-shape-load.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/ui/hud-arrange.js"), "utf8");
const ARRANGE_NUMBER = fs.readFileSync(path.join(ROOT, "js/ui/arrange-number.js"), "utf8").replace(/^const\b/gm, "var");
const EDITOR = fs.readFileSync(path.join(ROOT, "js/ui/hud-layout-editor.js"), "utf8");
const DOCK = fs.readFileSync(path.join(ROOT, "js/ui/dock-layout.js"), "utf8");
const PACK = fs.readFileSync(path.join(ROOT, "js/ui/hud-layout-pack.js"), "utf8");
const POLICY = fs.readFileSync(path.join(ROOT, "js/ui/hud-layout.js"), "utf8");
const ROW = fs.readFileSync(path.join(ROOT, "js/ui/setting-row.js"), "utf8");

function visibilityPolicy(elements, stored = {}, rows = {}, environment = {}) {
  const ctx = { document: { readyState: 'loading', body: environment.body, querySelector: () => null,
    documentElement: environment.root,
    getElementById: id => rows[id] || null, addEventListener() {} }, HudElements: elements,
    Event: class { constructor(type) { this.type = type; } },
    GameStore: { store: { get: (k, d) => k in stored ? stored[k] : d, set: (k, v) => { stored[k] = v; } } }, ...environment };
  vm.createContext(ctx);
  loadDom(ctx);
  vm.runInContext(EDITOR, ctx, { filename: absSrc("js/ui/hud-layout-editor.js") });
  loadDom(ctx);
  loadUiShape(ctx);
  // UiShape.phone() is HudLayout's phone test (#7924 m6): follow the HudElements stub's answer.
  if (elements && elements.phone) vm.runInContext('UiShape = Object.freeze(Object.assign({}, UiShape, { phone: () => HudElements.phone() }));', ctx);
  // HudLayout saves through SettingRow.saveDelta (#7923 m19): the real SettingRow, as a global.
  vm.runInContext("(function (window) {\n" + ROW + "\n}).call(this, this);", ctx, { filename: absSrc("js/ui/setting-row.js") });
  vm.runInContext((PACK + "\n" + POLICY).replace(/^const\b/gm, 'var'), ctx);
  return ctx.HudLayout;
}

function load() {
  const ctx = { HudLayout: visibilityPolicy(), Log: { info() {}, warn() {}, debug() {}, enabled() { return false; } },
    M4: { clamp: (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v) } };   // the shared clamp the module aliases
  vm.createContext(ctx);
  loadDom(ctx);
  loadUiShape(ctx);
  vm.runInContext(ARRANGE_NUMBER, ctx, { filename: absSrc("js/ui/arrange-number.js") }); loadUiShape(ctx); vm.runInContext(SRC.replace(/^const\b/gm, "var"), ctx);
  return ctx.HudArrange;
}
// vm-realm objects fail deepStrictEqual on prototype identity: compare plain copies.
const plain = (v) => JSON.parse(JSON.stringify(v));

test("fitBox aligns to the edge, clears obstacles and leaves impossible slots alone", () => {
  const { fitBox } = load();
  const zone = { l: 100, t: 20, r: 300, b: 130 };
  const controls = [{ l: 250, t: 60, r: 300, b: 130 }, { l: 246, t: 20, r: 300, b: 60 }];
  assert.deepEqual(plain(fitBox(60, 28, zone, controls, true)), { l: 184, t: 66, r: 244, b: 94 });
  const map = [{ l: 100, t: 20, r: 230, b: 52 }];
  assert.deepEqual(plain(fitBox(120, 30, zone, map, false)), { l: 100, t: 58, r: 220, b: 88 });
  assert.equal(fitBox(201, 15, zone, [], true), null);
});

test("dragTo: screen offsets remain unbounded and invalid gestures retain prior positions", () => {
  const A = load();
  assert.deepEqual(plain(A.dragTo({ x: 0, y: 0 }, 84.4, -39, 844, 390)), { x: 10, y: -10 });
  assert.deepEqual(plain(A.dragTo({ x: 12, y: 3 }, 0, 0, 844, 390)), { x: 12, y: 3 }, "no movement keeps the offset");
  assert.deepEqual(plain(A.dragTo({ x: 45, y: -45 }, 844, -390, 844, 390)), { x: 145, y: -145 });
  assert.deepEqual(plain(A.dragTo(null, 8.44, 3.9, 844, 390)), { x: 1, y: 1 }, "a missing origin is the shipped 0 / 0");
  assert.deepEqual(plain(A.dragTo({ x: 0, y: 0 }, 10, 10, 0, 0)), { x: 1000, y: 1000 }, "a zero-size screen cannot divide by zero");
  assert.deepEqual(plain(A.dragTo({ x: 120.25, y: -80.5 }, Infinity, NaN, 844, 390)), { x: 120.25, y: -80.5 });
});

test("pinchTo: preserves any positive finite size without upper or visual lower bounds", () => {
  const A = load();
  assert.equal(A.pinchTo(100, 100, 150), 150);
  assert.equal(A.pinchTo(100, 100, 123), 123);
  assert.equal(A.pinchTo(100, 100, 10), 10);
  assert.equal(A.pinchTo(150, 100, 400), 600);
  assert.equal(A.pinchTo(1, 100, 10), .1);
  assert.equal(A.pinchTo(100, 1, Infinity), 100);
  assert.equal(A.pinchTo(100, 0, 150), 100, "no first distance: unchanged");
  assert.equal(A.pinchTo(100, 100, 0), 100, "no second distance: unchanged");
});

test("stepSize: toolbar grows beyond 200 and steps down to the floor and stays there", () => {
  const A = load();
  assert.equal(A.stepSize(100, 1), 100 + A.STEP);
  assert.equal(A.stepSize(55, -1), 45);
  assert.equal(A.stepSize(200, 1), 210);
  assert.equal(A.stepSize(10, -1), 5);
  assert.equal(A.stepSize(.1, -1), .1, "an already tiny size is never pushed lower (#7240)");
  assert.equal(A.stepSize(12, -1), 5, "a step never crosses the floor");
  assert.equal(A.stepSize(Number.MAX_VALUE, 1), Number.MAX_VALUE);
});

test("clashes: only pairs overlapping by more than the margin on BOTH axes; touching and empty rects are not clashes", () => {
  const A = load();
  const r = (id, l, t, w, h) => ({ id, l, t, r: l + w, b: t + h });
  const pairs = A.clashes([
    r("tower", 200, 8, 400, 50),
    r("map", 10, 8, 128, 128),
    r("gaps", 138, 8, 60, 20),         // touches the map's right edge exactly: not a clash
    r("damage", 560, 60, 100, 40),
    r("inputs", 570, 70, 100, 40),     // 90 x 30 over DAMAGE
    r("#btn-boost", 580, 90, 72, 72),  // 90 x 10 over DAMAGE (10 > 3), 90 x 20 over INPUTS
    r("flag", 300, 100, 0, 0),         // empty: skipped
    r("limits", 150, 140, 60, 20),     // 1 px into the map on y only (map bottom 136): not a clash
  ]);
  assert.deepEqual(plain(pairs), [["damage", "inputs"], ["damage", "#btn-boost"], ["inputs", "#btn-boost"]]);
  assert.deepEqual(plain(A.clashes([r("a", 0, 0, 10, 10), r("b", 8, 8, 10, 10)], 3)), [], "2 px of overlap is under the margin");
  assert.deepEqual(plain(A.clashes([r("a", 0, 0, 10, 10), r("b", 7, 6, 10, 10)], 3)), [], "3 px on one axis does not clear the strict margin");
  assert.deepEqual(plain(A.clashes([r("a", 0, 0, 10, 10), r("b", 6, 6, 10, 10)], 3)), [["a", "b"]]);
  assert.equal(A.MIN_CLASH, 3);
});

test("create: inert without a document or HudLayout; the pure API is frozen", () => {
  const A = load();
  assert.equal(A.create({}), null, "no document, no editor");
  assert.ok(Object.isFrozen(A));
});

// Exercise the real editor listeners with a tiny DOM and a controllable frame queue.
function editor(pieceId = "piece", options = {}) {
  const ids = new Map(), listeners = {}, frames = new Map(), writes = [], observers = [];
  const movable = [pieceId, ...Object.keys(options.movable || {})];
  const controlIds = Object.keys(options.controls || {});
  let frame = 0, set = options.phonePreset ? 'helmet' : 'chase', profile = 'standard', dirty = false;
  const stats = { saves: 0, rects: 0 };   // storage writes; layout reads of the piece (each one a forced layout on a phone)
  class El {
    constructor(tag = 'div') { this.tagName = tag.toUpperCase(); this.children = []; this.attrs = {}; this.listeners = {}; this.hidden = false; this.style = { removeProperty(k) { delete this[k]; }, setProperty(k,v) { this[k]=v; }, getPropertyValue(k) { return this[k] || ""; } }; this.isConnected = true; }
    set textContent(v) { this._text = v; this.children = []; } get textContent() { return this._text || this.children.map(c => c.textContent).join(''); }
    replaceChildren(...kids) { this.children = []; for (const kid of kids) this.appendChild(kid); }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    dispatchEvent(e) { e.stopPropagation ||= () => {}; for (const fn of this.listeners[e.type] || []) fn(e); }
    set id(v) { this._id = v; ids.set(v, this); } get id() { return this._id; }
    setAttribute(k, v) { this.attrs[k] = v; } getAttribute(k) { return this.attrs[k] ?? null; }
    hasAttribute(k) { return k in this.attrs; } removeAttribute(k) { delete this.attrs[k]; }
    appendChild(e) { this.children.push(e); e.parentNode = this; return e; }
    insertBefore(e) { return this.appendChild(e); }
    removeChild(e) { this.children.splice(this.children.indexOf(e), 1); }
    contains(e) { return this === e || this.children.some(c => c.contains(e)); }
    closest(sel) { return sel === "#" + pieceId && this.id === pieceId ? this : null; }
    getBoundingClientRect() {
      if (this.id === pieceId) stats.rects++;
      const reference = options.references?.[this.id] || options.controls?.[this.id];
      if (reference) return { ...reference, right: reference.left + reference.width, bottom: reference.top + reference.height };
      if (this.id === 'hud-arrange-bar') {
        const left = parseFloat(this.style.left) || 0, top = parseFloat(this.style.top) || 0;
        return { left, top, right: left + this.offsetWidth, bottom: top + this.offsetHeight, width: this.offsetWidth, height: this.offsetHeight };
      }
      if (movable.includes(this.id)) {
        const base = options.movable?.[this.id] || options.rect || { left: 10, top: 10, width: 20, height: 20 };
        if (!this.hasAttribute('data-hl-v4')) return { ...base, right: base.left + base.width, bottom: base.top + base.height };
        const current = get(this.id);
        const anchor = options.manualAnchor || (pieceId === 'announce'
          ? { left: viewport.innerWidth / 2, top: viewport.innerHeight / 4 }
          : base);
        const vw = options.layoutWidth || viewport.innerWidth, vh = options.layoutHeight || viewport.innerHeight;
        const left = anchor.left + current.x / 100 * vw;
        const top = anchor.top + current.y / 100 * vh;
        const manualSize = options.manualSize || base;
        const width = manualSize.width * current.s / 100, height = manualSize.height * current.s / 100;
        return { left, top, right: left + width, bottom: top + height, width, height };
      }
      return { left: 10, top: 10, right: 30, bottom: 30, width: 20, height: 20 };
    }
    get offsetWidth() {
      if (this.id === pieceId) return options.rect?.width || 20;
      if (this.hidden || this.id !== 'hud-arrange-bar') return 0;
      return Math.min(options.toolbarSize ? options.toolbarSize(ids).width : 320, parseFloat(this.style.maxWidth) || Infinity);
    }
    get offsetHeight() {
      if (this.id === pieceId) return options.rect?.height || 20;
      if (this.hidden || this.id !== 'hud-arrange-bar') return 0;
      return Math.min(options.toolbarSize ? options.toolbarSize(ids).height : 52, parseFloat(this.style.maxHeight) || Infinity);
    }
    focus() { doc.activeElement = this; }
  }
  const body = new El(); body.dataset = {};
  if (options.desktop !== undefined) body.classList = { contains: name => name === "desktop" && options.desktop };
  const doc = { body, createElement: tag => new El(tag), activeElement: null,
    documentElement: { clientWidth: options.layoutWidth || 0, clientHeight: options.layoutHeight || 0 },
    getElementById: id => ids.get(id), querySelector: sel => ids.get(sel.slice(1)),
    querySelectorAll: selector => selector.startsWith("#hud-dock") ? controlIds.map(id => ids.get(id)) : [],
    addEventListener: (name, fn) => { (listeners[name] ||= []).push(fn); } };
  if (options.island) doc.documentElement.getAttribute = key => key === "data-hud-island" ? options.island : null;
  const widgets = [...movable, ...Object.keys(options.references || {})];
  for (const id of [...widgets, ...controlIds, 'hud', 'overlay', 'pmsettings', 'pausemenu', 'pm-hud-details', 'pm-hud-details-sum', 'rotate-device']) { const e = new El(); e.id = id; body.appendChild(e); }
  ids.get('rotate-device').setAttribute('aria-hidden', 'true');
  const values = new Map();
  const key = (sn = set, pn = profile, id = pieceId) => sn + ':' + pn + ':' + id;
  const get = (id, sn, pn) => ({ x: 0, y: 0, s: 100, ...values.get(key(sn, pn, id)) });
  for (const [id, entry] of Object.entries(options.phonePreset || {})) {
    values.set(key(set, profile, id), entry);
    ids.get(id).setAttribute('data-hl-v4', '');
  }
  const layout = { ELEMENTS: widgets.map(id => [id, id === pieceId ? 'Piece' : id, '#' + id]), shown: () => set, profile: () => profile, get,
    set(id, v, sn, pn, live, paintOnly) {
      writes.push({ id, v: { ...v }, sn, pn, live: !!live, paintOnly: !!paintOnly });
      if (live) dirty = true; else { stats.saves++; dirty = false; }
      const stored = options.snap ? Object.fromEntries(Object.entries(v).map(([k,n]) => [k, Math.round(n)])) : v;
      values.set(key(sn, pn, id), { ...get(id, sn, pn), ...stored });
      const el = ids.get(id);
      el.setAttribute('data-hl-user', '');
      el.setAttribute('data-hl-v4', '');
      if (id === 'map') { el.style.removeProperty('--hud-clear-x'); el.style.removeProperty('--hud-clear-y'); }
      return get(id, sn, pn);
    }, commit() { if (!dirty) return false; dirty = false; stats.saves++; return true; }, resetEl(id, sn, pn) {
      values.delete(key(sn, pn, id));
      ids.get(id).removeAttribute('data-hl-user');
      ids.get(id).removeAttribute('data-hl-v4');
      dirty = false;
    }, arrangeSnapshot(sn, pn) {
      if (options.movable) return Object.fromEntries(movable.filter(id => values.has(key(sn, pn, id))).map(id => [id, get(id, sn, pn)]));
      const entry = values.get(key(sn, pn));
      return entry ? {...entry} : null;
    }, stagePlacements(placements, sn, pn) {
      for (const [id, placement] of Object.entries(placements)) this.set(id, placement, sn, pn, true);
      return true;
    }, restoreSnapshot(sn, pn, snapshot) {
      if (options.movable) {
        for (const id of movable) {
          if (snapshot?.[id]) this.set(id, snapshot[id], sn, pn, true);
          else this.resetEl(id, sn, pn);
        }
        return;
      }
      if (!snapshot) this.resetEl(pieceId, sn, pn);
      else this.set(pieceId, snapshot, sn, pn, true);
    }, endArrangeDraft(accept, sn, pn, initial) {
      if (!accept) this.restoreSnapshot(sn, pn, initial);
      else this.commit();
    }, resetSet(sn, pn) { this.resetEl(pieceId, sn, pn); } };
  const on = new Set(Array.isArray(options.on) ? options.on : options.on ? [pieceId] : []), visibilityWrites = [];
  const elements = { phone: () => !!options.phone, isOn: id => on.has(id), setMany(ids, enabled) {
    for (const id of ids) { visibilityWrites.push({ id, enabled }); if (enabled) on.add(id); else on.delete(id); }
  }, apply() {} };
  const showInWrites = [];
  if (options.showIn) Object.assign(elements, { SHOW_IN: [["all", "ALL MODES"], ["race", "RACE ONLY"], ["no-tt", "NOT IN TT"], ["tt", "TT ONLY"]],
    showIn: id => options.showIn[id] || null, setShowIn(id, key) { showInWrites.push([id, key]); options.showIn[id] = key; } });
  const preferences = options.preferences || {}, rows = {};
  for (const [id, key] of [['map', 'hudMapVis'], ['gaps', 'hudGapsVis'], ['mirror', 'hudMirror']]) {
    preferences[key] = options.visibility || (id === 'mirror' ? 'auto' : 'on');
    rows['pm-hud' + id + '-sel'] = { value: preferences[key], dispatchEvent() { preferences[key] = this.value; } };
  }
  const viewport = { innerWidth: options.width || 1000, innerHeight: options.height || 500, addEventListener: (name, fn) => { (listeners[name] ||= []).push(fn); } };
  const policy = visibilityPolicy(elements, preferences, rows, { window: viewport, root: {}, body: options.preferences && body, queueMicrotask,
    getComputedStyle: () => ({ getPropertyValue: key => options.insets?.[key] || '0px' }) });
  Object.assign(layout, { cardSizing: policy.cardSizing, colors: policy.colors, relativeSize: policy.relativeSize, LIM: policy.LIM, visibilityIds: policy.visibilityIds, visibility: policy.visibility, setVisibility: policy.setVisibility,
    screenBounds: policy.screenBounds, holdArrangePreview(on) { options.onPreviewHold?.(on, ids); }, fit() { stats.fits = (stats.fits || 0) + 1; } });
  if (options.preferences) for (const name of ["arrangeSnapshot", "restoreSnapshot", "endArrangeDraft", "get"]) layout[name] = policy[name];
  if (options.realSet) layout.set = policy.set;
  if (options.hidden) ids.get(pieceId).hidden = true;
  const ctx = { document: doc, window: viewport,
    RetiredCard: options.previewFinish && { preview: on => options.previewFinish(on, ids) },
    HudElements: elements,
    HudLayout: layout, M4: { clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)) }, Log: { info() {} },
    requestAnimationFrame: fn => { frames.set(++frame, fn); return frame; }, cancelAnimationFrame: n => frames.delete(n),
    MutationObserver: class { constructor(fn) { observers.push(fn); } observe() {} } };
  if (options.queueMicrotask) ctx.queueMicrotask = options.queueMicrotask;
  if (options.gameHud) ctx.GameHud = options.gameHud;
  if (options.phonePreset) ctx.HudLayoutEditor = { phoneHelmetPreset: () => options.phonePreset };
  vm.createContext(ctx); vm.runInContext(ROW, ctx); ctx.SettingRow = ctx.window.SettingRow;
  if (options.island) vm.runInContext(DOCK, ctx, { filename: absSrc("js/ui/dock-layout.js") });
  loadDom(ctx);
  loadUiShape(ctx);
  vm.runInContext(ARRANGE_NUMBER, ctx, { filename: absSrc("js/ui/arrange-number.js") }); loadUiShape(ctx); vm.runInContext(SRC.replace(/^const\b/gm, 'var'), ctx);
  const api = ctx.HudArrange.create({ $: id => ids.get(id) }, { switchToButtons: options.switchToButtons });
  const fire = (name, args = {}) => { const e = { target: ids.get(pieceId), pointerId: 1, clientX: 100, clientY: 100, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, ...args }; for (const fn of listeners[name] || []) fn(e); };
  const tick = () => { const todo = [...frames.values()]; frames.clear(); for (const fn of todo) fn(); };
  return { api, fire, tick, writes, stats, ids, frames, doc, get, observers, on, visibilityWrites, showInWrites, preferences, viewport,
    chooseTool(value) { const select = ids.get("hud-arrange-section"); select.value = value; select.onchange(); },
    chooseVisibility(value) { const select = ids.get('hud-arrange-vis'); select.value = value; select.dispatchEvent({ type: 'change' }); },
    context(sn, pn = profile) { set = sn; profile = pn; for (const fn of observers) fn(); } };
}

test("a drag spends the pointer delta as a share of the layout viewport (#7403)", () => {
  const layoutW = 852, innerW = 400, dx = 84;
  const e = editor("piece", { width: innerW, height: 300, layoutWidth: layoutW, layoutHeight: 393 });
  e.api.setEditing(true);
  e.fire("pointerdown", { clientX: 100, clientY: 100 });
  e.fire("pointermove", { clientX: 100 + dx, clientY: 100 });
  e.tick();
  const x = e.writes.at(-1).v.x;
  assert.ok(Math.abs(x - dx / layoutW * 100) < 0.05, "offset " + x + " is " + dx + "px of layout " + layoutW + ", not inner " + innerW);
});

test("a drag reads the layout viewport at most once over 50 pointermoves (#10621)", () => {
  const e = editor("piece", { layoutWidth: 852, layoutHeight: 393 });
  const root = e.doc.documentElement;
  let reads = 0;
  e.doc.documentElement = { get clientWidth() { reads++; return 852; }, get clientHeight() { return 393; }, getAttribute: root.getAttribute };
  e.api.setEditing(true);
  e.fire("pointerdown", { clientX: 100, clientY: 100 });
  reads = 0;
  for (let i = 1; i <= 50; i++) e.fire("pointermove", { clientX: 100 + i * 2, clientY: 100 });
  assert.ok(reads <= 1, reads + " clientWidth reads over 50 pointermoves");
  e.tick();
  assert.ok(Math.abs(e.writes.at(-1).v.x - 100 / 852 * 100) < 0.05, "the cached width still scales the drag");
});

test("reference tools align one axis, match painted size and undo each edit independently", () => {
  const e = editor("piece", {
    layoutWidth: 800, layoutHeight: 400,
    rect: { left: 20, top: 40, width: 40, height: 20 },
    references: {
      timing: { left: 180, top: 100, width: 80, height: 30 },
      hidden: { left: 200, top: 100, width: 20, height: 20 },
    },
  });
  e.ids.get("hidden").hidden = true;
  e.api.setEditing(true);
  const reference = e.ids.get("hud-arrange-reference");
  const action = e.ids.get("hud-arrange-reference-action");
  const apply = e.ids.get("hud-arrange-apply-alignment");
  e.ids.get("hud-arrange-move").onclick();
  e.chooseTool("align");
  assert.deepEqual(reference.children.map(option => option.value), ["", "timing"]);
  assert.equal(apply.disabled, true);
  reference.value = "timing";
  reference.onchange();
  choose("right");
  assert.equal(apply.disabled, false);
  assert.equal(e.writes.length, 0);
  assert.equal(e.ids.get("hud-arrange-undo").disabled, true);
  apply.onclick();
  assert.deepEqual(e.get("piece"), { x: 25, y: 0, s: 100 });
  assert.equal(action.value, "right");
  choose("width");
  assert.deepEqual(e.get("piece"), { x: 25, y: 0, s: 100 });
  apply.onclick();
  assert.deepEqual(e.get("piece"), { x: 25, y: 0, s: 200 });
  assert.equal(e.ids.get("piece").getBoundingClientRect().height, 40);
  assert.equal(e.stats.saves, 0);
  e.ids.get("hud-arrange-undo").onclick();
  assert.deepEqual(e.get("piece"), { x: 25, y: 0, s: 100 });
  e.ids.get("hud-arrange-done").onclick();
  assert.equal(e.stats.saves, 1);

  function choose(value) { action.value = value; action.onchange(); }
});

test("place above and below retain the horizontal position and leave a six pixel gap", () => {
  const e = editor("piece", {
    layoutWidth: 800, layoutHeight: 400,
    rect: { left: 20, top: 40, width: 40, height: 20 },
    references: { map: { left: 180, top: 100, width: 80, height: 30 } },
  });
  e.api.setEditing(true);
  e.ids.get("hud-arrange-move").onclick();
  e.chooseTool("align");
  const reference = e.ids.get("hud-arrange-reference");
  const action = e.ids.get("hud-arrange-reference-action");
  const apply = e.ids.get("hud-arrange-apply-alignment");
  const piece = e.ids.get("piece");
  reference.value = "map";
  reference.onchange();
  const choose = value => { action.value = value; action.onchange(); apply.onclick(); };
  choose("above");
  assert.equal(piece.getBoundingClientRect().bottom, 94);
  assert.equal(piece.getBoundingClientRect().left, 20);
  const writes = e.writes.length;
  choose("above");
  assert.equal(e.writes.length, writes, "the already aligned widget needs no changes");
  choose("below");
  assert.equal(piece.getBoundingClientRect().top, 136);
  assert.equal(piece.getBoundingClientRect().left, 20);
  assert.equal(piece.getBoundingClientRect().width, 40);
  e.ids.get("hud-arrange-undo").onclick();
  assert.equal(piece.getBoundingClientRect().bottom, 94);
});

test("place left of and right of retain the vertical position and leave a six pixel gap", () => {
  const e = editor("piece", {
    layoutWidth: 800, layoutHeight: 400,
    rect: { left: 20, top: 40, width: 40, height: 20 },
    references: { map: { left: 180, top: 100, width: 80, height: 30 } },
  });
  e.api.setEditing(true);
  e.ids.get("hud-arrange-move").onclick();
  e.chooseTool("align");
  const reference = e.ids.get("hud-arrange-reference");
  const action = e.ids.get("hud-arrange-reference-action");
  const apply = e.ids.get("hud-arrange-apply-alignment");
  const piece = e.ids.get("piece");
  reference.value = "map";
  reference.onchange();
  const labels = [...action.children].map(o => o.textContent);
  assert.deepEqual(labels.slice(labels.indexOf("Place above"), labels.indexOf("Place above") + 4), ["Place above", "Place below", "Place left of", "Place right of"]);
  const choose = value => { action.value = value; action.onchange(); apply.onclick(); };
  choose("left-of");
  assert.equal(piece.getBoundingClientRect().right, 174);
  assert.equal(piece.getBoundingClientRect().top, 40);
  choose("right-of");
  assert.equal(piece.getBoundingClientRect().left, 266);
  assert.equal(piece.getBoundingClientRect().top, 40);
  e.ids.get("hud-arrange-undo").onclick();
  assert.equal(piece.getBoundingClientRect().right, 174);
});

test("visible control groups are position references and offer no size match", () => {
  const e = editor("piece", { layoutWidth: 852, layoutHeight: 450, controls: {
    "btn-brake": { left: 739, top: 138, width: 97, height: 121 },
    "btn-throttle": { left: 739, top: 263, width: 97, height: 121 },
    "btn-steer-left": { left: 16, top: 270, width: 112, height: 104 },
    pausebtn: { left: 791, top: 8, width: 45, height: 44 },
    "hud-pit": { left: 330, top: 230, width: 192, height: 24 },
  } });
  e.api.setEditing(true);
  e.ids.get("hud-arrange-move").onclick();
  e.chooseTool("align");
  const reference = e.ids.get("hud-arrange-reference"), action = e.ids.get("hud-arrange-reference-action");
  const apply = e.ids.get("hud-arrange-apply-alignment");
  assert.deepEqual(reference.children.map(({ value }) => value), ["", "#pedals", "#steering", "#race-menu"]);
  reference.value = "#pedals";
  reference.onchange();
  assert.ok(action.children.find(({ value }) => value === "width").disabled);
  action.value = "width";
  action.onchange();
  assert.equal(apply.disabled, true);
  apply.onclick();
  assert.equal(e.writes.length, 0);
  action.value = "right";
  action.onchange();
  apply.onclick();
  assert.equal(e.ids.get("piece").getBoundingClientRect().right, 836);
  assert.equal(action.children.find(({ value }) => value === "below").disabled, false);
  action.value = "below";
  action.onchange();
  apply.onclick();
  assert.ok(Math.abs(e.ids.get("piece").getBoundingClientRect().top - 390) < 1e-6, "uses the bottom edge of the whole pedal pair");
  assert.ok(e.writes.every(({ id }) => id === "piece"));
});

test('editor: exit flushes the final drag once into its original camera/style and clears its frame', () => {
  const e = editor(); e.api.setEditing(true);
  e.fire('pointerdown'); e.fire('pointermove', { clientX: 200 });
  assert.equal(e.writes.length, 3, 'first press adopts manual scale and anchor before queuing the gesture');
  e.context('cockpit', 'broadcast');
  assert.equal(e.api.isEditing(), false);
  assert.equal(e.writes.length, 4, 'one queued gesture follows the three scale/anchor adoption writes');
  assert.equal(e.writes.at(-1).sn, 'chase'); assert.equal(e.writes.at(-1).pn, 'standard');
  assert.equal(e.writes.at(-1).v.x, 10); assert.equal(e.frames.size, 0);
  e.tick(); assert.equal(e.writes.length, 4, 'no gesture is flushed twice');
});

test('editor: a drag paints every frame but saves once, and reads layout only at its ends (#5031)', () => {
  for (const gesture of ['drag', 'pinch']) {
    const e = editor(); e.api.setEditing(true);
    e.fire('pointerdown');
    if (gesture === 'pinch') e.fire('pointerdown', { pointerId: 2, clientX: 200 });
    assert.equal(e.writes.length, 0, gesture + ': touching a widget only selects it');
    e.fire('pointermove', { pointerId: gesture === 'pinch' ? 2 : 1, clientX: 210 }); e.tick();
    const painted = e.writes.length, rects = e.stats.rects;
    assert.equal(painted, 4, 'first movement adopts the visible origin and paints');
    for (let i = 2; i <= 10; i++) { e.fire('pointermove', { pointerId: gesture === 'pinch' ? 2 : 1, clientX: 200 + i * 10 }); e.tick(); }
    assert.equal(e.writes.length - painted, 9, gesture + ': one paint per subsequent frame');
    assert.equal(e.writes.slice(painted).every((w) => w.live), true, gesture + ': every frame is a live paint');
    assert.equal(e.stats.saves, 0, gesture + ': no storage write while the finger is down');
    assert.equal(e.stats.rects, rects, gesture + ': no forced layout read while the finger is down');
    // #7239: HudLayout.set's own fit() (rect reads, getComputedStyle) is skipped on a frame and run once after.
    assert.equal(e.writes.slice(painted).every((w) => w.paintOnly), true, gesture + ': every frame skips HudLayout.fit');
    const fits = e.stats.fits || 0;
    if (gesture === 'pinch') { e.fire('pointerup', { pointerId: 2 }); assert.equal(e.stats.saves, 0, 'one finger still holds the piece'); }
    e.fire('pointerup');
    assert.ok((e.stats.fits || 0) > fits || !e.writes.at(-1).paintOnly, gesture + ': the gesture end runs the owed fit');
    assert.equal(e.stats.saves, 0, gesture + ': the edit remains a preview after the finger lifts');
    e.api.setEditing(false);
    assert.equal(e.stats.saves, 1, gesture + ': Apply commits the session once');
  }
});

test('editor: lifting either pinch finger rebases the remaining drag without a position jump', () => {
  for (const lifted of [1, 2]) {
    const e = editor(); e.api.setEditing(true);
    e.fire('pointerdown'); e.fire('pointerdown', { pointerId: 2, clientX: 200 });
    e.fire('pointermove', { clientX: 130 });
    e.fire('pointermove', { pointerId: 2, clientX: 260 });
    e.fire('pointerup', { pointerId: lifted });
    const remaining = lifted === 1 ? 2 : 1, x = remaining === 1 ? 130 : 260;
    e.fire('pointermove', { pointerId: remaining, clientX: x + 10 }); e.tick();
    assert.equal(e.writes.at(-1).v.x, 1);
  }
});

test("a cancelled drag after an edit keeps that edit's undo entry and the layout (#11465 H1)", () => {
  const e = editor(); e.api.setEditing(true);
  e.fire("pointerdown"); e.fire("pointerup");
  const undo = e.ids.get("hud-arrange-undo");
  e.ids.get("hud-arrange-larger").onclick();   // a real edit: one undo entry
  assert.equal(undo.disabled, false, "the size step leaves one undo entry");
  const before = JSON.stringify(e.get());
  e.fire("pointerdown"); e.fire("pointermove", { clientX: 150 }); e.tick();
  assert.notEqual(JSON.stringify(e.get()), before, "the drag past the slop moved the piece");
  e.fire("pointercancel");
  assert.equal(JSON.stringify(e.get()), before, "the cancel restores the pre-drag layout");
  assert.equal(undo.disabled, false, "the cancel pops no entry the drag did not push");
  undo.onclick();
  assert.equal(undo.disabled, true, "exactly one entry was left");
});

test("no-op Reset panel and Reset HUD leave Undo disabled (#11673 A1)", () => {
  const e = editor(); e.api.setEditing(true);
  e.fire("pointerdown"); e.fire("pointerup");
  const undo = e.ids.get("hud-arrange-undo");
  e.ids.get("hud-arrange-reset").onclick();   // a shipped piece: Reset changes nothing
  assert.equal(undo.disabled, true, "a no-op Reset panel pushes no undo entry");
  e.ids.get("hud-arrange-reset-screen").onclick();
  assert.equal(undo.disabled, true, "a no-op Reset HUD pushes no undo entry");
  e.ids.get("hud-arrange-larger").onclick();
  e.ids.get("hud-arrange-reset").onclick();
  undo.onclick(); undo.onclick();
  assert.equal(undo.disabled, true, "a real Reset after a real edit leaves exactly two entries");
});

// #12178: open, the typed size's three fields wrapped Move & size onto a third row and the toolbar covered the map on a
// landscape phone. They wait behind TYPE, a disclosure that keeps the − / + readout on the one row.
test("the typed size waits behind TYPE so Move & size stays one row (#12178)", () => {
  const e = editor(); e.api.setEditing(true);
  e.fire("pointerdown"); e.fire("pointerup");
  e.ids.get("hud-arrange-move").onclick();
  const type = e.ids.get("hud-arrange-type-size"), fields = ["hud-arrange-value", "hud-arrange-value-unit", "hud-arrange-size-step"].map((id) => e.ids.get(id));
  assert.equal(type.hidden, false, "a selected piece offers TYPE");
  assert.equal(type.getAttribute("aria-expanded"), "false");
  assert.deepEqual(fields.map((f) => f.hidden), [true, true, true], "closed: no typed fields");
  type.onclick();
  assert.equal(type.getAttribute("aria-expanded"), "true");
  assert.deepEqual(fields.map((f) => f.hidden), [false, false, false], "open: value, unit and step show");
  fields[2].value = "0.5";
  type.onclick();
  assert.deepEqual(fields.map((f) => f.hidden), [true, true, true], "closed again");
  const s0 = e.get().s;
  e.ids.get("hud-arrange-larger").onclick();
  assert.notEqual(e.get().s, s0 + 0.5, "a step left behind a closed TYPE does not drive + (the shipped step does)");
});

test("Reserve height with no visible box says so instead of 'staged' (#11673 A2)", () => {
  const e = editor("gaps", { rect: { left: 10, top: 10, width: 0, height: 0 } }); e.api.setEditing(true);   // a zero box: nothing to measure
  e.ids.get("hud-arrange-element").value = "gaps"; e.ids.get("hud-arrange-element").onchange();
  e.ids.get("hud-arrange-reserve-height").onclick();
  const hint = e.ids.get("hud-arrange-hint").textContent;
  assert.doesNotMatch(hint, /staged/, "nothing was measured, so nothing is staged");
  assert.match(hint, /No visible box/);
  assert.equal(e.ids.get("hud-arrange-undo").disabled, true);
});

test("a card's metric choice survives selecting a non-card panel and back (#11673 A3)", () => {
  const e = editor("gaps", { movable: { other: { left: 200, top: 10, width: 20, height: 20 } } }); e.api.setEditing(true);
  const pick = e.ids.get("hud-arrange-element"), metric = e.ids.get("hud-arrange-metric");
  pick.value = "gaps"; pick.onchange();
  metric.value = "width"; metric.onchange();
  pick.value = "other"; pick.onchange();
  assert.equal(metric.hidden, true, "a non-card panel hides the metric picker");
  assert.equal(metric.value, "s", "a non-card panel reads Scale");
  pick.value = "gaps"; pick.onchange();
  assert.equal(metric.value, "width", "the card's Width choice survives the round trip");
});

test("a session lock protects geometry and can be undone", () => {
  const e = editor();
  e.api.setEditing(true);
  const lock = e.ids.get("hud-arrange-lock"), right = e.ids.get("hud-arrange-right");
  lock.onclick();
  assert.equal(lock.getAttribute("aria-pressed"), "true");
  assert.equal(right.disabled, true);
  assert.equal(e.ids.get("piece").hasAttribute("data-hl-arr-locked"), true);
  right.onclick();
  e.fire("pointerdown");
  e.fire("pointermove", { clientX: 150 });
  e.tick();
  assert.equal(e.writes.length, 0);
  e.ids.get("hud-arrange-undo").onclick();
  assert.equal(lock.getAttribute("aria-pressed"), "false");
  right.onclick();
  assert.equal(e.writes.at(-1).v.x, 1);
});

test("expanded preview restores paint when it ends or when leaving Arrange", () => {
  const e = editor();
  const lap = e.doc.createElement("div");
  lap.id = "hud-lap"; lap.textContent = "2/5";
  e.doc.body.appendChild(lap);
  e.api.setEditing(true);
  const button = e.ids.get("hud-arrange-expanded-preview");
  const end = e.ids.get("hud-arrange-end-preview");
  assert.equal(end.hidden, true);
  button.onclick();
  assert.equal(lap.textContent, "78/78");
  assert.equal(e.doc.body.hasAttribute("data-hud-expanded-preview"), true);
  assert.equal(end.hidden, false);
  end.onclick();
  assert.equal(end.hidden, true);
  assert.equal(lap.textContent, "2/5");
  button.onclick();
  e.api.setEditing(false, true, false);
  assert.equal(lap.textContent, "2/5");
  assert.equal(e.doc.body.hasAttribute("data-hud-expanded-preview"), false);
  assert.equal(e.stats.saves, 0);
});

test("expanded preview opens a compact view and restores real suffixes and panel rows", () => {
  const e = editor("rel", { references: { strat: { left: 40, top: 175, width: 80, height: 30 } } });
  const ahead = e.doc.createElement("div");
  ahead.id = "hud-gap-ahead";
  ahead.textContent = "▲ NOR 0.8s";
  ahead.setAttribute("data-pit", "IN");
  e.doc.body.appendChild(ahead);
  const player = e.doc.createElement("div");
  const rel = e.ids.get("rel"), strat = e.ids.get("strat");
  rel.appendChild(player);
  e.api.setEditing(true);
  const tools = e.ids.get("hud-arrange-move"), preview = e.ids.get("hud-arrange-expanded-preview");
  const end = e.ids.get("hud-arrange-end-preview");
  tools.onclick();
  preview.onclick();
  assert.equal(tools.textContent, "Tools");
  assert.equal(tools.getAttribute("aria-expanded"), "false");
  assert.equal(e.doc.activeElement, end);
  assert.equal(ahead.getAttribute("data-pit"), "P12");
  assert.equal(ahead.textContent, "▲ NOR 12.8s");
  assert.equal(rel.children.filter(el => !el.hidden).length, 5);
  assert.equal(strat.children.filter(el => !el.hidden).length, 5);
  tools.onclick();
  e.chooseTool("align");
  assert.equal(preview.hidden, true, "only one End preview action appears");
  end.onclick();
  assert.equal(e.doc.activeElement, tools);
  assert.deepEqual(rel.children, [player]);
  assert.equal(player.hidden, false);
  assert.equal(ahead.getAttribute("data-pit"), "IN");
  assert.equal(ahead.textContent, "▲ NOR 0.8s");
});

test("expanded preview keeps a HUD write made while it was up", () => {
  const e = editor();
  const lap = e.doc.createElement("div");
  lap.id = "hud-lap"; lap.textContent = "2/5";
  e.doc.body.appendChild(lap);
  e.api.setEditing(true);
  const button = e.ids.get("hud-arrange-expanded-preview");
  const end = e.ids.get("hud-arrange-end-preview");
  button.onclick();
  assert.equal(lap.textContent, "78/78");
  lap.textContent = "3/5";
  end.onclick();
  assert.equal(lap.textContent, "3/5", "the live write wins over the captured text");
  const delta = e.doc.createElement("div");
  delta.id = "hud-delta"; delta.hidden = false;
  e.doc.body.appendChild(delta);
  button.onclick();
  delta.hidden = true;
  end.onclick();
  assert.equal(delta.hidden, true, "a live hide made during the preview survives");
  assert.equal(e.doc.body.hasAttribute("data-hud-expanded-preview"), false);
});

test("Fit with no map or tower leaves the expanded preview as it found it", () => {
  const e = editor();
  e.api.setEditing(true);
  const fit = e.ids.get("hud-arrange-fit");
  assert.ok(fit, "the Fit button exists");
  fit.onclick();
  assert.equal(e.doc.body.hasAttribute("data-hud-expanded-preview"), false);
});

test("successful Fit leaves the user's expanded preview choice in place", () => {
  for (const prior of [true, false]) {
    const e = editor("sectors", {
      on: ["pos", "lap", "time", "best", "delta", "sectors"],
      rect: { left: 710, top: 71, width: 50, height: 52 },
      references: { map: { left: 16, top: 8, width: 170, height: 160 }, tower: { left: 376, top: 8, width: 240, height: 44 } },
    });
    const lap = e.doc.createElement("div");
    lap.id = "hud-lap";
    lap.textContent = "2/5";
    e.doc.body.appendChild(lap);
    e.api.setEditing(true);
    const preview = e.ids.get("hud-arrange-expanded-preview");
    if (prior) preview.onclick();
    e.ids.get("hud-arrange-fit").onclick();
    assert.ok(e.writes.length, "Fit successfully changed the layout");
    assert.equal(e.doc.body.hasAttribute("data-hud-expanded-preview"), prior);
    assert.equal(e.ids.get("hud-arrange-end-preview").hidden, !prior);
    assert.equal(lap.textContent, prior ? "78/78" : "2/5");
  }
});

test("Presets can be selected when the iPhone HUD preset is available", () => {
  for (const available of [true, false]) {
    const e = editor("piece", { phonePreset: available ? {} : null });
    e.api.setEditing(true);
    e.ids.get("hud-arrange-move").onclick();
    const picker = e.ids.get("hud-arrange-section");
    const option = picker.children.find(child => child.value === "presets");
    const panel = e.ids.get("hud-arrange-preset-tools-panel");
    const button = e.ids.get("hud-arrange-phone-preset");
    assert.ok(panel.contains(button));
    assert.equal(option.disabled, false, "driving views remain available without the iPhone placement preset");
    assert.equal(panel.hidden, true);
    if (available) {
      e.chooseTool("presets");
      assert.equal(panel.hidden, false);
      assert.equal(picker.value, "presets");
    }
  }
});

test("Notch layout actions preview, undo across sides and commit only the selected camera and style", () => {
  const map = x => ({ map: { x, y: 0, s: 100 } });
  const original = { v: 4, broadcast: { other: map(5) }, byIsland: {
    left: { broadcast: { other: map(7), helmet: {} }, minimal: { other: {} } },
    right: { broadcast: { other: { ...map(10), mirror: { x: 12, y: 0, s: 100 } } } },
  } };
  const preferences = { hudLayout: structuredClone(original) };
  const e = editor("map", { island: "left", preferences, visibility: "off" });
  e.context("other", "broadcast");
  const click = id => e.ids.get("hud-arrange-" + id).onclick();
  const chooseSide = value => {
    const select = e.ids.get("hud-arrange-notch-guide");
    select.value = value; select.onchange();
  };
  const open = () => { e.api.setEditing(true); click("move"); e.chooseTool("presets"); };
  open();
  assert.equal(e.ids.get("hud-arrange-phone-preset").hidden, true);
  assert.equal(e.ids.get("hud-arrange-copy-notch").textContent, "Copy Notch right to Notch left");
  assert.equal(e.ids.get("hud-arrange-preset-tools-panel").hidden, false);
  click("lock"); click("use-shared");
  assert.equal(e.ids.get("hud-arrange-hint").textContent.split(" · ")[0], "Unlock panels on Notch left to replace its layout.");
  click("undo"); click("use-shared");
  assert.equal(e.ids.get("hud-arrange-use-shared").hidden, true);
  assert.deepEqual(preferences.hudLayout, original);
  chooseSide("right"); click("undo");
  assert.equal(e.ids.get("hud-arrange-notch-guide").value, "left");
  assert.equal(e.ids.get("hud-arrange-use-shared").hidden, false);
  click("copy-notch"); chooseSide("right"); click("cancel");
  assert.deepEqual(preferences.hudLayout, original);
  open(); click("use-shared"); click("done");
  const inherited = structuredClone(original);
  delete inherited.byIsland.left.broadcast.other;
  assert.deepEqual(JSON.parse(JSON.stringify(preferences.hudLayout)), inherited);
  open(); click("copy-notch"); click("done");
  inherited.byIsland.left.broadcast.other = inherited.byIsland.right.broadcast.other;
  assert.deepEqual(JSON.parse(JSON.stringify(preferences.hudLayout)), inherited);
  assert.equal(preferences.hudMirror, "off");
  open(); click("use-shared");
  const imported = { v: 4, broadcast: { other: {} }, byIsland: { right: { broadcast: { other: {} } } } };
  preferences.hudLayout = structuredClone(imported);
  click("done");
  assert.deepEqual(preferences.hudLayout, imported, "the import supersedes the staged reset");
  open(); click("copy-notch"); click("done");
  assert.deepEqual(preferences.hudLayout, imported, "copying matching sparse geometry leaves an inherited bank inherited");
});

test("the iPhone HUD preset and Fit leave a locked panel and its draft history alone", () => {
  const e = editor("sectors", {
    phonePreset: { sectors: { x: 0, y: 0, s: 100 } },
    on: ["pos", "lap", "time", "best", "delta", "sectors"],
    references: { map: { left: 16, top: 8, width: 170, height: 160 }, tower: { left: 376, top: 8, width: 240, height: 44 } },
  });
  e.api.setEditing(true);
  e.ids.get("hud-arrange-lock").onclick();
  e.ids.get("hud-arrange-phone-preset").onclick();
  assert.match(e.ids.get("hud-arrange-hint").textContent, /Unlock a panel/);
  e.ids.get("hud-arrange-fit").onclick();
  assert.match(e.ids.get("hud-arrange-hint").textContent, /No visible, unlocked panels/);
  assert.equal(e.writes.length, 0);
  const undo = e.ids.get("hud-arrange-undo");
  undo.onclick();
  assert.equal(undo.disabled, true, "only the lock created an Undo entry");
});

test("Notch right fits an Edge space readout to the right gutter above the island", () => {
  const e = editor("sectors", {
    island: "right", phone: true, width: 852, height: 393, layoutWidth: 852, layoutHeight: 393,
    insets: { "--sal": "59px", "--sar": "59px", "--sab": "20px" },
    on: ["pos", "lap", "time", "best", "delta", "sectors"],
    rect: { left: 710, top: 71, width: 50, height: 52 },
    references: {
      map: { left: 24, top: 8, width: 160, height: 160 },
      tower: { left: 376, top: 4, width: 240, height: 42 },
    },
  });
  e.api.setEditing(true);
  assert.equal(e.ids.get("hud-arrange-notch-guide").value, "right");
  const map = e.ids.get("map"), sectors = e.ids.get("sectors"), fit = e.ids.get("hud-arrange-fit");
  const mapBefore = map.getBoundingClientRect();
  fit.onclick();
  assert.equal(sectors.getBoundingClientRect().right, 789);
  e.ids.get("hud-arrange-edge").onclick();
  fit.onclick();
  const placed = sectors.getBoundingClientRect();
  assert.equal(placed.right, 836);
  assert.ok(placed.bottom <= 130);
  assert.deepEqual(map.getBoundingClientRect(), mapBefore);
});

test("Fit puts Gaps beside the top of the map in every phone bank", () => {
  for (const { island, edge, start } of [
    { island: "shared", edge: true, start: { left: 28, top: 194 } },
    { island: "right", edge: true, start: { left: 28, top: 194 } },
    { island: "right", edge: false, start: { left: 28, top: 194 } },
    { island: "right", edge: true, start: { left: 192, top: 8 } },
    { island: "left", edge: true, start: { left: 28, top: 194 } },
  ]) {
    const e = editor("gaps", {
      island, phone: true, layoutWidth: 852, layoutHeight: 393,
      insets: { "--sal": "59px", "--sar": "59px", "--sab": "20px" },
      on: ["pos", "lap", "time", "best", "delta"],
      rect: { ...start, width: 94, height: 24 },
      references: { map: { left: 16, top: 8, width: 170, height: 160 }, tower: { left: 376, top: 8, width: 240, height: 44 } },
    });
    e.api.setEditing(true);
    if (edge) e.ids.get("hud-arrange-edge").onclick();
    e.ids.get("hud-arrange-fit").onclick();
    const gaps = e.ids.get("gaps").getBoundingClientRect();
    assert.ok(Math.abs(gaps.left - 192) < 1e-6, JSON.stringify({ island, edge, start, gaps }));
    assert.ok(Math.abs(gaps.top - 8) < 1e-6);
  }
});

test("Fit moves Sectors and Limits together to the notch-left pedal edge and Undo restores both", () => {
  const e = editor("sectors", {
    island: "left", phone: true, width: 852, height: 393, layoutWidth: 852, layoutHeight: 393,
    insets: { "--sal": "59px", "--sar": "59px", "--sab": "20px" },
    on: ["pos", "lap", "time", "best", "delta", "sectors", "limits"],
    rect: { left: 728, top: 120, width: 92, height: 40 },
    movable: { limits: { left: 728, top: 163, width: 92, height: 19 } },
    references: { map: { left: 56, top: 8, width: 174, height: 174 }, tower: { left: 376, top: 8, width: 240, height: 44 } },
    controls: { "btn-brake": { left: 739, top: 138, width: 97, height: 121 } },
  });
  e.api.setEditing(true);
  assert.equal(e.ids.get("hud-arrange-notch-guide").value, "left");
  const pick = e.ids.get("hud-arrange-element"), edge = e.ids.get("hud-arrange-edge");
  edge.onclick();
  pick.value = "limits";
  pick.onchange();
  edge.onclick();
  const sectors = e.ids.get("sectors"), limits = e.ids.get("limits");
  const before = [sectors.getBoundingClientRect(), limits.getBoundingClientRect()];
  e.ids.get("hud-arrange-fit").onclick();
  const a = sectors.getBoundingClientRect(), b = limits.getBoundingClientRect();
  assert.equal(a.right, 836);
  assert.equal(b.right, a.right);
  assert.equal(b.top - a.bottom, 3);
  assert.ok(b.bottom < 138);
  e.ids.get("hud-arrange-undo").onclick();
  assert.deepEqual([sectors.getBoundingClientRect(), limits.getBoundingClientRect()], before);
});

test("Fit preserves stock notch banks, follows edited pedals and honors safe mode", () => {
  for (const [island, pedalRight, expected] of [["shared", 793, 836], ["left", 836, 836], ["right", 800, 836], ["left", 804, 804], ["safe", 836, 789]]) {
    const e = editor("sectors", {
      island, phone: true, width: 852, height: 393, layoutWidth: 852, layoutHeight: 393,
      insets: { "--sal": "59px", "--sar": "59px", "--sab": "20px" },
      on: ["pos", "lap", "time", "best", "delta", "sectors", "limits"],
      rect: { left: 744, top: 55, width: 92, height: 53 },
      movable: { limits: { left: 744, top: 111, width: 92, height: 14 } },
      phonePreset: { sectors: { x: 0, y: 0, s: 100, edge: true }, limits: { x: 0, y: 0, s: 100, edge: true } },
      references: { map: { left: 56, top: 8, width: 174, height: 174 }, tower: { left: 376, top: 8, width: 240, height: 44 } },
      controls: { pausebtn: { left: 791, top: 8, width: 45, height: 44 },
        "btn-brake": { left: pedalRight - 97, top: 138, width: 97, height: 121 } },
    });
    e.api.setEditing(true);
    e.ids.get("hud-arrange-fit").onclick();
    const sectors = e.ids.get("sectors"), limits = e.ids.get("limits");
    assert.equal(sectors.getBoundingClientRect().right, expected);
    assert.equal(limits.getBoundingClientRect().right, sectors.getBoundingClientRect().right);
    if (expected === 836) {
      assert.equal(e.writes.length, 0);
      assert.equal(e.ids.get("hud-arrange-undo").disabled, true);
    }
  }
});

test("Fit preserves a clear custom column that already aligns with the pedals", () => {
  const e = editor("sectors", {
    island: "left", phone: true, layoutWidth: 852, layoutHeight: 393,
    insets: { "--sal": "59px", "--sar": "59px", "--sab": "20px" },
    on: ["pos", "lap", "time", "best", "delta", "sectors", "limits"],
    rect: { left: 744, top: 60, width: 92, height: 40 },
    movable: { limits: { left: 744, top: 104, width: 92, height: 14 } },
    references: { map: { left: 56, top: 8, width: 174, height: 174 }, tower: { left: 376, top: 8, width: 240, height: 44 } },
    controls: { pausebtn: { left: 791, top: 8, width: 45, height: 40 },
      "btn-brake": { left: 739, top: 160, width: 97, height: 121 } },
  });
  e.api.setEditing(true);
  const pick = e.ids.get("hud-arrange-element"), edge = e.ids.get("hud-arrange-edge");
  edge.onclick();
  pick.value = "limits";
  pick.onchange();
  edge.onclick();
  const draftWrites = e.writes.length;
  e.ids.get("hud-arrange-fit").onclick();
  assert.equal(e.writes.length, draftWrites);
  assert.equal(e.ids.get("sectors").getBoundingClientRect().top, 60);
  assert.equal(e.ids.get("limits").getBoundingClientRect().top, 104);
  assert.match(e.ids.get("hud-arrange-hint").textContent, /already fit/);
});

test('editor: keyboard entry selects a readout, focuses the selector and moves with arrows', () => {
  const e = editor(); e.api.setEditing(true);
  assert.equal(e.api.selected(), 'piece'); assert.equal(e.doc.activeElement.id, 'hud-arrange-element');
  e.fire('keydown', { key: 'ArrowRight', target: e.ids.get('hud-arrange-move') });
  assert.equal(e.writes.at(-1).v.x, 1, "one press survives the layout store's integer snap");
  e.fire('keydown', { key: 'ArrowDown', shiftKey: true, target: e.ids.get('hud-arrange-move') });
  assert.equal(e.writes.at(-1).v.y, 5);
  e.fire('keydown', { key: 'Escape' }); assert.equal(e.api.isEditing(), false);
});

test("editor focuses its selector and restores the launcher after the modal transition", () => {
  const tasks = [];
  const e = editor("piece", { queueMicrotask: task => tasks.push(task) });
  const settings = e.ids.get("pmsettings"), launcher = settings.appendChild(e.doc.createElement("button"));
  e.viewport.UiLayers = { top: () => settings.hidden ? e.ids.get("hud-arrange-bar") : settings };
  const tickFocus = () => { for (const task of tasks.splice(0)) task(); };
  e.api.setEditing(true, true, true, { opener: launcher });
  assert.equal(e.doc.activeElement, null);
  tickFocus();
  assert.equal(e.doc.activeElement.id, "hud-arrange-element");
  e.api.setEditing(false);
  assert.notEqual(e.doc.activeElement, launcher);
  tickFocus();
  assert.equal(e.doc.activeElement, launcher);
  e.api.setEditing(true, true, true, { opener: launcher });
  e.api.setEditing(false, false);
  tickFocus();
  assert.equal(e.doc.activeElement, launcher, "an interrupted editor does not steal focus");
});

test("the touch control switch follows device changes and reads the layout selected when loading ends", async () => {
  let finishLoad, receivedEntry;
  const options = {
    desktop: true,
    async switchToButtons(entry, active) {
      await new Promise(resolve => { finishLoad = resolve; });
      if (active()) receivedEntry = entry();
      return active();
    },
  };
  const e = editor("piece", options), launcher = e.ids.get("pm-hud-details-sum");
  e.api.setEditing(true, true, true, { side: "left", opener: launcher });
  const button = e.ids.get("hud-arrange-switch");
  assert.ok(button.hidden);
  options.desktop = false;
  e.fire("resize");
  e.tick();
  assert.equal(button.hidden, false);
  const switched = button.onclick();
  const notch = e.ids.get("hud-arrange-notch-guide");
  notch.value = "right";
  notch.onchange();
  finishLoad();
  await switched;
  assert.equal(receivedEntry.side, "right");
  assert.equal(receivedEntry.opener, launcher);
});

test("a failed Controls handoff leaves a visible retry message in the compact HUD editor", async () => {
  const e = editor("piece", { desktop: false, switchToButtons: async () => false });
  e.api.setEditing(true);
  const button = e.ids.get("hud-arrange-switch"), status = e.ids.get("hud-arrange-hint");
  assert.equal(button.textContent, "Controls");
  await button.onclick();
  assert.equal(e.api.isEditing(), true);
  assert.equal(e.ids.get("hud-arrange-tools").hidden, true);
  assert.equal(status.parentNode, e.ids.get("hud-arrange-bar"));
  assert.equal(status.hidden, false);
  assert.equal(status.textContent, "Could not open touch controls. Tap Controls to retry.");
  assert.equal(button.disabled, false);
  assert.equal(e.doc.activeElement, button);
});

test('editor: title preview restores shell visibility on normal and interrupted exits without saving it', () => {
  for (const titleHidden of [false, true]) for (const restore of [true, false]) {
    const e = editor(); e.ids.get('hud').hidden = true; e.ids.get('overlay').hidden = titleHidden;
    e.api.setEditing(true);
    assert.equal(e.ids.get('hud').hidden, false); assert.equal(e.ids.get('overlay').hidden, true);
    const bar = e.ids.get('hud-arrange-bar');
    assert.equal(bar.getAttribute('role'), 'toolbar'); assert.equal(bar.getAttribute('aria-label'), 'Arrange HUD');
    assert.equal(bar.getAttribute('data-esc-close'), 'hud-arrange-cancel');
    e.api.setEditing(false, restore);
    assert.equal(e.ids.get('hud').hidden, true); assert.equal(e.ids.get('overlay').hidden, titleHidden);
    assert.equal(e.writes.length, 0);
  }
  const race = editor(); race.ids.get('overlay').hidden = true;
  race.api.setEditing(true); race.api.setEditing(false);
  assert.equal(race.ids.get('hud').hidden, false); assert.equal(race.ids.get('overlay').hidden, true);
});

test('editor: resizing preserves selection and pending movement, ends the old gesture and reflows once', () => {
  const e = editor(); e.api.setEditing(true); e.fire('pointerdown'); e.fire('pointermove', { clientX: 150 });
  e.viewport.innerWidth = 600; e.viewport.innerHeight = 300;
  e.fire('resize'); e.fire('resize');
  assert.equal(e.api.isEditing(), true); assert.equal(e.api.selected(), 'piece');
  assert.equal(e.writes.length, 4); assert.equal(e.writes.at(-1).v.x, 5); assert.equal(e.frames.size, 1);
  e.tick(); e.fire('pointermove', { clientX: 200 }); e.tick();
  assert.equal(e.writes.length, 4, 'the old pointer cannot move the piece in the new coordinate system');
  const r = e.ids.get('hud-arrange-bar').getBoundingClientRect();
  assert.ok(r.left >= 8 && r.right <= 592 && r.top >= 8 && r.bottom <= 292);
  e.fire('resize'); e.api.setEditing(false);
  assert.equal(e.frames.size, 0, 'exit also cancels a queued reflow');
});

test('editor: a required rotation prompt ends editing and restores its original dialog', () => {
  const e = editor(); e.api.setEditing(true); e.fire('pointerdown'); e.fire('pointermove', { clientX: 150 });
  e.ids.get('rotate-device').setAttribute('aria-hidden', 'false'); for (const fn of e.observers) fn();
  assert.equal(e.api.isEditing(), false); assert.equal(e.writes.at(-1).v.x, 5); assert.equal(e.frames.size, 0);
  assert.equal(e.ids.get('pmsettings').hidden, false);
});


test("editor: a radio pinch rebases the remaining finger from its painted position", () => {
  const e = editor("announce"); e.api.setEditing(true);
  e.fire("pointerdown", { pointerId: 1, clientX: 100 });
  e.fire("pointerdown", { pointerId: 2, clientX: 120 });
  e.fire("pointermove", { pointerId: 2, clientX: 140 }); e.tick();
  assert.equal(e.get("announce").s, 200);
  e.fire("pointerup", { pointerId: 2 });
  e.fire("pointermove", { pointerId: 1, clientX: 101 }); e.tick();
  assert.equal(e.get("announce").x, -48.9, "one pixel follows the measured radio origin, not the unplaced zero");
  assert.equal(e.get("announce").y, -23);
});


test('editor: first keyboard radio move starts at its painted position on phone landscape', () => {
  const e = editor('announce', { width: 844, height: 390, rect: { left: 148, top: 106, right: 348, bottom: 146, width: 200, height: 40 } });
  e.api.setEditing(true);
  const move = (key, shiftKey = false) => e.fire('keydown', { key, shiftKey, target: e.ids.get('hud-arrange-move') });
  move('ArrowRight');
  assert.ok(Math.abs(e.get('announce').x - ((148 - 422) / 844 * 100 + 1)) < 1e-9);
  assert.ok(Math.abs(e.get('announce').y - ((106 - 97.5) / 390 * 100)) < 1e-9);
  const before = e.get('announce'); move('ArrowDown', true);
  assert.equal(e.get('announce').x, before.x); assert.equal(e.get('announce').y, before.y + 5);
  for (let i = 0; i < 30; i++) move('ArrowLeft', true);
  assert.equal(e.get('announce').x, before.x - 150, "keyboard movement continues beyond the viewport");
});

test('editor: opt-in readouts are selectable previews without enabling them and restore on exit', () => {
  for (const id of ['rel', 'strat', 'inputs']) {
    const e = editor(id, { hidden: true }), root = e.ids.get(id);
    const original = e.doc.createElement('div'); original.textContent = 'producer content'; original.hidden = false; root.appendChild(original);
    root.setAttribute('data-col-compact', ''); root.setAttribute('data-col-drop', 'fit');
    e.api.setEditing(true);
    assert.equal(root.hidden, false); assert.equal(e.api.selected(), id);
    assert.ok(e.ids.get('hud-arrange-element').children.some(option => option.value === id));
    assert.equal(root.hasAttribute('data-hl-off'), true);
    assert.deepEqual(e.visibilityWrites, []);
    assert.equal(root.hasAttribute('data-col-drop'), false);
    assert.equal(root.hasAttribute('data-col-compact'), true);
    if (id !== 'inputs') {
      assert.equal(original.hidden, true);
      const preview = root.children.at(-1);
      if (id === 'rel') {
        assert.equal(preview.hasAttribute('data-col-row'), true);
        assert.deepEqual(preview.children.map(cell => cell.textContent), ['P2', 'YOU', '+0.8', 'M', '']);
      } else {
        assert.equal(preview.getAttribute('data-k'), 'next');
        assert.deepEqual(preview.children.map(cell => cell.textContent), ['NEXT', 'LAP 12']);
      }
    }
    const vis = e.ids.get('hud-arrange-vis');
    assert.equal(vis.value, 'off'); e.chooseVisibility(vis.value === 'off' ? 'on' : 'off');
    assert.equal(e.on.has(id), false); assert.equal(root.hidden, false); assert.equal(vis.value, 'on');
    e.chooseVisibility(vis.value === 'off' ? 'on' : 'off'); assert.equal(e.on.has(id), false); assert.equal(root.hidden, false);
    e.api.setEditing(false);
    assert.equal(root.hidden, true); assert.equal(root.children.length, 1);
    assert.equal(root.getAttribute('data-col-drop'), 'fit');
    assert.equal(original.hidden, false); assert.equal(original.textContent, 'producer content');
    // A paused toggle can be on before its producer has refreshed hidden=true.
    e.on.add(id); e.api.setEditing(true);
    assert.equal(root.hidden, false); assert.equal(e.ids.get('hud-arrange-vis').value, 'on');
    e.api.setEditing(false); assert.equal(root.hidden, true); assert.equal(e.on.has(id), true);
  }
});


test('editor: visible optional readouts lift and restore producer drop state without replacing content', () => {
  const e = editor('rel', { on: true }), root = e.ids.get('rel');
  const row = e.doc.createElement('div'); row.textContent = 'live row'; root.appendChild(row);
  root.setAttribute('data-col-drop', '');
  e.api.setEditing(true);
  assert.equal(root.hasAttribute('data-col-drop'), false); assert.equal(root.children.length, 1);
  assert.equal(row.hidden, false);
  e.api.setEditing(false);
  assert.equal(root.hidden, false); assert.equal(root.getAttribute('data-col-drop'), '');
  assert.equal(row.textContent, 'live row'); assert.deepEqual(e.visibilityWrites, []);
});


test('editor: tower hide/show includes DELTA and leaves SPEED independent', () => {
  const tower = ['pos', 'lap', 'time', 'best', 'delta', 'lastout'];
  const e = editor('tower', { on: [...tower, 'speed'] });
  e.api.setEditing(true);
  const vis = e.ids.get('hud-arrange-vis');
  assert.equal(vis.value, 'on');
  e.chooseVisibility(vis.value === 'off' ? 'on' : 'off');
  assert.deepEqual([...e.on], [...tower, 'speed'], 'preview leaves race settings untouched');
  e.api.setEditing(false); e.api.setEditing(true);
  assert.deepEqual([...e.on], ['speed'], 'no timing-tower child remains on');
  assert.equal(vis.value, 'off');
  e.chooseVisibility(vis.value === 'off' ? 'on' : 'off');
  e.api.setEditing(false); e.api.setEditing(true);
  for (const id of tower) assert.equal(e.on.has(id), true, id + ' returns with the tower');
  assert.equal(e.on.has('speed'), true);
  // DELTA can be the only enabled child after individual settings changes.
  for (const id of tower) if (id !== 'delta') e.on.delete(id);
  e.api.setEditing(false); e.api.setEditing(true);
  assert.equal(vis.value, 'mixed', 'a delta-only tower remains partly shown');
  e.chooseVisibility(vis.value === 'off' ? 'on' : 'off');
  e.api.setEditing(false);
  assert.deepEqual([...e.on], ['speed']);
});


test('editor: initial toolbar avoids the HUD using its visible content-sized box', () => {
  const piece = { left: 110, top: 10, right: 210, bottom: 70, width: 100, height: 60 };
  const e = editor('speed', { on: true, rect: piece, toolbarSize: ids => {
    // The populated toolbar is wider and taller than either its empty shell
    // or the hidden element's zero-size box. Use the final size readout.
    const current = ids.get('hud-arrange-name').textContent === '100%' &&
      ids.get('hud-arrange-hint').hidden;
    return current ? { width: 800, height: 100 } : { width: 200, height: 52 };
  } });
  e.api.setEditing(true);
  const bar = e.ids.get('hud-arrange-bar');
  assert.equal(bar.hidden, false);
  assert.equal(bar.offsetWidth, 800);
  assert.equal(bar.offsetHeight, 100);
  // Derive the painted slot from its actual dimensions and positioning.
  const left = parseFloat(bar.style.left), top = parseFloat(bar.style.top);
  const overlap = Math.max(0, Math.min(left + bar.offsetWidth, piece.right) - Math.max(left, piece.left)) *
    Math.max(0, Math.min(top + bar.offsetHeight, piece.bottom) - Math.max(top, piece.top));
  assert.equal(overlap, 0, 'the visible toolbar fits below the HUD rather than using a fictitious narrow top slot');
  assert.ok(top > piece.bottom);
});

// #5198: the strip docks to an EDGE away from the selected widget. It used to take the middle when both edges
// covered some HUD, which on a phone put it over the car and the readouts being arranged.
test('editor: toolbar docks to the far edge, over a dimmed control rather than the selected widget or the middle', () => {
  const top = { left: 100, top: 8, right: 900, bottom: 108, width: 800, height: 100 };
  const bottom = { left: 100, top: 392, right: 900, bottom: 492, width: 800, height: 100 };
  const e = editor('speed', { on: true, rect: top, toolbarSize: () => ({ width: 800, height: 52 }) });
  const control = e.doc.createElement('button'); control.getBoundingClientRect = () => bottom;
  e.doc.querySelectorAll = () => [control];
  e.api.setEditing(true);
  const bar = e.ids.get('hud-arrange-bar');
  assert.equal(bar.style.top, 500 - 8 - 52 + 'px', 'bottom edge of the 8 px safe box');
  assert.equal(bar.style.left, '8px', 'the bottom-left slot covers the least of the control');
  assert.equal(bar.style.transform, 'none');
  assert.ok(parseFloat(bar.style.top) > top.bottom, 'the selected readout stays uncovered');
});

test('barSlot: never the selected widget, always an edge, then the far side', () => {
  const A = load(), b = { left: 8, top: 8, right: 844, bottom: 385 };   // 852x393 minus 8 px
  const r = (id, l, t, w, h) => ({ id, l, t, r: l + w, b: t + h });
  // Selected at the top (the tower): the strip docks at the bottom even though dock buttons live there.
  let s = A.barSlot(b, 596, 52, [r('tower', 231, 8, 391, 54), r('#btn-throttle', 696, 266, 85, 85)], 'tower');
  assert.equal(s.t, 385 - 52);
  // Selected at the bottom (the gearbox): the strip docks at the top.
  s = A.barSlot(b, 596, 52, [r('gearbox', 379, 269, 59, 83), r('map', 69, 8, 109, 109)], 'gearbox');
  assert.equal(s.t, 8);
  // Both edges cover OTHER readouts: still an edge (the middle is over the car), the side farther from the selection.
  s = A.barSlot(b, 800, 52, [r('sel', 400, 300, 40, 20), r('a', 8, 8, 836, 60), r('c', 8, 325, 836, 60)], 'sel');
  assert.ok(s.t === 8 || s.t === 385 - 52, 'an edge'); assert.equal(s.t, 8, 'away from the selected widget near the bottom');
  s = A.barSlot(b, 836, 52, [r('sel', 8, 8, 836, 60), r('other', 8, 330, 836, 55)], 'sel');
  assert.equal(s.t, 385 - 52, 'a full-width selected strip at the top: the bottom edge, over the other readout');
  // No rects at all: the first slot (top centre).
  assert.deepEqual(plain(A.barSlot(b, 200, 52, [], null)), { l: 326, t: 8 });
});

// #11129: Arrange HUD at 852x393 on shipped phone defaults (buttons steering), measured in headless Chromium
// (touch, DPR 1, monza chase, 2026-12-12 on tip 096c681b): painted [l, t, r, b] and each piece's visibility value.
// Before the fix the audit read "Issues (6)" (SPEED x steer right, STRATEGY x steer left, ...) and the 702 x 76
// toolbar sat at 75,309 over BRAKE and GAS.
const SHIPPED_852 = {
  hud: { tower: [300, 14, 560, 51, "on"], map: [-1, 19, 109, 129, "on"], sectors: [800, 61, 882, 115, "on"],
    limits: [148, 135, 212, 150, "on"], flag: [339, 153, 518, 185], announce: [55, 156, 214, 187],
    gearbox: [459, 141, 519, 187, "off"], speed: [191, 323, 278, 363, "off"], energy: [398, 349, 530, 364, "off"],
    tyre: [569, 34, 647, 66, "on"], damage: [861, 125, 885, 153, "on"], rel: [114, 188, 177, 210, "on"],
    strat: [10, 267, 116, 296, "off"], inputs: [685, 166, 792, 203, "off"] },
  ctl: { "#pausebtn": [798, 8, 842, 52], "#btn-steer-left": [12, 267, 115, 370], "#btn-steer-right": [123, 267, 226, 370],
    "#btn-boost": [641, 85, 732, 176], "#btn-ot": [641, 183, 732, 274], "#btn-aero": [641, 280, 732, 371],
    "#btn-brake": [749, 183, 840, 274], "#btn-throttle": [749, 280, 840, 371], "#btn-cam": [711, 8, 794, 52] },
};
const shippedRects = () => [...Object.entries(SHIPPED_852.hud), ...Object.entries(SHIPPED_852.ctl)]
  .map(([id, [l, t, r, b]]) => ({ id, l, t, r, b }));
const shippedValue = id => SHIPPED_852.hud[id]?.[4];

test("auditPairs: the shipped 852x393 phone layout opens Arrange with 0 issues; race-hidden previews are not issues (#11129)", () => {
  const A = load(), rects = shippedRects();
  assert.ok(A.clashes(rects).length >= 6, "the raw clash list still sees the previews (the fixture reproduces the report)");
  assert.deepEqual(plain(A.auditPairs(rects, shippedValue)), []);
  // A piece that shows in the race still counts: SPEED switched on over STEER RIGHT is an issue.
  assert.deepEqual(plain(A.auditPairs(rects, id => (id === "speed" ? "on" : shippedValue(id)))), [["speed", "#btn-steer-right"]]);
});

test("barSlot: the 852x393 toolbar docks clear of BRAKE and GAS on the shipped layout (#11129)", () => {
  const A = load(), b = { left: 8, top: 8, right: 844, bottom: 385 }, rects = shippedRects();
  const pedals = rects.filter(r => r.id === "#btn-brake" || r.id === "#btn-throttle");
  const hits = (s, w, h) => pedals.filter(p => s.l < p.r && s.l + w > p.l && s.t < p.b && s.t + h > p.t).map(p => p.id);
  for (const [w, h] of [[702, 76], [596, 52], [780, 120]]) for (const sel of [null, "tower", "speed", "rel"]) {
    const s = A.barSlot(b, w, h, rects, sel);
    assert.deepEqual(hits(s, w, h), [], `${w}x${h} selected ${sel}: ${JSON.stringify(plain(s))}`);
  }
});

// #5198: the bar is FIXED-SIZE CHROME like CAM / PAUSE (#5179): constant px, one row, 44 px targets, <= 56 px tall.
// At Bryce's TEXT SIZE large / HUD 155 % / BUTTON 245 % it painted 715x217 on the phone, selects ~100 px tall.
test('toolbar: one fixed-size strip, never scaled by HUD SIZE, BUTTON SIZE or TEXT SIZE', () => {
  const A = load();
  assert.ok(A.BAR_H <= 56, 'the strip is at most 56 CSS px tall: ' + A.BAR_H);
  const e = editor('map', { on: true }); e.api.setEditing(true);
  const bar = e.ids.get('hud-arrange-bar');
  const css = [bar, ...bar.children, ...bar.children.flatMap((c) => c.children)].map((el) => el.style.cssText || '').join('\n');
  assert.doesNotMatch(css, /var\(--(fs-|hud-|tap|ui-scale|text-scale|look-)/, 'no scaled token sizes the toolbar');
  assert.doesNotMatch(css, /font:\s*inherit[^;]*;[^\n]*font-size:\s*var/, 'no inherited scaled font size');
  // Parsed declarations, not source-text pins (assertPins ratchet, #1682).
  const decl = (el) => Object.fromEntries(String(el.style.cssText || '').split(';').map((d) => d.split(':')).filter((kv) => kv.length > 1)
    .map(([k, ...v]) => [k.trim(), v.join(':').trim()]));
  assert.equal(bar.getAttribute('role'), 'toolbar');
  for (const id of ['hud-arrange-element', 'hud-arrange-vis']) {
    const d = decl(e.ids.get(id));
    assert.deepEqual([d.height, d['max-height'], d.appearance], ['44px', '44px', 'none'],
      id + ': an explicit 44 px self-drawn box (beats the coarse select floor; WebKit painted it ~100 px tall)');
    assert.ok(/^\d+px$/.test(d.width), id + ' has a fixed width');
  }
  for (const id of ['hud-arrange-move', 'hud-arrange-smaller', 'hud-arrange-larger', 'hud-arrange-recover', 'hud-arrange-reset', 'hud-arrange-done']) {
    const d = decl(e.ids.get(id));
    assert.deepEqual([d['min-height'], d['max-height']], ['44px', '44px'], id + ': a 44 px touch target that never grows the strip');
  }
  assert.ok(!e.ids.get('hud-arrange-vis').parentNode._text, 'no visible VISIBILITY caption widens the strip');
  assert.equal(decl(e.ids.get('hud-arrange-hint'))['overflow-wrap'], 'anywhere', 'long feedback wraps within the panel');
  assert.doesNotMatch(e.ids.get('hud-arrange-hint').style.cssText, /display:/, '[hidden] must still hide the hint');
});

test('HUD tools keep a compact header and show one tool section at a time', () => {
  const e = editor('map', { on: true });
  e.api.setEditing(true);
  const header = e.ids.get('hud-arrange-header'), toggle = e.ids.get('hud-arrange-move');
  const tools = e.ids.get('hud-arrange-tools');
  assert.deepEqual(header.children.filter(el => !el.hidden).map(el => el.id), [
    'hud-arrange-element', 'hud-arrange-notch-guide', 'hud-arrange-move', 'hud-arrange-expanded-preview',
    'hud-arrange-cancel', 'hud-arrange-done',
  ]);
  assert.equal(tools.hidden, true);
  toggle.onclick();
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(tools.hidden, false);
  const picker = e.ids.get('hud-arrange-section');
  assert.equal(picker.tagName, 'SELECT');
  const panels = { place: 'place', align: 'reference', look: 'look', fit: 'fit' };
  for (const active of Object.keys(panels)) {
    e.chooseTool(active);
    assert.equal(picker.value, active);
    for (const [key, panel] of Object.entries(panels)) {
      assert.equal(e.ids.get('hud-arrange-' + panel + '-tools-panel').hidden, key !== active);
    }
  }
  assert.equal(e.ids.get('hud-arrange-vis').parentNode.parentNode.id, 'hud-arrange-appearance');
  const colorGroup = e.ids.get('hud-arrange-colors');
  assert.equal(colorGroup.hidden, true);
  e.ids.get('hud-arrange-color-tools').onclick();
  assert.equal(colorGroup.hidden, false);
  const target = e.ids.get('hud-arrange-look-target');
  const raceButtons = target.children.find(el => el.label === 'Race buttons');
  assert.deepEqual(raceButtons.children.map(el => el.value), ['camera', 'pause']);
  const colors = colorGroup.children.find(el => el.getAttribute('aria-label') === 'Part colour for the style target');
  for (const id of ['camera', 'pause']) {
    target.value = id;
    target.onchange();
    assert.deepEqual(colors.children.map(el => el.value), [id + '-fill', id + '-text', id + '-border']);
    assert.ok(e.ids.get('hud-arrange-panel-layout').children.some(el => el.value === 'square'));
    assert.equal(e.ids.get('hud-arrange-vis').parentNode.hidden, true);
    assert.equal(e.ids.get('hud-arrange-element').value, 'map');
  }
  toggle.onclick();
  assert.equal(tools.hidden, true);
});

test('editor: toolbar stays inside asymmetric safe areas on a narrow, short screen', () => {
  const e = editor('speed', { on: true, width: 420, height: 180,
    insets: { '--sal': '70px', '--sar': '10px', '--sat': '20px', '--sab': '15px' },
    toolbarSize: () => ({ width: 800, height: 200 }) });
  e.api.setEditing(true);
  const r = e.ids.get('hud-arrange-bar').getBoundingClientRect();
  assert.ok(r.left >= 78 && r.top >= 28 && r.right <= 402 && r.bottom <= 157, JSON.stringify(r));
});


test('editor: first cleared-map edits adopt its painted origin on the whole-percent grid', () => {
  for (const kind of ['keyboard', 'drag', 'size', 'pinch']) {
    const e = editor('map', { snap: true }), map = e.ids.get('map');
    map.style.setProperty('--hud-clear-x', '117px'); map.style.setProperty('--hud-clear-y', '25px');
    map.getBoundingClientRect = () => {
      const cur=e.get('map'), left=10+cur.x*10+parseFloat(map.style.getPropertyValue('--hud-clear-x')||0);
      const top=10+cur.y*5+parseFloat(map.style.getPropertyValue('--hud-clear-y')||0);
      return {left,top,right:left+20,bottom:top+20,width:20,height:20};
    };
    e.api.setEditing(true);
    e.ids.get('hud-arrange-element').onchange();
    assert.equal(e.writes.length,0,'opening and selecting the map never saves an offset');
    if(kind==='keyboard')e.fire('keydown',{key:'ArrowRight',target:e.ids.get('hud-arrange-move')});
    if(kind==='drag') {e.fire('pointerdown');e.fire('pointermove',{clientX:120});e.tick();e.fire('pointermove',{clientX:130});e.tick();}
    if(kind==='size')e.ids.get('hud-arrange-larger').onclick();
    if(kind==='pinch') {e.fire('pointerdown');e.fire('pointerdown',{pointerId:2,clientX:200});e.fire('pointermove',{pointerId:2,clientX:300});e.tick();}
    const cur=e.get('map');
    assert.equal(cur.x,kind==='keyboard'?13:kind==='drag'?15:12,kind+' retains the temporary horizontal correction');
    assert.equal(cur.y,5,kind+' retains the temporary vertical correction');
    if(kind==='size')assert.equal(cur.s,110);
    if(kind==='pinch')assert.equal(cur.s,200);
    assert.equal(map.getBoundingClientRect().top,35);
  }
});

test("a second touch on the race surface resizes a small HUD piece", () => {
  const e = editor("sectors");
  e.api.setEditing(true);
  e.fire("pointerdown", { pointerType: "touch" });
  e.fire("pointerdown", { pointerType: "touch", pointerId: 2, clientX: 200, target: e.ids.get("hud") });
  e.fire("pointermove", { pointerId: 2, clientX: 250 });
  e.tick();
  assert.equal(e.get("sectors").s, 150);
  e.fire("pointerup", { pointerId: 2, clientX: 250 });
  e.fire("pointermove", { clientX: 110 });
  e.tick();
  assert.equal(e.get("sectors").s, 150);
  assert.ok(e.get("sectors").x > 0);
});

test('editor: explicit custom maps never adopt stale automatic clearance', () => {
  const e=editor('map',{snap:true}),map=e.ids.get('map');
  map.setAttribute('data-hl-user','');map.setAttribute('data-hl-v4','');map.style.setProperty('--hud-clear-x','117px');
  e.api.setEditing(true);e.ids.get('hud-arrange-larger').onclick();
  assert.equal(e.get('map').x,0);assert.equal(e.get('map').y,0);assert.equal(e.get('map').s,110);
});

test('editor: first edits preserve painted position and size across different automatic/manual homes', () => {
  for (const id of ['speed', 'energy', 'tyre', 'damage', 'rel', 'inputs']) {
    for (const gesture of ['drag', 'keyboard', 'size', 'pinch']) {
      const base = { left: 178, top: 64, width: 100, height: 30 };
      const e = editor(id, { rect: base, manualAnchor: { left: 500, top: 450 }, manualSize: { width: 200, height: 60 } });
      const piece = e.ids.get(id);
      e.api.setEditing(true);
      assert.equal(e.writes.length, 0, 'entering the editor does not own a widget');
      if (gesture === 'drag' || gesture === 'pinch') {
        e.fire('pointerdown');
        const adopted = piece.getBoundingClientRect();
        assert.ok(Math.abs(adopted.left - base.left) < 1e-9, `${id} adopts its painted horizontal home`);
        assert.ok(Math.abs(adopted.top - base.top) < 1e-9, `${id} adopts its painted vertical home`);
        assert.equal(adopted.width, base.width, `${id} keeps its painted width on press`);
        assert.equal(adopted.height, base.height, `${id} keeps its painted height on press`);
      }
      if (gesture === 'drag') { e.fire('pointermove', { clientX: 110 }); e.tick(); }
      if (gesture === 'keyboard') e.fire('keydown', { key: 'ArrowRight', target: e.ids.get('hud-arrange-move') });
      if (gesture === 'size') e.ids.get('hud-arrange-larger').onclick();
      if (gesture === 'pinch') {
        e.fire('pointerdown', { pointerId: 2, clientX: 200 });
        e.fire('pointermove', { pointerId: 2, clientX: 300 }); e.tick();
      }
      const after = piece.getBoundingClientRect();
      const moved = gesture === 'drag' || gesture === 'keyboard' ? 10 : 0;
      assert.ok(Math.abs(after.left - (base.left + moved)) < 1e-9, `${id}/${gesture} only applies the requested movement`);
      assert.ok(Math.abs(after.top - base.top) < 1e-9, `${id}/${gesture} preserves its vertical home`);
      const factor = gesture === 'size' ? 1.2 : gesture === 'pinch' ? 2 : 1;
      assert.equal(after.width, base.width * factor, `${id}/${gesture} only applies the requested size change`);
      assert.equal(after.height, base.height * factor, `${id}/${gesture} preserves the painted aspect ratio`);
      assert.equal(e.get(id).s, gesture === 'size' ? 60 : gesture === 'pinch' ? 100 : 50);
    }
  }
});

test('editor: hidden map, gaps and mirror stay selectable and their owner modes can be restored', () => {
  for (const id of ['map', 'gaps', 'mirror']) {
    const e = editor(id, { hidden: true, visibility: 'off' });
    e.api.setEditing(true);
    assert.equal(e.api.selected(), id);
    assert.ok(e.ids.get('hud-arrange-element').children.some(option => option.value === id));
    assert.equal(e.ids.get('hud-arrange-vis').value, 'off');
    e.chooseVisibility('on');
    assert.equal(e.ids.get('hud-arrange-vis').value, 'on');
    e.chooseVisibility('auto');
    assert.equal(e.ids.get('hud-arrange-vis').value, 'auto');
    e.api.setEditing(false);
    assert.equal(e.preferences[id === 'map' ? 'hudMapVis' : id === 'gaps' ? 'hudGapsVis' : 'hudMirror'], 'auto');
    assert.equal(e.writes.length, 0, 'changing visibility does not move the piece');
  }
});

// #2852: pieces without a VISIBILITY policy keep the row greyed, and the reason
// lives on the hint line (phones never see title= tooltips).
test('editor: auto-shown pieces grey VISIBILITY with a visible hint reason', () => {
  const e = editor('pos', { on: true });
  e.api.setEditing(true);
  e.ids.get('hud-arrange-move').onclick();
  const hint = e.ids.get('hud-arrange-hint');
  const vis = e.ids.get('hud-arrange-vis');
  assert.match(hint.textContent, /shown automatically with race events/i);
  assert.equal(hint.hidden, false, 'hint must be visible on a phone');
  assert.equal(vis.getAttribute('aria-describedby'), 'hud-arrange-hint');
  assert.equal(vis.disabled, true);
});


test('editor holds the MOVE & SIZE preview before hiding settings and releases after restoring them', () => {
  const states = [];
  const e = editor('map', { onPreviewHold: (on, ids) => states.push([on, ids.get('pmsettings').hidden]) });
  e.ids.get('pmsettings').hidden = false;
  e.api.setEditing(true);
  assert.deepEqual(states, [[true, false]]);
  assert.equal(e.ids.get('pmsettings').hidden, true);
  e.api.setEditing(false);
  assert.deepEqual(states, [[true, false], [false, false]]);
});

test('editor: Bring Into View moves an offscreen widget inside safe bounds without resizing', () => {
  const e = editor('map', { on: true, width: 420, height: 180,
    insets: { '--sal': '70px', '--sar': '10px', '--sat': '20px', '--sab': '15px' },
    rect: { left: 900, top: -300, width: 100, height: 40 } });
  e.api.setEditing(true);
  assert.equal(e.writes.length, 0, 'merely opening the editor never recovers a placement');
  const action = e.ids.get('hud-arrange-recover');
  assert.equal(action.textContent, 'Bring into view');
  assert.match(action.getAttribute('aria-label'), /without changing its size/);
  assert.equal(action.getAttribute('aria-describedby'), 'hud-arrange-hint');
  action.onclick();
  const r = e.ids.get('map').getBoundingClientRect();
  assert.ok(r.left >= 74 && r.top >= 24 && r.right <= 406 && r.bottom <= 161, JSON.stringify(r));
  assert.equal(r.width, 100); assert.equal(r.height, 40); assert.equal(e.get('map').s, 100);
  assert.equal(e.ids.get('hud-arrange-hint').textContent, 'Brought into view. Size unchanged.');
  const saved = e.get('map');
  e.api.setEditing(false); e.api.setEditing(true);
  assert.deepEqual(e.get('map'), saved, 'recovery remains in the selected camera/style');
  const count = e.writes.length; action.onclick();
  assert.equal(e.writes.length, count, 'an already recovered widget needs no second write');
});

test("offScreen: lists only pieces with no pixel inside the safe rect; partly visible and empty boxes stay (#14014)", () => {
  const { offScreen } = load();
  const b = { left: 10, top: 10, right: 410, bottom: 170 };
  const rects = [
    { id: "gone-right", l: 500, t: 20, r: 600, b: 60 },
    { id: "gone-up", l: 20, t: -80, r: 120, b: -10 },
    { id: "touching", l: 410, t: 20, r: 480, b: 60 },     // shares only the edge: no area inside
    { id: "partly", l: 380, t: 20, r: 480, b: 60 },
    { id: "inside", l: 20, t: 20, r: 120, b: 60 },
    { id: "empty", l: 900, t: 900, r: 900, b: 940 },
  ];
  assert.deepEqual([...offScreen(rects, b)], ["gone-right", "gone-up", "touching"]);
  assert.deepEqual([...offScreen([], b)], []);
});

test("editor: opening offers Bring Into View for a fully off-screen piece and the offer runs the recovery (#14014)", () => {
  const e = editor('map', { on: true, width: 420, height: 180, rect: { left: 900, top: -300, width: 100, height: 40 } });
  e.api.setEditing(true);
  const offer = e.ids.get('hud-arrange-offscreen');
  assert.equal(offer.hidden, false);
  assert.equal(offer.textContent, 'Bring into view (1)');
  assert.equal(offer.getAttribute('aria-label'), 'Bring into view: 1 HUD item is off screen');
  // It sits in the header row before Cancel/Apply: no new row, and Apply stays the last Tab stop.
  const header = e.ids.get('hud-arrange-header'), kids = [...header.children];
  assert.equal(offer.parentNode, header);
  assert.ok(kids.indexOf(offer) < kids.indexOf(e.ids.get('hud-arrange-cancel')));
  assert.equal(kids.at(-1), e.ids.get('hud-arrange-done'));
  e.ids.get('hud-arrange-move').onclick();
  assert.equal(offer.hidden, true, 'open Tools fills the header row: the offer waits');
  e.ids.get('hud-arrange-move').onclick();
  assert.equal(offer.hidden, false, 'closing Tools offers it again');
  assert.equal(e.writes.length, 0, 'the offer alone never moves a saved placement');
  offer.onclick();
  const r = e.ids.get('map').getBoundingClientRect();
  assert.ok(r.left >= 4 && r.top >= 4 && r.right <= 416 && r.bottom <= 176, JSON.stringify(r));
  assert.equal(r.width, 100); assert.equal(e.get('map').s, 100);
  assert.equal(offer.hidden, true);
  assert.equal(e.ids.get('hud-arrange-hint').textContent, 'Brought 1 item into view. Size unchanged.');
  assert.equal(e.api.selected(), 'map', 'the player\u2019s selection is kept');
  e.ids.get('hud-arrange-undo').onclick();
  assert.equal(e.ids.get('hud-arrange-undo').disabled, true, 'one tap is one Undo step');
  assert.equal(e.ids.get('map').getBoundingClientRect().left, 900, 'Undo puts the saved placement back');
});

test("editor: a partly visible piece gets no offer, and a piece dragged off mid-edit raises none (#14014)", () => {
  const e = editor('map', { on: true, width: 420, height: 180, rect: { left: 380, top: 10, width: 100, height: 40 } });
  e.api.setEditing(true);
  const offer = e.ids.get('hud-arrange-offscreen');
  assert.equal(offer.hidden, true);
  const el = e.ids.get('map');
  el.getBoundingClientRect = () => ({ left: 900, top: 10, right: 1000, bottom: 50, width: 100, height: 40, x: 900, y: 10 });
  e.ids.get('hud-arrange-larger').onclick();
  assert.equal(offer.hidden, true, 'only opening Arrange checks: unrestricted placement stays the player\u2019s choice');
});

test("editor: recoverOffScreen runs the offer's Bring Into View in one pass and leaves the editor closed (#14055)", () => {
  const e = editor('map', { on: true, width: 420, height: 180, rect: { left: 900, top: -300, width: 100, height: 40 } });
  assert.equal(e.api.recoverOffScreen(), 'Brought 1 item into view. Size unchanged.');
  assert.equal(e.api.isEditing(), false);
  const r = e.ids.get('map').getBoundingClientRect();
  assert.ok(r.left >= 4 && r.top >= 4 && r.right <= 416 && r.bottom <= 176, JSON.stringify(r));
  assert.equal(r.width, 100); assert.equal(e.get('map').s, 100);
  assert.equal(e.api.recoverOffScreen(), '', 'nothing off screen: no move, no message');
  e.api.setEditing(true);
  assert.equal(e.api.recoverOffScreen(), '', 'never inside an open Arrange session');
  assert.equal(e.api.isEditing(), true);
});

// #14055: DockLayout.raceStartOffer on a fake #hud; a start is StartLights.tape.arm()'s "apex:race-start" (startRace, red flag).
function raceOffer({ boxes, hudHidden = false }) {
  const nodes = {}, listeners = {}, timers = [], announced = [], recovered = [];
  const el = (id) => ({ id, hidden: false, attrs: {}, style: {}, children: [],
    appendChild(c) { this.children.push(c); return c; },
    setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k] ?? null; }, closest: () => null });
  const hud = nodes.hud = el("hud");
  hud.hidden = hudHidden;
  const pieces = Object.fromEntries(Object.entries(boxes).map(([id, b]) => [id, Object.assign(el(id),
    { getBoundingClientRect: () => ({ left: b[0], top: b[1], right: b[2], bottom: b[3] }) })]));
  const ctx = {
    document: { documentElement: { clientWidth: 400, clientHeight: 200 }, createElement: () => el(""),
      querySelector: sel => pieces[sel.slice(1)] || null },
    window: {}, innerWidth: 400, innerHeight: 200,
    addEventListener: (type, fn) => (listeners[type] ||= []).push(fn), queueMicrotask: fn => fn(),
    HudLayout: { ELEMENTS: Object.keys(boxes).map(id => [id, id, "#" + id]), maxRect: (id, e) => e.getBoundingClientRect(),
      screenBounds: () => ({ left: 0, top: 0, right: 400, bottom: 200 }) },
    setTimeout: (fn) => (timers.push(fn), timers.length), clearTimeout() {},
  };
  vm.createContext(ctx);
  vm.runInContext(DOCK.replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/ui/dock-layout.js") });
  const G = { $: id => nodes[id] || null, announce: (m) => announced.push(m) };
  const offer = ctx.DockLayout.raceStartOffer(G, (ids) => (recovered.push(ids || 1), Promise.resolve("Brought 1 item into view. Size unchanged.")));
  const start = () => { for (const fn of listeners["apex:race-start"] || []) fn(); };
  return { offer, hud, start, timers, announced, recovered };
}

test("race start: a fully off-screen piece raises the Bring Into View chip and its tap runs the recovery (#14055)", async () => {
  const r = raceOffer({ boxes: { sectors: [500, 20, 600, 60], gaps: [380, 20, 480, 60] } });
  assert.equal(r.offer.chip(), null, "no chip before a start");
  r.start();
  const chip = r.offer.chip();
  assert.equal(r.hud.children[0], chip, "the chip lives in #hud");
  assert.equal(chip.hidden, false);
  assert.equal(chip.textContent, "Bring into view (1)", "the partly visible piece is not counted");
  assert.equal(chip.getAttribute("aria-label"), "Bring into view: 1 HUD item is off screen");
  assert.equal(r.recovered.length, 0, "the offer alone never moves a saved placement");
  chip.onclick();
  assert.equal(chip.hidden, true);
  assert.equal(r.recovered.length, 1);
  await new Promise(done => setImmediate(done));
  assert.deepEqual(r.announced, ["Brought 1 item into view. Size unchanged."]);
  r.start();
  assert.equal(chip.hidden, false, "every start (Restart, red flag) offers again while the piece is still off screen");
});

test("on touch with only OVERTAKE off screen, a tap brings it back and the count equals the pieces recovered (#16318)", () => {
  const e = editor("ot", { desktop: false, on: true, width: 420, height: 180, rect: { left: 900, top: -300, width: 100, height: 40 } });
  e.doc.body.classList = { contains: (c) => false };
  const msg = e.api.recoverOffScreen();
  assert.equal(msg, "Brought 1 item into view. Size unchanged.");
  const r = e.ids.get("ot").getBoundingClientRect();
  assert.equal(r.left >= 4 && r.top >= 4 && r.right <= 416 && r.bottom <= 176, true, JSON.stringify(r));
});

test("Bring into view recovers only the counted ids, and the arrange-bar button does not take the click event as the list (#16318)", () => {
  const e = editor("map", { desktop: true, on: ["map", "ot"], width: 420, height: 180,
    rect: { left: 900, top: -300, width: 100, height: 40 },
    movable: { ot: { left: 900, top: 220, width: 80, height: 30 } } });
  e.doc.body.classList = { contains: (c) => c === "desktop" };
  assert.equal(e.api.recoverOffScreen(["map"]), "Brought 1 item into view. Size unchanged.");
  const map = e.ids.get("map").getBoundingClientRect();
  const ot = e.ids.get("ot").getBoundingClientRect();
  assert.equal(map.left >= 4 && map.right <= 416, true, JSON.stringify(map));
  assert.equal(ot.left, 900, "an id the chip did not count stays where it was");
  e.api.setEditing(true);
  const offer = e.ids.get("hud-arrange-offscreen");
  offer.onclick({ type: "click" });
  assert.equal(e.ids.get("ot").getBoundingClientRect().left < 900, true, "the wrap passes ids, not the click event");
});

test("race start: partly visible pieces, a hidden HUD and the timeout leave no chip (#14055)", () => {
  const partly = raceOffer({ boxes: { gaps: [380, 20, 480, 60] } });
  partly.start();
  assert.equal(partly.offer.chip(), null);
  const handover = raceOffer({ hudHidden: true, boxes: { sectors: [500, 20, 600, 60] } });
  handover.start();
  assert.equal(handover.offer.chip(), null, "a start with the race HUD down offers nothing");
  const timed = raceOffer({ boxes: { sectors: [500, 20, 600, 60] } });
  timed.start();
  timed.timers.at(-1)();
  assert.equal(timed.offer.chip().hidden, true, "the offer times out untouched");
});

test('editor: recovery pins oversized leading edges and preserves the requested size', () => {
  const e = editor('map', { on: true, width: 420, height: 180,
    rect: { left: -100, top: 400, width: 800, height: 300 } });
  e.api.setEditing(true); e.ids.get('hud-arrange-larger').onclick();
  const before = e.ids.get('map').getBoundingClientRect();
  e.ids.get('hud-arrange-recover').onclick();
  const r = e.ids.get('map').getBoundingClientRect();
  assert.ok(Math.abs(r.left - 4) < 1e-9); assert.ok(Math.abs(r.top - 4) < 1e-9);
  assert.equal(r.width, before.width); assert.equal(r.height, before.height); assert.equal(e.get('map').s, 110);
  assert.match(e.ids.get('hud-arrange-hint').textContent, /Oversized widget: leading edge/);
});

test('editor: recovery uses the visible viewport and leaves an already visible widget alone', () => {
  const e = editor('map', { on: true, rect: { left: 10, top: 10, width: 80, height: 30 } });
  e.api.setEditing(true); e.ids.get('hud-arrange-recover').onclick();
  assert.equal(e.writes.length, 0); assert.equal(e.get('map').s, 100);
  e.viewport.visualViewport = { offsetLeft: 100, offsetTop: 50, width: 300, height: 200 };
  e.ids.get('hud-arrange-recover').onclick();
  const r = e.ids.get('map').getBoundingClientRect();
  assert.ok(r.left >= 104 && r.top >= 54 && r.right <= 396 && r.bottom <= 246, JSON.stringify(r));
  assert.equal(r.width, 80); assert.equal(r.height, 30);
});

test('editor: recovery explains a hidden widget without changing placement or visibility', () => {
  const e = editor('map', { hidden: true, visibility: 'off' });
  e.api.setEditing(true); e.ids.get('map').hidden = true;
  e.ids.get('hud-arrange-recover').onclick();
  assert.equal(e.writes.length, 0); assert.deepEqual(e.visibilityWrites, []);
  assert.match(e.ids.get('hud-arrange-hint').textContent, /no visible box.*visibility or camera/);
  assert.equal(e.ids.get('hud-arrange-hint').getAttribute('aria-live'), 'polite');
  assert.equal(e.ids.get('map').hidden, true);
});

test('editor: recovery flushes a pending gesture and prevents its queued frame undoing the move', () => {
  const e = editor('map', { on: true });
  e.api.setEditing(true); e.fire('pointerdown'); e.fire('pointermove', { clientX: 2400 });
  e.ids.get('hud-arrange-recover').onclick();
  const saved = e.get('map'), count = e.writes.length;
  e.tick(); e.fire('pointermove', { clientX: 2500 }); e.fire('pointerup'); e.tick();
  assert.deepEqual(e.get('map'), saved); assert.equal(e.writes.length, count);
  const r = e.ids.get('map').getBoundingClientRect();
  assert.ok(r.left >= 4 && r.right <= 996 && r.top >= 4 && r.bottom <= 496, JSON.stringify(r));
});

test("arrange shows factory-relative and painted sizes when they differ", () => {
  const e = editor("tower", { phone: true, on: true });
  e.context("helmet", "standard");
  e.api.setEditing(true);
  assert.equal(e.ids.get("hud-arrange-name").textContent, "142.9% · 100% painted");
});

test('editor: size labels are concise without rounding stored fractional and floors the − step', () => {
  const e = editor('map', { on: true,
    rect: { left: 10, top: 10, width: 100, height: 40 }, manualSize: { width: 150, height: 60 } });
  e.api.setEditing(true); e.fire('pointerdown'); e.fire('pointerup', { clientX: 110 });
  const fractional = e.get('map').s;
  assert.ok(Math.abs(fractional - 200 / 3) < 1e-12);
  assert.equal(e.ids.get('hud-arrange-name').textContent, '66.67%');
  e.ids.get('hud-arrange-element').onchange();
  assert.equal(e.get('map').s, fractional, 'painting the label never rounds the stored size');
  for (let i = 0; i < 40; i++) e.ids.get('hud-arrange-smaller').onclick();
  const tiny = e.get('map').s, count = e.writes.length;
  assert.ok(tiny >= 5, 'the − step floors the size (#7240), got ' + tiny);
  const label = e.ids.get('hud-arrange-name').textContent;
  assert.ok(parseFloat(label) > 0 && label.length <= 12, label);
  e.ids.get('hud-arrange-element').onchange();
  assert.equal(e.get('map').s, tiny); assert.equal(e.writes.length, count);
});

/* #5256: the size readout is the PAINTED size (stored `s` is a `scale` under the band zoom), and the pieces the touch
   buttons carry (OVERTAKE / AERO / BRAKE BIAS) are not offered on touch, where they have no box to arrange. */
test("paintedSize: the stored factor times the zoom it paints under, four digits; no zoom reads the factor", () => {
  const A = load();
  assert.equal(A.paintedSize(63.76, 1.5525), 98.99, "an adopted widget at HUD 155 % paints 98.99 %, not 63.76");
  assert.equal(A.paintedSize(100, 0.99), 99, "an automatic widget under a 0.99 band cap paints 99 %");
  assert.ok(A.paintedSize(1e-9, 1) > 0, "a tiny size never reads 0");
  assert.equal(A.paintedSize(80, undefined), 80);
  assert.equal(A.paintedSize(80, 0), 80);
  assert.deepEqual(plain(A.TOUCH_CARRIED), ["ot", "aero", "bb"]);
});

test("editor: on touch the picker leaves out OVERTAKE / AERO / BRAKE BIAS; desktop keeps them (#5256)", () => {
  for (const desktop of [false, true]) {
    const e = editor("ot");
    e.doc.body.classList = { contains: (c) => desktop && c === "desktop" };
    e.api.setEditing(true);
    const listed = e.ids.get("hud-arrange-element").children.map((o) => o.value);
    assert.equal(listed.includes("ot"), desktop, desktop ? "desktop lists OVERTAKE" : "touch hides OVERTAKE");
    if (!desktop) assert.notEqual(e.api.selected(), "ot", "and never selects it");
    e.api.setEditing(false);
  }
});

test("source: TRACK LIMITS gets sample dots and the race tick leaves ARRANGE's sample LIMITS / DAMAGE boxes up (#5256)", () => {
  assert.match(SRC, /\["limits", \[\[document\.querySelector\("#hud-limits \.limits-dots"\), "[^"]+"\]\]\]/);
  const hud = fs.readFileSync(path.join(ROOT, "js/ui/hud.js"), "utf8");
  assert.match(hud, /else if \(!els\.hudLimits\.hidden && !document\.body\.hasAttribute\("data-hud-arrange"\)\)/);
});

test("movement controls share keyboard offsets, restore a cancelled drag and reset only the selected HUD", () => {
  const e = editor();
  e.api.setEditing(true);
  const button = name => e.ids.get("hud-arrange-" + name);
  assert.equal(button("tools").hidden, true);
  button("move").onclick();
  assert.equal(button("move").getAttribute("aria-expanded"), "true");
  button("left").onclick();
  button("step").onclick();
  button("down").onclick();
  assert.deepEqual(e.get("piece"), {x:-1, y:5, s:100});
  e.fire("pointerdown"); e.fire("pointermove", {clientX:350}); e.tick();
  assert.equal(e.get("piece").x, 24);
  e.fire("pointermove", {clientX:500}); e.fire("pointercancel"); e.tick();
  assert.deepEqual(e.get("piece"), {x:-1, y:5, s:100});
  e.api.setEditing(false);
  e.context("cockpit");
  e.api.setEditing(true);
  button("move").onclick(); button("right").onclick(); button("reset-screen").onclick();
  assert.deepEqual(e.get("piece"), {x:0,y:0,s:100});
  assert.deepEqual(e.get("piece", "chase", "standard"), {x:-1,y:5,s:100});
  e.fire("pointerdown"); e.fire("pointermove", {clientX:300}); e.tick(); e.fire("blur");
  assert.equal(e.ids.get("piece").hasAttribute("data-hl-user"), false, "an interrupted first gesture restores automatic placement");
});

test("HUD Undo restores layout and a partially visible tower; Escape discards pending choices", () => {
  const e = editor("tower", {on:["delta", "speed"]});
  e.api.setEditing(true);
  const button = name => e.ids.get("hud-arrange-" + name);
  button("larger").onclick();
  e.chooseVisibility("off");
  assert.equal(button("vis").value, "off");
  assert.deepEqual(e.visibilityWrites, []);
  button("undo").onclick();
  assert.equal(button("vis").value, "mixed");
  assert.equal(e.get("tower").s, 110);
  e.chooseVisibility("on");
  e.fire("keydown", {key:"Escape"});
  assert.equal(e.stats.saves, 0);
  assert.deepEqual([...e.on], ["delta", "speed"]);
  assert.equal(e.get("tower").s, 100);
});


test("HUD panel metric selection changes only the chosen dimension and keeps tools collapsible", () => {
  const e = editor("rel", {width: 800, height: 400, rect: {left: 20, top: 25, width: 160, height: 40}});
  e.api.setEditing(true);
  const button = name => e.ids.get("hud-arrange-" + name);
  const metric = button("metric");
  assert.equal(button("tools").hidden, true);
  button("move").onclick();
  assert.equal(metric.hidden, false);
  for (const [key, result] of [["width", 21], ["minHeight", 11], ["textSize", 105]]) {
    metric.value = key;
    metric.onchange();
    button("larger").onclick();
    assert.equal(e.get("rel")[key], result);
  }
  assert.deepEqual(e.get("rel"), {x:0, y:0, s:100, width:21, minHeight:11, textSize:105});
  button("move").onclick();
  assert.equal(button("tools").hidden, true);
});

test("selecting an automatic map by tap preserves responsive placement and Undo history", () => {
  const e = editor("map", { manualAnchor: { left: 40, top: 20 } });
  e.api.setEditing(true);
  e.fire("pointerdown"); e.fire("pointermove", { clientX: 101 }); e.fire("pointerup", { clientX: 101 });
  assert.equal(e.writes.length, 0);
  assert.equal(e.ids.get("hud-arrange-undo").disabled, true);
  e.api.setEditing(false);
  assert.equal(e.stats.saves, 0);
  assert.equal(e.ids.get("map").hasAttribute("data-hl-user"), false);
});

test("a HUD drag uses the final release position even when no last move was delivered", () => {
  const e = editor();
  e.api.setEditing(true); e.fire("pointerdown");
  e.fire("pointermove", { clientX: 130 });
  e.fire("pointerup", { clientX: 150 });
  assert.equal(e.get("piece").x, 5);
});

test("selecting the finish card shows its sample and Cancel hides it again", () => {
  const e = editor("finish", { hidden: true, previewFinish(on, ids) { ids.get("finish").hidden = !on; } });
  e.api.setEditing(true);
  const selector = e.ids.get("hud-arrange-element");
  assert.ok(selector.children.some(option => option.value === "finish"));
  assert.equal(e.ids.get("finish").hidden, true);
  selector.value = "finish";
  selector.onchange();
  assert.equal(e.ids.get("finish").hidden, false);
  e.api.setEditing(false, true, false);
  assert.equal(e.ids.get("finish").hidden, true);
});

test("#7240: stepSize floors at 5 and never reaches a vanishing size", () => {
  const A = load();
  let s = 100;
  for (let i = 0; i < 60; i++) s = A.stepSize(s, -1);
  assert.ok(s >= 5, "repeated − stays at or above the floor, got " + s);
  for (const v of [12, 14, 3, 100]) assert.ok(A.stepSize(v, -1) >= Math.min(v, 5), "− from " + v + " stays at or above the floor: " + A.stepSize(v, -1));
  assert.equal("placedOrig" in A, false, "the unused export is gone");
});
test("#7240: every arrange-bar button's accessible name contains its visible text; step has aria-pressed at build", () => {
  const e = editor('map', { on: true, rect: { left: 10, top: 10, width: 100, height: 40 }, manualSize: { width: 150, height: 60 } });
  e.api.setEditing(true);
  const bad = [];
  for (const [id, el] of e.ids) {
    if (!id.startsWith('hud-arrange-') || el.tagName !== 'BUTTON' || /^[−+]$/.test(el.textContent)) continue;
    if (!String(el.getAttribute('aria-label')).toLowerCase().includes(el.textContent.toLowerCase())) bad.push(id);
  }
  assert.deepEqual(bad, []);
  assert.ok(e.ids.get('hud-arrange-reset-screen') && e.ids.get('hud-arrange-reset-screen').tagName === 'BUTTON', 'the check really sees the buttons');
  assert.equal(e.ids.get('hud-arrange-step').getAttribute('aria-pressed'), 'false');
  assert.equal(e.ids.get('hud-arrange-name').getAttribute('aria-live'), 'off');
});
test("HUD sizes take typed values in % or px and fine steps", () => {
  const e = editor("rel", {width: 800, height: 400, rect: {left: 20, top: 25, width: 160, height: 40}});
  e.api.setEditing(true);
  const el = name => e.ids.get("hud-arrange-" + name);
  const choose = (name, value) => { el(name).value = value; el(name).onchange(); };
  el("move").onclick();
  el("type-size").onclick();   // the typed fields and step sit behind TYPE (#12178)
  choose("metric", "width");
  choose("value", "25");
  assert.equal(e.get("rel").width, 25, "a typed % is a share of the screen width");
  choose("value-unit", "px");
  choose("value", "200");
  assert.equal(e.get("rel").width, 31.25, "200 px over the painted 160 px");
  choose("value-unit", "%");
  el("size-step").value = "0.5";   // read on each step
  el("larger").onclick();
  assert.equal(e.get("rel").width, 31.75, "a half-percent step");
  el("size-step").value = "";
  el("larger").onclick();
  assert.equal(e.get("rel").width, 32.75, "Auto keeps the shipped 1 % step");
  el("undo").onclick();
  assert.equal(e.get("rel").width, 31.75);
});

test("#7240: a no-op size step adds no undo entry", () => {
  const e = editor('map', { on: true,
    rect: { left: 10, top: 10, width: 100, height: 40 }, manualSize: { width: 150, height: 60 } });
  e.api.setEditing(true); e.fire('pointerdown'); e.fire('pointerup', { clientX: 110 });
  for (let i = 0; i < 40; i++) e.ids.get('hud-arrange-smaller').onclick();
  assert.equal(e.get('map').s, 5);
  for (let i = 0; i < 5; i++) e.ids.get('hud-arrange-smaller').onclick();   // changes nothing
  e.ids.get('hud-arrange-undo').onclick();
  assert.ok(e.get('map').s > 5, 'one undo steps back over the last REAL change, not a duplicate: ' + e.get('map').s);
});

test("#11315 H10: a right or middle mouse press starts no drag", () => {
  const e = editor(); e.api.setEditing(true);
  const x0 = e.get("piece")?.x;
  for (const button of [2, 1]) {
    e.fire("pointerdown", { pointerType: "mouse", button }); e.fire("pointermove", { pointerType: "mouse", clientX: 200 }); e.tick();
    e.fire("pointerup", { pointerType: "mouse", clientX: 200 });
  }
  assert.equal(e.get("piece")?.x, x0, "the piece did not move");
  assert.equal(e.writes.length, 0);
  assert.equal(e.ids.get("hud-arrange-undo").disabled, true);
  e.fire("pointerdown", { pointerType: "mouse", button: 0 }); e.fire("pointermove", { pointerType: "mouse", clientX: 200 }); e.tick();
  assert.notEqual(e.get("piece").x, x0, "the primary button still drags");
});

test("#11315 H10: a right press on a dock control while arranging is still swallowed", () => {
  const e = editor(); e.api.setEditing(true);
  const control = { id: "throttle" };
  e.ids.set("hud-dock", { contains: (n) => n === control });
  let prevented = 0, stopped = 0;
  e.fire("pointerdown", { pointerType: "mouse", button: 2, target: control,
    preventDefault() { prevented++; }, stopImmediatePropagation() { stopped++; } });
  assert.equal(prevented, 1); assert.equal(stopped, 1);
  assert.equal(e.ids.get("hud-arrange-undo").disabled, true);
});

test("#11315 H11: a pinch hand-off keeps its undo entry when the last finger lifts", () => {
  const e = editor(); e.api.setEditing(true);
  e.fire("pointerdown"); e.fire("pointermove", { clientX: 200 }); e.tick(); e.fire("pointerup", { clientX: 200 });
  const placed = e.get("piece").x;
  e.fire("pointerdown"); e.fire("pointerdown", { pointerId: 2, clientX: 300 });
  e.fire("pointermove", { pointerId: 2, clientX: 400 }); e.tick();
  e.fire("pointerup", { pointerId: 2, clientX: 400 });
  assert.equal(e.ids.get("hud-arrange-undo").disabled, false, "the pinch resize is a real edit");
  e.fire("pointerup", { clientX: 100 });
  e.ids.get("hud-arrange-undo").onclick(); e.ids.get("hud-arrange-undo").onclick();
  assert.equal(e.ids.get("hud-arrange-undo").disabled, true);
  assert.notEqual(e.get("piece").x, placed, "two Undos walk back pinch and first drag");
});

test("#11315 H11: a drag out and back leaves no undo entry", () => {
  const e = editor(); e.api.setEditing(true);
  e.fire("pointerdown"); e.fire("pointermove", { clientX: 200 }); e.tick(); e.fire("pointerup", { clientX: 200 });
  const placed = e.get("piece").x;
  e.fire("pointerdown"); e.fire("pointermove", { clientX: 250 }); e.tick();
  e.fire("pointermove", { clientX: 100 }); e.tick(); e.fire("pointerup", { clientX: 100 });
  assert.equal(e.get("piece").x, placed, "the piece is back where the drag started");
  e.ids.get("hud-arrange-undo").onclick();
  assert.equal(e.ids.get("hud-arrange-undo").disabled, true, "one Undo reverts the one real drag; the out-and-back left no entry");
});

test("#11315 H9: losing capture to a leaf removed mid-drag keeps the layout moved", () => {
  const e = editor(); e.api.setEditing(true);
  e.fire("pointerdown"); e.fire("pointermove", { clientX: 200 }); e.tick();
  const moved = e.get("piece").x;
  e.fire("lostpointercapture", { target: { isConnected: false } });
  assert.equal(e.get("piece").x, moved);
  e.fire("pointermove", { clientX: 250 }); e.tick(); e.fire("pointerup", { clientX: 250 });
  assert.notEqual(e.get("piece").x, moved, "the drag goes on after the leaf left");
  assert.equal(e.ids.get("hud-arrange-undo").disabled, false);
  const settled = e.get("piece").x;
  e.fire("pointerdown"); e.fire("pointermove", { clientX: 300 }); e.tick();
  assert.notEqual(e.get("piece").x, settled);
  e.fire("lostpointercapture");
  assert.equal(e.get("piece").x, settled, "a connected capture loss still cancels the drag");
});

test("#11316 H8: Copy panel size from a bank with no width clears the destination's custom width", () => {
  const rel = (extra) => ({ rel: { x: 0, y: 0, s: 100, ...extra } });
  const preferences = { hudLayout: { v: 4, broadcast: { other: {} }, byIsland: {
    left: { broadcast: { other: rel({ width: 40, minHeight: 12, textSize: 120 }) } },
    right: { broadcast: { other: rel({ s: 120 }) } },
  } } };
  const e = editor("rel", { island: "left", preferences, realSet: true, rect: { left: 20, top: 25, width: 160, height: 40 } });
  e.context("other", "broadcast");
  e.api.setEditing(true); e.ids.get("hud-arrange-move").onclick(); e.chooseTool("presets");
  const copy = e.ids.get("hud-arrange-copy-format");
  assert.equal(copy.hidden, false, "the other bank has a REL entry to copy");
  copy.onclick();
  e.ids.get("hud-arrange-done").onclick();
  const now = plain(preferences.hudLayout.byIsland.left.broadcast.other.rel);
  assert.equal(now.s, 120, "the size is copied");
  for (const key of ["width", "minHeight", "textSize"]) assert.equal(key in now, false, key + " is cleared, matching the source bank");
});

test("#11316 H12: size(+1) on a card metric with the element absent throws nothing and leaves Undo alone", () => {
  const e = editor("rel", { width: 800, height: 400, rect: { left: 20, top: 25, width: 160, height: 40 } });
  e.api.setEditing(true);
  const button = name => e.ids.get("hud-arrange-" + name);
  button("move").onclick();
  const metric = button("metric");
  metric.value = "width"; metric.onchange();
  const undoBefore = button("undo").disabled, writes = e.writes.length;
  e.ids.delete("rel");
  assert.doesNotThrow(() => button("larger").onclick());
  assert.equal(button("undo").disabled, undoBefore, "no Undo entry for an edit that could not happen");
  assert.equal(e.writes.length, writes, "nothing written");
});

test('editor: Show in is drafted with the layout, undone with it and saved only on DONE', () => {
  const e = editor('gaps', { showIn: { gaps: 'all' } });
  e.api.setEditing(true);
  const pick = e.ids.get('hud-arrange-show-in');
  assert.ok(pick, 'the Show in picker is built');
  assert.equal(pick.hidden, false);
  assert.equal(pick.value, 'all');
  assert.deepEqual(pick.children.map(o => o.value), ['all', 'race', 'no-tt', 'tt']);
  assert.equal(pick.getAttribute('aria-label'), 'Show Piece in these game modes', 'the label names the piece (the harness labels it Piece)');
  pick.value = 'no-tt'; pick.onchange();
  assert.deepEqual(e.showInWrites, [], 'nothing is saved while drafting');
  e.ids.get('hud-arrange-undo').onclick();
  assert.equal(pick.value, 'all', 'undo restores the drafted choice');
  pick.value = 'race'; pick.onchange();
  e.ids.get('hud-arrange-done').onclick();
  assert.deepEqual(e.showInWrites, [['gaps', 'race']]);
  const cancelled = editor('gaps', { showIn: { gaps: 'all' } });
  cancelled.api.setEditing(true);
  const p2 = cancelled.ids.get('hud-arrange-show-in');
  p2.value = 'tt'; p2.onchange();
  cancelled.api.setEditing(false, true, false);
  assert.deepEqual(cancelled.showInWrites, [], 'a cancelled draft saves nothing');
  const event = editor('flag', { showIn: {} });
  event.api.setEditing(true);
  assert.equal(event.ids.get('hud-arrange-show-in').hidden, true, 'event-driven pieces offer no Show in');
});

// #14131 H6: hud-arrange re-fits the HUD after an edit (after()) and on leaving the editor
// (setEditing(false)); dock-layout and hud-layout count theirs, these were uncounted.
test("editor: a drag end and leaving ARRANGE each re-fit the HUD through GameHud.invalidateFit", () => {
  let fits = 0;
  const e = editor("piece", { gameHud: { invalidateFit() { fits++; } } });
  e.api.setEditing(true);
  e.fire("pointerdown"); e.fire("pointermove", { clientX: 150 }); e.tick();
  const beforeUp = fits;
  e.fire("pointerup");
  assert.equal(fits, beforeUp + 1, "the drag end re-fits once (after())");
  const beforeExit = fits;
  e.api.setEditing(false);
  assert.equal(fits, beforeExit + 1, "leaving ARRANGE re-fits once (setEditing(false))");
});

test("#14985 m3: the ARRANGE kept-layout notice stays visible after arrange mode closes", () => {
  const future = { v: 5, standard: { other: { map: { x: 3, y: 0, s: 100 } } } };
  const stored = { hudLayout: future };
  const dom = makeDom();
  const rect = { left: 10, top: 10, right: 50, bottom: 40, width: 40, height: 30 };
  for (const id of ["minimap", "hud", "pm-hud-arrange"]) {
    const el = dom.byId(id);
    el._rect = rect;
    el.getClientRects = () => [rect];
  }
  const help = dom.byId("pm-hud-arrange-help");
  help.className = "adv-help";
  help.textContent = "Drag panels into place or use Tools to resize, align or preview them. Red outlines mark overlaps.";
  let hideNotice = null;
  const ctx = {
    document: dom.document, window: null, innerWidth: 852, innerHeight: 393,
    GameStore: { store: { get: (k, d) => (k in stored ? stored[k] : d), set: (k, v) => { stored[k] = v; return true; } } },
    Log: { info() {}, warn() {}, debug() {}, enabled() { return false; } },
    M4: { clamp: (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v) },
    requestAnimationFrame: (fn) => { fn(); return 1; }, cancelAnimationFrame() {},
    MutationObserver: class { observe() {} disconnect() {} },
    addEventListener() {}, removeEventListener() {},
    setTimeout: (fn, ms) => { if (ms === 8000) hideNotice = fn; return 1; }, clearTimeout() {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  loadDom(ctx);
  loadUiShape(ctx);
  vm.runInContext("(function (window) {\n" + ROW + "\n}).call(this, this);", ctx, { filename: absSrc("js/ui/setting-row.js") });
  vm.runInContext((PACK + "\n" + POLICY).replace(/^const\b/gm, "var") + "; this.HudLayout = HudLayout;", ctx, { filename: absSrc("js/ui/hud-layout.js") });
  vm.runInContext(ARRANGE_NUMBER, ctx, { filename: absSrc("js/ui/arrange-number.js") });
  vm.runInContext(SRC.replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/ui/hud-arrange.js") });
  const api = ctx.HudArrange.create({ $: (id) => dom.document.getElementById(id) });
  api.setEditing(true);
  ctx.HudLayout.set("map", { x: 9 }, "other", "standard", true);
  api.setEditing(false);
  const bar = dom.document.getElementById("hud-arrange-bar");
  assert.equal(bar.hidden, true, "closing arrange hides the toolbar");
  assert.equal(help.hidden, false, "the door help stays visible after Apply");
  assert.equal(help.textContent, "The HUD layout was saved by a newer version and is kept.");
  assert.equal(help.dataset.help, "keep", "HELP TEXT: HIDE keeps the kept-layout notice");
  assert.equal(stored.hudLayout, future, "the newer blob stays in the store");
  hideNotice();
  assert.equal(help.textContent, "Drag panels into place or use Tools to resize, align or preview them. Red outlines mark overlaps.");
  assert.equal(help.getAttribute("role"), null, "the door help drops role=status after the notice clears");
});
