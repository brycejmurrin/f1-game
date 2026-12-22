/* hud-status-stack — phoneL broadcast @150%: announce / flag / LIMITS / TYRES /
   REL must stack instead of overlapping (HUD Desk queue item 1, 2026-10-14).
   Pins the CSS vars + strat-under-rel reflow, and locks the survey clash shapes
   that the before report measured on 844×390 (22 overlaps, all-on). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { analyzeOverlap, overlapArea } from "../../tools/lib/hud-geometry.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { bootHudPhone } from "../helpers/hud-phone-fit-boot.mjs";

const CSS = fs.readFileSync(path.join(ROOT, "css/hud.css"), "utf8");
const HUD_JS = fs.readFileSync(path.join(ROOT, "js/ui/hud.js"), "utf8")
  + "\n" + fs.readFileSync(path.join(ROOT, "js/ui/hud-fit.js"), "utf8");

const box = (key, role, x, y, w, h, round = false) => ({
  key, role, visible: true, exists: true,
  x, y, r: x + w, b: y + h, w, h,
  round, cx: x + w / 2, cy: y + h / 2, rr: w / 2, contains: [],
});

test("fitHud at 852×393 stacks TYRES so the card clears the pedal column", () => {
  const h = bootHudPhone({ W: 852, H: 393, scale: 1.5, broadcast: true });
  const { R, W, H } = h;
  const by = H - 21 - 236;
  h.top._rect = R(W / 2 - 150, 8, 300, 54);
  h.els.minimap._rect = R(57, 8, 110, 110);
  h.gaps._rect = R(175, 8, 84, 32);
  h.tyre._rect = R(57, 100, 180, 64);
  h.dockL._rect = R(47, by, 152, 236);
  h.dockR._rect = R(W - 47 - 134, by, 134, 236);
  h.bar._rect = R(47, by, W - 94, 236);
  for (let i = 0; i < 4; i++) h.refit();
  assert.ok(h.dom.document.body.classList.contains("hud-tyre-stack"), "phone broadcast fit stacks TYRES under the left column");
  const tyreTopCss = parseFloat(h.root.style.getPropertyValue("--hud-tyre-top"));
  assert.ok(Number.isFinite(tyreTopCss) && tyreTopCss > 0, "fit publishes --hud-tyre-top for the stack");
  const zBot = parseFloat(h.root.style.getPropertyValue("--hud-z-bot")) || 1.5;
  const tyreH = parseFloat(h.root.style.getPropertyValue("--hud-tyre-max-h")) || 64;
  const paintedBottom = (tyreTopCss + tyreH) * zBot;
  assert.ok(paintedBottom <= h.dockL._rect.top - 2,
    `stacked tyre (${paintedBottom.toFixed(1)}px) must end above the pedal column top (${h.dockL._rect.top})`);
});

// The REAL radioPaintedCollapse (js/ui/hud-radio-lane.js) over mini-dom rects:
// a radio card still painted over SPEED/GEAR collapses to the hanging lane; the
// same card with the cluster elsewhere stays open (the negative that makes the
// collapse the gearbox's doing, not the harness's).
test("radioPaintedCollapse collapses a radio card painted over the gearbox or the speed readout", () => {
  const R = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
  const run = (obstacleId, obstacleRect, flush) => {
    const dom = makeDom(), root = dom.documentElement;
    const tower = dom.document.createElement("div"); tower._rect = R(250, 8, 300, 54);
    const els = { announce: dom.byId("announce"), flag: dom.byId("hud-flag"), hudSectors: dom.byId("hud-sectors"),
      hudLimits: dom.byId("hud-limits"), tyre: dom.byId("hud-tyre"), btnCam: dom.byId("btn-cam"), pausebtn: dom.byId("pausebtn") };
    for (const k of ["flag", "hudSectors", "hudLimits", "tyre", "btnCam", "pausebtn"]) els[k].hidden = true;
    for (const id of ["hud-gearbox", "hud-speed"]) { const el = dom.byId(id); el.hidden = false; el._rect = R(600, 300, 120, 60); }
    const ob = dom.byId(obstacleId); ob._rect = obstacleRect;
    els.announce.hidden = false; els.announce._rect = R(320, 280, 220, 70);
    els.announce.toggleAttribute("data-lane-collapsed", false);
    root.style.setProperty("--announce-lane-w", "220px");
    const sb = { document: dom.document, Map, Math, Object, parseFloat, getComputedStyle: () => ({ getPropertyValue: () => "47" }) };
    loadDom(sb);
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, "js/ui/hud-layout-pack.js"), "utf8").replace(/^const\b/gm, "var"),
      sb, { filename: absSrc("js/ui/hud-layout-pack.js") });   // the overlap rule the HUD files share (#14379)
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, "js/ui/hud-radio-lane.js"), "utf8").replace(/^const\b/gm, "var") + ";this.lane=HudRadioLane;",
      sb, { filename: absSrc("js/ui/hud-radio-lane.js") });
    const lane = sb.lane.create({ els }, { vpW: () => 844, vpH: () => 390, top: () => tower, docks: () => [], fitKey: () => "",
      write: { hStyle: (el, key, value) => el.style.setProperty(key, value), hUnstyle: (el, key) => el.style.removeProperty(key), hToggle() {} } });
    let forced = 0;
    Object.defineProperty(els.announce, "offsetHeight", { get() { forced++; return 0; } });
    lane.radioPaintedCollapse(root, flush);
    return { collapsed: els.announce.hasAttribute("data-lane-collapsed"), w: root.style.getPropertyValue("--announce-lane-w"), forced };
  };
  // Clear of the card (bottom right): the card stays open.
  assert.deepEqual(run("hud-gearbox", R(600, 300, 120, 60)), { collapsed: false, w: "220px", forced: 0 },
    "a card clear of SPEED/GEAR stays open (control)");
  // Under the card: the gearbox, then the speed readout alone.
  assert.deepEqual(run("hud-gearbox", R(400, 300, 120, 60)), { collapsed: true, w: "0px", forced: 1 },
    "a radio card painted over #hud-gearbox collapses to the hanging lane");
  assert.deepEqual(run("hud-speed", R(400, 300, 120, 60), false), { collapsed: true, w: "0px", forced: 0 },
    "the fit publishes collapse without a separate synchronous flush");
});

test("CSS: flag and announce clear the gaps strip; tyre stack; strat under REL", () => {
  // Compact density overrides #hud-flag top — must still max() gaps-b (72×1.5=108
  // sat inside the gaps strip on phoneL broadcast @150%).
  assert.match(CSS,
    /body\[data-density="compact"\] #hud-flag\s*\{[^}]*--hud-gaps-b/,
    "compact #hud-flag clears --hud-gaps-b (not only the 72px floor)");
  assert.match(CSS, /body\.hud-tyre-stack[^{]*#hud-tyre:not\(\[data-hl-user\]\)/,
    "hud-tyre-stack parks TYRES under the left column without fighting MOVE & SIZE");
  assert.match(CSS, /--hud-tyre-top/,
    "tyre stack reads --hud-tyre-top");
  assert.match(CSS, /--flag-slot-top, 5\.5em\) - 40px/,
    "announce max-height budgets the caution step (flag-slot + 40), not a bare 5.5em");
  // STRATEGY used to sidestep by a literal 168px and sat on REL at HUD 150%.
  assert.match(CSS,
    /body:not\(\.desktop\) #hud-rel:not\(\[hidden\]\) ~ #hud-strat:not\(\[data-hl-user\]\)[\s\S]{0,200}?--rc-rel-h/,
    "with REL on, STRATEGY stacks under it via --rc-rel-h (not a 168px sidestep)");
  assert.doesNotMatch(CSS,
    /body:not\(\.desktop\) #hud-rel:not\(\[hidden\]\) ~ #hud-strat:not\(\[data-hl-user\]\)\s*\{\s*left:\s*calc\(168px/,
    "the 168px STRATEGY sidestep is gone — it overlapped REL at phoneL 150%");
  assert.match(CSS, /--hud-cluster-y/,
    "announce height-caps against --hud-cluster-y");
  assert.match(CSS,
    /:root:not\(\[data-limits-left\]\) \.hud-prof-broadcast\[data-density="compact"\]:has\(#hud-flag:not\(\[hidden\]\)\) #hud-limits:not\(\[data-hl-user\]\)/,
    "broadcast compact LIMITS stacks under the centred flag when the chip is still on the right (CI 96c3536 flag+limits)");
  assert.match(CSS,
    /max\(72px \+ var\(--sat\) \/ var\(--hud-z\), var\(--hud-gaps-b, 0px\) \+ 8px, var\(--mir-bot, 0px\) \+ 8px\) \+ 40px/,
    "LIMITS hangs from the same compact flag slot #1501 uses, plus a 40px chip+air budget");
});

test("analyzeOverlap: phoneL broadcast 150% before-shapes are the failure mode", () => {
  // Rects from artifacts/hud-survey/before phoneL-bcast-150-all (ship tip).
  const W = 844, H = 390, ins = { sal: 47, sar: 47, sat: 0, sab: 21 };
  const map = box("map", "hud", 62, 98.3, 165, 165);
  const tyre = box("tyre", "hud", 59, 208.6, 180.4, 63.6);
  const gaps = box("gaps", "hud", 239, 98.3, 127.4, 32.4);
  const flag = box("flag", "hud", 309.7, 108, 224.7, 40.4);
  const limits = box("limits", "hud", 491.1, 197.7, 134.8, 31.2);
  const announce = box("announce", "hud", 374.4, 159, 176.1, 151.9);
  const rel = box("rel", "hud", 205.9, 275.3, 201.7, 81.6);
  const strat = box("strat", "hud", 299, 275.3, 136.9, 100.5);
  const ot = box("btn-ot", "ctrl", 249.5, 315.1, 146.3, 43.9, true);

  const before = analyzeOverlap(
    [map, tyre, gaps, flag, limits, announce, rel, strat, ot], W, H, ins);
  assert.ok(overlapArea(map, tyre) > 5000, "map×tyre was material before the stack");
  assert.ok(overlapArea(gaps, flag) > 500, "gaps×flag was material before gaps-b");
  assert.ok(overlapArea(limits, announce) > 1000, "limits×announce was material");
  assert.ok(overlapArea(rel, strat) > 5000, "rel×strat was material before vertical stack");
  assert.ok(before.hudClash.some((p) => p.includes("rel") && p.includes("btn-ot"))
    || overlapArea(rel, ot) > 1000, "rel×OT was material");

  // After: tyre under map, flag under gaps, announce shortened/narrowed,
  // strat under rel, rel capped above OT.
  const tyre2 = box("tyre", "hud", 59, 271, 180, 50);
  const flag2 = box("flag", "hud", 310, 139, 225, 40);
  const announce2 = box("announce", "hud", 320, 187, 140, 70);
  const rel2 = box("rel", "hud", 59, 329, 180, 40);
  const strat2 = box("strat", "hud", 59, 372, 120, 16);
  const after = analyzeOverlap(
    [map, tyre2, gaps, flag2, limits, announce2, rel2, strat2, ot], W, H, ins);
  const goal = after.hudClash.filter((p) =>
    /announce|flag|limits|tyre|rel|strat/.test(p));
  assert.equal(goal.length, 0, "stacked geometry clears goal clashes: " + goal.join(","));
  assert.ok(overlapArea(map, tyre2) < 1, "tyre clears map after stack");
  assert.ok(overlapArea(gaps, flag2) < 1, "flag clears gaps after stack");
  assert.ok(overlapArea(rel2, strat2) < 1, "strat clears rel after stack");
});
