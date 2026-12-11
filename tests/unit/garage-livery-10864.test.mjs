// #10864 — three garage livery rows. G001: finHandoff and coverBind recolour the
// fin mesh, so a draft that changes only one of them must rebuild the preview.
// G004: pickLivery keeps a numeric 0 (patternTaper's range starts at 0).
// G084: dropping the cold cover cancels its queued frame, so the next raise
// does not start a second coverTick loop.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadParts } from "../../tools/car/parts-sweep.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";

const M = loadParts();
const team = M.Teams.LIST[0];
const parts = M.Parts.getVisualTiers(M.Parts.DEFAULTS, team);

function build(liv) {
  return M.Car3D.build(liv.c1, liv.c2, { livery: liv, teamId: team.id, num: 7, parts });
}
function colsDiffer(a, b) {
  const ca = a.col, cb = b.col;
  if (ca.length !== cb.length) return true;
  for (let i = 0; i < ca.length; i++) if (ca[i] !== cb[i]) return true;
  return false;
}
function draftSkipsMesh() {
  const src = read("js/garage/setup-sheet.js");
  const start = src.indexOf("const MESH_FREE_DRAFT = {");
  const end = src.indexOf("let _livPreviewTimer");
  assert.ok(start >= 0 && end > start, "draftSkipsMesh moved — the skip is no longer beside MESH_FREE_DRAFT");
  const ctx = vm.createContext({});
  vm.runInContext(src.slice(start, end) + "\nthis.draftSkipsMesh = draftSkipsMesh;", ctx, { filename: absSrc("js/garage/setup-sheet.js") });
  return ctx.draftSkipsMesh;
}

test("G001 finHandoff and coverBind rebuild the preview mesh", () => {
  const skip = draftSkipsMesh();
  // Similar reds: contrast refuses c2 and paints the fin ink. White over dark:
  // saddleWrap moves the contrast block, so the fin flips from c2 to c1.
  const red = { id: "custom_draft", c1: [0.9, 0.1, 0.1], c2: [0.85, 0.12, 0.1], finHandoff: "match", coverBind: "independent" };
  const pale = { id: "custom_draft", c1: [1, 1, 1], c2: [0.05, 0.05, 0.08], finHandoff: "contrast", coverBind: "independent" };
  assert.equal(colsDiffer(build(red), build({ ...red, finHandoff: "contrast" })), true, "finHandoff contrast recolours fin vertices");
  assert.equal(colsDiffer(build(pale), build({ ...pale, coverBind: "saddleWrap" })), true, "coverBind saddleWrap recolours fin vertices under contrast");
  assert.equal(skip({ finHandoff: "match" }, { finHandoff: "contrast" }), false, "a finHandoff edit must bust the preview mesh");
  assert.equal(skip({ coverBind: "independent" }, { coverBind: "saddleWrap" }), false, "a coverBind edit must bust the preview mesh");
  for (const k of ["logo", "patternTaper", "patternOffset", "crestStyle", "finArt", "gripTint", "decalHalo"]) {
    assert.equal(skip({ [k]: "a" }, { [k]: "b" }), true, k + " stays mesh-free");
  }
});

function pickLivery() {
  const ctx = vm.createContext({ Object, Array });
  vm.runInContext(read("js/car/custom-liveries.js"), ctx, { filename: absSrc("js/car/custom-liveries.js") });
  return vm.runInContext("CustomLiveries.create({ store: {} }).pickLivery", ctx);
}

test("G004 pickLivery keeps a numeric 0 patternTaper", () => {
  const pick = pickLivery();
  const v = pick({
    id: "custom", c1: [0, 0, 0], c2: [1, 1, 1],
    patternTaper: 0, patternOffset: 0, patternRotation: 0, patternOpacity: 100, patternWidth: "",
  });
  assert.equal(v.patternTaper, 0);
  assert.equal(v.patternOffset, 0);
  assert.equal(v.patternRotation, 0);
  assert.equal(v.patternOpacity, 100);
  assert.equal(v.patternWidth, null, "an empty string is still absent");
  assert.equal(v.patternRepeat, null, "a missing field is still absent");
});

function coverPage() {
  const raf = [];
  const nodes = { carsetup: el("carsetup"), game: el("game") };
  nodes.carsetup.hidden = true;
  const document = {
    getElementById: (id) => nodes[id] || null,
    createElement: () => {
      const n = el("");
      return new Proxy(n, { set(o, k, v) { o[k] = v; if (k === "id" && v) nodes[v] = o; return true; } });
    },
  };
  const G = {
    state: "menu", setupPreviewOn: false, headlessMode: false, $: (id) => nodes[id] || null,
    gfx: {},
  };
  const ctx = vm.createContext({
    Math, Object, Array, JSON, document,
    Log: { info() {}, warn() {}, debug() {} },
    performance: { now: () => 0 }, navigator: {}, matchMedia: () => ({ matches: false }),
    setTimeout: () => 0, clearTimeout() {},
    requestAnimationFrame: (fn) => { raf.push(fn); return raf.length; },
    cancelAnimationFrame: (id) => { if (id > 0) raf[id - 1] = null; },
    Assets: { state: () => ({ supported: true, uploaded: true }) },
  });
  vm.runInContext(read("js/garage/prebuild.js"), ctx, { filename: absSrc("js/garage/prebuild.js") });
  const pre = vm.runInContext("GaragePrebuild", ctx).create(G, {
    gate: { warm: 0, garageWarm: 0, garageReady: false, garageKey: "" },
    setupCam: { prebuildKey: () => "k", previewKey: () => "k", prebuild: () => true, roomReady: () => false, release: () => true },
    ui: () => null, studio: () => null, worldReady: () => true, menuIdle: async () => false, menuSlice: async () => {},
  });
  let drew = false;
  const frame = pre.timed(() => drew);
  return {
    G, pre, nodes,
    pending: () => raf.filter(Boolean).length,
    open(from = "menu") { pre.markOpen(from); nodes.carsetup.hidden = false; G.setupPreviewOn = true; },
    frame(ok) { drew = ok; return frame(1 / 60); },
    tick() { for (const fn of raf.splice(0)) if (fn) fn(); },
  };
}
function el(id) {
  const kids = [];
  return {
    id, hidden: false, className: "", textContent: "", attrs: {}, style: { visibility: "" }, kids,
    setAttribute(k, v) { this.attrs[k] = v; },
    append(...n) { kids.push(...n); }, prepend(n) { kids.unshift(n); },
  };
}

test("G084 coverDown cancels the queued coverTick so the next raise is one loop", () => {
  const p = coverPage();
  p.open("menu");
  assert.equal(p.pending(), 1, "the tap queues one coverTick");
  p.frame(true);
  assert.equal(p.pre.state().cover, "down", "a native present drops the cover in that task");
  p.pre.markOpen("menu");
  assert.equal(p.pending(), 1, "the leftover frame is cancelled, so the next raise does not stack a second loop");
  p.tick();
  assert.equal(p.pending(), 1, "the one live loop requeues a single frame");
  assert.equal(p.pre.state().cover, "up");
});
