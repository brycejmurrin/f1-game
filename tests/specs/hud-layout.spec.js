// @ts-check
// TOUCH CONTROL + HUD LAYOUT, across every steering mode, gearbox mode,
// orientation and phone size — including a simulated NOTCH.
//
// This exists because adding one control silently broke the others. The
// landscape HUD strip used to be centred with a hand-tuned offset ("20px left
// of centre so OVERTAKE clears BOOST/OT"), a constant encoding both the strip's
// width and the button column's. Adding ACTIVE AERO widened the strip, and the
// AERO chip began sitting on top of the BRAKE button on a small landscape phone
// — a readout over a tap target, which is the worst kind of overlap. Nothing
// caught it: the strip was never measured against the buttons at any size.
//
// Safe-area insets are injected rather than emulated: headless Chromium reports
// env(safe-area-inset-*) as 0, so a notched phone is otherwise untestable, and
// the notch is exactly where a 59px inset eats the width these rules assume.
import { LANDSCAPE, PORTRAIT, W844 } from "../helpers/iphone15.mjs";
import { pinPreviousLookHud } from "../helpers/look-pin.mjs";
import { openBrycePhone, readProfile } from "../../tools/lib/bryce-phone.mjs";
import { BRYCE_WINDOWS } from "../helpers/title-fit.mjs";
import { test, expect } from "@playwright/test";
import { BOOT_MS, awaitTrackBuild, bootApex, waitApex } from "../helpers/fixtures.js";
import { awaitApexBoot } from "../helpers/await-track-build.js";
import { analyzeOverlap, probeHudElements } from "../../tools/lib/hud-geometry.mjs";
import { forceHudFit, refitAndWaitStamp } from "../helpers/hud-fit-stamp.mjs";

// A clash filter over absent boxes passes for free (analyzeOverlap drops
// invisible records), so every readout a filter names must be painted first
// (#14133 H1). Controls are left to the clash rules: tilt parks some of them.
function expectReadoutsPainted(recs, keys = null) {
  const want = recs.filter((x) => x.role === "hud" && (!keys || keys.includes(x.key)));
  if (keys) expect(want.map((x) => x.key).sort(), "every named readout was probed").toEqual([...keys].sort());
  for (const x of want) {
    expect(x.visible && x.w > 0, `${x.key} must be painted before its clash check: `
      + JSON.stringify({ exists: x.exists, hiddenBy: x.hiddenBy, w: x.w })).toBe(true);
  }
}

function notchedView(name, { width, height, insets }) {
  return { name, w: width, h: height, sal: insets.left, sar: insets.right, sat: insets.top, sab: insets.bottom };
}
const notchedLandscape = notchedView("notched-landscape", BRYCE_WINDOWS.standalone);
const VIEWS = [
  // iPhone 15 landscape: 59px of notch either side, 21px home indicator.
  notchedLandscape,
  notchedView("notched-portrait", BRYCE_WINDOWS.portrait),
  // iPhone SE: the smallest screen still in service, and the tightest fit.
  { name: "small-landscape", w: 667, h: 375, sal: 0, sar: 0, sat: 0, sab: 0 },
  { name: "small-portrait", w: 375, h: 667, sal: 0, sar: 0, sat: 0, sab: 0 },
];
const CTRL = ["btn-throttle", "btn-brake", "btn-boost", "btn-ot", "btn-aero",
              "shift-up", "shift-down", "btn-steer-left", "btn-steer-right", "pausebtn"];
// A19: this used to stop at the bottom-bar readouts, so a HUD cluster that
// overflowed UPWARD (A17's failure mode — wrap-reverse stacked the docks into
// a column that grew out of the top of the phone) had nothing above it to
// collide with in this spec. The rejected alternative fix for A17 would have
// landed the cluster on `.hud-gaps` at 852x393 and this file would still have
// gone green. `.hud-top`/`.hud-gaps` are checked as CONTAINERS (padding +
// background). Empty gap lines now collapse the plate
// (`.hud-gaps[data-empty]` in css/hud.css, kept by hud.js) — a solo-race
// fixture with both lines "" has no gaps box; seed text before asserting the
// plate survives COMPACT (metrics layout below).
const HUD = ["hud-aero", "hud-ot", "hud-gearbox", "hud-energy", "hud-speed"];
// LANDSCAPE ONLY. Added `.hud-top`/`.hud-gaps`/`#minimap`/`#hud-sectors` here
// first and every PORTRAIT case failed on the same pair: `.hud-top` (the
// POS/LAP/TIME/BEST row) genuinely overlaps `#pausebtn` — measured directly,
// notched-portrait, x=[53.3,339.7] vs [331,383], y=[68.2,117.4] vs [67,119],
// an 8.7px real collision, not a rounding artefact.
//
// It is invisible to every player, and not by luck: `#rotate-device` (CSS
// `body.in-race #rotate-device { display: flex }`) is a FULL-SCREEN
// `z-index: 9000` block, confirmed live in the exact failing state
// (bodyInRace: true, display: "flex", box 0,0 -> viewport). Nothing under it
// can be seen or touched while it is up, and it is not gated on a timing
// window or an animation — it is unconditional on being in a race in
// portrait, which is the only state this spec's `race()` helper produces.
// Same shape as the "screen-edge system gestures" finding in
// docs/research/PLATFORM-INPUT-NOTES.md §9: a real geometric fact that does
// not reach the player because something else sits in front of it, and the
// fix is to stop asserting on it, not to move CSS nobody will ever see move.
// #hud-limits joined this list after it shipped overlapping #hud-sectors by
// 8.6px: the clash check only ever looked at elements named here, so a NEW
// fixed-position HUD element is invisible to it until someone adds it.
// HOW MUCH ROOM IS LEFT. This file asserts "no overlap", which is a yes/no and
// says nothing about how close the layout is to failing. Measured across all 12
// landscape cases (2026-09-14, same pairing as `measure` below, reporting the
// minimum clearance of every asserted pair instead of asserting zero), the
// tightest gaps are IDENTICAL in every case and every one of them is a constant
// the CSS declares, not a near-miss the layout happened to land on:
//
//   4.0px   #hud-sectors x #pausebtn   the literal `+ 4px` in css/hud.css's
//                                      `top: calc((8px + var(--tap) + 4px + var(--sat)) / var(--hud-z))`
//   6.7px   button x button            the dock's own gap, --gap-derived
//   8.0px   .hud-gaps x #minimap, and the safe-area margin on all four readouts
//
// So the budget is 4px, and it belongs to ONE pair. #hud-sectors grows downward
// from a top that clears #pausebtn by exactly that much, so nothing that makes
// the pause button taller (--tap is 44 desktop / 52 touch) or the sectors box
// start higher has anywhere to go — that is the collision this very file caught
// once already, when the 56 was hard-coded. Everything else has room.
// #announce is the RADIO CARD (every banner since 8d3604596): hidden until a
// message shows, so race() below unhides it with a long line — measured, it
// must clear the timing row it hangs under, the flag chip, and the gaps strip.
const HUD_LANDSCAPE_ONLY = [".hud-top", ".hud-gaps", "#minimap", "#hud-sectors", "#hud-limits", "#announce"];

// Shipped TEXT SIZE large / HIGH CONTRAST / HOME SCENE photo / HELMET cam
// (settings-defaults) change HUD zoom and onboard chrome. This file measures
// the previous look (cockpit + normal type). Putting the spec in the diff
// also ranks it 0 so select-specs cannot drop it as over-budget overflow.
// uiContrast "off" here hid a HIGH CONTRAST colour bug (the POS cell); the
// "POS cell ink follows its plate" test below switches HC on live to cover it.
const PIN_PREVIOUS_LOOK = pinPreviousLookHud();

/** Two animation frames so sibling style invalidation lands before a sync wait (#2825). */
async function settlePaint(page) {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

/** Touch: fitHud painted clearance + published --hud-fit-stamp before probes. */
async function waitPhoneHudFitClearance(page, opts, timeoutMs = 30_000) {
  const o = opts || {};
  // Predicate must stay synchronous: Playwright does `if (predicate())`, so an
  // async function (a Promise) is always truthy and never waits (#2825).
  await settlePaint(page);
  await forceHudFit(page);
  await page.waitForFunction(({ needRel, prevStamp }) => {
    if (document.body.classList.contains("desktop")) return true;
    // Portrait rotate gate: landscape stamp/clearance waits do not apply.
    const rotate = document.getElementById("rotate-device");
    try {
      if (rotate && !document.body.classList.contains("rotate-ok")
          && getComputedStyle(rotate).display !== "none") {
        try { window.__apex.freeze(true); } catch (_) { /* */ }
        return true;
      }
    } catch (_) { /* */ }
    if (window.innerHeight > window.innerWidth && !document.body.classList.contains("rotate-ok")) {
      try { window.__apex.freeze(true); } catch (_) { /* */ }
      return true;
    }
    // Still no stamp after invalidateFit under freeze: re-fit once per poll.
    const stamp0 = document.documentElement.style.getPropertyValue("--hud-fit-stamp");
    if (!stamp0 || !/^\d+$/.test(stamp0)) {
      try { if (window.__apex && window.__apex.jump) window.__apex.jump(0.1, 60, 0); } catch (_) { /* */ }
    }
    // A forced fit can invalidate the layout while it settles. Check its
    // result here, in the same poll that reads the stamp and painted boxes.
    if (typeof GameHud !== "undefined" && GameHud.syncPhoneFit && !GameHud.syncPhoneFit()) return false;
    const stamp = document.documentElement.style.getPropertyValue("--hud-fit-stamp");
    if (!stamp || !/^\d+$/.test(stamp)) return false;
    if (prevStamp != null && prevStamp !== "" && stamp === prevStamp) return false;
    const hit = (a, b) => a.width > 0 && b.width > 0
      && a.left < b.right - 0.5 && b.left < a.right - 0.5
      && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    const boost = document.getElementById("btn-boost");
    const sectors = document.getElementById("hud-sectors");
    let sectorsPainted = !!(sectors && !sectors.hidden);
    try { if (sectorsPainted && getComputedStyle(sectors).display === "none") sectorsPainted = false; } catch (_) { /* */ }
    if (sectorsPainted && boost && !boost.hidden) {
      const br = boost.getBoundingClientRect();
      if (br.width && (br.left + br.right) / 2 >= window.innerWidth / 2) {
        const s = sectors.getBoundingClientRect();
        if (s.width && hit(s, br)) return false;
      }
    }
    if (needRel) {
      const rel = document.getElementById("hud-rel");
      const brake = document.getElementById("btn-brake");
      if (!rel || rel.hidden || !brake) return false;
      const rr = rel.getBoundingClientRect(), brk = brake.getBoundingClientRect();
      if (!(rr.width && brk.width)) return false;
      if (hit(rr, brk)) return false;
    }
    try { window.__apex.freeze(true); } catch (_) { /* */ }
    return true;
  }, { needRel: !!o.rel, prevStamp: o.prevStamp ?? null }, { polling: 100, timeout: timeoutMs });
}

/** Touch: fitHud + sectors/BOOST clearance before box probes (CI parallel load). */
async function waitTowerClearsGaps(page, timeoutMs = 30_000) {
  await page.waitForFunction(() => {
    const top = document.querySelector(".hud-top");
    const gaps = document.querySelector(".hud-gaps");
    if (!top || !gaps || top.hidden || gaps.hidden) return true;
    const tr = top.getBoundingClientRect();
    const gr = gaps.getBoundingClientRect();
    if (!(tr.width > 0 && gr.width > 0)) return true;
    const hit = tr.left < gr.right - 0.5 && gr.left < tr.right - 0.5
      && tr.top < gr.bottom - 0.5 && gr.top < tr.bottom - 0.5;
    return !hit;
  }, null, { polling: 100, timeout: timeoutMs });
}

async function waitTouchSectorsClearBoost(page, timeoutMs = 30_000) {
  await settlePaint(page);
  await forceHudFit(page);
  await page.waitForFunction(() => {
    if (document.body.classList.contains("desktop")) return true;
    const rotate = document.getElementById("rotate-device");
    try {
      if ((rotate && !document.body.classList.contains("rotate-ok")
          && getComputedStyle(rotate).display !== "none")
          || (window.innerHeight > window.innerWidth && !document.body.classList.contains("rotate-ok"))) {
        return true;
      }
    } catch (_) { /* */ }
    const boost = document.getElementById("btn-boost");
    const sectors = document.getElementById("hud-sectors");
    // MINIMAL / broadcast cams drop the plate via display:none — not .hidden.
    // A plate missing from the DOM is a broken shell, not a cleared plate (#14133 H1).
    if (!sectors) return false;
    if (sectors.hidden) return true;
    try { if (getComputedStyle(sectors).display === "none") return true; } catch (_) { /* */ }
    const sec = sectors.getBoundingClientRect();
    if (!(sec.width > 0)) return true;
    if (!boost || boost.hidden) return false;
    const br = boost.getBoundingClientRect();
    if (!(br.width > 0)) return false;
    // Tilt parks BOOST on the left; --dock-r-w is a right-dock standoff only.
    if ((br.left + br.right) / 2 < window.innerWidth / 2) return true;
    if (typeof GameHud !== "undefined" && GameHud.syncPhoneFit) GameHud.syncPhoneFit();
    const dockRW = parseFloat(document.documentElement.style.getPropertyValue("--dock-r-w"));
    if (!(Number.isFinite(dockRW) && dockRW > 0)) return false;
    const hit = sec.left < br.right - 0.5 && br.left < sec.right - 0.5
      && sec.top < br.bottom - 0.5 && br.top < sec.bottom - 0.5;
    return !hit;
  }, null, { polling: 100, timeout: timeoutMs });
}

async function race(page, steer, manual, ins, opts) {
  const o = opts || {};
  await page.addInitScript(PIN_PREVIOUS_LOOK);
  // BOOT keys before the first navigation (#13679): goto+reload was two cold boots
  // (11-33 s each on SwiftShader); seed storage from an init script instead.
  await page.addInitScript(([s, m, prof, lay]) => {
    try {
      localStorage.setItem("apex26.steerMode", JSON.stringify(s));
      localStorage.setItem("apex26.manual", JSON.stringify(m));
      // Race-radio card life grew with #1802; silence chatter so fitHud is not
      // still chasing a live banner while this spec measures static geometry.
      localStorage.setItem("apex26.radioChat", JSON.stringify("off"));
      localStorage.setItem("apex26.commentary", JSON.stringify("off"));
      // THE PROFILE IS A BOOT KEY. Every case below used the DEFAULT profile on a
      // chase camera, so the whole broadcast layout — which re-anchors `.hud-top`
      // from centre to the top-LEFT corner, into #minimap's own slot — was never
      // once measured here. It shipped painting the tower over the POS tile.
      if (prof) localStorage.setItem("apex26.hudProfile", JSON.stringify(prof));
      // LAYOUT is a boot key too, and until 2026-09-04 it was the only HUD control
      // with no stylesheet behind it at all — three names that set a body class
      // and changed nothing on screen.
      if (lay) localStorage.setItem("apex26.hudMetricsLayout", JSON.stringify(lay));
      // hudScale / hudBtnScale are NOT init-script keys: cases below reload to
      // sweep HUD SIZE after race(); init scripts re-run on every navigation.
    } catch (_) { /* file:// or detached */ }
  }, [steer, manual, o.profile || null, o.layout || null]);
  await page.goto("/");
  // BOOT_MS, not a hand-rolled 15 s: a SwiftShader boot here measures 11-33 s (2026-09-01).
  await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
  if (o.hudScale != null || o.btnScale != null) {
    await page.evaluate(([hudSc, btnSc]) => {
      if (hudSc != null) localStorage.setItem("apex26.hudScale", JSON.stringify(hudSc));
      if (btnSc != null) localStorage.setItem("apex26.hudBtnScale", JSON.stringify(btnSc));
    }, [o.hudScale ?? null, o.btnScale ?? null]);
    await page.reload();
    await waitApex(page, () => window.__apex != null, { polling: 100, timeout: BOOT_MS });
  }
  await page.addStyleTag({ content:
    `:root{--sal:${ins.sal}px;--sar:${ins.sar}px;--sat:${ins.sat}px;--sab:${ins.sab}px;}` });
  await page.evaluate(() => window.__apex.race("monza"));
  await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
  await page.evaluate(() => window.__apex.go());
  // The CAMERA decides half the adaptive rules (ONBOARD_IDS / BCAM_IDS in
  // js/ui/hud.js), so a spec that never leaves chase cannot see them.
  await page.evaluate(([camera, hold]) => {
    // headless alone leaves physics/HUD ticks running. Hold the broadcast
    // probe's inputs before selecting its camera and refreshing the real HUD,
    // in one turn: no renderer warm-up or changing lap text can intervene.
    if (hold) { window.__apex.freeze(true); window.__apex.headless(true); }
    if (camera) window.__apex.camera(camera);
    // jump synchronously refreshes HUD classes/fit, bypassing tickBody's
    // GPU/mirror warm-up gate. It must follow the camera choice.
    window.__apex.jump(0.1, 60, 0);
  }, [o.cam || null, o.profile === "broadcast"]);
  // THE RADIO CARD, shown with its longest tenant so its box is measured: the
  // engineer's longest line on the driver's channel. The DOM is poked
  // directly — there is no __apex hook for a banner, and a real one would
  // fade during the measurement.
  await page.evaluate(() => {
    const e = document.getElementById("announce");
    document.getElementById("announce-who").textContent = "VERSTAPPEN · RADIO · 33";
    document.getElementById("announce-text").textContent = "CAUTION — CHEAPER STOP, ABOUT 23s LOST";
    e.hidden = false;
  });
  if (o.profile === "broadcast") {
    // CI selected-specs 37100340716: broadcast+heli timed out here at 5 s
    // while cockpit passed. camera() now refreshHud(true)s like jump(), so
    // hud-bcam and --hud-top-h publish without waiting for a starved heli
    // frame. Still wait for that published input — not for overlap to go
    // green, and not a longer timeout. toFixed(1) in fitHud rounds own-unit
    // height to 0.1px.
    // API: https://playwright.dev/docs/api/class-page#page-wait-for-function
    // Sync predicate (#2825): double-rAF once before the wait, not inside it.
    // Broadcast holds freeze+headless before jump; without a forced re-fit each
    // poll the published tower height never catches CSS zoom (#2941).
    await settlePaint(page);
    await page.waitForFunction((broadcastCamera) => {
      try { if (window.__apex && window.__apex.jump) window.__apex.jump(0.1, 60, 0); } catch (_) { /* */ }
      const tower = document.querySelector(".hud-top");
      if (!tower || document.body.classList.contains("hud-bcam") !== broadcastCamera) return false;
      const height = tower.getBoundingClientRect().height / (tower.currentCSSZoom || 1);
      const published = parseFloat(document.documentElement.style.getPropertyValue("--hud-top-h"));
      return height > 0 && Number.isFinite(published) && Math.abs(height - published) <= 0.1;
    }, o.cam === "heli", { polling: 100, timeout: 5_000 });
  } else {
    // EVERY OTHER CELL waits for the same published input, not 300 ms: on the
    // first cell after a cold server boot (2026-10-05, 32-cell run, 1 worker)
    // the two notched-landscape tilt cells measured #hud-sectors on the pause
    // button and the map and sectors outside the notch's safe box, and both
    // passed on replay on the same tree and on the base — the clusters were
    // read before fitHud had published --hud-top-h for the booted fonts.
    // Same wait as the broadcast branch minus the hud-bcam expectation.
    await settlePaint(page);
    const settled = page.waitForFunction(() => {
      const why = (r) => { window.__hudSettleWhy = r; return false; };
      const tower = document.querySelector(".hud-top");
      if (!tower) return why("no-tower");
      // Portrait rotate gate / portrait viewport: landscape --hud-top-h match +
      // clearance/stamp waits do not apply. Must short-circuit BEFORE the
      // published-height check — on CI portrait, height vs --hud-top-h never
      // lands within 0.1 while the rotate card owns the screen (#2941).
      // Async predicates used to skip this whole wait (#2825).
      if (document.body.classList.contains("desktop")) {
        const height = tower.getBoundingClientRect().height / (tower.currentCSSZoom || 1);
        const published = parseFloat(document.documentElement.style.getPropertyValue("--hud-top-h"));
        return height > 0 && Number.isFinite(published) && Math.abs(height - published) <= 0.1;
      }
      const rotate = document.getElementById("rotate-device");
      let rotateUp = false;
      try {
        rotateUp = !!(rotate && !document.body.classList.contains("rotate-ok")
          && getComputedStyle(rotate).display !== "none");
      } catch (_) { /* */ }
      if (rotateUp || window.innerHeight > window.innerWidth) {
        if (!(tower.getBoundingClientRect().height > 0)) return why("portrait-tower");
        try { if (window.__apex && window.__apex.jump) window.__apex.jump(0.1, 60, 0); } catch (_) { /* */ }
        try { window.__apex.freeze(true); } catch (_) { /* */ }
        return true;
      }
      const height = tower.getBoundingClientRect().height / (tower.currentCSSZoom || 1);
      const published = parseFloat(document.documentElement.style.getPropertyValue("--hud-top-h"));
      if (!(height > 0 && Number.isFinite(published) && Math.abs(height - published) <= 0.1)) {
        // 667x375 (#2941): tower paints 48 px, fitHud publishes 46.4 even when re-fit every poll.
        return why(`tower-h ${height} vs ${published}`);
      }
      // Phone landscape: wait until S3 has cleared a lit BOOST and the radio
      // card (CI oversize APEX_WORKERS=2: wrap-reverse / lane settle).
      const phoneSteer = document.body.classList.contains("steer-buttons")
        || document.body.classList.contains("steer-touch");
      const boost = document.getElementById("btn-boost");
      if (phoneSteer && (!boost || boost.hidden)) return why("no-boost");
      const sec = document.getElementById("hud-sectors");
      let sectorsLive = false;
      if (sec && !sec.hidden && sec.childElementCount) {
        try { sectorsLive = getComputedStyle(sec).display !== "none" && sec.getBoundingClientRect().width > 0; }
        catch (_) { sectorsLive = sec.getBoundingClientRect().width > 0; }
      }
      // MINIMAL drops #hud-sectors via display:none — sector clearance never applies.
      if (!sectorsLive) {
        try { if (window.__apex && window.__apex.jump) window.__apex.jump(0.1, 60, 0); } catch (_) { /* */ }
        if (typeof GameHud !== "undefined" && GameHud.syncPhoneFit) GameHud.syncPhoneFit();
        const stampMin = document.documentElement.style.getPropertyValue("--hud-fit-stamp");
        if (!stampMin || !/^\d+$/.test(stampMin)) return why("stamp-min");
        try { window.__apex.freeze(true); } catch (_) { /* */ }
        return true;
      }
      const s = sec.getBoundingClientRect();
      // BOOST clearance only when BOOST sits on the RIGHT (buttons/touch).
      // Tilt parks BOOST on the left — using that edge as the dock target
      // blew --dock-r-w to midCap (CI: dockRW 907, sectors under --sal).
      const b = boost && !boost.hidden ? boost.getBoundingClientRect() : null;
      const boostOnRight = !!(b && b.width && (b.left + b.right) / 2 >= window.innerWidth / 2);
      if (boostOnRight) {
        const dockRW = parseFloat(document.documentElement.style.getPropertyValue("--dock-r-w"));
        if (!(Number.isFinite(dockRW) && dockRW > 0)) return why("dock-r-w");
        if (s.right > b.left + 0.5) return why("s3-on-boost");
      } else if (!boost || boost.hidden) {
        /* desktop / no BOOST — tower wait above is enough */
      }
      const ann = document.getElementById("announce");
      if (ann && !ann.hidden && !ann.hasAttribute("data-lane-collapsed")) {
        const a = ann.getBoundingClientRect();
        const hit = (el) => {
          if (!el || el.hidden) return false;
          const r = el.getBoundingClientRect();
          return a.width > 0 && r.width > 0
            && r.left < a.right - 0.5 && a.left < r.right - 0.5
            && r.top < a.bottom - 0.5 && a.top < r.bottom - 0.5;
        };
        if (hit(sec) || hit(document.querySelector(".hud-top"))) return why("announce");
      }
      const top = document.querySelector(".hud-top");
      const gaps = document.querySelector(".hud-gaps");
      if (top && gaps && top.getBoundingClientRect().width > 0 && gaps.getBoundingClientRect().width > 0) {
        const tr = top.getBoundingClientRect();
        const gr = gaps.getBoundingClientRect();
        const towerGaps = tr.left < gr.right - 0.5 && gr.left < tr.right - 0.5
          && tr.top < gr.bottom - 0.5 && gr.top < tr.bottom - 0.5;
        if (towerGaps) return why("tower-on-gaps");
      }
      // Notch safe box: a mid-fit #minimap / #hud-sectors can sit under --sal
      // for one tick. Require both inside the injected safe insets.
      const sal = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sal")) || 0;
      const sar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sar")) || 0;
      if (s.left < sal - 0.5 || s.right > window.innerWidth - sar + 0.5) return why("sectors-safe");
      const map = document.getElementById("minimap");
      if (map && !map.hidden) {
        const m = map.getBoundingClientRect();
        if (m.width > 0 && (m.left < sal - 0.5 || m.right > window.innerWidth - sar + 0.5)) return why("map-safe");
      }
      // fitHud bumps --hud-fit-stamp only after painted phone clearance lands.
      let stamp = document.documentElement.style.getPropertyValue("--hud-fit-stamp");
      if (!stamp || !/^\d+$/.test(stamp)) {
        // Under CI load a clearance frame can land before the stamp publish;
        // force one fit pass (same as waitPhoneHudFitClearance).
        try { if (window.__apex && window.__apex.jump) window.__apex.jump(0.1, 60, 0); } catch (_) { /* */ }
        if (typeof GameHud !== "undefined" && GameHud.syncPhoneFit) GameHud.syncPhoneFit();
        stamp = document.documentElement.style.getPropertyValue("--hud-fit-stamp");
        if (!stamp || !/^\d+$/.test(stamp)) return why("stamp");
      }
      // Freeze in the same turn that saw clearance. Non-forced updateHud returns
      // early while frozen — later waits must jump/refreshHud(true) to re-fit.
      try { window.__apex.freeze(true); } catch (_) { /* */ }
      return true;
    }, null, { polling: 100, timeout: 30_000 });
    // Name the clause that never came true, not just "Timeout 30000ms" (#2941).
    await settled.catch(async (e) => {
      const why = await page.evaluate(() => window.__hudSettleWhy).catch(() => "?");
      e.message = `phone HUD settle stuck on "${why}": ${e.message}`;
      throw e;
    });
  }
}

const measure = async (page, ctrl, hud, W, H, ins) => {
  await page.evaluate(() => {
    if (typeof GameHud !== "undefined" && GameHud.invalidateFit) GameHud.invalidateFit();
  });
  await waitPhoneHudFitClearance(page);
  await waitTouchSectorsClearBoost(page);
  await waitTowerClearsGaps(page);
  await page.waitForFunction(() => {
    const ann = document.getElementById("announce");
    const sectors = document.getElementById("hud-sectors");
    if (!ann || ann.hidden || !sectors) return true;
    const a = ann.getBoundingClientRect();
    const s = sectors.getBoundingClientRect();
    if (!(a.width && s.width)) return true;
    const hit = s.left < a.right - 0.5 && a.left < s.right - 0.5
      && s.top < a.bottom - 0.5 && a.top < s.bottom - 0.5;
    return !hit;
  }, null, { polling: 100, timeout: 30_000 });
  // THE BOX PROBE AND THE CLASH RULES live in tools/lib/hud-geometry.mjs since
  // 2026-10-03, shared with tools/shot/hud-survey.mjs (the HUD survey across
  // devices x cameras x presets), so the spec and the survey cannot disagree on
  // what an overlap is. The rules are unchanged — read them there: round
  // buttons compare as CIRCLES, readouts vs buttons and readouts vs readouts as
  // conservative RECTS (a number drawn across a circle's bounding corner is
  // still unreadable; the readout-vs-readout pair is how the gap strip shipped
  // over the POS/LAP/TIME/BEST plates), and the safe area binds both, because
  // the clusters are inset by --sal/--sar in their own CSS.
  // CTRL is bare ids; HUD can name a CONTAINER by class (see HUD above).
  const targets = [...ctrl.map((k) => ({ key: k, sel: k, role: "ctrl" })),
                   ...hud.map((k) => ({ key: k, sel: k, role: "hud" }))];
  const recs = await page.evaluate(probeHudElements, { targets });
  const r = analyzeOverlap(recs, W, H, ins);
  // Diagnostics only on a readout clash: why the fit pass let it through.
  const hb = recs.filter((e) => e.visible && e.role === "hud");
  r.diagnostics = r.hudClash.length ? await page.evaluate(hudClashDiagnostics, hb) : null;
  return r;
};

const hudClashDiagnostics = (hb) => {
  const root = document.documentElement;
  const topRules = (el) => {
    const matched = [];
    const walk = (rules, href, nesting) => {
      for (const rule of rules) {
        if (rule.media && !matchMedia(rule.media.mediaText).matches) continue;
        if (rule.constructor.name === "CSSSupportsRule" && !CSS.supports(rule.conditionText)) continue;
        if (rule.selectorText && rule.style && rule.style.getPropertyValue("top")) {
          try {
            if (el.matches(rule.selectorText)) matched.push({ href, nesting,
              selector: rule.selectorText, top: rule.style.getPropertyValue("top"),
              priority: rule.style.getPropertyPriority("top") });
          } catch { /* A browser-specific selector is not diagnostic evidence. */ }
        }
        if (rule.cssRules) walk(rule.cssRules, href,
          [...nesting, rule.cssText.slice(0, rule.cssText.indexOf("{")).trim()]);
      }
    };
    for (const sheet of document.styleSheets) {
      if (sheet.disabled || (sheet.media.length && !matchMedia(sheet.media.mediaText).matches)) continue;
      try { walk(sheet.cssRules, sheet.href || "inline", []); }
      catch { /* Cross-origin sheets cannot be inspected. */ }
    }
    return matched;
  };
  const detail = (selector) => {
    const el = document.querySelector(selector);
    if (!el) return null;
    const cs = getComputedStyle(el), rect = el.getBoundingClientRect();
    return { rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, bottom: rect.bottom },
      currentCSSZoom: el.currentCSSZoom, zoom: cs.zoom, transform: cs.transform,
      cssHeight: cs.height, top: cs.top, display: cs.display, fontSize: cs.fontSize,
      inlineStyle: el.style.cssText,
      variables: Object.fromEntries(["--hud-top-h", "--hud-z", "--sat", "--hud-scale"]
        .map((name) => [name, cs.getPropertyValue(name)])), matchedTopRules: topRules(el) };
  };
  return { hb, bodyClass: document.body.className,
    publishedHeight: root.style.getPropertyValue("--hud-top-h"),
    publishedZoom: root.style.getPropertyValue("--hud-z-top"),
    computedHeight: getComputedStyle(root).getPropertyValue("--hud-top-h"),
    computedZoom: getComputedStyle(root).getPropertyValue("--hud-z-top"),
    tower: detail(".hud-top"), map: detail("#minimap"), gaps: detail(".hud-gaps") };
};

for (const v of VIEWS) {
  test.describe(v.name, () => {
    // DECLARE THE BUDGET. Every test below boots a full race — 22 cars, a built
    // circuit, the maps pass — just to measure HUD box geometry, and the page
    // log puts that fixture at 76-80 s before the body starts on a CI runner.
    //
    // With nothing declared, tools/ci/select-specs.mjs had no way to know: its
    // `EXCLUDED (declares Ns test budget > gate 120s)` guard keys on
    // test.setTimeout, so this spec alone slipped through into the 120 s
    // change-aware gate that every other race-fixture spec is excluded from.
    // It then failed 6 of its first 7 tests at exactly "Test timeout of
    // 120000ms exceeded" and burned the job's whole 26-minute cap, which
    // CANCELLED Pages #1967 (run 33822785596, job 100868882762) — a deploy
    // stopped by a spec that never had a chance to pass.
    //
    // 300 s is the value its peers on this same fixture already carry
    // (bahrain/cota/monaco/montreal-foundation, autopilot), and MEASURED here
    // rather than only inherited: a local run of the notched-landscape block
    // (6/6 passed, 2026-09-04) timed `tilt / auto gears` at 149 s — already
    // past the 120 s gate on a quiet box, against 134.3 s when CI killed it.
    // The number is the spec saying what it costs; the gate then decides
    // whether it can afford it.
    test.setTimeout(300_000);
    test.use({ viewport: { width: v.w, height: v.h }, hasTouch: true });
    for (const steer of ["tilt", "buttons", "touch"]) {
      for (const manual of [false, true]) {
        test(`${steer} / ${manual ? "manual" : "auto"} gears`, async ({ page }) => {
          await race(page, steer, manual, v);
          const hud = v.name.includes("landscape") ? [...HUD, ...HUD_LANDSCAPE_ONLY] : HUD;
          const r = await measure(page, CTRL, hud, v.w, v.h, v);
          expect(r.count, "controls are on screen at all").toBeGreaterThan(3);
          // NAME THE BOXES IN THE MESSAGE. These three assert an EMPTY list, so
          // a failure prints "Received + 4" and the reporter truncates the
          // contents — which says a collision happened and nothing about what
          // hit what. Finding that out cost three separate browser probes
          // (2026-09-09); the answer was one pair, `.hud-top x .hud-gaps`, and
          // it was in the array the whole time. The dump also carries the fit
          // pass's own state, because "which elements" and "why did the cap not
          // stop it" are the same question.
          let dump = " " + JSON.stringify({ overlaps: r.overlaps, hudClash: r.hudClash,
                                              unsafe: r.unsafe, fit: r.fit || null });
          if (r.hudClash.length) {
            const geo = await page.evaluate(() => {
              const root = document.documentElement;
              const box = (id) => {
                const el = document.getElementById(id);
                if (!el) return null;
                const r = el.getBoundingClientRect();
                return { l:+r.left.toFixed(1), r:+r.right.toFixed(1), t:+r.top.toFixed(1), b:+r.bottom.toFixed(1),
                  w:+r.width.toFixed(1), h:+r.height.toFixed(1), hidden: !!el.hidden,
                  vis: getComputedStyle(el).visibility, collapsed: el.hasAttribute("data-lane-collapsed") };
              };
              return {
                dockRW: root.style.getPropertyValue("--dock-r-w"),
                laneX: root.style.getPropertyValue("--announce-lane-x"),
                laneW: root.style.getPropertyValue("--announce-lane-w"),
                radioTop: document.body.classList.contains("hud-radio-top"),
                radioTopW: root.style.getPropertyValue("--radio-top-w"),
                radioTopX: root.style.getPropertyValue("--radio-top-x"),
                body: document.body.className,
                sec: box("hud-sectors"), ann: box("announce"), boost: box("btn-boost"),
              };
            });
            dump += " geo=" + JSON.stringify(geo);
          }
          // No control may sit on another — every one of these is a tap target.
          expect(r.overlaps, "controls must not sit on each other" + dump).toEqual([]);
          // And no READOUT may sit on a tap target, which is the failure that
          // shipped: you cannot read what your thumb is covering, and you
          // cannot press what a number is drawn over.
          expect(r.hudClash, "no HUD readout may sit on another" + dump).toEqual([]);
          // Everything inside the safe box, not merely inside the viewport —
          // a notch does not politely render behind a button.
          expect(r.unsafe, "nothing may leave the safe area" + dump).toEqual([]);
        });
      }
    }
  });
}

// THE ADAPTIVE COMBINATIONS. Everything above drives the DEFAULT profile on a
// chase camera, which is why the broadcast tower shipped painted over the POS
// tile: `body.hud-prof-broadcast .hud-top` re-anchors from `left: 50%` to the
// top-LEFT corner — #minimap's own slot — and nothing here had ever laid that
// out. One notched landscape phone, the profile x camera pairs that actually
// change the anchoring.
for (const c of [
  { name: "broadcast + cockpit", profile: "broadcast", cam: "cockpit" },
  { name: "broadcast + heli",    profile: "broadcast", cam: "heli" },
  { name: "minimal + cockpit",   profile: "minimal",   cam: "cockpit" },
]) {
  test.describe(c.name, () => {
    test.setTimeout(300_000);
    test.use({ viewport: LANDSCAPE, hasTouch: true });
    test("no HUD element sits on another, and none leaves the safe area", async ({ page }) => {
      const v = notchedLandscape;
      await race(page, "buttons", false, v, { profile: c.profile, cam: c.cam });
      const r = await measure(page, CTRL, [...HUD, ...HUD_LANDSCAPE_ONLY], v.w, v.h, v);
      const dump2 = " " + JSON.stringify({ overlaps: r.overlaps, hudClash: r.hudClash, unsafe: r.unsafe, diagnostics: r.diagnostics });
      expect(r.overlaps, "controls must not sit on each other" + dump2).toEqual([]);
      // The one this pass exists for: a HUD readout painting over another HUD
      // readout. A hidden element has no box, so a profile that legitimately
      // drops the map or the gaps simply contributes nothing here.
      expect(r.hudClash, "no HUD readout may sit on another HUD readout" + dump2).toEqual([]);
      expect(r.unsafe, "nothing may sit under the notch or the home indicator" + dump2).toEqual([]);
    });
  });
}

// THE REAR-VIEW MIRROR ON THE PHONE (#14134 H12). #hud-mirror is no part of the
// HUD/HUD_LANDSCAPE_ONLY probe above, and hud-mirror.spec runs at desktop size,
// so nothing routed for js/ui/hud-fit.js placed the frame at 852x393. AUTO keeps
// a software renderer's second pass off, so the case turns it ON (as
// hud-mirror.spec's mirrorCase does) and reads the frame's own box against the
// notch's safe box.
test.describe("rear-view mirror on the notched phone", () => {
  test.setTimeout(300_000);
  test.use({ viewport: LANDSCAPE, hasTouch: true });
  test("#hud-mirror sits inside the safe box at 852x393", async ({ page }) => {
    const v = notchedLandscape;
    await race(page, "buttons", false, v);
    await page.evaluate(() => window.__apex.mirror("on"));
    await page.waitForFunction(() => {
      const m = window.__apex.mirror();
      const e = document.getElementById("hud-mirror");
      return !!(m && m.shown && e && !e.hidden && e.getBoundingClientRect().width > 0);
    }, null, { polling: 100, timeout: 30_000 });
    const r = await page.evaluate(() => {
      const b = document.getElementById("hud-mirror").getBoundingClientRect();
      return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height,
        W: innerWidth, H: innerHeight, mode: window.__apex.mirror().mode };
    });
    const d = JSON.stringify({ rect: r, safe: { sal: v.sal, sar: v.sar, sat: v.sat, sab: v.sab } });
    expect([r.W, r.H], d).toEqual([v.w, v.h]);
    expect(r.mode, d).toBe("on");
    expect(r.w, d).toBeGreaterThan(40);
    expect(r.h, d).toBeGreaterThan(10);
    expect(r.l, "left of the notch's safe edge " + d).toBeGreaterThanOrEqual(v.sal - 0.5);
    expect(r.r, "past the right safe edge " + d).toBeLessThanOrEqual(v.w - v.sar + 0.5);
    expect(r.t, "above the top safe edge " + d).toBeGreaterThanOrEqual(v.sat - 0.5);
    expect(r.b, "under the home indicator " + d).toBeLessThanOrEqual(v.h - v.sab + 0.5);
  });
});

// #15763: the picker took the screen's width but hangs inboard of PAUSE, so its left 46 px were off an upright phone.
test.describe("camera picker on an upright phone", () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

  test("is fully on screen with every label whole", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("apex26.portraitOk", "1"));
    await bootApex(page);
    await page.evaluate(() => { window.__apex.headless(true); window.__apex.race("bahrain"); });
    await waitApex(page, () => window.__apex.info().track != null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => {
      window.__apex.go();
      document.getElementById("btn-cam").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    await expect(page.locator("#campicker")).toBeVisible();
    const geo = await page.evaluate(() => {
      const r = document.getElementById("campicker").getBoundingClientRect();
      const buttons = [...document.querySelectorAll("#campicker button")].filter((b) => b.getClientRects().length);
      return { left: r.left, right: r.right, n: buttons.length, bad: buttons.filter((b) => {
        const q = b.getBoundingClientRect();
        return b.scrollWidth > b.clientWidth + 1 || q.left < r.left || q.right > r.right;
      }).map((b) => b.textContent) };
    });
    expect(geo.n).toBeGreaterThan(0);
    expect(geo.left).toBeGreaterThanOrEqual(0);
    expect(geo.right).toBeLessThanOrEqual(393);
    expect(geo.bad).toEqual([]);
  });
});

// #15849: the free-camera bar wraps to more rows as UI SIZE grows, and EXIT landed on the climb button.
test.describe("free camera on an upright phone", () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

  test("the bar and EXIT cover no camera control at any UI SIZE", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("apex26.portraitOk", "1"));
    await bootApex(page);
    await page.evaluate(() => { window.__apex.headless(true); window.__apex.race("bahrain"); });
    await waitApex(page, () => window.__apex.info().track != null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => {
      window.__apex.go();
      for (const [k, v] of [["--sat", "59px"], ["--sab", "34px"]]) document.documentElement.style.setProperty(k, v);
      for (const id of ["pausebtn", "pm-settings", "pm-open-visual"]) document.getElementById(id).click();
    });
    await page.waitForFunction(() => !document.getElementById("pm-lighting").disabled, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => document.getElementById("pm-lighting").click());
    await page.waitForFunction(() => document.querySelector('#lighting:not([hidden]) > [data-editor-view="edit"]'),
      null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => document.getElementById("pc-toggle").click());
    // The tuner is a bottom sheet with two views; #freecam is a right rail, seen only once the tuner is closed.
    for (const panel of ["edit", "preview", "freecam"]) {
      await page.evaluate((panel) => {
        if (panel === "preview") document.querySelector("#lighting .ew-preview").click();
        if (panel !== "freecam") return;
        for (const id of ["pc-exit", "lt-close"]) document.getElementById(id).click();
        window.__apex.freeCam(true);
      }, panel);
      await page.waitForFunction((panel) => {
        const lighting = document.getElementById("lighting"), rail = document.getElementById("freecam");
        const shown = panel === "freecam" ? lighting.hidden && !rail.hidden
          : !lighting.hidden && rail.hidden && lighting.querySelector("[data-editor-view]").dataset.editorView === panel;
        return shown && document.body.classList.contains("photo-mode") && document.getElementById("pc-bar").getClientRects().length > 0;
      }, panel, { polling: 100, timeout: BOOT_MS });
      // #15876: narrower phones at UI SIZE 150, and the bar against the #freecam rail.
      for (const [width, height, ui] of [[393, 852, 85], [393, 852, 100], [393, 852, 115], [393, 852, 150], [360, 800, 150], [344, 882, 150]]) {
        await page.setViewportSize({ width, height });
        const clashes = () => page.evaluate(([ui, panel]) => {
          window.__apex.uiScale(ui);
          const box = (id) => document.getElementById(id).getBoundingClientRect();
          const ids = ["pc-up", "pc-down", "pc-look", "pc-move"], bad = [];
          const cross = (a, b) => {
            const p = box(a), q = box(b);
            if (!p.width || !q.width) bad.push(a + " or " + b + " is not painted");
            else if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 0.5
              && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 0.5) bad.push(a + " x " + b);
          };
          if (panel === "freecam") cross("pc-bar", "freecam-inner");
          const bar = box("pc-bar");   // a control wider than the bar would spill out of it unseen by the line above
          for (const el of document.querySelectorAll("#pc-bar > *, #pc-fov")) {
            const r = el.getBoundingClientRect();
            if (r.width && (r.left < bar.left || r.right > bar.right + 0.5)) bad.push((el.id || el.className) + " spills out of the bar");
          }
          ids.forEach((id, i) => {
            cross("pc-exit", id); cross("pc-bar", id);
            if (panel === "preview") cross(id, "lighting-inner");   // #15958: MOVE sat on the toolbar
            for (const other of ids.slice(i + 1)) cross(id, other);
            const r = box(id);
            if (r.left < 0 || r.right > innerWidth || r.bottom > innerHeight) bad.push(id + " is off screen");
          });
          if (Number(getComputedStyle(document.documentElement).getPropertyValue("--ui-scale")) !== ui / 100) bad.push("UI SIZE not applied");
          return bad;
        }, [ui, panel]);
        await expect.poll(clashes, { message: `${panel} at ${width}x${height}, UI SIZE ${ui}`, timeout: 10_000 }).toEqual([]);
      }
    }
  });
});

// REMOVING A WIDGET MUST NEVER SHRINK THE HUD.
//
// fitHud() reads the safe-area insets off the two elements that carry them —
// #minimap on the left, #hud-sectors on the right — because env() is not
// resolvable from script. A `display:none` element has an all-zero rect, so
// once a profile hid the sector box the right inset came out as
// `innerWidth - 0 - 10z`, i.e. the WHOLE VIEWPORT: the cap went negative and
// set()'s 0.4 floor painted every cluster at 40 %. Two shipped profiles hit it
// (MINIMAL, and any broadcast camera outside the broadcast profile), which is
// what "the simple HUD just makes everything tiny" was.
//
// Asserted as a RELATIVE invariant, in ONE boot: read the band's zoom with the
// sector box gone, force it back (`!important`, to beat the profile's own
// `!important` hide), let two HUD ticks re-fit, read again. Fewer widgets can
// only ever need LESS room, so the first number must not be the smaller one.
// Before the fix it was 0.4 against ~1.
test.describe("minimal profile", () => {
  test.setTimeout(300_000);
  test.use({ viewport: LANDSCAPE, hasTouch: true });
  test("hiding the sector box does not shrink every other cluster", async ({ page }) => {
    const v = notchedLandscape;
    await race(page, "buttons", false, v, { profile: "minimal" });
    const zoomNow = () => page.evaluate(() => {
      const r = document.documentElement;
      const s = +r.style.getPropertyValue("--hud-z-top");
      // Unset means "fits at the player's own number" — that IS the scale.
      return s || +r.style.getPropertyValue("--hud-scale") || 1;
    });
    const hidden = await zoomNow();
    await page.evaluate(() => {
      const el = document.getElementById("hud-sectors");
      if (el) el.style.setProperty("display", "flex", "important");
    });
    await page.waitForFunction(() => {
      const el = document.getElementById("hud-sectors");
      return !!el && el.getBoundingClientRect().width > 0;
    }, null, { polling: 100, timeout: 10000 });
    await refitAndWaitStamp(page);   // a fit has RUN with the box shown (no sleep)
    const shown = await zoomNow();
    await page.evaluate(() => {
      const el = document.getElementById("hud-sectors");
      if (el) el.style.removeProperty("display");
    });
    expect(hidden).toBeGreaterThan(0);
    expect(hidden, "a profile that removes a cluster must not shrink the rest")
      .toBeGreaterThanOrEqual(shown);
  });

  // And the profile has to earn its name: MINIMAL means fewer widgets, not
  // smaller ones. These four are what it drops (css/hud.css).
  //
  // THE CAMERA IS PART OF THE FIXTURE, and leaving it out made this test assert
  // something false for six days. `race()` without a `cam` boots the DEFAULT
  // camera, which is COCKPIT — and css/track-detail.css deliberately hides
  // #hud-speed and #hud-gearbox under `body.cockpit-cam`, because from inside
  // the car those readouts are on the steering-wheel LCD and the floating
  // duplicates spoil the view (#hud-energy, #hud-ot and #hud-aero stay, moved
  // beside the wheel by js/ui/hud-layout.js's shipped cockpit layout). So "MINIMAL
  // must keep speed" failed on a rule that has nothing to do with the profile
  // and is working exactly as intended. Chase is the camera this test means:
  // the one where the DOM readouts are the only readouts, and dropping one is
  // therefore the profile's doing. (Its two neighbours above pass a cam for the
  // same reason — this one was simply missed.)
  test("drops the analysis widgets and keeps what you drive by", async ({ page }) => {
    const v = notchedLandscape;
    await race(page, "buttons", false, v, { profile: "minimal", cam: "chase" });
    const r = await page.evaluate(() => {
      const w = (sel) => {
        const el = document.querySelector(sel);
        return el ? el.getBoundingClientRect().width : -1;
      };
      return {
        sectors: w("#hud-sectors"), energy: w("#hud-energy"),
        ot: w("#hud-ot"), aero: w("#hud-aero"),
        best: w("#hud-box-best"),
        pos: w("#hud-pos"), speed: w("#hud-speed"), gear: w("#hud-gear"),
      };
    });
    for (const k of ["sectors", "energy", "ot", "aero", "best"])
      expect(r[k], `MINIMAL must drop ${k}`).toBe(0);
    for (const k of ["pos", "speed", "gear"])
      expect(r[k], `MINIMAL must keep ${k}`).toBeGreaterThan(0);
  });
});

test.describe("HUD editing drafts and explicit recovery", () => {
  test.setTimeout(300_000);
  test.use({ viewport: LANDSCAPE, hasTouch: true });

  const bootDefaults = async page => {
    await page.goto("/");
    await page.waitForFunction(() => !!window.__apex, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => { __apex.agentHelp(); __apex.headless(true); });
    expect(await page.evaluate(() => ({
      coarse: matchMedia("(pointer: coarse)").matches,
      desktop: document.body.classList.contains("desktop"),
      layout: localStorage.getItem("apex26.hudLayout"),
      tower: HudLayout.get("tower", "helmet", "standard").s,
      speed: HudElements.isOn("speed"),
      relative: HudElements.isOn("rel"),
    }))).toEqual({ coarse: true, desktop: false, layout: null, tower: 70, speed: false, relative: true });
  };
  const openDisplay = async page => {
    await page.locator("#pm-settings").tap();
    await page.locator("#pm-open-display").tap();
    if (!await page.locator("#pm-hud-details").evaluate(el => el.open)) await page.locator("#pm-hud-details > summary").tap();
  };
  const closeDisplayAndResume = async page => {
    await page.locator("#pm-settings-close").tap();
    await page.locator("#pm-settings-close").tap();
    await page.locator("#pm-resume").tap();
    await expect(page.locator("#pausemenu")).toBeHidden();
  };

  test("numeric HUD edits keep focused drafts visible and commit only valid completed values", async ({ page }) => {
    await bootDefaults(page);
    await page.evaluate(() => __apex.race("monza"));
    await page.waitForFunction(() => __apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => {
      __apex.go(); __apex.headless(true); __apex.freeze(true); __apex.jump(.1, 30, 0);
    });
    await page.locator("#pausebtn").tap();
    await openDisplay(page);
    // Preview is enabled only with a race HUD. A title-only test would never
    // exercise the page-fading regression while typing into numeric fields.
    expect(await page.evaluate(() => !document.getElementById("hud").hidden)).toBe(true);
    await page.locator("#pm-hudlayout > summary").tap();
    await page.locator("#pm-hl-el-sel").selectOption("sectors");
    await expect(page.locator("html")).not.toHaveAttribute("data-appearance-peek", "hud");
    const saved = () => page.evaluate(() => localStorage.getItem("apex26.hudLayout"));
    const visibleInput = async input => {
      await expect(input).toBeFocused();
      await expect(page.locator("html")).not.toHaveAttribute("data-appearance-peek", "hud");
      const geometry = await input.evaluate(el => {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: innerWidth, height: innerHeight };
      });
      expect(geometry.left).toBeGreaterThanOrEqual(0);
      expect(geometry.right).toBeLessThanOrEqual(geometry.width + 1);
      expect(geometry.top).toBeGreaterThanOrEqual(0);
      expect(geometry.bottom).toBeLessThanOrEqual(geometry.height + 1);
    };
    const typeDraft = async (selector, text) => {
      const before = await saved(), input = page.locator(selector);
      await input.tap();
      await expect(input).toHaveAttribute("type", "number");
      await input.press("Control+A"); await input.press("Backspace");
      for (const character of text) {
        await input.pressSequentially(character);
        await visibleInput(input);
        expect(await saved(), "partial numeric drafts never persist").toBe(before);
      }
      return input;
    };
    for (const [index, cell] of [
      { ...LANDSCAPE, scale: 109, x: "125.5", y: "-90.25" },
      { width: 667, height: 320, scale: 150, x: "-175.25", y: "125.5" },
    ].entries()) {
      await page.setViewportSize({ width: cell.width, height: cell.height });
      if (index) await page.evaluate(scale => __apex.uiScale(scale), cell.scale);
      const x = await typeDraft("#pm-hl-x", cell.x);
      await x.press("Tab");
      await visibleInput(page.locator("#pm-hl-y"));
      expect(await page.evaluate(() => HudLayout.get("sectors").x)).toBe(Number(cell.x));
      // A committed X still previews after traversing unchanged Y and size fields.
      const afterX = await saved();
      await page.locator("#pm-hl-y").press("Tab");
      await visibleInput(page.locator("#pm-hl-s"));
      await page.locator("#pm-hl-s").press("Tab");
      await expect(page.locator("html")).toHaveAttribute("data-appearance-peek", "hud");
      expect(await saved(), "unchanged fields preserve the committed layout").toBe(afterX);
      await page.locator("#pm-hl-y").tap();
      await visibleInput(page.locator("#pm-hl-y"));
      const y = await typeDraft("#pm-hl-y", cell.y);
      await y.press("Tab");
      await visibleInput(page.locator("#pm-hl-s"));
      expect(await page.evaluate(() => HudLayout.get("sectors").y)).toBe(Number(cell.y));
      const beforeInvalid = await saved();
      const previousSize = await page.locator("#pm-hl-s").inputValue();
      const size = await typeDraft("#pm-hl-s", "0");
      await size.press("Tab");
      expect(await saved(), "zero size does not change the committed layout").toBe(beforeInvalid);
      await expect(size).toHaveValue(previousSize);
    }
    const size = await typeDraft("#pm-hl-s", "30.5");
    await size.press("Tab");
    expect(await page.evaluate(() => HudLayout.get("sectors").s)).toBe(30.5);
    await closeDisplayAndResume(page);
    await expect(page.locator("#pmsettings")).toBeHidden();
    expect(await page.evaluate(() => HudLayout.get("sectors").s)).toBe(30.5);
  });

  test("Bring Into View recovers only the selected offscreen widget and survives Done and Resume", async ({ page }) => {
    await bootDefaults(page);
    await page.evaluate(() => __apex.race("monza"));
    await page.waitForFunction(() => __apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => {
      __apex.go(); __apex.headless(true); __apex.freeze(true); __apex.jump(.1, 30, 0);
      HudLayout.set("sectors", { x: 250, y: -250, s: 30 });
    });
    await page.locator("#pausebtn").tap();
    await openDisplay(page);
    await page.locator("#pm-hud-arrange").tap();
    await page.locator("#hud-arrange-element").selectOption("sectors");
    const before = await page.evaluate(() => ({
      value: HudLayout.get("sectors"), all: HudLayout.all()[HudLayout.shown()],
      rect: document.getElementById("hud-sectors").getBoundingClientRect().toJSON(),
      bounds: HudLayout.screenBounds(),
    }));
    expect(before.rect.x > before.bounds.right || before.rect.y + before.rect.height < before.bounds.top).toBe(true);
    await page.locator("#hud-arrange-move").click();
    await page.locator("#hud-arrange-section").selectOption("fit");
    await page.locator("#hud-arrange-recover").tap();
    const recovered = await page.evaluate(() => ({
      value: HudLayout.get("sectors"), all: HudLayout.all()[HudLayout.shown()],
      rect: document.getElementById("hud-sectors").getBoundingClientRect().toJSON(),
      bounds: HudLayout.screenBounds(),
    }));
    expect(recovered.value.s).toBe(before.value.s);
    expect(Math.abs(recovered.rect.width - before.rect.width)).toBeLessThanOrEqual(.5);
    expect(Math.abs(recovered.rect.height - before.rect.height)).toBeLessThanOrEqual(.5);
    expect(recovered.rect.x).toBeGreaterThanOrEqual(recovered.bounds.left - .5);
    expect(recovered.rect.y).toBeGreaterThanOrEqual(recovered.bounds.top - .5);
    expect(recovered.rect.x + recovered.rect.width).toBeLessThanOrEqual(recovered.bounds.right + .5);
    expect(recovered.rect.y + recovered.rect.height).toBeLessThanOrEqual(recovered.bounds.bottom + .5);
    for (const [id, value] of Object.entries(before.all)) {
      if (id !== "sectors") expect(recovered.all[id], id + " was not selected for recovery").toEqual(value);
    }
    await page.locator("#hud-arrange-done").tap();
    const saved = await page.evaluate(() => localStorage.getItem("apex26.hudLayout"));
    await closeDisplayAndResume(page);
    await page.evaluate(async () => {
      GameHud.invalidateFit(); __apex.jump(.1, 30, 0);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    expect(await page.evaluate(() => HudLayout.get("sectors"))).toEqual(recovered.value);
    expect(await page.evaluate(() => localStorage.getItem("apex26.hudLayout"))).toBe(saved);
    const resumed = await page.locator("#hud-sectors").boundingBox();
    for (const key of ["x", "y", "width", "height"]) {
      expect(Math.abs(resumed[key] - recovered.rect[key]), key + " survives Resume").toBeLessThanOrEqual(.5);
    }
    await page.locator("#pausebtn").tap();
    await openDisplay(page);
    await page.locator("#pm-hud-arrange").tap();
    await page.locator("#hud-arrange-element").selectOption("sectors");
    expect(await page.evaluate(() => HudLayout.get("sectors"))).toEqual(recovered.value);
    await page.locator("#hud-arrange-done").tap();
  });
});

// THE LAYOUT CONTROL HAS TO DO SOMETHING. It was reported twice as inert, and
// it was: hud-met-timing / -driver / -compact were body classes with no rule
// behind them. COMPACT is the one that drops both halves, so one boot pins both
// directions — and MAP/GAPS, which have their own controls, must survive it.
test.describe("metrics layout", () => {
  test.setTimeout(300_000);
  test.use({ viewport: LANDSCAPE, hasTouch: true });
  test("COMPACT drops both metric halves and leaves MAP and GAPS alone", async ({ page }) => {
    const v = notchedLandscape;
    await race(page, "buttons", false, v, { layout: "compact" });
    const r = await page.evaluate(() => {
      // Solo fixture: both gap lines are "". Empty-collapse (css/hud.css) hides
      // the plate on purpose — seed one line so COMPACT is judged against a
      // plate that should stay visible, not against the junk-chip hide.
      // The collapse is an attribute hud.js keeps (`.hud-gaps[data-empty]`), so a
      // hand-seeded line clears it here as the next HUD tick would.
      const ahead = document.getElementById("hud-gap-ahead");
      if (ahead) { ahead.textContent = "▲ RIV 0.5s"; delete ahead.parentNode.dataset.empty; }
      const w = (sel) => {
        const el = document.querySelector(sel);
        return el ? el.getBoundingClientRect().width : -1;
      };
      return {
        cls: document.body.className.match(/hud-met-[a-z]+/g) || [],
        sectors: w("#hud-sectors"), energy: w("#hud-energy"),
        best: w("#hud-box-best"),
        pos: w("#hud-pos"), map: w("#minimap"), gaps: w(".hud-gaps"),
      };
    });
    expect(r.cls, "a forced name must reach the body").toEqual(["hud-met-compact"]);
    for (const k of ["sectors", "energy", "best"])
      expect(r[k], `COMPACT must drop ${k}`).toBe(0);
    for (const k of ["pos", "map", "gaps"])
      expect(r[k], `COMPACT must not touch ${k}`).toBeGreaterThan(0);
  });
});

// THE CHIP THAT IS ONLY EVER HIDDEN IN A FIXTURE. #hud-limits is `hidden`
// until player.cutWarn > 0, so every case above measures it as absent and a
// collision check over absent boxes passes for free — the same
// absence-reads-as-normal shape that let it ship painted over the BOOST pedal.
//
// Asserted as GEOMETRY rather than by faking race state: un-hide, read the rect
// and restore INSIDE one evaluate, so the 10 Hz HUD tick cannot re-hide it
// between the write and the read (one task, one forced layout, no race).
// steer-buttons at HUD/BUTTON SIZE ~140%: #hud-sectors shared the right column
// with BOOST/OT and overlapped the pedal discs (steer-touch fix, 2026-10-07).
test.describe("buttons steer high HUD scale", () => {
  test.setTimeout(300_000);
  test.use({ viewport: LANDSCAPE, hasTouch: true });
  test("sector plate clears BOOST and OT (notched landscape, ~140%)", async ({ page }) => {
    const v = notchedLandscape;
    await race(page, "buttons", false, v, { hudScale: 140, btnScale: 140 });
    const targets = [
      { key: "hud-sectors", sel: "#hud-sectors", role: "hud" },
      { key: "btn-boost", sel: "btn-boost", role: "ctrl" },
      { key: "btn-ot", sel: "btn-ot", role: "ctrl" },
    ];
    const recs = await page.evaluate(probeHudElements, { targets });
    expectReadoutsPainted(recs);
    const r = analyzeOverlap(recs, v.w, v.h, v);
    const sectorHits = r.hudClash.filter((p) => p.startsWith("hud-sectors+") || p.endsWith("+hud-sectors"));
    expect(sectorHits, JSON.stringify({ hudClash: r.hudClash, boxes: recs })).toEqual([]);
  });
});

// BUTTONS mode: the touch controls follow BUTTON SIZE only. HUD SIZE resizes the
// readouts and must not move or resize a single control (Bryce, 2026-10-17).
const CONTROL_IDS = ["btn-steer-left", "btn-steer-right", "btn-throttle", "btn-brake",
  "btn-boost", "btn-ot", "btn-aero", "pausebtn", "btn-cam"];
const HUD_INDEPENDENCE_VIEWPORTS = [
  { name: "phone-844x390", w: 844, h: 390, sal: 0, sar: 0, sat: 0, sab: 0 },
  { name: "phone-932x430", w: 932, h: 430, sal: 59, sar: 59, sat: 0, sab: 21, roomy: true },
  { name: "phone-667x375", w: 667, h: 375, sal: 0, sar: 0, sat: 0, sab: 0 },
];
// One BUTTON SIZE per shape (100 / 175 / 100): the measured matrix of all nine was identical (2026-10-17).
for (const [i, v] of HUD_INDEPENDENCE_VIEWPORTS.entries()) for (const btn of [[100, 175, 100][i]]) {
  test.describe(`buttons steer: controls ignore HUD SIZE (${v.name}, BUTTON SIZE ${btn})`, () => {
    test.setTimeout(300_000);
    test.use({ viewport: { width: v.w, height: v.h }, hasTouch: true });
    test("control rects are identical at HUD SIZE min / default / max", async ({ page }) => {
      await race(page, "buttons", false, v, { hudScale: 100, btnScale: btn });
      const rects = {}, gearW = {}, fitDiag = {}, zTop = {};
      for (const hud of [70, 100, 200]) {
        await page.evaluate((pct) => localStorage.setItem("apex26.hudScale", JSON.stringify(pct)), hud);
        await page.reload();
        await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
        await page.addStyleTag({ content: `:root{--sal:${v.sal}px;--sar:${v.sar}px;--sat:${v.sat}px;--sab:${v.sab}px;}` });
        await page.evaluate(() => window.__apex.race("monza"));
        await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
        await page.evaluate(() => window.__apex.go());
        await page.waitForFunction(() => { const b = document.getElementById("pausebtn"); return !!b && !b.hidden; },
          null, { polling: 100, timeout: BOOT_MS });
        await page.evaluate(() => window.GameHud && GameHud.invalidateFit && GameHud.invalidateFit());
        // invalidateFit voids --hud-fit-stamp; jump → refreshHud(true) clears _fitPending so
        // syncPhoneFit can republish (ticks alone can starve under CI load — #2801 / #2941).
        await page.waitForFunction(() => {
          if (document.body.classList.contains("desktop")) return false;
          try { if (window.__apex && window.__apex.jump) window.__apex.jump(0.1, 60, 0); } catch (_) { /* */ }
          GameHud.syncPhoneFit();
          return /^\d+$/.test(document.documentElement.style.getPropertyValue("--hud-fit-stamp"));
        }, null, { polling: 100, timeout: 60_000 });
        fitDiag[hud] = await page.evaluate(() => { const st = document.documentElement.style; return { zDock: st.getPropertyValue("--hud-z-dock"), stamp: st.getPropertyValue("--hud-fit-stamp"), vp: innerWidth + "x" + innerHeight, sab: getComputedStyle(document.documentElement).getPropertyValue("--sab") }; });
        rects[hud] = await page.evaluate((ids) => Object.fromEntries(ids.map((id) => {
          const el = document.getElementById(id);
          if (!el || el.hidden) return [id, null];
          const r = el.getBoundingClientRect();
          return [id, [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 2) / 2)];
        })), CONTROL_IDS);
        // The TIME box is content-sized (min-width 3.09em) and the clock ticks at 10 Hz, so its width
        // follows the digits on screen, not HUD SIZE: 1.0 px short at 200 vs 100 on Pages (runs
        // 39352687412, 39356511794) with --hud-z-top equal. Pin the same widest string inside one
        // evaluate (the tick cannot interleave), read, restore.
        gearW[hud] = await page.evaluate(() => {
          const box = document.getElementById("hud-box-time"), val = document.getElementById("hud-time");
          const was = val.textContent;
          val.textContent = "8:88.888";
          const w = box.getBoundingClientRect().width;
          val.textContent = was;
          return w;
        });
        // The fit publishes --hud-z-top only while the top cap binds (it is removed when the cap is >= HUD SIZE).
        zTop[hud] = await page.evaluate(() => document.documentElement.style.getPropertyValue("--hud-z-top").trim());
      }
      const base = rects[100];
      expect(Object.values(base).filter(Boolean).length, JSON.stringify(base)).toBeGreaterThanOrEqual(7);
      // Controls that do not fit shrink to fit: none may sit off-screen (BOOST at y -14, #2801).
      for (const hud of [70, 100, 200]) for (const [id, r] of Object.entries(rects[hud])) if (r) expect(r[1], `${id} at HUD SIZE ${hud} ${JSON.stringify(fitDiag)}`).toBeGreaterThanOrEqual(0);
      // Non-vacuous: HUD SIZE really did resize the readouts it is meant to resize, on every size step
      // the screen has room for. Where the top cap binds at the larger size, both sizes paint at the
      // cap (fit-to-screen), so a fixed ratio cannot hold there (667x375: 100 and 200 both 81.23 px,
      // #2882). The roomy shape must keep at least one uncapped step, so the check never goes vacuous.
      const sizes = [70, 100, 200], uncapped = [];
      // #2882: a larger HUD SIZE never paints the timing tower smaller than a
      // smaller size on the same viewport (fit-to-screen may plateau, not shrink).
      for (let i = 1; i < sizes.length; i++) {
        expect(gearW[sizes[i]] + 0.05, `monotonic HUD SIZE ${sizes[i - 1]} -> ${sizes[i]} ${JSON.stringify({ gearW, zTop })}`)
          .toBeGreaterThanOrEqual(gearW[sizes[i - 1]]);
      }
      for (let a = 0; a < sizes.length; a++) for (let b = a + 1; b < sizes.length; b++) {
        if (zTop[sizes[b]] !== "") {
          // Excluded only on evidence: the cap really binds at the larger size (a zoom below that HUD SIZE).
          expect(+zTop[sizes[b]], `cap at HUD SIZE ${sizes[b]} ${JSON.stringify({ gearW, zTop })}`).toBeLessThan(sizes[b] / 100);
          continue;
        }
        uncapped.push(`${sizes[a]}->${sizes[b]}`);
        expect(gearW[sizes[b]], `HUD SIZE ${sizes[a]} -> ${sizes[b]} ${JSON.stringify({ gearW, zTop })}`).toBeGreaterThan(gearW[sizes[a]] * 1.3);
      }
      if (v.roomy) expect(uncapped.length, `no uncapped HUD SIZE step on ${v.name} ${JSON.stringify({ gearW, zTop })}`).toBeGreaterThan(0);
      for (const hud of [70, 200]) expect(rects[hud], `HUD SIZE ${hud} vs 100 ${JSON.stringify(fitDiag)}`).toEqual(base);
    });
  });
}

// A plate the player DRAGS beside BOOST, above the pedals (iPhone 15, BUTTON SIZE 237 %): the dock pass
// tested columns only, squeezed it to 48 px every fit, clearControls restored it, and the HUD flickered
// larger <-> smaller (Bryce, 2026-10-17). It shares the pedals' columns, not their rows, so it must keep its
// own width and hold one size across ticks; manual overlap is now permitted.
test.describe("moved sector plate above the pedals (iPhone 15, BUTTON SIZE 237)", () => {
  test.setTimeout(300_000);
  test.use({ viewport: LANDSCAPE, hasTouch: true });
  test("keeps its width and does not resize across ticks", async ({ page }) => {
    // The SHIPPED look (no PIN_PREVIOUS_LOOK): its text size is what makes the filled plate wider than 48 px.
    await bootApex(page);
    await page.evaluate(() => {
      for (const [k, val] of Object.entries({ steerMode: "buttons", hudScale: 122, hudBtnScale: 237.3, radioChat: "off", commentary: "off" })) localStorage.setItem("apex26." + k, JSON.stringify(val));
    });
    await page.reload();
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
    // Filled split times (a fresh race shows "-"), as on lap 2.
    await page.addStyleTag({ content: ":root{--sal:59px;--sar:59px;--sat:0px;--sab:21px;} #hud-sectors .sec-val::after { content: ' 31.234'; }" });
    await page.evaluate(() => window.__apex.race("monza"));
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => window.__apex.go());
    // The race HUD is up and has painted the plate: frame-bound on SwiftShader, like the boot waits above. Not a
    // height: the phone seed (PHONE_STANDARD, js/ui/hud-layout.js) sizes this plate at 70 %, 61 px tall (#5976).
    await page.waitForFunction(() => window.__apex.info().state === "race" && !document.getElementById("hud").hidden
      && document.getElementById("hud-sectors").getBoundingClientRect().height > 0,
      null, { polling: 100, timeout: BOOT_MS });
    // Hold timing content steady while normal HUD ticks continue fitting.
    await page.evaluate(() => { __apex.freeze(true); __apex.headless(true); });
    // DRAGGED THERE, not dropped: the old pass was bistable; a finger drag crosses both positions.
    for (const [x, y] of [[23, 5], [25, 10]]) {
      await page.evaluate(([x, y]) => { HudLayout.set("sectors", { x, y }); }, [x, y]);
      await refitAndWaitStamp(page);   // a fit has RUN at this spot (frozen: no 10 Hz refit to sleep on)
    }
    await page.evaluate(() => document.fonts.ready);
    await refitAndWaitStamp(page);   // the fit after the faces landed (fonts.ready invalidates the fit)
    const seen = await page.evaluate(() => new Promise((resolve) => {
      const out = new Map(), sec = document.getElementById("hud-sectors"), t0 = performance.now();
      const iv = setInterval(() => {
        const r = sec.getBoundingClientRect();
        const key = [r.left, r.top, r.width, r.height].map(Math.round).join(",") + " mw=" + sec.style.maxWidth;
        if (!out.has(key)) out.set(key, { rect: key, html: sec.innerHTML, font: getComputedStyle(sec).font,
          zoom: sec.currentCSSZoom, style: sec.getAttribute("style"), fonts: document.fonts.status,
          owner: sec.hasAttribute("data-hl-user") });
        if (performance.now() - t0 > 3000) { clearInterval(iv); resolve([...out.values()]); }
      }, 50);
    }));
    expect(seen, "one plate state across 3 s of HUD ticks: " + JSON.stringify(seen)).toHaveLength(1);
    const st = await page.evaluate(() => {
      const sec = document.getElementById("hud-sectors"), r = sec.getBoundingClientRect();
      const hits = [...document.querySelectorAll(".touchbtn")].filter((b) => !b.hidden).map((b) => [b.id, b.getBoundingClientRect()])
        // Match clearControls' half-pixel tolerance for fractional zoom edges.
        .filter(([, b]) => b.width && r.left < b.right - .5 && b.left < r.right - .5 && r.top < b.bottom - .5 && b.top < r.bottom - .5).map(([id]) => id);
      return { w: r.width, mw: sec.style.maxWidth, hits, sector: r.toJSON(), brake: document.getElementById("btn-brake").getBoundingClientRect().toJSON() };
    });
    expect(st.mw, JSON.stringify(st)).toBe("");
    expect(st.w, JSON.stringify(st)).toBeGreaterThan(52);
    const offsets = await page.evaluate(() => { const e = document.getElementById("hud-sectors"); return [e.style.getPropertyValue("--hl-x"), e.style.getPropertyValue("--hl-y")]; });
    expect(offsets, "manual positions are never corrected to clear a control").toEqual(["25", "10"]);
  });

  test("small sectors right of Boost survive arranger Done and Resume", async ({ page }) => {
    await bootApex(page);
    await page.evaluate(() => window.__apex.headless(true));
    // Fresh shipped appearance; only the player's explicitly enlarged HUD/buttons differ.
    await page.evaluate(() => window.__apex.race("monza"));
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => {
      __apex.go(); __apex.headless(true); __apex.freeze(true);
      __apex.hudScale(155.25); __apex.btnScale(245); __apex.jump(.1, 30, 0);
    });
    await page.addStyleTag({ content: "#hud-sectors .sec-val::after{content:' 31.234';}" });
    await page.locator("#pausebtn").click();
    await page.locator("#pm-settings").click();
    await page.locator("#pm-open-display").click();
    await page.locator("#pm-hud-details > summary").click();
    await page.locator("#pm-hud-arrange").click();
    await page.locator("#hud-arrange-element").selectOption("sectors");
    await page.locator("#hud-arrange-move").click();
    for (let i = 0; i < 4; i++) await page.locator("#hud-arrange-smaller").click();
    await page.locator("#hud-arrange-move").focus();
    const target = await page.evaluate(() => {
      const s = document.getElementById("hud-sectors").getBoundingClientRect();
      const b = document.getElementById("btn-boost").getBoundingClientRect();
      return { x: s.x + s.width / 2, y: s.y + s.height / 2, dx: b.right + 8 - s.left, dy: b.top - s.top };
    });
    await page.mouse.move(target.x, target.y); await page.mouse.down();
    await page.mouse.move(target.x + target.dx, target.y + target.dy, { steps: 4 }); await page.mouse.up();
    await page.locator("#hud-arrange-done").click();
    const saved = await page.evaluate(() => localStorage.getItem("apex26.hudLayout"));
    await page.locator("#pm-settings-close").click();
    await page.locator("#pm-settings-close").click();
    await page.locator("#pm-resume").click();
    const samples = await page.evaluate(async () => {
      const out = [];
      for (let i = 0; i < 12; i++) {
        GameHud.invalidateFit(); __apex.jump(.1, 30, 0);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const sec = document.getElementById("hud-sectors"), s = sec.getBoundingClientRect();
        const b = document.getElementById("btn-boost").getBoundingClientRect();
        out.push({ x: s.x, y: s.y, w: s.width, h: s.height, mw: sec.style.maxWidth,
          bands: ["top", "bot", "dock"].map(band => document.documentElement.style.getPropertyValue("--hud-z-" + band)),
          rightOfBoost: s.left >= b.right + 4 && s.top < b.bottom && b.top < s.bottom,
          boost: [b.x, b.y, b.width, b.height], size: sec.style.getPropertyValue("--hl-s") });
      }
      return out;
    });
    expect(samples.every(s => s.rightOfBoost), JSON.stringify(samples)).toBe(true);
    expect(samples.every(s => s.mw === "" && +s.size > 0 && +s.size < 1)).toBe(true);
    // Allow the initial resume fit to converge; a continuing two-state loop still fails.
    expect(new Set(samples.slice(-6).map(JSON.stringify)).size, "one plate/button size across settled fits: " + JSON.stringify(samples)).toBe(1);
    const live = await page.evaluate(async () => {
      // Physics is held, but the normal render-loop HUD cadence and periodic fit continue.
      const states = new Set();
      for (let i = 0; i < 40; i++) {
        await new Promise(r => setTimeout(r, 100));
        const s = document.getElementById("hud-sectors").getBoundingClientRect();
        const b = document.getElementById("btn-boost").getBoundingClientRect();
        states.add(JSON.stringify([s.x, s.y, s.width, s.height, b.width, b.height,
          ...["top", "bot", "dock"].map(band => document.documentElement.style.getPropertyValue("--hud-z-" + band))]));
      }
      __apex.freeze(true);
      return [...states];
    });
    expect(live, "stable across normal HUD ticks and the periodic fit").toHaveLength(1);
    expect(await page.evaluate(() => localStorage.getItem("apex26.hudLayout"))).toBe(saved);
  });
});

// TILT was left out of #1191's steer-buttons dock standoff: at HUD 150% the
// sector strip still sat on BOOST (844×390 survey). Same --dock-r-w + anchor
// tether, without regressing the buttons/touch cases above.
test.describe("tilt steer high HUD scale", () => {
  test.setTimeout(300_000);
  test.use({ viewport: W844, hasTouch: true });
  test("sector plate clears BOOST (phone landscape, 150%)", async ({ page }) => {
    const v = { name: "phone-landscape", w: 844, h: 390, sal: 47, sar: 47, sat: 0, sab: 21 };
    await race(page, "tilt", false, v, { hudScale: 150, btnScale: 150 });
    const stampBefore = await page.evaluate(() =>
      document.documentElement.style.getPropertyValue("--hud-fit-stamp"));
    await page.evaluate(() => {
      try { window.__apex.freeze(false); } catch (_) { /* */ }
      if (typeof HudElements !== "undefined") HudElements.set("rel", true);
      window.__apex.jump(0.15, 60, 0);
    });
    await waitPhoneHudFitClearance(page, { rel: true, prevStamp: stampBefore });
    const targets = [
      { key: "hud-sectors", sel: "#hud-sectors", role: "hud" },
      { key: "hud-rel", sel: "#hud-rel", role: "hud" },
      { key: "btn-boost", sel: "btn-boost", role: "ctrl" },
      { key: "btn-ot", sel: "btn-ot", role: "ctrl" },
      { key: "btn-brake", sel: "btn-brake", role: "ctrl" },
      { key: "btn-throttle", sel: "btn-throttle", role: "ctrl" },
    ];
    const recs = await page.evaluate(probeHudElements, { targets });
    expectReadoutsPainted(recs);
    const r = analyzeOverlap(recs, v.w, v.h, v);
    const hits = r.hudClash.filter((p) => p.includes("hud-sectors") || p.includes("hud-rel"));
    expect(hits, JSON.stringify({ hudClash: r.hudClash, boxes: recs })).toEqual([]);
  });
});

// Opt-in RELATIVE / INPUTS ship off; the 2026-10-07 survey turned them on and
// measured readout-on-control (REL×steer/BRAKE, INPUTS×BOOST column / gear box).
async function enableOptIns(page) {
  await page.evaluate(() => {
    if (typeof HudElements === "undefined") throw new Error("HudElements missing");
    for (const id of ["rel", "strat", "inputs"]) HudElements.set(id, true);
    // race() freezes on settle; HudElements → invalidateFit needs a forced fit.
    try { if (window.__apex && window.__apex.jump) window.__apex.jump(0.15, 60, 0); } catch (_) { /* */ }
  });
  await settlePaint(page);
  await page.waitForFunction(() => {
    if (typeof GameHud !== "undefined" && GameHud.syncPhoneFit) GameHud.syncPhoneFit();
    const rel = document.getElementById("hud-rel");
    const inp = document.getElementById("hud-inputs");
    if (!rel || !inp || rel.hidden || inp.hidden) return false;
    const rr = rel.getBoundingClientRect(), ir = inp.getBoundingClientRect();
    if (!(rr.width > 0 && rr.height > 0 && ir.width > 0 && ir.height > 0)) return false;
    // Phone: wait until INPUTS has cleared the steer column (desktop docks stay
    // empty / steer hidden, so the box-size check above is enough there).
    if (!document.body.classList.contains("desktop")) {
      const steerR = document.getElementById("btn-steer-right");
      if (!steerR || steerR.hidden) return false;
      const sr = steerR.getBoundingClientRect();
      if (!(sr.width > 0)) return false;
      const dockRW = parseFloat(document.documentElement.style.getPropertyValue("--dock-r-w"));
      if (!(Number.isFinite(dockRW) && dockRW > 0)) {
        try { if (window.__apex && window.__apex.jump) window.__apex.jump(0.15, 60, 0); } catch (_) { /* */ }
        return false;
      }
      if (ir.left < sr.right + 4) return false;
      if (rr.right > ir.left - 4) return false;
    }
    return true;
  }, null, { polling: 100, timeout: 30_000 });
}

// Broadcast phoneL: announce / flag / LIMITS / TYRES / REL must not overlap
// each other or the touch controls (HUD Desk queue item 1 — survey before:
// 22 overlaps on phoneL-bcast-150-all). 150% is the CI failure (run
// 38604722503, flag+limits after #1501 dropped the flag under --hud-gaps-b).
// 100% is the left-column LIMITS path (`data-limits-left`) so a right-column
// stack must not steal that chip.
test.describe("broadcast phoneL status stack", () => {
  test.setTimeout(300_000);
  test.use({ viewport: W844, hasTouch: true });
  for (const hudScale of [100, 150]) {
    test(`HUD ${hudScale}%: announce/flag/limits/tyre/rel clear each other and touch controls`, async ({ page }) => {
      const v = { name: "phone-landscape", w: 844, h: 390, sal: 47, sar: 47, sat: 0, sab: 21 };
      await race(page, "tilt", false, v, { hudScale, btnScale: 100, profile: "broadcast", cam: "chase" });
      await page.evaluate(() => {
        if (typeof HudElements !== "undefined") {
          HudElements.set("rel", true);
          HudElements.set("strat", false);
          HudElements.set("inputs", false);
        }
        if (window.__apex && window.__apex.tyres) window.__apex.tyres({ level: "real" });
        const tyre = document.getElementById("hud-tyre");
        if (tyre) tyre.hidden = false;
        window.__apex.jump(0.15, 60, 0);
      });
      await waitPhoneHudFitClearance(page, { rel: true });
      const targets = [
        { key: "announce", sel: "#announce", role: "hud" },
        { key: "flag", sel: "#hud-flag", role: "hud" },
        { key: "limits", sel: "#hud-limits", role: "hud" },
        { key: "tyre", sel: "#hud-tyre", role: "hud" },
        { key: "rel", sel: "#hud-rel", role: "hud" },
        { key: "map", sel: "#minimap", role: "hud" },
        { key: "btn-brake", sel: "btn-brake", role: "ctrl" },
        { key: "btn-ot", sel: "btn-ot", role: "ctrl" },
        { key: "btn-steer-left", sel: "btn-steer-left", role: "ctrl" },
      ];
      // Force transient status pieces + probe in ONE evaluate (same contract as
      // the track-limits chip case / hud-survey probeWithTransients). Always
      // paint the CI flag string so a short live flag cannot hide flag+limits.
      const recs = await page.evaluate(({ src, arg }) => {
        const probe = (0, eval)("(" + src + ")");
        const saved = [];
        // A missing piece throws: a silent skip measured nothing and passed (#14133 H11).
        const need = (el, what) => { if (!el) throw new Error(`transient force: ${what} missing`); return el; };
        const force = (id, fill) => {
          const el = need(document.getElementById(id), "#" + id);
          saved.push([el, el.hidden, el.innerHTML]);
          el.hidden = false;
          fill(el);
        };
        force("announce", () => {
          need(document.getElementById("announce-who"), "#announce-who").textContent = "VERSTAPPEN · RADIO · 33";
          need(document.getElementById("announce-text"), "#announce-text").textContent = "CAUTION — CHEAPER STOP, ABOUT 23s LOST";
        });
        force("hud-limits", (el) => { need(el.querySelector("span"), "#hud-limits span").textContent = "●●●○"; });
        force("hud-flag", (el) => { el.textContent = "YELLOW · SECTOR 2"; });
        try { for (const a of document.getAnimations()) { try { a.finish(); } catch (_) { /* */ } } } catch (_) { /* */ }
        if (typeof GameHud !== "undefined" && GameHud.invalidateFit) GameHud.invalidateFit();
        if (typeof GameHud !== "undefined" && GameHud.syncPhoneFit) GameHud.syncPhoneFit();
        try { return probe(arg); }
        finally { for (const [el, hidden, html] of saved.reverse()) { el.innerHTML = html; el.hidden = hidden; } }
      }, { src: probeHudElements.toString(), arg: { targets } });
      expectReadoutsPainted(recs, ["announce", "flag", "limits"]);
      const r = analyzeOverlap(recs.filter((x) => x.visible), v.w, v.h, v);
      const goal = [...r.hudClash, ...r.overlaps].filter((p) =>
        /announce|flag|limits|tyre|rel/.test(p));
      const flagLimits = goal.filter((p) => p.includes("flag") && p.includes("limits"));
      expect(flagLimits, "flag must clear LIMITS on broadcast phoneL: " + JSON.stringify({
        flagLimits, goal, hudClash: r.hudClash, boxes: recs,
      })).toEqual([]);
      expect(goal, JSON.stringify({ goal, hudClash: r.hudClash, overlaps: r.overlaps, boxes: recs })).toEqual([]);
    });
  }
});

test.describe("opt-in readouts vs touch controls", () => {
  test.setTimeout(300_000);
  test.use({ viewport: W844, hasTouch: true });
  test("RELATIVE clears left steer / BRAKE; INPUTS clears right dock (buttons 150%)", async ({ page }) => {
    const v = { name: "phone-landscape", w: 844, h: 390, sal: 47, sar: 47, sat: 0, sab: 21 };
    await race(page, "buttons", false, v, { hudScale: 150, btnScale: 150, cam: "cockpit" });
    await enableOptIns(page);
    const targets = [
      { key: "hud-rel", sel: "#hud-rel", role: "hud" },
      { key: "hud-inputs", sel: "#hud-inputs", role: "hud" },
      { key: "btn-steer-left", sel: "btn-steer-left", role: "ctrl" },
      { key: "btn-steer-right", sel: "btn-steer-right", role: "ctrl" },
      { key: "btn-brake", sel: "btn-brake", role: "ctrl" },
      { key: "btn-boost", sel: "btn-boost", role: "ctrl" },
      { key: "btn-ot", sel: "btn-ot", role: "ctrl" },
      { key: "btn-aero", sel: "btn-aero", role: "ctrl" },
      { key: "btn-throttle", sel: "btn-throttle", role: "ctrl" },
    ];
    const recs = await page.evaluate(probeHudElements, { targets });
    expectReadoutsPainted(recs);
    const r = analyzeOverlap(recs, v.w, v.h, v);
    const hits = r.hudClash.filter((p) => p.includes("hud-rel") || p.includes("hud-inputs"));
    expect(hits, JSON.stringify({ hudClash: r.hudClash, boxes: recs })).toEqual([]);
  });
});

test.describe("desktop INPUTS vs gear box", () => {
  test.setTimeout(300_000);
  test.use({ viewport: { width: 1280, height: 720 }, hasTouch: false });
  test("INPUTS clears SPEED & GEAR at HUD 150% chase", async ({ page }) => {
    const v = { name: "desktop", w: 1280, h: 720, sal: 0, sar: 0, sat: 0, sab: 0 };
    await race(page, "tilt", false, v, { hudScale: 150, cam: "chase" });
    await enableOptIns(page);
    const targets = [
      { key: "hud-inputs", sel: "#hud-inputs", role: "hud" },
      { key: "hud-gearbox", sel: "#hud-gearbox", role: "hud" },
      { key: "hud-speed", sel: "#hud-speed", role: "hud" },
    ];
    const recs = await page.evaluate(probeHudElements, { targets });
    expectReadoutsPainted(recs);
    const r = analyzeOverlap(recs, v.w, v.h, v);
    const hits = r.hudClash.filter((p) => p.includes("hud-inputs"));
    expect(hits, JSON.stringify({ hudClash: r.hudClash, boxes: recs })).toEqual([]);
  });
});

// PORTRAIT RACE-ANYWAY (body.rotate-ok): the bottom cluster must not pile
// TYRES / #hud-plan onto GEAR, or grow the gear box into AERO/OT. Tip before
// this fix (61e0a644 survey): gearbox×tyre 12499px² and gearbox×btn-aero at
// 390×844 chase HUD 150%. Pages-gate only — run locally; say so in the PR.
for (const v of [
  { name: "phone-portrait-390", w: 390, h: 844, sal: 0, sar: 0, sat: 47, sab: 34 },
  { name: "phone-portrait-360", w: 360, h: 740, sal: 0, sar: 0, sat: 0, sab: 0 },
]) {
  test.describe(`portrait bottom cluster (${v.name})`, () => {
    test.setTimeout(300_000);
    test.use({ viewport: { width: v.w, height: v.h }, hasTouch: true });
    test("tilt HUD 150%: tyre/plan clear gear; gear clears AERO/OT", async ({ page }) => {
      await race(page, "tilt", false, v, { hudScale: 150, btnScale: 150, cam: "chase" });
      await page.evaluate(() => {
        document.body.classList.add("rotate-ok");
        localStorage.setItem("apex26.portraitOk", "1");
        if (window.__apex && window.__apex.tyres) window.__apex.tyres({ level: "real" });
        const plan = document.getElementById("hud-plan");
        if (plan && !plan.textContent) plan.textContent = "PLAN NO STOP";
        const tyre = document.getElementById("hud-tyre");
        if (tyre) tyre.hidden = false;
        if (typeof GameHud !== "undefined" && GameHud.invalidateFit) GameHud.invalidateFit();
        window.__apex.jump(0.15, 60, 0);
      });
      await page.waitForFunction(() => {
        const gear = document.getElementById("hud-gearbox");
        const tyre = document.getElementById("hud-tyre");
        const aero = document.getElementById("btn-aero");
        if (!gear || !tyre || tyre.hidden || !aero || aero.hidden) return false;
        const g = gear.getBoundingClientRect(), t = tyre.getBoundingClientRect(), a = aero.getBoundingClientRect();
        if (!(g.width && t.width && a.width)) return false;
        const gearTyre = g.left < t.right - 0.5 && t.left < g.right - 0.5
          && g.top < t.bottom - 0.5 && t.top < g.bottom - 0.5;
        const gearAero = g.left < a.right - 0.5 && a.left < g.right - 0.5
          && g.top < a.bottom - 0.5 && a.top < g.bottom - 0.5;
        return !gearTyre && !gearAero;
      }, null, { polling: 100, timeout: 30_000 });
      const targets = [
        { key: "hud-gearbox", sel: "#hud-gearbox", role: "hud" },
        { key: "hud-tyre", sel: "#hud-tyre", role: "hud" },
        { key: "btn-aero", sel: "btn-aero", role: "ctrl" },
        { key: "btn-ot", sel: "btn-ot", role: "ctrl" },
        { key: "btn-boost", sel: "btn-boost", role: "ctrl" },
      ];
      const recs = await page.evaluate(probeHudElements, { targets });
      expectReadoutsPainted(recs);
      const r = analyzeOverlap(recs, v.w, v.h, v);
      const hits = r.hudClash.filter((p) =>
        p.includes("hud-gearbox") || p.includes("hud-tyre"));
      expect(hits, JSON.stringify({ hudClash: r.hudClash, boxes: recs })).toEqual([]);
    });
  });
}

// PORTRAIT RADIO CARD (race-anyway). Every dock group is 0px tall here, so
// announceLane publishes no lane; `left: calc(var(--announce-lane-x) / …)`
// with no fallback went invalid-at-computed-value-time (`auto`), and the -50%
// shift parked the card at x -72..72 on 390x844, over #minimap. Landscape
// still centres (50% / -50%). Portrait pins the left edge past the map
// column (34% / 0%) so HUD 150% on 390 clears #minimap.
test.describe("portrait radio card (phone-portrait-390)", () => {
  test.setTimeout(300_000);
  const v = { name: "phone-portrait-390", w: 390, h: 844, sal: 0, sar: 0, sat: 47, sab: 34 };
  test.use({ viewport: { width: v.w, height: v.h }, hasTouch: true });
  for (const hudScale of [100, 150]) {
    test(`HUD ${hudScale}%: the card stays on screen and clears the map, timing row and RELATIVE`, async ({ page }) => {
      await race(page, "buttons", false, v, { hudScale, btnScale: hudScale, cam: "chase" });
      const m = await page.evaluate(() => {
        document.body.classList.add("rotate-ok");
        localStorage.setItem("apex26.portraitOk", "1");
        if (typeof HudElements !== "undefined") HudElements.set("rel", true);
        if (typeof GameHud !== "undefined" && GameHud.invalidateFit) GameHud.invalidateFit();
        window.__apex.jump(0.15, 60, 0);
        // The forced HUD refresh can clear the fixture message from race().
        // Restore and measure the unpublished-lane fallback in one browser turn.
        const ann = document.getElementById("announce");
        document.getElementById("announce-who").textContent = "VERSTAPPEN · RADIO · 33";
        document.getElementById("announce-text").textContent = "CAUTION — CHEAPER STOP, ABOUT 23s LOST";
        ann.hidden = false;
        ann.removeAttribute("data-lane-collapsed");
        // Measure the unpublished-lane fallback the player gets on portrait
        // (no dock groups). A leftover hud-radio-top / data-radio-corner from
        // race() would hide the 150% × map overlap Pages 38622878195 hit.
        document.body.classList.remove("hud-radio-top");
        if (document.body.removeAttribute) document.body.removeAttribute("data-radio-corner");
        const root = document.documentElement;
        for (const k of ["--announce-lane-w", "--announce-lane-x", "--announce-lane-shift"]) {
          root.style.removeProperty(k);
        }
        const box = (el) => {
          if (!el || el.hidden) return null;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null;
        };
        const a = box(ann);
        return { a, W: window.innerWidth, H: window.innerHeight, body: document.body.className,
          others: { "#minimap": box(document.getElementById("minimap")),
            ".hud-top": box(document.querySelector(".hud-top")),
            "#hud-rel": box(document.getElementById("hud-rel")) } };
      });
      const why = JSON.stringify(m);
      expect(m && m.a, "announce box missing after wait: " + why).toBeTruthy();
      expect(m.a.left, why).toBeGreaterThanOrEqual(-0.5);
      expect(m.a.top, why).toBeGreaterThanOrEqual(-0.5);
      expect(m.a.right, why).toBeLessThanOrEqual(m.W + 0.5);
      expect(m.a.bottom, why).toBeLessThanOrEqual(m.H + 0.5);
      expect(m.others["#minimap"], "the fixture shows the map: " + why).not.toBeNull();
      const hits = Object.entries(m.others).filter(([, r]) => r
        && r.left < m.a.right - 0.5 && m.a.left < r.right - 0.5
        && r.top < m.a.bottom - 0.5 && m.a.top < r.bottom - 0.5).map(([k]) => k);
      expect(hits, why).toEqual([]);
    });
  }
});

// PORTRAIT RACE-ANYWAY: tower rows + sector times must stay ≥ 10 CSS px
// (same floor as PR #1734 / the gap-chip clamp) and must not paint over
// each other, the gear/speed dash, PLAN, or the radio card. The VIEWS
// loop above skips `.hud-top` / `#hud-sectors` on portrait (rotate-device
// overlay); this is the rotate-ok path the player actually races.
for (const v of [
  { name: "phone-portrait-390", w: 390, h: 844, sal: 0, sar: 0, sat: 47, sab: 34 },
  { name: "phone-portrait-430", w: 430, h: 932, sal: 0, sar: 0, sat: 59, sab: 34 },
]) {
  test.describe(`portrait tower/sectors readable (${v.name})`, () => {
    test.setTimeout(300_000);
    test.use({ viewport: { width: v.w, height: v.h }, hasTouch: true });
    test("HUD 150%: tower and sectors stay ≥ 10 CSS px and clear dash/plan/announce", async ({ page }) => {
      await race(page, "tilt", false, v, { hudScale: 150, btnScale: 150, cam: "chase" });
      await page.evaluate(() => {
        document.body.classList.add("rotate-ok");
        localStorage.setItem("apex26.portraitOk", "1");
        const plan = document.getElementById("hud-plan");
        if (plan && !plan.textContent) plan.textContent = "PLAN NO STOP";
        // race() unhides #announce with a long radio line for the landscape
        // card tests. Portrait race-anyway keeps that slot collapsed until a
        // message; leave it collapsed so we assert the shipped announce area.
        const ann = document.getElementById("announce");
        if (ann) {
          ann.hidden = true;
          ann.setAttribute("data-lane-collapsed", "");
        }
        if (typeof GameHud !== "undefined" && GameHud.invalidateFit) GameHud.invalidateFit();
        window.__apex.jump(0.15, 60, 0);
      });
      const got = await page.waitForFunction(() => {
        const tower = document.querySelector(".hud-top");
        const sectors = document.getElementById("hud-sectors");
        const label = tower && tower.querySelector(".hud-label");
        const secVal = sectors && (sectors.querySelector(".sec-val") || sectors);
        if (!tower || !sectors || !label || sectors.hidden) return false;
        const zOf = (el) => el.currentCSSZoom || 1;
        const painted = (el) => parseFloat(getComputedStyle(el).fontSize) * zOf(el);
        const box = (el) => {
          if (!el || el.hidden) return null;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0
            ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null;
        };
        const t = box(tower), s = box(sectors);
        if (!t || !s) return false;
        return {
          labelPx: painted(label), secPx: painted(secVal),
          zTop: document.documentElement.style.getPropertyValue("--hud-z-top"),
          t, s,
          others: {
            "#hud-gearbox": box(document.getElementById("hud-gearbox")),
            "#hud-speed": box(document.getElementById("hud-speed")),
            "#hud-plan": box(document.getElementById("hud-plan")),
            "#announce": box(document.getElementById("announce")),
          },
        };
      }, null, { polling: 100, timeout: 30_000 });
      const m = await got.jsonValue();
      const why = JSON.stringify(m);
      expect(m.labelPx, "tower label painted px: " + why).toBeGreaterThanOrEqual(10);
      expect(m.secPx, "sector time painted px: " + why).toBeGreaterThanOrEqual(10);
      const hits = Object.entries({ ".hud-top": m.t, "#hud-sectors": m.s, ...m.others })
        .filter(([, r]) => r);
      const clashes = [];
      for (let i = 0; i < hits.length; i++) {
        for (let j = i + 1; j < hits.length; j++) {
          const a = hits[i][1], b = hits[j][1];
          if (a.left < b.right - 0.5 && b.left < a.right - 0.5
              && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) {
            clashes.push(hits[i][0] + "+" + hits[j][0]);
          }
        }
      }
      expect(clashes, why).toEqual([]);
    });
  });
}

test.describe("track-limits chip", () => {
  test.setTimeout(300_000);
  test.use({ viewport: LANDSCAPE, hasTouch: true });
  test("clears the touch dock when a warning shows", async ({ page }) => {
    const v = notchedLandscape;
    await race(page, "buttons", false, v);
    const r = await page.evaluate(() => {
      const el = document.getElementById("hud-limits");
      if (!el) return { missing: true };
      const was = el.hidden;
      el.hidden = false;
      const span = el.querySelector("span");
      const text = span ? span.textContent : "";
      if (span) span.textContent = "\u25cf\u25cf\u25cf\u25cb";   // the widest state: 3 of 4 struck
      const box = el.getBoundingClientRect();
      const hits = [];
      for (const id of ["btn-boost", "btn-ot", "btn-brake", "btn-aero", "btn-throttle"]) {
        const c = document.getElementById(id);
        if (!c || c.hidden) continue;
        const b = c.getBoundingClientRect();
        if (!b.width) continue;
        if (box.left < b.right && b.left < box.right && box.top < b.bottom && b.top < box.bottom) hits.push(id);
      }
      el.hidden = was;
      if (span) span.textContent = text;
      return { hits, w: box.width, right: box.right, vw: window.innerWidth };
    });
    expect(r.missing, "#hud-limits must exist to be asserted about").toBeFalsy();
    expect(r.w, "the chip must actually have a box once un-hidden").toBeGreaterThan(0);
    expect(r.hits, "a track-limits warning must not paint over a tap target").toEqual([]);
    expect(r.right, "and must stay on screen").toBeLessThanOrEqual(r.vw);
  });
});

// THE POS LIGHT CELL (design pass 2a): a light plate with dark ink. HIGH CONTRAST
// (the shipped default, and Bryce's own export) once repainted the plate with
// `:root[data-ui-contrast="high"] :is(.hud-box, #announce)`, whose :is() took
// #announce's id specificity and beat the light-cell rule, leaving dark ink on
// a dark plate (#4300). This file pins contrast "off" for geometry, so the
// probe flips it live and reads the computed ink against the computed plate.
test.describe("POS cell ink follows its plate", () => {
  test.setTimeout(300_000);
  test.use({ viewport: W844, hasTouch: true });
  test("HIGH CONTRAST on/off x broadcast/standard x rank flash up/down/none", async ({ page }) => {
    await race(page, "buttons", false, { sal: 0, sar: 0, sat: 0, sab: 0 });
    const rows = await page.evaluate(() => {
      // Computed colours come back as rgb()/rgba(), oklab() (a color-mix) or color(srgb …).
      const rgba = (c) => {
        const n = (c.match(/-?[\d.]+(?:e-?\d+)?%?/g) || []).map((x) => (x.endsWith("%") ? parseFloat(x) / 100 : parseFloat(x)));
        if (c.startsWith("rgb")) return [n[0], n[1], n[2], n.length > 3 ? n[3] : 1];
        if (c.startsWith("color(srgb")) return [n[0] * 255, n[1] * 255, n[2] * 255, n.length > 3 ? n[3] : 1];
        if (c.startsWith("oklab")) {
          const [Lk, A, B] = n, l = (Lk + 0.3963377774 * A + 0.2158037573 * B) ** 3,
            m = (Lk - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (Lk - 0.0894841775 * A - 1.291485548 * B) ** 3;
          const g = (v) => 255 * Math.min(1, Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
          return [g(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), g(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
            g(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s), n.length > 3 ? n[3] : 1];
        }
        throw new Error("unparsed colour " + c);
      };
      // The ground an element paints on: its own and its ancestors' backgrounds over a black scene.
      const ground = (el) => { const stack = []; for (let e = el; e && e !== document.body; e = e.parentElement) stack.push(rgba(getComputedStyle(e).backgroundColor));
        let g = [0, 0, 0]; for (const [r, gg, b, a] of stack.reverse()) g = [r * a + g[0] * (1 - a), gg * a + g[1] * (1 - a), b * a + g[2] * (1 - a)]; return g; };
      const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
      const L = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      const ratio = (a, b) => (Math.max(L(a), L(b)) + 0.05) / (Math.min(L(a), L(b)) + 0.05);
      // A running race animates colour and background: a sync read right after a change
      // returns the transition's START value, so the probe freezes them first.
      const still = document.createElement("style");
      still.textContent = "#hud, #hud * { transition: none !important; animation: none !important; }";
      document.head.appendChild(still);
      const pos = document.getElementById("hud-pos"), label = document.querySelector("#hud-box-pos .hud-label");
      const out = [];
      for (const hc of [true, false]) for (const bc of [false, true]) for (const delta of [null, "up", "down"]) {
        AppearanceOpts.setContrast(hc ? "high" : "off");   // the settings row's own path
        if ((document.documentElement.dataset.uiContrast === "high") !== hc) throw new Error("HIGH CONTRAST did not switch");
        document.body.classList.toggle("hud-prof-broadcast", bc);
        if (delta) pos.dataset.delta = delta; else delete pos.dataset.delta;
        for (const [what, el] of [["value", pos], ["label", label]]) {
          if (!el || !el.getClientRects().length) continue;
          const ink = rgba(getComputedStyle(el).color), g = ground(el);
          const inkOn = ink.slice(0, 3).map((c, i) => c * ink[3] + g[i] * (1 - ink[3]));
          out.push({ hc, bc, delta, what, ratio: +ratio(inkOn, g).toFixed(2), ink: getComputedStyle(el).color, ground: g.map(Math.round) });
        }
      }
      still.remove();
      return out;
    });
    expect(rows.length, "the POS value and label must both be probed").toBeGreaterThanOrEqual(24);
    // Anti-vacuity: the cells must not all measure alike (a broken colour read did, at 18.05:1).
    expect(new Set(rows.map((r) => r.ratio)).size, `the probe must see different inks/plates: ${JSON.stringify(rows)}`).toBeGreaterThan(2);
    const bad = rows.filter((r) => r.ratio < 4.5);
    expect(bad, `every POS ink must clear 4.5:1 on the plate it actually paints on: ${JSON.stringify(bad)}`).toEqual([]);
  });
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 }, hasTouch: false });
  test("hides the whole touch stack, keeping only the pause button", async ({ page }) => {
    await race(page, "tilt", false, { sal: 0, sar: 0, sat: 0, sab: 0 });
    const shown = await page.evaluate((ids) => ids.filter((id) => {
      const el = document.getElementById(id);
      if (!el) return false;
      const cs = getComputedStyle(el);
      return !el.hidden && cs.display !== "none" && cs.visibility !== "hidden";
    }), CTRL);
    expect(shown).toEqual(["pausebtn"]);
  });
});

// Rank-0 pin for PR #1024: appearance-studio / settings-tab CSS routes this
// 32-test file, but leaving it out of the diff dropped it as over-budget
// overflow (DROPPED=1) while every selected shard passed. An edited spec is
// rank 0 in select-specs, so this comment keeps the HUD layout gate in the
// plan. Do not skip it.
// Rank-0 pin for PR #1077: Home resize + UiLayers 0-box :modal ranking
// likewise routes this file; overflow 8 dropped it (run 37438922786). Same
// lever — touch the spec, do not skip it. Overflow was also raised 8→9.

// fitHud IDEMPOTENCE (Pages compact-minimap flake). Two invalidate+tick passes
// on a settled compact viewport must publish the same --hud-z-top, and that
// value must equal #minimap's effective zoom. This file runs in the Pages gate
// only (not the PR fast tier) — say so in the PR body when this case lands.
test.describe("fitHud zoom determinism", () => {
  test.setTimeout(300_000);
  test.use({ viewport: LANDSCAPE, hasTouch: true });
  test("two fits publish the same zTop and #minimap zoom matches it", async ({ page }) => {
    const v = notchedLandscape;
    await race(page, "buttons", false, v);
    await page.evaluate(() => {
      if (window.__apex && window.__apex.uiScale) window.__apex.uiScale(200);
    });
    await refitAndWaitStamp(page);   // fit #1 has RUN (new --hud-fit-stamp)
    // A settled zoom (no transition on the top band).
    await page.waitForFunction(() => {
      const root = document.documentElement;
      const mm = document.getElementById("minimap");
      if (!mm || innerWidth !== 852) return false;
      const zTop = root.style.getPropertyValue("--hud-z-top");
      const want = +zTop || +getComputedStyle(root).getPropertyValue("--hud-scale") || 1;
      const zoom = mm.currentCSSZoom || 1;
      const anims = mm.getAnimations().filter((a) => a.playState === "running" || a.pending);
      return anims.length === 0 && Math.abs(zoom - want) < 1e-3;
    }, null, { polling: 100, timeout: 10_000 });
    const snap = () => page.evaluate(() => {
      const root = document.documentElement;
      const mm = document.getElementById("minimap");
      const zTop = root.style.getPropertyValue("--hud-z-top");
      const want = +zTop || +getComputedStyle(root).getPropertyValue("--hud-scale") || 1;
      return {
        zTop,
        want,
        zoom: mm ? mm.currentCSSZoom : null,
        dockRW: root.style.getPropertyValue("--dock-r-w"),
      };
    });
    const a = await snap();
    // Fit #2: forced and proven by a NEW stamp. The old predicate ended
    // `(zTop === prev.zTop || zTop !== undefined)`, always true, so b could be
    // a snapshot of fit #1 and the comparison below proved nothing.
    await refitAndWaitStamp(page);
    await page.waitForFunction(() => {
      const root = document.documentElement;
      const mm = document.getElementById("minimap");
      if (!mm) return false;
      const zTop = root.style.getPropertyValue("--hud-z-top");
      const want = +zTop || +getComputedStyle(root).getPropertyValue("--hud-scale") || 1;
      const zoom = mm.currentCSSZoom || 1;
      // A re-fit has run (dock inset re-published) and zoom still matches.
      const dockRW = root.style.getPropertyValue("--dock-r-w");
      return dockRW !== "" && Math.abs(zoom - want) < 1e-3;
    }, null, { polling: 100, timeout: 10_000 });
    const b = await snap();
    expect(b.zTop, "second fit must not flip --hud-z-top " + JSON.stringify({ a, b }))
      .toBe(a.zTop);
    expect(b.dockRW, "second fit must not flip --dock-r-w " + JSON.stringify({ a, b }))
      .toBe(a.dockRW);
    expect(Math.abs((b.zoom || 1) - b.want) < 1e-3,
      "published zTop must equal #minimap zoom " + JSON.stringify(b)).toBe(true);
  });
});

// SPEED PARITY (Handling survey: HUD 315 vs wheel 343 "in the same frame").
// The game's rAF callback runs physics, then render() — which draws the wheel
// LCD digits (CarMesh.getSpeedDigit meshes) — then updateHud(), which paints
// #hud-speed-n. A microtask queued at a frame's first LCD digit runs after that
// whole callback, so it reads exactly the pair the frame put on screen. Natural
// frames under full throttle: the number moves, and the two must never split.
//
// Do NOT boot through race() above. That helper polls info().track for BOOT_MS
// (45 s) after firing __apex.race() without awaiting its thenable, then freezes
// for HUD-fit probes. Pages 38604708051 oversize-hud-layout (last of 43, 2
// workers): that wait expired at 47.4 s while bahrain scenery was still
// logging at 50.5 s (phys:null — go() never ran). Same class as fixtures.js
// awaitTrackBuild: a slow box is not a wedge. This block waits on Log progress
// and the race() thenable, and leaves the loop unfrozen so LCD frames arrive.
test.describe("speed readouts", () => {
  test.setTimeout(300_000);
  // The claim is two digit strings drawn in one frame, not layout, so the frame
  // is kept small: SwiftShader frame cost scales with pixels, and the 12-frame
  // LCD wait is the longest wait in this test (one local repeat spent ~115 s of
  // its 120 s there at 1280x720; #1956).
  test.use({ viewport: { width: 640, height: 360 }, hasTouch: false });

  // ONE boot, waited on progress (#1956). Last test on the oversize-hud-layout
  // shard (2 workers, 46 cases): the box is hot, and Pages 38660546141 timed
  // out the FIRST of two boots (goto, then reload to apply the keys) at 45 s
  // while the page was still logging its build at 53 s (cold __apex boot
  // measured 50.8 s). 39b45576/4a1039c0 raised both waits to RACE_BUILD_MS;
  // this replaces that with one boot (keys seeded from an init script, no
  // reload) and awaitApexBoot, which fails a boot that goes quiet for BOOT_MS,
  // as before, but lets a visibly working one finish. The GP build itself
  // (bahrain-class, 49-54 s on loaded llvmpipe) is waited out by
  // awaitTrackBuild below, not by a clock.
  async function bootCockpitMonza(page) {
    await page.addInitScript(PIN_PREVIOUS_LOOK);
    await page.addInitScript(() => {
      try {
        localStorage.setItem("apex26.steerMode", JSON.stringify("tilt"));
        localStorage.setItem("apex26.manual", JSON.stringify(false));
      } catch (_) {}
    });
    await page.goto("/");
    await awaitApexBoot(page);
    await page.evaluate(() => {
      window.__spdRace = "pending";
      Promise.resolve(window.__apex.race("monza")).then(
        () => { window.__spdRace = "ok"; },
        (e) => { window.__spdRace = "err:" + ((e && e.message) || e); });
    });
    await awaitTrackBuild(page, undefined, undefined, { raceFlag: "__spdRace" });
    await page.evaluate(() => {
      const a = window.__apex;
      a.freeze(false);
      a.headless(false);
      a.go();
      a.camera("cockpit");
      a.jump(0.1, 60, 0);
    });
  }

  test("cockpit wheel LCD and HUD speed show one number in the same frame", async ({ page }) => {
    await bootCockpitMonza(page);
    await page.evaluate(() => {
      const a = window.__apex, gfx = window.GLX, hudN = document.getElementById("hud-speed-n");
      const digitOf = new Map();
      for (let d = 0; d <= 9; d++) digitOf.set(CarMesh.getSpeedDigit(d), d);
      const pairs = window.__spdPairs = [];
      const orig = gfx.draw;
      let cur = null;
      gfx.draw = function (mesh) {
        if (digitOf.has(mesh) && pairs.length < 12) {
          if (!cur) {
            const rec = cur = { wheel: "", kph: a.obs().dashKph };
            queueMicrotask(() => { rec.hud = hudN.textContent; pairs.push(rec); cur = null; if (pairs.length >= 12) gfx.draw = orig; });
          }
          cur.wheel += digitOf.get(mesh);
        }
        return orig.apply(this, arguments);
      };
      // n=0: latch throttle on _testInput without a manual step. Natural rAF
      // frames then draw the LCD under that held input.
      a.act({ throttle: true, steer: 0 }, 1 / 60, 0);
    });
    try {
      await page.waitForFunction(() => (window.__spdPairs || []).length >= 12, null, {
        polling: 100, timeout: 120_000,
      });
    } catch (err) {
      const diag = await page.evaluate(() => {
        let track = null, frozen = null, headless = null;
        try { track = window.__apex.info().track; } catch (_) { /* */ }
        try { frozen = window.__apex.freeze(); } catch (_) { /* */ }
        try { headless = window.__apex.headless(); } catch (_) { /* */ }
        return { n: (window.__spdPairs || []).length, track, frozen, headless };
      });
      throw new Error(`speed pairs never reached 12: ${JSON.stringify(diag)}\n${err.message}`);
    }
    const pairs = await page.evaluate(() => window.__spdPairs);
    const why = JSON.stringify(pairs);
    expect(pairs.every((p) => p.wheel.length > 0 && p.kph > 100), "the wheel LCD drew a speed at race pace: " + why).toBe(true);
    expect(pairs.filter((p) => p.wheel !== p.hud), "wheel LCD vs #hud-speed-n, same frame: " + why).toEqual([]);
  });
});


test.describe("unrestricted manual widgets", () => {
  test.use({ viewport: W844, hasTouch: true });
  test.setTimeout(300_000);
  // #3267: a live switch to the BROADCAST style paints that style's own layout set; the tower
  // must land on screen and the map must carry the move once (hud-survey lead05).
  test("a live switch to BROADCAST keeps the tower on screen and moves the map once", async ({ page }) => {
    await page.setViewportSize(W844);
    await bootApex(page);
    await page.evaluate(() => { __apex.headless(true); __apex.race("monza"); });
    await page.waitForFunction(() => __apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => { __apex.go(); __apex.camera("chase"); __apex.jump(.1, 30, 0); });
    const read = async () => {
      await page.evaluate(() => __apex.freeze(false));
      await refitAndWaitStamp(page);   // a fit has RUN after the switch
      return page.evaluate(() => {
        const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top }; };
        return { tower: r(".hud-top"), map: r("#minimap"), w: innerWidth };
      });
    };
    const live = () => page.evaluate(() => { const s = document.getElementById("pm-hudprofile-sel"); s.value = "broadcast"; s.dispatchEvent(new Event("change", { bubbles: true })); });
    await page.evaluate(() => { __apex.freeze(false); const s = document.getElementById("pm-hudprofile-sel"); s.value = "standard"; s.dispatchEvent(new Event("change", { bubbles: true }));
      HudLayout.set("tower", { x: 3 }, "other", "broadcast"); HudLayout.set("map", { y: 10 }, "other", "broadcast"); });
    await live();
    const moved = await read();
    expect(moved.tower.l).toBeGreaterThanOrEqual(0);
    expect(moved.tower.r).toBeLessThanOrEqual(moved.w);
    // MAP y+10 = 10 % of 390 on top of the style's 10 px anchor, applied once (not doubled by the switch).
    expect(Math.abs(moved.map.t - (10 + 390 * 0.1))).toBeLessThan(8);
  });

  test("all widgets keep offscreen geometry through Done, Resume and rotation", async ({ page }) => {
    await bootApex(page);
    await page.evaluate(() => { __apex.headless(true); __apex.race("monza"); });
    await page.waitForFunction(() => __apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => { __apex.go(); __apex.freeze(true); __apex.jump(.1, 30, 0); });
    await page.locator("#pausebtn").click(); await page.locator("#pm-settings").click();
    await page.locator("#pm-open-display").click(); await page.locator("#pm-hud-details > summary").click();
    await page.locator("#pm-hud-arrange").click();
    // ARRANGE HUD is lazy (#5976): its first tap loads js/ui/hud-arrange.js, then builds the picker.
    await page.waitForFunction(() => typeof HudArrange !== "undefined" && document.querySelector("#hud-arrange-element option"),
      null, { polling: 100, timeout: BOOT_MS });
    const ids = await page.locator("#hud-arrange-element option").evaluateAll(es => es.map(e => e.value));
    // Includes the event-only finish card. On touch the three the buttons carry (OVERTAKE / AERO / BRAKE BIAS) have no box and are not offered (#5256).
    const offered = await page.evaluate(() => ({ all: HudLayout.ELEMENTS.length,
      want: HudLayout.ELEMENTS.length - (document.body.classList.contains("desktop") ? 0 : HudArrange.TOUCH_CARRIED.length) }));
    expect(offered.all).toBe(20);
    expect(ids).toContain("finish");
    expect(ids).toHaveLength(offered.want);
    await page.locator("#hud-arrange-move").click();
    for (const id of ids) {
      await page.locator("#hud-arrange-element").selectOption(id);
      if (id === "finish") await expect(page.locator("#retired-skip")).toBeVisible();
      await page.locator("#hud-arrange-move").focus();
      for (let i = 0; i < 11; i++) await page.keyboard.press("Shift+ArrowRight");
      for (let i = 0; i < 8; i++) await page.locator("#hud-arrange-smaller").click();
    }
    // Explicit fractional positions and scales exercise the same persisted public setter.
    await page.evaluate(() => { for (const [id] of HudLayout.ELEMENTS) HudLayout.set(id, { x: 125.25, y: -110.5, s: id === "map" ? 350 : 20 }); });
    const detached = await page.evaluate(() => {
      const el = document.getElementById("hud-energy"), parent = el.parentNode.id;
      HudLayout.resetEl("energy");
      // Reset restores the FACTORY placement. On a touch phone's STANDARD HUD that is the PHONE_STANDARD seed
      // (js/ui/hud-layout.js, Bryce 2026-11-20): #hud owns it, flagged data-hl-seed + data-hl-bottom so the
      // bottom band's caps still measure it. Anything without a seed goes back into .hud-bottom.
      const seeded = el.hasAttribute("data-hl-seed");
      const restored = seeded ? el.parentNode.id === "hud" && el.hasAttribute("data-hl-bottom") : el.parentNode.classList.contains("hud-bottom");
      HudLayout.set("energy", { x: 125.25, y: -110.5, s: 20 });
      return { parent, seeded, restored, detachedAgain: el.parentNode.id, seedAgain: el.hasAttribute("data-hl-seed") };
    });
    expect(detached).toEqual({ parent: "hud", seeded: true, restored: true, detachedAgain: "hud", seedAgain: false });
    const mapSizes = await page.evaluate(() => {
      const body = document.body, previous = body.getAttribute("data-density");
      const sizes = ["compact", "normal"].map(density => {
        body.setAttribute("data-density", density);
        const css = getComputedStyle(document.getElementById("minimap"));
        return [css.width, css.height];
      });
      if (previous == null) body.removeAttribute("data-density"); else body.setAttribute("data-density", previous);
      return sizes;
    });
    expect(mapSizes).toEqual([["128px", "128px"], ["128px", "128px"]]);
    const saved = await page.evaluate(() => localStorage.getItem("apex26.hudLayout"));
    const check = async () => {
      const rows = await page.evaluate(async () => {
        GameHud.invalidateFit(); __apex.jump(.1, 30, 0);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        HudLayout.fit();
        return HudLayout.ELEMENTS.map(([id, , sel]) => {
          const el = document.querySelector(sel), cs = getComputedStyle(el);
          return { id, x: el.style.getPropertyValue("--hl-x"), y: el.style.getPropertyValue("--hl-y"),
            s: el.style.getPropertyValue("--hl-s"), clear: ["--hud-clear-x", "--hud-clear-y"].map(k => el.style.getPropertyValue(k)),
            dropped: el.hasAttribute("data-col-drop"), capped: [cs.maxWidth, cs.maxHeight] };
        });
      });
      for (const r of rows) {
        expect(r.x, r.id).toBe("125.25"); expect(r.y, r.id).toBe("-110.5");
        expect(r.s, r.id).toBe(r.id === "map" ? "3.5" : "0.2");
        expect(r.clear, r.id).toEqual(["", ""]); expect(r.dropped, r.id).toBe(false);
        expect(r.capped, r.id).toEqual(["none", "none"]);
      }
      expect(await page.evaluate(() => localStorage.getItem("apex26.hudLayout"))).toBe(saved);
    };
    await page.locator("#hud-arrange-done").click();
    await page.locator("#pm-settings-close").click(); await page.locator("#pm-settings-close").click();
    await page.locator("#pm-resume").click(); await check();
    const cameraParents = await page.evaluate(() => {
      const set = HudLayout.shown(), el = document.getElementById("hud-energy");
      HudLayout.setCam(set === "other" ? "helmet" : "chase");
      // The other camera set has no stored entry: it paints its factory placement (the phone seed, as above).
      const seeded = el.hasAttribute("data-hl-seed");
      const automatic = seeded ? el.parentNode.id === "hud" && el.hasAttribute("data-hl-bottom") : el.parentNode.classList.contains("hud-bottom");
      HudLayout.setCam(set === "other" ? "chase" : set);
      return { seeded, automatic, manualAgain: el.parentNode.id, seedAgain: el.hasAttribute("data-hl-seed") };
    });
    expect(cameraParents).toEqual({ seeded: true, automatic: true, manualAgain: "hud", seedAgain: false });
    await page.setViewportSize({ width: 390, height: 844 }); await check();
    await page.setViewportSize(W844); await check();
    await page.reload(); await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
    expect(await page.evaluate(() => localStorage.getItem("apex26.hudLayout"))).toBe(saved);
  });
});

// #8623 N1: Bryce's live export MOVED the radio card (MOVE & SIZE). Its saved y is a share of the height, so the spot
// that sits between the map and TYRES at 852x393 fell on the map's foot and TYRES / PLAN NO STOP at his short Safari
// window (852x283). HudLayout.keepUser clears a moved card only on a real hit: 283 moves, 393 keeps the saved spot.
test.describe("moved radio card on his short Safari window (live export)", () => {
  test.setTimeout(300_000);
  /** In-page: show the radio card with its longest tenant, refit in this task (as hud-survey does), read the boxes. */
  function radioBoxes() {
    const ann = document.getElementById("announce");
    document.getElementById("announce-who").textContent = "VERSTAPPEN · RADIO · 33";
    document.getElementById("announce-text").textContent = "CAUTION — CHEAPER STOP, ABOUT 23s LOST";
    ann.hidden = false;
    GameHud.invalidateFit();
    const box = (sel) => {
      const el = document.querySelector(sel);
      if (!el || el.hidden || (el.checkVisibility && !el.checkVisibility())) return null;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? { sel, l: r.left, t: r.top, r: r.right, b: r.bottom } : null;
    };
    return { placed: document.body.hasAttribute("data-radio-placed"), card: box("#announce"),
      others: ["#minimap", "#hud-tyre", ".hud-top", ".hud-gaps", "#hud-sectors", "#btn-steer-left", "#btn-steer-right",
        "#btn-boost", "#btn-throttle", "#btn-brake", "#pausebtn", "#btn-cam"].map(box).filter(Boolean) };
  }
  for (const [win, steer] of [["safari-short", "buttons"], ["safari-short", "touch"], ["standalone", "buttons"]]) {
    test(`${win} ${steer}: the card clears the map, TYRES and the controls`, async ({ browser, baseURL }) => {
      const { context, page } = await openBrycePhone(browser, { window: win, dpr: 1 });
      try {
        await context.addInitScript(() => { window.__TEST_MODE = true; });
        await page.goto(String(baseURL), { waitUntil: "domcontentloaded", timeout: 90_000 });
        await waitApex(page, () => window.__apex && window.__apex.race, { polling: 100, timeout: BOOT_MS });
        await page.evaluate(() => { window.__apex.headless(true); window.__apex.race("monza"); });
        await waitApex(page, () => window.__apex.info().track === "monza", { polling: 100, timeout: BOOT_MS });
        await page.evaluate((want) => {
          window.__apex.go(); window.__apex.jump(0.2, 45);
          const sel = document.getElementById("pm-steer-sel");
          if (sel && sel.value !== want) { sel.value = want; sel.dispatchEvent(new Event("change", { bubbles: true })); }
          window.__apex.snapCam(); window.__apex.freeze(true);
        }, steer);
        await page.waitForSelector("#hud:not([hidden])");
        await refitAndWaitStamp(page);   // the steer switch's dock refit has RUN
        // Both legs must really differ (the row exists with the menu shut) and paint his MOVED card's saved spot.
        const st = await page.evaluate(() => ({ steer: document.body.classList.contains("steer-" + document.getElementById("pm-steer-sel")?.value) && document.getElementById("pm-steer-sel").value,
          y: HudLayout.get("announce").y,
          island: document.body.getAttribute("data-hud-edit-island") ?? document.documentElement.getAttribute("data-hud-island") }));
        expect(st.steer, "steering mode applied").toBe(steer);
        // His saved spot comes from the live profile (bryce-phone.mjs: never a dated literal), from the bank the page
        // paints: the island's own bank when it has one (HudLayout.stored), else the shared one.
        const hl = readProfile("live").settings.hud.hudLayout;
        const want = (hl.byIsland?.[st.island]?.standard?.helmet?.announce ?? hl.standard.helmet.announce).y;
        expect(Math.abs(st.y - want), `his saved radio y (${st.y}, live export ${want}, island ${st.island || "none"})`).toBeLessThan(0.05);
        const m = await page.evaluate(radioBoxes);
        expect(m.placed, "the live export moves the radio card (data-radio-placed)").toBe(true);
        expect(m.card, "the radio card paints").not.toBeNull();
        const c = /** @type {{l:number,t:number,r:number,b:number}} */ (m.card);
        const hits = m.others.filter((o) => c.l < o.r - 0.5 && o.l < c.r - 0.5 && c.t < o.b - 0.5 && o.t < c.b - 0.5)
          .map((o) => `${o.sel} [${Math.round(o.l)},${Math.round(o.t)},${Math.round(o.r)},${Math.round(o.b)}]`);
        expect(hits, `#announce [${Math.round(c.l)},${Math.round(c.t)},${Math.round(c.r)},${Math.round(c.b)}] overlaps`).toEqual([]);
        // 393 has room: the saved spot stands (no keepUser nudge), so his everyday layout is unchanged.
        if (win === "standalone") expect(await page.evaluate(() => document.getElementById("announce").style.getPropertyValue("--hud-clear-x"))).toBe("");
      } finally { await context.close().catch(() => {}); }
    });
  }
});
