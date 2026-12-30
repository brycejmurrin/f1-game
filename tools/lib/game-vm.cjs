#!/usr/bin/env node
// @doc Boots js/game.js + `__apex` in a Node VM (renderer/DOM stubbed); `createGame({track})` drives physics, no browser.
// game-vm.cjs — boot the REAL js/game.js headless in a Node VM.
//
// The sibling of track-build-vm.cjs one level up: where that harness loads the
// track ENGINE (manifest TRACK_VM) with GLX stubbed, this one loads the FULL
// manifest order through js/game.js, plus the LAZY_AGENT surface (agentview*,
// apex.js) that game.js injects at boot, so the driving model — updateCar,
// collisions, race flow — and the `__apex` JSON hooks (race/go/step/reset/
// physState/obs/act/jump/cars/setInput) run with no browser at all.
//
// What is stubbed (every one a browser API the boot touches; see STUBS below):
//   document / window / elements   inert DOM: getElementById returns a stub
//                                  element for any id; canvas.getContext("2d")
//                                  is a no-op 2D context, "webgl2" is null
//   <script> injection             document.head.appendChild(script) runs the
//                                  file in the VM (loadBackendScripts, scenery,
//                                  LAZY_AGENT, js/net, light-presets)
//   localStorage / sessionStorage  Map-backed
//   requestAnimationFrame          captured, never pumped (tests drive
//                                  __apex.step, which calls update() directly)
//   setTimeout / setInterval       queued; flushTimers() fires them by hand
//   AudioContext                   absent — GameAudio degrades to silent
//   fetch                          rejects like an offline browser
//   Image / FileReader             never fire onload
//   navigator / location / screen  desktop, non-touch, localhost
//   matchMedia / *Observer         inert, but MutationObserver delivers
//                                  `hidden` and `open` attribute records
//   GLX                            the renderer is NOT loaded: a stub records
//                                  createMesh counts and no-ops every draw
//
// Usage (API):
//   const { createGame } = require("./game-vm.cjs");
//   const g = await createGame({ track: "monza" });
//   g.apex.setInput({ throttle: true }); g.step(60); g.apex.physState();
//   await g.settleAsync(() => assetsReady()); // async work only; no frames
//   const ready = await g.stepUntil(() => clock() > 0, { maxSteps: 120 });
//   if (!ready.ok) throw new Error(`clock stalled after ${ready.steps} frames`);
// Usage (CLI):
//   node tools/lib/game-vm.cjs [trackId]      # boot, race, 60 throttle steps, JSON
//
// No browser, no GPU. Measured boot (this container, loadavg ~4): ~1.5 s to
// __apex, ~2.5 s more to a built monza.

"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { spawnSync } = require("child_process");
const { performance } = require("perf_hooks");
const { runScriptCached } = require("./vm-script-cache.cjs");

const ROOT = path.resolve(__dirname, "../..");
const MANIFEST = require("../manifest.cjs");
const { BUILT_PATHS } = require("./generated-paths.mjs");

// The WebGL2 renderer is deferred; the VM's GLX stub preserves eval-time
// consumers without creating a GPU context. Keep the SKIP defensive for
// callers that may load the manifest's deferred group into this harness.
const SKIP = new Set([MANIFEST.PATHS.GLX]);

const noop = () => {};

// ECMAScript globals the game reads in hot code; aliased as script-scope
// lexicals in each context (see createGame). Only names this Node has.
const VM_INTRINSICS = ["Math", "Number", "Object", "Array", "String", "Boolean", "Symbol", "JSON", "Reflect",
  "Map", "Set", "WeakMap", "WeakSet", "Date", "Promise", "Error", "TypeError", "RangeError",
  "ArrayBuffer", "DataView", "Float32Array", "Float64Array", "Int8Array", "Int16Array", "Int32Array",
  "Uint8Array", "Uint8ClampedArray", "Uint16Array", "Uint32Array",
  "isFinite", "isNaN", "parseFloat", "parseInt"].filter((n) => typeof globalThis[n] !== "undefined");

// The GLX stub's frustum: six planes that pass everything (p·x + 1e9 ≥ -r for
// any point the game draws). Written into the caller's pool when one is given.
const OPEN_PLANES = Array.from({ length: 6 }, () => new Float32Array(4));
function fillOpenPlanes(out) {
  for (let i = 0; i < 6; i++) {
    const p = out[i] || (out[i] = new Float32Array(4));
    p[0] = 0; p[1] = 0; p[2] = 0; p[3] = 1e9;
  }
  return out;
}

// ---------------------------------------------------------------------------
// DOM stubs
// ---------------------------------------------------------------------------

function makeClassList(el) {
  const set = new Set();
  return {
    add: (...c) => { c.forEach((x) => set.add(x)); el.className = [...set].join(" "); },
    remove: (...c) => { c.forEach((x) => set.delete(x)); el.className = [...set].join(" "); },
    toggle: (c, force) => {
      const on = force === undefined ? !set.has(c) : !!force;
      if (on) set.add(c); else set.delete(c);
      el.className = [...set].join(" ");
      return on;
    },
    contains: (c) => set.has(c),
    replace: (a, b) => { if (set.delete(a)) set.add(b); },
    get length() { return set.size; },
    item: (i) => [...set][i] || null,
    forEach: (fn) => set.forEach(fn),
    [Symbol.iterator]: () => set[Symbol.iterator](),
    toString: () => [...set].join(" "),
  };
}

function makeStyle() {
  const decl = {};
  return new Proxy(decl, {
    get(t, k) {
      if (k === "setProperty") return (n, v) => { t[n] = String(v); };
      if (k === "getPropertyValue") return (n) => (t[n] !== undefined ? t[n] : "");
      if (k === "removeProperty") return (n) => { delete t[n]; };
      if (k === "cssText") return "";
      return t[k] !== undefined ? t[k] : "";
    },
    set(t, k, v) { t[k] = v; return true; },
  });
}

function make2d(canvas) {
  const target = {
    canvas,
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(Math.max(0, w * h * 4)), width: w, height: h }),
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(Math.max(0, (w.width || w) * (w.height || h) * 4)), width: w.width || w, height: w.height || h }),
    measureText: (s) => ({ width: String(s || "").length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    createConicGradient: () => ({ addColorStop: noop }),
    createPattern: () => ({ setTransform: noop }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    isPointInPath: () => false,
    getLineDash: () => [],
  };
  return new Proxy(target, {
    get(t, k) {
      if (k in t) return t[k];
      if (typeof k === "symbol") return undefined;
      return noop;               // fillRect, drawImage, save, restore, …
    },
    set(t, k, v) { t[k] = v; return true; },
  });
}

function makeListeners() {
  const map = new Map();
  return {
    add: (type, fn) => { if (!map.has(type)) map.set(type, new Set()); map.get(type).add(fn); },
    remove: (type, fn) => { const s = map.get(type); if (s) s.delete(fn); },
    fire: (target, ev) => {
      const s = map.get(ev.type);
      if (!s) return;
      for (const fn of [...s]) { if (typeof fn === "function") fn.call(target, ev); else if (fn && fn.handleEvent) fn.handleEvent(ev); }
    },
  };
}

// The shell's ids and which of them carry `hidden` (#6555 A7). A stub used to read
// `hidden: false` for every id, so UiLayers.top() named some closed screen
// (#trackdesigner) over #overlay and the LEARN door's titleReady() refused. Read once.
let shellIds = null;
function shellHidden() {
  if (shellIds) return shellIds;
  shellIds = new Map();
  let html = "";
  try { html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8"); } catch (_) { return shellIds; }
  // A start tag, quoted values skipped whole (a `>` or the word "hidden" inside one is not markup).
  const TAG = /<[a-zA-Z][\w-]*(?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*\s*\/?>/g;
  for (const [tag] of html.matchAll(TAG)) {
    const id = /\sid\s*=\s*"([^"]+)"/.exec(tag);
    if (!id || shellIds.has(id[1])) continue;
    shellIds.set(id[1], /\shidden(?=[\s>=/])/.test(tag.replace(/"[^"]*"|'[^']*'/g, '""')));
  }
  return shellIds;
}

// Attribute records for the stub MutationObserver (#6555 A7): `hidden` only, the
// attribute every layer observer in js/ui/ filters on. Inert, UiLayers.top()'s
// 250 ms memo outlived a layer opening, and LEARN's own messages read the title
// as top. Delivered in a microtask as a browser does; takeRecords() drains.
function makeMutationHub(record) {
  const observers = new Map();     // observer -> { targets: Map(el -> opts), records: [], queued }
  const watchers = new WeakMap();  // el -> Set(observer)
  const entry = (mo) => { if (!observers.has(mo)) observers.set(mo, { targets: new Map(), records: [], queued: false }); return observers.get(mo); };
  return {
    observe(mo, el, o) {
      if (!el || typeof el !== "object") return;
      entry(mo).targets.set(el, o || {});
      if (!watchers.has(el)) watchers.set(el, new Set());
      watchers.get(el).add(mo);
    },
    disconnect(mo) {
      const st = observers.get(mo);
      if (!st) return;
      for (const el of st.targets.keys()) { const w = watchers.get(el); if (w) w.delete(mo); }
      observers.delete(mo);
    },
    take(mo) { const st = observers.get(mo); return st ? st.records.splice(0) : []; },
    notify(target, attr, oldValue) {
      const told = new Set();
      for (let n = target; n; n = n.parentNode) {
        const w = watchers.get(n);
        if (!w) continue;
        for (const mo of w) {
          if (told.has(mo)) continue;
          const st = observers.get(mo), o = st && st.targets.get(n);
          if (!o || (n !== target && !o.subtree) || !(o.attributes || o.attributeFilter)) continue;
          if (o.attributeFilter && !o.attributeFilter.includes(attr)) continue;
          told.add(mo);
          st.records.push({ type: "attributes", target, attributeName: attr, oldValue: o.attributeOldValue ? oldValue : null,
            addedNodes: [], removedNodes: [] });
          if (st.queued) continue;
          st.queued = true;
          queueMicrotask(() => {
            st.queued = false;
            const rs = st.records.splice(0);
            if (!rs.length || !observers.has(mo)) return;
            try { mo.cb(rs, mo); } catch (e) { record.rejections.push("MutationObserver: " + String(e && e.message || e)); }
          });
        }
      }
    },
  };
}

function createDom(sandbox, runScriptFile, mutations) {
  const byId = new Map();
  const shell = shellHidden();
  const rect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });

  // One shared prototype per DOM (#6559 S1): a boot makes ~2,900 stub elements,
  // and each used to carry ~75 fresh closures, a style Proxy, a classList and a
  // listener map. Methods and scalar defaults now live here; a write still lands
  // on the element itself, so reads and writes behave as before. style,
  // classList and the listener map are built on first use.
  const ELEMENT = {
    nodeType: 1, disabled: false, open: false, checked: false, selected: false,
    value: "", className: "", title: "", href: "",
    src: "", type: "", name: "", placeholder: "", tabIndex: -1, inert: false, draggable: false,
    parentNode: null, parentElement: null, firstChild: null, lastChild: null,
    nextSibling: null, previousSibling: null, firstElementChild: null, lastElementChild: null,
    nextElementSibling: null, previousElementSibling: null,
    offsetWidth: 0, offsetHeight: 0, offsetTop: 0, offsetLeft: 0, offsetParent: null,
    clientWidth: 0, clientHeight: 0,
    clientLeft: 0, clientTop: 0, scrollTop: 0, scrollLeft: 0, scrollHeight: 0, scrollWidth: 0,
    width: 300, height: 150,
    naturalWidth: 0, naturalHeight: 0, complete: false, readyState: 0, duration: 0, volume: 1,
    currentTime: 0, paused: true, muted: false, loop: false, isConnected: true,
    get style() { const s = makeStyle(); own(this, "style", s); return s; },
    set style(v) { own(this, "style", v); },
    // getElementById finds what js/ built (LearnDoor's #learn dialog): an id write
    // claims a FREE id and appendChild claims it outright (the stub has no
    // document tree), so a created, never-attached element never shadows a stub.
    get id() { return this._id || ""; },
    set id(v) { hide(this, "_id", String(v == null ? "" : v)); if (this._id && !byId.has(this._id)) byId.set(this._id, this); },
    // `hidden` reflects its attribute and tells the observers (makeMutationHub).
    get hidden() { return !!this._hid; },
    set hidden(v) {
      v = !!v;
      if (v === !!this._hid) return;
      hide(this, "_hid", v);
      if (v) this.attributes.hidden = ""; else delete this.attributes.hidden;
      mutations.notify(this, "hidden", v ? null : "");
    },
    get classList() { const c = makeClassList(this); own(this, "classList", c); return c; },
    set classList(v) { own(this, "classList", v); },
    // A text/markup write REPLACES the children, as in a real DOM: kept, every UI
    // rebuild accumulated nodes and a heap census read ~6 MB per garage cycle of
    // growth that does not exist.
    get textContent() { return this._text.textContent; },
    set textContent(x) { this._setText("textContent", x); },
    get innerHTML() { return this._text.innerHTML; },
    set innerHTML(x) { this._setText("innerHTML", x); },
    get innerText() { return this._text.innerText; },
    set innerText(x) { this._setText("innerText", x); },
    _text: { textContent: "", innerHTML: "", innerText: "" },
    _setText(k, x) {
      if (!Object.prototype.hasOwnProperty.call(this, "_text")) hide(this, "_text", { textContent: "", innerHTML: "", innerText: "" });
      this._text[k] = String(x == null ? "" : x); this.children.length = 0; this.childNodes.length = 0;
    },
    addEventListener(t, fn) { if (!this._ls) hide(this, "_ls", makeListeners()); this._ls.add(t, fn); },
    removeEventListener(t, fn) { if (this._ls) this._ls.remove(t, fn); },
    dispatchEvent(ev) { if (ev && !ev.target) ev.target = this; if (this._ls) this._ls.fire(this, ev); const h = this["on" + (ev && ev.type)]; if (typeof h === "function") h.call(this, ev); return true; },
    querySelector() { return makeElement("div"); },
    querySelectorAll() { return []; },
    getElementsByClassName() { return []; },
    getElementsByTagName() { return []; },
    closest() { return makeElement("div"); },
    matches() { return false; },
    contains(n) { return n === this; },
    appendChild(c) {
      if (c && c.nodeType === 1) { this.children.push(c); c.parentNode = c.parentElement = this; if (c._id) byId.set(c._id, c); }
      this.childNodes.push(c);
      if (c && c.tagName === "SCRIPT" && c.src) runScriptFile(c);
      return c;
    },
    append(...cs) { cs.forEach((c) => { if (c && typeof c === "object") this.appendChild(c); }); },
    prepend(...cs) { this.append(...cs); },
    insertBefore(c) { return this.appendChild(c); },
    insertAdjacentElement(_, c) { return this.appendChild(c); },
    insertAdjacentHTML: noop, insertAdjacentText: noop,
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); const j = this.childNodes.indexOf(c); if (j >= 0) this.childNodes.splice(j, 1); return c; },
    replaceChildren(...cs) { this.children.length = 0; this.childNodes.length = 0; this.append(...cs); },
    replaceChild(n, o) { this.removeChild(o); return this.appendChild(n); },
    replaceWith: noop,
    remove() { if (this.parentNode) this.parentNode.removeChild(this); },
    cloneNode() { return makeElement(this.localName); },
    setAttribute(k, v) { this.attributes[k] = String(v); if (k === "id") this.id = v; else if (k === "hidden") this.hidden = true; },
    getAttribute(k) { return k in this.attributes ? this.attributes[k] : null; },
    hasAttribute(k) { return k in this.attributes; },
    removeAttribute(k) { delete this.attributes[k]; if (k === "hidden") this.hidden = false; },
    toggleAttribute(k, f) { const on = f === undefined ? !(k in this.attributes) : !!f; if (k === "hidden") this.hidden = on; else if (on) this.attributes[k] = ""; else delete this.attributes[k]; return on; },
    focus: noop, blur: noop, select: noop,
    click() { return this.dispatchEvent({ type: "click" }); },
    scrollIntoView: noop, scrollTo: noop, scrollBy: noop,
    getBoundingClientRect: rect, getClientRects: () => [],
    requestFullscreen: () => Promise.reject(new Error("fullscreen unavailable")),
    requestPointerLock: noop, setPointerCapture: noop, releasePointerCapture: noop,
    hasPointerCapture: () => false,
    showModal() { this._open(true); }, show() { this._open(true); }, close() { this._open(false); },
    // A dialog's `open` attribute, as UiLayers' openObs sees it in a browser (makeMutationHub).
    _open(v) {
      if (this.open === v) return;
      this.open = v;
      if (v) this.attributes.open = ""; else delete this.attributes.open;
      mutations.notify(this, "open", v ? null : "");
    },
    animate: () => ({ cancel: noop, finish: noop, play: noop, pause: noop, finished: Promise.resolve(), onfinish: null }),
    getAnimations: () => [],
    play: () => Promise.resolve(), pause: noop, load: noop, canPlayType: () => "",
    captureStream: () => ({ getTracks: () => [] }),
  };
  function own(el, k, v) { Object.defineProperty(el, k, { value: v, writable: true, enumerable: true, configurable: true }); }
  function hide(el, k, v) { Object.defineProperty(el, k, { value: v, writable: true, enumerable: false, configurable: true }); }
  const CANVAS = Object.assign(Object.create(ELEMENT), {
    clientWidth: 1280, clientHeight: 720, width: 1280, height: 720,
    getContext(kind) { return kind === "2d" ? make2d(this) : null; },
    toDataURL: () => "data:,",
    toBlob: (cb) => { if (cb) cb(null); },
    transferControlToOffscreen: () => { throw new Error("no offscreen canvas"); },
  });

  function makeElement(tag, id) {
    tag = String(tag || "div").toLowerCase();
    const el = Object.create(tag === "canvas" ? CANVAS : ELEMENT);
    el.tagName = el.nodeName = tag.toUpperCase();
    el.localName = tag;
    if (id) el.id = id;
    el.dataset = {}; el.children = []; el.childNodes = []; el.attributes = []; el.files = [];
    if (tag === "template") el.content = makeElement("div");
    return el;
  }

  const documentElement = makeElement("html");
  const head = makeElement("head");
  const body = makeElement("body");
  documentElement.children.push(head, body);
  head.parentNode = head.parentElement = body.parentNode = body.parentElement = documentElement;   // a subtree observer on <html> sees the page
  const docLs = makeListeners();
  const document = {
    nodeType: 9, documentElement, head, body, defaultView: sandbox,
    hidden: false, visibilityState: "visible", readyState: "complete", title: "Apex 26",
    cookie: "", referrer: "", URL: "http://localhost:3456/", domain: "localhost",
    activeElement: body, fullscreenElement: null, pointerLockElement: null, currentScript: null,
    scrollingElement: documentElement, styleSheets: [], fonts: { ready: Promise.resolve(), status: "loaded", load: () => Promise.resolve([]), check: () => true, add: noop, addEventListener: noop },
    // Any id still gets a stub; it is hidden as the shell has it, and an id the
    // shell lacks (a lazily-built layer such as #thumb-trainer) reads hidden,
    // the closest stand-in for the null a browser returns.
    getElementById: (id) => {
      if (!byId.has(id)) {
        const el = makeElement(id === "game" || id === "minimap" ? "canvas" : "div", id);
        if (!shell.has(id) || shell.get(id)) el.hidden = true;
        byId.set(id, el);
      }
      return byId.get(id);
    },
    createElement: (tag) => makeElement(tag),
    createElementNS: (_, tag) => makeElement(tag),
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t), nodeValue: String(t), data: String(t) }),
    createDocumentFragment: () => makeElement("fragment"),
    createEvent: () => ({ initEvent: noop, initCustomEvent: noop, preventDefault: noop }),
    querySelector: () => makeElement("div"),
    querySelectorAll: () => [],
    getElementsByTagName: () => [],
    getElementsByClassName: () => [],
    elementFromPoint: () => null,
    hasFocus: () => true,
    contains: () => true,
    exitFullscreen: () => Promise.resolve(),
    exitPointerLock: noop,
    addEventListener: (t, fn) => docLs.add(t, fn),
    removeEventListener: (t, fn) => docLs.remove(t, fn),
    dispatchEvent: (ev) => { docLs.fire(document, ev); return true; },
    _fire: (ev) => docLs.fire(document, ev),
  };
  return { document, makeElement, byId };
}

// ---------------------------------------------------------------------------
// Storage / timers / misc browser globals
// ---------------------------------------------------------------------------

function makeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(String(k)) ? m.get(String(k)) : null),
    setItem: (k, v) => { m.set(String(k), String(v)); },
    removeItem: (k) => { m.delete(String(k)); },
    clear: () => m.clear(),
    key: (i) => [...m.keys()][i] || null,
    get length() { return m.size; },
    _map: m,
  };
}

function makeTimers() {
  let seq = 1;
  const pending = new Map();   // id -> { fn, args, at, every }
  const now = () => performance.now();
  const api = {
    setTimeout: (fn, ms, ...args) => { const id = seq++; pending.set(id, { fn, args, at: now() + (+ms || 0), every: 0 }); return id; },
    setInterval: (fn, ms, ...args) => { const id = seq++; pending.set(id, { fn, args, at: now() + (+ms || 0), every: Math.max(1, +ms || 0) }); return id; },
    clearTimeout: (id) => { pending.delete(id); },
    clearInterval: (id) => { pending.delete(id); },
    // Fire every queued timer (due or not, in due order); intervals fire once
    // and re-arm. Returns how many ran. Nothing fires unless this is called.
    flush: (onlyDue) => {
      const t = now();
      const due = [...pending.entries()].filter(([, r]) => !onlyDue || r.at <= t).sort((a, b) => a[1].at - b[1].at);
      let n = 0;
      for (const [id, r] of due) {
        if (!pending.has(id)) continue;
        if (r.every) r.at = t + r.every; else pending.delete(id);
        if (typeof r.fn === "function") r.fn(...r.args);
        n++;
      }
      return n;
    },
    pending: () => pending.size,
    // Opt-in fingerprint for determinism bisect (#2963): id/at/every only — no fn.
    snapshot: () => [...pending.entries()]
      .map(([id, r]) => ({ id, at: +r.at, every: +r.every || 0 }))
      .sort((a, b) => a.id - b.id),
    clear: () => pending.clear(),
  };
  return api;
}

/**
 * Per-step state for an opt-in determinism trace (#2963). Zero cost when unused.
 * Covers player pose/speed, field pose/speed, sim RNG seed+stream, and timers.
 */
function captureStepState(handle, step) {
  const G = handle && handle.G;
  const apex = handle && handle.apex;
  const phys = (apex && typeof apex.physState === "function" && apex.physState()) || {};
  const player = {
    s: numOrNull(phys.s),
    x: numOrNull(phys.x),
    speed: numOrNull(phys.speed),
    px: numOrNull(phys.px),
    pz: numOrNull(phys.pz),
    head: numOrNull(phys.head),
  };
  const cars = (G && Array.isArray(G.cars)) ? G.cars : [];
  const field = cars.map((c, id) => ({
    id,
    code: c && c.code != null ? String(c.code) : "",
    s: numOrNull(c && c.s),
    x: numOrNull(c && c.x),
    speed: numOrNull(c && c.speed),
    prog: numOrNull(c && c.prog),
  }));
  let seed = null, stream = null;
  if (G) {
    if (typeof G.simSeed === "function") {
      seed = numOrNull(G.simSeed());
      stream = numOrNull(G.simSeed(undefined, true));
    } else if (G.seed != null) {
      seed = numOrNull(G.seed);
    }
  }
  const timers = handle && handle._timers
    ? { pending: handle._timers.pending(), rows: handle._timers.snapshot() }
    : { pending: 0, rows: [] };
  return { step: step == null ? -1 : step, player, field, rng: { seed, stream }, timers };
}

function numOrNull(v) {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

// ---------------------------------------------------------------------------
// GLX stub — the renderer surface game.js / tracks.js / car3d reach at BUILD
// time. Everything render-only is a recorded no-op; feature-detected optionals
// (drawParticles, createTextureArray, softPresent, …) are ABSENT so each
// subsystem takes its documented degrade path exactly as on a backend without
// the feature.
// ---------------------------------------------------------------------------

function makeGlx(record) {
  const ABSENT = new Set([
    "createTextureArray", "setMaterialMaps", "drawParticles", "gpuTimer", "gpuMs",
    "softPresent", "awaitSoftPresent", "invalidateSoftPresent", "capturePixels",
    "__tlx", "shadowCullVP", "lampShadowBegin", "lampShadowEnd", "carShadowBegin",
    "carShadowEnd", "envFaceBegin", "envFaceEnd", "hasPerChunkLights", "then",
    "mirrorBegin", "mirrorEnd",   // no render targets or automatic frames: entry must not await a mirror pass
    "roadLutReady",   // WGX-only marker: tracks.js adds the GLX ground slab when it is absent
  ]);
  const meshOf = (buf, extra) => {
    const verts = buf && buf.pos ? buf.pos.length / 3 : 0;
    record.meshes++;
    return Object.assign({ verts, idxCount: buf && buf.idx ? buf.idx.length : 0 }, extra || {});
  };
  const base = {
    init: () => true,
    resize: noop,
    setRenderScale: () => false,
    getRenderScale: () => 1,
    get width() { return 1280; }, get height() { return 720; }, get aspect() { return 1280 / 720; },
    hdrMode: () => false, msaa: () => 1, pcss: () => false,
    isMobile: false, mobileTier: false,
    createMesh: (buf) => meshOf(buf),
    createTexMesh: (buf) => meshOf(buf),
    createChunkedMesh: (buf) => meshOf(buf, { chunked: true }),
    createTexture: () => ({ tex: true }),
    freeMesh: noop, freeChunkedMesh: noop, freeTexture: noop,
    createInstancedBatch: (geo, matrices) => ({
      verts: geo && geo.pos ? geo.pos.length / 3 : 0,
      instances: matrices && matrices.length ? matrices.length / 16 : 0, idxCount: 0, visible: 0,
    }),
    updateInstances: noop, cullInstances: noop, drawInstanced: noop, castShadowInstanced: noop, freeInstancedBatch: noop,
    // Six all-pass planes (n = 0, w = 1e9): render()'s car cull indexes
    // planes[0..5], so an empty array threw on the first rival frame (#5056).
    makeFrustumPlanes: (vp, out) => fillOpenPlanes(out || OPEN_PLANES),
    aabbInFrustum: () => true,
    envProbeReady: () => false, envProbeReset: noop,
    gpuErrors: () => 0,
    chunkedTrackCoords: noop,
  };
  return new Proxy(base, {
    get(t, k) {
      if (k in t) return t[k];
      if (typeof k === "symbol" || ABSENT.has(k)) return undefined;
      record.gfxUnknown.add(k);
      return noop;
    },
    has(t, k) { return (k in t) || !(typeof k === "symbol" || ABSENT.has(k)); },
    set(t, k, v) { t[k] = v; return true; },
    defineProperty(t, k, d) { Object.defineProperty(t, k, d); return true; },
  });
}

// ---------------------------------------------------------------------------
// The context
// ---------------------------------------------------------------------------

function buildSandbox(opts) {
  const vmSearch = opts && opts.search != null ? opts.search : "?seed=1";
  const record = { meshes: 0, gfxUnknown: new Set(), console: [], scripts: [], rejections: [], carMeshes: "real", carMeshStubs: 0, rapier: !!(opts && opts.rapier), pins: resolvePins(opts) };
  const timers = makeTimers();
  const rafQueue = [];
  const echo = !!opts.verbose;
  const con = {};
  for (const m of ["log", "warn", "error", "info", "debug", "trace", "assert", "group", "groupEnd", "groupCollapsed", "table", "dir", "count", "time", "timeEnd", "timeLog"]) {
    con[m] = (...a) => { record.console.push([m, a.map((x) => (typeof x === "string" ? x : safeStr(x))).join(" ")]); if (echo) console[m === "assert" ? "log" : m](...a); };
  }

  // Each game VM has isolated storage and its own origin lock manager. Model
  // async acquisition and lifetime ownership; browser cross-tab tests use real locks.
  const vmLocks = new Set();
  // Opt in for long simulations. Native globals avoid V8's interceptor on every
  // module lookup, but top-level var bindings then prevent post-boot redefinition.
  const native = opts.nativeGlobal === true && vm.constants?.DONT_CONTEXTIFY !== undefined;
  const sandbox = Object.assign(native ? vm.createContext(vm.constants.DONT_CONTEXTIFY) : {}, {
    console: con,
    performance,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout,
    setInterval: timers.setInterval, clearInterval: timers.clearInterval,
    queueMicrotask, structuredClone,
    TextEncoder, TextDecoder, URL, URLSearchParams, Blob, AbortController, AbortSignal,
    Headers: globalThis.Headers, Request: globalThis.Request, Response: globalThis.Response,
    crypto: globalThis.crypto,
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    cancelAnimationFrame: noop,
    requestIdleCallback: () => 0, cancelIdleCallback: noop,
    fetch: (url) => Promise.reject(new TypeError("Failed to fetch (game-vm: no network) " + url)),
    innerWidth: 1280, innerHeight: 720, outerWidth: 1280, outerHeight: 720, devicePixelRatio: 1,
    scrollX: 0, scrollY: 0, pageXOffset: 0, pageYOffset: 0, name: "", isSecureContext: true,
    origin: "http://localhost:3456",
    // ?seed=1 by default: a real session boots from a fresh seed (js/game.js
    // bootSeed) unless automated or pinned, and this stub reports webdriver
    // false — every VM run stays reproducible. opts.search overrides.
    location: { href: "http://localhost:3456/" + vmSearch, protocol: "http:", host: "localhost:3456", hostname: "localhost",
      port: "3456", pathname: "/", search: vmSearch, hash: "", origin: "http://localhost:3456",
      reload: noop, replace: noop, assign: noop, toString: () => "http://localhost:3456/" + vmSearch },
    history: { state: null, length: 1, pushState: noop, replaceState: noop, back: noop, forward: noop, go: noop, scrollRestoration: "auto" },
    navigator: {
      userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36 apex-game-vm",
      platform: "Linux x86_64", language: "en-US", languages: ["en-US"], onLine: true, webdriver: false,
      hardwareConcurrency: 4, maxTouchPoints: 0, deviceMemory: 8, vendor: "", cookieEnabled: true,
      getGamepads: () => [], vibrate: () => false, sendBeacon: () => false,
      permissions: { query: () => Promise.reject(new Error("no permissions")) },
      locks: { request: (name, _options, callback) => Promise.resolve().then(async () => {
        if (vmLocks.has(name)) return callback(null);
        vmLocks.add(name);
        try { return await callback({ name, mode: "exclusive" }); }
        finally { vmLocks.delete(name); }
      }) },
    },
    screen: { width: 1280, height: 720, availWidth: 1280, availHeight: 720, colorDepth: 24, pixelDepth: 24,
      orientation: { type: "landscape-primary", angle: 0, addEventListener: noop, removeEventListener: noop,
        lock: () => Promise.reject(new Error("no orientation lock")), unlock: noop } },
    visualViewport: { width: 1280, height: 720, offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0, scale: 1, addEventListener: noop, removeEventListener: noop },
    matchMedia: (q) => ({ matches: false, media: q, onchange: null, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop }),
    getComputedStyle: () => new Proxy({ getPropertyValue: () => "" }, { get: (t, k) => (k in t ? t[k] : "") }),
    getSelection: () => ({ removeAllRanges: noop, rangeCount: 0 }),
    scrollTo: noop, scrollBy: noop, scroll: noop, focus: noop, blur: noop, close: noop, stop: noop, print: noop,
    open: () => null, alert: noop, confirm: () => false, prompt: () => null,
    CSS: { supports: () => false, escape: (s) => String(s) },
    localStorage: makeStorage(), sessionStorage: makeStorage(),
    __TEST_MODE: true,
  });
  const winLs = makeListeners();
  sandbox.addEventListener = (t, fn) => winLs.add(t, fn);
  sandbox.removeEventListener = (t, fn) => winLs.remove(t, fn);
  sandbox.dispatchEvent = (ev) => { winLs.fire(sandbox, ev); const h = sandbox["on" + (ev && ev.type)]; if (typeof h === "function") h.call(sandbox, ev); return true; };
  sandbox.window = sandbox; sandbox.self = sandbox; sandbox.globalThis = sandbox;
  sandbox.parent = sandbox; sandbox.top = sandbox; sandbox.frames = sandbox;

  const mutations = makeMutationHub(record);
  Object.defineProperty(sandbox, "__vmMutations", { value: mutations, enumerable: false });
  const ctx = native ? sandbox : vm.createContext(sandbox);

  // Built-in reads through a contextified global go through V8's interceptor:
  // `Math.abs` x1e7 measured 107-130 ns a read here against ~1 ns in the main
  // context, so every VM profile over-weighted math-heavy code (#5056). A
  // script-scope lexical is resolved before the global, so alias the realm's
  // OWN intrinsics (same objects: identity, results and the physics digest are
  // unchanged) before js/ loads. Nothing in js/ declares or reassigns these.
  // opts.intrinsics === false skips it (the A/B in tests/unit/game-vm-pump.test.mjs).
  if (opts.intrinsics !== false) vm.runInContext(`const { ${VM_INTRINSICS.join(", ")} } = this;`, ctx, { filename: "game-vm:intrinsics" });

  // Realm-native constructors (Event subclasses, Image, observers) so
  // `instanceof` and `new` inside the game see this context's own intrinsics.
  vm.runInContext(`
    class Event { constructor(type, init) { this.type = type; Object.assign(this, init || {}); this.defaultPrevented = false; this.target = null; this.currentTarget = null; this.timeStamp = 0; }
      preventDefault() { this.defaultPrevented = true; } stopPropagation() {} stopImmediatePropagation() {} composedPath() { return []; } }
    class CustomEvent extends Event { constructor(type, init) { super(type, init); this.detail = init && init.detail !== undefined ? init.detail : null; } }
    class UIEvent extends Event {}
    class KeyboardEvent extends UIEvent { constructor(t, i) { super(t, i); this.key = (i && i.key) || ""; this.code = (i && i.code) || ""; } }
    class MouseEvent extends UIEvent {}
    class PointerEvent extends MouseEvent {}
    class WheelEvent extends MouseEvent {}
    class TouchEvent extends UIEvent {}
    class FocusEvent extends UIEvent {}
    class InputEvent extends UIEvent {}
    class ErrorEvent extends Event {}
    class PromiseRejectionEvent extends Event {}
    class DeviceOrientationEvent extends Event {}
    class DeviceMotionEvent extends Event {}
    class EventTarget { constructor() { this._l = new Map(); }
      addEventListener(t, f) { if (!this._l.has(t)) this._l.set(t, new Set()); this._l.get(t).add(f); }
      removeEventListener(t, f) { const s = this._l.get(t); if (s) s.delete(f); }
      dispatchEvent(e) { const s = this._l.get(e.type); if (s) for (const f of [...s]) f.call(this, e); return true; } }
    class Image { constructor(w, h) { this.width = w || 0; this.height = h || 0; this.naturalWidth = 0; this.naturalHeight = 0; this.complete = false; this._src = ""; this.onload = null; this.onerror = null; this.crossOrigin = null; this.decoding = "auto"; }
      get src() { return this._src; } set src(v) { this._src = String(v); } decode() { return Promise.reject(new Error("no image decode")); }
      addEventListener() {} removeEventListener() {} }
    class Audio { constructor(src) { this.src = src || ""; this.volume = 1; this.paused = true; this.currentTime = 0; this.duration = 0; this.readyState = 0; }
      play() { return Promise.reject(new Error("no audio")); } pause() {} load() {} addEventListener() {} removeEventListener() {} canPlayType() { return ""; } }
    class FileReader extends EventTarget { constructor() { super(); this.result = null; this.onload = null; this.onerror = null; } readAsDataURL() {} readAsText() {} readAsArrayBuffer() {} abort() {} }
    class ResizeObserver { constructor(cb) { this.cb = cb; } observe() {} unobserve() {} disconnect() {} }
    class MutationObserver { constructor(cb) { this.cb = cb; } observe(el, o) { __vmMutations.observe(this, el, o); }
      disconnect() { __vmMutations.disconnect(this); } takeRecords() { return __vmMutations.take(this); } }
    class IntersectionObserver { constructor(cb) { this.cb = cb; } observe() {} unobserve() {} disconnect() {} }
    class PerformanceObserver { constructor(cb) { this.cb = cb; } observe() {} disconnect() {} }
    class HTMLElement {} class HTMLCanvasElement {} class HTMLImageElement {} class Element {} class Node {}
    class DOMException extends Error { constructor(m, n) { super(m); this.name = n || "Error"; } }
    class MediaQueryList {}
    class Worker { constructor() { throw new Error("game-vm: no Worker"); } }
    var onerror = null, onunhandledrejection = null;
  `, ctx, { filename: "game-vm:prelude" });

  // <script src> injection: strip the ?v= and run the file in this context.
  const dom = createDom(sandbox, (el) => {
    const rel = String(el.src).replace(/\?.*$/, "").replace(/^\.\//, "");
    setImmediate(() => {
      try {
        if (!fs.existsSync(path.join(ROOT, circuitPath(rel, record)))) throw new Error("missing " + circuitPath(rel, record));
        runFile(ctx, rel, record);
        if (opts.onScript) opts.onScript(rel, ctx);
        if (typeof el.onload === "function") el.onload({ type: "load" });
      } catch (e) {
        record.scripts.push({ file: rel, error: String(e && e.message || e) });
        if (typeof el.onerror === "function") el.onerror({ type: "error", error: e });
      }
    });
  }, mutations);
  sandbox.document = dom.document;
  sandbox.GLX = makeGlx(record);

  return { ctx, sandbox, record, timers, rafQueue, dom };
}

const SEATS = Object.freeze({
  pin: Object.freeze({ team: 2, "parts.mclaren": {} }),
  shipped: Object.freeze({}),
});

// What the boot actually seated: the team the game resolved and the parts
// sheet it reads for that team (game.js getTeamParts outside a career).
function seatReport(name, sandbox, G) {
  const Teams = sandbox.Teams, GS = sandbox.GameStore;
  const idx = G && typeof G.teamIdx === "number" ? G.teamIdx : null;
  const team = idx != null && Teams && Teams.LIST[idx] ? Teams.LIST[idx].id : null;
  const parts = team && GS ? JSON.parse(JSON.stringify(GS.store.get("parts." + team, {}))) : null;
  return { name, teamIdx: idx, team, parts };
}

// A LAZILY INJECTED SCRIPT THAT THROWS IS A BROKEN BOOT (audit W6, 2026-11-10).
// The <script src> stub above catches the throw, records it and fires onerror —
// exactly what a browser does — so createGame used to resolve on a half-built
// game: a js/circuits/scenery/monza.js that threw at load raced a bare Monza and
// every assertion ran against it. Reject by default; `allowScriptErrors: true`
// is the per-test opt-out for a test that ASSERTS on a failed load.
function scriptLoadErrors(record) { return record.scripts.filter((s) => s && s.error); }
function assertScriptsLoaded(record, opts, where) {
  if (opts && opts.allowScriptErrors) return;
  const bad = scriptLoadErrors(record);
  if (!bad.length) return;
  const err = new Error(`game-vm: ${bad.length} lazily injected script(s) threw at load ${where}: ` +
    bad.slice(0, 5).map((s) => `${s.file} (${s.error})`).join("; ") +
    " — fix the script; createGame({ allowScriptErrors: true }) is only for a test that asserts on the failure");
  err.record = record;
  err.scriptErrors = bad;
  throw err;
}

function safeStr(x) { try { return typeof x === "object" ? JSON.stringify(x) : String(x); } catch (_) { return String(x); } }

// ---------------------------------------------------------------------------
// createGame({ carMeshes: false }) — OPT-IN, and never on a parity twin.
//
// Car geometry is build-once-per-process work: js/car/car-draw.js memoises one
// body per livery (putBoundedMesh, line 460), so a VM pays for it at boot and
// never again — 23 builds, measured 2026-09-16 at 0.57 s of a 2.50 s boot on
// this box (docs/plans/research-2026-09-16/vm-harness.md probe1/probe4 put the
// same cost at ~1.0 s: helmets.js 542 ms + car3d.js 204 + liverytex.js 55).
// Nothing in the physics path reads a car mesh: js/physics/collide.js works
// from the extLong/extLat extents, not from vertices.
//
// So a file that never asks for a mesh may stub the three builders and skip
// that second. It is opt-in because the harness's job is to run the SHIPPED
// path: tests/unit/physics-characterization-vm.test.mjs, which reproduces a
// real-Chromium baseline number for number, must never set it.
//
// A wrong opt-in fails LOUDLY rather than reporting a 0-vertex car: the one
// caller that reads geometry back (`measure: true` — `carView` in
// js/agent/agentview.js) throws.
// ---------------------------------------------------------------------------
function stubCarMeshes(ctx, record) {
  const C = ctx.Car3D;
  if (!C) throw new Error("game-vm: carMeshes:false, but Car3D never loaded — the manifest changed");
  const empty = () => { record.carMeshStubs++; return { pos: [], nrm: [], col: [], mat: [], idx: [], _stub: true }; };
  const guard = (opts) => {
    if (opts && opts.measure) throw new Error(
      "game-vm: carMeshes:false stubbed Car3D.build, but this caller MEASURES the mesh " +
      "(__apex.carMesh / garage geometry). Boot without carMeshes:false.");
  };
  record.carMeshes = "stubbed";
  C.build = (c1, c2, opts) => { guard(opts); return empty(); };
  C.buildComplete = (c1, c2, opts) => { guard(opts); return empty(); };
  C.buildWheel = () => empty();
  C.buildWheelLayers = () => ({ rotating: empty(), fixed: empty() });
}

// createGame({ rapier: true }) — OPT-IN Rapier for the debris world.
// js/physics/debris-world.js loads the vendored Rapier with a dynamic import();
// a vm.Script without an import hook rejects it (ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING),
// so no headless race ever spawned debris, raised a yellow / VSC / safety car /
// red flag from a crash, or ran an incident takeover. A custom callback needs
// --experimental-vm-modules; USE_MAIN_CONTEXT_DEFAULT_LOADER (Node >= 21.7)
// does not, but resolves with the HOST loader, so document.currentScript.src is
// a file: URL while the script evaluates and RAPIER_URL lands on the vendored
// file. Only that one file gets the hook. Opt-in because a live debris world
// changes crash outcomes, and traces recorded without it must stay as they are.
const RAPIER_SCRIPT = "js/physics/debris-world.js";

// CIRCUIT PINS (#14199, plan #14196): createGame({ pinCircuits: ["monza"] }) or
// APEX_PIN_CIRCUITS=monza swaps js/circuits/<id>.js and js/circuits/scenery/<id>.js
// for the frozen pair tests/data/circuit-pins.json names, so a frac-placed VM
// scenario survives a live geometry change. Tracks.hydrate copies every raw key,
// so the swapped file wins whole (length, revision, kerbStrips). Default: live.
const CIRCUIT_PINS_JSON = path.join(ROOT, "tests/data/circuit-pins.json");
function resolvePins(opts) {
  const ids = opts && opts.pinCircuits != null ? opts.pinCircuits
    : String(process.env.APEX_PIN_CIRCUITS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!ids || !ids.length) return null;
  const table = JSON.parse(fs.readFileSync(CIRCUIT_PINS_JSON, "utf8"));
  const map = new Map();
  for (const id of ids) {
    const pin = table[id];
    if (!pin || !pin.files) throw new Error("game-vm: no circuit pin for " + JSON.stringify(id) + " in tests/data/circuit-pins.json");
    for (const [live, frozen] of Object.entries(pin.files)) map.set(live, frozen);
  }
  return map;
}
function circuitPath(rel, record) {
  const pins = record && record.pins;
  return (pins && pins.get(rel)) || rel;
}

function runRapierScript(body, ctx, filename) {
  const loader = vm.constants && vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER;
  if (!loader) throw new Error("game-vm: rapier:true needs Node >= 21.7 (vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER)");
  const doc = ctx.document, was = doc ? doc.currentScript : null;
  if (doc) doc.currentScript = { src: require("url").pathToFileURL(filename).href };
  // The loader constant is flagged experimental and warns at the import (later,
  // on a host turn): filter that one warning for the process, nothing else.
  if (!process.emitWarning._apexRapier) {
    const emit = process.emitWarning;
    const quiet = function (w, ...rest) {
      if (/USE_MAIN_CONTEXT_DEFAULT_LOADER/.test(String((w && w.message) || w))) return undefined;
      return emit.call(process, w, ...rest);
    };
    quiet._apexRapier = true;
    process.emitWarning = quiet;
  }
  try {
    return new vm.Script(body, { filename, importModuleDynamically: loader }).runInContext(ctx);
  } finally {
    if (doc) doc.currentScript = was;
  }
}

/** loadJs(ctx, relPath, { constToVar, tail }) — run ONE game source in a caller's VM context, the loader unit tests
 *  used to hand-roll (#9290 m2, #7134 row 1). Reads `relPath` (repo-relative, or absolute as given), optionally
 *  rewrites top-level `const` to `var` (so the file's globals land on the context, as runFile does), appends `tail`,
 *  and runs it with an ABSOLUTE filename (vm-filename-lint: V8 coverage and breakpoints map back). No cache, no
 *  record: plain vm.runInContext, byte-for-byte what the copies did. Returns the script's completion value. */
function loadJs(ctx, relPath, opts) {
  const { constToVar = false, tail = "" } = opts || {};
  const filename = path.isAbsolute(relPath) ? relPath : path.join(ROOT, relPath);
  const src = fs.readFileSync(filename, "utf8");
  return vm.runInContext((constToVar ? src.replace(/^const\b/gm, "var") : src) + tail, ctx, { filename });
}

function runFile(ctx, rel, record) {
  const relPath = circuitPath(rel, record);
  const src = fs.readFileSync(path.join(ROOT, relPath), "utf8");
  const t0 = performance.now();
  // Absolute filename: Node's V8 coverage (NODE_V8_COVERAGE / --experimental-test-coverage)
  // silently drops scripts whose name is not an absolute path, so a relative
  // name made every twin report 0 % for the game sources it ran.
  const body = src.replace(/^const\b/gm, "var");
  const filename = path.join(ROOT, relPath);
  const r = record.rapier && relPath === RAPIER_SCRIPT
    ? runRapierScript(body, ctx, filename)
    : runScriptCached(body, ctx, { filename, root: ROOT });
  record.scripts.push({ file: relPath, ms: +(performance.now() - t0).toFixed(1) });
  return r;
}

// Yield to the host event loop until `pred()` holds (scripts inject on
// setImmediate, startRace awaits ensureScenery). Bounded by `maxTurns`.
// This NEVER advances simulation frames or flushes VM timers. Use stepUntil
// for countdown/replay/physics readiness; settleAsync is the explicit alias.
async function settle(pred, maxTurns) {
  const n = maxTurns || 2000;
  for (let i = 0; i < n; i++) {
    if (pred()) return true;
    await new Promise((r) => setImmediate(r));
  }
  return pred();
}

// Unhandled rejections are process-wide, so every open VM hears them all (#14656).
// Each VM's own Object.prototype names it: the reason's realm decides, then the
// promise's (a plain value has no realm, and a host stub's error awaited by the
// game rejects a VM promise). null = neither side came from a VM.
const REALM_RECORDS = new WeakMap();
function rejectionOwner(reason, promise) {
  for (const v of [reason, promise]) {
    if (v === null || (typeof v !== "object" && typeof v !== "function")) continue;
    for (let p = Object.getPrototypeOf(v); p; p = Object.getPrototypeOf(p))
      if (REALM_RECORDS.has(p)) return REALM_RECORDS.get(p);
  }
  return null;
}

// COLD CHECKOUT (#15561): js/roster.js and circuit-meta.js are gitignored build outputs. The hooks and the
// browser servers build them, but a node-VM call can come first on a fresh checkout. Only a MISSING file pays for
// the builder; a stale one is the hooks' job. Its own process: tools/lib imports no generator
// (tools-lib-layering.test.mjs), and its stdout stays out of a --json report.
function ensureBuildOutputs() {
  const absent = () => BUILT_PATHS.filter((rel) => !fs.existsSync(path.join(ROOT, rel)));
  const missing = absent();
  if (!missing.length) return;
  const r = spawnSync(process.execPath, [path.join(ROOT, "tools/gen/ensure-built.mjs"), "--quiet"], { cwd: ROOT, encoding: "utf8" });
  if (r.status === 0 && !absent().length) return;
  const why = r.error ? r.error.message : String(r.stderr || "").trim() || `exit ${r.status}`;
  throw new Error(`game-vm: missing generated build output ${missing.join(", ")}, and node tools/gen/ensure-built.mjs did not build it: ${why}`);
}

/**
 * createGame({ track, tod, wx, verbose }) → Promise<handle>
 *   track   circuit id ("monza") — when given, race()+go() before returning
 *   storage { key: value } pre-seeded into localStorage (apex26. prefix optional); null lifts a pin
 *   onSandbox(sandbox, ctx)  run once after the sandbox is built and BEFORE the
 *           first manifest file — the VM's equivalent of page.addInitScript
 *   carMeshes false stubs Car3D's builders (~1 s a process; see stubCarMeshes)
 *           — OPT-IN, and never on a parity twin
 *   rapier  true loads the vendored Rapier, so debris, crash flags and incident
 *           takeovers run headless (see runRapierScript) — OPT-IN
 *   seat    "pin" (default: McLaren, empty parts sheet) | "shipped" (no garage
 *           seed — the GarageDefaults car a fresh browser boots)
 *   nativeGlobal true uses the realm global on Node 22.8+ for simulation tools.
 *           Leave off for tests that redefine module properties after boot.
 *   intrinsics false skips the script-scope aliases of Math, Number, … (on by
 *           default; they make built-in reads main-context fast, #5056)
 *   pinCircuits ["monza"] reads the frozen fixture pair tests/data/circuit-pins.json
 *           names instead of the live circuit files (env APEX_PIN_CIRCUITS=monza);
 *           record.scripts then lists the fixture paths. Default: live files.
 *   allowScriptErrors  true keeps a lazily injected script's load error in
 *           record.scripts instead of rejecting (createGame and race() reject
 *           by default; see assertScriptsLoaded)
 *   handle  { apex, G, made (MADE instances: made.QualiNet, made.RaceSettings, made.Photomode), ctx, sandbox, seat, step(n, dt), race(id, tod, wx, opts), aiOnly({untilAllFlagged}),
 *             settle(pred), flushTimers(), pumpFrame(now) (throws on a frame
 *             fault), record, bootMs, trackMs }
 */
const MADE = ["QualiNet", "RaceSettings", "Photomode"];
async function createGame(opts) {
  opts = opts || {};
  ensureBuildOutputs();
  let G = null;
  const made = {};
  const world = buildSandbox(Object.assign({}, opts, {
    onScript: (rel, ctx) => {
      // apex.js is injected by game.js's own loader; capture the façade the
      // moment ApexApi.create(G) is called so the harness can hand G back.
      if (rel === MANIFEST.PATHS.APEX_API && ctx.ApexApi && typeof ctx.ApexApi.create === "function") {
        const orig = ctx.ApexApi.create;
        ctx.ApexApi.create = function (g) { G = g; return orig.apply(this, arguments); };
      }
    },
  }));
  const { ctx, sandbox, record, timers } = world;
  REALM_RECORDS.set(vm.runInContext("Object.prototype", ctx), record);
  // Pre-seed persisted settings (keys with or without the apex26. prefix; values
  // JSON-encoded the way GameStore reads them). The circuit to race goes in as
  // apex26.trackId so boot's raceAssets() fetches ITS scenery and the first
  // wrapped __apex call (lazyTrackEnsure) builds that circuit once, dressed —
  // instead of a bare bahrain followed by the real build.
  // TYRE WEAR OFF BY DEFAULT, the same pin tests/helpers/fixtures.js puts on
  // every browser spec and for the same reason: it ships ON, and OFF is the only
  // level that is a true no-op through the grip seam, so every physics trace
  // taken through this harness measures the DRIVING MODEL rather than whatever
  // the product default is this month. tests/unit/physics-characterization-vm
  // .test.mjs compares its trace against a BROWSER baseline number for number,
  // so the two harnesses have to pin the same thing or they cannot agree.
  // `opts.storage` still wins — a caller testing wear asks for it by name.
  // That seam is what the AI instruments' `--wear off|light|real` flag rides
  // on (tools/lib/cli-args.mjs wearArg): off here means AiDrive.stintPlan,
  // pitNow, compoundFor, degCost and pits.think are all inert, so ai-pace /
  // ai-field / ai-line / ai-human measure a field that never pits unless the
  // caller asks for wear. They default to off so their recorded numbers hold.
  //
  // FACTORY SEAT, same idea: js/data/garage-defaults.js makes a miss-path
  // player Mercedes with a signature parts kit, which moves stopping envelopes,
  // tyre peaks, and AI racecraft. `seat: "pin"` (the default) pins McLaren +
  // an empty sheet (the pre-GarageDefaults car) so characterization stays on
  // the driving model. `seat: "shipped"` writes no garage key at all, so every
  // team/parts./setup. read takes GameStore's miss path into GarageDefaults —
  // the car a fresh browser boots, chosen by the game's own code. handle.seat
  // reports what was seated either way.
  const seatName = opts.seat == null ? "pin" : String(opts.seat);
  if (!Object.prototype.hasOwnProperty.call(SEATS, seatName))
    throw new Error(`game-vm: unknown seat "${seatName}" (want ${Object.keys(SEATS).join("|")})`);
  // GRID RANDOM, pinned for the same reason (#6564): the shipped rule became QUALIFYING, and
  // every recorded VM trace and AI-instrument number was taken on the old random draw.
  const seed = Object.assign({ tyreWear: "off", wind: "off", raceGrid: "random" }, SEATS[seatName],
                             opts.track ? { trackId: opts.track } : {}, opts.storage || {});
  for (const k of Object.keys(seed)) {
    if (seed[k] === null) continue;   // `storage: { key: null }` lifts a pin: the shipped default's miss path
    sandbox.localStorage.setItem(k.startsWith("apex26.") ? k : "apex26." + k, JSON.stringify(seed[k]));
  }
  // ADDITIVE HOOK, for tests/helpers/vm-page.js's addInitScript: the one moment
  // between "the sandbox exists" and "the first game script runs", which is
  // where a browser runs an init script. AFTER the seed loop above, so an init
  // script that writes localStorage WINS over the default seed — the same order
  // the browser fixture relies on. No existing caller passes it.
  if (typeof opts.onSandbox === "function") opts.onSandbox(sandbox, ctx);
  // A rejection no VM owns goes on every open VM's record: never lost, never guessed.
  const onRej = (reason, promise) => {
    const owner = rejectionOwner(reason, promise);
    if (!owner || owner === record) record.rejections.push(String(reason && reason.message || reason));
  };
  process.on("unhandledRejection", onRej);
  let closed = false;
  const resourceSnapshot = () => ({ closed, timers: timers.pending(), rafFrames: world.rafQueue.length,
    rejectionListeners: process.listeners("unhandledRejection").includes(onRej) ? 1 : 0 });
  const close = () => { closed = true; process.off("unhandledRejection", onRej); timers.clear(); world.rafQueue.length = 0; };
  try {
    const t0 = performance.now();
    let bootPromise = null;
    for (const f of MANIFEST.FULL) {
      if (SKIP.has(f)) continue;
      // The handles game.js keeps off G (#6496: the lobby gets them directly):
      // capture each instance its factory returns, so a test can reach it as made.<Name>.
      if (f === MANIFEST.PATHS.GAME) for (const name of MADE) {
        const mod = ctx[name], orig = mod && mod.create;
        if (typeof orig !== "function") continue;
        // A frozen module (RaceSettings) cannot take the wrapper: rebind the global to a frozen copy.
        ctx[name] = Object.freeze(Object.assign({}, mod, { create() { return (made[name] = orig.apply(this, arguments)); } }));
      }
      const r = runFile(ctx, f, record);
      // opts.onEval(rel, ctx): after each boot-tier file evaluates, before the next — a test can rebind a
      // module global before game.js captures its factory (tests/unit/scopes-vm.test.mjs spies the resets).
      if (typeof opts.onEval === "function") opts.onEval(f, ctx);
      if (f === MANIFEST.PATHS.GAME) bootPromise = r;
    }
    // LAZY_TRACK_BUILD: title boots without the scenery toolkit; VM tests (and
    // race()) call Tracks.build synchronously, so evaluate the roster here the
    // way ensureScenery() / ensureTrackBuild() does in the browser before a build.
    for (const f of (MANIFEST.LAZY_TRACK_BUILD || [])) {
      if (SKIP.has(f)) continue;
      runFile(ctx, f, record);
    }
    // LAZY_CAREER: ai-dev / regulations / experience load behind ensureCareerBody() in the browser; career VM tests
    // read them synchronously (Career.era, aiSetup), so evaluate the roster here, after FULL.
    for (const f of (MANIFEST.LAZY_CAREER || [])) {
      if (SKIP.has(f)) continue;
      runFile(ctx, f, record);
    }
    // LAZY_CIRCUIT: title boots meta-only TrackDefs; VM tests (and race()) build
    // centreline from Tracks.LIST synchronously, so hydrate every full def here
    // through the SAME two calls ensureCircuit() makes in the browser after a pick
    // (js/core/lazy-bundles.js: Tracks.fullRaw, then Tracks.hydrate) — never a
    // hand-written lookup, so ~290 VM tests prove the shipped path (#13157 m3).
    // A circuit with no payload, or one hydrate refuses, fails the boot loudly.
    for (const f of (MANIFEST.LAZY_CIRCUIT || [])) {
      if (SKIP.has(f)) continue;
      runFile(ctx, f, record);
    }
    if (ctx.Tracks && typeof ctx.Tracks.hydrate === "function") {
      for (const def of ctx.Tracks.LIST || []) {
        if (!def || !def._metaOnly) continue;
        const raw = ctx.Tracks.fullRaw(def.id, ctx.TrackDefs);
        if (!raw) throw new Error("game-vm: circuit payload missing path after load: " + def.id);
        if (!ctx.Tracks.hydrate(raw) || !ctx.Tracks.circuitPayloadResident(def)) {
          throw new Error("game-vm: circuit payload not resident after hydrate: " + def.id);
        }
      }
    }
    // The loop above is fully SYNCHRONOUS — game.js's async IIFE has not resumed
    // past its first await yet — so this lands before any draw could build a car.
    if (opts.carMeshes === false) stubCarMeshes(ctx, record);
    // The game IIFE is async: it resolves after bootAgentSurface() (LAZY_AGENT
    // + js/net through the script stub above) and raceAssets().
    if (bootPromise && typeof bootPromise.then === "function") {
      await Promise.race([bootPromise, settle(() => sandbox.__apex != null, 4000)]);
    }
    await settle(() => sandbox.__apex != null, 4000);
    // raceAssets() (not awaited by boot) injects the boot circuit's scenery
    // closure on the next turns. The FIRST __apex call builds that circuit
    // (lazyTrackEnsure), so give the closure its turns to land or the build is
    // bare — and a bare build is a different physics world: its collidable
    // props are gone (measured: "steady corner load" diverged at step 75).
    const bootId = seed.trackId || (sandbox.Tracks && sandbox.Tracks.LIST[0] && sandbox.Tracks.LIST[0].id);
    if (bootId) await settle(() => !!(sandbox.TrackScenery && sandbox.TrackScenery[bootId]), 200);
    const bootMs = performance.now() - t0;
    if (!sandbox.__apex) {
      const err = new Error("game-vm: __apex never appeared — boot did not reach bootAgentSurface()");
      err.record = record;
      throw err;
    }
    assertScriptsLoaded(record, opts, "during boot");

    const apex = sandbox.__apex;
    const createOpts = opts;
    // Opt-in per-step state-hash trace (#2963). Off by default — zero cost when
    // unset. Enable with createGame({ stepTrace: true }) or APEX_STEP_TRACE=1.
    const stepTraceOn = !!(opts.stepTrace || process.env.APEX_STEP_TRACE === "1");
    const stepTrace = [];
    const handle = {
      apex, ctx, sandbox, record, bootMs, trackMs: 0,
      _timers: timers,
      get G() { return G; },
      made,
      get seat() { return seatReport(seatName, sandbox, G); },
      // Same shape the specs use: race(id, tod, wx) → wait info().track → go().
      async race(id, tod, wx, opts) {
        const t1 = performance.now();
        // startRace() is async (it awaits the circuit's scenery closure), and
        // apex.race() does not hand its promise back. The browser fixture polls
        // info().track != null, which is already true on a page that raced
        // before — here the field is the tell: makeCars() replaces G.cars, so a
        // new identity means startRace() ran to completion for THIS call.
        const carsBefore = G ? G.cars : null;
        const r = apex.race(id || "monza", tod || "day", wx || "dry", opts);
        if (!r) throw new Error("game-vm: unknown circuit " + id);
        const ok = await settle(() => {
          const i = apex.info();
          if (!i || i.track !== r.track) return false;
          return !G || G.cars !== carsBefore;
        }, 4000);
        if (!ok) throw new Error("game-vm: track never built for " + id);
        assertScriptsLoaded(record, createOpts, `while building ${id}`);
        apex.go();
        handle.trackMs = performance.now() - t1;
        return r;
      },
      step: (n, dt) => {
        const ticks = n != null ? n : 1;
        const d = dt != null ? dt : 1 / 60;
        if (!stepTraceOn) return apex.step(d, ticks);
        for (let i = 0; i < ticks; i++) {
          apex.step(d, 1);
          stepTrace.push(captureStepState(handle, stepTrace.length));
        }
        return undefined;
      },
      // Filled only when stepTrace is on; otherwise stays empty (zero cost).
      get stepTrace() { return stepTrace; },
      captureStepState: () => captureStepState(handle, stepTrace.length),
      clearStepTrace: () => { stepTrace.length = 0; },
      // AI-ONLY FIELD. A VM race has a player with no input: it sat PARKED on its
      // grid box all race, a blocker the AI attacked 7-10 times a race (11-21 % of
      // passes within 60 m of it) and the leading human the rubber band banded
      // the field toward. Hand the car to the AI (finishDelay then waits for the
      // first finisher, not the human) and RETIRE it: a retired car is out of
      // `ranked`, so out of every traffic scan, collision and tow. Call after
      // race(); returns the removed car (null when there is no player).
      // { untilAllFlagged: true } also arms __apex.flagHold(true): the race runs
      // until every car takes the flag (or retires), not 3.5 s after the winner.
      aiOnly(o) {
        const i = G ? G.cars.findIndex((c) => c.isPlayer || c.human) : -1;
        if (i < 0) return null;
        apex.carRole(i, { human: false });
        apex.retire(i, "bench");
        if (o && o.untilAllFlagged) apex.flagHold(true);
        return G.cars[i];
      },
      settle,
      settleAsync: settle,
      // Advance one real simulation frame and yield one host async turn per
      // attempt. Check before stepping and after each turn, including the final
      // allowed frame. Returns {ok:false, steps:maxSteps} on exhaustion; callers
      // MUST inspect ok. Predicate errors propagate. No RAF/timer pumping.
      // Async predicates are supported. maxSteps counts frames, not wall time.
      async stepUntil(predicate, options = {}) {
        if (typeof predicate !== "function") throw new TypeError("game-vm: stepUntil predicate must be a function");
        if (!options || typeof options !== "object" || Array.isArray(options)) throw new TypeError("game-vm: stepUntil options must be an object");
        const { maxSteps = 600, dt = 1 / 60 } = options;
        if (!Number.isSafeInteger(maxSteps) || maxSteps < 0) throw new RangeError("game-vm: stepUntil maxSteps must be a nonnegative safe integer");
        if (!Number.isFinite(dt) || dt <= 0) throw new RangeError("game-vm: stepUntil dt must be finite and positive");
        for (let steps = 0; ; steps++) {
          if (await predicate()) return { ok: true, steps };
          if (steps === maxSteps) return { ok: false, steps };
          handle.step(1, dt);
          await new Promise((resolve) => setImmediate(resolve));
        }
      },
      flushTimers: (onlyDue) => timers.flush(onlyDue),
      // Run the queued rAF callbacks once. The game's LoopHealth swallows a
      // throwing frame into a "frame fault" console line (and only rethrows at
      // its cap), so a pumped frame that faulted would otherwise read as clean:
      // check the record and throw the fault (#5056). Returns callbacks run.
      pumpFrame: (now) => {
        const q = world.rafQueue.splice(0), mark = record.console.length;
        for (const fn of q) fn(now != null ? now : performance.now());
        for (let i = mark; i < record.console.length; i++) {
          const line = record.console[i][1];
          if (/frame fault/.test(line)) { const e = new Error("game-vm: pumped frame faulted: " + line.slice(0, 400)); e.record = record; throw e; }
        }
        return q.length;
      },
      resourceSnapshot,
      close,
    };
    if (opts.track) await handle.race(opts.track, opts.tod, opts.wx);
    return handle;
  } catch (error) {
    close();
    if (!error.record) error.record = record;
    error.resources = resourceSnapshot();
    throw error;
  }
}

module.exports = { createGame, loadJs, scriptLoadErrors, settle, settleAsync: settle, captureStepState, ROOT, SKIP, SEATS };

if (require.main === module) {
  (async () => {
    const id = process.argv[2] || "monza";
    const g = await createGame({ track: id, verbose: /--verbose/.test(process.argv.join(" ")) });
    g.apex.setInput({ throttle: true, steer: 0 });
    g.step(60);
    const p = g.apex.physState();
    console.log(JSON.stringify({
      track: id, bootMs: +g.bootMs.toFixed(0), trackMs: +g.trackMs.toFixed(0),
      meshes: g.record.meshes, gfxUnknown: [...g.record.gfxUnknown],
      scriptErrors: g.record.scripts.filter((s) => s.error),
      rejections: g.record.rejections,
      warnings: g.record.console.filter((c) => c[0] === "warn" || c[0] === "error").slice(0, 20),
      physState: { s: p.s, x: p.x, speed: p.speed, lap: p.lap, prog: p.prog, head: p.head },
    }, null, 2));
    g.close();
  })().catch((e) => {
    console.error("FAIL:", e && e.stack || e);
    if (e && e.record) {
      console.error("console:", JSON.stringify(e.record.console.slice(-20), null, 1));
      console.error("scripts:", JSON.stringify(e.record.scripts.filter((s) => s.error)));
    }
    process.exit(1);
  });
}
