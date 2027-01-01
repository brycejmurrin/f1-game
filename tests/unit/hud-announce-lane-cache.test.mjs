/* hud-announce-lane-cache — PERF #1723: announceLane must not call
 * getBoundingClientRect on steady 10 Hz ticks (gap digit rolloff included).
 * Rects are cached; invalidate only on real layout change.
 *
 * Run: node --test tests/unit/hud-announce-lane-cache.test.mjs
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

const read = (name) => fs.readFileSync(path.join(ROOT, name), "utf8");
const src = (p) => read(p).replace(/^const\b/gm, "var");

function boot(opts = {}) {
  const dom = makeDom();
  const rawCreate = dom.document.createElement;
  let gbrCalls = 0, gcsCalls = 0, now = 1000;
  const ros = [];
  const wrapRect = (el) => {
    if (!el || el._laneRectWrapped) return el;
    el._laneRectWrapped = true;
    const orig = el.getBoundingClientRect.bind(el);
    el._gbr = 0;
    el.getBoundingClientRect = () => { gbrCalls++; el._gbr++; return orig(); };
    return el;
  };
  dom.document.createElement = (tag) => {
    const el = wrapRect(rawCreate(tag));
    if (String(tag).toLowerCase() === "canvas") {
      el.getContext = () => new Proxy({}, { get: () => () => {}, set: () => true });
    }
    return el;
  };
  const rawById = dom.document.getElementById.bind(dom.document);
  dom.document.getElementById = (id) => wrapRect(rawById(id));

  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, WeakSet, RegExp, Date,
    parseFloat, parseInt, isFinite, Infinity, Float32Array,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: dom.document, innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    M4: { clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)) },
    PhysicsConsts: { IDLE_RPM: 5000, MAX_RPM: 15000, ES_MJ: 4 },
    Ghost: { hasGhost: () => false, timeAt: () => null, at: () => null },
    Teams: { ink: (t) => t && t.color },
    GhostShare: { hasGuest: () => false, timeAt: () => null, at: () => null },
    TrackMaps: { drsZones: () => [], sectorColors: () => ["#ffd700", "#c0c0c0", "#cd9b5a"], drawStartFinish() {}, drawCarMarker() {} },
    setTimeout: () => 1, clearTimeout: () => {},
    performance: { now: () => now },
    getComputedStyle: () => { gcsCalls++; return { getPropertyValue: () => "", transform: "none", columnGap: "0px", rowGap: "0px" }; },
  };
  if (opts.ro) {
    sb.ResizeObserver = class {
      constructor(cb) { this.fn = cb; ros[ros.length] = this; }
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  sb.window = sb;
  vm.runInNewContext(src("js/ui/live-region.js"), sb, { filename: absSrc("js/ui/live-region.js") });
  loadDom(sb);
  vm.runInNewContext(src("js/race/race-control.js").replace(/^const RaceControl\b/m, "var RaceControl"), sb, { filename: absSrc("js/race/race-control.js") });   // flag LEVEL/LABEL/ID (#7930 m5)
  vm.runInNewContext(src("js/ui/hud-readouts.js"), sb, { filename: absSrc("js/ui/hud-readouts.js") });
  vm.runInNewContext(src("js/ui/hud-minimap.js"), sb, { filename: absSrc("js/ui/hud-minimap.js") });   // GameHud.create builds its HudMinimap (#1656)
  loadDom(sb);
  vm.runInNewContext(src("js/ui/hud-layout-pack.js"), sb, { filename: absSrc("js/ui/hud-layout-pack.js") });   // the overlap rule the HUD files share (#14379)
  vm.runInNewContext(src("js/ui/hud-radio-lane.js"), sb, { filename: absSrc("js/ui/hud-radio-lane.js") });   // …and its HudRadioLane (#3261)
  loadDom(sb);
  vm.runInNewContext(src("js/ui/hud-fit.js"), sb, { filename: absSrc("js/ui/hud-fit.js") });
  vm.runInNewContext(src("js/ui/hud.js"), sb, { filename: absSrc("js/ui/hud.js") });
  vm.runInNewContext(src("js/race/overtake-mode.js"), sb, { filename: absSrc("js/race/overtake-mode.js") });

  const $ = (id) => wrapRect(dom.byId(id));
  const R = (left, top, w, h) => ({ left, top, right: left + w, bottom: top + h, width: w, height: h });
  const els = {
    pos: $("hud-pos"), lap: $("hud-lap"), time: $("hud-time"), best: $("hud-best"),
    speed: $("hud-speed-n"), energy: $("hud-energy-fill"), ot: $("hud-ot"), aero: $("hud-aero"),
    btnOT: $("btn-ot"), btnAero: $("btn-aero"),
    gapA: $("hud-gap-ahead"), gapB: $("hud-gap-behind"), hudSectors: $("hud-sectors"),
    flag: $("hud-flag"), minimap: $("minimap"), gear: $("hud-gear"), rpmFill: $("hud-rpm-fill"),
    tach: $("hud-tach"), announceLive: $("announce-live"), announce: $("announce"),
    pausebtn: $("pausebtn"), btnCam: $("btn-cam"),
  };
  els.minimap.getContext = () => new Proxy({}, { get: () => () => {}, set: () => true });
  // desktop: fitHud early-return skips phonePaintedClash rect walks
  dom.document.body.classList.add("in-race");
  if (!opts.phone) dom.document.body.classList.add("desktop");

  const mk = (cls, parent) => {
    const e = wrapRect(dom.document.createElement("div"));
    e.className = cls;
    (parent || dom.document.body).appendChild(e);
    return e;
  };
  const top = mk("hud-top"), bottom = mk("hud-bottom");
  const bar = wrapRect(dom.document.createElement("div"));
  bar.id = "hud-dock";
  dom.document.body.appendChild(bar);
  const dockL = $("dock-left"), dockR = $("dock-right");
  for (const d of [dockL, dockR]) {
    if (d.parentNode) d.parentNode.removeChild(d);
    bar.appendChild(d);
  }
  const gL = mk("gl", dockL), gR = mk("gr", dockR);
  const gaps = mk("hud-gaps");
  if (els.gapA.parentNode) els.gapA.parentNode.removeChild(els.gapA);
  if (els.gapB.parentNode) els.gapB.parentNode.removeChild(els.gapB);
  gaps.appendChild(els.gapA);
  gaps.appendChild(els.gapB);

  top._rect = R(40, 8, 240, 54);
  bottom._rect = R(100, 600, 400, 120);
  els.minimap._rect = R(40, 80, 140, 140);
  gaps._rect = R(200, 80, 120, 60);
  els.gapA._rect = R(200, 80, 120, 30);
  els.gapB._rect = R(200, 110, 120, 30);
  els.hudSectors._rect = opts.phone ? R(880, 70, 220, 70) : R(980, 70, 220, 70);
  els.flag._rect = R(400, 70, 160, 40);
  els.announce._rect = R(400, 120, 200, 80);
  els.pausebtn._rect = R(1180, 8, 40, 40);
  els.btnCam._rect = R(1130, 8, 40, 40);
  bar._rect = R(0, 200, 1280, 400);
  dockL._rect = R(0, 200, 140, 400);
  dockR._rect = R(1140, 200, 140, 400);
  gL._rect = R(0, 200, 140, 400);
  gR._rect = R(1140, 200, 140, 400);

  const mkCar = (o) => ({
    team: { id: "t1", color: [1, 0, 0] }, lap: 1, lapTime: 12, best: Infinity,
    speed: 50, energy: 0.5, gear: 3, rpm: 5000, otT: 0, otE: 0, aeroX: 0, s: 10, prog: 10,
    retired: false, ...o,
  });
  const player = mkCar({ code: "YOU", rank: 2 });
  const rival = mkCar({ code: "BEA", rank: 1, prog: 10 + 100 });
  const G = {
    els, player, cars: [rival, player], ranked: [rival, player], timeTrial: false, state: "race",
    session: "race", lapsTarget: 5,
    track: { map: [[0, 0], [0.5, 0.5], [1, 1]], total: 1000, def: {} },
    sectorLast: [null, null, null], sectorBests: [Infinity, Infinity, Infinity],
    fieldSectorBests: [Infinity, Infinity, Infinity], aeroZones: [{}], ttRecord: Infinity,
    fmtTime: (t) => (isFinite(t) && t > 0 ? t.toFixed(2) : "-"),
    dashKph: (v) => v * 3.6, vTop: () => 90, otEnabled: () => true, cssCol: () => "#f00",
  };
  const hud = sb.GameHud.create(G);
  return {
    hud, rival, player, els, sb, gaps,
    nat: () => hud.updateHud(false, 100),
    force: () => hud.updateHud(true),
    gbrCalls: () => gbrCalls,
    gcsCalls: () => gcsCalls,
    resetGbr: () => { gbrCalls = 0; gcsCalls = 0; for (const el of [els.announce, $("btn-boost"), gaps, top]) el._gbr = 0; },
    $,
    misses: () => hud.laneRectMisses(),
    resetMisses: () => hud.resetLaneRectMisses(),
    advance: (ms) => { now += ms; },
    poke: (el, w, h) => {
      const entry = { target: el, contentRect: { width: w, height: h }, borderBoxSize: [{ inlineSize: w, blockSize: h }] };
      for (const ro of ros) ro.fn([entry]);
    },
  };
}

test("source: lane memo buckets gaps empty/non-empty; caches rects; invalidateFit clears", () => {
  const hud = read("js/ui/hud.js");
  const js = read("js/ui/hud-radio-lane.js");   // the lane left hud.js whole (#3261)
  assert.match(js, /function laneRect\b/, "laneRect caches getBoundingClientRect");
  assert.match(js, /gapBit/, "gap empty/non-empty bit is in the layout key");
  assert.doesNotMatch(
    js.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, ""),
    /els\.gapA\s*\?\s*\(els\.gapA\.textContent[^)]*\)\.length/,
    "gap textContent.length is no longer in the lane memo key",
  );
  assert.match(hud, /invalidateFit\([\s\S]*?invalidateLaneRects/, "invalidateFit drops the lane rect cache");
});

test("PERF: steady ticks + gap digit rolloff → 0 announceLane getBoundingClientRect", () => {
  const h = boot();
  // Settle fit + warm the lane cache (forced path always re-clips).
  for (let i = 0; i < 4; i++) h.force();
  h.resetMisses();
  h.resetGbr();

  // Steady 10 Hz ticks with gap seconds shrinking — same empty/non-empty bit.
  for (let i = 0; i < 12; i++) {
    h.rival.prog = h.player.prog + 100 - i;
    h.nat();
  }
  assert.equal(h.misses(), 0, "steady ticks after warm: 0 laneRect cache misses (0 gBCR from announceLane)");

  // Empty → non-empty is a real layout change (gaps chip appears / grows).
  h.els.gapA.textContent = "";
  h.els.gapB.textContent = "";
  h.nat();
  h.resetMisses();
  h.rival.prog = h.player.prog + 1000 + 300; // +1L spelling returns → nonempty
  h.nat();
  assert.ok(h.misses() >= 1, "gaps empty↔on re-measures via laneRect (stubbed gBCR)");

  // Re-warm on the "N.NNs" spelling so fitHud's gapLen key matches (a
  // "+1L"→"2.00s" length flip legitimately re-fits once). After that,
  // same-length digit rolloff must stay at 0 laneRect misses.
  h.rival.prog = h.player.prog + 100;
  for (let i = 0; i < 3; i++) h.force();
  h.nat(); // absorb the format into the fit key
  h.resetMisses();
  for (let i = 0; i < 10; i++) {
    h.rival.prog = h.player.prog + 100 + (i % 5);
    h.nat();
  }
  assert.equal(h.misses(), 0, "same-length digit rolloff after re-warm: 0 laneRect misses");

  h.resetMisses();
  h.hud.invalidateFit();
  assert.ok(h.misses() >= 1, "invalidateFit (MOVE & SIZE / scale) re-measures");

  h.resetMisses();
  h.force();
  assert.ok(h.misses() >= 1, "forced refresh always re-measures");
});


test("delayed primary packing invalidates the cached tyre lane rectangle", () => {
  const h = boot();
  const tyre = h.sb.document.createElement("div");
  h.sb.document.body.appendChild(tyre); h.els.tyre = tyre;
  tyre._rect = {left: 20, top: 100, right: 140, bottom: 140, width: 120, height: 40};
  for (let i = 0; i < 4; i++) h.force();
  h.nat(); h.resetMisses();
  tyre.style.setProperty("margin-top", "12px");
  h.nat();
  assert.ok(h.misses() > 0, "a packed tyre changes the lane's clipper geometry without a settings edit");
  h.resetMisses(); h.nat();
  assert.equal(h.misses(), 0, "the unchanged packed layout reuses the cache again");
});

// #2151: the 10 Hz block ran radioPaintedCollapse AFTER the tick's DOM writes,
// so every tick with a radio card up read #announce (and up to four clash
// targets) — a forced layout per tick on a real page. Same-key phone ticks
// also measured BOOST in _boostOnRightHalf four times (fitHud's pre-check, its
// phonePaintedClash, and phoneFitStampSync's two identical probes).
test("PERF #2151: phone ticks with a radio card up → no painted-collapse re-read, BOOST measured once per probe", () => {
  const h = boot({ phone: true });
  const boost = h.$("btn-boost");
  boost._rect = { left: 1180, top: 400, right: 1240, bottom: 460, width: 60, height: 60 };
  h.els.announce.textContent = "RADIO: BOX THIS LAP";
  assert.equal(h.els.announce.hidden, false, "the card is up");
  // Attribute each rect read to the function that made it (the frame above the stub).
  const by = {};
  for (const el of [h.els.announce, boost]) {
    const g = el.getBoundingClientRect;
    el.getBoundingClientRect = () => {
      const fn = (new Error().stack.split("\n")[2] || "").trim().split(" ")[1];
      by[el.id + ":" + fn] = (by[el.id + ":" + fn] || 0) + 1;
      return g();
    };
  }
  const reads = (k) => by[k] || 0;
  for (let i = 0; i < 4; i++) h.force();
  h.nat();
  for (const k in by) delete by[k];
  const N = 20;
  for (let i = 0; i < N; i++) h.nat();
  assert.ok(reads("announce:radioPaintedCollapse") <= 1,
    `radioPaintedCollapse read #announce ${reads("announce:radioPaintedCollapse")}× over ${N} ticks (want ≤ 1)`);
  // One measure in fitHud's same-key probe (shared with its phonePaintedClash),
  // one in phoneFitStampSync's post-write stamp probe.
  assert.ok(reads("btn-boost:_boostOnRightHalf") <= 2 * N,
    `_boostOnRightHalf measured BOOST ${reads("btn-boost:_boostOnRightHalf")}× over ${N} ticks (want ≤ ${2 * N})`);
  // A new message is a real change: it re-measures once, then caches again.
  h.els.announce.textContent = "RADIO: PUSH NOW";
  for (const k in by) delete by[k];
  for (let i = 0; i < N; i++) h.nat();
  const re = reads("announce:radioPaintedCollapse");
  assert.ok(re >= 1 && re <= 2, `new card text re-measures, then settles (${re}× over ${N} ticks)`);
  // A forced refresh (probes, jump) always measures.
  for (const k in by) delete by[k];
  h.force();
  assert.ok(reads("announce:radioPaintedCollapse") >= 1, "forced update measures");
});

// A quiet ResizeObserver is the phone's settled signal. The same-key backoff
// must not read layout on those ticks. A size change past the settle window
// dirties the observer and the probe runs again.
test("PERF: settled backoff skips fitHud layout reads; a dirty observer still probes", () => {
  const h = boot({ phone: true, ro: true });
  const boost = h.$("btn-boost");
  boost._rect = { left: 1180, top: 400, right: 1240, bottom: 460, width: 60, height: 60 };
  for (let i = 0; i < 4; i++) h.force();
  h.nat();
  h.poke(h.els.hudSectors, 220, 70);   // record a size while still inside the settle window
  h.resetGbr();
  for (let i = 0; i < 20; i++) h.nat();
  assert.equal(h.gbrCalls(), 0, "settled backoff: 0 getBoundingClientRect over 20 ticks");
  assert.equal(h.gcsCalls(), 0, "settled backoff: 0 getComputedStyle over 20 ticks");
  h.advance(500);
  h.poke(h.els.hudSectors, 260, 70);
  h.resetGbr();
  h.nat();
  assert.ok(h.gbrCalls() > 0, "dirty observer: the backoff probe reads layout again");
});

test("placed radio skips auto-lane inputs and remeasures immediately when restored", () => {
  const h = boot({ phone: true });
  const { document } = h.sb, root = document.documentElement;
  const tower = document.querySelector(".hud-top");
  let keyReads = 0;
  const lane = h.sb.HudRadioLane.create({ els: h.els }, {
    vpW: () => 844, vpH: () => 390, fitKey: () => { keyReads++; return "same"; },
    top: () => tower, docks: () => [], write: { hStyle() {}, hUnstyle() {}, hToggle() {} },
  });
  lane.announceLaneTick(root, false);
  assert.equal(keyReads, 1);
  document.body.setAttribute("data-radio-placed", "");
  h.els.announce.setAttribute("data-lane-collapsed", "");
  h.resetGbr();
  for (let i = 0; i < 32; i++) lane.announceLaneTick(root, false);
  lane.radioTopSlot(root, false);
  assert.equal(h.els.announce.hasAttribute("data-lane-collapsed"), false);
  assert.equal(keyReads, 1, "automatic placement inputs were not read");
  assert.equal(tower._gbr, 0, "placed card does not need the tower rectangle");
  document.body.removeAttribute("data-radio-placed");
  lane.announceLaneTick(root, false);
  assert.equal(keyReads, 2);
  assert.ok(tower._gbr > 0, "the first automatic tick drops the stale geometry");
});

test("radio top slot reads its obstacles before publishing lane styles", () => {
  const h = boot({ phone: true });
  const root = h.sb.document.documentElement, tower = h.sb.document.querySelector(".hud-top");
  const dock = h.sb.document.createElement("div"), button = h.sb.document.createElement("div");
  dock.appendChild(button);
  tower._rect = { left: 170, right: 380, top: 6, bottom: 56, width: 210, height: 50 };
  const events = [];
  button.getBoundingClientRect = () => {
    events.push("dock read");
    return { left: 690, right: 742, top: 18, bottom: 65, width: 52, height: 47 };
  };
  const lane = h.sb.HudRadioLane.create({ els: h.els }, {
    vpW: () => 844, vpH: () => 390, fitKey: () => "",
    top: () => tower, docks: () => [dock], write: {
      hStyle(el, name, value) { events.push(name); el.style.setProperty(name, value); },
      hUnstyle(el, name) { el.style.removeProperty(name); },
      hToggle(el, name, on) { el.classList.toggle(name, on); },
    },
  });
  lane.radioTopSlot(root, false);
  const firstWrite = events.indexOf("--announce-lane-x");
  assert.ok(firstWrite > 0, "fixture publishes changed root lane styles");
  assert.ok(events.lastIndexOf("dock read") < firstWrite, "the lane write does not invalidate style between obstacle reads");
  assert.equal(root.style.getPropertyValue("--radio-top-x"), "388.0px");
});

// #13112 m2: the lane key and the painted key keep their nodes, so steady ticks do no getElementById.
test("PERF #13112: announce lane getElementById count does not grow per tick", () => {
  const h = boot({ phone: true });
  h.els.announce.textContent = "RADIO: BOX THIS LAP";
  const doc = h.sb.document, rawById = doc.getElementById;
  const by = {};
  doc.getElementById = (id) => {
    const fn = (new Error().stack.split("\n")[2] || "").trim().split(" ")[1];
    by[fn] = (by[fn] || 0) + 1;
    return rawById(id);
  };
  const keyReads = () => (by.announceLaneLayoutKey || 0) + (by.radioPaintedKey || 0) + (by.node || 0);
  for (let i = 0; i < 4; i++) h.force();
  h.nat();
  const warm = keyReads();
  for (let i = 0; i < 10; i++) h.nat();
  assert.equal(keyReads(), warm, `lane/painted keys looked up nodes ${keyReads() - warm}x over 10 steady ticks (want 0)`);
  // A replaced node (detached) is re-resolved once, then cached again.
  const old = doc.getElementById("hud-rel"), parent = old.parentNode;
  const fresh = doc.createElement("div"); fresh.id = "hud-rel";
  parent.removeChild(old); parent.appendChild(fresh);
  for (const k in by) delete by[k];
  h.nat();
  const once = keyReads();
  assert.ok(once >= 1, "a detached node is looked up again");
  for (let i = 0; i < 10; i++) h.nat();
  assert.equal(keyReads(), once, "then cached again");
  doc.getElementById = rawById;
});

// #15497: a fullscreen <html> matches :modal, but it makes nothing inert, so it is no dialog.
function bootFullscreen({ dialog }) {
  const { document, byId } = makeDom();
  const root = document.documentElement, live = byId("announce-live");
  const open = [root];
  let dlg = null;
  if (dialog) {
    dlg = document.createElement("dialog");
    document.body.appendChild(dlg);
    open.push(dlg);
  }
  // mini-dom knows neither :modal nor :scope; answer both from the real child lists.
  const rawAll = document.querySelectorAll.bind(document);
  document.querySelectorAll = (sel) => (sel === ":modal" ? open.slice() : rawAll(sel));
  const twinOf = (el) => Array.from(el.children).find((c) => c.hasAttribute("data-announce-modal")) || null;
  for (const el of open) el.querySelector = (sel) => (sel === ":scope > [data-announce-modal]" ? twinOf(el) : null);
  const timers = [];
  const sb = {
    document, performance: { now: () => 1000 },
    // The page root on top is what an unfiltered UiLayers would say: the region must not follow it.
    UiLayers: { top: () => root },
    setTimeout: (fn) => timers.push(fn), clearTimeout() {},
  };
  vm.runInNewContext(src("js/ui/live-region.js"), sb, { filename: absSrc("js/ui/live-region.js") });
  return { say: (text) => { sb.LiveRegion.say(text, "flag"); timers.shift()(); }, root, live, dlg, twinOf };
}

test("fullscreen <html>, no dialog: the line goes to #announce-live and no twin is added (#15497)", () => {
  const h = bootFullscreen({ dialog: false });
  h.say("YELLOW FLAG");
  assert.equal(h.live.textContent, "YELLOW FLAG");
  assert.equal(h.twinOf(h.root), null, "no second region on the page root");
});

test("fullscreen <html> with a dialog open: the line goes to that dialog's twin (#15497)", () => {
  const h = bootFullscreen({ dialog: true });
  h.say("RED FLAG");
  assert.equal(h.twinOf(h.dlg)?.textContent, "RED FLAG");
  assert.equal(h.twinOf(h.root), null, "no second region on the page root");
  assert.notEqual(h.live.textContent, "RED FLAG", "the inert region stays quiet");
});
