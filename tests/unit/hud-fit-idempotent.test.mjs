/* fitHud must publish one --hud-z-top and measure with that same zoom.
 *
 * Under load, #minimap.currentCSSZoom can lag the published --hud-z-top by a
 * frame (Pages 37714419183: rect 87.11 = 110×zTop 0.792 while zoom read 0.704;
 * earlier 142 = 110×0.862/0.666). Dividing getBoundingClientRect by the stale
 * live zoom over/under-estimates the intrinsic map width and the next fit
 * flips between a high cap (~--hud-scale / uncapped) and the 0.4 floor.
 *
 * Run: node --test tests/unit/hud-fit-idempotent.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { bootHudPhone } from "../helpers/hud-phone-fit-boot.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { canvasCtx } from "../helpers/canvas-ctx.mjs";

const read = (name) => fs.readFileSync(path.join(ROOT, name), "utf8");
const src = (p) => read(p).replace(/^const\b/gm, "var");
const hudDepSlice = (hudSrc) => {
  const start = hudSrc.search(/const dep\s*=\s*Object\.freeze\(\{/);
  const tag = "});/*7923 m8*/";
  const end = hudSrc.indexOf(tag, start);
  assert.ok(start >= 0 && end > start);
  return hudSrc.slice(start, end + tag.length) + "\n";
};
const HUD_DEP_SLICE = hudDepSlice(read("js/ui/hud.js"));

const ALL_TOKENS = (() => {
  const t = {};
  for (const [, k, v] of read("css/tokens.css").matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)) if (!(k in t)) t[k] = v.trim();
  return t;
})();

const ctx2d = () => canvasCtx();

/** Re-run `paint` whenever `prop` is written on `root.style` (synchronous reflow).
 *  A box a test placed by hand (a rect `paint` did not produce) is the test's: it stays. */
function reflowOn(root, prop, paint, els) {
  const st = root.style, set = st.setProperty, rm = st.removeProperty;
  const reflow = () => {
    const own = new Map(els.filter((el) => el._rect && !el._rect._painted).map((el) => [el, el._rect]));
    paint();
    for (const [el, r] of own) el._rect = r;
  };
  st.setProperty = (k, v) => { set(k, v); if (k === prop) reflow(); };
  st.removeProperty = (k) => { rm(k); if (k === prop) reflow(); };
}

/** Compact short-landscape @ HUD SIZE 200 % — the ui-redesign flake shape. */
function bootFlipHarness(o = {}) {
  const INTRINSIC = o.intrinsic || { map: 110, top: 300, sectors: 140, gaps: 84 };
  const SCALE = o.scale == null ? 2 : o.scale;
  const W = o.W || 852, H = o.H || 393;
  const SAL = o.sal || 0, PLATE_TOP = o.plateTop == null ? 8 : o.plateTop, PLATE_IN = o.plateInset || 0, TOWER_H = o.towerH || 54;
  const dom = makeDom();
  if (o.fonts) dom.document.fonts = o.fonts;
  const rawCreate = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = rawCreate(tag);
    if (String(tag).toLowerCase() === "canvas") el.getContext = () => ctx2d();
    return el;
  };
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, WeakSet, RegExp, Date,
    parseFloat, parseInt, isFinite, Infinity,
    Log: o.log || { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false, DEBUG: 4 },
    document: dom.document, innerWidth: W, innerHeight: H, devicePixelRatio: 1,
    location: { search: o.search || "" }, URLSearchParams,
    M4: { clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)) },
    PhysicsConsts: { IDLE_RPM: 5000, MAX_RPM: 15000 },
    Ghost: { hasGhost: () => false, timeAt: () => null, at: () => null },
    GhostShare: { hasGuest: () => false, timeAt: () => null, at: () => null },
    TrackMaps: { drsZones: () => [], sectorColors: () => ["#ffd700", "#c0c0c0", "#cd9b5a"], drawStartFinish() {}, drawCarMarker() {} },
    setTimeout: o.setTimeout || (() => 1), clearTimeout: o.clearTimeout || (() => {}),
    performance: o.performance || { now: () => 1000 }, ResizeObserver: o.ResizeObserver,
    matchMedia: (q) => {
      const query = String(q || "");
      const maxW = /max-width:\s*(\d+)/.exec(query);
      const matches = !!o.portrait
        && /orientation:\s*portrait/.test(query)
        && (!maxW || W <= +maxW[1]);
      const m = { matches, addListener() {}, removeListener() {} };
      return o.media ? o.media(query, m) : m;
    },
    getComputedStyle: () => ({
      getPropertyValue: (k) => (o.tokens && k in o.tokens ? o.tokens[k] : (ALL_TOKENS[k] || "")),
      columnGap: "0px", rowGap: "0px", transform: "none",
    }),
  };
  sb.window = sb;
  vm.runInNewContext(src("js/ui/live-region.js"), sb, { filename: absSrc("js/ui/live-region.js") });
  vm.runInNewContext(src("js/ui/hud-minimap.js"), sb, { filename: absSrc("js/ui/hud-minimap.js") });   // GameHud.create builds its HudMinimap (#1656)
  loadDom(sb);
  vm.runInNewContext(src("js/ui/hud-layout-pack.js"), sb, { filename: absSrc("js/ui/hud-layout-pack.js") });   // the overlap rule the HUD files share (#14379)
  vm.runInNewContext(src("js/ui/hud-radio-lane.js"), sb, { filename: absSrc("js/ui/hud-radio-lane.js") });   // …and its HudRadioLane (#3261)
  loadDom(sb);
  vm.runInNewContext(src("js/race/race-control.js").replace(/^const RaceControl\b/m, "var RaceControl"), sb, { filename: absSrc("js/race/race-control.js") });   // flag LEVEL/LABEL/ID (#7930 m5)
  vm.runInNewContext(src("js/ui/hud-readouts.js"), sb, { filename: absSrc("js/ui/hud-readouts.js") });   // GameHud builds its sector painter from it (#6500)
  loadDom(sb);
  vm.runInNewContext(src("js/ui/hud-fit.js"), sb, { filename: absSrc("js/ui/hud-fit.js") });   // fitPass (#7923 m2a)
  vm.runInNewContext(src("js/ui/hud.js"), sb, { filename: absSrc("js/ui/hud.js") });
  vm.runInNewContext(src("js/race/overtake-mode.js"), sb, { filename: absSrc("js/race/overtake-mode.js") });

  const $ = (id) => dom.byId(id);
  const minimap = $("minimap");
  minimap.getContext = () => ctx2d();
  const els = {
    pos: $("hud-pos"), lap: $("hud-lap"), time: $("hud-time"), best: $("hud-best"),
    speed: $("hud-speed-n"), energy: $("hud-energy-fill"), ot: $("hud-ot"), aero: $("hud-aero"),
    btnOT: $("btn-ot"), btnAero: $("btn-aero"),
    gapA: $("hud-gap-ahead"), gapB: $("hud-gap-behind"), hudSectors: $("hud-sectors"),
    flag: $("hud-flag"), minimap, gear: $("hud-gear"), rpmFill: $("hud-rpm-fill"), tach: $("hud-tach"),
    announceLive: $("announce-live"), pausebtn: $("pausebtn"), btnCam: $("btn-cam"),
  };
  if (o.tyre) els.tyre = $("hud-tyre");   // #11675: the PLAN-vs-cluster cap reads els.tyre
  dom.document.body.classList.add("in-race");
  const player = {
    team: { id: "t1", color: [1, 0, 0] }, code: "YOU", rank: 1, lap: 1, lapTime: 12, best: Infinity,
    speed: 50, energy: 0.5, gear: 3, rpm: 5000, boostOn: false,
    otT: 0, otArmed: false, otE: 0, otEarned: false, aeroX: 0, xArmed: false, s: 10, prog: 10, retired: false,
  };
  const G = {
    els, player, cars: [player], ranked: [player], timeTrial: false, state: "race",
    lapsTarget: 5, track: { map: [[0, 0], [1, 1]], total: 100, def: {} },
    sectorLast: [null, null, null], sectorBests: [Infinity, Infinity, Infinity],
    fieldSectorBests: [Infinity, Infinity, Infinity], aeroZones: [{}], ttRecord: Infinity,
    fmtTime: (t) => String(t), dashKph: (v) => v * 3.6, vTop: () => 90, otEnabled: () => true,
    cssCol: () => "#f00",
  };
  const hud = sb.GameHud.create(G);
  const root = dom.documentElement;
  root.style.setProperty("--hud-scale", String(SCALE));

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
  for (const d of [dockL, dockR]) {
    if (d.parentNode) d.parentNode.removeChild(d);
    bar.appendChild(d);
  }
  const gear = mk("g", bottom), energy = mk("e", bottom);
  const gL = mk("gl", dockL), gR = mk("gr", dockR);
  const gaps = mk("hud-gaps");
  if (els.gapA.parentNode) els.gapA.parentNode.removeChild(els.gapA);
  if (els.gapB.parentNode) els.gapB.parentNode.removeChild(els.gapB);
  gaps.appendChild(els.gapA);
  gaps.appendChild(els.gapB);

  const liveZ = new Map();
  const R = (left, top_, w, h) => ({ left, top: top_, right: left + w, bottom: top_ + h, width: w, height: h });

  function paintAt(z, liveOverride) {
    const L = liveOverride == null ? z : liveOverride;
    const bz = Math.min(SCALE, 1);
    // o.quant / o.quantH: the sub-pixel width/height a real font adds at zoom z (metrics quantize with zoom).
    const tw = INTRINSIC.top * z + (o.quant ? o.quant(z) : 0), th = TOWER_H * z + (o.quantH ? o.quantH(z) : 0);
    top._rect = R((W - tw) / 2, 8 * z, tw, th);
    minimap._rect = R(10 * z + SAL, 8 * z, INTRINSIC.map * z, INTRINSIC.map * z);
    gaps._rect = R(10 * z + SAL + INTRINSIC.map * z + 8 * z, 8 * z, INTRINSIC.gaps * z, 40 * z);
    els.hudSectors._rect = R(W - 10 * z - SAL - PLATE_IN - INTRINSIC.sectors * z, PLATE_TOP, INTRINSIC.sectors * z, 72 * z);
    for (const el of [top, minimap, gaps, els.hudSectors]) el._rect._painted = true;
    gear._rect = R(100, 300, 250 * bz, 50 * bz);
    energy._rect = R(400, 300, 250 * bz, 50 * bz);
    bar._rect = R(0, 200, W, H - 200);
    dockL._rect = R(0, 200, 140, H - 200);
    dockR._rect = R(W - 140, 200, 140, H - 200);
    gL._rect = R(0, 200, 140, H - 200);
    gR._rect = R(W - 140, 200, 140, H - 200);
    if (els.tyre) { els.tyre.hidden = false; els.tyre._rect = R(...o.tyre); }
    for (const [el, zoom] of [
      [top, L], [minimap, L], [gaps, L], [els.hudSectors, L],
      [bottom, bz], [dockL, Math.max(1, SCALE)], [dockR, Math.max(1, SCALE)],
      [gL, Math.max(1, SCALE)], [gR, Math.max(1, SCALE)], [gear, bz], [energy, bz],
    ]) {
      liveZ.set(el, zoom);
      Object.defineProperty(el, "currentCSSZoom", {
        get: () => liveZ.get(el) ?? 1,
        configurable: true,
      });
    }
  }

  const pub = () => {
    const v = root.style.getPropertyValue("--hud-z-top");
    return v === "" ? SCALE : +v;
  };
  // A real DOM re-lays out when the band zoom is written (the fit's zoom-1 cap
  // pass reads that layout); static rects would hand it the old paint.
  reflowOn(root, "--hud-z-top", () => paintAt(pub()), [top, minimap, gaps, els.hudSectors]);
  paintAt(SCALE);
  for (let i = 0; i < 3; i++) hud.updateHud(true);
  const snap = () => ({
    zTop: root.style.getPropertyValue("--hud-z-top"),
    zBot: root.style.getPropertyValue("--hud-z-bot"),
    dockRW: root.style.getPropertyValue("--dock-r-w"),
    topH: root.style.getPropertyValue("--hud-top-h"),
  });

  return {
    SCALE, W, H, R, $, root, minimap, top, liveZ, pub, snap, sb, els,
    paintAt,
    invalidate() { sb.GameHud.invalidateFit(); },
    tick() { hud.updateHud(true); },
    /** One-frame lag: rects at published z, currentCSSZoom still at previous. */
    lagPass(prevLive) {
      const painted = pub();
      paintAt(painted, prevLive);
      sb.GameHud.invalidateFit();
      hud.updateHud(true);
      return pub();
    },
  };
}

test("fitHud: one-frame currentCSSZoom lag must not flip --hud-z-top between scale and the 0.4 floor", () => {
  const h = bootFlipHarness();
  const caps = [];
  let prevLive = h.SCALE;
  for (let i = 0; i < 10; i++) {
    const before = h.pub();
    const after = h.lagPass(prevLive);
    caps.push(+after.toFixed(3));
    prevLive = before;
  }
  const uniq = [...new Set(caps)];
  // Tip defect: consecutive passes alternate ~2 (uncapped/scale) and ≤0.5 (floor-bound).
  // Fixed: every pass publishes the same steady cap; never the 0.4 floor from a stale divisor.
  assert.ok(!uniq.includes(0.4),
    "stale currentCSSZoom must not drive the top cap onto the 0.4 floor; caps=" + JSON.stringify(caps));
  assert.equal(uniq.length, 1,
    "one-frame lag must not flip caps; got " + JSON.stringify(uniq) + " over " + JSON.stringify(caps));
});

test("fitHud: two back-to-back fits with unchanged inputs publish identical zTop and dock inset", () => {
  const h = bootFlipHarness();
  // Settle with matching live zoom.
  h.paintAt(h.pub());
  h.invalidate();
  h.tick();
  const a = h.snap();
  h.paintAt(h.pub()); // live matches published
  h.invalidate();
  h.tick();
  const b = h.snap();
  assert.deepEqual(b, a, "second fitHud must be a no-op when inputs and paint match");
  // And the published top zoom equals what #minimap would report when live is in sync.
  const want = +a.zTop || h.SCALE;
  assert.equal(h.minimap.currentCSSZoom, want,
    "published zTop must equal the effective #minimap zoom when paint is settled");
});

test("fitHud measures top-band intrinsics from the published --hud-z-top, not currentCSSZoom", () => {
  const fitSrc = read("js/ui/hud-fit.js");
  const fitAt = fitSrc.indexOf("function fitPass(");
  const fit = fitSrc.slice(fitAt, fitSrc.indexOf("\n// THE 3 s BACKSTOP", fitAt));
  assert.match(fit, /\bconst zTopPub\b/,
    "fitHud must name zTopPub as the published top-zoom measurement source");
  assert.match(fit, /wide\(els\.minimap,\s*zTopPub\)/,
    "minimap intrinsic must divide by zTopPub, not currentCSSZoom");
  assert.match(fit, /const zPaint = \(\) => \{[\s\S]*?Math\.min\(pub,\s*live\)/,
    "zPaint for painted dock clearance must be min(published, live), not published-only");
  const css = read("css/hud.css");
  assert.match(css, /#minimap[\s\S]*?transition-property:/,
    "top-band zoom group must not transition zoom (default all desyncs under load)");
});

/** 844x390 phone, cockpit: the tower 462 wide x 50 tall at y 8*z, the map and gap strip left of it, the
 *  sector plate on its own row at SCREEN y 56 (its zoom cancels) pushed inboard by the dock, --sar 47. */
const PHONE = { W: 844, H: 390, scale: 1, sal: 47, plateTop: 56, plateInset: 200, towerH: 50.2,
  intrinsic: { map: 110, top: 462.4, sectors: 46, gaps: 75.2 }, tokens: { "--sar": "47px", "--sal": "47px", "--sat": "0px" } };

test("fitHud: on touch the tower clears the sector plate's row without shrinking the whole band", () => {
  const h = bootFlipHarness(PHONE);
  const settle = (n) => { for (let i = 0; i < n; i++) { h.paintAt(h.pub()); h.invalidate(); h.tick(); } };   // a page repaints at the published zoom; the fixture does not
  settle(6);
  const z = h.pub();
  // The tower's bottom at the published zoom sits above the plate's top (56) by ROW_AIR.
  // +0.25px: --hud-z-top ceils onto a 0.01 grid (#2882), so a raw 0.928 publishes 0.93.
  const bottom = z * (8 + PHONE.towerH);
  assert.ok(bottom <= 56 - 2 + 0.25, "tower bottom " + bottom.toFixed(2) + " clears the plate's top at y 56");
  assert.ok(z > 0.85 && z < 1, "and the band is only as small as that row needs (" + z.toFixed(3) + "), not the old 0.575 read off the dock stand-off");
  // Stable: more ticks do not move it.
  settle(4);
  assert.equal(h.pub(), z, "the cap does not hunt");
});

test("fitHud: larger HUD SIZE never paints a smaller top band on the same phone viewport (#2882)", () => {
  // Live 844×390 pin-look: HUD 100 published 0.947 and HUD 200 published 0.945
  // (sub-pixel intrinsic noise). Ceil-to-0.01 makes both 0.95 so gearW is monotonic.
  const painted = [];
  for (const scale of [0.7, 1, 1.5, 2]) {
    const h = bootFlipHarness({ ...PHONE, scale });
    for (let i = 0; i < 8; i++) { h.paintAt(h.pub()); h.invalidate(); h.tick(); }
    painted.push({ scale, z: h.pub(), w: PHONE.intrinsic.top * h.pub() });
  }
  for (let i = 1; i < painted.length; i++) {
    assert.ok(painted[i].w + 1e-6 >= painted[i - 1].w,
      "HUD SIZE " + painted[i - 1].scale + " -> " + painted[i].scale + " shrank the tower: " + JSON.stringify(painted));
  }
  assert.match(read("js/ui/hud-fit.js"), /Math\.ceil\(cap \* 100/,
    "top/bot caps ceil onto a 0.01 grid so cross-scale noise cannot undercut");
});

test("fitHud: hiding the sector plate frees the row (touch), and a plate level with the tower is not a row to clear", () => {
  const run = (hidePlate) => {
    const h = bootFlipHarness(PHONE);
    for (let i = 0; i < 6; i++) {
      h.paintAt(h.pub());
      if (hidePlate) h.sb.document.getElementById("hud-sectors")._rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };   // SECTORS off / MINIMAL: no box, no row
      h.invalidate(); h.tick();
    }
    return h.pub();
  };
  assert.ok(run(true) >= run(false) - 1e-9, "removing the plate never needs more room (" + run(true) + " vs " + run(false) + ")");
  // A plate level with the tower shares its ROW: the vertical limit does not apply (the right-half budget does).
  const level = bootFlipHarness({ ...PHONE, plateTop: 8 });
  for (let i = 0; i < 6; i++) { level.paintAt(level.pub()); level.invalidate(); level.tick(); }
  assert.ok(level.pub() > 0.95, "a plate level with the tower is not a row to clear (" + level.pub() + ")");
});

/** 390×844 phone portrait @ HUD 150%. CSS stacks #minimap / .hud-gaps UNDER
 *  .hud-top (css/hud.css @media portrait and max-width 500px). The landscape
 *  capFor still charged map+gaps beside the tower against half the 390 px
 *  width and wrote --hud-z-top ~0.55 → 14×0.55 = 7.7 CSS px sector/tower type. */
const PORTRAIT_PHONE = {
  W: 390, H: 844, scale: 1.5, sal: 0, plateTop: 64, plateInset: 0, towerH: 50,
  portrait: true,
  // Real touch minimap is 128; four timing tiles are ~300 unzoomed. Landscape
  // capFor on this pair writes ~0.65 (14×0.65 = 9.1 px). The stacked portrait
  // path must beat the 10/14 floor.
  intrinsic: { map: 128, top: 300, sectors: 80, gaps: 75 },
};

test("fitHud: portrait phone does not charge the stacked map beside the tower, and keeps a 10 CSS px floor", () => {
  const h = bootFlipHarness(PORTRAIT_PHONE);
  for (let i = 0; i < 6; i++) { h.paintAt(h.pub()); h.invalidate(); h.tick(); }
  const z = h.pub();
  const painted = 14 * z;   // --fs-micro 14px × published --hud-z-top
  assert.ok(z >= 10 / 14 - 1e-9,
    "portrait --hud-z-top must stay at the 10/14 readable floor; got " + z + " (" + painted.toFixed(2) + "px)");
  assert.ok(painted >= 10 - 0.05,
    "tower / sector type at --fs-micro 14 must paint ≥ 10 CSS px; got " + painted.toFixed(2) + " at z=" + z);
  // Landscape capFor on this geometry is ~0.65. The stacked portrait budget
  // must beat that (map is under the tower, not in the half-width sum).
  assert.ok(z > 0.85, "portrait must not use the landscape half-width map+tower sum (z=" + z + ")");
});

test("portrait flag follows the sector plate after packing, then clears a hidden plate", () => {
  const h = bootFlipHarness(PORTRAIT_PHONE), sectors = h.$("hud-sectors");
  h.sb.HudLayout = { fit() { sectors._rect = h.R(248, 170, 38, 50); } };
  h.invalidate(); h.tick();
  assert.equal(h.root.style.getPropertyValue("--hud-sec-bottom"), "220.0px");
  h.sb.HudLayout.fit = () => { sectors.hidden = true; };
  h.invalidate(); h.tick();
  assert.equal(h.root.style.getPropertyValue("--hud-sec-bottom"), "0.0px");
});

/** A painted S3 x BOOST clash the fit cannot resolve: BOOST on the right half,
 *  the sectors plate hard over it, and no pass moves either rect. */
function forceUnresolvableClash(h) {
  const boost = h.$("btn-boost"), sectors = h.$("hud-sectors");
  boost.hidden = false;
  boost._rect = h.R(h.W - 100, 250, 80, 80);
  sectors.hidden = false;
  sectors._rect = h.R(h.W - 160, 240, 140, 72);
  let reads = 0;
  const raw = sectors.getBoundingClientRect;
  sectors.getBoundingClientRect = () => { reads++; return raw(); };
  return { boost, sectors, reads: () => reads };
}

test("fitHud: a small plate right of Boost does not trigger same-key collision retries", () => {
  const h = bootFlipHarness();
  const boost = h.$("btn-boost"), sec = h.$("hud-sectors");
  boost.hidden = false; boost._rect = h.R(h.W - 180, 200, 80, 80);
  sec.hidden = false; sec._rect = h.R(h.W - 80, 210, 60, 50);
  sec.setAttribute("data-hl-user", ""); sec.setAttribute("data-hl", "");
  let fits = 0;
  h.sb.HudLayout = { fit() { fits++; } };
  h.invalidate(); h.tick();
  const initial = fits;
  for (let i = 0; i < 5; i++) h.tick();
  assert.equal(fits, initial, "a non-overlapping saved plate does not reopen the full fitter");
});

test("fitHud: a same-key tick re-fits for a radio card over the sector plate by more than 0.5 px, not for less (#14379)", () => {
  for (const [name, dx, dy, want] of [
    ["touching in x", 100, 0, false], ["0.4 px in x", 99.6, 0, false], ["0.6 px in x", 99.4, 0, true],
    ["touching in y", 0, 40, false], ["0.4 px in y", 0, 39.6, false], ["0.6 px in y", 0, 39.4, true],
  ]) {
    const h = bootFlipHarness();
    const sec = h.$("hud-sectors"), card = h.els.announce = h.$("announce");
    sec.hidden = false; sec._rect = h.R(400, 100, 100, 40);
    card.hidden = true;
    let fits = 0;
    h.sb.HudLayout = { fit() { fits++; } };
    h.invalidate();
    for (let i = 0; i < 3; i++) h.tick();
    const settled = fits;
    card.hidden = false; card.removeAttribute("data-lane-collapsed");
    card._rect = h.R(400 + dx, 100 + dy, 100, 40);
    h.tick();
    assert.equal(fits > settled, want, name);
  }
});

// Font metrics quantize with zoom: the tower measured at zoom z is not INTRINSIC * z.
// Deterministic sub-pixel noise in z, the shape that let 844x390 settle at 0.95 from
// HUD 100 and 0.94 from HUD 200 when caps were measured at whatever zoom was painted.
const QUANT = (z) => 0.9 * Math.sin(z * 211) + 0.5 * Math.cos(z * 97);
const QUANT_H = (z) => 1.6 * Math.sin(z * 173);

test("fitHud: the top cap is measured at one canonical zoom, so HUD SIZE and the prior paint cannot move it (#2882)", () => {
  const settle = (h, n) => { for (let i = 0; i < n; i++) { h.paintAt(h.pub()); h.invalidate(); h.tick(); } };
  const painted = [];
  for (const scale of [0.7, 1, 1.25, 1.5, 2]) {
    const h = bootFlipHarness({ ...PHONE, scale, quant: QUANT, quantH: QUANT_H });   // the row cap binds: height noise
    settle(h, 8);
    const z = h.pub();
    painted.push({ scale, z, w: PHONE.intrinsic.top * z + QUANT(z) });
    // Re-fits from the settled paint publish the same number (no hunting between grid steps).
    for (let i = 0; i < 6; i++) { settle(h, 1); assert.equal(h.pub(), z, "re-fit moved the cap at HUD SIZE " + scale); }
    // A different prior paint (another zoom on screen, e.g. a resize) lands on the same cap.
    if (z < scale) { h.root.style.setProperty("--hud-z-top", String(Math.max(0.5, z - 0.07))); settle(h, 4); assert.equal(h.pub(), z, "path-dependent cap at HUD SIZE " + scale); }
  }
  const capped = painted.filter((p) => p.z < p.scale);
  assert.ok(capped.length >= 2, "precondition: the cap binds at two or more sizes " + JSON.stringify(painted));
  assert.equal(new Set(capped.map((p) => p.z)).size, 1, "one viewport, one cap at every size it binds: " + JSON.stringify(painted));
  for (let i = 1; i < painted.length; i++) {
    assert.ok(painted[i].z >= painted[i - 1].z && painted[i].w >= painted[i - 1].w,
      "HUD SIZE " + painted[i - 1].scale + " -> " + painted[i].scale + " shrank the tower: " + JSON.stringify(painted));
  }
});

test("fitHud: --hud-top-h is the PAINTED tower's height after the cap moves the zoom (#2941)", () => {
  // 667x375: the tower painted 48 px against a --hud-top-h measured under the previous zoom.
  const quantH = QUANT_H;
  for (const scale of [1, 2]) {
    const h = bootFlipHarness({ ...PHONE, scale, quant: QUANT, quantH });
    h.invalidate(); h.tick();   // one fit, straight from the boot paint (no settle loop)
    const z = h.pub(), want = (PHONE.towerH * z + quantH(z)) / z;
    assert.ok(z < scale, "precondition: the cap binds at HUD SIZE " + scale);
    const got = parseFloat(h.snap().topH);
    assert.ok(Math.abs(got - want) <= 0.06, "--hud-top-h " + got + " vs painted " + want.toFixed(2) + " at zoom " + z + " (HUD SIZE " + scale + ")");
  }
});

// #8348 / #7923 m14: the wide pass forces layout once per box per zoom, by default (no lab flag), on the
// owner's iPhone 15 windows (tests/data/phone-windows.json) and the 844x390 phone.
const WINDOWS = Object.entries(JSON.parse(read("tests/data/phone-windows.json")).windows)
  .filter(([, w]) => w.width > w.height)   // the landscape side-by-side model; portrait stacks the band
  .map(([id, w]) => ({ id, o: { ...PHONE, W: w.width, H: w.height, sal: w.insets.left,
    tokens: { "--sar": w.insets.right + "px", "--sal": w.insets.left + "px", "--sat": w.insets.top + "px" } } }))
  .concat([{ id: "w844-fixture", o: PHONE }]);

for (const { id, o } of WINDOWS) {
  test(`fitHud reads one natural rect per top-band box at each zoom (${id})`, () => {
    const h = bootFlipHarness({ ...o, scale: 2, quant: QUANT, quantH: QUANT_H });
    const painted = h.pub();
    assert.ok(painted < 1, "the canonical and painted measurements must use different zooms");
    const boxes = [h.sb.document.querySelector(".hud-top"), h.minimap, h.$("hud-sectors")];
    const reads = boxes.map((el) => {
      const zooms = [], rect = el.getBoundingClientRect.bind(el);
      el.getBoundingClientRect = () => {
        // Count natural box reads. The raw post-write rects still check painted clearance.
        if (new Error().stack.includes("at layoutRect")) zooms.push(h.pub());
        return rect();
      };
      return zooms;
    });
    const before = h.snap();
    h.invalidate();
    h.tick();
    for (const zooms of reads) assert.deepEqual(zooms, [1, painted]);
    assert.equal(h.pub(), painted);
    assert.deepEqual(h.snap(), before, "a refit of an unchanged window publishes the same zooms, dock and tower height");
  });
}

test("fitHud still grows a map-only band when timing tiles are hidden", () => {
  const h = bootFlipHarness({ intrinsic: { map: 480, top: 0, sectors: 140, gaps: 84 } });
  h.root.style.setProperty("--hud-z-top", ".6");
  h.paintAt(.6);
  h.invalidate(); h.tick();
  assert.ok(h.pub() > .8, "visible map growth is measured even with no timing tower");
});

test("fitHud: an unresolvable painted clash backs off to the 3 s cadence after a few tries", () => {
  const h = bootFlipHarness();
  const c = forceUnresolvableClash(h);
  h.invalidate();
  h.tick();   // key changed: the full fit, the first time this clash is seen
  const perTick = [];
  for (let i = 0; i < 40; i++) {
    const before = c.reads();
    h.tick();
    perTick.push(c.reads() - before);
  }
  // Reads per tick = the tick's own baseline + (if it ran) the full fit's passes.
  const tries = perTick.slice(0, 5), late = perTick.slice(8, 29);   // 29 < the 30-tick same-key window
  assert.ok(Math.min(...tries) > 0, "the first ticks still try to resolve it: " + JSON.stringify(perTick));
  const max = Math.max(...late);
  assert.ok(max < Math.min(...tries),
    "after the tries are spent a tick must not re-run the fit: " + JSON.stringify(perTick));
  // A changed key (resize) starts the tries again.
  const tryAgain = (() => { const b = c.reads(); h.invalidate(); h.tick(); return c.reads() - b; })();
  assert.ok(tryAgain > max, "a key change re-fits at once: " + tryAgain + " vs " + max);
});

test("fitHud: --hud-fit-stamp is written once in steady state, and again after a clash clears", () => {
  const h = bootFlipHarness();
  const writes = [];
  const raw = h.root.style.setProperty.bind(h.root.style);
  h.root.style.setProperty = (k, v) => { if (k === "--hud-fit-stamp") writes.push(v); return raw(k, v); };
  for (let i = 0; i < 20; i++) h.tick();
  assert.ok(writes.length <= 1, "20 clash-free ticks wrote the stamp " + writes.length + " times: " + JSON.stringify(writes));
  const stamp = h.root.style.getPropertyValue("--hud-fit-stamp");
  assert.match(stamp, /^\d+$/, "a stamp is still published (the hud-layout spec waits on it)");
  // A clash voids the stamp; its clearing publishes a NEW one.
  const c = forceUnresolvableClash(h);
  h.invalidate();
  h.tick();
  assert.equal(h.root.style.getPropertyValue("--hud-fit-stamp"), "", "a clash voids the stamp");
  c.boost.hidden = true;
  for (let i = 0; i < 5; i++) h.tick();
  const after = h.root.style.getPropertyValue("--hud-fit-stamp");
  assert.match(after, /^\d+$/);
  assert.notEqual(after, stamp, "the stamp changes after a clash clears");
});

test("syncPhoneFit (the specs' probe) forces a fresh --hud-fit-stamp on every call, even in steady state", () => {
  const h = bootFlipHarness();
  for (let i = 0; i < 20; i++) h.tick();
  const read = () => h.root.style.getPropertyValue("--hud-fit-stamp");
  const settled = read();
  assert.match(settled, /^\d+$/);
  assert.equal(h.sb.GameHud.syncPhoneFit(), true, "clash-free: the probe reports a clear, stamped fit");
  const first = read();
  assert.match(first, /^\d+$/);
  assert.notEqual(first, settled, "a forced sync publishes a new stamp although nothing changed");
  h.sb.GameHud.syncPhoneFit();
  assert.notEqual(read(), first, "…and again on the next call: waiters need a fresh value each time");
});

test("fitHud: a steady tick skips the stamp probe, but a clash the key cannot see voids the stamp within the 3 s backstop (#2240)", () => {
  const h = bootFlipHarness();
  for (let i = 0; i < 40; i++) h.tick();
  assert.match(h.root.style.getPropertyValue("--hud-fit-stamp"), /^\d+$/);
  const c = forceUnresolvableClash(h);   // geometry moves; no fit-key input changes
  let voided = -1;
  for (let i = 0; i < 70 && voided < 0; i++) { h.tick(); if (h.root.style.getPropertyValue("--hud-fit-stamp") === "") voided = i; }
  assert.ok(voided >= 0 && voided <= 31, "stamp stayed clear over a painted clash for " + voided + " ticks");
  assert.ok(c.reads() > 0);
});

/* READ BEFORE WRITE (round-3 5-perf F2). The instruments (speed, gear, --rpm)
 * are written every frame; the 10 Hz tick's fitHud reads layout. Painted
 * first, they left the tree dirty and the fit's first viewport / rect read
 * forced a synchronous layout; gapForm and the end-of-tick key then read
 * innerWidth after the tick's own writes, which lays out on Android
 * (LocalDOMWindow::GetViewportSize). This harness models exactly that: any
 * DOM write marks the tree dirty, the next layout read (a rect, an offset /
 * client size, innerWidth / innerHeight) is a FORCED layout and cleans it, and
 * the browser cleans it between frames. A phone body (no `desktop` class). */
function bootOrderHarness({ events = true } = {}) {
  const W0 = 844, H0 = 390;
  const dom = makeDom();
  const state = { dirty: false, forced: 0, why: [], vw: W0, vh: H0, vpReads: 0, now: 1000 };
  const write = () => { state.dirty = true; };
  const read = (what) => { if (state.dirty) { state.forced++; state.why.push(what); state.dirty = false; } };
  const seen = new WeakSet();
  const instrument = (el) => {
    if (!el || seen.has(el)) return el;
    seen.add(el);
    let text = el.textContent;
    Object.defineProperty(el, "textContent", { configurable: true, get: () => text, set: (v) => { text = String(v); write(); } });
    let hidden = el.hidden;
    Object.defineProperty(el, "hidden", { configurable: true, get: () => hidden, set: (v) => { if (hidden !== !!v) write(); hidden = !!v; } });
    const cn = Object.getOwnPropertyDescriptor(el, "className");
    Object.defineProperty(el, "className", { configurable: true, get: cn.get, set: (v) => { write(); cn.set(v); } });
    const sp = el.style.setProperty, rp = el.style.removeProperty;
    el.style.setProperty = (k, v) => { write(); sp(k, v); };
    el.style.removeProperty = (k) => { write(); rp(k); };
    const cl = el.classList, tg = cl.toggle, add = cl.add, rm = cl.remove;
    cl.toggle = (c, f) => { const was = cl.contains(c), on = tg(c, f); if (was !== on) write(); return on; };
    cl.add = (...c) => { write(); add(...c); };
    cl.remove = (...c) => { write(); rm(...c); };
    el.dataset = new Proxy(el.dataset, {
      set: (t, k, v) => { write(); t[k] = v; return true; },
      deleteProperty: (t, k) => { write(); delete t[k]; return true; },
    });
    const gbcr = el.getBoundingClientRect;
    el.getBoundingClientRect = () => { read("rect"); return gbcr(); };
    for (const k of ["offsetHeight", "offsetWidth", "clientHeight", "clientWidth"]) {
      const d = Object.getOwnPropertyDescriptor(el, k);
      Object.defineProperty(el, k, { configurable: true, get: () => { read(k); return d.get.call(el); } });
    }
    return el;
  };
  const rawCreate = dom.document.createElement, rawById = dom.document.getElementById;
  dom.document.createElement = (tag) => {
    const el = instrument(rawCreate(tag));
    if (String(tag).toLowerCase() === "canvas") el.getContext = () => ctx2d();
    return el;
  };
  dom.document.getElementById = (id) => instrument(rawById(id));
  instrument(dom.documentElement); instrument(dom.body);
  const listeners = {};
  const on = (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); };
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, WeakSet, RegExp, Date,
    parseFloat, parseInt, isFinite, Infinity,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false, DEBUG: 4 },
    document: dom.document, devicePixelRatio: 1,
    M4: { clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)) },
    PhysicsConsts: { IDLE_RPM: 5000, MAX_RPM: 15000 },
    Ghost: { hasGhost: () => false, timeAt: () => null, at: () => null },
    GhostShare: { hasGuest: () => false, timeAt: () => null, at: () => null },
    TrackMaps: { drsZones: () => [], sectorColors: () => ["#ffd700", "#c0c0c0", "#cd9b5a"], drawStartFinish() {}, drawCarMarker() {} },
    setTimeout: () => 1, clearTimeout: () => {},
    performance: { now: () => state.now },
    matchMedia: () => ({ matches: false, addListener() {}, removeListener() {} }),
    getComputedStyle: () => ({
      getPropertyValue: (k) => { read("computed " + k); return ALL_TOKENS[k] || ""; },
      columnGap: "0px", rowGap: "0px", transform: "none",
    }),
  };
  for (const [k, sk] of [["innerWidth", "vw"], ["innerHeight", "vh"]]) {
    Object.defineProperty(sb, k, { configurable: true, enumerable: true,
      get: () => { state.vpReads++; read(k); return state[sk]; } });
  }
  if (events) {
    sb.addEventListener = on;
    sb.visualViewport = { addEventListener: (t, fn) => on("vv:" + t, fn) };
  }
  sb.window = sb;
  vm.runInNewContext(src("js/ui/live-region.js"), sb, { filename: absSrc("js/ui/live-region.js") });
  vm.runInNewContext(src("js/ui/hud-minimap.js"), sb, { filename: absSrc("js/ui/hud-minimap.js") });   // GameHud.create builds its HudMinimap (#1656)
  loadDom(sb);
  vm.runInNewContext(src("js/ui/hud-layout-pack.js"), sb, { filename: absSrc("js/ui/hud-layout-pack.js") });   // the overlap rule the HUD files share (#14379)
  vm.runInNewContext(src("js/ui/hud-radio-lane.js"), sb, { filename: absSrc("js/ui/hud-radio-lane.js") });   // …and its HudRadioLane (#3261)
  loadDom(sb);
  vm.runInNewContext(src("js/race/race-control.js").replace(/^const RaceControl\b/m, "var RaceControl"), sb, { filename: absSrc("js/race/race-control.js") });   // flag LEVEL/LABEL/ID (#7930 m5)
  vm.runInNewContext(src("js/ui/hud-readouts.js"), sb, { filename: absSrc("js/ui/hud-readouts.js") });   // GameHud builds its sector painter from it (#6500)
  loadDom(sb);
  vm.runInNewContext(src("js/ui/hud-fit.js"), sb, { filename: absSrc("js/ui/hud-fit.js") });   // fitPass (#7923 m2a)
  vm.runInNewContext(src("js/ui/hud.js"), sb, { filename: absSrc("js/ui/hud.js") });
  vm.runInNewContext(src("js/race/overtake-mode.js"), sb, { filename: absSrc("js/race/overtake-mode.js") });
  const $ = (id) => dom.document.getElementById(id);
  const minimap = $("minimap");
  const els = {
    pos: $("hud-pos"), lap: $("hud-lap"), time: $("hud-time"), best: $("hud-best"),
    speed: $("hud-speed-n"), energy: $("hud-energy-fill"), ot: $("hud-ot"), aero: $("hud-aero"),
    btnOT: $("btn-ot"), btnAero: $("btn-aero"),
    gapA: $("hud-gap-ahead"), gapB: $("hud-gap-behind"), hudSectors: $("hud-sectors"),
    flag: $("hud-flag"), minimap, gear: $("hud-gear"), rpmFill: $("hud-rpm-fill"), tach: $("hud-tach"),
    announceLive: $("announce-live"), pausebtn: $("pausebtn"), btnCam: $("btn-cam"),
  };
  minimap.getContext = () => ctx2d();
  dom.document.body.classList.add("in-race");
  const player = {
    team: { id: "t1", color: [1, 0, 0] }, code: "YOU", rank: 1, lap: 1, lapTime: 12, best: Infinity,
    speed: 50, energy: 0.5, gear: 3, rpm: 5000, boostOn: false,
    otT: 0, otArmed: false, otE: 0, otEarned: false, aeroX: 0, xArmed: false, s: 10, prog: 10, retired: false,
  };
  const G = {
    els, player, cars: [player], ranked: [player], timeTrial: false, state: "race",
    lapsTarget: 5, track: { map: [[0, 0], [1, 1]], total: 100, def: {} },
    sectorLast: [null, null, null], sectorBests: [Infinity, Infinity, Infinity],
    fieldSectorBests: [Infinity, Infinity, Infinity], aeroZones: [{}], ttRecord: Infinity,
    fmtTime: (t) => String(t), dashKph: (v) => v * 3.6, vTop: () => 90, otEnabled: () => true,
    cssCol: () => "#f00",
  };
  const hud = sb.GameHud.create(G);
  const R = (left, top_, w, h) => ({ left, top: top_, right: left + w, bottom: top_ + h, width: w, height: h });
  const mk = (cls, parent) => { const e = dom.document.createElement("div"); e.className = cls; (parent || dom.body).appendChild(e); return e; };
  const top = mk("hud-top"), bottom = mk("hud-bottom");
  const dockL = $("dock-left"), dockR = $("dock-right");
  const gear = mk("g", bottom), gL = mk("gl", dockL), gR = mk("gr", dockR);
  const paint = () => {
    const w = state.vw, h = state.vh;
    top._rect = R((w - 300) / 2, 8, 300, 54);
    minimap._rect = R(10, 8, 110, 110);
    els.hudSectors._rect = R(w - 150, 8, 140, 72);
    gear._rect = R(100, h - 90, 250, 50);
    dockL._rect = gL._rect = R(0, 200, 140, h - 200);
    dockR._rect = gR._rect = R(w - 140, 200, 140, h - 200);
  };
  paint();
  let n = 0;
  /** One rAF: the browser lays out between frames, then the race frame runs. */
  const frame = (dt = 16.7) => {
    state.dirty = false;
    player.speed = 50 + (n % 37); player.rpm = 6000 + (n * 97) % 8000; player.gear = 3 + (n % 4);
    player.lapTime = 12 + n * 0.0167; n++;   // the tick writes its lap clock every tick, as in a race
    const f0 = state.forced, r0 = state.vpReads;
    state.why.length = 0;
    hud.updateHud(false, dt);
    state.now += dt;
    return { forced: state.forced - f0, vpReads: state.vpReads - r0, why: state.why.slice() };
  };
  const resize = (w, h) => {
    state.vw = w; state.vh = h; paint();
    for (const fn of listeners.resize || []) fn({ type: "resize" });
  };
  return { frame, resize, state, paint, root: dom.documentElement, settle: () => { state.now += 5000; } };
}

test("HUD tick: fit reads run before the frame's instrument writes, and the viewport is cached (5-perf F2)", () => {
  const h = bootOrderHarness();
  for (let i = 0; i < 40; i++) h.frame();   // boot, first fits, the full-fit key settles
  h.settle();
  const frames = [];
  for (let i = 0; i < 120; i++) frames.push(h.frame());   // 2 s at 60 fps: ~20 ticks, incl. same-key re-measures
  const worst = Math.max(...frames.map((f) => f.forced));
  // At most the end-of-tick phoneFitStampSync measure, which intentionally
  // measures after REL / sector rows / announce land (tip: 2-3 per tick).
  assert.ok(worst <= 1,
    "a tick forced " + worst + " layouts: " + JSON.stringify(frames.filter((f) => f.forced > 1).slice(0, 2)));
  // #2240: a steady tick skips the post-write probe, so the forced layout is the 3 s backstop's, not every tick's.
  const forcedTicks = frames.filter((f) => f.forced === 1).length;
  assert.ok(forcedTicks <= 3, "steady ticks still force a layout each: " + forcedTicks + " of ~20");
  assert.ok(frames.filter((f) => f.vpReads === 0).length === frames.length, "no viewport reads");
  assert.equal(frames.reduce((a, f) => a + f.vpReads, 0), 0, "innerWidth / innerHeight are not read per tick once cached");
});

test("HUD viewport cache: a resize re-fits from the new size, and fit results match the live-read path", () => {
  const cached = bootOrderHarness({ events: true });
  const live = bootOrderHarness({ events: false });
  const run = (k) => { for (let i = 0; i < k; i++) { cached.frame(); live.frame(); } };
  const decls = (h) => JSON.stringify(h.root.style._decls);
  run(60);
  assert.equal(decls(cached), decls(live), "same published fit with the cache as with live reads");
  // A real resize event: the cached path re-reads and re-fits.
  cached.resize(932, 430); live.state.vw = 932; live.state.vh = 430; live.paint();
  // The next HUD tick re-reads it: at most one 100 ms period away, whatever the tick's phase (#15341).
  const after = [];
  for (let i = 0; i < 6; i++) { after.push(cached.frame().vpReads); live.frame(); }
  assert.ok(after.some((n) => n > 0), "the resize re-reads the viewport within one tick: " + after);
  run(30);
  assert.equal(decls(cached), decls(live), "same published fit after the resize");
  // Past the iOS settle window the cache stops reading again.
  cached.settle(); run(12);
  let reads = 0;
  for (let i = 0; i < 30; i++) reads += cached.frame().vpReads;
  assert.equal(reads, 0, "settled: no viewport reads per tick");
});


test("publishing a changed top-control zoom requests one subsequent full fit", () => {
  const fitSrc = read("js/ui/hud-fit.js");
  const start = fitSrc.indexOf('  set("--hud-z-dock", capDock, Math.max(btnFloor, btnScale));');
  const end = fitSrc.indexOf("  // Publish --dock-r-w in the FINAL", start);
  const publish = fitSrc.slice(start, end);
  assert.ok(start >= 0 && end > start);
  for (const [before, requested, cap, expected] of [
    [3, 3, 1.25, true], [1.25, 3, 1.25, false], [3, 3, 2, false],
    [1.25, 3, Infinity, true], [1.25, 3, 1.2504, false], [1.6, 3, 1.8, true],
  ]) {
    let painted = String(before);
    // fitPass and phoneFitStampSync both reach the shared lets through `fitLets`.
    const fitLets = { _fitKey: "settled", _fitWait: 30, _fitPending: false, _hudTop: {}, _hudBottom: {} };
    const ctx = vm.createContext({ Math, zDockPub: before, btnFloor: 1, btnScale: requested, capDock: cap, fitLets,
      get _fitKey() { return fitLets._fitKey; }, set _fitKey(v) { fitLets._fitKey = v; },
      get _fitWait() { return fitLets._fitWait; }, set _fitWait(v) { fitLets._fitWait = v; },
      get _fitPending() { return fitLets._fitPending; }, set _fitPending(v) { fitLets._fitPending = v; },
      root: { style: { getPropertyValue: () => painted } },
      set(prop, value, base) { painted = value >= base ? "" : String(Math.max(.4, Math.round(value * 1000) / 1000)); },
    });
    loadDom(ctx);
    vm.runInContext(HUD_DEP_SLICE + publish, ctx);
    assert.equal(ctx._fitKey, expected ? "" : "settled", `published top zoom ${before} → ${painted || requested}`);
    assert.equal(ctx._fitWait, expected ? 0 : 30, "unchanged clamped zoom keeps steady-state backoff");
    assert.equal(ctx._fitPending, expected, "changed effective zoom keeps the full fit pending");
    const stampStart = fitSrc.indexOf("function phoneFitStampSync(");
    const stampEnd = fitSrc.indexOf("\nfunction fitHud()", stampStart);
    assert.ok(stampStart >= 0 && stampEnd > stampStart);
    const styles = new Map();
    Object.assign(ctx, {
      document: { body: { classList: { contains: () => false } }, documentElement: ctx.root },
      _fitStamped: false, _fitClearSeq: 0,
      pickDocks() {}, els: {}, phonePaintedClash: () => false, radioPaintedKey: () => "", _stampKey: "", _stampWait: 0,
      _stampClashKey: "", _stampClashRun: 0, FIT_CLASH_TRIES: 5,
      hStyle(root, key, value) { styles.set(key, value); },
    });
    vm.runInContext(fitSrc.slice(stampStart, stampEnd), ctx);
    vm.runInContext("phoneFitStampSync(1)", ctx);
    assert.equal(styles.get("--hud-fit-stamp"), expected ? "" : "1",
      "clash-free geometry cannot publish settled while a full fit is pending");
    if (expected) {
      ctx._fitPending = false;
      vm.runInContext("phoneFitStampSync(1)", ctx);
      assert.equal(styles.get("--hud-fit-stamp"), "1", "completed full fit permits the stamp");
    }
  }
});

test("fitHud tracer: off by default it logs nothing; on, it logs one line per CHANGE of the published fit", () => {
  const lines = (on) => {
    const out = [];
    const h = bootFlipHarness({ log: { info() {}, warn() {}, error() {}, DEBUG: 4, enabled: () => on, debug: (ns, m) => out.push(m) } });
    for (let i = 0; i < 5; i++) { h.paintAt(h.pub()); h.invalidate(); h.tick(); }
    return out;
  };
  assert.deepEqual(lines(false), [], "flag off: not one record");
  const on = lines(true);
  assert.ok(on.length >= 1 && on.every((m) => m.startsWith("hudfit top=")), JSON.stringify(on));
  assert.equal(new Set(on).size, on.length, "a repeated state is not logged twice");
  assert.ok(on.length < 5, "a settled fit logs fewer lines than ticks: " + JSON.stringify(on));
});

test("fitHud dock pass: a sector plate ABOVE the dock is not on it (agrees with HudLayout.clearControls), a plate level with it still yields", () => {
  const run = (top) => {
    const h = bootFlipHarness();
    const sec = h.$("hud-sectors");
    sec.hidden = false;
    sec._rect = h.R(h.W - 160, top, 140, 72);   // right edge inside the dock's columns
    h.invalidate();
    for (let i = 0; i < 3; i++) h.tick();
    return sec.style.getPropertyValue("max-width") || (sec.style.maxWidth || "");
  };
  assert.equal(run(100), "", "plate above the buttons: no max-width clamp (the clamp ping-pongs with clearControls' --hl-x)");
  assert.notEqual(run(240), "", "plate level with the buttons still shrinks away from them");
});

test("fitHud leaves a manually sized sector plate to HudLayout and releases stale automatic width", () => {
  const h = bootFlipHarness();
  const sec = h.$("hud-sectors");
  Object.defineProperty(sec.style, "maxWidth", {
    get() { return this.getPropertyValue("max-width"); },
    set(v) { this.setProperty("max-width", v); },
    configurable: true,
  });
  sec.hidden = false;
  sec._rect = h.R(h.W - 160, 240, 140, 72);
  h.invalidate(); h.tick();
  assert.ok(sec.style.maxWidth, "automatic plate is constrained next to the dock");
  sec.setAttribute("data-hl-user", "");
  sec.setAttribute("data-hl", "");
  for (let i = 0; i < 4; i++) {
    h.invalidate(); h.tick();
    assert.equal(sec.style.getPropertyValue("max-width"), "", "saved plate keeps its intrinsic width on every fit");
  }
});


test("fitHud: intentional manual overlaps neither squeeze sectors nor reopen the fitter", () => {
  const h = bootFlipHarness();
  const { sectors } = forceUnresolvableClash(h);
  sectors.setAttribute("data-hl-user", "");
  // An explicit 0,0 / 100% entry is still manual, even without data-hl.
  let fits = 0;
  h.sb.HudLayout = { fit() { fits++; } };
  h.invalidate(); h.tick();
  const initial = fits;
  for (let i = 0; i < 10; i++) h.tick();
  assert.equal(fits, initial, "intentional overlap is not an automatic-fit failure");
  assert.equal(sectors.style.getPropertyValue("max-width"), "");
  assert.ok(h.root.style.getPropertyValue("--hud-fit-stamp"), "manual overlap does not void the settled stamp");
});

test("fitHud: a manually placed huge plate does not reduce the automatic top band's budget", () => {
  const small = bootFlipHarness(), huge = bootFlipHarness();
  for (const h of [small, huge]) {
    h.$("hud-sectors").setAttribute("data-hl-user", ""); h.$("hud-sectors").setAttribute("data-hl-v4", "");
  }
  huge.$("hud-sectors")._rect = huge.R(-10000, -10000, 20000, 20000);
  for (const h of [small, huge]) { h.invalidate(); h.tick(); }
  assert.equal(huge.pub(), small.pub(), "manual plate dimensions do not constrain other readouts");
});

// #2797: a custom property written on <html> restyles the whole document at the next layout read
// (13-16 ms on a phone), so a full fit that changes nothing must write nothing there — not a value
// and its undo. The cap pass used to publish its zoom-1 reads (and set the band zooms to 1) only for
// the paint pass to write them back.
test("fitHud: a steady same-key full fit writes no root custom property (#2797)", () => {
  const h = bootFlipHarness({ scale: 1, W: 1280, H: 720 });
  h.paintAt(h.pub());
  h.invalidate();
  h.tick();
  const st = h.root.style, set = st.setProperty, rm = st.removeProperty, writes = [];
  st.setProperty = (k, v) => { if (st.getPropertyValue(k) !== String(v)) writes.push(k + "=" + v); set(k, v); };
  st.removeProperty = (k) => { if (st.getPropertyValue(k) !== "") writes.push("-" + k); rm(k); };
  try {
    // 40 ticks cross the 30-tick same-key backstop: at least one full fit re-measures, unforced.
    for (let i = 0; i < 40; i++) h.tick();
  } finally { st.setProperty = set; st.removeProperty = rm; }
  assert.equal(h.root.style.getPropertyValue("--hud-z-top"), "", "precondition: the band is uncapped at HUD SIZE 100");
  assert.deepEqual(writes, [], "a re-fit of an unchanged layout must not touch <html>'s style");
});

// #15027 m3: body.className was in the fit key whole, so a fit that lit or dropped hud-radio-top (radioTopSlot runs
// inside the pass) stored a key that no longer matched the body, and the next tick ran the full fit again.
test("fitHud: a fit that flips hud-radio-top does not re-fit on the next tick (#15027)", () => {
  const h = bootFlipHarness({ scale: 1, W: 1280, H: 720 });
  h.paintAt(h.pub());
  h.invalidate();
  h.tick();
  const cl = h.sb.document.body.classList, lit = cl.contains("hud-radio-top");
  let fits = 0;
  const was = h.sb.HudLayout;
  h.sb.HudLayout = { ...was, fit(...a) { fits++; return was && was.fit ? was.fit(...a) : undefined; } };
  cl.toggle("hud-radio-top", !lit);   // what a pass that changed the slot leaves behind
  h.tick(); h.tick();
  assert.equal(fits, 0, "the class the fit owns is not a re-fit trigger");
  cl.toggle("hud-hidden", true); h.tick(); cl.toggle("hud-hidden", false); h.tick();
  assert.equal(fits, 1, "a class that does move the HUD still re-fits");
});

// #15027 m1/m3 on the shipped phone HUD: the helmet seed moves the flag and the mirror (HudLayout.apply marks a
// seeded piece data-hl + data-hl-user + data-hl-v4 + data-hl-seed),
// so both were in hlKey by `hidden`, and both sit under the ResizeObserver, which owed their show / hide a fit at
// the 3 s backstop. A piece the PLAYER placed keeps the key.
test("fitHud: a seeded flag or mirror showing and going is not in the fit key nor owed a backstop fit (#15027)", () => {
  const observers = [], clock = { t: 5000 };
  class MockRO { constructor(cb) { this.cb = cb; this.els = []; observers.push(this); } observe(el) { this.els.push(el); } disconnect() {} }
  const h = bootFlipHarness({ ResizeObserver: MockRO, performance: { now: () => clock.t } });
  const doc = h.sb.document, flag = h.$("hud-flag");
  const mir = h.$("hud-mirror") || doc.body.appendChild(Object.assign(doc.createElement("div"), { id: "hud-mirror" }));
  for (const el of [flag, mir]) { for (const a of ["data-hl", "data-hl-user", "data-hl-v4", "data-hl-seed"]) el.setAttribute(a, ""); el.hidden = true; }
  const sec = h.$("hud-sectors");
  sec.hidden = false; sec._rect = h.R(h.W / 2 + 150, 130, 140, 72);   // right of a short chip, under a long one
  let fits = 0;
  h.sb.HudLayout = { fit() { fits++; } };
  h.invalidate(); h.tick();
  for (let i = 0; i < 40; i++) h.tick();
  const ro = observers[0], size = (el, w, hh) => ro.cb([{ target: el, contentRect: { width: w, height: hh } }]);
  size(flag, 0, 0); size(mir, 0, 0);
  clock.t += 1000;   // past the settle window: a resize entry marks the fit dirty at once
  const quiet = fits, cl = doc.body.classList;
  flag.hidden = false; flag._rect = h.R(h.W / 2 - 80, 92, 160, 26); size(flag, 160, 26); h.tick();
  // A shown chip that WIDENS (YELLOW -> VIRTUAL SAFETY CAR) re-derives what hangs off it at the next tick.
  flag._rect = h.R(h.W / 2 - 200, 92, 400, 26); size(flag, 400, 26);
  assert.equal("flagLow" in h.root.dataset, false, "precondition: the short chip left the plate's columns free");
  h.tick();
  assert.equal(h.root.dataset.flagLow, "1", "the wider chip reaches the sector plate: data-flag-low within one tick");
  cl.toggle("hud-mirror-side", true); h.tick(); cl.toggle("hud-mirror-side", false); h.tick();
  mir.hidden = false; cl.toggle("hud-mirror-on", true); size(mir, 200, 50); h.tick();
  for (let i = 0; i < 35; i++) h.tick();
  mir.hidden = true; cl.toggle("hud-mirror-on", false); size(mir, 0, 0); h.tick();
  flag.hidden = true; size(flag, 0, 0);
  for (let i = 0; i < 35; i++) h.tick();
  assert.equal(fits, quiet, "seeded flag and mirror, on and off, across two backstops: no full fit");
  flag.removeAttribute("data-hl-seed"); h.invalidate(); h.tick();
  const placed = fits;
  flag.hidden = false; h.tick();
  assert.equal(fits, placed + 1, "a flag the player placed is still in the key");
});

// #7239 member 1: a clash phoneFitStampSync cannot clear re-ran up to 8 probe passes (rect reads, offsetHeight,
// getComputedStyle) on every 10 Hz tick, because a voided stamp never matched the skip key. fitHud bounds the same
// case with FIT_CLASH_TRIES; the stamp probe now does too, and probes again on a changed key or the 3 s backstop.
test("phoneFitStampSync: a clash it cannot clear is probed a bounded number of times per key, the stamp stays voided (#7239)", () => {
  const source = read("js/ui/hud-fit.js");   // the stamp probe lives in HudFit (#7923 m2b)
  const start = source.indexOf("function phoneFitStampSync(");
  const end = source.indexOf("\nfunction fitHud()", start);
  assert.ok(start >= 0 && end > start);
  const triesM = /const FIT_CLASH_TRIES = (\d+);/.exec(source);
  assert.ok(triesM, "FIT_CLASH_TRIES is the shared bound");
  let rects = 0, gapMirWrites = 0, radio = "a";
  const styles = new Map();
  const dataset = {};
  const root = { style: { getPropertyValue: () => "" }, dataset };
  const ctx = vm.createContext({
    Math, document: { documentElement: root }, Dom: { isDesktop: () => false },
    _hudTop: {}, _hudBottom: {}, _fitStamped: false, _fitClearSeq: 0, _fitPending: false, _fitKey: "k",
    _stampKey: "", _stampWait: 0, _stampClashKey: "", _stampClashRun: 0, FIT_CLASH_TRIES: +triesM[1],
    pickDocks() {}, els: {}, radioPaintedKey: () => radio, _boostOnRightHalf: () => null,
    gapPaintedDrop: () => { gapMirWrites++; dataset.gapMir = "1"; return false; }, gapMirrorDrop: () => false,
    nudgeAero() {},
    // One probe reads the painted boxes; the clash never clears.
    phonePaintedClash: () => { rects += 4; return true; },
    hStyle(el, key, value) { styles.set(key, value); },
  });
  ctx.fitLets = ctx;   // the moved probe reads the shared lets through fitLets
  vm.runInContext(HUD_DEP_SLICE + source.slice(start, end), ctx, { filename: absSrc("js/ui/hud-fit.js") });
  const ticks = (n) => { const r0 = rects; for (let i = 0; i < n; i++) vm.runInContext("phoneFitStampSync(1)", ctx); return rects - r0; };
  const perProbe = 4 * 9;   // the first probe and 8 passes
  const first = ticks(20);
  assert.ok(first <= (+triesM[1] + 1) * perProbe, `20 ticks of one unclearable clash read ${first} rects (cap ${(+triesM[1] + 1) * perProbe})`);
  assert.equal(styles.get("--hud-fit-stamp"), "", "the clash keeps the stamp voided");
  assert.equal(ticks(5), 0, "past the bound a steady clash reads nothing");
  const mir = gapMirWrites;
  ticks(5);
  assert.equal(gapMirWrites, mir, "an unchanged verdict leaves gapMir alone");
  assert.equal(dataset.gapMir, "1");
  radio = "b";
  assert.ok(ticks(1) > 0, "a changed key probes again");
  ticks(20);   // spend the new key's tries
  const backstop = ticks(60);   // ~6 s: the 30-tick backstop probes once or twice
  assert.ok(backstop > 0 && backstop <= 2 * perProbe, `the 3 s backstop still re-probes, bounded (${backstop})`);
  assert.ok(vm.runInContext("phoneFitStampSync(1, true), _stampClashRun", ctx) >= 1, "a forced sync always probes");
});

// #7687: bumpDock read --sar through getComputedStyle once per clash pass.
test("bumpDock: --sar is read once per phoneFitStampSync call, not once per clash pass", () => {
  const source = read("js/ui/hud-fit.js");
  const start = source.indexOf("function phoneFitStampSync("), end = source.indexOf("\nfunction fitHud()", start);
  let computed = 0, bumps = 0;
  const root = { style: { getPropertyValue: () => "" }, dataset: {} };
  const boost = { getBoundingClientRect: () => ({ left: 700, width: 40, height: 40 }) };
  const ctx = vm.createContext({
    Math, parseFloat, document: { documentElement: root },
    getComputedStyle: () => { computed++; return { getPropertyValue: () => "47px" }; },
    _hudTop: {}, _hudBottom: {}, _fitStamped: false, _fitClearSeq: 0, _fitPending: false, _fitKey: "k",
    _stampKey: "", _stampWait: 0, _stampClashKey: "", _stampClashRun: 0, FIT_CLASH_TRIES: 3,
    pickDocks() {}, els: {}, radioPaintedKey: () => "a", _boostOnRightHalf: () => boost, vpW: () => 844,
    gapPaintedDrop: () => false, gapMirrorDrop: () => false, nudgeAero() {}, _dockR: null,
    setDockRW() { bumps++; }, phonePaintedClash: () => true, hStyle() {},
  });
  loadDom(ctx);   // the real Dom: safeInsets reads this context's getComputedStyle
  ctx.fitLets = ctx;   // the moved probe reads the shared lets through fitLets
  vm.runInContext(HUD_DEP_SLICE + source.slice(start, end), ctx, { filename: absSrc("js/ui/hud-fit.js") });
  vm.runInContext("phoneFitStampSync(1, true)", ctx);
  assert.ok(bumps >= 2, "the clash loop ran several passes (" + bumps + ")");
  assert.equal(computed, 1, "one getComputedStyle for all passes");
});

// #11675 F1: --dock-r-w's BOOST read and the stamp probe's must agree on which half BOOST is in,
// so boostRightLeft is the injected _boostOnRightHalf, not a copy of it.
test("boostRightLeft and _boostOnRightHalf agree on BOOST's half, centre-x = half viewport included (#11675 F1)", () => {
  const hudSrc = read("js/ui/hud.js"), fitSrc = read("js/ui/hud-fit.js");
  const pStart = hudSrc.indexOf("function _boostOnRightHalf()"), pEnd = hudSrc.indexOf("\n}\n", pStart) + 3;
  const bStart = fitSrc.indexOf("const boostRightLeft = () => {"), bEnd = fitSrc.indexOf("\n  };\n", bStart) + 5;
  assert.ok(pStart >= 0 && pEnd > pStart && bStart >= 0 && bEnd > bStart);
  const W = 852, boost = { hidden: false, _r: null, getBoundingClientRect() { return this._r; } };
  const ctx = vm.createContext({ document: { getElementById: (id) => (id === "btn-boost" ? boost : null) }, vpW: () => W });
  vm.runInContext(hudSrc.slice(pStart, pEnd) + fitSrc.slice(bStart, bEnd), ctx, { filename: absSrc("js/ui/hud-fit.js") });
  const at = (cx, w = 80, h = 80, hidden = false) => {
    boost.hidden = hidden; boost._r = { left: cx - w / 2, right: cx + w / 2, width: w, height: h, top: 0, bottom: h };
    return { pred: !!vm.runInContext("_boostOnRightHalf()", ctx), left: vm.runInContext("boostRightLeft()", ctx) };
  };
  for (const [cx, w, h, hidden] of [[W / 2], [W / 2 - 0.5], [W / 2 + 0.5], [100], [800], [800, 0], [800, 80, 0], [800, 80, 80, true]]) {
    const r = at(cx, w, h, hidden);
    assert.equal(Number.isFinite(r.left), r.pred, `cx ${cx} w ${w} h ${h} hidden ${!!hidden}: predicate ${r.pred}, left ${r.left}`);
    if (r.pred) assert.equal(r.left, cx - (w ?? 80) / 2);
  }
  assert.equal(at(W / 2).pred, true, "centre exactly at half viewport is the RIGHT half for both");
});

// #11675 F1: the PLAN-vs-cluster cap now reads els.tyre and the shared span walk. Pinned on the tip
// before the change (714ca712): the fixture engages that cap (it is below the no-tyre value).
test("fitHud: the PLAN-vs-cluster bottom cap is unchanged by the span() refactor (#11675 F1)", () => {
  const capBot = (h) => h.root.style.getPropertyValue("--hud-cap").split(" ")[1];
  const without = bootFlipHarness({ scale: 2 });
  const h = bootFlipHarness({ scale: 2, tyre: [60, 300, 200, 50] });
  assert.ok(+capBot(h) < +capBot(without), `the tyre fixture engages the cap: ${capBot(h)} vs ${capBot(without)}`);
  // (375 cluster mid - 60 tyre left - 10 air) / (550 / 2 + 200): the same on 714ca712, before the refactor.
  assert.equal(capBot(h), "0.642");
  assert.equal(h.root.style.getPropertyValue("--hud-z-bot"), "0.65");
  assert.equal(capBot(without), "0.876");
});

// #15752: the pit cue joins the cluster and the band fell to 0.41, because a helmet-seeded TYRES (lifted to the top of the
// view) was still judged at its un-moved home over the cluster. 852x393, HUD 100%.
test("fitHud: a lifted helmet tyre chip does not shrink the bottom band when the pit cue shows (#15752)", () => {
  const zBot = (h) => +h.root.style.getPropertyValue("--hud-z-bot");
  const at = { scale: 1, tyre: [361, 8, 130, 50] };
  const near = bootFlipHarness(at);
  assert.ok(zBot(near) < 0.5, `the fixture engages the cap while the chip is dock-anchored: ${zBot(near)}`);
  near.els.tyre.setAttribute("data-hl-bottom", ""); near.els.tyre.setAttribute("data-hl-seed", "");
  near.invalidate(); near.tick();
  const none = bootFlipHarness({ scale: 1 });
  assert.equal(zBot(near), zBot(none), "the pit call paints at the size it has with no cue");
});

// #11675 F3: the ResizeObserver sees sizes only. A BOOST that slides left with no resize entry must still
// be probed at the 3 s backstop, not left for the settled skips (~30 s).
test("fitHud: a settled HUD still probes a position-only BOOST move within one backstop (#11675 F3)", () => {
  const observers = [];
  class MockRO { constructor(cb) { this.cb = cb; this.els = []; observers.push(this); } observe(el) { this.els.push(el); } disconnect() {} }
  const h = bootFlipHarness({ ResizeObserver: MockRO });
  const boost = h.$("btn-boost"), sec = h.$("hud-sectors");
  boost.hidden = false; boost._rect = h.R(h.W - 100, 250, 80, 80);
  sec.hidden = false; sec._rect = h.R(h.W - 300, 240, 140, 72);
  let fits = 0;
  h.sb.HudLayout = { fit() { fits++; } };
  h.invalidate(); h.tick();
  for (let i = 0; i < 40; i++) h.tick();
  assert.equal(observers.length, 1, "the fit runs its ResizeObserver");
  const quiet = fits;
  for (let i = 0; i < 31; i++) h.tick();
  assert.equal(fits, quiet, "a settled, clash-free backstop probes without a full fit");
  boost._rect = h.R(h.W - 220, 250, 80, 80);   // slid onto the plate; no resize entry fires
  let refit = -1;
  for (let i = 0; i < 32 && refit < 0; i++) { h.tick(); if (fits > quiet) refit = i; }
  assert.ok(refit >= 0 && refit <= 31, "the moved BOOST re-opened the fit within one backstop: " + refit);
});

// #11675 F4: gearSpeedShift stops the gear at limitLeft; the painted --hud-gear-clear must not round past it.
test("clearGearSpeed: the painted gear left is >= limitLeft at any band zoom (#11675 F4)", () => {
  const source = read("js/ui/hud-fit.js");
  const start = source.indexOf("  const GEAR_SPEED_AIR = 6;"), end = source.indexOf("\n  function create(", start);
  assert.ok(start >= 0 && end > start);
  for (const [z, dockR] of [[1, 93.37], [1.5, 91.04], [0.83, 87.77], [2, 90.01], [1.3, 88.88]]) {
    const props = { gear: new Map(), speed: new Map() }, root = new Map([["--hud-z-bot", String(z)]]);
    const style = (m) => ({ getPropertyValue: (k) => m.get(k) || "", setProperty: (k, v) => m.set(k, v), removeProperty: (k) => m.delete(k) });
    const box = (l, t, w, h) => ({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h });
    const gearR = box(100, 300, 60, 40), speedR = box(155, 300, 80, 40), dockRect = box(0, 200, dockR, 190);
    const el = (id, r, m) => ({ id, hidden: false, style: m ? style(m) : {}, hasAttribute: () => false, getBoundingClientRect: () => r });
    const nodes = { "hud-gearbox": el("hud-gearbox", gearR, props.gear), "hud-speed": el("hud-speed", speedR, props.speed), "dock-left": el("dock-left", dockRect) };
    const ctx = vm.createContext({
      Math, Number, parseFloat, globalThis: null, Dom: { isDesktop: () => false },
      document: { documentElement: { style: style(root) }, getElementById: (id) => nodes[id] || null },
      getComputedStyle: () => ({ display: "block", visibility: "visible" }),
    });
    ctx.globalThis = ctx;
    vm.runInContext(source.slice(start, end) + "\nclearGearSpeed();", ctx, { filename: absSrc("js/ui/hud-fit.js") });
    const css = props.gear.get("--hud-gear-clear");
    assert.ok(css, `z ${z}: the dock stops the gear`);
    const painted = gearR.left + parseFloat(css) * z, limit = dockR + 6;
    assert.ok(painted >= limit - 1e-9, `z ${z}: painted left ${painted} crosses limitLeft ${limit} (${css})`);
  }
});

// #11844 A1: phoneFitStampSync used `refit(force) || fitRows()`. refit returns undefined,
// so every phone tick fell through to fitRows and re-measured.
test("phoneFitStampSync: a steady tick after the first does not call fitRows (#11844)", () => {
  const source = read("js/ui/hud-fit.js");
  const start = source.indexOf("function phoneFitStampSync(");
  const end = source.indexOf("\nfunction fitHud()", start);
  assert.ok(start >= 0 && end > start);
  let rows = 0, seen = null;
  const rel = {
    fitKey: () => "steady",
    fitRows() { rows++; },
    refit(force) { if (force || rel.fitKey() !== seen) { seen = rel.fitKey(); rel.fitRows(); } },
  };
  const root = { style: { getPropertyValue: () => "" }, dataset: {} };
  const ctx = vm.createContext({
    Math, document: { documentElement: root }, Dom: { isDesktop: () => false },
    HudRelative: rel,
    _hudTop: {}, _hudBottom: {}, _fitStamped: false, _fitClearSeq: 0, _fitPending: false, _fitKey: "k",
    _stampKey: "", _stampWait: 0, _stampClashKey: "", _stampClashRun: 0, FIT_CLASH_TRIES: 5,
    pickDocks() {}, els: {}, radioPaintedKey: () => "a", _boostOnRightHalf: () => null,
    gapPaintedDrop: () => false, gapMirrorDrop: () => false, nudgeAero() {},
    phonePaintedClash: () => false, hStyle() {},
  });
  ctx.fitLets = ctx;
  vm.runInContext(HUD_DEP_SLICE + source.slice(start, end), ctx, { filename: absSrc("js/ui/hud-fit.js") });
  vm.runInContext("phoneFitStampSync(1)", ctx);
  assert.equal(rows, 1, "the first tick fits once through refit");
  for (let i = 0; i < 8; i++) vm.runInContext("phoneFitStampSync(1)", ctx);
  assert.equal(rows, 1, "a steady tick does not call fitRows");
});

// #11844 A2: each schedulePackFollowUp more than one frame apart armed its own 120 ms packNow.
test("schedulePackFollowUp keeps one trailing pack timer across frame-spaced bursts (#11844)", () => {
  const timers = [], frames = [];
  let packs = 0, seq = 0;
  const sb = {
    Object, Math,
    requestAnimationFrame(fn) { frames.push(fn); return frames.length; },
    setTimeout(fn) { const id = ++seq; timers.push({ id, fn, live: true }); return id; },
    clearTimeout(id) { const t = timers.find((x) => x.id === id); if (t) t.live = false; },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  vm.runInContext(read("js/ui/hud-layout-pack.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/ui/hud-layout-pack.js") });
  const pack = vm.runInContext("HudLayoutPack", ctx).create({
    doc: {}, vp: () => [844, 390], screenBounds: () => ({ left: 0, top: 0, right: 844, bottom: 390 }),
    ELEMENTS: [], manuallyPlaced: () => false, resetClearance() { packs++; }, clearReadouts() {},
    clampAxis: () => 0, store: null, visitPackReadouts() {},
  });
  const flush = () => { const batch = frames.splice(0, frames.length); for (const fn of batch) fn(); };
  for (let burst = 0; burst < 4; burst++) {
    pack.schedulePackFollowUp();
    pack.schedulePackFollowUp();
    flush();
    flush();
  }
  const pending = timers.filter((t) => t.live);
  assert.equal(pending.length, 1, "frame-spaced bursts leave one trailing pack timer");
  assert.equal(packs, 4, "each burst packs once before the trailing timer");
  pending[0].fn();
  assert.equal(packs, 5, "the one trailing timer packs once");
});

// #11844 A3: the ResizeObserver armed one settle timer per changed entry, and each set dirty
// even after a full fit had already cleared it.
test("fitHud: five settle-window resizes arm one timer and a following fit does not refit (#11844)", () => {
  const observers = [], timers = [];
  let seq = 0;
  const clock = { t: 5000 };
  class MockRO { constructor(cb) { this.cb = cb; this.els = []; observers.push(this); } observe(el) { this.els.push(el); } disconnect() {} }
  const h = bootFlipHarness({
    ResizeObserver: MockRO,
    performance: { now: () => clock.t },
    setTimeout(fn) { const id = ++seq; timers.push({ id, fn, live: true }); return id; },
    clearTimeout(id) { const t = timers.find((x) => x.id === id); if (t) t.live = false; },
  });
  assert.equal(observers.length, 1, "the boot fit starts the ResizeObserver");
  const targets = [0, 1, 2, 3, 4].map((id) => ({ id }));
  const entries = (w) => targets.map((target) => ({ target, contentRect: { width: w, height: 10 } }));
  const before = timers.length;
  observers[0].cb(entries(10));
  observers[0].cb(entries(40));
  const pending = timers.filter((t) => t.live);
  assert.equal(timers.length - before, 1, "five changed entries inside the window arm one timer");
  assert.equal(pending.length, 1);
  clock.t += 80;
  let fits = 0;
  h.sb.HudLayout = { fit() { fits++; } };
  h.invalidate();
  h.tick();
  const fitted = fits;
  assert.ok(fitted >= 1, "the following fit runs");
  for (const t of pending) if (t.live) t.fn();
  for (let i = 0; i < 40; i++) h.tick();
  assert.equal(fits, fitted, "the settle timer does not request another full fit after _fitAt moved");
});

// #14003 m3: a rotation whose tower reflows AFTER the viewport-key fit (a portrait camera cut) must not leave
// --hud-top-h stale through the 3 s same-key backoff: the orientation flip, and one settle window after it, re-fit.
test("fitHud: an orientation flip re-publishes --hud-top-h from the reflowed tower, now and one settle window later", () => {
  let mql = null;
  const timers = [];
  const h = bootFlipHarness({ setTimeout: (fn) => { timers.push(fn); return timers.length; },
    media: (q, m) => (q !== "(orientation: portrait)" ? m
      : Object.assign(m, { addEventListener(type, fn) { if (type === "change" && fn.name === "fitFlip") (mql ||= { listeners: [] }).listeners.push(fn); } })) });
  h.paintAt(h.pub()); h.invalidate(); h.tick();
  const before = h.snap().topH;
  assert.equal(mql?.listeners.length, 1, "the first full fit watches the orientation query once");
  h.invalidate(); h.tick();
  assert.equal(mql.listeners.length, 1, "a second fit adds no second listener");
  // The tower reflows taller with no viewport-key change (the stale shape the finding measured).
  const top = h.top, r = top._rect;
  const taller = () => { top._rect = { ...r, height: r.height + 40, bottom: r.bottom + 40, _painted: false }; };
  taller();
  h.tick();
  assert.equal(h.snap().topH, before, "without the flip the same-key backoff keeps the old height (fail-before shape)");
  mql.listeners.forEach((fn) => fn({ matches: true }));
  taller(); h.tick();
  const flipped = h.snap().topH;
  assert.notEqual(flipped, before, "the flip re-fits and re-publishes --hud-top-h");
  assert.ok(parseFloat(flipped) > parseFloat(before));
  // A second reflow inside the settle window is caught by the armed re-fit.
  top._rect = { ...r, height: r.height + 60, bottom: r.bottom + 60, _painted: false };
  h.tick();
  assert.equal(h.snap().topH, flipped, "backoff again until the settle timer fires");
  timers.forEach((fn) => fn());
  top._rect = { ...r, height: r.height + 60, bottom: r.bottom + 60, _painted: false };
  h.tick();
  assert.ok(parseFloat(h.snap().topH) > parseFloat(flipped), "the settle-window re-fit measures the late reflow");
});

// #14061: the settle window (FIT_SETTLE_MS) and the 3 s backstop decide WHEN the fit re-runs, never WHAT it
// publishes. One sectors resize delivered at different delays after a full fit settles on one layout, and
// HudFit.fitSettled() reads false while a re-fit is owed and true once the backstop fit ran.
function settleRun(delay, grow = 230) {
  const observers = [], timers = [];
  let seq = 0;
  const clock = { t: 5000 };
  class MockRO { constructor(cb) { this.cb = cb; observers.push(this); } observe() {} disconnect() {} }
  const intrinsic = { map: 110, top: 300, sectors: 140, gaps: 84 };
  const h = bootFlipHarness({ intrinsic, ResizeObserver: MockRO, performance: { now: () => clock.t },
    setTimeout(fn, ms) { const id = ++seq; timers.push({ id, fn, at: clock.t + (ms || 0), live: true }); return id; },
    clearTimeout(id) { const t = timers.find((x) => x.id === id); if (t) t.live = false; } });
  const step = (dt) => { clock.t += dt; for (const t of timers) if (t.live && t.at <= clock.t) { t.live = false; t.fn(); } h.tick(); };
  const sec = h.$("hud-sectors");
  const deliver = () => observers[0].cb([{ target: sec, contentRect: { width: intrinsic.sectors * h.pub(), height: 72 } }]);
  deliver();
  h.invalidate(); h.tick();
  for (let t = 0; t < delay; t += 10) step(10);
  intrinsic.sectors = grow; h.paintAt(h.pub()); deliver();
  const owed = h.sb.HudFit.fitSettled(), reads = {};
  for (let i = 1; i <= 60; i++) { step(100); reads[i * 100] = h.sb.HudFit.fitSettled(); }
  const out = { ...h.snap(), radioX: h.root.style.getPropertyValue("--radio-top-x"), cls: h.sb.document.body.className };
  return { out, owed, settledAt: (ms) => reads[ms], after: h.sb.HudFit.fitSettled() };
}

test("fitHud: a resize inside or outside the settle window settles on one layout (#14061)", () => {
  const runs = [20, 100, 390, 410, 900, 2000].map((d) => [d, settleRun(d)]);
  const want = JSON.stringify(runs[0][1].out);
  assert.notEqual(runs[0][1].out.zTop, "1.38", "the resize changes the published fit (control: 1.38 with no resize)");
  for (const [d, r] of runs) {
    assert.equal(JSON.stringify(r.out), want, `delay ${d} ms publishes the same layout`);
    assert.equal(r.owed.settled, false, `delay ${d} ms: a re-fit is owed right after the resize`);
    assert.equal(r.after.settled, true, `delay ${d} ms: settled once the backstop fit ran ${JSON.stringify(r.after)}`);
  }
});

// #14066 F3: a lap clock or gap digit re-dirties the observer in a live race. A box that drifts under
// FIT_CHURN_PX (24) of its size at the last full fit, after the settle window, owes no re-fit: settled stays
// true while `dirty` reads the churn. Inside the window it is owed only while the settle timer runs.
test("fitSettled: post-window text churn under 24 px is not owed; inside the window it is (#14066 F3)", () => {
  for (const d of [410, 900, 2000]) {
    const r = settleRun(d, 150);   // 140 -> 150 intrinsic: ~14 px at the published zoom
    assert.equal(r.owed.dirty, true, `delay ${d} ms: the observer saw the churn`);
    assert.equal(r.owed.settled, true, `delay ${d} ms: churn is not owed ${JSON.stringify(r.owed)}`);
    assert.equal(r.after.settled, true);
  }
  for (const d of [20, 100]) {
    const r = settleRun(d, 150);
    assert.equal(r.owed.settled, false, `delay ${d} ms: owed while the settle timer runs`);
    assert.equal(r.settledAt(500).settled, true, `delay ${d} ms: small churn is not owed once the timer fired`);
    assert.equal(r.after.settled, true);
    const big = settleRun(d, 230);
    assert.equal(big.settledAt(500).settled, false, `delay ${d} ms: a >24 px change stays owed after the timer`);
  }
});

/* #14457 H2: an empty dock is retried every tick only while one is due. */
const DOCK_PHONE = { W: 852, H: 393, scale: 1 };
/** The harness with a real button in each dock and `ticks(n)` = full fits run (each starts one zoom-1 cap pass). */
function dockHarness(o, { hidden = false, laid = false } = {}) {
  const h = bootFlipHarness(o), body = h.sb.document.body;
  const btns = ["btn-steer-left", "btn-brake"].map((id, i) => {
    const b = h.$(id); b.classList.add("touchbtn"); b.hidden = hidden;
    const grp = h.$(i ? "dock-right" : "dock-left").children[0];
    grp.appendChild(b);
    return { b, grp, box: grp._rect };
  });
  const empty = h.R(0, 0, 0, 0);
  const lay = (on) => { for (const { grp, box } of btns) grp._rect = on ? box : empty; };
  // paintAt re-lays every box on a top-zoom write; the dock keeps the state the test set.
  let up = laid;
  const paint = h.root.style.setProperty, unpaint = h.root.style.removeProperty;
  h.root.style.setProperty = (k, v) => { paint(k, v); lay(up); };
  h.root.style.removeProperty = (k) => { unpaint(k); lay(up); };
  lay(up);
  const probe = h.sb.document.querySelectorAll;   // fitHud re-reads the [data-hl] list once per full fit
  let fits = 0;
  h.sb.document.querySelectorAll = (sel) => { if (sel === "[data-hl]") fits++; return probe.call(h.sb.document, sel); };
  const ticks = (n) => { fits = 0; for (let i = 0; i < n; i++) h.tick(); return fits; };
  ticks(70);   // spend the boot's own retries
  return { ...h, body, btns, ticks, setLaid(on) { up = on; lay(on); } };
}

test("fitHud: with every dock button hidden one invalidateFit gives one full fit, landscape and portrait (#14457 H2)", () => {
  for (const o of [DOCK_PHONE, PORTRAIT_PHONE]) {
    const h = dockHarness(o, { hidden: true });
    h.invalidate();
    assert.equal(h.ticks(25), 1, (o.portrait ? "portrait" : "landscape") + ": no dock is coming, so nothing to retry");
  }
});

test("fitHud: portrait's fixed ladder and the retired wait have no dock box to wait for (#14457 H2)", () => {
  const p = dockHarness(PORTRAIT_PHONE);
  p.invalidate();
  assert.equal(p.ticks(25), 1, "portrait, buttons showing: position:fixed, the groups measure 0");
  const custom = dockHarness(PORTRAIT_PHONE);
  custom.$("dock-left").setAttribute("data-dock-custom", "");
  custom.invalidate();
  assert.ok(custom.ticks(25) > 20, "a custom portrait dock IS a box, so its late landing is still retried");
  const r = dockHarness(DOCK_PHONE);
  r.body.setAttribute("data-retired-wait", "");
  r.invalidate();
  assert.equal(r.ticks(25), 1, "retired wait: CSS takes the dock away");
  r.setLaid(true);
  r.body.removeAttribute("data-retired-wait");
  assert.ok(r.ticks(1) >= 1, "the dock's return re-fits on the next tick, not at the 3 s backstop");
});

test("fitHud: a landscape dock that lands two ticks late still gets its cap (#14457 H2)", () => {
  const h = dockHarness({ ...DOCK_PHONE, scale: 3 });
  h.root.style.setProperty("--hud-btn-scale", "3");
  const cap = () => h.root.style.getPropertyValue("--hud-z-dock");
  h.invalidate();
  assert.equal(h.ticks(2), 2, "a shown button with no box yet: retried every tick");
  assert.equal(cap(), "", "no dock, no cap");
  h.setLaid(true);
  h.ticks(1);
  assert.ok(+cap() > 0 && +cap() < 3, "the tick after it lands writes the cap; got " + cap());
});

// #15641: six safeInsets calls per fitPass were six computed-style reads, several right after root writes.
test("fitHud: safeInsets reads computed style at most twice per fitPass, landscape phone", () => {
  const h = bootFlipHarness({ tokens: { "--sal": "47px", "--sar": "47px", "--sat": "0px", "--sab": "21px" } });
  const real = h.sb.getComputedStyle;
  let reads = 0, calls = 0, passes = 0;
  h.sb.getComputedStyle = (el) => {
    const cs = real(el);
    return el === h.root ? { ...cs, getPropertyValue: (k) => { if (k === "--sal") { reads++; const st = new Error().stack; if (/\bfitPass\b/.test(st)) calls++; } if (k === "--hud-btn-floor") passes++; return cs.getPropertyValue(k); } } : cs;
  };
  const inner = vm.runInContext("Dom", h.sb).safeInsets;
  h.invalidate();
  const before = h.snap();
  h.tick();
  assert.equal(passes, 2, "precondition: one full fit is the cap pass and the paint pass");
  assert.ok(calls >= 1 && calls <= 2 * passes, calls + " reads in " + passes + " passes");
  assert.deepEqual(h.snap(), before, "the published fit is unchanged");
  const seen = reads;
  assert.equal(inner(h.root).l, 47);
  assert.equal(reads, seen + 1, "nothing is held once the fit returns");
});

// #15620 H2: a full fit whose cap inputs did not change keeps the last caps: no zoom-1 pass, one layout fewer.
/** The flip harness with a ResizeObserver and, unless `cold`, the inline-style text the memo compares. Counts, per
 *  fit, the layouts a rect read forces after a root write, and whether the zoom-1 cap pass ran. */
function costHarness({ cold = false, ...o } = {}) {
  const observers = [];
  class MockRO { constructor(cb) { this.cb = cb; observers.push(this); } observe() {} disconnect() {} }
  const intrinsic = { ...PHONE.intrinsic };
  const fontCbs = [], fonts = { ready: { then() {} }, addEventListener: (type, cb) => { if (type === "loadingdone") fontCbs.push(cb); } };
  const h = bootFlipHarness({ ...PHONE, fonts, tyre: [150, 300, 90, 40], scale: 1.5, intrinsic, ResizeObserver: MockRO, ...o });
  h.els.announce = h.sb.document.getElementById("announce");
  Object.defineProperty(h.els.tyre, "hidden", { get: () => false, set() {} });   // no tyre model here: the HUD hides the plate and paintAt shows it, every fit
  const st = h.root.style, decls = st._decls, st0 = { set: st.setProperty, rm: st.removeProperty };
  if (!cold) Object.defineProperty(st, "cssText", { get: () => Object.entries(decls).map(([k, v]) => k + ": " + v).join("; ") });
  const n = { forced: 0, canon: 0, dirty: false };
  st.setProperty = (k, v) => { if (decls[k] !== String(v)) n.dirty = true; if (k === "--hud-z-top" && String(v) === "1") n.canon++; st0.set(k, v); };
  st.removeProperty = (k) => { if (k in decls) n.dirty = true; st0.rm(k); };
  for (const el of [h.top, h.minimap, h.els.hudSectors, h.els.pausebtn, h.els.btnCam]) {
    const raw = el.getBoundingClientRect.bind(el);
    el.getBoundingClientRect = () => { if (n.dirty) { n.forced++; n.dirty = false; } return raw(); };
  }
  const fit = () => { Object.assign(n, { forced: 0, canon: 0, dirty: false }); h.invalidate(); h.tick(); return { forced: n.forced, canon: n.canon }; };
  const published = () => { const d = { ...decls }; delete d["--hud-fit-stamp"]; return JSON.stringify([Object.entries(d).sort(), { ...h.root.dataset }, h.sb.document.body.className, h.els.hudSectors.style.getPropertyValue("max-width")]); };
  return { h, intrinsic, fit, published, fontsLoaded: () => fontCbs.forEach((cb) => cb()), resized: (el, w) => observers[0].cb([{ target: el, contentRect: { width: w, height: 10 } }]) };
}

test("fitHud: an unchanged full fit skips the zoom-1 cap pass and publishes the same layout (#15620 H2)", () => {
  const memo = costHarness(), cold = costHarness({ cold: true });
  for (let i = 0; i < 5; i++) { memo.fit(); cold.fit(); }
  const was = cold.fit(), now = memo.fit();
  assert.ok(+memo.h.root.style.getPropertyValue("--hud-z-top") < 1, "precondition: the band is capped");
  assert.equal(was.canon, 1, "before: every full fit writes zoom 1 on <html>");
  assert.equal(now.canon, 0, "after: an unchanged one does not");
  assert.ok(was.forced >= 2 && now.forced <= was.forced - 2, `forced layouts per unchanged full fit: before ${was.forced}, after ${now.forced}`);
  assert.equal(memo.published(), cold.published());
});

test("fitHud: every input the cap pass reads drops the held caps, and the result equals a cold fit's (#15620 H2)", () => {
  const steps = {
    "the tower's width": (c) => { c.intrinsic.top += 9; },
    "the map's size": (c) => { c.intrinsic.map += 20; },
    "the gap strip's width": (c) => { c.intrinsic.gaps += 6; },
    "the sector plate's width": (c) => { c.intrinsic.sectors += 12; },
    "CAM's place": (c) => { c.h.els.btnCam._rect = c.h.R(700, 4, 60, 44); },
    "PAUSE's place": (c) => { c.h.els.pausebtn._rect = c.h.R(770, 4, 44, 44); },
    "a bottom piece the player placed": (c) => { const e = c.h.sb.document.querySelector(".e"); e.setAttribute("data-hl", ""); e.setAttribute("data-hl-user", ""); },
    "a map the player placed": (c) => { c.h.minimap.setAttribute("data-hl", ""); c.h.minimap.setAttribute("data-hl-user", ""); },
    "a saved SIZE": (c) => { c.h.top.setAttribute("data-hl", ""); c.h.top.style.setProperty("--hl-s", "1.2"); },
    "a radio call at the same painted box": (c) => { c.h.sb.document.getElementById("announce").textContent = "BOX BOX"; },
    "a flag at the same painted box": (c) => { c.h.sb.document.getElementById("hud-flag").textContent = "SC"; },
    "the tyre plate at the same painted box": (c) => { c.h.sb.document.getElementById("hud-tyre").textContent = "HARD"; },
    "a letter in the tower": (c) => { c.h.top.textContent = "WET"; },
    "HUD SIZE": (c) => { c.h.root.style.setProperty("--hud-scale", "0.7"); },
    "BUTTON SIZE": (c) => { c.h.root.style.setProperty("--hud-btn-scale", "1.3"); },
    "a body class": (c) => { c.h.sb.document.body.classList.add("hud-prof-broadcast"); },
    "a body attribute": (c) => { c.h.sb.document.body.dataset.hlSet = "helmet"; },
  };
  for (const [name, change] of Object.entries(steps)) {
    const memo = costHarness(), cold = costHarness({ cold: true });
    for (let i = 0; i < 5; i++) { memo.fit(); cold.fit(); }
    assert.equal(memo.fit().canon, 0, name + ": precondition, the caps are held");
    for (const c of [memo, cold]) { change(c); c.h.paintAt(c.h.pub()); }
    for (let i = 0; i < 4; i++) {
      const ran = memo.fit().canon; cold.fit();
      if (!i) assert.ok(ran >= 1, name + ": the cap pass runs on the first fit after the change");
      assert.equal(memo.published(), cold.published(), `${name}: fit ${i + 1} after the change`);
    }
  }
});

test("fitHud: digits rolling over keep the caps; a resized box or a late font drops them (#15620 H2)", async () => {
  const c = costHarness();
  for (let i = 0; i < 5; i++) c.fit();
  c.h.top.textContent = "1:23.4"; c.fit();
  c.h.top.textContent = "1:23.5";
  assert.equal(c.fit().canon, 0, "a lap clock's digit is the same width");
  const energy = c.h.sb.document.querySelector(".e");
  c.resized(energy, 100); c.fit();
  assert.equal(c.fit().canon, 0);
  c.h.sb.performance.now = () => 9e6;   // past the settle window: the observer marks the HUD dirty at once
  c.resized(energy, 160);
  assert.equal(c.fit().canon, 1, "the observer saw a resize: the cap pass runs whatever the boxes read now");
  c.fit();
  assert.equal(c.fit().canon, 0, "held again");
  c.fontsLoaded();
  assert.equal(c.fit().canon, 1, "a face that lands late can re-shape text the fit cannot see change");
});

test("fitHud: portrait's painted dock cap is re-derived on an unchanged fit as on a cold one (#15620 H2)", () => {
  const o = { ...PORTRAIT_PHONE, tokens: {} };
  const memo = costHarness(o), cold = costHarness({ ...o, cold: true });
  for (let i = 0; i < 8; i++) { memo.fit(); cold.fit(); assert.equal(memo.published(), cold.published(), "fit " + i); }
  for (const c of [memo, cold]) c.h.els.btnCam._rect = c.h.R(330, 380, 44, 44);
  for (let i = 0; i < 4; i++) { memo.fit(); cold.fit(); assert.equal(memo.published(), cold.published(), "CAM moved, fit " + i); }
});

// #16214 m2: the stored LIMITS-left re-stack was keyed without the TRACK LIMITS switch, so it outlived the chip.
test("fitHud: TRACK LIMITS turned off un-stacks TYRES at the next fit; a still layout reuses its stored re-stack (#16214 m2)", () => {
  const h = bootHudPhone({ scale: 1 }), { R, W, H, root } = h, off = new Set();
  h.sb.HudElements = { isOn: (id) => !off.has(id) };
  h.top._rect = R(W / 2 - 150, 8, 300, 50);
  h.els.minimap._rect = R(20, 8, 110, 90);
  h.gaps._rect = R(140, 8, 80, 40);
  h.els.hudSectors._rect = R(W - 240, 8, 140, 77);
  h.dockL._rect = R(0, H - 110, 140, 110); h.dockR._rect = R(W - 140, 100, 140, H - 100);   // the right column is full
  h.tyre._rect = R(20, H - 160, 90, 40);
  const stacked = () => [h.dom.document.body.classList.contains("hud-tyre-stack"), "limitsLeft" in root.dataset, root.style.getPropertyValue("--hud-tyre-top") !== ""];
  for (let i = 0; i < 4; i++) h.refit();
  assert.deepEqual(stacked(), [true, true, true], "precondition: LIMITS hangs on the left, under a re-stacked TYRES");

  const st = root.style, rm = st.removeProperty, undone = [];
  st.removeProperty = (k) => { if (st.getPropertyValue(k) !== "") undone.push(k); rm(k); };
  h.refit();
  assert.deepEqual(undone.filter((k) => k.startsWith("--hud-tyre")), [], "a still layout replays the stored result: TYRES is not un-stacked and stacked again");
  st.removeProperty = rm;

  off.add("limits"); h.refit();
  assert.deepEqual(stacked(), [false, false, false], "no chip to hang: TYRES goes back to its dock-top anchor");
  off.delete("limits"); h.refit();
  assert.deepEqual(stacked(), [true, true, true], "turned back on, the chip and the stack return");

  // The other two ways the chip is not painted: SHOW IN for another session, and a TV camera.
  let shows = true;
  h.sb.HudElements = { isOn: () => true, sessionShows: (id) => id !== "limits" || shows };
  shows = false; h.refit();
  assert.deepEqual(stacked(), [false, false, false], "SHOW IN leaves the chip out of this session");
  shows = true; h.refit();
  assert.deepEqual(stacked(), [true, true, true]);
  h.dom.document.body.classList.add("hud-bcam"); h.refit();
  assert.deepEqual(stacked(), [false, false, false], "a broadcast camera hides the chip");
});

// #16426 m2: css hides the plate (touch cockpit, TIMING / COMPACT, its own switch) without the `hidden` attribute.
test("fitHud: a tyre plate that is not painted takes no room; painted again, it stacks (#16426 m2)", () => {
  const h = bootHudPhone({ scale: 1 }), { R, W, H, root } = h, body = h.dom.document.body;
  h.top._rect = R(W / 2 - 150, 8, 300, 50);
  h.els.minimap._rect = R(20, 8, 110, 90);
  h.gaps._rect = R(140, 8, 80, 40);
  h.els.hudSectors._rect = R(W - 240, 8, 140, 77);
  h.dockL._rect = R(0, H - 110, 140, 110); h.dockR._rect = R(W - 140, 100, 140, H - 100);   // LIMITS hangs on the left
  const PAINTED = R(20, H - 160, 90, 40), NONE = R(0, 0, 0, 0);
  const stacked = () => [body.classList.contains("hud-tyre-stack"), root.style.getPropertyValue("--hud-tyre-top") !== ""];
  const leftH = () => parseFloat(root.style.getPropertyValue("--hud-left-h"));
  const fit = (r) => { h.tyre._rect = r; for (let i = 0; i < 4; i++) h.refit(); };

  h.tyre.hidden = true; fit(NONE);
  const bare = leftH();   // the left column with no plate at all
  h.tyre.hidden = false; fit(NONE);
  assert.deepEqual(stacked(), [false, false], "an unpainted plate is not stacked");
  assert.equal(leftH(), bare, "and reserves nothing in the left column");
  fit(PAINTED);
  assert.deepEqual(stacked(), [true, true], "painted, it stacks under the map");
  assert.ok(leftH() >= bare + 40 - .5, "and its height is reserved again");
  fit(NONE);
  assert.deepEqual([...stacked(), leftH()], [false, false, bare], "hidden again: the stored re-stack is dropped");

  // TIMING paints the plate for a pit cue alone: that must re-fit on the next tick, not at the 3 s backstop.
  body.classList.add("hud-met-timing");
  fit(NONE);
  h.tyre.dataset.pit = "lane"; h.tyre._rect = PAINTED;
  h.hud.updateHud(true);
  assert.deepEqual(stacked(), [true, true], "the pit cue's plate is stacked on the tick it appears");
});
