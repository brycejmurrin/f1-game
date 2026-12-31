import { readCssSource } from "../helpers/css-source.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadUiScale } from "../helpers/ui-scale-load.mjs";
import { cssRules as parseCss, decl } from "../helpers/css-rules.mjs";
import { bootHudPhone } from "../helpers/hud-phone-fit-boot.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const hudDepSlice = (hudSrc) => {
  const start = hudSrc.search(/const dep\s*=\s*Object\.freeze\(\{/);
  const tag = "});/*7923 m8*/";
  const end = hudSrc.indexOf(tag, start);
  assert.ok(start >= 0 && end > start);
  return hudSrc.slice(start, end + tag.length) + "\n";
};
const HUD_DEP_SLICE = hudDepSlice(fs.readFileSync(path.join(root, "js/ui/hud.js"), "utf8"));

test("HUD metrics layout AUTO keeps every cluster and lets fitHud adapt", () => {
  const hud = fs.readFileSync(path.join(root, "js/ui/hud.js"), "utf8");
  const game = fs.readFileSync(path.join(root, "js/game.js"), "utf8");
  // The choice tables live with the hud-prefs owner (GameHud.createPrefs, #9198 row 4).
  assert.match(hud, /hudMetricsLayout: \[\["auto", "full", "timing", "driver", "compact"\], "full",/);
  assert.match(hud, /VIS = \["auto", "on", "off"\]/);
  assert.match(hud, /hudMapVis: \[VIS, "on",/);
  assert.match(hud, /hudGapsVis: \[VIS, "on",/);
  assert.match(game, /hud-met-\(\[a-z\]\+\)/);
  // MAP / GAPS / LAYOUT are setting rows painted from one refresh (js/ui/setting-row.js).
  assert.match(game, /SettingRow\.paint\(\$\("pm-hudmap"\), hudMapVis\)/);
  assert.match(game, /SettingRow\.paint\(\$\("pm-hudgaps"\), hudGapsVis\)/);
  assert.match(game, /\["pm-hudmetrics", "hudMetricsLayout"\]/);
  assert.match(game, /gone\(hudMapVis\) \? "off" : "on"/,
    "HUD fold paints MAP gold when the map is on, red NO MAP when off");
  assert.match(game, /gone\(hudGapsVis\) \? "off" : "on"/,
    "HUD fold paints GAPS the same gold/red pair");
  assert.match(game, /\["val", hudMetricsLayout\.toUpperCase\(\)\]/,
    "LAYOUT AUTO is a named cycle — fold chip stays text, not agency green");
  assert.match(game, /function hudLayoutNote\(\)/, "the LAYOUT help line names what AUTO resolved to");
  assert.match(game, /" Here AUTO is " \+ m\[1\]\.toUpperCase\(\)/);
  // Behaviour, not source text: the layout resolver and the class sync run over a stub body.
  const fn = (name, next) => { const a = hud.indexOf("function " + name); return hud.slice(a, hud.indexOf(next, a + 1)); };
  const bodyClasses = new Set();
  const body = { classList: { toggle: (c, on) => { if (on) bodyClasses.add(c); else bodyClasses.delete(c); return !!on; },
    contains: (c) => bodyClasses.has(c) } };
  const G = {};
  const ctx = { G, document: { body }, ONBOARD_IDS: { cockpit: 1 }, BCAM_IDS: {}, _fitKey: "", _cssRootKey: "",
    _hudVis: { map: null, gaps: null, mode: null, prof: null, hideMap: null, hideGaps: null, mapLow: null },
    _hudCamMode: "", _hudCamProf: "", CamModes: { CAM_MODES: [{ id: "chase" }, { id: "cockpit" }] } };
  vm.createContext(ctx);
  loadUiScale(ctx);   // HudEnv (#7924)
  vm.runInContext(HUD_DEP_SLICE + [fn("resolveMetricsLayout", "let _hudLayoutKey"), fn("resolveHudVis", "// The last inputs"),
    fn("syncHudVisClasses", "function syncHudLayoutClasses"), fn("syncHudCamClasses", "\nfunction ")
      .replace(/\n\s*dep\.HudLayout\?\.setCam\?\.\(modeId\);/, "")].join("\n") +
    "\n;this.api = { resolveMetricsLayout, syncHudVisClasses, syncHudCamClasses };", ctx, { filename: absSrc("js/ui/hud.js") });
  const api = ctx.api;
  for (const want of [undefined, "auto"]) { G.hudPrefs = { hudMetricsLayout: want }; assert.equal(api.resolveMetricsLayout(), "full", `${want} resolves to full`); }
  for (const want of ["timing", "driver", "compact"]) { G.hudPrefs = { hudMetricsLayout: want }; assert.equal(api.resolveMetricsLayout(), want, "a forced name passes through"); }
  assert.equal(hud.includes("bandCapped"), false);
  // MAP AUTO hides on an onboard camera; MAP ON keeps it; MAP OFF hides it whatever the camera.
  G.hudPrefs = { hudMapVis: "auto" }; api.syncHudVisClasses("cockpit");
  assert.ok(bodyClasses.has("hud-hide-map"), "MAP AUTO hides on an onboard camera");
  G.camMode = 0; G.hudPrefs = { hudMapVis: "on" }; api.syncHudCamClasses();
  assert.ok(!bodyClasses.has("hud-hide-map"), "the camera sync re-resolves MAP: ON shows it again");
  G.hudPrefs = { hudMapVis: "off" }; api.syncHudVisClasses("chase");
  assert.ok(bodyClasses.has("hud-hide-map"), "MAP OFF hides it on the chase camera too");
});

// A FORCED LAYOUT NAME HIDES; AUTO NEVER DOES, AND NOTHING TOUCHES MAP/GAPS.
// This assertion used to read "LAYOUT modes do not hide clusters" full stop —
// pinned while the hide rules were pulled out of AUTO, which had let a layout
// overrule the player's own MAP toggle. It pinned too much: with no rule behind
// ANY of the three forced names the control changed a body class and nothing
// else, and it was reported twice as doing nothing. resolveMetricsLayout()
// emits hud-met-timing / -driver / -compact ONLY for a name the player picked,
// so a rule keyed on one of them cannot fire from AUTO — which is what makes
// the hiding safe here and unsafe there.
test("a forced LAYOUT name hides; AUTO and MAP/GAPS are untouched", () => {
  const css = fs.readFileSync(path.join(root, "css/hud.css"), "utf8");
  assert.match(css, /body\.hud-hide-map #minimap/);
  assert.match(css, /body\.hud-hide-gaps \.hud-gaps/);
  assert.match(css, /body\.hud-map-low #minimap/);
  // The three forced names each drop something.
  assert.match(css, /body\.hud-met-timing #hud-energy/);
  assert.match(css, /body\.hud-met-driver #hud-sectors/);
  assert.match(css, /body\.hud-met-compact #hud-sectors/);
  assert.match(css, /body\.hud-met-compact #hud-energy/);
  // AUTO resolves to `full`, and `full` is the base state: no rule may key on it.
  assert.equal(/body\.hud-met-full\b/.test(css), false);
  // And no layout may reach the two clusters that have their own controls.
  for (const sel of ["#minimap", ".hud-gaps"])
    for (const name of ["timing", "driver", "compact"])
      assert.equal(css.includes("body.hud-met-" + name + " " + sel), false,
        `LAYOUT ${name} must not touch ${sel} — MAP and GAPS are the player's`);
});

// MINIMAL MEANS FEWER WIDGETS, NOT SMALLER ONES. The profile used to hide the
// sector box and stop, while a fit-maths defect (a hidden #hud-sectors made
// fitHud read the right safe-area inset as the whole viewport) floored every
// cluster to the 0.4 zoom guard — reported as "the simple HUD just makes things
// tiny". Both halves are pinned: the profile drops real widgets, and fitHud
// never derives an inset from an element that has no box.
test("MINIMAL drops widgets, and a hidden anchor cannot poison the fit", () => {
  const css = fs.readFileSync(path.join(root, "css/hud.css"), "utf8");
  const hud = fs.readFileSync(path.join(root, "js/ui/hud.js"), "utf8")
    + "\n" + fs.readFileSync(path.join(root, "js/ui/hud-fit.js"), "utf8");
  // AERO and BRAKE BIAS hide through the one plain-display rule shared with the other hide reasons (F-13 slice 3).
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const sel of ["#hud-sectors", "#hud-box-best", "#hud-energy", "#hud-ot", "#hud-aero", "#hud-bb"])
    assert.match(css, new RegExp(/#hud-(aero|bb)$/.test(sel)
      ? "body:is\\([^)]*\\.hud-prof-minimal[^)]*\\) :is\\([^)]*" + esc(sel) + "[^{]*\\{ display: none; \\}"
      : "body\\.hud-prof-minimal " + esc(sel)));
  // The inset reads are guarded on the rect having a WIDTH, and each falls back
  // to the other side rather than to a viewport-wide number.
  assert.match(hud, /mmR && mmR\.width \? Math\.max\(0, mmR\.left - 10 \* mz\) : null/);
  assert.match(hud, /scR && scR\.width \? Math\.max\(0, vpW\(\) - scR\.right - 10 \* sz\) : null/);
  assert.match(hud, /const sal = salM != null \? salM : \(sarM != null \? sarM : 0\);/);
  assert.match(hud, /const sar = sarM != null \? sarM : \(salM != null \? salM : 0\);/);
});

// THE TWO MEASURED OFFSETS THE HUD CHROME HANGS OFF. Both replaced a literal
// that was only ever right for one layout: the dropped gap strip parked 62px
// down whatever the band's real height, and the track-limits chip hung 4.8em
// below a sector box that three configurations hide outright.
test("dropped gaps and the limits chip ride measured offsets", () => {
  const css = fs.readFileSync(path.join(root, "css/hud.css"), "utf8");
  const hudJs = fs.readFileSync(path.join(root, "js/ui/hud.js"), "utf8");
  const fitJs = fs.readFileSync(path.join(root, "js/ui/hud-fit.js"), "utf8");
  const hud = hudJs + "\n" + fitJs;
  assert.match(css, /:root\[data-gap-drop\] \.hud-gaps \{\s*\n\s*top: calc\(8px \+ var\(--sat\) \/ var\(--hud-z\) \+ var\(--hud-top-h, var\(--hud-top-h-0\)\) \+ 4px\);/);
  assert.match(css, /var\(--hud-sec-h, 4\.8em\)/);
  assert.match(hud, /(?:setProperty\(|hStyle\(root, )"--hud-top-h"/);
  assert.match(hud, /(?:setProperty\(|hStyle\(root, )"--hud-sec-h"/);
  // The dock stand-off is CONDITIONAL: an unconditional one dragged a top-right
  // chip into the middle of the screen on every viewport tall enough for the
  // two never to meet.
  assert.match(hud, /limBot > dockR\.top/);
  // And when the right column really is full the chip crosses to the LEFT one
  // rather than walking into the middle — the stand-off is the last resort, not
  // the first answer, so the two are mutually exclusive.
  assert.match(css, /:root\[data-limits-left\] #hud-limits/);
  // The chip clears the LOWER of the two things that can occupy this column:
  // the map/strip edge, and the metrics panel when it is parked here. Both
  // widgets used to resolve to the same slot and the panel won, which the chip
  // being `hidden` until a real strike kept out of every fixture.
  assert.match(css, /top: calc\(max\(var\(--hud-left-h, 112px\), var\(--hud-metrics-b, 0px\)\) \+ 8px\)/);
  assert.match(hud, /(?:setProperty\(|hStyle\(root, )"--hud-left-h"/);
  assert.match(hud, /(?:setProperty\(|hStyle\(root, )"--hud-metrics-b"/);
  // ONE DIRECTION: the map decides where the panel goes, the panel decides
  // where the chip goes. The panel's own bottom must never feed back into the
  // column edge it is positioned from — that is a latch, and this file has been
  // bitten by one before.
  const leftPxCall = (hud.match(/(?:setProperty\(|hStyle\(root, )"--hud-left-px",[^;]*;/) || [""])[0];
  assert.ok(leftPxCall, "--hud-left-px is not published at all");
  assert.ok(!/gm/i.test(leftPxCall),
    "--hud-left-px must not read the metrics panel's own box: " + leftPxCall);
  assert.match(hud, /\blimLeft = hitsRight && leftRoom && /);   // a let since #2797: the stored restack replays it
  // Dock inset is published AFTER zoom caps, from BOOST / leftmost dock
  // control, using the plate's painted zoom + screen-px air, then one
  // painted-overlap grow (CI oversize workers=2: stale dockLeft vs BOOST).
  assert.match(hud, /btn-boost/);
  assert.match(hud, /DOCK_AIR \/ z/);
  assert.match(hud, /secR\.right > left - DOCK_AIR/);
  // After --hud-z-top, flush #minimap so currentCSSZoom catches the cap
  // (selected-2 ui-redesign: compact mmCss 142 = 110×staleZoom/zTop).
  assert.match(hud, /if \(els\.minimap\) void els\.minimap\.offsetHeight/);
  // Painted announce collapse must be terminal in the fit: a trailing
  // radioTopSlot re-lit hud-radio-top and cleared data-lane-collapsed.
  // fitPass owns the cap pass and the paint pass (#7923 m2a).
  const fitAt = fitJs.indexOf("function fitPass(");
  const fitBody = fitJs.slice(fitAt, fitJs.indexOf("\n/** Writes :root[data-flag-low]", fitAt));
  const paintCollapse = fitBody.indexOf("radioPaintedCollapse(root, false)");
  assert.ok(paintCollapse > 0, "fitHud runs the painted announce collapse");
  assert.equal(fitBody.indexOf("radioTopSlot(", paintCollapse), -1,
    "no radioTopSlot after painted announce collapse (undoes the collapse)");
  const lane = fs.readFileSync(path.join(root, "js/ui/hud-radio-lane.js"), "utf8");   // the helper left hud.js (#3261)
  const helper = lane.slice(lane.indexOf("function radioPaintedCollapse"), lane.indexOf("// PERF #2151"));
  assert.ok(helper.includes('toggleAttribute("data-lane-collapsed", true)'), "the helper paints data-lane-collapsed on a hit");
  // invalidateFit re-picks the slot, so it must run the same guard right after (it used to leave a relit top slot until the next tick).
  const inv = hud.slice(hud.indexOf("function invalidateFit"), hud.indexOf("_invalidateFit = invalidateFit"));
  const slotAt = inv.indexOf("radioTopSlot(");
  const collapseAt = inv.indexOf("radioPaintedCollapse(root)");
  assert.ok(slotAt >= 0 && collapseAt >= 0, "invalidateFit must call both radioTopSlot and radioPaintedCollapse");
  assert.ok(collapseAt > slotAt, "invalidateFit runs the painted collapse after its own radioTopSlot");
});

test("invalidateFit keeps a painted-over radio card collapsed after its slot re-pick", () => {
  const h = bootHudPhone({ W: 844, H: 390, scale: 1.5 });
  const announce = h.dom.byId("announce");
  const gearbox = h.dom.byId("hud-gearbox");
  const speed = h.dom.byId("hud-speed");
  announce.hidden = false;
  gearbox.hidden = false;
  speed.hidden = false;
  gearbox._rect = h.R(600, 300, 120, 60);
  speed._rect = h.R(600, 300, 120, 60);
  announce._rect = h.R(400, 300, 220, 70);
  for (let i = 0; i < 3; i++) h.refit();
  assert.ok(announce.hasAttribute("data-lane-collapsed"), "precondition: painted collapse fired on the fit");
  h.sb.GameHud.invalidateFit();
  assert.ok(announce.hasAttribute("data-lane-collapsed"),
    "invalidateFit must re-run radioPaintedCollapse after radioTopSlot (no relit top slot)");
});

test("HUD layout options live in a full-width pause submenu", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const css = readCssSource("css/components.css");
  assert.match(html, /id="pm-hud-details"/);
  assert.match(html, /id="pm-hud-details"[\s\S]*id="pm-hidehud"/);
  assert.match(html, /id="pm-hud-details"[\s\S]*id="pm-hudscale"/);
  // Setting rows (js/ui/setting-row.js), one per HUD setting, not KEY: VALUE cycles.
  for (const id of ["pm-hidehud", "pm-hudprofile", "pm-hudmetrics", "pm-hudmap", "pm-hudgaps"]) {
    assert.match(html, new RegExp(`id="${id}" class="set-row" role="group" aria-labelledby="${id}-label"`), id + " is a setting row");
    assert.match(html, new RegExp(`<select id="${id}-sel" aria-labelledby="${id}-label">`), id + " has its select");
  }
  assert.doesNotMatch(html, /HUD: ON|STYLE: STANDARD|LAYOUT: AUTO/);
  assert.match(css, /#pm-hud-details > \[role="group"\]/, "the fold's own group is child-scoped so the chip rows inside stay rows");
  assert.match(css, /grid-area:\s*hudopts/);
});

test("a hidden HUD does not keep measuring or painting the map", () => {
  const fitSrc = fs.readFileSync(path.join(root, "js/ui/hud-fit.js"), "utf8");   // fitHud lives in HudFit (#7923 m2b)
  const fit = fitSrc.slice(fitSrc.indexOf("function fitHud"), fitSrc.indexOf("let _fitCanon"));
  assert.match(fit, /classList.contains\("hud-hidden"\)/);
  const mmSrc = fs.readFileSync(path.join(root, "js/ui/hud-minimap.js"), "utf8");   // #1656: the minimap's own file
  const start = mmSrc.indexOf("function drawMinimap");
  const draw = mmSrc.slice(start, mmSrc.indexOf("\nfunction ", start + 1));
  const hidden = new Set();
  const mctx = { G: { player: {}, cars: [], track: { map: {} } }, _mmKey: "measured", document: { body: { classList: { contains: (c) => hidden.has(c) } } } };
  vm.createContext(mctx);
  loadUiScale(mctx);   // HudEnv (#7924)
  vm.runInContext(draw + "\n;this.draw = drawMinimap;", mctx, { filename: absSrc("js/ui/hud-minimap.js") });
  hidden.add("hud-hidden");
  mctx.draw();
  assert.equal(mctx._mmKey, null, "a hidden HUD stops at the class test and forgets its measurement");
  hidden.clear(); hidden.add("hud-hide-map"); mctx._mmKey = "measured";
  mctx.draw();
  assert.equal(mctx._mmKey, null, "so does a hidden map");
  mctx.G.player = null; mctx._mmKey = "measured";
  hidden.clear();
  mctx.draw();   // would throw on the missing player if it got past the guard
  assert.equal(mctx._mmKey, "measured", "no player: it returns before it touches anything");
});

// ONE DEFAULT. The store default is "full" (and settings-export.js's def), but
// an unknown stored value and the façade setter fell back to "auto": a garage
// file listed it as CHANGED, and the appearance studio — which offered no AUTO
// chip — showed no layout selected (review 2026-10-04, verify-core #16).
test("an unknown HUD layout falls back to the shipped FULL, and the studio jumps to the row that shows AUTO", () => {
  const game = fs.readFileSync(path.join(root, "js/game.js"), "utf8");
  const studio = fs.readFileSync(path.join(root, "js/ui/appearance-studio-ui.js"), "utf8");
  const exp = fs.readFileSync(path.join(root, "js/ui/settings-export.js"), "utf8");
  // Boot read, G.hudPrefs and chip share one coercion, the hud-prefs owner (#7147 row 4, #9198 row 4): the default is "full".
  assert.match(game, /const hudPrefs = GameHud\.createPrefs\(store, /);
  assert.match(game, /read: \(\) => hudPrefs\[key\], write: \(v\) => \{ hudPrefs\.pick\(key, v\); \}/);
  assert.match(exp, /k: "hudMetricsLayout", lane: "json", group: "hud", def: "full"/);
  // One home (#2846): the studio jumps to the HUD & CAMERA LAYOUT row, which offers AUTO.
  assert.match(studio, /"HUD LAYOUT is in HUD & CAMERA", "display", "pm-hudmetrics-sel"/,
    "the studio's HUD layout entry is a jump to the pause-menu row that shows AUTO");
});

// A LAYOUT hides READOUTS, never a CUE. TIMING and COMPACT once hid #hud-pit
// (the only thing that makes the hold-to-pit gesture discoverable) and every
// state of #hud-tyre, whose data-pit commit / lane / box fill is the only sign
// the dwell is registering — so in those layouts a stop could not be called
// on purpose.
test("TIMING and COMPACT drop the tyre readout but never the pit cue or the dwell feedback", () => {
  const css = fs.readFileSync(path.join(root, "css/hud.css"), "utf8");
  for (const name of ["timing", "compact"]) {
    assert.equal(new RegExp("body\\.hud-met-" + name + " #hud-pit").test(css), false,
      `LAYOUT ${name} must not hide #hud-pit — it is already hidden unless a cue is live`);
    assert.match(css, new RegExp("body\\.hud-met-" + name + " #hud-tyre"), `LAYOUT ${name} still drops the idle tyre chip`);
  }
  const back = css.match(/body:is\(\.hud-met-timing, \.hud-met-compact\)([^{]*)#hud-tyre\[data-pit\]([^{]*)\{([^}]*)\}/);
  assert.ok(back, "a pit state brings the tyre chip back in TIMING / COMPACT");
  assert.match(back[3], /display:\s*flex\s*!important/, "…over the layout's own !important hide");
  assert.match(back[1], /:not\(\[data-hud-hide~="tyre"\]\)/, "the player's own TYRE toggle still wins");
  assert.match(back[2], /:not\(\[hidden\]\)/, "and a chip hidden because TYRE WEAR is off stays hidden");
});

// NEW-4: cockpit float + wheel LCD share one SPD plate (HudReadouts.spdPlate).
// paintInstruments must not call AppearanceOpts.speed / unitLabel alone — that
// left KM/H on the float while the LCD said KPH/MPH.
test("paintInstruments paints SPD via HudReadouts.spdPlate (one MPH|KPH plate)", () => {
  const hud = fs.readFileSync(path.join(root, "js/ui/hud.js"), "utf8");
  const roCtx = vm.createContext({ AppearanceOpts: { KPH_PER_MPH: 1.609344 } });   // the mile HudReadouts reads (#11466)
  vm.runInContext(fs.readFileSync(path.join(root, "js/ui/hud-readouts.js"), "utf8") + "\n;this.RO = HudReadouts;", roCtx, { filename: absSrc("js/ui/hud-readouts.js") });
  const RO = roCtx.RO;
  assert.deepEqual({ ...RO.spdPlate(160.934, "mph") }, { n: 100, unit: "MPH" }, "one MPH plate: the digits and the unit agree");
  assert.deepEqual({ ...RO.spdPlate(100, "kmh") }, { n: 100, unit: "KPH" }, "and never KM/H");
  const paint = hud.slice(hud.indexOf("function paintInstruments"), hud.indexOf("function updateHud"));
  const unitEl = {}, speedEl = {};
  const pctx = { clamp: (v, a, b) => Math.max(a, Math.min(b, v)), IDLE_RPM: 4000, MAX_RPM: 12000, _redline: false, _rpmPct: -1,
    document: { body: { classList: { contains: (c) => c === "cockpit-cam" } } }, G: { dashKph: (v) => v },
    _ro: { spdPlate: (k) => ({ n: Math.round(k), unit: "MPH" }) },
    els: { speed: speedEl }, hText: (el, s) => { el.text = s; }, speedUnitEl: () => unitEl };
  vm.createContext(pctx);
  loadUiScale(pctx);   // HudEnv (#7924)
  vm.runInContext(HUD_DEP_SLICE + paint + ";this.paintInstruments = paintInstruments;", pctx, { filename: absSrc("js/ui/hud.js") });
  pctx.paintInstruments({ rpm: 5000, speed: 80 });
  assert.equal(speedEl.text, "80", "SPD digits come from the shared plate");
  assert.equal(unitEl.text, "MPH", "and the unit from the same plate — AppearanceOpts is not even in scope here");
});

test("paintInstruments never paints a negative speed in reverse; the wheel LCD and phone pad clamp to 0 (hunt3 4-F4)", () => {
  const hud = fs.readFileSync(path.join(root, "js/ui/hud.js"), "utf8");
  const paint = hud.slice(hud.indexOf("function paintInstruments"), hud.indexOf("function updateHud"));
  const els = { speed: {} };
  const ctx = {
    clamp: (v, a, b) => Math.max(a, Math.min(b, v)), IDLE_RPM: 4000, MAX_RPM: 12000, _redline: false, _rpmPct: -1,
    document: { body: { classList: { contains: (c) => c === "cockpit-cam" } } },
    G: { dashKph: (v) => v * 3.6 * 1.43 },   // the sign passes through dashKph (vStd scale) as on the tip
    _ro: { spdPlate: (k) => ({ n: Math.round(k), unit: "KPH" }) },   // spdPlate passes the sign through too
    els, hText: (el, s) => { el.text = s; }, speedUnitEl: () => ({}),
  };
  vm.createContext(ctx);
  loadUiScale(ctx);   // HudEnv (#7924)
  vm.runInContext(HUD_DEP_SLICE + paint + ";this.paintInstruments = paintInstruments;", ctx);
  ctx.paintInstruments({ rpm: 5000, speed: -5 });   // REVERSE_MAX: brake held at a standstill
  assert.equal(els.speed.text, "0", "reverse reads 0, not a minus sign");
  ctx.paintInstruments({ rpm: 5000, speed: 50 });
  assert.equal(els.speed.text, "257", "forward speed is untouched");
});

// THE TOWER'S WIDTH MAY NOT DEPEND ON WHICH FACE IS PAINTING (#3064). Slots reserved in `ch` measured
// ~1.32x wider in the fallback face than in Barlow Condensed, so whichever HUD SIZE stamped its fit
// before fonts-hud.css swapped in capped the band lower (667x375: 0.89 at HUD 200 vs 0.97 at HUD 100).
test("tower slots reserve in em, and a late font load refits (#3064)", () => {
  const css = fs.readFileSync(path.join(root, "css/hud.css"), "utf8");
  const hud = fs.readFileSync(path.join(root, "js/ui/hud.js"), "utf8");
  for (const id of ["hud-pos", "hud-lap", "hud-time", "hud-best", "hud-delta-n"]) {
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, sel, body]) =>
      new RegExp(`#${id}(?![\\w-])`).test(sel) && /min-width/.test(body));
    assert.ok(rules.length, `#${id} reserves a min-width`);
    for (const [, sel, body] of rules) assert.doesNotMatch(body, /\d\s*ch\b/, `${sel.trim()}: min-width in ch follows the fallback face`);
  }
  assert.match(hud, /document\.fonts\.addEventListener\("loadingdone"/);
});

// HUD-CODE-AUDIT F-13 (#4448): a HUD hide carries `!important` only where a plain one could lose. Every rule in
// css/*.css whose SUBJECT names the id is collected with its layer; a plain hide is safe when no rule sets that id
// a non-`none` display in a later layer (they win whatever the specificity) or in @layer hud at a specificity the
// hide does not beat. Rules that reach the element through a class or a tag only are the CI hud-layout shards' job.
const LAYER_ORDER = ["reset", "base", "components", "hud", "overlays", "responsive", "layout"];
const splitTop = (s, sep) => { const out = []; let d = 0, cur = ""; for (const ch of s) { if (ch === "(" || ch === "[") d++; else if (ch === ")" || ch === "]") d--; if (d === 0 && sep.test(ch)) { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out.map((x) => x.trim()).filter(Boolean); };
function specificity(sel) {
  let a = 0, b = 0, c = 0, s = sel;
  const fn = /:(is|not|has|where)\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/;
  for (let m; (m = s.match(fn)); s = s.replace(m[0], " ")) {
    if (m[1] === "where") continue;
    const best = splitTop(m[2], /,/).map(specificity).sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2]).pop() || [0, 0, 0];
    a += best[0]; b += best[1]; c += best[2];
  }
  s = s.replace(/\[[^\]]*\]/g, () => (b++, " ")).replace(/::[\w-]+/g, () => (c++, " "));
  s = s.replace(/#[\w-]+/g, () => (a++, " ")).replace(/\.[\w-]+|:[\w-]+/g, () => (b++, " "));
  c += (s.match(/(?:^|[\s>+~])[a-z][\w-]*/gi) || []).length;
  return [a, b, c];
}
const beats = (x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
function cssRules() {
  const rules = [];
  for (const f of fs.readdirSync(path.join(root, "css")).filter((f) => f.endsWith(".css"))) {
    const s = fs.readFileSync(path.join(root, "css", f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const stack = []; let start = 0;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === "{") { stack.push(s.slice(start, i).trim()); start = i + 1; }
      else if (s[i] === "}") {
        const pre = stack.pop(), body = s.slice(start, i); start = i + 1;
        if (pre && !pre.startsWith("@")) {
          const layer = stack.map((p) => (p.match(/^@layer\s+([\w-]+)/) || [])[1]).filter(Boolean).pop() || "unlayered";
          for (const one of splitTop(pre.replace(/\s+/g, " "), /,/)) rules.push({ file: f, layer, sel: one, body });
        }
      } else if (s[i] === ";" && !stack.length) start = i + 1;
    }
  }
  return rules;
}
/** `id` is an id ("hud-delta") or a class token (".hud-gaps"). */
const subjectHas = (sel, id) => new RegExp((id[0] === "." ? "\\" + id : "#" + id) + "(?![\\w-])").test(splitTop(sel, /[\s>+~]/).pop());
const displayOf = (body) => (body.match(/(?:^|[;\s])display\s*:\s*([^;}]+)/) || [])[1]?.trim();
/** Every plain hide of #id (or .class) beats every non-`none` display rule that could reach #id. */
function assertPlainHidesWin(id, conditional) {
  const rules = cssRules().filter((r) => subjectHas(r.sel, id) && displayOf(r.body));
  const hides = rules.filter((r) => /^none\b/.test(displayOf(r.body)));
  const shows = rules.filter((r) => !/^none\b/.test(displayOf(r.body)) && !conditional?.(r));
  for (const s of shows) {
    assert.doesNotMatch(displayOf(s.body), /!important/, `${s.file} ${s.sel}: an !important display on #${id}`);
    const li = LAYER_ORDER.indexOf(s.layer);
    assert.ok(li >= 0 && li <= LAYER_ORDER.indexOf("hud"), `${s.file} ${s.sel}: a display on #${id} in @layer ${s.layer} beats any plain hud hide`);
    if (s.layer !== "hud") continue;
    for (const h of hides.filter((h) => h.layer === "hud" && !/!important/.test(displayOf(h.body))))
      assert.ok(beats(specificity(h.sel), specificity(s.sel)) > 0, `${h.sel} must out-rank ${s.sel} (${s.file})`);
  }
  return { hides, shows };
}
const hudCssRules = () => cssRules().filter((r) => r.file === "hud.css");

test("F-13 slice 1: one spectator rule hides both sector and track-limit clusters with the rest of the driving HUD", () => {
  const bc = hudCssRules().filter((r) =>
    r.sel === "body:is(.bc-on, .watch-controls-on, [data-spectator]) #hud > :not(#bc-tower, #bc-pip)"
    && /^none/.test(displayOf(r.body) || ""));
  assert.equal(bc.length, 1);
});

test("F-13 slice 2: Delta hides when disabled and reserves space only for the aligned notch tower", () => {
  const pending = "body:not(.desktop) #hud-delta[data-pending]:not([hidden])";
  const { hides } = assertPlainHidesWin("hud-delta", r => r.sel === pending);
  assert.ok(hides.some(r => r.sel === "#hud-delta[hidden]"));
  const rules = hudCssRules();
  assert.equal(displayOf(rules.find(r => r.sel === pending)?.body || ""), "var(--hud-delta-pending-display, none)");
  const reserve = rules.filter(r => /--hud-delta-pending-display:\s*block/.test(r.body));
  assert.equal(reserve.length, 1);
  assert.equal(reserve[0].sel, ':root:is([data-hud-island="left"], [data-hud-island="right"]) [data-hl-set="helmet"]:not([data-hud-hide~="delta"]) .hud-top[data-hl-v4]');
});

test("F-13 slice 3: #hud-aero and #hud-bb hide in ONE plain rule for every reason", () => {
  for (const id of ["hud-aero", "hud-bb"]) {
    const { hides } = assertPlainHidesWin(id);
    for (const h of hides.filter((r) => r.file === "hud.css" || r.file === "watch-transport.css"))
      assert.doesNotMatch(h.body, /!important/, `${h.sel} (${h.file}) needs no !important`);
    const one = hides.filter((r) => /^body:is\(/.test(r.sel)).map((r) => r.sel).join(" ");
    for (const why of ["hud-prof-minimal", "hud-bcam", "hud-met-timing", "hud-met-compact", "bc-on", "watch-controls-on"])
      assert.match(one, new RegExp("\\." + why + "\\b"), `${why} still hides #${id}`);
    assert.ok(hides.some((r) => r.sel === `body[data-hud-hide~="${id.slice(4)}"] #${id}`), `the ${id.slice(4)} toggle still hides #${id}`);
  }
});

test("F-13 slice 4: RELATIVE, STRATEGY and INPUTS hide in plain rules that out-rank their layout", () => {
  for (const id of ["hud-rel", "hud-strat", "hud-inputs"]) {
    const { hides } = assertPlainHidesWin(id);
    for (const h of hides.filter((r) => !/\[data-(col|fit)-drop\]/.test(r.sel)))
      assert.doesNotMatch(h.body, /!important/, `${h.sel} (${h.file}) needs no !important`);
    for (const why of ["hud-prof-minimal", "hud-bcam", "bc-on", "watch-controls-on"])
      assert.ok(hides.some((r) => new RegExp("^body:is\\([^)]*\\." + why + "\\b").test(r.sel)), `${why} still hides #${id}`);
  }
  // The row hides beat the row layout (#hud-rel > div { display: grid }, #hud-strat > div { display: flex }).
  const rows = cssRules().filter((r) => /^#hud-(rel|strat) > div/.test(r.sel) && displayOf(r.body));
  for (const id of ["hud-rel", "hud-strat"]) {
    const hide = rows.find((r) => r.sel === `#${id} > div[hidden]`), show = rows.find((r) => r.sel === `#${id} > div`);
    assert.ok(hide && show, `#${id} rows have a layout and a [hidden] hide`);
    assert.ok(beats(specificity(hide.sel), specificity(show.sel)) > 0 && hide.layer === show.layer);
  }
});

test("F-13 slice 5: the MAP and GAPS toggles hide in plain display:none", () => {
  for (const [tok, sel] of [["minimap", "body.hud-hide-map #minimap:not([data-hl-arr])"], [".hud-gaps", "body.hud-hide-gaps .hud-gaps:not([data-hl-arr])"]]) {
    const { hides } = assertPlainHidesWin(tok);
    const h = hides.find((r) => r.sel === sel);
    assert.ok(h, sel + " still hides");
    assert.doesNotMatch(h.body, /!important/, sel + " needs no !important");
  }
});

test("F-17: the LIMITS chip's drop is ONE token, read by the CSS sites and the fit's dock-reach test", () => {
  const rules = parseCss(readCssSource("css/hud.css"));
  assert.equal(decl(rules, ":root", "--limits-drop"), "15px", "the token");
  const tops = rules.map((r) => r.decls.get("top") || "");
  assert.equal(tops.filter((t) => t.includes("+ var(--limits-drop)")).length, 6, "LIMITS, its portrait top, its broadcast lift, DAMAGE, REL and the v4 chip");
  assert.equal(tops.filter((t) => t.includes("4.8em) + 15px") || t.includes("4.8em + 15px")).length, 0, "no literal drop is left");
  // The portrait CHASE-row override restates the LIMITS top: it reads the same token (css/hud.css, #10877 G088).
  const td = readCssSource("css/track-detail.css");
  assert.doesNotMatch(td, /4\.8em\)? \+ 15px/, "track-detail.css has no literal LIMITS drop");
  assert.match(readCssSource("css/hud.css"), /#hud-limits \{ top: [^}]*4\.8em \+ var\(--limits-drop\)\)/, "the portrait LIMITS top reads --limits-drop");
  // The fit reads it with the other computed root vars (VM: a stylesheet that says 21px is what CHIP_DROP gets).
  const hud = fs.readFileSync(path.join(root, "js/ui/hud.js"), "utf8"), at = hud.indexOf("function syncComputedRootVars()");
  const fn = hud.slice(at, hud.indexOf("\n}\n", at) + 3);
  const ctx = { _cssRootKey: "", _cssScale: 1, _cssMult: 1, _cssDrop: 15, vpW: () => 844, vpH: () => 390,
    document: { documentElement: { style: { getPropertyValue: () => "" } }, body: { className: "" } },
    getComputedStyle: () => ({ getPropertyValue: (p) => (p === "--limits-drop" ? " 21px" : "") }) };
  vm.createContext(ctx);
  loadUiScale(ctx);   // HudEnv (#7924)
  vm.runInContext(fn + "\nsyncComputedRootVars();", ctx, { filename: absSrc("js/ui/hud.js") });
  assert.equal(ctx._cssDrop, 21);
});

test("saved TYRES and ERS keep their base width across responsive layers", () => {
  const readout = ":is(#hud-tyre, #hud-energy)";
  const widths = cssRules()
    .filter((rule) => subjectHas(rule.sel, "hud-tyre") || subjectHas(rule.sel, "hud-energy"))
    .map(({ file, sel, body }) => ({ file, sel, width: body.match(/(?:^|;)\s*width:\s*([^;]+)/)?.[1].trim() }))
    .filter((rule) => rule.width);
  assert.equal(widths.find(({ sel }) => sel === readout)?.width, "130px");
  for (const { file, sel, width } of widths.filter(({ sel }) => sel !== readout)) {
    assert.ok(sel.endsWith(":where(:not([data-hl-v4]))"), `${file} ${sel} must leave saved readouts at their base width`);
    assert.doesNotMatch(width, /!important/);
  }
});

test("F-13 slice 7 ratchet: css/hud.css gains no !important line and no :has( site (#4448)", () => {
  // Lower these as the remaining rules fold into plain cascade wins; never raise them.
  // Intentional !important (tip): :root[data-motion="reduce"] pulse backstop (css/hud.css ~1163–1176);
  // [data-hl-v4] editor geometry (~2495–2536); spectator / watch / bc-on HUD hides (~2046–2048, #7038).
  const lines = fs.readFileSync(path.join(root, "css/hud.css"), "utf8").split("\n");
  assert.ok(lines.filter((l) => l.includes("!important")).length <= 48, "!important lines (48 measured on tip after slice-7 folds)");
  // :has( counted in PARSED selectors (comments excluded; raw-line hits in prose comments are not parsed rules).
  const hasSites = parseCss(readCssSource("css/hud.css")).reduce((n, r) => n + r.selector.split(":has(").length - 1, 0);
  assert.ok(hasSites <= 19, ":has( selector sites (19 measured on tip)");
});

test("F-13 slice 7: the per-element, profile, camera and metrics hides need no !important", () => {
  // Every display these ids get is a (1,0,0)/(1,1,0) show in @layer hud or a hide; nothing in a later layer shows them.
  for (const id of ["hud-ot", "hud-limits", "hud-sectors", "hud-box-pos", "hud-box-lap", "hud-box-time", "hud-box-best",
    "hud-speed", "hud-gearbox", "hud-energy", "hud-damage", "game-metrics", "fc-dof", "fc-comp-grid", "captions", "hud-rel"]) {
    const { hides } = assertPlainHidesWin(id);
    for (const h of hides.filter((r) => r.file === "hud.css"))
      assert.doesNotMatch(h.body, /!important/, `${h.sel} needs no !important`);
  }
  // TYRES: the hides fold too; the PIT-cue show keeps its !important (it must beat the cockpit hide in @layer overlays).
  const tyre = cssRules().filter((r) => subjectHas(r.sel, "hud-tyre") && displayOf(r.body) && r.file === "hud.css");
  for (const h of tyre.filter((r) => /^none\b/.test(displayOf(r.body)))) assert.doesNotMatch(h.body, /!important/, h.sel);
  const pit = tyre.find((r) => r.sel.endsWith("#hud-tyre[data-pit]:not([hidden])"));
  assert.match(pit.body, /flex !important/);
  for (const h of tyre.filter((r) => /^body\.hud-met-(timing|compact) #hud-tyre$/.test(r.sel)))
    assert.ok(beats(specificity(pit.sel), specificity(h.sel)) > 0, "the PIT cue still out-ranks " + h.sel);
});

test("F-13 slice 7: the #hud stack reads earlier siblings with ~, not body:has()", () => {
  // A sibling selector matches what the :has() form did only while both are children of #hud in this order.
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const hud = html.slice(html.indexOf('<div id="hud" '), html.indexOf('<div id="lights"'));
  const order = ["hud-sectors", "hud-limits", "hud-damage", "hud-flag", "hud-rel", "hud-strat", "hud-inputs"];
  const at = order.map((id) => hud.indexOf(`<div id="${id}"`));
  assert.ok(at.every((i, k) => i > 0 && (k === 0 || i > at[k - 1])), "the stack is in source order inside #hud");
  // Each pair: the ~ rule and the :has() form it replaced, at the same weight so no neighbouring rule changes winner.
  const sel = hudCssRules().map((r) => r.sel), has = (s) => `:has(> :where(#hud) > ${s})`;
  for (const [now, was] of [
    ["body:not(.desktop):not(.hud-prof-broadcast) #hud-sectors ~ #hud-flag", `body:not(.desktop):not(.hud-prof-broadcast)${has("#hud-sectors")} #hud-flag`],
    ['body:not([data-hud-hide~="limits"]) #hud-limits:not([hidden]) ~ :is(#hud-damage, #hud-rel)', `body:not([data-hud-hide~="limits"])${has("#hud-limits:not([hidden])")} :is(#hud-damage, #hud-rel)`],
    ['body:not([data-hud-hide~="damage"]) #hud-damage:not([hidden]) ~ #hud-rel', `body:not([data-hud-hide~="damage"])${has("#hud-damage:not([hidden])")} #hud-rel`],
    ['body:not([data-hud-hide~="rel"]) #hud-rel:not([hidden]) ~ #hud-strat', `body:not([data-hud-hide~="rel"])${has("#hud-rel:not([hidden])")} #hud-strat`],
    ["body:not(.desktop) #hud-rel:not([hidden]) ~ #hud-strat:not([data-hl-user])", `body:not(.desktop)${has("#hud-rel:not([hidden])")} #hud-strat:not([data-hl-user])`],
    ['body:not([data-hud-hide~="limits"]) #hud-limits:not([hidden]) ~ #hud-inputs', `body:not([data-hud-hide~="limits"])${has("#hud-limits:not([hidden])")} #hud-inputs`],
  ]) {
    assert.ok(sel.includes(now), now);
    assert.ok(!sel.includes(was), "the :has() form is gone: " + was);
    assert.deepEqual(specificity(now), specificity(was), now);
  }
});

// #6615: the ERS label's line box fits the bar. At `line-height: normal` each flex item of .hud-energy-label (the
// "ERS" text and #hud-energy-n) was 21px tall in a 16px label, spilling 2.5px a side (MacBook 1728x1117, UI SIZE 115:
// n 959.2-980.5 vs label 961.7-978.0, scrollHeight 19 vs 16). Emulated rects on the 11-25 export after the fix, all
// five readouts on (CSS px, x y → r b): portrait 393x852 ERS 170 523 → 223 529 below OT 180 493 → 213 508;
// landscape 852x393 ERS 405 290 → 537 305 below OT 319 250 → 405 286 and AERO 464 250 → 567 286; 0 overlaps in both.
test("the ERS label's line box fits its bar (#6615)", () => {
  const rules = parseCss(readCssSource("css/hud.css"));
  assert.equal(decl(rules, ".hud-energy-label", "line-height"), "1", "NORMAL text size: one em line box");
  assert.equal(decl(rules, '#hud-energy', "overflow"), "hidden", "the bar clips, so a taller line box is cut text");
  // TEXT LARGE / LARGER keep their own taller line on a min-height bar, and out-rank the base rule.
  assert.equal(decl(rules, ':root:is([data-text-size="large"], [data-text-size="larger"]) .hud-energy-label', "line-height"), "1.15");
});

// #9198 row 4 pin: the HUD details-summary text and the compact metrics overlay, written before the four HUD-pref
// lets moved out of js/game.js into one owner. The `set`/`get` helpers take either façade shape (G.hudProfile then,
// G.hudPrefs.hudProfile now), so this test passes unchanged on both sides of the carve. It also carries #7433 (#7147
// row 4): a direct write (agent, settings import) repaints the fold like the chip does, and an unknown value is the default.
const PIN_KEYS = ["hudProfile", "hudMetricsLayout", "hudMapVis", "hudGapsVis"];
const setPref = (G, k, v) => { if (G.hudPrefs) G.hudPrefs[k] = v; else G[k] = v; };
const getPref = (G, k) => (G.hudPrefs ? G.hudPrefs[k] : G[k]);

test("HUD prefs pin: summary text, compact overlay, coercion and storage for every write", async () => {
  const g = await createRequire(import.meta.url)("../../tools/lib/game-vm.cjs").createGame({ carMeshes: false });
  try {
    const S = g.sandbox, G = g.G, doc = S.document;
    const sum = () => doc.getElementById("pm-hud-details-sum").innerHTML.replace(/<span data-fold="sep"> · <\/span>/g, "|");
    const metrics = doc.getElementById("game-metrics");
    const compact = () => (metrics ? metrics.dataset.compact === "1" : null);
    const stored = (k) => S.GameStore.store.get(k, null);
    // The shipped defaults (no stored value in the VM).
    assert.deepEqual(PIN_KEYS.map((k) => getPref(G, k)), ["standard", "full", "on", "on"]);
    const rows = [
      ["hudProfile", "broadcast", "broadcast", false],
      ["hudMetricsLayout", "compact", "compact", true],
      ["hudMetricsLayout", "timing", "timing", false],
      ["hudProfile", "minimal", "minimal", true],
      ["hudMapVis", "off", "off", true],
      ["hudGapsVis", "auto", "auto", true],
      ["hudProfile", "bogus", "standard", false],
      ["hudMetricsLayout", "nope", "full", false],
      ["hudMapVis", "maybe", "on", false],
      ["hudGapsVis", "off", "off", false],
    ];
    const seen = [];
    for (const [k, v, want, wantCompact] of rows) {
      setPref(G, k, v);
      assert.equal(getPref(G, k), want, `${k}=${v} reads back ${want}`);
      assert.equal(stored(k), want, `${k}=${v} stores the coerced ${want}`);
      if (metrics) assert.equal(compact(), wantCompact, `${k}=${v}: compact overlay ${wantCompact}`);
      seen.push(sum());
    }
    assert.ok(metrics, "the VM shell has #game-metrics");
    assert.deepEqual(seen.map((s) => s.replace(/<span data-fold="(\w+)">([^<]*)<\/span>/g, "$1:$2")), [
      "k:HUD|on:ON|val:BROADCAST|val:FULL|on:MAP|on:GAPS|on:MIRROR AUTO",
      "k:HUD|on:ON|val:BROADCAST|val:COMPACT|on:MAP|on:GAPS|on:MIRROR AUTO",
      "k:HUD|on:ON|val:BROADCAST|val:TIMING|on:MAP|on:GAPS|on:MIRROR AUTO",
      "k:HUD|on:ON|val:MINIMAL|val:TIMING|off:NO MAP|off:NO GAPS|on:MIRROR AUTO",
      "k:HUD|on:ON|val:MINIMAL|val:TIMING|off:NO MAP|off:NO GAPS|on:MIRROR AUTO",
      "k:HUD|on:ON|val:MINIMAL|val:TIMING|off:NO MAP|off:NO GAPS|on:MIRROR AUTO",
      "k:HUD|on:ON|val:STANDARD|val:TIMING|off:NO MAP|on:GAPS|on:MIRROR AUTO",
      "k:HUD|on:ON|val:STANDARD|val:FULL|off:NO MAP|on:GAPS|on:MIRROR AUTO",
      "k:HUD|on:ON|val:STANDARD|val:FULL|on:MAP|on:GAPS|on:MIRROR AUTO",
      "k:HUD|on:ON|val:STANDARD|val:FULL|on:MAP|off:NO GAPS|on:MIRROR AUTO",
    ]);
    for (const [mode, label] of [["on", "MIRROR ON"], ["off", "NO MIRROR"], ["auto", "MIRROR AUTO"]]) {
      S.MirrorPass.instance().setMode(mode);
      assert.ok(sum().endsWith(label + "</span>"), "mirror policy " + mode);
    }
  } finally { g.close(); }
});

// MINIMAL has to clear the map and the gaps although both ship ON (and a boot stores that "on" by itself).
test("MINIMAL hides MAP and GAPS unless the player set them to ON by hand", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  // An older build's store: every row present, nothing marked as picked.
  const g = await createGame({ track: "monza", carMeshes: false,
    storage: { hudProfile: "minimal", hudMetricsLayout: "full", hudMapVis: "on", hudGapsVis: "on" } });
  try {
    const S = g.sandbox, P = g.G.hudPrefs, store = S.GameStore.store, body = S.document.body;
    // The settings row's own write (pinned above: write -> hudPrefs.pick); the VM has no static rows to click.
    const row = (key, v) => P.pick(key, v);
    const hidden = (prefs = P) => {
      if (prefs === P) S.__apex.camera("chase");
      return ["hud-hide-map", "hud-hide-gaps"].map((c) => body.classList.contains(c));
    };
    const saved = () => ["hudMapVis", "hudGapsVis"].map((k) => store.get(k, null));
    const reload = () => { const p = S.GameHud.createPrefs(store, () => {}); return [p.hudMapVis, p.hudGapsVis]; };

    assert.deepEqual(hidden(), [true, true], "an existing store with ON and no marker: MINIMAL clears both");
    assert.deepEqual([P.hudMapVis, P.hudGapsVis], ["auto", "auto"], "and the rows say AUTO");
    assert.deepEqual(saved(), ["on", "on"], "nothing is rewritten");
    assert.equal(S.HudLayout.visibility("map").value, "auto", "the layout editor agrees with the row");
    row("hudProfile", "standard");
    assert.deepEqual(hidden(), [false, false], "leaving MINIMAL shows both again");
    assert.deepEqual([P.hudMapVis, P.hudGapsVis, S.HudLayout.visibility("map").value], ["on", "on", "on"]);
    row("hudProfile", "minimal");
    assert.deepEqual(hidden(), [true, true], "picking MINIMAL in the row hides both");

    row("hudMapVis", "on");
    assert.deepEqual(hidden(), [false, true], "MAP set to ON by hand beats MINIMAL; GAPS stays hidden");
    assert.deepEqual(reload(), ["on", "auto"], "after a reload too");
    row("hudGapsVis", "off"); row("hudProfile", "standard");
    assert.deepEqual(hidden(), [false, true], "GAPS OFF is kept in every style");
    row("hudGapsVis", "on");

    // A settings file carries the choice; the same file on a store that never chose brings it along.
    row("hudProfile", "minimal");
    for (const mode of ["changes", "all"]) {
      const file = JSON.parse(JSON.stringify(S.SettingsExport.collect(mode, g.G)));
      for (const k of ["hudProfile", "hudMapVis", "hudGapsVis", "hudVisPicked"]) store.set(k, undefined);
      assert.deepEqual(reload(), ["on", "on"], "an empty store is STANDARD");
      assert.equal(S.SettingsExport.applySettings(file, g.G).ok, true);
      assert.equal(store.get("hudProfile", null), "minimal");
      assert.deepEqual(reload(), ["on", "on"], mode + ": both hand-picked rows survive the file");
    }
  } finally { g.close(); }
});

test("FOCUS, then MINIMAL, still hides MAP and GAPS, and Bryce's settings change only when he picks MINIMAL", async () => {
  const { createGame, loadJs } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const file = JSON.parse(fs.readFileSync(path.join(root, "tests/data/settings-live-export-2026-11-26.json"), "utf8"));
  const g = await createGame({ carMeshes: false });
  try {
    const S = g.sandbox, P = g.G.hudPrefs, store = S.GameStore.store;
    const read = () => { const p = S.GameHud.createPrefs(store, () => {}); return [p.hudProfile, p.hudMapVis, p.hudGapsVis]; };
    assert.equal(S.SettingsExport.applySettings(file, g.G).ok, true);
    assert.deepEqual(read(), ["standard", "on", "on"], "his file: STANDARD with both shown, as before");
    store.set("hudProfile", "minimal");
    assert.deepEqual(read(), ["minimal", "auto", "auto"], "if he picks MINIMAL, both go");
    store.set("hudProfile", "standard");
    assert.deepEqual(read(), ["standard", "on", "on"], "and come back");

    loadJs(g.ctx, "js/ui/appearance-studio-ui.js");
    assert.equal(S.AppearanceStudio.loaded(), true);
    P.hudProfile = "standard"; P.pick("hudMapVis", "off"); P.pick("hudMapVis", "on");
    S.AppearanceStudio.applyPreset("focus", "global");
    assert.deepEqual([P.hudProfile, P.hudMapVis, P.hudGapsVis], ["minimal", "auto", "auto"], "FOCUS sets all three, over a picked ON");
    P.hudProfile = "minimal";
    assert.deepEqual([P.hudMapVis, P.hudGapsVis], ["auto", "auto"], "MINIMAL after FOCUS changes nothing");
    S.AppearanceStudio.undo();
    assert.deepEqual([P.hudProfile, P.hudMapVis, P.hudGapsVis], ["standard", "on", "on"], "Undo restores the style and both rows");
  } finally { g.close(); }
});

/** The phone HUD at 852x393 (or W x H) with a map the player placed at `map` [left, top, width, height]. */
function panelRun({ map, manual = true, hidden = false, panel = null, dockR = null, dockL = null, button = null, cam = null, panelW = 280, sectors = null, ...o }) {
  const h = bootHudPhone({ scale: 1, ...o });
  const { R, els, root } = h, doc = h.sb.document;
  h.top._rect = R(h.W / 2 - 150, 8, 300, 50);
  h.gaps._rect = R(140, 8, 80, 40);
  h.dockL._rect = R(0, h.H - 110, 140, 110); h.dockR._rect = R(h.W - 140, h.H - 110, 140, 110);
  if (dockR) h.dockR._rect = R(...dockR);
  if (dockL) h.dockL._rect = R(...dockL);
  for (const b of h.dockL.querySelectorAll(".touchbtn, .shiftbtn, .steerbtn")) b._rect = R(0, 0, 0, 0);
  if (button) { const b = doc.createElement("button"); b.className = "steerbtn"; b._rect = R(...button); h.dockL.appendChild(b); }
  if (sectors) els.hudSectors._rect = R(...sectors);
  if (cam) (els.btnCam || doc.getElementById("btn-cam"))._rect = R(...cam);
  h.tyre._rect = R(20, h.H - 160, 90, 40);
  els.minimap._rect = R(...map); els.minimap.hidden = hidden;
  if (manual) for (const a of ["data-hl", "data-hl-user"]) els.minimap.setAttribute(a, "");
  if (panel) {
    const gm = doc.getElementById("game-metrics");
    gm.hidden = false; gm.dataset.pos = "left";
    const pv = (k) => parseFloat(root.style.getPropertyValue(k));
    gm.getBoundingClientRect = () => R(pv("--hud-metrics-x") || 8, (pv("--hud-left-px") || 136) + 8, Math.min(panelW, pv("--hud-metrics-w") || panelW), Math.min(panel, pv("--hud-metrics-h") || panel));
  }
  for (let i = 0; i < 4; i++) h.refit();
  const v = (k) => root.style.getPropertyValue(k);
  return { h, v, limitsLeft: "limitsLeft" in root.dataset, W: h.W, H: h.H, px: parseFloat(v("--hud-left-px")), tyre: [v("--hud-left-h"), v("--hud-tyre-top"), v("--hud-tyre-max-h"), v("--hud-z-top"), v("--hud-z-bot"), root.dataset.limitsLeft],
    metricsB: v("--hud-metrics-b"), map: els.minimap.getBoundingClientRect() };
}

test("the developer panel's top edge clears a hand-placed upper-left map; TYRES, LIMITS and the map stay (#15782)", () => {
  for (const [W, H] of [[852, 393], [393, 852], [1024, 768]]) {
    const map = [20, 12, 130, 130], at = (o) => panelRun({ W, H, map, ...o });
    const on = at({}), off = at({ hidden: true, map: [0, 0, 0, 0] });
    assert.equal(on.px, 142, `${W}x${H}: the edge is the map's painted bottom`);
    assert.ok(off.px < on.px, `${W}x${H}: a hidden map claims no room`);
    assert.deepEqual(on.tyre, off.tyre, `${W}x${H}: what places TYRES and LIMITS does not see the hand-placed map`);
    assert.deepEqual([on.map.left, on.map.top, on.map.width], [20, 12, 130], "the authored map is not moved or resized");
  }
});

test("the developer panel ignores a hand-placed map outside its corner, and an automatic map reads as before (#15782)", () => {
  const none = panelRun({ map: [0, 0, 0, 0], hidden: true }).px;
  assert.equal(panelRun({ map: [600, 12, 130, 130] }).px, none, "a map on the right");
  assert.equal(panelRun({ map: [20, 230, 130, 130] }).px, none, "a map in the lower half");
  assert.equal(panelRun({ map: [20, 12, 320, 320] }).px, none, "a map so tall that no panel fits under it");
  assert.ok(panelRun({ map: [10, 8, 130, 130], manual: false }).px >= 138, "the automatic map still pushes the panel down");
});

/** The open panel's painted box after a panelRun, and what it covers. */
const panelBox = (run, h = 110) => { const x = parseFloat(run.v("--hud-metrics-x")) || 8, y = run.px + 8, w = parseFloat(run.v("--hud-metrics-w")) || 28 * 14 * .603; return [x, y, w, Math.min(h, parseFloat(run.v("--hud-metrics-h")) || h)]; };
const covers = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];

test("no room under a hand-placed map: the developer panel opens beside it, off the map and the steering buttons (#15782)", () => {
  // Measured in Chromium on HELMET at 852x393: map 59,7 174x174, steering buttons from y 257, panel 110 px (28svh).
  const map = [59, 7, 174, 174], dock = [71, 257, 194, 94], o = { map, dockL: dock, panel: 110 };
  for (const [name, extra] of [["dock", {}], ["a control outside the dock's own box", { dockL: [0, 393, 0, 0], button: dock }], ["BOOST beside it", { button: [586, 87, 83, 84] }]]) {
    const run = panelRun({ ...o, ...extra }), box = panelBox(run);
    assert.ok(!covers(box, map), `${name}: the map is whole: ${box}`);
    assert.ok(!covers(box, dock) && !covers(box, [586, 87, 83, 84]), `${name}: the controls are clear: ${box}`);
    assert.ok(box[3] >= 90 && box[0] + box[2] <= 844 && box[1] >= 8, `${name}: usable and on screen: ${box}`);
    assert.deepEqual([run.map.left, run.map.top, run.map.width], [59, 7, 174], "the authored map is not moved or resized");
  }
  const free = panelRun({ ...o, dockL: [0, 393, 0, 0] });
  assert.equal(free.px, 181, "no dock: the panel still opens under the map");
  assert.equal(free.v("--hud-metrics-x"), "", "at the left edge");
  const shut = panelRun({ ...o, panel: null });
  assert.equal(shut.v("--hud-metrics-x") + shut.v("--hud-metrics-h"), "", "a closed panel publishes no spot");
});

test("the open panel clears the camera button and a hand-placed map upright, sideways and on a tablet, map shown or hidden (#15782)", () => {
  for (const [W, H, map, cam, dockL] of [[393, 852, [2, 117, 136, 136], [20, 262, 122, 57], [16, 715, 186, 87]],
    [852, 393, [59, 7, 174, 174], [300, 185, 83, 44], [71, 257, 194, 94]], [1024, 768, [20, 12, 300, 300], [20, 330, 90, 44], [20, 600, 200, 120]]])
    for (const hidden of [false, true]) {
      const run = panelRun({ W, H, map: hidden ? [0, 0, 0, 0] : map, hidden, cam, dockL, panel: 110 }), box = panelBox(run), at = `${W}x${H} hidden ${hidden}: ${box}`;
      for (const b of hidden ? [cam, dockL] : [map, cam, dockL]) assert.ok(!covers(box, b), at + " over " + b);
      assert.ok(box[0] + box[2] <= W && box[3] >= 90, at);
      const was = ["--hud-left-px", "--hud-metrics-x", "--hud-metrics-w", "--hud-metrics-h"].map(run.v);
      for (let i = 0; i < 3; i++) { run.h.refit(); assert.deepEqual(["--hud-left-px", "--hud-metrics-x", "--hud-metrics-w", "--hud-metrics-h"].map(run.v), was, at + " holds still"); }
    }
});

test("a panel beside the map leaves LIMITS its own column; dragging the panel's corner re-fits at the next tick (#15782)", () => {
  const map = [59, 7, 174, 174], dock = [71, 257, 194, 94], run = panelRun({ map, dockL: dock, panel: 110 });
  assert.ok(parseFloat(run.v("--hud-metrics-x")) > 233, "beside the map");
  assert.equal(parseFloat(run.metricsB), 0, "its bottom is not the left column's");
  const gm = run.h.sb.document.getElementById("game-metrics"), wide = panelRun({ map: [0, 0, 0, 0], hidden: true, cam: [500, 8, 83, 300], panel: 110 });
  const g2 = wide.h.sb.document.getElementById("game-metrics");
  g2.style.width = "600px"; wide.h.hud.updateHud(true);
  const x = parseFloat(wide.v("--hud-metrics-x")) || 8, y = parseFloat(wide.v("--hud-left-px")) + 8, w = parseFloat(wide.v("--hud-metrics-w")) || 600;
  assert.ok(!covers([x, y, w, 110], [500, 8, 83, 300]), "a dragged-wide panel stays off the camera button: " + [x, y, w]);
  gm.dataset.pos = "right"; run.h.hud.updateHud(true);
  assert.equal(["x", "w", "h"].map((k) => run.v("--hud-metrics-" + k)).join(""), "", "on the right side nothing stays published");
});

test("changing the developer panel's size re-fits it at the next tick, clear of the map and steering buttons (#15782)", () => {
  const map = [59, 7, 174, 174], dock = [71, 257, 194, 94], run = panelRun({ map, dockL: dock, panel: 110 });
  const gm = run.h.sb.document.getElementById("game-metrics"), seen = {};
  for (const size of ["s", "m", "l", "s"]) {
    gm.dataset.size = size;
    run.h.hud.updateHud(true);   // a plain tick: nobody calls invalidateFit
    const px = parseFloat(run.v("--hud-left-px")), box = panelBox({ v: run.v, px }, 300);
    if (size !== "s" && !run.v("--hud-metrics-w")) box[2] = { m: 42, l: 56 }[size] * 14 * .603;
    assert.ok(!covers(box, map) && !covers(box, dock), size + ": " + box);
    if (seen[size]) assert.deepEqual(box, seen[size], "S comes back to the same spot");
    seen[size] = box;
  }
});

test("panelSpot: home first, then beside; a narrower step before a covered control; null when nothing is free (#15782)", () => {
  const r = (left, top, w, h) => ({ left, top, right: left + w, bottom: top + h });
  const h = bootHudPhone({ scale: 1 }), spot = (o) => JSON.parse(JSON.stringify(h.sb.HudFit.panelSpot({ W: 852, H: 393, left: 67, top: 8, widths: [289], want: 110, hard: [], soft: [], ...o })));
  assert.deepEqual(spot({}), { x: 67, y: 8, w: 289, h: 377 }, "an empty screen: home");
  const hard = [r(59, 7, 174, 174), r(240, 89, 60, 42), r(71, 257, 94, 94), r(172, 257, 94, 94), r(586, 87, 83, 264), r(662, 8, 83, 44)];
  const clear = (p) => hard.every((b) => p.x >= b.right || p.x + p.w <= b.left || p.y >= b.bottom || p.y + p.h <= b.top);
  const s = spot({ hard }), m = spot({ hard, widths: [433, 289] });
  assert.ok(clear(s) && s.w === 289 && s.h >= 110, JSON.stringify(s));
  assert.ok(clear(m) && m.w === 289, "M takes S's width there: " + JSON.stringify(m));
  // Upright: map, camera, pause, tear-off, the button ladder and the steering pair.
  const up = [r(2, 117, 136, 136), r(198, 128, 122, 57), r(326, 67, 57, 57), r(10, 305, 62, 43), r(298, 359, 79, 443), r(16, 715, 186, 87)];
  const u = spot({ W: 393, H: 852, left: 8, widths: [289], want: 238, hard: up });
  assert.ok(up.every((b) => u.x >= b.right || u.x + u.w <= b.left || u.y >= b.bottom || u.y + u.h <= b.top) && u.h >= 238, JSON.stringify(u));
  assert.equal(spot({ hard: [r(0, 0, 852, 393)] }), null);
  assert.ok(spot({ W: 393, H: 852, left: 8, top: 700, minY: 67, want: 238, hard: [r(0, 760, 393, 92)] }).y >= 67, "never under the top safe area");
});

test("LIMITS pushed right by a lowered panel stays on screen, clear of the right column and the panel (#15782)", () => {
  // The panel under a tall hand-placed map leaves no room on the left; the right column holds sectors and a tall dock.
  const map = [20, 12, 130, 230], dockR = [665, 150, 140, 222], sectors = [500, 74, 140, 77], panel = 100;
  const o = { map, dockR, sectors, panel };
  assert.equal(panelRun({ ...o, hidden: true }).limitsLeft, true, "without the map LIMITS hangs under the panel");
  const run = panelRun(o), z = +run.v("--hud-z-top") || 1;   // unset: HUD SIZE 100%, no cap
  assert.equal(run.limitsLeft, false, "the lowered panel fills the left column");
  // The chip's own CSS box: #hud-limits is hidden until a strike, so it is placed here from its rule and the published vars.
  const vars = { "--sat": "0px", "--sar": "47px", "--tap-hud": "66px", "--limits-drop": "15px", "--hud-z": String(z), "--hud-sec-h": run.v("--hud-sec-h"), "--dock-r-w": run.v("--dock-r-w") };
  const px = (prop) => {
    const css = decl(parseCss(readCssSource("css/hud.css")), "#hud-limits", prop);
    return Number(vm.runInNewContext(css.replace(/var\((--[\w-]+)(?:,[^)]*)?\)/g, (_, k) => vars[k]).replace(/calc/g, "").replace(/px/g, ""), {}, { filename: "hud-limits-css-expression" }));
  };
  assert.ok(parseFloat(vars["--dock-r-w"]) > 0 && parseFloat(vars["--hud-sec-h"]) > 0, "precondition: the stand-off and the sector height are published");
  const right = run.W - px("right") * z, top = px("top") * z, chip = { left: right - 130 * z, right, top, bottom: top + 26 * z };
  assert.ok(chip.left >= 0 && chip.right <= run.W && chip.top >= 0 && chip.bottom <= run.H, "on screen: " + JSON.stringify(chip));
  const box = ([l, t, w, h]) => ({ left: l, top: t, right: l + w, bottom: t + h });
  for (const [name, b] of Object.entries({ dock: box(dockR), sectors: box(sectors), map: box(map), panel: box([8, run.px + 8, 280, panel]) })) {
    assert.ok(chip.right <= b.left || chip.left >= b.right || chip.bottom <= b.top || chip.top >= b.bottom, `${name} ${JSON.stringify(b)} is clear of LIMITS ${JSON.stringify(chip)}`);
  }
});

test("an open developer panel settles under the map: its own bottom never feeds its top (#15782)", () => {
  const run = panelRun({ map: [20, 12, 130, 130], panel: 80 });
  assert.equal(run.px, 142);
  assert.equal(parseFloat(run.metricsB), 230, "LIMITS hangs below the panel at its new place");
});

test("size S shows several lines on a sideways phone, never past the dock cap, and marks cut text without a script (#16168)", () => {
  const rules = parseCss(fs.readFileSync(path.join(root, "css/fonts-hud.css"), "utf8"));
  const m = /^min\(max\((\d+)svh, min\((\d+)px, var\(--hud-metrics-h, 0px\)\)\), var\(--gm-cap\)\)$/.exec(decl(rules, '#game-metrics[data-size="s"][data-pos="left"]', "max-height"));
  assert.ok(m, "S is a share of the height with a px floor, which needs a measured free height and is capped by --gm-cap");
  const s = (H, free = 1e4) => Math.max(m[1] / 100 * H, Math.min(+m[2], free));
  // Chips and padding take ~50 px of the box, a line 19 px (14px / 1.35): 28svh left three on a 393 px screen.
  assert.ok((s(393) - 50) / 19 >= 6, `852x393 with free height shows six lines or more: ${s(393)}px`);
  assert.equal(s(393, 0), .28 * 393, "no free spot measured: no floor, so it reaches no steering button");
  assert.equal(s(852), .28 * 852, "an upright phone keeps 28svh");
  assert.equal(s(720), .28 * 720, "so does a desktop window");
  assert.match(decl(rules, '#game-metrics[data-pos="left"]', "--gm-cap"), /--gm-dock.*--hud-metrics-h/, "the cap is the height fitHud measured down to the steering buttons");
  assert.equal(decl(rules, "#game-metrics", "max-height"), "min(28svh, var(--gm-cap))", "on the right, where nothing is measured, the panel grows no further over the pedals");
  // The body repaints 4 times a second: the cue is two background layers, so nothing measures. The cover rides the text's
  // end (local) and lies over the glow pinned to the box (scroll), so the glow shows only while text is cut.
  const cue = decl(rules, "#game-metrics-body", "background").replace(/\s+/g, " ");
  const cover = cue.indexOf(" local,"), glow = cue.search(/ scroll$/);
  assert.ok(cover > 0 && glow > cover, `cover first (on top), glow under it: ${cue}`);
  assert.match(cue.slice(0, cover), /var\(--plate-strong\)/, "the cover is the panel's own colour");
  const size = (t) => /bottom \/ 100% (\d+)px/.exec(t)[1];
  assert.equal(size(cue.slice(0, cover)), size(cue.slice(cover)), "the cover hides the whole glow at the last line");
});
