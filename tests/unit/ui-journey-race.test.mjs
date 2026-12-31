/* ui-journey-race.test.mjs — Step 5 race-layer CSS contract.
 *
 * HUD scaling stays --hud-scale / --hud-z, never --ui-scale. Pause owns paused
 * navigation (#campicker closes with the dim sheet). Photo-mode restore is
 * #pc-restore. Compact HUD keys on body[data-density], not orientation+max-height.
 *
 * Run: node --test tests/unit/ui-journey-race.test.mjs
 */
import { readCssSource } from "../helpers/css-source.mjs";
import { cssRules, decl } from "../helpers/css-rules.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, read } from "../helpers/root.mjs";

function stripComments(src) {
  let out = "", i = 0;
  for (;;) {
    const open = src.indexOf("/*", i);
    if (open < 0) { out += src.slice(i); break; }
    out += src.slice(i, open);
    const close = src.indexOf("*/", open + 2);
    if (close < 0) break;
    out += "\n".repeat((src.slice(open, close).match(/\n/g) || []).length);
    i = close + 2;
  }
  return out;
}

/** Rule bodies whose prelude mentions `needle` (comment-stripped). */
function rulesMentioning(css, needle) {
  const stripped = stripComments(css);
  const out = [];
  let prev = 0;
  for (let i = 0; i < stripped.length; i++) {
    const c = stripped[i];
    if (c === "{") {
      const prelude = stripped.slice(prev, i).trim();
      const end = stripped.indexOf("}", i);
      if (end < 0) break;
      if (prelude.includes(needle)) out.push({ prelude, body: stripped.slice(i + 1, end) });
      prev = end + 1;
      i = end;
    } else if (c === "}") prev = i + 1;
  }
  return out;
}

function zoomsFor(css, needle) {
  const zooms = [];
  for (const r of rulesMentioning(css, needle)) {
    for (const m of r.body.matchAll(/zoom:\s*([^;]+)/g)) zooms.push(m[1].trim());
  }
  return zooms;
}

test("HUD clusters zoom with --hud-z, never --ui-scale on #lights / .hud-bottom", () => {
  const hud = read("css/hud.css");
  // Top-band group includes #hud-damage: its top/right divide by --hud-z, and
  // without membership the calcs went invalid and the chip fell over the map.
  assert.match(hud, /\.hud-bottom \{ --hud-z: var\(--hud-z-bot, var\(--hud-scale\)\); zoom: var\(--hud-z\); \}/);
  for (const sel of ["#lights", ".hud-bottom"]) {
    const zooms = zoomsFor(hud, sel);
    assert.ok(zooms.includes("var(--hud-z)"), `${sel} must declare zoom: var(--hud-z)`);
    assert.ok(!zooms.includes("var(--ui-scale)"), `${sel} must not use zoom: var(--ui-scale)`);
  }
});

test("free-cam pads match the steering-arrow diameter", () => {
  const hud = read("css/hud.css");
  const overlays = readCssSource("css/overlays.css");
  assert.match(overlays, /--steer:\s*84px/);
  assert.match(hud, /\.pc-btn\s*\{[^}]*width:\s*var\(--steer\)/);
  const stick = rulesMentioning(hud, ".pc-stick").find(rule => rule.body.includes("--pc-default-diameter:"));
  assert.ok(stick.body.includes("min(118px, var(--pc-max-diameter))"));
  assert.ok(stick.body.includes("width: var(--pc-default-diameter)") && stick.body.includes("height: var(--pc-default-diameter)"));
  assert.doesNotMatch(hud, /body\.lt-open:not\(\.pc-nopanel\) \.pc-stick \{ width: 84px/);
  assert.doesNotMatch(hud, /body\.lt-open:not\(\.pc-nopanel\) \.pc-btn \{ width: 46px/);
});

test("photo-mode restore eye is #pc-restore when controls are hidden", () => {
  const hud = read("css/hud.css");
  assert.match(hud, /#pc-restore\s*\{/);
  assert.match(hud, /body\.pc-uihidden #photo-controls > :not\(#pc-restore, #pc-scene\)/);
  assert.match(hud, /body\.pc-uihidden #pc-restore \{\s*display:\s*block/);
});

test("compact race HUD uses body density, not orientation + max-height queries", () => {
  const hud = read("css/hud.css");
  const overlays = readCssSource("css/overlays.css");
  const responsive = read("css/responsive.css");
  const added = hud + "\n" + overlays;
  assert.doesNotMatch(added, /orientation:\s*landscape\)\s*and\s*\(max-height:/,
    "race-layer hunks must not add orientation + max-height layout queries");
  assert.doesNotMatch(stripComments(responsive),
    /orientation:\s*landscape\)\s*and\s*\(max-height:\s*560px\)/,
    "short-landscape HUD shrink moved to body[data-density] in hud.css");
  assert.match(hud, /body\[data-density="compact"\] #minimap/);
  assert.match(hud, /body\[data-density="compact"\] \.hud-gaps \{[^}]*var\(--sal\) \/ var\(--hud-z\)/);
  assert.match(hud, /body\[data-density="compact"\] #hud-sectors/);
  assert.match(overlays, /body\[data-density="compact"\] #campicker/);
});

test("pause owns paused navigation: #campicker stands down with the dim sheet", () => {
  const hud = read("css/hud.css");
  assert.equal(decl(cssRules(hud), "body:has(> .screen.dim:not([hidden])) :is(#photo-controls, #campicker)", "display"), "none");
  // UI hunt 2026-10-29 row 2: an open grid painted through the results card.
  assert.equal(decl(cssRules(hud), "body:not(.in-race) #campicker", "display"), "none");
});

// UI hunt 2026-10-29 rows 1 and 4: at 844x390 the 280 px grid ran 7 rows to
// y 461 (HELMET, the default cam, offscreen) and clipped CINEMATIC / TRACKSIDE.
test("#campicker fits a short landscape: scroll-bounded, wide in compact, labels never clipped", () => {
  const rules = cssRules(read("css/touch-controls.css"));
  assert.equal(decl(rules, "#campicker", "max-height"), "calc(100svh - 8px - var(--hud-chrome-h) - var(--sat) - var(--sab) - 8px)",
    "bounded by the viewport, the CAM button and both safe-area edges");
  assert.equal(decl(rules, "#campicker", "overflow-y"), "auto", "the rest scrolls instead of painting offscreen");
  const compactW = /^min\((\d+)px/.exec(decl(rules, 'body[data-density="compact"] #campicker', "width") || "");
  assert.ok(compactW && +compactW[1] >= 480, "compact uses the free landscape width (>= 5 columns of 84 px)");
  assert.equal(decl(rules, "#campicker button", "min-width"), "max-content");
  assert.equal(decl(rules, "#campicker button", "white-space"), "nowrap");
  assert.equal(decl(rules, "#campicker button", "text-overflow"), null, "no ellipsis: the label is the whole control");
});

test("sector box still clears #pausebtn via --tap-hud / --hud-z", () => {
  const hud = read("css/hud.css");
  // --tap-hud is #pausebtn's own height (it follows HUD SIZE, floored at --tap).
  assert.match(hud,
    /#hud-sectors \{[\s\S]*?top:\s*calc\(\(8px \+ var\(--tap-hud\) \+ 4px \+ var\(--sat\)\) \/ var\(--hud-z\)\)/);
});

/* THE TOUCH-CONTROL TRANSPARENCY LADDER, and the specificity trap under it.
 *
 * Reported from a live race, both in one message: the five action buttons did
 * not agree on transparency (pedals 0.42, OT/AERO 0.82, BOOST 0.9), and BRAKE
 * lit up under the thumb while GAS did not. The second one was not a missing
 * rule — `#btn-throttle:active` has always been there. `body.steer-buttons
 * #btn-throttle` is (1,1,1) and `#btn-throttle:active` is (1,1,0), so an idle
 * fill restated in the buttons-mode block won in EVERY state and the pressed
 * colour was unreachable. It shipped because BRAKE carried no such restatement,
 * so exactly one of the two pedals was broken and only in one steering mode. */
test("no layout-mode rule restates a pedal fill over its pressed colour", () => {
  const css = stripComments(readCssSource("css/overlays.css"));
  for (const id of ["btn-throttle", "btn-brake"]) {
    assert.match(css, new RegExp(`#${id}:active \\{[^}]*background:`),
      `#${id} must have a pressed fill at all`);
    for (const m of css.matchAll(new RegExp(`body\\.[a-z-]+ #${id}\\s*\\{([^}]*)\\}`, "g"))) {
      assert.doesNotMatch(m[1], /background/,
        `a body-class rule for #${id} sets a background; it outranks #${id}:active ` +
        "(1,1,1 vs 1,1,0) and silently deletes the pressed state. Position only here.");
    }
  }
});

test("the five action buttons share one transparency and the arrows keep theirs", () => {
  const css = stripComments(readCssSource("css/overlays.css"));
  assert.match(css, /--btn-a:\s*0?\.\d+/, "the shared idle transparency is one named number");
  // #14004: the idle rung fades the FILL (--btn-fill), not the element, so labels stay opaque.
  const shared = css.match(/:is\(([^)]*)\)\s*\{\s*background:\s*color-mix\(in oklab, var\(--btn-fill\) calc\(var\(--btn-a\)/);
  assert.ok(shared, "one :is() rule carries the shared idle fill alpha — one id of " +
    "specificity, so it beats .touchbtn and every state rule below still outranks it");
  const ids = shared[1].split(",").map((s) => s.trim()).sort();
  assert.deepEqual(ids,
    ["#btn-aero", "#btn-boost", "#btn-brake", "#btn-ot", "#btn-throttle"],
    "exactly the five action buttons — the steering arrows are held for a whole " +
    "lap over the road, not glanced at over the cockpit, and stay as they are");
  assert.doesNotMatch(css, /\.steerbtn[^{]*\{[^}]*opacity/,
    ".steerbtn must not join the ladder");
  // The rungs that mean "this is live NOW" are the fully opaque ones — the
  // behaviour the reporter singled out as correct on OT, generalised.
  for (const sel of ["#btn-boost.on", "#btn-ot.armed", "#btn-ot.on",
    "#btn-aero.armed", "#btn-aero.on", "#btn-throttle:active", "#btn-brake:active",
    // THROTTLE = LATCH added a rung that no finger is explaining: `.on` is the
    // pedal held down by the setting rather than by a thumb, so it is the one
    // live state a player can leave the screen and come back to.
    "#btn-throttle.on"]) {
    const rule = css.match(new RegExp(`${sel.replace(/[.#]/g, "\\$&")}\\s*\\{([^}]*)\\}`));
    assert.ok(rule && /opacity:\s*1\b/.test(rule[1]),
      `${sel} is a live state and must restore full opacity over --btn-a`);
  }
  assert.match(css, /\.touchbtn\.dead \{\s*opacity:\s*0\.3/,
    "dead stays the bottom rung, below idle");
});
