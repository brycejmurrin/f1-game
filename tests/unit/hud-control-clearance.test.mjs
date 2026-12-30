/* hud-control-clearance — phone-landscape opt-in readouts must not sit on
   touch controls. Pins the CSS standoffs / anchor tethers for #hud-sectors
   (all three steer modes), #hud-rel (left dock) and #hud-inputs (right dock
   + desktop gear box), plus a pure analyzeOverlap shape for the measured
   clash classes from the 2026-10-07 HUD survey (REL×steer/BRAKE, INPUTS×
   BOOST/gearbox, SECTORS×BOOST on tilt @ 150%). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { analyzeOverlap, overlapArea } from "../../tools/lib/hud-geometry.mjs";
import { cssRules, decl } from "../helpers/css-rules.mjs";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { canvasCtx } from "../helpers/canvas-ctx.mjs";
import { loadJs } from "../../tools/lib/game-vm.cjs";

const CSS = fs.readFileSync(path.join(ROOT, "css/hud.css"), "utf8");
const HUD_JS = fs.readFileSync(path.join(ROOT, "js/ui/hud.js"), "utf8")
  + "\n" + fs.readFileSync(path.join(ROOT, "js/ui/hud-fit.js"), "utf8");
const RULES = cssRules(CSS);
const ALL_TOKENS = (() => {
  const t = {};
  for (const [, k, v] of fs.readFileSync(path.join(ROOT, "css/tokens.css"), "utf8").matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)) if (!(k in t)) t[k] = v.trim();
  return t;
})();

const box = (key, role, x, y, w, h, round = false) => ({
  key, role, visible: true, exists: true,
  x, y, r: x + w, b: y + h, w, h,
  round, cx: x + w / 2, cy: y + h / 2, rr: w / 2, contains: [],
});

// The --hud-fit-stamp contract (published after painted clearance, voided by a clash, rewritten only on a
// clash-to-clear transition or a syncPhoneFit probe) is behaviour: tests/unit/hud-fit-idempotent.test.mjs.

test("CSS: #hud-sectors clears the right dock on every phone steer mode", () => {
  // game.js only toggles body.steer-touch / body.steer-buttons — tilt is the
  // unmarked phone mode. body:not(.desktop) covers tilt + touch + buttons;
  // --dock-r-w is 0 on desktop so the home right: calc stays put there.
  // Do NOT max() with anchor(left): #1191's tether overshot into #announce
  // when wrap-reverse under-measured --dock-r-w (Pages notched-landscape).
  // Read the rule itself: a lazy `[\s\S]*?` from the selector ran on past its `}`
  // and found --dock-r-w in the NEXT rule after `right:` was deleted.
  assert.equal(decl(RULES, "body:not(.desktop) #hud-sectors", "right"),
    "calc(10px + var(--sar) / var(--hud-z) + var(--dock-r-w, 0px))",
    "phone #hud-sectors takes --dock-r-w in its own right: (tilt has no steer-* class)");
  assert.doesNotMatch(CSS,
    /body:not\(\.desktop\) #hud-sectors\s*\{[^}]*position-anchor:\s*--apex-dock-right/,
    "phone sectors must not tether via max(anchor(left)) — that shoved S1–S3 into #announce");
  assert.doesNotMatch(CSS,
    /#hud-sectors\s*\{[^}]*max\(\s*calc\(10px \+ var\(--sar\)[^}]*anchor\(left\)/,
    "no max(dock-r-w, anchor(left)) on sectors");
});

test("#15849: the upright free-camera controls reserve the bar's measured height", () => {
  const upright = (sel) => RULES.filter((r) => r.selector === sel && r.context.some((c) => /portrait/.test(c)));
  const [column] = upright("body.lt-open:not(.pc-nopanel) #photo-controls");
  assert.match(column?.decls.get("--pc-bar-space") || "", /^calc\(14px \+ var\(--pc-bar-h, /,
    "the bar wraps to 3-6 rows, so the reserve is its height, not a row count");
});

test("CSS: touch #hud-rel is capped above the left dock (steer / BRAKE)", () => {
  assert.match(decl(RULES, "body:not(.desktop) #hud-rel:not([data-hl-user])", "max-height") || "",
    /^min\(42svh,/,
    "touch RELATIVE has a height cap so five rows cannot cover the pedals");
});

test("CSS: #hud-inputs clears the right dock on touch and the gear box on desktop", () => {
  assert.match(CSS,
    /body:not\(\.desktop\) #hud-inputs:not\(\[data-hl-user\]\)\s*\{[^}]*position:\s*fixed/,
    "touch INPUTS uses fixed layout like sectors");
  assert.match(CSS,
    /min\(var\(--dock-r-w, 0px\) \* var\(--hud-z-top, var\(--hud-scale\)\) \/ var\(--hud-z\), calc\(50vw \/ var\(--hud-z\) - 10px - var\(--sar\) \/ var\(--hud-z\) - 100px\)\)/,
    "touch INPUTS converts --dock-r-w from the chrome's zoom to its own and caps it at the centre line less its own width: off BOOST at 100%, off OT at HUD 150 + BTN 150 (a stand-off in the wrong zoom ended 9px over it), off the left steer arrows");
  assert.ok((CSS.match(/var\(--hud-sec-h, 4\.8em\) \* var\(--hud-z-top, var\(--hud-scale\)\) \/ var\(--hud-z\) \+ 12px \+ var\(--inputs-below-limits, 0px\)/g) || []).length === 2,
    "touch AND desktop INPUTS convert --hud-sec-h into their own zoom and reserve the limits chip's height");
  assert.match(CSS, /body:not\(\[data-hud-hide~="limits"\]\) #hud-limits:not\(\[hidden\]\) ~ #hud-inputs \{ --inputs-below-limits: calc\(2\.6em \+ 3px\); \}/,
    "INPUTS steps below a visible track-limits chip");
  assert.ok(!/min\(var\(--dock-r-w, 0px\), 128px\)/.test(CSS), "the flat 128px cap is gone");
  assert.match(CSS,
    /#hud-inputs:not\(\[data-hl-user\]\)[\s\S]*?max-height:\s*min\(18svh/,
    "touch INPUTS height-caps so it cannot grow into BOOST");
  assert.match(CSS,
    /body\.desktop #hud-inputs:not\(\[data-hl-user\]\)\s*\{[^}]*bottom:\s*auto/,
    "desktop INPUTS leaves the bottom band (SPEED & GEAR) alone");
  assert.match(CSS,
    /body\.desktop #hud-inputs:not\(\[data-hl-user\]\)\s*\{[^}]*right:\s*calc\(10px/,
    "desktop INPUTS homes under the sector column, not over the gear box");
});

test("analyzeOverlap: survey clash shapes are the failure mode we clear", () => {
  // Synthetic phone-landscape 844×390 @ ~150%: measured class of bugs.
  const W = 844, H = 390, ins = { sal: 47, sar: 47, sat: 0, sab: 21 };
  const rel = box("hud-rel", "hud", 55, 170, 180, 160);
  const steerL = box("btn-steer-left", "ctrl", 60, 290, 64, 64, true);
  const brake = box("btn-brake", "ctrl", 130, 290, 64, 64, true);
  const relClash = analyzeOverlap([rel, steerL, brake], W, H, ins);
  assert.ok(relClash.hudClash.includes("hud-rel+btn-steer-left"), "REL×steer is a hudClash");
  assert.ok(relClash.hudClash.includes("hud-rel+btn-brake"), "REL×BRAKE is a hudClash");
  assert.ok(overlapArea(rel, steerL) > 1000, "REL×steer area is material");

  const sectors = box("hud-sectors", "hud", 700, 70, 90, 90);
  const boost = box("btn-boost", "ctrl", 720, 120, 70, 70, true);
  const secClash = analyzeOverlap([sectors, boost], W, H, ins);
  assert.ok(secClash.hudClash.includes("hud-sectors+btn-boost"), "SECTORS×BOOST is a hudClash");

  // Desktop chase 1280×720 @ 150%: INPUTS grows from bottom-left into SPEED & GEAR.
  const dInputs = box("hud-inputs", "hud", 420, 500, 280, 150);
  const dGear = box("hud-gearbox", "hud", 560, 540, 140, 110);
  const desk = analyzeOverlap([dInputs, dGear], 1280, 720, {});
  assert.ok(desk.hudClash.includes("hud-inputs+hud-gearbox") || desk.hudClash.includes("hud-gearbox+hud-inputs"),
    "INPUTS×gearbox is a hudClash on desktop geometry");
  assert.ok(overlapArea(dInputs, dGear) > 500, "INPUTS×gearbox area is material");
  // Phone INPUTS×BOOST crowd: wide trace under sectors into the button column.
  const inTouch = box("hud-inputs", "hud", 620, 160, 160, 100);
  const ot = box("btn-ot", "ctrl", 720, 200, 70, 70, true);
  const inClash = analyzeOverlap([inTouch, boost, ot], W, H, ins);
  assert.ok(inClash.hudClash.some((p) => p.includes("hud-inputs")), "INPUTS×right-dock is a hudClash");
});


// Drives the REAL fitHud (VM-loaded js/ui/hud*.js, the hud-fit-idempotent
// boot) over a room x dock-height grid and reads what it publishes: the pedal
// cap (--hud-cap's third field) and the painted dock zoom (--hud-z-dock).
// The oracle below is this test's own statement of the joint budget, not text
// lifted from hud-fit.js, so a changed call site fails here (#14133 H8).
function bootDockFit({ H, hL, hR, btnScale }) {
  const W = 852;
  const dom = makeDom();
  const rawCreate = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = rawCreate(tag);
    if (String(tag).toLowerCase() === "canvas") el.getContext = () => canvasCtx();
    return el;
  };
  const tokens = { "--sat": "0", "--sab": "0", "--sal": "0", "--sar": "0" };
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, WeakSet, RegExp, Date,
    parseFloat, parseInt, isFinite, Infinity,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false, DEBUG: 4 },
    document: dom.document, innerWidth: W, innerHeight: H, devicePixelRatio: 1,
    location: { search: "" }, URLSearchParams,
    M4: { clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)) },
    PhysicsConsts: { IDLE_RPM: 5000, MAX_RPM: 15000 },
    Ghost: { hasGhost: () => false, timeAt: () => null, at: () => null },
    GhostShare: { hasGuest: () => false, timeAt: () => null, at: () => null },
    TrackMaps: { drsZones: () => [], sectorColors: () => ["#ffd700", "#c0c0c0", "#cd9b5a"], drawStartFinish() {}, drawCarMarker() {} },
    setTimeout: () => 1, clearTimeout: () => {}, performance: { now: () => 1000 },
    matchMedia: () => ({ matches: false, addListener() {}, removeListener() {} }),
    getComputedStyle: () => ({
      getPropertyValue: (k) => (k in tokens ? tokens[k] : (ALL_TOKENS[k] || "")),
      columnGap: "0px", rowGap: "0px", transform: "none",
    }),
  };
  sb.window = sb;
  vm.createContext(sb);
  for (const p of ["js/ui/live-region.js", "js/ui/hud-minimap.js", null, "js/ui/hud-radio-lane.js", null,
    "js/race/race-control.js", "js/ui/hud-readouts.js", null, "js/ui/hud-fit.js", "js/ui/hud.js", "js/race/overtake-mode.js"]) {
    if (p) loadJs(sb, p, { constToVar: true }); else loadDom(sb);   // the hud-fit-idempotent boot order
  }
  const $ = (id) => dom.byId(id);
  $("minimap").getContext = () => canvasCtx();
  const els = {
    pos: $("hud-pos"), lap: $("hud-lap"), time: $("hud-time"), best: $("hud-best"),
    speed: $("hud-speed-n"), energy: $("hud-energy-fill"), ot: $("hud-ot"), aero: $("hud-aero"),
    btnOT: $("btn-ot"), btnAero: $("btn-aero"),
    gapA: $("hud-gap-ahead"), gapB: $("hud-gap-behind"), hudSectors: $("hud-sectors"),
    flag: $("hud-flag"), minimap: $("minimap"), gear: $("hud-gear"), rpmFill: $("hud-rpm-fill"), tach: $("hud-tach"),
    announceLive: $("announce-live"), pausebtn: $("pausebtn"), btnCam: $("btn-cam"),
  };
  dom.document.body.classList.add("in-race");
  const player = {
    team: { id: "t1", color: [1, 0, 0] }, code: "YOU", rank: 1, lap: 1, lapTime: 12, best: Infinity,
    speed: 50, energy: 0.5, gear: 3, rpm: 5000, boostOn: false,
    otT: 0, otArmed: false, otE: 0, otEarned: false, aeroX: 0, xArmed: false, s: 10, prog: 10, retired: false,
  };
  const hud = sb.GameHud.create({
    els, player, cars: [player], ranked: [player], timeTrial: false, state: "race",
    lapsTarget: 5, track: { map: [[0, 0], [1, 1]], total: 100, def: {} },
    sectorLast: [null, null, null], sectorBests: [Infinity, Infinity, Infinity],
    fieldSectorBests: [Infinity, Infinity, Infinity], aeroZones: [{}], ttRecord: Infinity,
    fmtTime: (t) => String(t), dashKph: (v) => v * 3.6, vTop: () => 90, otEnabled: () => true,
    cssCol: () => "#f00",
  });
  const root = dom.documentElement;
  root.style.setProperty("--hud-scale", "1");
  root.style.setProperty("--hud-btn-scale", String(btnScale));
  const R = (left, top, w, h) => ({ left, top, right: left + w, bottom: top + h, width: w, height: h });
  const bar = dom.document.createElement("div");
  bar.id = "hud-dock";
  dom.body.appendChild(bar);
  const dockL = $("dock-left"), dockR = $("dock-right");
  for (const d of [dockL, dockR]) { if (d.parentNode) d.parentNode.removeChild(d); bar.appendChild(d); }
  const gL = dom.document.createElement("div"), gR = dom.document.createElement("div");
  dockL.appendChild(gL); dockR.appendChild(gR);
  bar._rect = R(0, 0, W, H);
  // An empty group paints no box (groups() skips a zero-width child).
  if (hL) { dockL._rect = R(0, H - hL, DOCK_W, hL); gL._rect = dockL._rect; }
  if (hR) { dockR._rect = R(W - DOCK_W, H - hR, DOCK_W, hR); gR._rect = dockR._rect; }
  for (let i = 0; i < 3; i++) hud.updateHud(true);
  const cap = root.style.getPropertyValue("--hud-cap").split(" ").map(Number);
  const zDock = root.style.getPropertyValue("--hud-z-dock"), zDockL = root.style.getPropertyValue("--hud-z-dock-l");
  return { capDock: cap[2], zDock: zDock === "" ? btnScale : +zDock, zDockL: zDockL === "" ? null : +zDockL };
}

const DOCK_W = 140, TOP_BTN = 44, FIT_AIR_PX = 10;
/** The joint budget, stated here: a dock of height h at zoom z plus its top
 *  button (44 px at min(topMax, max(1, z))) fits the controls room. CAM above
 *  the left dock tops out at 150 %, PAUSE above the right one at 200 %. */
function oracleCap(room, h, topMax) {
  // The largest z with h*z + 44*clamp(z, 1, topMax) <= room (the left side grows with z).
  const low = (room - TOP_BTN) / h;          // button still at 100 %
  if (low <= 1) return low;
  const mid = room / (h + TOP_BTN);          // button rides the dock's zoom
  if (mid <= topMax) return mid;
  return (room - TOP_BTN * topMax) / h;      // button clamped at its ceiling
}

test("joint dock height cap: real fitHud publishes the CAM/PAUSE budget over a room x height grid", () => {
  const widthCap = (852 - 2 * FIT_AIR_PX) / (2 * DOCK_W);
  let rightBinds = 0;
  for (const H of [300, 390, 430]) for (const hR of [80, 100, 172, 236]) for (const hL of [80, 172]) {
    const room = H - 4 * FIT_AIR_PX;
    const { capDock } = bootDockFit({ H, hL, hR, btnScale: 3 });
    const want = Math.min(oracleCap(room, hL, 1.5), oracleCap(room, hR, 2), widthCap);
    if (oracleCap(room, hR, 2) < Math.min(oracleCap(room, hL, 1.5), widthCap) - 1e-3) rightBinds++;
    assert.ok(Math.abs(capDock - Math.min(9, want)) < 2e-3,
      `H ${H} left ${hL} right ${hR}: published pedal cap ${capDock}, budget ${want.toFixed(3)}`);
  }
  assert.ok(rightBinds >= 3, "the grid exercises cells where PAUSE's 200 % budget is the binding cap");
});

/** The real fitHud's pedal cap for ONE dock: topMax 1.5 puts it on the left
 *  (under CAM), 2 on the right (under PAUSE). --hud-cap writes 9 for "no limit". */
const capFor = (controlsRoom, height, topMax = 1.5) => {
  const H = controlsRoom + 4 * FIT_AIR_PX;
  const { capDock, zDock } = bootDockFit(topMax === 2 ? { H, hL: 0, hR: height, btnScale: 3 } : { H, hL: height, hR: 0, btnScale: 3 });
  // No dock at all: no cap is published and the dock paints the request.
  if (capDock === undefined) return zDock === 3 ? Infinity : NaN;
  return capDock >= 9 ? Infinity : capDock;
};
/** The zoom the real fitHud lets that one dock paint at BUTTON SIZE `requested`. */
const zoomFor = (controlsRoom, height, topMax, requested) => {
  const H = controlsRoom + 4 * FIT_AIR_PX;
  return bootDockFit(topMax === 2 ? { H, hL: 0, hR: height, btnScale: requested } : { H, hL: height, hR: 0, btnScale: requested }).zDock;
};

test("joint dock height cap preserves default pedals and stays monotonic at larger requests", () => {
  assert.equal(capFor(350, 236), 1.25, "844×390's tall button-steer column retains its default 90px pedals");
  assert.ok(capFor(350, 172, 2) < capFor(350, 172), "the right dock reserves PAUSE growth beyond CAM's 150% ceiling");
  assert.equal(capFor(350, 0), Infinity, "an empty group adds no cap");
  for (const topMax of [1.5, 2]) for (const room of [250, 329, 350]) for (const height of [80, 172, 236, 400]) {
    let previous = 0;
    for (const requested of [1.25, 1.5, 2, 3]) {
      const z = zoomFor(room, height, topMax, requested);
      assert.ok(z >= previous, "larger BUTTON SIZE never reduces effective dock size");
      assert.ok(height * z + 44 * Math.min(topMax, Math.max(1, z)) <= room + 1e-9,
        "the dock and its top buttons fit together after width and height caps");
      previous = z;
    }
  }
});

test("steer dock (--hud-z-dock-l) plus CAM fits the controls room at the zoom fitHud paints", () => {
  // Button steer parks the steer pad in the LEFT dock under CAM; CAM rides --hud-z-dock (--hud-btn-z).
  let written = 0;
  for (const room of [250, 329, 350]) for (const height of [80, 172, 236, 400]) {
    const { zDock, zDockL: z } = bootDockFit({ H: room + 4 * FIT_AIR_PX, hL: height, hR: 0, btnScale: 3 });
    if (z == null) continue;
    written++;
    assert.ok(height * z + TOP_BTN * Math.min(1.5, Math.max(1, zDock)) <= room + 1e-9,
      `room ${room} steer ${height}: pad ${height}x${z} + CAM at ${zDock} overflows`);
  }
  assert.ok(written >= 6, "the grid reaches cells where the steer cap is published");
});

test("CSS: CAM/PAUSE consume the dock's effective zoom", () => {
  assert.match(CSS, /--hud-btn-z:\s*clamp\(1, min\(var\(--hud-z-dock, 99\), var\(--hud-btn-scale, 1\)\), 1\.5\)/,
    "CAM/PAUSE consume the same effective zoom that the height solver budgets");
});
