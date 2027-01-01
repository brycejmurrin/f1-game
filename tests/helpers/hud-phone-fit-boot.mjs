// Mini-dom HUD boot for phone landscape fit pins (from hud-pins.test.mjs boot shape).
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "./root.mjs";
import { makeDom } from "./mini-dom.mjs";
import { absSrc } from "./abs-src.mjs";
import { loadDom } from "./dom-vm.mjs";
import { canvasCtx } from "./canvas-ctx.mjs";

const read = (name) => fs.readFileSync(path.join(ROOT, name), "utf8");
const src = (p) => read(p).replace(/^const\b/gm, "var");
const R = (left, top, w, h) => ({ left, top, right: left + w, bottom: top + h, width: w, height: h });

const TOKENS = (() => {
  const t = {};
  for (const [, k, v] of read("css/tokens.css").matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)) if (!(k in t)) t[k] = v.trim();
  return t;
})();

/** Touch phone HUD with dock columns; caller sets _rect on key pieces before refit. */
export function bootHudPhone({ W = 852, H = 393, scale = 1.5, broadcast = false } = {}) {
  const dom = makeDom();
  const rawCreate = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = rawCreate(tag);
    if (String(tag).toLowerCase() === "canvas") el.getContext = () => canvasCtx();
    return el;
  };
  const insets = { "--sal": "47px", "--sar": "47px", "--sat": "0px", "--sab": "21px", "--hud-btn-floor": "0.82" };
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, WeakSet, RegExp, Date,
    parseFloat, parseInt, isFinite, Infinity,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: dom.document, innerWidth: W, innerHeight: H, devicePixelRatio: 1,
    M4: { clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)) },
    PhysicsConsts: { IDLE_RPM: 5000, MAX_RPM: 15000 },
    Ghost: { hasGhost: () => false, timeAt: () => null, at: () => null },
    Teams: { ink: (t) => t && t.color },
    GhostShare: { hasGuest: () => false, timeAt: () => null, at: () => null },
    TrackMaps: { drsZones: () => [], sectorColors: () => ["#ffd700", "#c0c0c0", "#cd9b5a"], drawStartFinish() {}, drawCarMarker() {} },
    setTimeout: () => 1, clearTimeout: () => {},
    performance: { now: () => 1000 },
    matchMedia: (q) => ({ matches: /portrait/.test(q) ? H > W : W >= H, addListener() {}, removeListener() {} }),
    getComputedStyle: () => ({
      getPropertyValue: (k) => insets[k] || TOKENS[k] || "",
      columnGap: "8px", rowGap: "8px", transform: "none", position: "static",
    }),
  };
  sb.window = sb;
  vm.runInNewContext(src("js/ui/live-region.js"), sb, { filename: absSrc("js/ui/live-region.js") });
  vm.runInNewContext(src("js/ui/hud-minimap.js"), sb, { filename: absSrc("js/ui/hud-minimap.js") });
  loadDom(sb);
  vm.runInNewContext(src("js/ui/hud-layout-pack.js"), sb, { filename: absSrc("js/ui/hud-layout-pack.js") });   // the overlap rule the HUD files share (#14379)
  vm.runInNewContext(src("js/ui/hud-radio-lane.js"), sb, { filename: absSrc("js/ui/hud-radio-lane.js") });
  loadDom(sb);
  vm.runInNewContext(src("js/race/race-control.js").replace(/^const RaceControl\b/m, "var RaceControl"), sb, { filename: absSrc("js/race/race-control.js") });
  vm.runInNewContext(src("js/ui/hud-readouts.js"), sb, { filename: absSrc("js/ui/hud-readouts.js") });
  loadDom(sb);
  vm.runInNewContext(src("js/ui/hud-fit.js"), sb, { filename: absSrc("js/ui/hud-fit.js") });
  vm.runInNewContext(src("js/ui/hud.js"), sb, { filename: absSrc("js/ui/hud.js") });
  vm.runInNewContext(src("js/race/overtake-mode.js"), sb, { filename: absSrc("js/race/overtake-mode.js") });

  const $ = (id) => dom.byId(id);
  const minimap = $("minimap");
  minimap.getContext = () => canvasCtx();
  const tyre = $("hud-tyre");
  const els = {
    pos: $("hud-pos"), lap: $("hud-lap"), time: $("hud-time"), best: $("hud-best"),
    speed: $("hud-speed-n"), minimap, hudSectors: $("hud-sectors"), flag: $("hud-flag"),
    tyre, gapA: $("hud-gap-ahead"), gapB: $("hud-gap-behind"), pausebtn: $("pausebtn"), btnCam: $("btn-cam"),
  };
  dom.document.body.classList.add("in-race");
  if (broadcast) dom.document.body.classList.add("hud-prof-broadcast");
  const player = {
    team: { id: "t1", color: [1, 0, 0] }, code: "YOU", rank: 1, lap: 1, lapTime: 12, best: Infinity,
    speed: 50, energy: 0.5, gear: 3, rpm: 5000, boostOn: false, otT: 0, otArmed: false,
    otE: 0, otEarned: false, aeroX: 0, xArmed: false, s: 10, prog: 10, retired: false,
  };
  const G = {
    els, player, cars: [player], ranked: [player], timeTrial: false, state: "race",
    lapsTarget: 5, track: { map: [[0, 0], [1, 1]], total: 100, def: {} },
    sectorLast: [null, null, null], sectorBests: [Infinity, Infinity, Infinity],
    fieldSectorBests: [Infinity, Infinity, Infinity], aeroZones: [{}], ttRecord: Infinity,
    fmtTime: (t) => String(t), dashKph: (v) => v * 3.6, vTop: () => 90, otEnabled: () => true, cssCol: () => "#f00",
  };
  G.tyres = { on: () => true, spent: () => 0.3, lapsLeft: () => 5 };
  const hud = sb.GameHud.create(G);
  const root = dom.documentElement;
  root.style.setProperty("--hud-scale", String(scale));
  root.style.setProperty("--hud-btn-scale", String(scale));

  const mk = (cls, parent) => {
    const e = dom.document.createElement("div");
    e.className = cls;
    (parent || dom.body).appendChild(e);
    return e;
  };
  const top = mk("hud-top"), bottom = mk("hud-bottom");
  const bar = dom.document.createElement("div");
  bar.id = "hud-dock";
  dom.body.appendChild(bar);
  const dockL = $("dock-left"), dockR = $("dock-right");
  for (const d of [dockL, dockR]) { if (d.parentNode) d.parentNode.removeChild(d); bar.appendChild(d); }
  mk("g", bottom); mk("e", bottom);
  const gaps = mk("hud-gaps");
  for (const g of [els.gapA, els.gapB]) { if (g.parentNode) g.parentNode.removeChild(g); gaps.appendChild(g); }

  tyre.hidden = false;
  const refit = () => { sb.GameHud.invalidateFit(); hud.updateHud(true); };
  return { dom, root, els, tyre, dockL, dockR, gaps, top, bar, refit, R, W, H, sb, hud };
}