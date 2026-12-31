// #13822: HudLayoutPack's clearance memo — a pass may skip only when every box and flag it reads is unchanged.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadJs } from "../../tools/lib/game-vm.cjs";

const SRC = fs.readFileSync(absSrc("js/ui/hud-layout-pack.js"), "utf8").replace(/^const HudLayoutPack\b/m, "var HudLayoutPack");

function el(rect, attrs = {}) {
  return { hidden: false, isConnected: true, rect: { ...rect }, attrs: { ...attrs }, vis: "visible",
    getBoundingClientRect() { return this.rect; }, hasAttribute(a) { return a in this.attrs; } };
}

function setup() {
  const els = [el({ left: 10, top: 10, width: 40, height: 20 }), el({ left: 100, top: 50, width: 60, height: 30 })];
  const body = { className: "hud-prof-broadcast", attrs: {}, getAttribute(a) { return this.attrs[a] ?? null; } };
  const all = { length: 40 };
  const doc = { body, documentElement: { getAttribute: () => "shared" }, querySelectorAll: () => els, getElementsByTagName: () => all };
  const sb = { getComputedStyle: (e) => ({ visibility: e.vis }) };
  vm.runInNewContext(SRC, sb, { filename: absSrc("js/ui/hud-layout-pack.js") });
  const inset = { l: 0 }, view = { key: "helmet/broadcast" };
  const screenBounds = (W, H) => ({ left: 8 + inset.l, top: 8, right: W - 8, bottom: H - 8 });
  const api = sb.HudLayoutPack.create({ doc, vp: () => [852, 393], screenBounds, shownKey: () => view.key, ELEMENTS: [["rel", 0, "#hud-rel"]], clearObst: () => ".touchbtn" });
  return { memo: api.clearMemo, els, body, all, inset, view, doc };
}

test("clearMemo: no mark means no skip; an unchanged layout after a mark skips", () => {
  const { memo } = setup();
  assert.equal(memo.same(852, 393), false);
  memo.mark(852, 393);
  assert.equal(memo.same(852, 393), true);
});

test("clearMemo: a moved, resized, hidden or re-flagged box, a viewport or body change each force a pass", () => {
  const cases = [
    ({ els }) => { els[0].rect.left += 1; },
    ({ els }) => { els[1].rect.height = 44; },
    ({ els }) => { els[1].hidden = true; },
    ({ els }) => { els[0].vis = "hidden"; },
    ({ els }) => { els[0].attrs["data-hl-user"] = ""; },
    ({ els }) => { els[1].attrs["data-col-compact"] = ""; },
    ({ body }) => { body.className += " hud-cam-helmet"; },
    ({ body }) => { body.attrs["data-radio-placed"] = "1"; },
    ({ all }) => { all.length += 1; },   // a node added between passes
    ({ els }) => { els[0].isConnected = false; },
  ];
  for (const mutate of cases) {
    const s = setup();
    s.memo.mark(852, 393);
    mutate(s);
    assert.equal(s.memo.same(852, 393), false, String(mutate));
  }
  const s = setup();
  s.memo.mark(852, 393);
  assert.equal(s.memo.same(393, 852), false, "rotation");
});

test("clearMemo: drop() (any reset outside a pass) forgets the mark", () => {
  const { memo } = setup();
  memo.mark(852, 393);
  memo.drop();
  assert.equal(memo.same(852, 393), false);
});

test("clearMemo: a harness document it cannot read never skips", () => {
  const sb = { getComputedStyle: () => ({}) };
  vm.runInNewContext(SRC, sb, { filename: absSrc("js/ui/hud-layout-pack.js") });
  const memo = sb.HudLayoutPack.create({ doc: {}, vp: () => [852, 393], ELEMENTS: [], clearObst: () => "x" }).clearMemo;
  memo.mark(852, 393);
  assert.equal(memo.same(852, 393), false);
});

test("clearMemo: a safe-area or visual-viewport change at the same W and H forces a pass", () => {
  const { memo, inset } = setup();
  memo.mark(852, 393);
  assert.equal(memo.same(852, 393), true);
  inset.l = 47;   // notch swaps sides: landscape-left to landscape-right
  assert.equal(memo.same(852, 393), false);
});

test("clearMemo: a camera or preview switch with no DOM change forces a pass", () => {
  const { memo, view } = setup();
  memo.mark(852, 393);
  view.key = "chase/broadcast";
  assert.equal(memo.same(852, 393), false);
});

test("clearMemo: a node swapped for another at an equal element count forces a pass", () => {
  const { memo, els } = setup();
  memo.mark(852, 393);
  els[1].isConnected = false;   // removed; its replacement keeps the live count equal
  assert.equal(memo.same(852, 393), false);
});

// #15641: the fixed node lookups are kept between passes, and dropped when the HUD's nodes change.
function nodeDoc() {
  let btns = [];   // document order
  const mk = (id) => ({ id, isConnected: true, compareDocumentPosition(o) { return btns.indexOf(o) > btns.indexOf(this) ? 4 : 2; } });
  const all = { length: 40 }, asked = [];
  const byId = { "hud-rel": mk("hud-rel") };
  btns = [mk("a"), mk("b")];
  const doc = { getElementsByTagName: () => all, getElementById: (id) => byId[id] || null,
    querySelector: (s) => { asked.push(s); return byId[s.slice(1)] || null; },
    querySelectorAll: (s) => { asked.push(s); return btns.filter((b) => b.isConnected); } };
  const sb = {};
  vm.runInNewContext(SRC, sb, { filename: absSrc("js/ui/hud-layout-pack.js") });
  return { mk, all, asked, byId, doc, nodes: sb.HudLayoutPack.nodeTable(doc), setBtns: (b) => { btns = b; }, btns: () => btns };
}
const swap = (list) => Array.from(list, (e) => e.id).join();

test("nodeTable: an unchanged HUD is looked up once", () => {
  const h = nodeDoc();
  for (let i = 0; i < 2; i++) { assert.equal(h.nodes.get("#hud-rel"), h.byId["hud-rel"]); assert.equal(swap(h.nodes.list(".touchbtn")), "a,b"); }
  assert.deepEqual(h.asked, ["#hud-rel", ".touchbtn"]);
});

test("nodeTable: a replaced node, an added node and a moved node are each picked up", () => {
  const h = nodeDoc();
  h.nodes.get("#hud-rel"); h.nodes.list(".touchbtn");
  h.byId["hud-rel"].isConnected = false;   // replaced at an equal element count
  const next = h.byId["hud-rel"] = h.mk("hud-rel");
  assert.equal(h.nodes.get("#hud-rel"), next);
  h.btns()[1].isConnected = false; h.setBtns([h.btns()[0], h.mk("c")]);
  assert.equal(swap(h.nodes.list(".touchbtn")), "a,c", "a list member replaced");
  h.setBtns([...h.btns(), h.mk("d")]); h.all.length++;
  assert.equal(swap(h.nodes.list(".touchbtn")), "a,c,d", "a list member added");
  const [a, c, d] = h.btns();
  h.setBtns([c, a, d]);
  assert.equal(swap(h.nodes.list(".touchbtn")), "c,a,d", "a re-parent at an equal element count: document order changed");
});

test("nodeTable: a missing node is asked again, and a document with no element count keeps nothing", () => {
  const h = nodeDoc();
  assert.equal(h.nodes.get("#hud-strat"), null);
  h.byId["hud-strat"] = h.mk("hud-strat");
  assert.equal(h.nodes.get("#hud-strat"), h.byId["hud-strat"]);
  const bare = nodeDoc();
  delete bare.doc.getElementsByTagName;
  bare.nodes.get("#hud-rel"); bare.nodes.get("#hud-rel");
  assert.equal(bare.asked.length, 2);
});

/* ---- #15005 R2-31, R2-32, R2-35, R3-43: one HUD tick measures a box once ----
 * Each skip has its twin: when anything that places a box changed, the same call measures as before. */
const read = (p) => fs.readFileSync(absSrc(p), "utf8");

/** A node with real-enough attributes; `page.reads` counts its rect reads. */
function pageEl(page, rect, attrs = {}, children = []) {
  const map = new Map(Object.entries(attrs)), props = new Map();
  const n = {
    rect, children, words: "", isConnected: true, parentNode: null,
    get attributes() {
      const style = [...props].map(([k, v]) => k + ": " + v + ";").join(" ");
      return [...map, ...(style ? [["style", style]] : [])].map(([name, value]) => ({ name, value }));
    },
    get hidden() { return map.has("hidden"); }, set hidden(v) { if (v) map.set("hidden", ""); else map.delete("hidden"); },
    get className() { return map.get("class") || ""; },
    get textContent() { return n.words + children.map((c) => c.textContent).join(""); }, set textContent(v) { n.words = v; },
    getAttribute: (k) => map.get(k) ?? null, hasAttribute: (k) => map.has(k), setAttribute: (k, v) => map.set(k, String(v)),
    removeAttribute: (k) => map.delete(k), toggleAttribute: (k, on) => (on ? map.set(k, "") : map.delete(k)),
    classList: { contains: (c) => n.className.split(" ").includes(c) },
    style: { getPropertyValue: (k) => props.get(k) || "", setProperty: (k, v) => props.set(k, v), removeProperty: (k) => props.delete(k) },
    getElementsByTagName: () => children.flatMap((c) => [c, ...c.getElementsByTagName("*")]),
    getBoundingClientRect() { page.reads++; const [left, top, width, height] = n.rect; return { left, top, width, height, right: left + width, bottom: top + height }; },
  };
  for (const c of children) c.parentNode = n;
  return n;
}
const digits = (n) => { n.textContent = "+1.234"; };
/** Every change that can move a box, by the way the game writes it. */
const MOVES = {
  "a class on the node": (n) => n.setAttribute("class", "wide"),
  "a style on the node": (n) => n.style.setProperty("--hl-x", "12px"),
  "a word": (n) => { n.textContent = "LAP DOWN"; },
  "one more digit": (n) => { n.textContent = "+11.234"; },
  "a child hidden": (n) => { n.children[0].hidden = true; },
  "a grandchild's class": (n) => n.children[0].children[0].setAttribute("class", "big"),
  "a grandchild hidden": (n) => { n.children[0].children[0].hidden = true; },
};

function packPage() {
  const page = { reads: 0 }, kid = () => pageEl(page, [0, 0, 1, 1], { class: "row" }, [pageEl(page, [0, 0, 1, 1], { class: "cell" })]);
  const els = [pageEl(page, [10, 10, 40, 20], { class: "gaps" }, [kid()]), pageEl(page, [100, 50, 60, 30])];
  els[0].textContent = "+9.876";
  const html = pageEl(page, [0, 0, 852, 393]), body = pageEl(page, [0, 0, 852, 393], { class: "in-race" });
  html.style.setProperty("--hud-fit-stamp", "6");
  const all = { length: 40 }, frames = [], events = {};
  for (const e of els) e.compareDocumentPosition = () => 4;
  const doc = { body, documentElement: html, querySelectorAll: () => els, getElementsByTagName: () => all };
  const sb = { Object, Math, Dom: { isDesktop: () => true }, getComputedStyle: () => ({ visibility: "visible" }), requestAnimationFrame: (f) => frames.push(f),
    MutationObserver: class {}, addEventListener: (n, f) => { events[n] = f; }, visualViewport: { addEventListener: (n, f) => { events["vv " + n] = f; } } };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  loadJs(ctx, "js/ui/hud-layout-pack.js", { constToVar: true });
  let packs = 0;
  const api = sb.HudLayoutPack.create({ doc, vp: () => [852, 393], screenBounds: () => ({ left: 0, top: 0, right: 852, bottom: 393 }),
    ELEMENTS: [["rel", 0, "#hud-rel"]], clearObst: () => ".touchbtn", manuallyPlaced: () => false, resetClearance() { packs++; },
    clearReadouts() {}, clampAxis: () => 0, store: null, visitPackReadouts() {} });
  const follow = () => { page.reads = 0; packs = 0; api.schedulePackFollowUp(); while (frames.length) frames.shift()(); return { reads: page.reads, packs }; };
  api.watchPackUnhide();
  return { api, els, html, body, all, events, follow };
}

test("pack follow-up: nothing changed since the mark, or only digits and the fit stamp, reads no rect (R2-32)", () => {
  const p = packPage();
  p.api.clearMemo.mark(852, 393);
  assert.deepEqual(p.follow(), { reads: 0, packs: 0 });
  digits(p.els[0]);
  p.html.style.setProperty("--hud-fit-stamp", "7");
  p.els[0].children[0].setAttribute("aria-label", "gap");
  p.els[0].children[0].style.setProperty("--fill", "0.4");
  assert.deepEqual(p.follow(), { reads: 0, packs: 0 });
});

test("pack follow-up: anything that can move a box is measured, and a box that did move is packed (R2-32)", () => {
  const page = { ...MOVES, "a body class": (n, p) => p.body.setAttribute("class", "in-race hud-cam-helmet"),
    "a root variable": (n, p) => p.html.style.setProperty("--hud-z-top", "0.8"), "a node removed": (n) => { n.isConnected = false; } };
  for (const [name, change] of Object.entries(page)) {
    const p = packPage();
    p.api.clearMemo.mark(852, 393);
    change(p.els[0], p);
    const still = p.follow();
    assert.ok(still.reads > 0, name + ": measured");
    if (name in MOVES) {
      assert.equal(still.packs, 0, name + ": the boxes did not move, so nothing is packed");
      assert.equal(p.follow().reads, 0, name + ": and that answer is kept");
      change(p.els[0], p); p.els[0].setAttribute("data-again", ""); p.els[0].rect = [10, 10, 80, 20];
      assert.equal(p.follow().packs, 1, name + ": a wider box is packed");
    }
  }
  const p = packPage();
  p.api.clearMemo.mark(852, 393);
  p.api.clearMemo.drop();
  assert.equal(p.follow().packs, 1, "a dropped mark packs");
});

test("pack follow-up: a notch swap or a visual-viewport move at the same W and H is measured (R2-32)", () => {
  for (const name of ["orientationchange", "vv resize", "vv scroll"]) {
    const p = packPage();
    p.api.clearMemo.mark(852, 393);
    p.events[name]();
    assert.ok(p.follow().reads > 0, name);
  }
});

function lanePage() {
  const page = { reads: 0 }, kid = () => pageEl(page, [0, 0, 1, 1], { class: "row" }, [pageEl(page, [0, 0, 1, 1], { class: "cell" })]);
  const by = { announce: pageEl(page, [300, 70, 160, 40]), "hud-mirror": pageEl(page, [0, 0, 0, 0], { hidden: "" }) };
  by.announce.textContent = "BOX THIS LAP";
  const top = pageEl(page, [40, 8, 240, 54]), gaps = pageEl(page, [40, 80, 120, 40], {}, [kid(), kid()]);
  gaps.textContent = "+9.876";
  const dockL = pageEl(page, [0, 200, 140, 190], {}, [pageEl(page, [0, 200, 140, 190])]), dockR = pageEl(page, [712, 200, 140, 190], {}, [pageEl(page, [712, 200, 140, 190])]);
  const els = { gapA: gaps.children[0], gapB: gaps.children[1], hudSectors: pageEl(page, [640, 70, 200, 60]), minimap: pageEl(page, [40, 130, 100, 60]),
    announce: by.announce, pausebtn: pageEl(page, [800, 8, 40, 40]), btnCam: pageEl(page, [750, 8, 40, 40]) };
  const html = pageEl(page, [0, 0, 852, 393]), body = pageEl(page, [0, 0, 852, 393], { class: "in-race" });
  const document = { body, documentElement: html, getElementById: (id) => by[id] || null, querySelector: (s) => (s === ".hud-gaps" ? gaps : null) };
  const sb = { Object, Math, Map, document, Dom: { safeInsets: () => ({ l: 0, r: 0 }), isDesktop: () => false } };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  loadJs(ctx, "js/ui/hud-layout-pack.js", { constToVar: true });
  loadJs(ctx, "js/ui/hud-radio-lane.js", { constToVar: true });
  const f = { key: "a" };
  const lane = sb.HudRadioLane.create({ els }, { vpW: () => 852, vpH: () => 393, fitKey: () => f.key, top: () => top, docks: () => [dockL, dockR],
    write: { hStyle: (e, k, v) => e && e.style.setProperty(k, v), hUnstyle: (e, k) => e && e.style.removeProperty(k),
      hToggle: (e, c, on) => e.setAttribute("class", [...new Set([...e.className.split(" ").filter((x) => x !== c), ...(on ? [c] : [])])].join(" ")) } });
  const cost = (fn) => { page.reads = 0; fn(); return page.reads; };
  /** One tick: maybe the fit's own passes, then `writes`, then the two end-of-tick checks. Returns [lane, collapse] reads. */
  const tick = (fit, writes) => {
    if (fit) { f.key += "."; lane.dropLaneRects(); lane.announceLane(html); lane.radioPaintedCollapse(html); }
    writes?.();
    return [cost(() => lane.announceLaneTick(html)), cost(() => lane.radioPaintedCollapseTick(html))];
  };
  tick(true); tick(false);
  return { page, tick, gaps, body, html, by, dockL, lane, f };
}

test("radio lane: a fit's rects serve that tick's own lane and card checks; digits rolling over keep them (R2-31)", () => {
  const p = lanePage();
  assert.deepEqual(p.tick(true, () => digits(p.gaps)), [0, 0]);
  assert.deepEqual(p.tick(false), [0, 0], "a steady tick reads nothing, as before");
});

test("radio lane: anything the tick wrote that can move a box is measured after the fit (R2-31)", () => {
  for (const [name, change] of Object.entries(MOVES)) {
    const p = lanePage();
    const [lane, card] = p.tick(true, () => change(p.gaps));
    assert.ok(lane > 0 && card > 0, `${name}: lane ${lane}, card ${card}`);
  }
  const p = lanePage();
  assert.ok(p.tick(true, () => { p.by.announce.textContent = "YELLOW FLAG, SECTOR 2"; })[1] > 0, "a new message measures the card");
  assert.ok(p.tick(true, () => { p.by.announce.textContent = "YELLOW FLAG, SECTOR 3"; })[1] > 0, "even one digit of it");
});

test("radio lane: one fit serves one tick: a key that changes later, or an invalidate, measures (R2-31)", () => {
  const p = lanePage();
  p.tick(true);
  p.f.key = "later";
  assert.ok(p.tick(false)[0] > 0, "a key changed with no fit");
  p.lane.dropLaneRects(); p.lane.announceLane(p.html); p.lane.invalidateLaneRects();
  assert.ok(p.tick(false)[0] > 0, "invalidateLaneRects forgets the fit");
});

/** phoneFitStampSync alone, with `probes` counting its clash probes. */
function stamp(rel) {
  const source = read("js/ui/hud-fit.js"), start = source.indexOf("function phoneFitStampSync("), end = source.indexOf("\nfunction fitHud()", start);
  assert.ok(start >= 0 && end > start);
  const h = { probes: 0, root: { style: { getPropertyValue: () => "" }, dataset: {} } };
  const ctx = h.ctx = vm.createContext({
    Math, document: { documentElement: h.root }, Dom: { isDesktop: () => false }, dep: { HudRelative: rel },
    _hudTop: {}, _hudBottom: {}, _fitStamped: false, _fitClearSeq: 0, _fitPending: false, _fitKey: "k",
    _stampKey: "", _stampWait: 0, _stampClashKey: "", _stampClashRun: 0, FIT_CLASH_TRIES: 5,
    pickDocks() {}, els: {}, radioPaintedKey: () => "a", _boostOnRightHalf: () => null,
    gapPaintedDrop: () => false, gapMirrorDrop: () => false, nudgeAero() {}, phonePaintedClash: () => { h.probes++; return false; }, hStyle() {} });
  ctx.fitLets = ctx;
  vm.runInContext(source.slice(start, end), ctx, { filename: absSrc("js/ui/hud-fit.js") });
  h.tick = (probed, force = false) => { const n = h.probes; Object.assign(ctx, { probed, force }); vm.runInContext("_fitProbed = probed; phoneFitStampSync(1, force)", ctx); return h.probes - n; };
  h.settle = () => { h.tick(false); while (vm.runInContext("_stampWait", ctx) > 1) assert.equal(h.tick(false), 0); };
  return h;
}

test("stamp backstop: skipped only on a tick whose fitHud probed the same boxes and found them clear (R2-35)", () => {
  const h = stamp();
  h.settle();
  assert.equal(h.tick(true), 0, "one probe a tick");
  h.settle();
  assert.ok(h.tick(false) > 0, "no probe by fitHud: the backstop probes");
  h.settle();
  assert.ok(h.tick(true, true) > 0, "a forced sync always probes");
  h.settle(); h.root.dataset.gapMir = "1";
  assert.ok(h.tick(true) > 0, "a parked gap strip is released only by the backstop");
  delete h.root.dataset.gapMir;
  h.settle(); h.ctx.els.aero = { style: { left: "4px" } };
  assert.ok(h.tick(true) > 0, "so is a nudged AERO");
});

test("stamp key: built from the key refit() returned, not from a second one (R3-43)", () => {
  let keys = 0, k = "r1";
  const h = stamp({ fitKey: () => { keys++; return k; }, refit: () => k, fitRows() {} });
  h.tick(false); h.tick(false);
  assert.equal(keys, 0);
  k = "r2";
  assert.ok(h.tick(false) > 0, "a changed REL key still probes");
  const off = stamp({ fitKey: () => { keys++; return "off"; }, refit: () => undefined, fitRows() {} });
  off.tick(false);
  assert.equal(keys, 1, "REL off: refit builds no key, so the stamp asks for it");
});
