/* phone-touch-surface.test.mjs — the phone DRIVING surface, pinned as rules.
 *
 * 2026-09-02 phone audit (390x844 portrait / 844x390 landscape, HUD SIZE
 * 100/150/200 %). Everything here is what a mini-DOM or a css-rules read can
 * DEMONSTRATE; the cells that need a device screenshot are listed at the end
 * of this comment, not asserted.
 *
 * CONFIRMED and fixed in the same change:
 *   - the portrait blocker's three pills (#rotate-race / -controls / -exit)
 *     sat on `--tap-min`, the 24px WCAG floor, on a layer that is gated to
 *     coarse-pointer phones — 24px tall buttons at the one moment a player
 *     has to hit one. Now `--tap` (52px on touch).
 *   - the portrait buttons-mode `.hud-bottom` anchor added `var(--sab)` raw
 *     inside a `zoom: var(--hud-z)` subtree, so the home-indicator inset was
 *     multiplied by HUD SIZE. Now divided like every other anchor in the list.
 *   - `Input.requestGyro()` latched `gyroDenied` on any rejection and never
 *     cleared it on a later grant, so STEER read "(NO GYRO)" while tilt drove.
 *   - Rapid menu taps now retain their native click: the shell's touchend
 *     fallback exempts interactive controls. The regression below preserves
 *     the background zoom guard and multi-touch driving behavior.
 *
 * CONFIRMED-OK and pinned so they stay that way: every `:hover` in css/ is
 * gated on `(hover: hover) and (pointer: fine)` (css/race-setup.css and
 * css/dialogs.css may still use `(hover: hover)` only — follow-up); every scroll container contains its overscroll;
 * the dock's tap rungs clear 44px at both width tiers; the tallest dock
 * column fits a 390px-tall landscape phone at HUD SIZE 200 % before fitHud's
 * `--hud-z-dock` cap even has to act; double-tap zoom is refused on every
 * layer; in-race chrome and the blocker are anchored inside the safe area.
 *
 * PLAUSIBLE (device screenshot needed — arithmetic from the CSS, not a
 * measurement; the numbers are in the dock test below):
 *   - 844x390 landscape, STEER TILT + GEARS AUTO (pedals LEFT), HUD SIZE
 *     ≥ ~160 %: the pedal column's top edge rises under #minimap. fitHud's
 *     dock cap reserves 3 x FIT_AIR of viewport height, not the corner
 *     clusters. Pedals RIGHT (buttons / tilt+manual) meet #pausebtn from
 *     ~185 %. Owner: js/ui/hud.js fitHud — not touched here.
 *   - 390x844 portrait after RACE IN PORTRAIT: fitHud's top-band cap assumes
 *     the landscape geometry (map beside the POS row), so on a 390px-wide
 *     screen `--hud-z-top` computes to ~0.5 at EVERY HUD SIZE — the POS/LAP/
 *     TIME/BEST row and the map paint at half size. Owner: hud.js.
 *   - iOS + Bluetooth pad in TILT: the A press is a synthesised `.click()`,
 *     which carries no user activation, so `requestPermission()` rejects and
 *     the store flips to BUTTONS. The label fix above makes the next real tap
 *     on STEER recover cleanly; the auto-flip itself is unchanged.
 *   - RESOLVED 2026-09-15: the old index.html guard cancelled the CLICK on
 *     the same spot within 350 ms (preventDefault on touchend), so a fast
 *     double press registered once. Controls now retain both native clicks;
 *     the Driving zoom matrix checks repeated steppers and BACK by touch.
 *
 * Run: node --test tests/unit/phone-touch-surface.test.mjs   (npm run test:tooling-fast)
 */
import { readCssSource } from "../helpers/css-source.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { cssRules, decl, declares, rulesFor, ruleFor } from "../helpers/css-rules.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";

const cssCache = new Map();
const css = (name) => { if (!cssCache.has(name)) cssCache.set(name, cssRules(readCssSource(name))); return cssCache.get(name); };
const CSS_FILES = fs.readdirSync(path.join(ROOT, "css")).filter((f) => f.endsWith(".css")).map((f) => "css/" + f);
const px = (v, what) => { const m = /^(-?\d+(?:\.\d+)?)px$/.exec(String(v).trim()); assert.ok(m, `${what}: expected a px literal, got ${v}`); return +m[1]; };
/** First argument of `max(<n>px, …)` — the literal rung a ladder token stands on. */
const rung = (v, what) => { const m = /^max\((\d+(?:\.\d+)?)px,/.exec(String(v).trim()); assert.ok(m, `${what}: expected max(<n>px, …), got ${v}`); return +m[1]; };

/* ── tap targets ─────────────────────────────────────────────────────────── */

test("the portrait blocker's buttons sit on the touch rung, not the 24px WCAG floor", () => {
  const rules = css("css/overlays.css");
  const sel = /^#rotate-race, #rotate-controls, #rotate-exit$/;
  assert.equal(decl(rules, sel, "min-height"), "var(--tap)",
    "#rotate-* min-height must be --tap: --tap-min is the 24px floor, and this layer only ever shows on a phone");
  // The layer is coarse-pointer-only, so the rung that applies is the touch one.
  const gate = rulesFor(rules, /#rotate-device$/).find((r) => r.context.some((c) => /pointer: coarse/.test(c)));
  assert.ok(gate, "#rotate-device is shown by a (pointer: coarse) media query");
  assert.ok(gate.context.some((c) => /max-height:\s*956px/.test(c)),
    "the tallest stated 956px phone portrait still gets the rotate choice");
  const touch = rung(decl(css("css/tokens.css"), "body:not(.desktop)", "--tap"), "touch --tap");
  assert.ok(touch >= 44, `the touch --tap rung (${touch}px) clears Apple's 44pt`);
  const floor = rung(decl(css("css/tokens.css"), ":root", "--tap-min"), "--tap-min");
  assert.ok(floor < 44, `sanity: --tap-min (${floor}px) is the floor the blocker used to sit on`);
});

test("every recorded landscape phone window gives BOOST/OT/AERO the compact hold (#11108)", () => {
  // The compact tier's height bound is 380px, so the owner's 852x393 iPhone 15 and the 844x390 cell
  // kept the 72px base hold and BOOST/OT/AERO sized to it. The tap group alone takes the compact
  // hold up to 400 tall; the pedals keep the base tier there (moving the whole tier to 400 shrank
  // them and left dead HUD SIZE travel at 844x390: ui-scale cell D, train #11195).
  const rules = css("css/touch-controls.css");
  const docks = rulesFor(rules, /body:not\(\.desktop\) \.dock/).filter((r) => r.decls.has("--hold"));
  const compact = docks.find((r) => r.context.some((c) => /max-height/.test(c)));
  const base = docks.find((r) => r !== compact);
  assert.ok(compact && base, "a base and a compact dock tier both set --hold");
  const media = compact.context.find((c) => /max-height/.test(c));
  assert.equal(Number(/max-height:\s*(\d+)px/.exec(media)[1]), 380, "the whole compact tier stays at 380 tall");
  const taps = rulesFor(rules, /body:not\(\.desktop\) #grp-taps\s*(,|$)/).find((r) => r.decls.has("--hold"));
  assert.ok(taps, "the tap group sets its own --hold");
  assert.equal(taps.decls.get("--hold"), compact.decls.get("--hold"), "the tap group's hold is the compact tier's");
  assert.ok(rung(taps.decls.get("--hold"), "taps --hold") < rung(base.decls.get("--hold"), "base --hold"), "the compact hold is the smaller one");
  const tapMedia = taps.context.find((c) => /max-height/.test(c));
  assert.ok(tapMedia, "the tap group's hold is gated on a max-height query");
  const maxW = Number(/max-width:\s*(\d+)px/.exec(media)?.[1] ?? 0), maxH = Number(/max-height:\s*(\d+)px/.exec(tapMedia)[1]);
  const { windows } = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/phone-windows.json"), "utf8"));
  for (const [id, w] of Object.entries(windows)) {
    if (w.width <= w.height) continue;
    assert.ok(w.width <= maxW || w.height <= maxH, `${id} ${w.width}x${w.height} gives the tap group the compact hold`);
  }
  // BUTTONS mode sizes the tap group at --hold, so it inherits the compact value.
  assert.equal(decl(rules, /body\.steer-buttons:not\(\.desktop\) #grp-taps \.touchbtn/, "width"), "var(--hold)");
});

test("the dock's tap rungs clear 44px at both width tiers", () => {
  // Selector is comma-joined with the desktop :has stub arm — match by regex.
  const docks = rulesFor(css("css/touch-controls.css"), /body:not\(\.desktop\) \.dock/).filter((r) => r.decls.has("--tap"));
  assert.equal(docks.length, 2, "one base landscape dock rule and one <=700px tier");
  for (const r of docks) {
    const tap = rung(r.decls.get("--tap"), "dock --tap"), hold = rung(r.decls.get("--hold"), "dock --hold");
    assert.ok(tap >= 44, `${r.context.join(" ")} --tap ${tap}px >= 44`);
    assert.ok(hold >= tap, `held controls (${hold}px) are never smaller than tapped ones (${tap}px)`);
    // The 24px painted floor survives BUTTON SIZE below 100 % (2026-08 axis
    // audit). --hud-btn-scale, not --hud-scale: the dock got its own slider
    // (2026-09-04) because it and the readouts compete for the same edges, and
    // the floor has to divide by the axis the dock actually zooms by or it
    // stops being a floor the moment the two part.
    // Divided by the FLOORED axis since the dock zoom floors at 1 too: below
    // 100 % the zoom stays 1, so the literals must not grow to compensate.
    assert.match(r.decls.get("--tap"), /calc\(24px \/ max\(1, var\(--hud-btn-scale\)\)\)/);
    assert.match(r.decls.get("--hold"), /calc\(24px \/ max\(1, var\(--hud-btn-scale\)\)\)/);
    assert.match(r.selector, /body\.desktop \.dock:has\(\.touchbtn:not\(\[hidden\]\)\)/,
      "desktop SurveyHud stubs join the same dock size ladder (aero×shift-up clear)");
  }
  const ov = css("css/touch-controls.css");
  assert.equal(decl(ov, /body:not\(\.desktop\) \.dock \.touchbtn/, "width"), "var(--tap)");
  assert.equal(decl(ov, /body:not\(\.desktop\) \.dock \.pedal,/, "width"), "var(--hold)");
  // #5179: CAM and PAUSE are top-band chrome, not driving controls. Both paint ONE constant height,
  // --hud-chrome-h = 44 px. Neither BUTTON SIZE (Bryce's 245 % painted a 97x52 CAM + 52 PAUSE beside a 43 px
  // strip) nor HUD SIZE (Bryce 2026-10-17: it must not move or resize a control) may feed it.
  const chrome = ruleFor(ov, /^:is\(#btn-cam, #pausebtn, #campicker\)$/, "--hud-chrome-h");
  assert.ok(chrome, "the CAM/PAUSE chrome size rule exists");
  assert.equal(chrome.decls.get("--hud-chrome-h"), "44px", "a fixed 44 px tap target");
  assert.equal(chrome.decls.get("--hud-chrome-t"), "calc(8px + var(--sat))", "top-aligned at the safe edge");
  for (const k of ["--hud-chrome-h", "--hud-chrome-t", "--hud-chrome-gap"])
    assert.doesNotMatch(chrome.decls.get(k), /--hud-btn-scale|--tap-hud|--hud-btn-z|--hud-z-|--hud-scale|--hud-top-h/, `${k} follows neither BUTTON SIZE nor HUD SIZE`);
  assert.equal(decl(ov, "#pausebtn", "height"), "var(--hud-chrome-h)");
  assert.equal(decl(ov, "#pausebtn", "width"), "var(--hud-chrome-h)", "PAUSE is square: a true circle on touch");
  assert.equal(decl(ov, "#btn-cam", "height"), "var(--hud-chrome-h)", "CAM matches PAUSE's height");
  assert.equal(decl(ov, "#btn-cam", "top"), "var(--hud-chrome-t)");
  assert.equal(decl(ov, "#pausebtn", "top"), "var(--hud-chrome-t)");
  assert.equal(decl(ov, "#btn-cam", "right"), "calc(10px + var(--hud-chrome-h) + var(--hud-chrome-gap) + var(--sar))", "CAM sits one even gap left of PAUSE");
  assert.doesNotMatch(decl(ov, "#btn-cam", "min-width") + decl(ov, "#btn-cam", "font-size"), /--hud-btn-z/, "CAM's width and label ignore BUTTON SIZE");
  assert.ok(!ov.some((r) => r.decls.has("--tap-btn")), "the BUTTON SIZE > 150 % PAUSE growth is gone");
  // …and fitHud's side cap still budgets the OLD --tap-hud footprint (PAUSE 44 x btn-z, CAM >= 76 x btn-z beside
  // it): a freed band grew the tower into the lifted sector plate at HUD 155 / BUTTON 245 (hud-layout, #5179).
  assert.match(fs.readFileSync(path.join(ROOT, "js/ui/hud-fit.js"), "utf8"), /pauseL = pR && pR\.width \? pR\.right - 44 \* bz : Infinity;[\s\S]{0,400}Math\.max\(76, r\.width\) \* bz/);
  // LEFT-HANDED: #dock-right paints on the left, so it is the dock TYRES hangs from; the fit picks docks by side.
  const hc = css("css/hud.css");
  assert.ok(hc.some((r) => /body\.mirror-controls:not\(\.desktop\) #dock-right/.test(r.selector) && r.decls.get("anchor-name") === "--apex-dock-left"), "mirror re-points the TYRES anchor");
  assert.match(fs.readFileSync(path.join(ROOT, "js/ui/hud.js"), "utf8"), /function pickDocks\(\)[^\n]*mirror-controls/, "hud.js picks the docks by painted side");
  // A TOUCH steer that starts on the radio card or start lights reaches the canvas; ARRANGE HUD still grabs the card.
  assert.equal(decl(hc, "body:not([data-hud-arrange]) :is(#lights, #announce)", "pointer-events"), "none");
  assert.equal(decl(ov, "#hud-restore", "height"), "var(--tap)", "#hud-restore rides the --tap ladder");
  const hudCss = css("css/hud.css");
  assert.equal(decl(hudCss, ":root", "--tap-hud"), "calc(var(--tap) * var(--hud-btn-z))");
  const topZoom = decl(hudCss, ":root", "--hud-btn-z");
  assert.equal(topZoom, "clamp(1, min(var(--hud-z-dock, 99), var(--hud-btn-scale, 1)), 1.5)",
    "the --tap-hud band (what readouts below CAM/PAUSE hang from) shares the effective dock cap");
  assert.doesNotMatch(topZoom, /--hud-(?:scale|z-top|z-bot)\b/,
    "the band must not depend on a HUD readout scale or fitted band");
  // --tap-hud is defined on :root, so test its actual base rung rather than
  // assuming it inherits the larger touch-body --tap. The outer clamp's
  // minimum of 1 above protects this rung even when dock fitting goes below 1.
  const chromeTap = rung(decl(css("css/tokens.css"), ":root", "--tap"), "root chrome --tap");
  assert.ok(chromeTap >= 44, `the --tap-hud band keeps a ${chromeTap}px base, never under 44px`);
});

test("buttons-mode modifier taps ride the hold rung like pedals and steer", () => {
  const ov = css("css/touch-controls.css");
  assert.equal(decl(ov, /body\.steer-buttons:not\(\.desktop\) #grp-taps \.touchbtn/, "width"), "var(--hold)");
  assert.equal(decl(ov, /body\.steer-buttons:not\(\.desktop\) #grp-taps \.touchbtn/, "height"), "var(--hold)");
  assert.equal(decl(ov, /body\.steer-buttons:not\(\.desktop\) #grp-taps/, "padding-bottom"), "calc(var(--gap) * 7 / 6)");
  // OT | BRAKE share a row in buttons mode — the right dock needs a wider
  // column gap than the shared --gap*2/3 or the translucent circles merge.
  // Manual (shifts | taps) and desktop stubs with a lit shift column share the arm.
  const right = ruleFor(ov, /body\.steer-buttons:not\(\.desktop\) #dock-right/, "column-gap");
  assert.ok(right, "buttons-mode right dock column-gap rule exists");
  assert.equal(right.decls.get("column-gap"), "max(var(--r-lg), var(--gap))",
    "buttons-mode right dock keeps ≥--r-lg (14px) between the taps and pedals columns");
  assert.equal(right.decls.get("row-gap"), "calc(var(--gap) * 2 / 3)",
    "buttons-mode right dock keeps the shared row gap when groups wrap");
  assert.match(right.selector, /body\.manual:not\(\.desktop\) #dock-right/,
    "manual shifts|taps get the same column floor so UP/DN clear BOOST/OT/AERO");
});

test("fixed ladder uses 12px --btn-gap so AERO / OT / BOOST do not merge", () => {
  const src = read("css/touch-controls.css");
  assert.match(src, /--btn-gap:\s*12px/, "fixed portrait/desktop ladder clears AERO×OT×BOOST");
  assert.match(src, /body\.desktop \.dock:has\(\.touchbtn:not\(\[hidden\]\)\)/,
    "desktop SurveyHud stubs join the landscape dock flex (not the fixed ladder over chips)");
});

/* ── the dock at 390px tall ──────────────────────────────────────────────── */

test("the tallest dock column fits a 390px landscape phone at HUD SIZE 200 %, and fitHud's cap is wired as the net", () => {
  const ov = css("css/touch-controls.css");
  const tk = css("css/tokens.css");
  const dock = rulesFor(ov, /body:not\(\.desktop\) \.dock/).find((r) => r.decls.has("--tap") && !r.context.some((c) => /max-width/.test(c)));
  const tap = rung(dock.decls.get("--tap"), "--tap"), hold = rung(dock.decls.get("--hold"), "--hold");
  // --gap on a landscape phone is the density switch's 8px, not :root's 12.
  const dense = rulesFor(tk, ":root", { context: /orientation: landscape\) and \(max-height: 560px/ })[0];
  assert.ok(dense, "tokens.css keeps the landscape/max-height density switch");
  const gap = px(dense.decls.get("--gap"), "dense --gap");
  // The dock's own spacing: gap * 2/3 between buttons, gap * 7/6 under held groups.
  assert.equal(decl(ov, /body:not\(\.desktop\) \.dock/, "gap"), "calc(var(--gap) * 2 / 3)");
  const held = ruleFor(ov, /^body:not\(\.desktop\) #grp-pedals,/, "padding-bottom");
  assert.equal(held.decls.get("padding-bottom"), "calc(var(--gap) * 7 / 6)");
  const dockGap = gap * 2 / 3, heldPad = gap * 7 / 6;
  const tapsTilt = 3 * tap + 2 * dockGap;                 // BOOST / OT / AERO, tilt/manual: small tap rung
  const pedals = 2 * hold + dockGap + heldPad;            // BRAKE over GAS, padded up from the edge
  const tallestTilt = Math.max(tapsTilt, pedals);
  const tapsButtons = 3 * hold + 2 * dockGap + heldPad;   // buttons mode: modifiers match hold size
  const tallestButtons = Math.max(tapsButtons, pedals);
  // The bar sits 10px + the home-indicator inset (21px on a notched iPhone) up.
  const hudDock = ruleFor(ov, "#hud-dock", "bottom");
  assert.match(hudDock.decls.get("bottom"), /^calc\(10px \+ var\(--sab\)\)$/);
  const H = 390, SAB = 21;
  for (const scale of [1, 1.5, 2]) {
    const painted = tallestTilt * scale;
    assert.ok(painted + 10 + SAB <= H,
      `tilt/manual HUD SIZE ${scale * 100}%: tallest column ${painted.toFixed(0)}px + ${10 + SAB}px stays inside ${H}px`);
  }
  for (const scale of [1, 1.5]) {
    const painted = tallestButtons * scale;
    assert.ok(painted + 10 + SAB <= H,
      `buttons HUD SIZE ${scale * 100}%: tallest column ${painted.toFixed(0)}px + ${10 + SAB}px stays inside ${H}px`);
  }
  // fitHud's cap: (innerHeight - 3 * FIT_AIR) / intrinsic height, written as --hud-z-dock.
  const hud = read("js/ui/hud.js");
  const air = +(/const FIT_AIR = (\d+)/.exec(hud) || [])[1];
  assert.ok(air > 0, "hud.js declares FIT_AIR");
  assert.equal(dock.decls.get("zoom"), "min(var(--hud-z-dock, 99), max(var(--hud-btn-floor, 1), var(--hud-btn-scale)))",
    "the dock zooms by the capped value, its own BUTTON SIZE slider as fallback — floored at --hud-btn-floor (the zoom at which a tap paints 44px) so a setting never shrinks a target under the HIG minimum");
  // And fitHud compares that cap against the SAME slider — against --hud-scale
  // it would either pin a cap that fits or drop one that does not, the moment a
  // player set the two apart.
  // Against what the dock actually paints at: BUTTON SIZE floored at 1 (the tap
  // floor in css/touch-controls.css), or a cap between BUTTON SIZE and 1 is dropped.
  assert.match(read("js/ui/hud-fit.js"), /set\("--hud-z-dock", capDock, Math\.max\(btnFloor, btnScale\)\)/, "the dock cap is judged against the floored BUTTON SIZE (--hud-btn-floor, the 44px rung)");
  assert.match(read("js/ui/hud-fit.js"), /getPropertyValue\("--hud-btn-scale"\) \|\| mult/,
    "unset controls use a fixed default independent of HUD size");
  const capTilt = (H - 3 * air) / tallestTilt;
  assert.ok(capTilt >= 2, `tilt/manual cap (${capTilt.toFixed(2)}) only bites past 200 % on 390px — the raw slider fits every setting`);
  const capButtons = (H - 3 * air) / tallestButtons;
  assert.ok(capButtons < 2 && capButtons >= 1.5,
    `buttons cap (${capButtons.toFixed(2)}) bites before 200 % — fitHud must shrink the dock at max HUD SIZE`);
  // NOT asserted, recorded: the corner clusters are outside that budget. At
  // 200 % the pedal column's top edge is at y = 390 - 31 - pedals*2 ≈ 23px,
  // level with #pausebtn (8..60) and #minimap (8..~124) — see the header.
});

/* ── zoom-compensated anchors ────────────────────────────────────────────── */

test("every anchor inside a --hud-z zoom divides its safe-area inset by --hud-z", () => {
  const hud = css("css/hud.css");
  const zoomed = hud.filter((r) => r.decls.get("zoom") === "var(--hud-z)");
  assert.ok(zoomed.length >= 2, "hud.css zooms the clusters by --hud-z");
  const tokens = zoomed.flatMap((r) => r.selector.split(",").map((s) => s.trim()));
  assert.ok(tokens.includes(".hud-bottom") && tokens.includes("#minimap"), "the zoom list names the bottom cluster and the map");
  const last = (sel) => sel.trim().split(/\s*[>+~]\s*|\s+/).pop();
  const offenders = [];
  for (const file of ["css/hud.css", "css/touch-controls.css", "css/responsive.css"]) {
    for (const r of css(file)) {
      const hits = r.selector.split(",").map(last).filter((c) => tokens.some((t) => c === t || c.startsWith(t + ":") || c.startsWith(t + "[")));
      if (!hits.length) continue;
      for (const prop of ["top", "right", "bottom", "left"]) {
        const v = r.decls.get(prop);
        if (!v || !/var\(--sa[tlrb]\)/.test(v)) continue;
        if (!/\/ var\(--hud-z\)/.test(v)) offenders.push(`${file} ${r.selector} { ${prop}: ${v} }`);
      }
    }
  }
  assert.deepEqual(offenders, [], "a safe-area inset encodes hardware and must not grow with HUD SIZE");
});

/* ── touch policy across css/ ────────────────────────────────────────────── */

test("every :hover rule in css/ is gated on (hover: hover) — a tap sticks :hover on iOS", () => {
  const ungated = [];
  const coarseHover = [];
  // Physical files only: readCssSource concatenates race-setup into select/menus.
  for (const file of [...CSS_FILES, "bench.html", "controller.html"]) {
    const source = read(file);
    const styles = file.endsWith(".html")
      ? Array.from(source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi), match => match[1]).join("\n")
      : source;
    for (const r of cssRules(styles)) {
      if (!/:hover/.test(r.selector)) continue;
      if (!r.context.some((c) => /hover\s*:\s*hover/.test(c))) ungated.push(`${file} ${r.selector}`);
      else if (!r.context.some((c) => /pointer\s*:\s*fine/.test(c))) {
        coarseHover.push(`${file} ${r.selector}`);
      }
    }
  }
  assert.deepEqual(ungated, [], "wrap it in @media (hover: hover) and (pointer: fine); touch uses :active (css/tokens.css policy)");
  assert.deepEqual(coarseHover, [], "hover styles require a fine pointer");
});

test("career offers, save slots and DELETE carry an ungated :active press paint (#10979)", () => {
  const rules = cssRules(read("css/career.css"));
  const parts = (sel) => sel.split(",").map((s) => s.trim());
  for (const sel of [".co-offer:active", ".cr-record:active", ".cr-slot-main:active", ".cr-slot-del:active", "[data-cr-act]:active"]) {
    const hit = rules.find((r) => parts(r.selector).includes(sel) && !r.context.some((c) => /hover\s*:\s*hover/.test(c)));
    assert.ok(hit, `${sel}: a tap needs press paint outside the (hover: hover) gate`);
    assert.equal(hit.decls.get("border-color"), "var(--red)", `${sel}: paints the red edge like its :hover twin`);
  }
});

test("JS hover-only UI skips touch / (hover: none) so a tap does not latch a tooltip", () => {
  const sheet = read("js/garage/setup-sheet.js");
  assert.match(sheet, /pointerenter[\s\S]{0,220}pointerType === ["']touch["']/,
    "garage part comparison must ignore touch pointerenter");
  assert.match(sheet, /matchMedia\(["']\(hover: hover\) and \(pointer: fine\)["']\)/,
    "garage part comparison must skip when the device cannot hover");
  const sched = read("js/data/schedule.js");
  assert.match(sched, /pointerenter[\s\S]{0,280}matchMedia\(["']\(hover: hover\) and \(pointer: fine\)["']\)/,
    "schedule overflow title must not attach on (hover: none)");
});

test("every scroll container contains its overscroll (no chaining into the page behind)", () => {
  const missing = [];
  for (const file of CSS_FILES) {
    for (const r of css(file)) {
      const ov = ["overflow", "overflow-y", "overflow-x"].map((p) => r.decls.get(p)).filter(Boolean);
      if (!ov.some((v) => /auto|scroll/.test(v))) continue;
      if (![...r.decls.keys()].some((k) => k.startsWith("overscroll-behavior"))) missing.push(`${file} ${r.selector}`);
    }
  }
  assert.deepEqual(missing, [], "declare overscroll-behavior(-x/-y) beside the overflow that scrolls");
});

test("double-tap zoom is refused while menu pinch remains native and driving owns its gestures", () => {
  const html = read("index.html");
  const meta = /<meta name="viewport" content="([^"]+)">/.exec(html);
  assert.ok(meta, "index.html has a viewport meta");
  for (const part of ["width=device-width", "viewport-fit=cover"]) assert.ok(meta[1].includes(part), `viewport meta carries ${part}`);
  // NO ZOOM CAP IN THE META, and that is two decisions taken for one reason.
  // `user-scalable=no` went first: Safari ignored it, Android Chrome honoured
  // it and blocked pinch-zoom for low-vision players (WCAG 1.4.4).
  // `maximum-scale=1` was the same bug and was simply missed — W3C ACT rule
  // b4f0c3 fails any maximum-scale under 2 against that same SC, iOS has
  // ignored it since iOS 10, and Chrome Android honours it unless the player
  // has found the "Force enable zoom" opt-in. Keeping one cap while dropping
  // the other for an a11y reason only ever cost Android users their pinch.
  // Nothing about DRIVING relaxed: #game and .touchbtn stay touch-action:none
  // below; the touchend canceller kills double-tap, while Safari's gesture
  // canceller is scoped to the driving surface so menus still pinch-zoom.
  assert.ok(!meta[1].includes("user-scalable=no"), "viewport meta must not disable user scaling (docs/PLATFORM.md)");
  assert.ok(!/maximum-scale/.test(meta[1]), "viewport meta must not cap zoom at all (W3C ACT b4f0c3 / WCAG 1.4.4)");
  assert.match(html, /function killDriveGesture[\s\S]*closest\("#game,#hud"\)/,
    "iOS pinch GestureEvents are cancelled only for driving");
  assert.match(html, /addEventListener\("gesturestart", killDriveGesture/);
  assert.match(html, /addEventListener\("touchend", function/, "the same-spot second tap is cancelled");
  const tk = css("css/tokens.css");
  assert.equal(decl(tk, "*", "touch-action"), "manipulation", "the reset drops double-tap-to-zoom everywhere");
  assert.equal(decl(tk, "html, body", "touch-action"), "manipulation");
  assert.equal(decl(tk, "html, body", "overscroll-behavior"), "none", "no root rubber-band");
  assert.equal(decl(tk, "#game", "touch-action"), "none", "the canvas owns every gesture while driving");
  assert.equal(decl(css("css/touch-controls.css"), ".touchbtn", "touch-action"), "none");
  assert.equal(decl(css("css/components.css"), ".pane", "touch-action"), "manipulation",
    "menus keep native pan AND refuse double-tap zoom: a pan-y pane let iOS double-tap-zoom it (below)");
});

test("rapid control taps keep their native click while background double taps are guarded", () => {
  const { document } = makeDom();
  let now = 1000;
  const script = read("index.html").match(/<script>([\s\S]*?)<\/script>/)[1];
  vm.runInNewContext(script, { document, Date: { now: () => now } });
  function tap(target, fingers = 0) {
    const event = { type: "touchend", target, touches: Array(fingers).fill({}),
      changedTouches: [{ clientX: 100, clientY: 100 }], defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; } };
    document.dispatchEvent(event); now += 50;
    return event.defaultPrevented;
  }
  const background = document.createElement("div");
  assert.equal(tap(background), false);
  assert.equal(tap(background), true, "background double-tap still cancels zoom");
  for (const tag of ["button", "a", "input", "select", "textarea", "summary", "label", "div"]) {
    const control = document.createElement(tag);
    if (tag === "a") control.setAttribute("href", "#help");
    if (tag === "div") control.setAttribute("role", "button");
    const child = document.createElement("span"); control.appendChild(child);
    assert.equal(tap(child), false, tag + " first activation");
    assert.equal(tap(child), false, tag + " rapid repeat activation");
  }
  assert.equal(tap(background), false, "a control tap resets the background gesture");
  assert.equal(tap(background, 1), false, "another driving finger remains down");
});

test("Safari GestureEvents keep menu pinch zoom and are cancelled on the game and HUD", () => {
  const { document } = makeDom();
  const script = read("index.html").match(/<script>([\s\S]*?)<\/script>/)[1];
  vm.runInNewContext(script, { document, Date });
  const gesture = (type, target) => {
    const event = { type, target, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; } };
    document.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const menu = document.createElement("div"); menu.id = "howtoplay"; document.body.appendChild(menu);
  const game = document.createElement("canvas"); game.id = "game"; document.body.appendChild(game);
  const hud = document.createElement("div"); hud.id = "hud"; document.body.appendChild(hud);
  const hudChild = document.createElement("button"); hud.appendChild(hudChild);
  assert.equal(gesture("gesturestart", menu), false, "Help/settings keep Safari's page pinch default");
  assert.equal(gesture("gesturechange", game), false, "a menu pinch stays native after fingers cross the canvas");
  gesture("gestureend", menu);
  assert.equal(gesture("gesturestart", game), true, "the driving canvas refuses page pinch");
  assert.equal(gesture("gesturechange", menu), true, "a driving pinch stays owned after fingers cross a menu");
  gesture("gestureend", menu);
  assert.equal(gesture("gesturestart", hudChild), true, "HUD descendants refuse page pinch too");
});

test("in-race chrome and the blocker are anchored inside the safe area", () => {
  const ov = css("css/touch-controls.css");
  const bar = ruleFor(ov, "#hud-dock", "left", { context: /orientation: landscape/ });
  assert.ok(bar, "#hud-dock is positioned in landscape");
  assert.match(bar.decls.get("left"), /var\(--sal\)/); assert.match(bar.decls.get("right"), /var\(--sar\)/); assert.match(bar.decls.get("bottom"), /var\(--sab\)/);
  for (const id of ["#pausebtn", "#btn-cam", "#hud-restore"]) {
    // CAM/PAUSE read their top through --hud-chrome-t (#5179), whose every arm carries --sat.
    const top = decl(ov, id, "top") === "var(--hud-chrome-t)" ? ruleFor(ov, /^:is\(#btn-cam, #pausebtn, #campicker\)$/, "--hud-chrome-t").decls.get("--hud-chrome-t") : decl(ov, id, "top");
    for (const arm of top.startsWith("min(") ? top.split("), calc(") : [top]) assert.match(arm, /var\(--sat\)/, `${id} top clears the notch`);
    assert.match(decl(ov, id, "right"), /var\(--sar\)/, `${id} right clears the notch`);
  }
  // The portrait ladder (RACE IN PORTRAIT) anchors on the same insets.
  assert.match(decl(ov, "#btn-throttle", "left"), /var\(--sal\)/); assert.match(decl(ov, "#btn-throttle", "bottom"), /var\(--sab\)/);
  assert.match(decl(ov, "#btn-boost", "right"), /var\(--sar\)/);
  const blocker = decl(css("css/overlays.css"), "#rotate-device", "padding");
  for (const t of ["--safe-t", "--safe-r", "--safe-b", "--safe-l"]) assert.ok(blocker.includes(`var(${t})`), `#rotate-device padding uses ${t}`);
  // The insets themselves are env() reads with a 0px fallback, declared once; Capacitor's
  // injected --safe-area-inset-* wins when present (#11032 G463).
  const tk = css("css/tokens.css");
  for (const [t, side] of [["--sat", "top"], ["--sar", "right"], ["--sab", "bottom"], ["--sal", "left"]]) {
    assert.equal(decl(tk, ":root", t), `var(--safe-area-inset-${side}, env(safe-area-inset-${side}, 0px))`);
  }
  // Title landscape: a centred 30rem #ios-install sat over RACE A FRIEND /
  // SEASON (layout-audit ios-iphone-landscape, 2026-10-06). Park it under
  // the brand column on compact-wide.
  const src = read("css/touch-controls.css");
  assert.match(
    src,
    /body\[data-shape="wide"\]\[data-density="compact"\]\) #ios-install \{[^}]*right:\s*auto/,
    "compact-wide title parks #ios-install under the brand column, not over the doors",
  );
});

test("pedals are squircles, portrait left-hand swaps columns, the race hides the install tip", () => {
  const ov = css("css/touch-controls.css");
  const tokSrc = read("css/tokens.css");
  assert.equal(decl(ov, ".touchbtn.pedal", "border-radius"), "var(--touch-pedal-radius)");
  assert.match(tokSrc, /--touch-pedal-radius:\s*28%/);
  assert.match(tokSrc, /--touch-tablet-btn:\s*96px/);
  assert.match(tokSrc, /--touch-tablet-steer:\s*108px/);
  assert.equal(decl(ov, "body.in-race #ios-install", "display"), "none",
    "the Home Screen tip must not cover GAS or the steer arrows during a race");
  // Position only. A fill on a body-class pedal rule outranks :active.
  const pedals = ruleFor(ov, /body\.mirror-controls\.steer-buttons #btn-throttle/, "left",
    { context: /orientation:\s*portrait/ });
  assert.ok(pedals, "portrait left-hand moves the buttons-mode pedal column");
  assert.equal(pedals.decls.get("left"), "calc(16px + var(--sal))");
  assert.equal(pedals.decls.get("right"), "auto");
  assert.equal(pedals.decls.has("background"), false);
  const steer = ruleFor(ov, /body\.mirror-controls #btn-steer-right/, "right",
    { context: /orientation:\s*portrait/ });
  assert.ok(steer, "the steer pair's right arrow sits on the right edge");
  assert.match(steer.decls.get("right"), /var\(--sar\)/);
  assert.doesNotMatch(steer.decls.get("right"), /var\(--steer\)/,
    "the right arrow is the outer one; the left arrow keeps the inboard slot");
  const tablet = rulesFor(ov, ":root").find((r) => r.decls.get("--btn") === "var(--touch-tablet-btn)"
    && r.context.some((c) => /min-width:\s*744px/.test(c)));
  assert.ok(tablet, "a portrait tablet grows the fixed ladder; phones stay on 76px");
  const clear = ruleFor(ov, "body.steer-buttons .hud-bottom", "bottom",
    { context: /min-width:\s*744px/ });
  assert.ok(clear, "the cluster clearance grows with the tablet pedals");
  assert.match(clear.decls.get("bottom"), /var\(--btn\)/);
  assert.match(clear.decls.get("bottom"), /\/ var\(--hud-z\)/);
  const plate = rulesFor(ov, /#grp-steer/).find((r) => r.decls.has("background")
    && r.context.some((c) => /orientation:\s*landscape/.test(c)));
  assert.ok(plate, "landscape groups the steer arrows with a plate");
  assert.equal(plate.decls.has("padding"), false, "the plate must not widen the dock");
});

test("non-HUD menu hosts pad with the safe-area tokens", () => {
  const overlay = decl(css("css/title.css"), "#overlay", "padding");
  for (const t of ["--safe-t", "--safe-r", "--safe-b", "--safe-l"]) {
    assert.ok(overlay.includes(`var(${t})`), `#overlay padding uses ${t}`);
  }
  const screen = decl(css("css/components.css"), ".screen", "padding");
  for (const t of ["--safe-t", "--safe-r", "--safe-b", "--safe-l"]) {
    assert.ok(screen.includes(`var(${t})`), `.screen padding uses ${t}`);
  }
  const compactBtns = decl(
    css("css/menus.css"),
    /:where\(body\[data-density="compact"\]\) #menu-buttons/,
    "max-height",
  );
  assert.match(
    compactBtns,
    /min\(100%,\s*calc\(100\s*\*\s*var\(--svhz\)\s*-\s*var\(--safe-t\)\s*-\s*var\(--safe-b\)/,
    "compact title column caps to the padded overlay box, not raw svh alone",
  );
  const tk = css("css/tokens.css");
  assert.match(decl(tk, ":root", "--safe-w"), /var\(--safe-l\)/);
  assert.match(decl(tk, ":root", "--safe-h"), /var\(--safe-t\)/);
});

/* ── the tilt prompt and the input.js fixes it must keep ─────────────────── */

const src = (p) => read(p).replace(/^const\b/gm, "var");
function bootInput({ DeviceOrientationEvent, pads, console: con = console, debug = false, elements = {} }) {
  const clock = { t: 0 }, intervals = [], nodes = [];
  const listeners = new Map();
  const on = (type, fn) => { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); };
  const off = (type, fn) => { const l = listeners.get(type); if (!l) return; const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); };
  const sb = {
    Math, console: con, Object, Array, Number, String, JSON, Map, Set, Promise, Date, Error, parseFloat, parseInt, isFinite,
    performance: { now: () => clock.t },
    document: {
      addEventListener: on, removeEventListener: off, getElementById: (id) => elements[id] || null, activeElement: null, readyState: "complete", hidden: false,
      body: { classList: { contains: () => false }, appendChild(node) { nodes.push(node); } }, createElement: () => ({ style: {} }),
    },
    navigator: { getGamepads: () => pads(), maxTouchPoints: 5, userAgent: "node" },
    addEventListener: on, removeEventListener: off,
    matchMedia: () => ({ matches: true, addEventListener() {} }),
    setTimeout: () => 0, clearTimeout() {}, setInterval: fn => { intervals.push(fn); return intervals.length; }, requestAnimationFrame: () => 0,
    screen: { orientation: { type: "landscape-primary", angle: 0, addEventListener: (type, fn) => on("screen.orientation:" + type, fn) } },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { search: debug ? "?inputdebug=1" : "" },
  };
  if (DeviceOrientationEvent) sb.DeviceOrientationEvent = DeviceOrientationEvent;
  sb.window = sb;
  const ctx = vm.createContext(sb);
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/input/tilt-roll.js", "js/input/bindings.js", "js/input/pad-menu.js", "js/input/haptics.js", "js/input/pedal-travel.js", "js/input/hold-buttons.js", "js/input/input.js"]) vm.runInContext(src(f), ctx, { filename: absSrc(f) });
  const Input = vm.runInContext("Input", ctx);
  Input.init({ addEventListener: on }, {});
  const count = (type) => (listeners.get(type) || []).length;
  const fire = (type, e) => { for (const fn of [...(listeners.get(type) || [])]) fn(e); };
  return { Input, count, fire, clock, intervals, nodes, document: sb.document };
}

test("local tilt releases on blur and hide until a fresh reading, preserving its calibrated centre", async () => {
  for (const interruption of ["blur", "visibilitychange"]) {
    const h = bootInput({ DeviceOrientationEvent: {}, pads: () => [] });
    h.Input.setSteerMode("tilt"); await h.Input.requestGyro();
    const roll = (angle, steps = 60) => {
      let steer;
      for (let i = 0; i < steps; i++) {
        h.clock.t += 16; h.fire("deviceorientation", { beta: 0, gamma: angle });
        steer = h.Input.steer(1 / 60);
      }
      return steer;
    };
    roll(10); h.Input.calibrate();
    assert.ok(roll(30) > 0.2);
    if (interruption === "visibilitychange") h.document.hidden = true;
    h.fire(interruption, {}); h.document.hidden = false;
    h.clock.t += 60000;
    for (let i = 0; i < 120; i++) assert.equal(h.Input.steer(1 / 60), 0);
    assert.equal(h.Input.gyroSeen, false); assert.equal(h.Input.tiltActive(), false);
    assert.equal(h.Input.debugState().steerMode, "tilt");
    assert.ok(Math.abs(roll(10, 1)) < 1e-10, "fresh level sample uses the previous calibrated centre");
    assert.ok(roll(30) > 0.2, "fresh leaning input resumes normally");
  }
});

// The two live tilt paths into Input.steer(): this phone's own sensor, and a paired phone's samples.
async function tiltPath(path, opts = {}) {
  const h = bootInput({ DeviceOrientationEvent: {}, pads: () => [], ...opts });
  if (path === "local") { h.Input.setSteerMode("tilt"); await h.Input.requestGyro(); }
  const lean = (deg, steps = 1) => {
    let steer;
    for (let i = 0; i < steps; i++) {
      h.clock.t += 16;
      if (path === "local") h.fire("deviceorientation", { beta: 0, gamma: deg });
      else h.Input.remoteSample({ source: "phone", roll: deg, thr: 0, brk: 0 });
      steer = h.Input.steer(1 / 60);
    }
    return steer;
  };
  return { ...h, lean };
}

test("SMOOTHING filters the first samples of a lean on both live tilt paths, and only delays the settled value", async () => {
  for (const path of ["local", "phone"]) {
    // 4° is small enough that the slew limit never binds, so the filter alone shapes the step.
    const step = async (cutoff) => {
      const { Input, lean } = await tiltPath(path);
      Input.setTiltDeadzone(0); Input.setTiltSmoothing(cutoff);
      lean(0, 5);
      return { first: lean(4), settled: lean(4, 300), full: 4 / Input.maxTilt };
    };
    const smooth = await step(0.3), quick = await step(4);
    assert.ok(smooth.first > 0, `${path}: the first sample already moves the wheel: ${smooth.first}`);
    assert.ok(smooth.first < quick.first * 0.7, `${path}: heavy smoothing answers later: ${smooth.first} vs ${quick.first}`);
    assert.ok(quick.first < quick.full * 0.7, `${path}: light smoothing still filters: ${quick.first} of ${quick.full}`);
    for (const r of [smooth, quick]) assert.ok(Math.abs(r.settled - r.full) < 0.002, `${path}: settles on the lean: ${r.settled}`);
  }
});

test("the TILT curve shapes the steer on both live tilt paths", async () => {
  for (const path of ["local", "phone"]) {
    const { Input, lean } = await tiltPath(path);
    const half = Input.steerToTilt(0.5);
    assert.ok(Math.abs(lean(half, 300) - 0.5) < 0.002, path + ": the default trim is linear");
    Input.setAnalogTrim("tilt", 2);
    const right = lean(half, 5), left = lean(-half, 300);
    assert.ok(Math.abs(right - 0.25) < 0.002, `${path}: trim 2 squares a half lean: ${right}`);
    assert.ok(Math.abs(left + 0.25) < 0.002, `${path}: and keeps its side: ${left}`);
  }
});

test("screen.orientation \"change\" mid-lean restarts the tilt filter, keeps the zero and lets go of a held GAS", async () => {
  const on = {};
  const gas = { id: "btn-throttle", style: {}, dataset: {}, isConnected: true, setAttribute() {}, removeAttribute() {}, getAttribute: () => null,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setPointerCapture() {}, contains: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }),
    addEventListener: (type, fn) => { (on[type] ||= []).push(fn); } };
  const { Input, lean, fire, count } = await tiltPath("local", { elements: { "btn-throttle": gas } });
  lean(10, 5); Input.calibrate();
  const leaning = lean(30, 60);
  assert.ok(leaning > 0.2, "a 20° lean past neutral steers: " + leaning);
  for (const fn of on.pointerdown) fn({ pointerId: 1, pointerType: "touch", isTrusted: true, clientX: 50, clientY: 50, preventDefault() {} });
  assert.equal(Input.throttle(), true, "GAS is held");
  assert.equal(count("orientationchange"), 0, "the window event is only the fallback");
  fire("screen.orientation:change", {});
  assert.equal(Input.throttle(), false, "the dock moves under the thumb, so the hold lets go");
  const after = lean(10);
  assert.ok(Math.abs(after) < 0.02, `the calibrated neutral reads level at once, not eased from ${leaning}: ${after}`);
});

test("a stalled local sensor expires even when invalid events keep arriving, and restarts on a fresh sample", async () => {
  const h = bootInput({ DeviceOrientationEvent: {}, pads: () => [] });
  h.Input.setSteerMode("tilt"); await h.Input.requestGyro();
  h.fire("deviceorientation", { beta: 0, gamma: 10 }); h.Input.calibrate();
  for (let i = 0; i < 60; i++) { h.clock.t += 16; h.fire("deviceorientation", { beta: 0, gamma: 30 }); h.Input.steer(1 / 60); }
  assert.ok(h.Input.steer(1 / 60) > 0.2);
  h.clock.t += 500;
  assert.equal(h.Input.tiltActive(), true, "ordinary sensor delivery gaps retain ownership");
  h.fire("deviceorientation", { beta: null, gamma: null });
  h.clock.t += 600;
  h.fire("deviceorientation", { beta: Infinity, gamma: 0 });
  assert.equal(h.Input.gyroSeen, false);
  assert.equal(h.Input.steer(1 / 60), 0);
  h.fire("deviceorientation", { beta: 0, gamma: 10 });
  assert.equal(h.Input.tiltActive(), true);
  assert.ok(Math.abs(h.Input.steer(1 / 60)) < 1e-10, "the filter does not retain the stale lean");
});

test("obsolete gyro permission outcomes cannot reattach a sensor or mutate a newer attempt", async () => {
  for (const outcome of ["granted", "denied", "reject"]) {
    const pending = [];
    const h = bootInput({ DeviceOrientationEvent: { requestPermission: () => new Promise((resolve, reject) => pending.push({ resolve, reject })) }, pads: () => [] });
    h.Input.setSteerMode("tilt");
    const first = h.Input.requestGyro(), id = h.Input.gyroRequestId();
    h.Input.setSteerMode("touch");
    assert.notEqual(h.Input.gyroRequestId(), id);
    if (outcome === "reject") pending[0].reject(new Error("NotAllowedError")); else pending[0].resolve(outcome);
    assert.equal(await first, false);
    assert.equal(h.count("deviceorientation"), 0);
    assert.equal(h.Input.gyroDenied, false, "the obsolete refusal does not relabel a newer choice");
    assert.equal(h.Input.debugState().steerMode, "touch");
    h.Input.setSteerMode("tilt");
    const second = h.Input.requestGyro(), secondId = h.Input.gyroRequestId();
    const third = h.Input.requestGyro();
    assert.notEqual(h.Input.gyroRequestId(), secondId);
    pending[2].resolve("granted"); assert.equal(await third, true);
    pending[1].resolve("denied"); assert.equal(await second, false);
    assert.equal(h.count("deviceorientation"), 1);
    assert.equal(h.Input.gyroDenied, false);
  }
});

test("requestGyro: a grant clears an earlier refusal, and leaving tilt detaches the sensor", async () => {
  let answer = () => Promise.reject(new Error("NotAllowedError: requires a user gesture"));
  const h = bootInput({ DeviceOrientationEvent: { requestPermission: () => answer() }, pads: () => [] });
  h.Input.setSteerMode("tilt");
  // A request outside a user gesture (a synthesised gamepad .click()) rejects.
  assert.equal(await h.Input.requestGyro(), false);
  assert.equal(h.Input.gyroDenied, true, "a rejection is recorded so game.js can fall back to BUTTONS");
  assert.equal(h.count("deviceorientation"), 0, "nothing attached on refusal");
  // The next request comes from a real tap on STEER and is granted.
  answer = () => Promise.resolve("granted");
  assert.equal(await h.Input.requestGyro(), true);
  assert.equal(h.Input.gyroDenied, false, "the grant must clear the stale refusal, or STEER keeps reading (NO GYRO)");
  assert.equal(h.count("deviceorientation"), 1, "the sensor is attached once");
  assert.equal(await h.Input.requestGyro(), true);
  assert.equal(h.count("deviceorientation"), 1, "attach is idempotent");
  // 2026-09-01 gyro-detach fix: leaving tilt stops the sensor stream.
  h.Input.setSteerMode("buttons");
  assert.equal(h.count("deviceorientation"), 0, "buttons mode detaches the deviceorientation listener");
  assert.equal(h.Input.gyroSeen, false, "and forgets the last reading");
  h.Input.setSteerMode("tilt");
  assert.equal(h.count("deviceorientation"), 0, "re-entering tilt does not attach by itself — the prompt is game.js's gesture-bound job");
  assert.equal(await h.Input.requestGyro(), true);
  assert.equal(h.count("deviceorientation"), 1, "…and the next prompt re-attaches");
});

test("requestGyro: an explicit iOS \"denied\" is a refusal with nothing attached", async () => {
  const h = bootInput({ DeviceOrientationEvent: { requestPermission: () => Promise.resolve("denied") }, pads: () => [] });
  h.Input.setSteerMode("tilt");
  assert.equal(await h.Input.requestGyro(), false);
  assert.equal(h.Input.gyroDenied, true);
  assert.equal(h.count("deviceorientation"), 0);
});

test("requestGyro without the iOS permission API attaches straight away; without the sensor it refuses", async () => {
  const h = bootInput({ DeviceOrientationEvent: {}, pads: () => [] });
  h.Input.setSteerMode("tilt");
  assert.equal(await h.Input.requestGyro(), true);
  assert.equal(h.Input.gyroDenied, false);
  assert.equal(h.count("deviceorientation"), 1);
  const none = bootInput({ pads: () => [] });
  assert.equal(await none.Input.requestGyro(), false);
  assert.equal(none.Input.gyroDenied, true, "no DeviceOrientationEvent at all is a refusal");
});

test("gamepaddisconnected re-reads the live list: a second pad keeps the pad path connected", () => {
  const padA = { index: 0, connected: true, id: "A", axes: [0, 0, 0, 0], buttons: [] };
  const padB = { index: 1, connected: true, id: "B", axes: [0, 0, 0, 0], buttons: [] };
  let live = [padA, padB];
  const h = bootInput({ DeviceOrientationEvent: {}, pads: () => live });
  h.fire("gamepadconnected", { gamepad: padA });
  assert.equal(h.Input.padConnected, true);
  live = [null, padB];
  h.fire("gamepaddisconnected", { gamepad: padA });
  assert.equal(h.Input.padConnected, true, "pad B is still there — the 2026-09-01 disconnect fix");
  live = [];
  h.fire("gamepaddisconnected", { gamepad: padB });
  assert.equal(h.Input.padConnected, false, "the last pad leaving disconnects");
});

test("physical pad loss pauses only when the last driving pad disconnects", () => {
  for (const [scenario, expected] of [
    ["driver with idle spare", 1], ["driver without spare", 1], ["idle spare", 0],
    ["keyboard coast", 0], ["keyboard takes over", 0], ["phone coast", 0], ["touch coast", 0], ["spare driving", 0],
    ["driver with idle phone", 1],
    ["phone steers over the driving pad", 1],
    ["driver after snapshot gap", 1],
  ]) {
    const pad = index => ({
      index, connected: true, mapping: "standard", id: String(index), axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
    });
    const press = (p, index, down = true) => { p.buttons[index] = { pressed: down, value: +down }; };
    const driver = pad(0), spare = pad(1);
    let live = [driver, spare], losses = 0;
    if (["driver without spare", "keyboard coast", "keyboard takes over", "phone coast", "touch coast", "driver with idle phone", "phone steers over the driving pad"].includes(scenario)) live = [driver];
    const h = bootInput({ pads: () => live });
    h.Input.init(null, { onPadLost() { losses++; } });
    h.clock.t = 10;
    h.fire("gamepadconnected", { gamepad: driver });
    h.Input.poll();
    if (scenario !== "keyboard coast") {
      h.clock.t = 20;
      press(driver, 7);
      h.Input.poll();
      assert.equal(h.Input.throttleLevel(), 1, scenario);
    }
    let lost = driver;
    if (scenario === "keyboard coast" || scenario === "keyboard takes over") {
      press(driver, 7, false);
      h.Input.poll();
      const key = { code: "ArrowUp", key: "ArrowUp", isTrusted: true, preventDefault() {} };
      h.fire("keydown", key);
      assert.equal(h.Input.throttleLevel(), 1);
      h.fire("keyup", key);
    } else if (scenario === "phone coast") {
      press(driver, 7, false);
      h.Input.poll();
      h.Input.remoteSample({ source: "phone", steer: 0.6, thr: 1 });
      assert.equal(h.Input.throttleLevel(), 1);
      h.Input.remoteSample({ source: "phone", steer: 0, thr: 0 });
    } else if (scenario === "driver with idle phone") {
      h.Input.remoteSample({ source: "phone", steer: 0, thr: 0 });
    } else if (scenario === "phone steers over the driving pad") {
      driver.axes[0] = -1;
      h.Input.poll();
      assert.equal(h.Input.steer(1 / 60), -1);
      h.Input.remoteSample({ source: "phone", steer: 1 });
      assert.equal(h.Input.steer(1 / 60), 1, "an engaged phone steers over the deflected pad");
      h.Input.remoteSample({ source: "phone", steer: 0 });
      assert.equal(h.Input.steer(1 / 60), -1, "a centered phone stick leaves the pad in charge");
    } else if (scenario === "touch coast") {
      press(driver, 7, false);
      h.Input.setSteerMode("touch");
      const finger = { identifier: 1, clientX: 50, clientY: 50 };
      const event = { changedTouches: [finger], touches: [finger], preventDefault() {}, isTrusted: true };
      h.fire("touchstart", event);
      h.fire("touchend", { ...event, touches: [] });
      assert.equal(h.Input.activeInputSource(), "touch");
    } else if (scenario === "spare driving") {
      h.clock.t = 30;
      press(driver, 7, false);
      press(spare, 7);
      h.Input.poll();
      assert.equal(h.Input.throttleLevel(), 1);
    } else if (scenario === "idle spare") {
      lost = spare;
    } else if (scenario === "driver after snapshot gap") {
      live = [];
      h.Input.poll();
      assert.equal(losses, 0, "a missing snapshot alone does not pause");
      live = [null, spare];
    }
    live[lost.index] = null;
    h.fire("gamepaddisconnected", { gamepad: lost });
    assert.equal(losses, expected, scenario);
    assert.equal(h.Input.throttleLevel(), ["spare driving", "idle spare"].includes(scenario) ? 1 : 0, scenario);
    if (["driver with idle spare", "driver after snapshot gap"].includes(scenario)) {
      // RECOVER (button 10), not CAM: CAM's press waits for its release since #6271.
      press(spare, 10);
      h.Input.poll();
      assert.equal(h.Input.consumeRecover(), false, "the replacement's held action is not a new press");
      press(spare, 10, false); h.Input.poll();
      press(spare, 10); h.Input.poll();
      assert.equal(h.Input.consumeRecover(), true, "a fresh replacement press still works");
      assert.equal(losses, 1);
    }
  }
});

test("requestGyro: only a RESOLVED refusal (or no sensor API) is hard-denied; a rejected call is transient", async () => {
  // 2026-09-02 bug hunt. iOS rejects requestPermission() for lack of user
  // activation — a gamepad A press synthesised as .click() on RACE! — with the
  // same outward shape as the player tapping "Don't Allow". `gyroDenied`
  // latches on both (the label's job); game.js's enableTilt() must persist
  // steerMode="buttons" only on the hard flag, or a pad player who never saw a
  // permission sheet ends up on BUTTONS for every later session.
  let answer = () => Promise.reject(new Error("NotAllowedError: requires a user gesture"));
  const h = bootInput({ DeviceOrientationEvent: { requestPermission: () => answer() }, pads: () => [] });
  h.Input.setSteerMode("tilt");
  assert.equal(await h.Input.requestGyro(), false);
  assert.equal(h.Input.gyroDenied, true, "the label still reads (NO GYRO)");
  assert.equal(h.Input.gyroHardDenied, false,
    "a rejection outside a user gesture is not the player's answer — nothing to persist");
  answer = () => Promise.resolve("denied");
  assert.equal(await h.Input.requestGyro(), false);
  assert.equal(h.Input.gyroHardDenied, true, "a resolved \"denied\" is the player's answer");
  answer = () => Promise.resolve("granted");
  assert.equal(await h.Input.requestGyro(), true);
  assert.equal(h.Input.gyroHardDenied, false, "a grant clears the hard flag");
  assert.equal(h.Input.gyroDenied, false);
  const none = bootInput({ pads: () => [] });
  assert.equal(await none.Input.requestGyro(), false);
  assert.equal(none.Input.gyroHardDenied, true, "no DeviceOrientationEvent at all is as final as a denial");
});

test("a gamepad without the standard mapping is logged once, and never remapped", () => {
  const warns = [];
  const con = { log() {}, info() {}, debug() {}, error() {}, warn: (m) => warns.push(String(m)) };
  const pad = { connected: true, id: "generic", mapping: "", axes: [0], buttons: new Array(17).fill(0) };
  const h = bootInput({ DeviceOrientationEvent: {}, pads: () => [pad], console: con });
  for (let i = 0; i < 200; i++) h.Input.poll();   // past the ~1 s recovery re-probe throttle
  assert.equal(h.Input.padConnected, true, "precondition: the pad is read");
  const hits = warns.filter((m) => /mapping/.test(m));
  assert.equal(hits.length, 1, `one warning for a non-standard mapping, got ${hits.length}: ${warns.join(" | ")}`);
  assert.match(hits[0], /"" is not "standard"/);
  const std = { connected: true, id: "xbox", mapping: "standard", axes: [0], buttons: new Array(17).fill(0) };
  const warns2 = [];
  const h2 = bootInput({ DeviceOrientationEvent: {}, pads: () => [std], console: { ...con, warn: (m) => warns2.push(String(m)) } });
  for (let i = 0; i < 200; i++) h2.Input.poll();
  assert.equal(warns2.filter((m) => /mapping/.test(m)).length, 0, "a standard pad is silent");
});

test("HUD: OFF on touch hides the readouts but keeps the driving controls (hunt3 7-F2)", () => {
  // pm-hidehud resumes the race. `body.hud-hidden #hud` / `.touchbtn` took the
  // whole dock with it, so a phone resumed on auto-gas with no BRAKE.
  const DRIVE = /(^|\s)(#hud|#hud-dock|\.dock|\.dock-grp|\.touchbtn|#btn-(?!cam$)[\w-]+|#grp-[\w-]+|#pausebtn)$/;
  const offending = [];
  let readoutsHidden = false;
  for (const file of CSS_FILES) {
    for (const r of css(file)) {
      if (!/^none\b/.test(String(r.decls.get("display") || ""))) continue;
      for (const part of r.selector.split(",").map((s) => s.trim())) {
        if (!/body\.hud-hidden\b/.test(part) || /\.desktop\b/.test(part)) continue;
        if (DRIVE.test(part)) offending.push(file + ": " + part);
        if (/#hud > :not\(#hud-dock\)$/.test(part)) readoutsHidden = true;
      }
    }
  }
  assert.deepEqual(offending, [], "no non-.desktop body.hud-hidden rule hides the touch dock, its buttons or PAUSE");
  assert.ok(readoutsHidden, "the readouts still go: every #hud child but the dock");
});

test("final pad disconnect neutralizes free look immediately and through recovery probes", () => {
  const pad = { index: 0, connected: true, mapping: "standard", id: "pad", axes: [0, 0, .8, -.7], buttons: [] };
  let live = [pad]; const h = bootInput({ pads: () => live });
  h.fire("gamepadconnected", { gamepad: pad }); h.Input.poll();
  assert.ok(Math.abs(h.Input.lookStick().x) > .5);
  live = []; h.fire("gamepaddisconnected", { gamepad: pad });
  assert.equal(h.Input.lookStick().x, 0); assert.equal(h.Input.lookStick().y, 0);
  for (let i = 0; i < 120; i++) h.Input.poll();
  assert.equal(h.Input.lookStick().x, 0); assert.equal(h.Input.lookStick().y, 0);
});

test("opt-in input debug readout names live and stale remote pedal ownership", () => {
  const h = bootInput({ pads: () => [], debug: true });
  h.clock.t = 1; h.Input.remoteSample({ steer: .6, thr: .8, brk: .4 });
  const overlay = h.nodes.find(node => node.id === "input-debug"); assert.ok(overlay);
  for (const fn of h.intervals) fn();
  assert.match(overlay.textContent, /remote:0.8/); assert.match(overlay.textContent, /remote:0.4/);
  assert.match(overlay.textContent, /remote:live age:0ms steer:remote/);
  h.clock.t = 10001; for (const fn of h.intervals) fn();
  assert.match(overlay.textContent, /remote:stale age:10000ms steer:local/);
  assert.doesNotMatch(overlay.textContent, /remote:0.[48]/);
});

test("an empty pad poll clears free look without requiring a disconnect event", () => {
  const pad = { index: 0, connected: true, mapping: "standard", id: "pad", axes: [0, 0, .8, 0], buttons: [] };
  let live = [pad]; const h = bootInput({ pads: () => live });
  h.fire("gamepadconnected", { gamepad: pad }); h.Input.poll();
  assert.ok(h.Input.lookStick().x > .5); live = []; h.Input.poll();
  assert.equal(h.Input.lookStick().x, 0);
});

test("a spare pad disconnect preserves held action edge baselines", () => {
  // RECOVER (button 10), not CAM: CAM's press waits for its release since #6271.
  const pad = { index: 0, connected: true, mapping: "standard", id: "active", axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: i === 10, value: i === 10 ? 1 : 0 })) };
  const spare = { index: 1, connected: true, mapping: "standard", id: "spare", axes: [0, 0, 0, 0], buttons: [] };
  let live = [pad, spare]; const h = bootInput({ pads: () => live });
  h.fire("gamepadconnected", { gamepad: pad }); h.Input.poll();
  assert.equal(h.Input.consumeRecover(), true);
  live = [pad]; h.fire("gamepaddisconnected", { gamepad: spare }); h.Input.poll();
  assert.equal(h.Input.consumeRecover(), false);
});

/* ── touch-control LABEL floor (GAS/BRAKE/BOOST/OT/PAUSE/CAM) ───────────────
 * fitHud writes --hud-z-dock (js/ui/hud.js, not touched here). The dock then
 * `zoom`s, so an authored --fs-micro (14px) paints at 9.7px on a 390px-tall
 * landscape phone at HUD 150% (css/touch-controls.css, 2026-10-14). The floor
 * is a font-size max() that divides 11 CSS px (Apple's 11 pt text minimum,
 * #4258; was 10) by that zoom — width/height stay on --tap/--hold, so hit
 * areas do not grow. */
const LABEL_FLOOR_PX = 11;

function paintedLabelPx(authoredPx, dockZoom) {
  const z = Math.max(0.4, +dockZoom || 1);
  return Math.max(authoredPx, LABEL_FLOOR_PX / z) * z;
}

test("dock touch labels keep an 11 CSS-px painted floor under --hud-z-dock", () => {
  const ov = css("css/touch-controls.css");
  const tk = css("css/tokens.css");
  const land = { context: /orientation:\s*landscape/ };
  assert.equal(decl(tk, ":root", "--touch-label-floor"), "11px",
    "--touch-label-floor is the 11 CSS-px painted minimum");

  const dock = ruleFor(ov, /body:not\(\.desktop\) \.dock/, "zoom", land);
  assert.ok(dock, "landscape dock publishes zoom");
  assert.equal(dock.decls.get("--touch-label-z"),
    "min(var(--hud-z-dock, 99), max(var(--hud-btn-floor, 1), var(--hud-btn-scale)))",
    "the label-z token tracks the dock's own zoom (capped or slider)");

  const tapFont = decl(ov, /body:not\(\.desktop\) \.dock \.touchbtn/, "font-size", land);
  assert.match(String(tapFont), /max\(/, "tap labels clamp with max()");
  assert.match(String(tapFont), /var\(--touch-label-floor\)/, "tap labels consume the label floor");
  assert.match(String(tapFont), /var\(--touch-label-z/, "tap labels divide the floor by dock zoom");
  assert.doesNotMatch(String(tapFont), /\bwidth\b|\bheight\b/, "the font rule does not restyle hit boxes");

  assert.equal(decl(ov, ".dock :is(#btn-boost, #btn-ot)", "--touch-label-floor", land),
    "calc(12px / var(--control-scale, 1))", "Boost and OT compensate for per-button zoom before dock zoom");

  const holdFont = decl(ov, /body:not\(\.desktop\) \.dock \.pedal/, "font-size", land);
  assert.match(String(holdFont), /max\(/);
  assert.match(String(holdFont), /var\(--touch-label-floor\)/);
  assert.match(String(holdFont), /var\(--touch-label-z/);

  const shiftFont = decl(ov, /^body:not\(\.desktop\) \.dock \.shiftbtn, body\.desktop \.dock \.shiftbtn$/, "font-size", land);
  assert.match(String(shiftFont), /max\(15px/);
  assert.match(String(shiftFont), /var\(--touch-label-floor\)/);

  const pauseFont = decl(ov, "#pausebtn", "font-size");
  assert.match(String(pauseFont), /var\(--touch-label-floor\)/, "PAUSE keeps the same label floor");
  const camFont = decl(ov, "#btn-cam", "font-size");
  assert.match(String(camFont), /var\(--touch-label-floor\)/, "CAM keeps the same label floor");

  // The 9.7px case: authored 14px × dock zoom 0.69. Without the floor that
  // paints 9.66; with it, 11. Width/height stay on --tap/--hold (not asserted
  // as a computed box here — the selectors above never mention them).
  assert.ok(paintedLabelPx(14, 0.69) >= LABEL_FLOOR_PX - 1e-9, "14px @ 0.69 zoom paints ≥ the floor");
  assert.ok(paintedLabelPx(14, 0.69) <= LABEL_FLOOR_PX + 1e-9, "the floor lifts a sub-floor label exactly to the floor, no further");
  assert.ok(paintedLabelPx(18, 1) === 18, "a label that already clears the floor keeps its authored size");
  for (const z of [0.4, 0.5, 0.69, 0.82, 1, 1.25, 1.5]) {
    for (const authored of [11, 14, 15, 18]) {
      assert.ok(paintedLabelPx(authored, z) + 1e-9 >= LABEL_FLOOR_PX,
        `${authored}px × zoom ${z} must paint ≥ ${LABEL_FLOOR_PX} (got ${paintedLabelPx(authored, z)})`);
    }
  }

  // Hit-area tokens stay size tokens — the floor must not leak into --tap/--hold.
  const tap = dock.decls.get("--tap");
  const hold = dock.decls.get("--hold");
  assert.match(String(tap), /^max\(54px/);
  assert.match(String(hold), /^max\(72px/);
  assert.doesNotMatch(String(tap), /touch-label-floor/);
  assert.doesNotMatch(String(hold), /touch-label-floor/);
});

/* ---- batch #5410 (phone sizes: HUD controls and sheet text): the rules a node VM can see. Live geometry is the
   hud-layout / ui-scale / profile-survey shards and tools/ui/bryce-paint.mjs. ---- */
const PAINTED_16 = "max(16px, calc(16px / var(--sheet-scale, var(--ui-scale, 1))))";

test("#5236: every typeable field's iOS focus floor is 16 PAINTED px, and no bare 16px floor is left at the eight sites", () => {
  const sites = [
    ["css/editor.css", ".td-input"],
    ["css/race-setup.css", null], ["css/overlays.css", "#vsfriend .vs-code:not([readonly])"],
    ["css/appearance-studio.css", null], ["css/carsetup.css", ".cs-liv-ed-name"], ["css/garage-experience.css", null],
    ["css/tuner.css", "#as-sp-id, #sp-search, #sp-playlist2, #sp-device2"], ["css/select.css", null],
  ];
  for (const [file, sel] of sites) {
    const css = read(file);
    assert.ok(css.includes("font-size: " + PAINTED_16), `${file}: the painted floor`);
    if (sel) assert.equal(decl(cssRules(css), sel, "font-size"), PAINTED_16, `${file} ${sel}`);
  }
  // Painted px at the UI SIZE rungs a phone reaches (70 today, 61 and 50 once #5452 lowers the floor) and above.
  for (const ui of [0.5, 0.61, 0.7, 1, 1.09, 1.5]) {
    const own = Math.max(16, 16 / ui);
    assert.ok(own * ui >= 16 - 1e-9, `UI ${ui}: ${own * ui} painted`);
  }
});

test("#5215: sheet titles and foot buttons floor on the TEXT SIZE ladder, never a fixed px", () => {
  const rules = cssRules(read("css/components.css"));
  // A menu region can scale the fluid size and cap. Its floor still comes
  // from the player's text ladder. An unset region keeps all three defaults.
  for (const [selector, floor, preferred, cap] of [
    [".sheet-head h2", "--fs-2", 3.6, 24],
    ['.sheet[data-density="compact"] .sheet-head h2', "--fs-micro", 3, 18],
    [".sheet-foot .bigbtn", "--fs-micro", 3.6, 20],
  ]) {
    const font = decl(rules, selector, "font-size");
    assert.equal(font, `clamp(var(${floor}), calc(${preferred} * var(--vhz) * var(--arrange-text-size, 1)), calc(${cap}px * var(--arrange-text-size, 1)))`);
  }
  // The default rung keeps today's 15 / 14 px floors (no change for a player on TEXT SIZE default).
  const tokens = read("css/tokens.css");
  assert.match(tokens, /--fs-micro: 14px;/); assert.match(tokens, /--fs-2: 15px;/);
});

test("#5215: on a short landscape window a lone foot button takes the head's row and the body gets the foot's row", () => {
  const css = read("css/components.css");
  const at = css.indexOf("@media (orientation: landscape) and (max-height: 500px) {\n  .sheet:where(:not(#cr-inner)):has(> .sheet-foot > :is(button, a):not([hidden]):where(");
  assert.ok(at > 0, "the short-window block exists");
  const block = css.slice(at, css.indexOf("/* ---------- pane: a scroll region", at));
  assert.match(block, /grid-template-columns: minmax\(0, 1fr\) auto; grid-template-rows: auto minmax\(0, 1fr\);/);
  assert.match(block, /> \.sheet-head \{ grid-column: 1; grid-row: 1; \}/);
  assert.match(block, /> \.sheet-body \{\s*grid-column: 1 \/ -1; grid-row: 2;/);
  assert.match(block, /> \.sheet-foot \{\s*grid-column: 2; grid-row: 1;/);
  assert.match(block, /:not\(:has\(> :nth-child\(4 of :not\(nav\)\)\)\)/, "only a plain head / body / foot sheet");
});

test("#5215: a short editor workspace drops the auto-save note so the slider rows keep two rows", () => {
  assert.equal(decl(cssRules(read("css/tuner.css")), '.editor-workspace[data-density="compact"] .ew-note', "display"), "none");
});

test("#5256: UI SIZE writes the number on `input` and applies the zoom on `change` (release)", () => {
  const src = read("js/ui/scale.js");
  const at = src.indexOf('const uiEl = $("pm-uiscale");');
  const body = src.slice(at, src.indexOf('const hudEl = $("pm-hudscale");', at));
  assert.match(body, /uiEl\.onchange = \(e\) => \{ store\.set\("uiScale"/);
  assert.doesNotMatch(body.match(/uiEl\.oninput = [^\n]*/)[0], /store\.set|applyUiScale/, "input never stores or zooms");
});

test("#5256: the HUD SIZE help says the MIRROR keeps its own size (ARRANGE HUD)", () => {
  const html = read("index.html");
  const at = html.indexOf('id="pm-hudscale"');
  assert.match(html.slice(at, at + 600), /MIRROR keeps its own size: set it in ARRANGE HUD\./);
});

test("#5237: a rotation resets the fit's retry budget, at the flip and after the settle window", () => {
  const src = read("js/ui/hud.js");
  const at = src.indexOf("const _rotMq");
  assert.ok(at > 0);
  const block = src.slice(at, src.indexOf("});", at) + 3).replace(/^const /, "var ").replace(", refitRot =", "; var refitRot =");
  // Run the listener against a fake matchMedia and timer; it must zero the retry count and drop the fit key twice.
  let fire = null; const timers = [];
  const ctx = { window: { matchMedia: () => ({ addEventListener: (t, fn) => { if (t === "change") fire = fn; } }) },
    setTimeout: (fn, ms) => timers.push([fn, ms]), VP_SETTLE_MS: 2000,
    _fitRetry: 31, _fitKey: "k", _fitWait: 20, _fitPending: false, G: { paused: false, state: "race" }, fits: 0 };
  ctx.updateHud = (force) => { assert.equal(force, true, "a forced refresh"); if (++ctx.fits >= 2) ctx._fitPending = false; };
  vm.createContext(ctx);
  vm.runInContext(block, ctx, { filename: absSrc("js/ui/hud.js") });
  assert.equal(typeof fire, "function", "listens for the orientation flip");
  fire();
  assert.deepEqual([ctx._fitRetry, ctx._fitKey, ctx._fitWait, ctx._fitPending], [0, "", 0, true], "refits at the flip");
  assert.equal(timers.length, 1); assert.equal(timers[0][1], 2000);
  ctx._fitRetry = 31; ctx._fitKey = "k2"; timers[0][0]();
  assert.deepEqual([ctx._fitRetry, ctx._fitKey], [0, ""], "and again once the viewport settles");
  assert.equal(ctx.fits, 0, "a running race leaves the fit to its own HUD tick");
});

test("#5237: a PAUSED race fits at the rotation itself: game.js parks the loop before updateHud", () => {
  // js/game.js's paused branch returns before its updateHud call (measured in the page: no cap for 6 s while paused).
  const src = read("js/ui/hud.js"), at = src.indexOf("const _rotMq");
  const block = src.slice(at, src.indexOf("});", at) + 3).replace(/^const /, "var ").replace(", refitRot =", "; var refitRot =");
  let fire = null; const timers = [];
  const ctx = { window: { matchMedia: () => ({ addEventListener: (t, fn) => { if (t === "change") fire = fn; } }) },
    setTimeout: (fn, ms) => timers.push([fn, ms]), VP_SETTLE_MS: 2000, _fitRetry: 31, _fitKey: "k", _fitWait: 20,
    _fitPending: false, G: { paused: false, state: "race" }, fits: 0 };
  // Each forced refresh is one fit; the paint pass asks for one more pass, then settles.
  ctx.updateHud = () => { ctx.fits++; ctx._fitPending = ctx.fits % 2 === 1; };
  vm.createContext(ctx);
  vm.runInContext(block, ctx, { filename: absSrc("js/ui/hud.js") });
  fire();   // the flip lands before the rotation pause opens
  assert.equal(ctx.fits, 0);
  ctx.G.paused = true; timers[0][0]();   // the settle, with the pause card up
  assert.equal(ctx.fits, 2, "the settle runs the fit until it stops asking, before RESUME");
  assert.equal(ctx._fitPending, false);
  ctx.updateHud = () => { ctx.fits++; ctx._fitPending = true; };   // a fit that never settles is bounded
  ctx.fits = 0; fire(); assert.equal(ctx.fits, 4);
  ctx.G.state = "results"; ctx.fits = 0; fire(); assert.equal(ctx.fits, 0, "only a race or countdown fits the race HUD");
});

test("#5256 (Bryce 2026-11-11, option A): in landscape touch the top band's anchor is pinned at 1.5, not BUTTON SIZE", () => {
  const css = read("css/hud.css");
  assert.equal(decl(cssRules(css), ":root", "--tap-root"), "var(--tap)", ":root's own 44 px rung, resolved on :root");
  const landscape = { context: /^@media \(orientation: landscape\)$/ };
  const rules = cssRules(css);
  assert.deepEqual([decl(rules, "body:not(.desktop)", "--hud-btn-z", landscape), decl(rules, "body:not(.desktop)", "--tap-hud", landscape)],
    ["1.5", "calc(var(--tap-root) * 1.5)"], "the landscape touch pin: the band is 66 px whatever BUTTON SIZE says");
  // fitHud's side cap reserves the REAL 44 px pair there (bz 1): the pinned plate is capRow's to clear, and reserving the
  // 1.5 footprint shrank the band to 0.81 at BUTTON 237 (hud-layout "moved sector plate", run 43004647712). Independent
  // of BUTTON SIZE either way: measured 1.12 at 100 / 175 / 237 % on 852x393, HUD 122. In the page, ui-scale.spec.js's
  // BUTTON SIZE row holds #hud-box-pos still (tests/data/control-registry.json, #5256 D).
});

/* ── mutation pins (read-only hunt tip 46c86e30c1): UI_PHONE_MIN via sizeRow; THUMB popups.btn ── */

function loadUiScale() {
  const sb = { window: {}, document: {} };
  vm.runInNewContext(read("js/ui/scale.js") + "\nthis.UiScale = UiScale;", sb, { filename: absSrc("js/ui/scale.js") });
  return sb.UiScale;
}

test("phone UI SIZE floor via sizeRow is 50 (#5452 / UI_PHONE_MIN)", () => {
  // Observable through UiScale.sizeRow(..., phone=true), not a source-text pin.
  // Mutating UI_PHONE_MIN 50 → 70 survived phone-touch before this assertion.
  const { sizeRow } = loadUiScale();
  const lim = { min: 40, max: 200, step: 0.25 };
  const ph = sizeRow("uiScale", 40, lim, null, 0, true);
  assert.deepEqual([ph.min, ph.value, ph.label], [50, 50, "50%"],
    "a wish under the phone floor paints 50 %");
  assert.equal(sizeRow("uiScale", 61, lim, null, 0, true).value, 61, "a stored 61 % is kept");
  assert.equal(sizeRow("uiScale", 40, lim, null, 0, false).min, 40, "desktop keeps the 40 % lim");
});

test("roomy-desktop UI SIZE label is a whole percent one step from base 115 (#14955)", () => {
  const { sizeRow } = loadUiScale();
  const lim = { min: 40, max: 200, step: 0.25 };
  const row = sizeRow("uiScale", 115.25, lim, null, 0, false, 115);
  assert.equal(row.label, "100%", "one 0.25 step above the 115 default reads a whole percent, not 100.22%");
  assert.match(row.label, /^\d+%$/, "no fractional percent in the label");
});

function loadLayoutPresets() {
  // Minimal owners so LayoutPresets.PRESETS / apply() resolve against the real registries.
  const dom = makeDom();
  const mk = (tag, id, parent) => { const e = dom.makeElement(tag, id); (parent || dom.body).appendChild(e); return e; };
  for (const id of ["pausemenu", "datahub", "race-settings", "standings", "trackdesigner"]) mk("dialog", id).hidden = true;
  for (const id of ["select", "career", "carsetup", "overlay"]) mk("div", id).hidden = true;
  const settings = mk("dialog", "pmsettings");
  const panel = mk("section", "pm-panel-appearance", settings);
  mk("p", "pm-appearance-help", panel).className = "adv-help";
  mk("div", "appearance-studio", panel);
  const pause = mk("details", "pm-pausemenu", panel);
  mk("summary", "pm-pausemenu-sum", pause); mk("div", "pm-pausemenu-body", pause);
  const ts = mk("details", "pm-titlescreen", panel);
  mk("summary", "pm-titlescreen-sum", ts);
  const tsBody = mk("div", "pm-titlescreen-body", ts); mk("button", "pm-replay-intro", tsBody);
  dom.body.setAttribute("data-shape", "wide");
  const get = dom.document.getElementById;
  dom.document.getElementById = (id) => (dom.has(id) ? get(id) : null);
  const data = {}, subs = [];
  const store = {
    get: (k, d) => (k in data ? data[k] : d),
    set: (k, v) => { if (v === null) delete data[k]; else data[k] = v; for (const fn of subs) fn({ key: k, local: true }); },
    subscribe: (fn) => { subs.push(fn); return () => {}; },
  };
  const sb = {
    document: dom.document, GameStore: { store },
    MutationObserver: class { observe() {} },
    Log: { info() {}, warn() {} },
    setTimeout: () => 1, clearTimeout() {},
    SheetShape: { reclassify() {} }, innerWidth: 844, innerHeight: 390,
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  const run = (f) => vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  for (const f of ["js/core/mat4.js", "js/ui/dom.js", "js/ui/setting-row.js", "js/ui/settings-export.js", "js/ui/pause-opts.js", "js/ui/title-layout.js", "js/ui/screen-looks.js", "js/data/settings-defaults.js", "js/ui/layout-presets.js"]) run(f);
  return {
    M: vm.runInContext("LayoutPresets", ctx),
    S: vm.runInContext("ScreenLooks", ctx),
  };
}

test("THUMB layout preset pins popups button scale at 150", () => {
  // layout-presets.test asserts select.btn and popups.vpos for THUMB, but not
  // popups.btn — and popups.btn=80 is also a VISIBLE value, so 150 → 80 survived.
  const { M, S } = loadLayoutPresets();
  const thumb = M.PRESETS.find((p) => p.id === "thumb");
  assert.ok(thumb, "THUMB is a named preset");
  assert.ok(thumb.set.some(([screen, k, v]) => screen === "popups" && k === "btn" && v === 150),
    "THUMB's table sets popups.btn = 150");
  M.apply("thumb");
  assert.equal(S.read("popups").btn, 150, "apply() writes the taller popup buttons");
});

/* ── touch-action-double-tap.test.mjs — iOS double-tap zoom stays refused in
 * EVERY menu panel, not just at the root.
 *
 * Bryce, iPhone 15 Safari, 2026-11-24: "in some panels the iOS safari double
 * tap zoom is still not blocked". The root reset (`* { touch-action:
 * manipulation }`, css/tokens.css) was in place; the leak was the scroll
 * panes. WebKit intersects an element's touch-action with its ancestors' and a
 * `manipulation` child under a `pan-y` (or `pan-x`) pane computes to plain
 * `pan-y`, which iOS still double-tap-zooms. `.pane` (every .sheet-body,
 * Photo Studio's #ps-body included) and ~40 other scroll regions declared
 * exactly that. A pane's overflow-x/-y already choose its scroll axis.
 *
 * The rule: no stylesheet declares touch-action other than `manipulation` or
 * `none` (a surface whose JS owns every gesture), except the named surfaces
 * below whose JS owns a horizontal drag and must leave vertical scroll native.
 */

// selector → why it keeps a pan-only value. Adding a row is a decision: its
// double-taps zoom on iOS.
const JS_DRAG_SURFACES = new Map([
  ['[data-telemetry-replay] input[type="range"]', "the replay scrubber drags sideways; the page still scrolls past it"],
  ['[data-telemetry-replay] .dh-canvas', "the replay map pans sideways under JS; the page still scrolls past it"],
]);

test("no stylesheet narrows touch-action to a pan-only value (iOS double-tap zooms it)", () => {
  const bad = [];
  for (const f of fs.readdirSync(path.join(ROOT, "css")).filter((n) => n.endsWith(".css"))) {
    for (const r of css(`css/${f}`)) {
      const v = r.decls.get("touch-action");
      if (v == null || v === "manipulation" || v === "none") continue;
      if (JS_DRAG_SURFACES.has(r.selector) && /^pan-[xy]$/.test(v)) continue;
      bad.push(`css/${f}: ${r.selector} { touch-action: ${v} }`);
    }
  }
  assert.deepEqual(bad, [], "use touch-action: manipulation on scroll regions (overflow picks the axis); " +
    "pan-x / pan-y / auto let iOS Safari double-tap-zoom every control inside them");
});

test("the root reset and the shared pane both refuse double-tap zoom", () => {
  const tk = css("css/tokens.css");
  assert.equal(decl(tk, "*", "touch-action"), "manipulation");
  assert.equal(decl(tk, "html, body", "touch-action"), "manipulation");
  assert.equal(decl(css("css/components.css"), ".pane", "touch-action"), "manipulation",
    ".pane is every .sheet-body (Photo Studio, Settings, garage sheets)");
});

test("no script sets a pan-only or auto touch-action on game UI", () => {
  const bad = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) { if (!/vendor|three$/.test(e.name)) walk(rel); continue; }
      if (!e.name.endsWith(".js") || rel.startsWith("js/agent/")) continue;   // agent overlays are not game UI
      const src = read(rel);
      for (const m of src.matchAll(/touchAction\s*[:=]\s*["']([^"']+)["']|touch-action:\s*(pan-[xy]|auto)\b/g)) {
        const v = m[1] || m[2];
        if (v !== "manipulation" && v !== "none") bad.push(`${rel}: ${v}`);
      }
    }
  };
  walk("js");
  assert.deepEqual(bad, []);
});

/* ── setting-row-no-picker.test.mjs — a ‹ VALUE › stepper never drops a list down.
 *
 * Bryce, iPhone 15 Safari, 2026-11-24 (PHOTO STUDIO → YOUR PHOTO): "if I click
 * the arrow it should switch without drop down and if I click the middle then
 * it can just cycle, I don't want the drop down at all". ROOT CAUSE of the
 * arrow tap opening the list: the chevron click handed focus to the <select>
 * (Safari focuses a tabindex=-1 button on tap) and a scripted focus() on an
 * iOS <select> inside a tap OPENS ITS PICKER. Pinned here: a touch chevron
 * never focuses the select; the value cycles on tap/click/Space/Enter and
 * every picker-opening press is cancelled.
 */

function boot() {
  const dom = makeDom();
  const sb = { document: dom.document, Date };
  sb.window = sb;
  vm.createContext(sb);
  loadDom(sb);
  vm.runInContext(read("js/ui/setting-row.js"), sb, { filename: absSrc("js/ui/setting-row.js") });
  const R = vm.runInContext("SettingRow", sb);
  let v = "normal";
  const writes = [];
  const row = R.build("ps-resolution-row", "Capture resolution", [["normal", "Standard HD"], ["4k", "Up to 4K"], ["8k", "8K"]]);
  dom.document.body.appendChild(row.row);
  R.wire(row.row, { read: () => v, write: (x) => { v = x; writes.push(x); } });
  const focus = row.sel.focus;
  let focused = 0;
  row.sel.focus = () => { focused++; focus(); };
  const fire = (el, type, extra = {}) => {
    const ev = { type, cancelable: true, ...extra };
    el.dispatchEvent(ev);
    return ev;
  };
  return { dom, R, row, fire, value: () => v, writes, focused: () => focused };
}

test("a finger on ‹ / › steps the value and never focuses the select (focus opens the iOS picker)", () => {
  const h = boot();
  h.fire(h.row.next, "pointerdown", { pointerType: "touch" });
  h.row.next.focus();                       // Safari focuses a tabindex=-1 button on tap
  h.fire(h.row.next, "click");
  assert.equal(h.value(), "4k");
  assert.equal(h.focused(), 0, "no select.focus() after a touch chevron tap");
  h.fire(h.row.prev, "pointerdown", { pointerType: "touch" });
  h.row.prev.focus();
  h.fire(h.row.prev, "click");
  assert.equal(h.value(), "normal");
  assert.equal(h.focused(), 0);
});

test("a mouse chevron click still hands focus to the select (keyboard stays on the row)", () => {
  const h = boot();
  h.fire(h.row.next, "pointerdown", { pointerType: "mouse" });
  h.row.next.focus();
  h.fire(h.row.next, "click");
  assert.equal(h.value(), "4k");
  assert.equal(h.focused(), 1);
});

test("tapping the value cycles forward and wraps; the touchend is cancelled so iOS never focuses it", () => {
  const h = boot();
  const t1 = h.fire(h.row.sel, "touchend", { touches: [] });
  assert.equal(t1.defaultPrevented, true, "touchend cancelled: no picker");
  assert.equal(h.value(), "4k");
  h.fire(h.row.sel, "click");               // a stray compat click must not double-step
  assert.equal(h.value(), "4k");
  h.fire(h.row.sel, "touchend", { touches: [] });
  h.fire(h.row.sel, "touchend", { touches: [] });
  assert.equal(h.value(), "normal", "wraps 8k → normal");
  assert.equal(h.focused(), 0);
});

test("a scroll that ends on the value does not cycle it", () => {
  const h = boot();
  h.fire(h.row.sel, "touchstart", { touches: [{ clientX: 10, clientY: 10 }] });
  h.fire(h.row.sel, "touchmove", { touches: [{ clientX: 10, clientY: 60 }] });
  h.fire(h.row.sel, "touchend", { touches: [] });
  assert.equal(h.value(), "normal");
});

test("a mouse press on the value is cancelled (no list) and its click cycles", () => {
  const h = boot();
  const md = h.fire(h.row.sel, "mousedown", { button: 0 });
  assert.equal(md.defaultPrevented, true, "mousedown cancelled before the UA opens the list");
  h.fire(h.row.sel, "click");
  assert.equal(h.value(), "4k");
});

test("keys: Space/Enter cycle, F4 and Alt+Down are swallowed, Left/Right still step", () => {
  const h = boot();
  const space = h.fire(h.row.sel, "keydown", { key: " " });
  assert.equal(space.defaultPrevented, true);
  assert.equal(h.value(), "4k");
  h.fire(h.row.sel, "keydown", { key: "Enter" });
  assert.equal(h.value(), "8k");
  assert.equal(h.fire(h.row.sel, "keydown", { key: "F4" }).defaultPrevented, true);
  assert.equal(h.fire(h.row.sel, "keydown", { key: "ArrowDown", altKey: true }).defaultPrevented, true);
  assert.equal(h.value(), "8k");
  h.fire(h.row.sel, "keydown", { key: "ArrowLeft" });
  assert.equal(h.value(), "4k");
});

test("re-wiring does not stack the no-picker listeners", () => {
  const h = boot();
  h.R.wire(h.row.row, { read: h.value, write: (x) => h.writes.push(x) });
  h.fire(h.row.sel, "keydown", { key: " " });
  assert.equal(h.writes.length, 1);
});


// #11562 S4.5-5: a touchcancel the browser marks non-cancelable must not be
// preventDefault()ed — Chrome logs an intervention warning for each one.
test("a non-cancelable touchcancel calls no preventDefault; a cancelable touchend still does (#11562)", () => {
  const h = bootInput({ DeviceOrientationEvent: {}, pads: () => [] });
  h.Input.setSteerMode("touch");
  let calls = 0;
  const ev = (cancelable) => ({ changedTouches: [{ identifier: 1, clientX: 50, clientY: 50 }], touches: [], cancelable, isTrusted: true,
    preventDefault() { calls++; } });
  h.fire("touchstart", ev(true));
  calls = 0;
  h.fire("touchcancel", ev(false));
  assert.equal(calls, 0, "a non-cancelable touchcancel is left alone");
  h.fire("touchstart", ev(true));
  calls = 0;
  h.fire("touchend", ev(true));
  assert.ok(calls >= 1, "a cancelable touchend is still prevented (no synthetic mouse / double-tap zoom)");
});

// #14018 N9: USE AS CONTROLLER (title-menu.js) does location.assign("controller.html") and the
// installed app is display:standalone, so the page itself must carry the way back.
test("controller.html pairing screen links back to the game menu (index.html)", () => {
  const html = read("controller.html");
  const pair = html.slice(html.indexOf('<section id="pair"'), html.indexOf("</section>", html.indexOf('<section id="pair"')));
  const link = /<a id="menu-return" class="bigbtn alt" href="([^"]*)">([^<]*)<\/a>/.exec(pair);
  assert.ok(link, "#pair carries a visible #menu-return link (no hidden attribute)");
  assert.equal(link[1], "./index.html", "it goes to index.html");
  assert.equal(link[2], "‹ GAME MENU");
});

// #16297 P2: one control per row needed ~357 px and a phone on its side gives ~340, so GAME MENU sat in the home-bar zone.
test("controller.html puts the code and CONNECT on one row in short landscape", async () => {
  const { cssRules } = await import("../helpers/css-rules.mjs");
  const html = read("controller.html");
  const rules = cssRules(html.slice(html.indexOf("<style>") + 7, html.indexOf("</style>")))
    .filter((r) => r.context.includes("@media (orientation: landscape) and (max-height: 500px)"));
  const get = (sel, prop) => rules.filter((r) => r.selector === sel && r.decls.has(prop)).at(-1)?.decls.get(prop);
  assert.deepEqual(["flex", "flex-direction", "flex-wrap"].map((p) => get("#pair-act", p)), ["0 0 min(360px, 48vw)", "row", "wrap"]);
  assert.equal(get("#pair-act > *", "flex"), "1 0 100%", "every other control keeps its own row");
  assert.equal(get("#pair-act > #code", "flex"), "1 1 200px");
  assert.equal(get("#pair-act > :is(#connect, #cancel-connect)", "flex"), "1 1 130px");
  assert.equal(get('#pair-act > #code[maxlength="32"]', "flex-basis"), "100%", "a private code keeps a full row");
  assert.equal(get('#pair-act > #code:not([maxlength="32"])', "letter-spacing"), ".12em", "eight letters fit the narrower field");
});
