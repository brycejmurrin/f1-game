// @ts-check
// UI SCALE — every main screen still fits at every size the player can pick.
//
// SETTINGS ▸ APPEARANCE (UI SIZE) and ▸ DISPLAY (HUD SIZE) run 50 % to 150 %, so
// "does this screen fit?" stopped being one question. A sheet that sits
// comfortably at the default can push its primary button off the edge two
// notches up, and nothing in the suite would have noticed: the six pixel
// baselines in menu-baseline.spec.js are desktop shapes at the default size, so
// the touch layouts have no golden images at all and the scale axis has none
// anywhere.
//
// This is the cheap standing guard. The exhaustive version is the scale axis on
// the three fit tools (`--scale=`, tools/ui/ui-scale-axis.mjs) — a matrix of
// screen x viewport x scale that is far too slow to run per commit. What is
// asserted here is the part that must never regress:
//
//   1. no control in an open screen is painted outside the viewport
//   2. no control is clipped away by an ancestor that cannot be scrolled
//   3. the two scales are INDEPENDENT — moving one does not move the other
//
// Deliberately NOT asserted: absolute sizes. A threshold like "the title button
// is 399px at 130 %" goes stale the moment the type scale is retuned, which is
// exactly what the component restructure is about to do. Every check here is
// relative or a containment test.
import { LANDSCAPE, PORTRAIT, W844, HOUSE_PORTRAIT } from "../helpers/iphone15.mjs";
import { BRYCE_WINDOWS } from "../helpers/title-fit.mjs";
import { pinPreviousLookTitle } from "../helpers/look-pin.mjs";
import { test, expect, BOOT_MS, collectPageErrors } from "../helpers/fixtures.js";
import { readFileSync } from "node:fs";
import { uiTestOptions } from "../../tools/lib/ui-device-profile.mjs";
import { settleLayout } from "../../tools/ui/explorer/transitions.mjs";
import { refitAndWaitStamp } from "../helpers/hud-fit-stamp.mjs";

// Explicit phone cells use a coherent mobile identity; DPR 1 intentionally limits raster cost.
// 50 is SCALE_MIN; 100 is what ships; 115 stays because three defects confirmed
// on 2026-08-08 were invisible at 100% and present at 115% (garage overlapping
// the camera bar by 61px — measured -8 / +61 / +130 / +222 at 100/115/130/150).
// Players can still dial 115 via SETTINGS ▸ DISPLAY, so the guard must keep
// seeing it. Touch used to *ship* at 115; that default dropped after the type
// floor made phones read as "zoomed in".
const SCALES = [50, 100, 115, 130, 150, 200];

// Stable = a fit has RUN since the caller's change (a new --hud-fit-stamp), then one rendered frame leaves every
// control where it was. Two equal rAF snapshots alone said "stable" before the 100 ms fit tick had come (#13107).
async function waitHudControlsStable(page) {
  await refitAndWaitStamp(page);
  await page.evaluate(async () => {
    const ids = ["btn-brake", "btn-throttle", "btn-boost", "btn-ot", "btn-aero", "pausebtn", "btn-cam", "minimap"];
    const snapshot = () => JSON.stringify(ids.map(id => {
      const r = document.getElementById(id).getBoundingClientRect();
      return [r.x, r.y, r.width, r.height];
    }));
    let previous = snapshot();
    for (let frame = 0; frame < 60; frame++) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const current = snapshot();
      if (current === previous) return;
      previous = current;
    }
    throw new Error("HUD controls did not settle across rendered frames");
  });
}

// The screens reachable from the title without starting a session. Each is
// [name, root selector, ids to click in order].
//
// YOUR CAR on #select opens #carsetup; NEXT opens #race-settings. There is
// no `sel-setup` any more. tools/ui/fit-audit.mjs
// still carried the old route and had been quietly reporting "root
// missing/hidden" for those two screens; they are fixed alongside this.
const SCREENS = [
  ["title", "#overlay", []],
  ["select", "#select", ["mb-race"]],
  ["garage", "#carsetup", ["mb-race", "sel-car"]],
  ["race-settings", "#race-settings", ["mb-race", "sel-go"]],
  ["howtoplay", "#howtoplay", ["mb-help"]],
  ["settings", "#pmsettings", ["mb-settings"]],
];

// Every overlay that can be open, so a screen can be reached from whatever the
// last one left behind. Reloading between screens would be simpler and is what
// this spec did first — it also cost a full boot per screen, 24 per run, and
// timed out at two minutes. Geometry probing does not need the state machine to
// agree with itself, only the buttons to be hittable.
const OVERLAY_IDS = ["select", "carsetup", "career", "teampicker", "race-settings", "quali",
  "standings", "results", "customize", "howtoplay", "advanced", "pmsettings", "pausemenu",
  "datahub", "track-detail", "vsfriend", "audioset", "lighting", "camtune", "photomode"];

// Title/garage fit was written against the previous look. Shipped TEXT SIZE
// is large, HIGH CONTRAST is on, HOME SCENE is photo — pin the old look so
// 200% UI SIZE is the only enlargement under test.
const PIN_PREVIOUS_LOOK = pinPreviousLookTitle();

async function boot(page) {
  await page.addInitScript(PIN_PREVIOUS_LOOK);
  await page.goto("/");
  // BOOT_MS, not a hand-rolled 30 s: a SwiftShader boot here measures 11-33 s (2026-09-01).
  await page.waitForFunction(() => window.__apex && window.__apex.race, null, { polling: 100, timeout: BOOT_MS });
}

async function toTitle(page) {
  await page.evaluate((ids) => {
    for (const id of ids) { const el = document.getElementById(id); if (el) el.hidden = true; }
    const ov = document.getElementById("overlay");
    if (ov) { ov.hidden = false; ov.style.removeProperty("display"); }
    document.body.classList.remove("in-race");
  }, OVERLAY_IDS);
  // No settle (was 150 ms): every write above is synchronous, and TopModal's
  // MutationObserver mirror is a microtask that has run before evaluate resolves.
}

// The screen each title/select door opens. The click handlers swap screens in
// a vt() callback (a view transition or its 60 ms fallback) or after a lazy
// bundle, so open() waits for THIS element to show, not for a fixed beat.
const OPENS = { "mb-race": "select", "sel-car": "carsetup", "sel-go": "race-settings",
  "mb-help": "howtoplay", "mb-settings": "pmsettings", "mb-career": "career" };

// Clicks are dispatched in-page rather than through locators on purpose: the
// sheets open with a CSS animation that headless Chromium does not reliably
// tick, so a locator waiting for stability can sit there until it times out on
// a screen that is, as far as the DOM is concerned, already open.
async function open(page, ids) {
  for (const id of ids) {
    const screen = OPENS[id];
    if (!screen) throw new Error(`open(): no screen mapped for #${id} — add it to OPENS`);
    await page.evaluate((i) => document.getElementById(i)?.click(), id);
    await page.waitForFunction((sid) => { const el = document.getElementById(sid); return !!el && !el.hidden; },
      screen, { polling: 100, timeout: BOOT_MS });
  }
  // finish() lands every finite animation's end state synchronously, and the
  // probes read layout through getBoundingClientRect, which forces it: no settle.
  await page.evaluate(() => {
    for (const a of document.getAnimations()) { try { a.finish(); } catch { /* infinite */ } }
  });
}

// Every visible control in `rootSel`, with the box it actually PAINTS —
// intersected with each clipping ancestor. That distinction is the whole
// measurement: a row scrolled down a list paints a sliver and is perfectly
// fine, while the same sliver caused by a clipping ancestor is content the
// player can never reach.
const PROBE = (rootSel) => {
  const root = document.querySelector(rootSel);
  if (!root || root.hidden) return { error: "missing/hidden " + rootSel };
  const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
  const idOf = (el) => (el.id ? "#" + el.id : "") +
    (typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : "") ||
    el.tagName.toLowerCase();
  const vis = (el) => { const cs = getComputedStyle(el); return cs.display !== "none" && cs.visibility !== "hidden" && +cs.opacity > 0.05; };
  const out = { offscreen: [], clipped: [], n: 0 };
  for (const el of root.querySelectorAll("button, input, select, a[href], [role='option'], [role='tab']")) {
    if (!vis(el)) continue;
    const b = el.getBoundingClientRect();
    if (!b.width || !b.height) continue;
    out.n++;
    // Walk the clipping ancestors, recording whether each one can be SCROLLED
    // to bring the element back. Content behind a scrollable ancestor is
    // reachable by definition; behind `overflow: hidden` it is simply gone.
    let l = b.left, t = b.top, r = b.right, bo = b.bottom, scrollable = false;
    for (let p = el.parentElement; p; p = p.parentElement) {
      const cs = getComputedStyle(p);
      // A `display: contents` ancestor generates no box, so its overflow clips nothing (the compact Garage's
      // #cs-body around the #cs-category chooser); its 0x0 rect is not a clip.
      if (cs.display === "contents") continue;
      const clipsX = cs.overflowX !== "visible", clipsY = cs.overflowY !== "visible";
      if (!clipsX && !clipsY) continue;
      if (/auto|scroll/.test(cs.overflowX) || /auto|scroll/.test(cs.overflowY)) scrollable = true;
      const pr = p.getBoundingClientRect();
      l = Math.max(l, pr.left); t = Math.max(t, pr.top);
      r = Math.min(r, pr.right); bo = Math.min(bo, pr.bottom);
    }
    const shownFrac = Math.max(0, r - l) * Math.max(0, bo - t) / (b.width * b.height);
    if (!scrollable && shownFrac < 0.9) {
      out.clipped.push({ el: idOf(el), shown: +shownFrac.toFixed(2), box: [+b.width.toFixed(0), +b.height.toFixed(0)] });
    }
    // Painted outside the VIEWPORT, and not merely scrolled out of a list: only
    // count it when the element still has paint left after the ancestors.
    if (r - l > 1 && bo - t > 1 && (r > vw + 1 || l < -1 || bo > vh + 1 || t < -1)) {
      out.offscreen.push({
        el: idOf(el),
        out: [l < -1 ? `L${(-l).toFixed(0)}` : "", r > vw + 1 ? `R${(r - vw).toFixed(0)}` : "",
              t < -1 ? `T${(-t).toFixed(0)}` : "", bo > vh + 1 ? `B${(bo - vh).toFixed(0)}` : ""].filter(Boolean).join(" "),
      });
    }
  }
  return out;
};

// BOTH ORIENTATIONS. This spec shipped landscape-only and that gap cost a real
// bug within the hour: `min(78vw, 340px)` on the title button groups takes its
// vw branch only when 78vw < 340px, i.e. below a 436px-wide window — which is
// portrait and nothing else. Inside a zoomed subtree a viewport unit resolves
// against the UNZOOMED viewport and is then multiplied, so at 393x852 the
// column rendered 398.5px wide at UI SIZE 130 % (17.5px off the right edge) and
// 459.8px at 150 % (78.8px off), while its CSS width sat unchanged at 306.5px
// the whole time. A landscape-only matrix cannot see a portrait-only branch.
const relativeLabel = (physical, baseline) => Math.round(physical * 100 / baseline) + "%";
const SHAPES = [["landscape", LANDSCAPE], ["portrait", PORTRAIT]];

test.describe("UI scale", () => {
  test.use({ hasTouch: true });
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(PIN_PREVIOUS_LOOK);
  });

  for (const [shape, viewport] of SHAPES) {
    test.describe(shape, () => {
      test.use({ ...uiTestOptions({ touch: true, viewport, deviceScaleFactor: 1 }) });

      for (const pct of SCALES) {
        test(`every main screen fits at ${pct}%`, async ({ page }) => {
          await boot(page);
          const set = await page.evaluate((p) => window.__apex.uiScale(p), pct);
          expect(set.stored, "the slider stored what it was given").toBe(pct);

          for (const [name, root, ids] of SCREENS) {
            await toTitle(page);
            await open(page, ids);
            const r = await page.evaluate(PROBE, root);
            expect(r.error, `${name} did not open`).toBeUndefined();
            expect(r.n, `${name} has controls to measure`).toBeGreaterThan(0);
            expect(r.offscreen, `${name} ${shape} @${pct}% — controls painted off screen`).toEqual([]);
            expect(r.clipped, `${name} ${shape} @${pct}% — controls clipped with no way to scroll to them`).toEqual([]);

            // NOTHING may scroll SIDEWAYS. Vertical overflow is a legitimate
            // answer to "the type got bigger" and #overlay scrolls on purpose;
            // horizontal overflow never is, and it is the exact signature of a
            // viewport unit inside a zoomed subtree (see --vwz in tokens.css).
            const hx = await page.evaluate((sel) => {
              const el = document.querySelector(sel);
              const de = document.documentElement;
              return { root: el ? el.scrollWidth - el.clientWidth : 0, doc: de.scrollWidth - de.clientWidth };
            }, root);
            expect(hx.root, `${name} ${shape} @${pct}% — ${root} scrolls sideways`).toBeLessThanOrEqual(1);
            expect(hx.doc, `${name} ${shape} @${pct}% — the document scrolls sideways`).toBeLessThanOrEqual(1);
          }
        });
      }
    });
  }

  // Bryce 2026-10-17 ("The cut-off text at UI size 200% is fine as it is?" - "No"):
  // the preset blurbs and the career intro carried a 2-line -webkit-line-clamp
  // and read "full distance, qualifying, real…". They wrap in full instead.
  for (const [label, viewport] of [["844x390", W844], ["932x430", { width: 932, height: 430 }], ["852x393", LANDSCAPE]]) {
    for (const pct of [100, 150, 200]) {
      test(`race-settings blurbs and the career intro are not truncated at ${pct}% (${label})`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await boot(page);
        await page.evaluate((p) => window.__apex.uiScale(p), pct);
        const TRUNC = (sel) => {
          const els = [...document.querySelectorAll(sel)].filter((e) => e.getClientRects().length);
          return {
            n: els.length,
            // What hides text: a line clamp, an ellipsis that fires, or the text
            // box leaving the card that clips it. (scrollHeight vs clientHeight
            // is not used: a zoomed font box rounds 3px over with nothing cut.)
            cut: els.filter((e) => {
              const cs = getComputedStyle(e), r = e.getBoundingClientRect(), p = e.parentElement.getBoundingClientRect();
              return cs.webkitLineClamp !== "none" ||
                (cs.textOverflow === "ellipsis" && e.scrollWidth > e.clientWidth + 1) ||
                (e.parentElement.matches(".preset-btn") && (r.bottom > p.bottom + 1 || r.right > p.right + 1));
            }).map((e) => e.textContent.trim().slice(0, 40)),
            doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          };
        };
        await toTitle(page);
        await open(page, ["mb-race", "sel-go"]);
        await page.evaluate(() => window.__apex.headless(true));
        await page.locator("#rs-preset-options > summary").click();
        await page.locator("#rs-body details[data-rs-help]").evaluateAll(folds => folds.forEach(fold => { fold.open = true; }));
        await expect(page.locator("#rs-preset-options")).toHaveAttribute("open", "");
        const rs = await page.evaluate(TRUNC, "#rs-presets > .preset-btn small");
        if (rs.n) {   // the captions are hidden on narrow sheets by design
          expect(rs.cut, `preset blurbs truncated @${pct}% ${label}`).toEqual([]);
        }
        expect(rs.doc, `race-settings scrolls sideways @${pct}% ${label}`).toBeLessThanOrEqual(1);
        await toTitle(page);
        await open(page, ["mb-career"]);
        const cr = await page.evaluate(TRUNC, "#cr-left .cr-note, #cr-right .cr-note");
        expect(cr.n, "career intro notes are on screen").toBeGreaterThan(0);
        expect(cr.cut, `career intro truncated @${pct}% ${label}`).toEqual([]);
        expect(cr.doc, `career scrolls sideways @${pct}% ${label}`).toBeLessThanOrEqual(1);
      });
    }
  }

  test("race events and HUD changes keep touch buttons the same size", async ({ page }) => {
    await page.setViewportSize(W844);
    await boot(page);
    await page.evaluate(() => { __apex.headless(true); __apex.race("monza"); });
    await page.waitForFunction(() => __apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => { __apex.go(); __apex.jump(0.18, 60, 0); });
    const sizes = () => page.evaluate(() => ["btn-brake", "btn-throttle", "btn-boost", "btn-ot", "btn-aero"].map(id => {
      const r = document.getElementById(id).getBoundingClientRect();
      return [id, r.width, r.height];
    }));
    await page.waitForFunction(() => document.getElementById("btn-brake").getBoundingClientRect().width > 0, null, { polling: 100 });
    const before = await sizes();
    for (const scale of [70, 150, 200, 100]) {
      await page.evaluate(pct => {
        __apex.hudScale(pct);
        for (const id of ["rel", "strat", "inputs"]) HudElements.set(id, true);
        if (__apex.damage) __apex.damage(null, { long: 1, lat: .6, sev: .9 });
        __apex.camera(pct === 150 ? "helmet" : "chase");
        for (let i = 0; i < 4; i++) { GameHud.invalidateFit(); __apex.jump(.18, 60, 0); }
        for (const id of ["hud-flag", "hud-limits", "announce"]) document.getElementById(id).hidden = false;
        GameHud.invalidateFit();
      }, scale);
      await page.waitForFunction(() => typeof HudLayout !== "undefined", null, { polling: 100 });
      const after = await sizes();
      for (let i = 0; i < after.length; i++) {
        expect(before[i][1], "control was visible at baseline").toBeGreaterThan(0);
        expect(Math.abs(after[i][1] - before[i][1]), after[i][0] + " width at HUD " + scale).toBeLessThan(.5);
        expect(Math.abs(after[i][2] - before[i][2]), after[i][0] + " height at HUD " + scale).toBeLessThan(.5);
      }
    }
    const snapControls = () => page.evaluate(() => ["btn-brake", "btn-throttle", "btn-boost", "btn-ot", "btn-aero"].map(id => {
      const r = document.getElementById(id).getBoundingClientRect();
      return [r.x, r.y, r.width, r.height];
    }));
    await refitAndWaitStamp(page);   // a fit has RUN after the scale loop's invalidate
    const positions = [await snapControls()];
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => HudLayout.fit());
      await refitAndWaitStamp(page);   // repeated placement: each pass is a fit that has RUN
      positions.push(await snapControls());
    }
    for (const sample of positions.slice(1)) for (let i = 0; i < sample.length; i++) {
      for (let axis = 0; axis < 4; axis++) expect(Math.abs(sample[i][axis] - positions[0][i][axis]),
        "repeated placement keeps button positions and dimensions stable").toBeLessThan(.5);
    }
    await page.evaluate(() => __apex.btnScale(80));
    const smaller = await sizes();
    expect(smaller[0][1]).toBeLessThan(before[0][1]);
  });

  test("larger BUTTON SIZE plateaus without shrinking pedals or covering CAM/PAUSE", async ({ page }) => {
    await page.setViewportSize(W844);
    await page.addInitScript(() => localStorage.setItem("apex26.steerMode", JSON.stringify("buttons")));
    await boot(page);
    await page.evaluate(() => { __apex.headless(true); __apex.race("monza"); });
    await page.waitForFunction(() => __apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => { __apex.go(); __apex.park(.18); __apex.hudScale(100); });
    let previous = null;
    for (const pct of [125, 150, 200, 300]) {
      await page.evaluate(pct => { __apex.btnScale(pct); __apex.jump(.18, 60, 0); GameHud.invalidateFit(); }, pct);
      await waitHudControlsStable(page);
      const sample = await page.evaluate(() => {
        GameHud.syncPhoneFit();
        const rect = id => { const e = document.getElementById(id), r = e.getBoundingClientRect();
          return { id, x: r.x, y: r.y, w: r.width, h: r.height }; };
        return { controls: ["btn-brake", "btn-throttle", "btn-boost", "btn-ot", "btn-aero"].map(rect),
          top: ["pausebtn", "btn-cam"].map(rect) };
      });
      if (pct === 125) expect(Math.abs(sample.controls[0].w - 90), "default-sized pedals retain their 90px painted footprint").toBeLessThan(.5);
      for (let i = 0; i < sample.controls.length; i++) {
        const r = sample.controls[i];
        expect(r.w, r.id + " remains visible").toBeGreaterThan(0);
        expect(r.x).toBeGreaterThanOrEqual(0); expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w).toBeLessThanOrEqual(844); expect(r.y + r.h).toBeLessThanOrEqual(390);
        if (previous) {
          expect(r.w, r.id + " width at BUTTON " + pct).toBeGreaterThanOrEqual(previous.controls[i].w - .5);
          expect(r.h, r.id + " height at BUTTON " + pct).toBeGreaterThanOrEqual(previous.controls[i].h - .5);
        }
        for (const b of sample.top) {
          const overlap = Math.max(0, Math.min(r.x + r.w, b.x + b.w) - Math.max(r.x, b.x)) *
            Math.max(0, Math.min(r.y + r.h, b.y + b.h) - Math.max(r.y, b.y));
          expect(overlap, r.id + " clears " + b.id).toBe(0);
        }
      }
      previous = sample;
    }
  });

  // Reset restores the independent button default, even after HUD SIZE changes.
  test("BUTTON SIZE uses its own default and can be reset", async ({ page }) => {
    await page.setViewportSize(LANDSCAPE);
    await boot(page);
    const state = () => page.evaluate(() => {
      const rev = document.getElementById("pm-btnscale-r");
      const row = document.getElementById("pm-btnscale").closest(".tune-row");
      return {
        over: !!(row && row.classList.contains("tune-over")),
        revertShown: !!(rev && !rev.hidden),
        // The RESOLVED axis, not the raw token: unset, --hud-btn-scale is a
        // calc() that a custom property never reduces, so it reads back as
        // "calc(0.9 * 1.25)". btnScale().pct is the number the slider and the
        // dock both act on.
        btn: window.__apex.btnScale().pct,
      };
    });

    // Phone controls default to 143.25%, independently of the readout scale.
    await page.evaluate(() => { window.__apex.hudScale(120); window.__apex.btnScale(null); });
    let st = await state();
    expect(st.over, "unset: no override marker").toBe(false);
    expect(st.revertShown, "unset: no revert button").toBe(false);
    expect(st.btn, "unset: independent touch default").toBe(143.25);
    await expect(page.locator("#pm-btnscale")).toHaveAttribute("aria-valuetext", "100%");
    await expect(page.locator("#pm-btnscale-v")).toHaveText("100%");

    await page.evaluate(() => window.__apex.btnScale(60));
    st = await state();
    expect(st.over, "set: the override marker appears").toBe(true);
    expect(st.revertShown, "set: the revert appears").toBe(true);
    expect(st.btn, "set: it is its own axis").toBe(60);

    // Dispatched IN-PAGE, for the reason the note above open() gives: the
    // settings sheet is not on screen in this test, so a locator click waits
    // 60 s for an actionable element that will never become visible. The
    // element's own .click() still runs the handler and still bubbles into the
    // <label> the button sits inside — which is the thing worth exercising,
    // since a handler that forgot preventDefault would hand the click to the
    // range input and move the very slider it was meant to reset.
    await page.evaluate(() => document.getElementById("pm-btnscale-r").click());
    st = await state();
    expect(st.btn, "revert restores the independent touch default").toBe(143.25);
    expect(st.over, "and clears its own marker").toBe(false);
    expect(st.revertShown, "and hides itself").toBe(false);

    // A later HUD change must leave the reset button size alone.
    await page.evaluate(() => window.__apex.hudScale(90));
    expect((await state()).btn, "HUD changes leave the button default unchanged").toBe(143.25);
  });

  // The mechanism itself. If these two ever start moving together the sliders
  // are back to being one knob, and every fit result above becomes a statement
  // about a size nobody can actually select.
  test("the two scales are independent", async ({ page }) => {
    await page.setViewportSize(LANDSCAPE);
    await boot(page);
    const read = () => page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      return { ui: cs.getPropertyValue("--ui-scale").trim(), hud: cs.getPropertyValue("--hud-scale").trim() };
    });

    await page.evaluate(() => { window.__apex.uiScale(100); window.__apex.hudScale(100); });
    expect(await read()).toEqual({ ui: "1", hud: "1" });

    await page.evaluate(() => window.__apex.uiScale(150));
    expect(await read(), "moving UI must not move the HUD").toEqual({ ui: "1.5", hud: "1" });

    await page.evaluate(() => window.__apex.hudScale(90));
    expect(await read(), "moving the HUD must not move the UI").toEqual({ ui: "1.5", hud: "0.9" });

    // Buttons are a third independent axis, with a 143.25% physical phone default.
    const btn = () => page.evaluate(() => window.__apex.btnScale().pct);
    await page.evaluate(() => window.__apex.btnScale(null));
    expect(await btn(), "unset, independent touch default").toBe(143.25);
    await page.evaluate(() => window.__apex.hudScale(120));
    expect(await btn(), "HUD changes leave default buttons unchanged").toBe(143.25);
    await page.evaluate(() => window.__apex.btnScale(60));
    expect(await btn(), "set, it is its own axis").toBe(60);
    expect(await read(), "and moving it must not move the HUD").toEqual({ ui: "1.5", hud: "1.2" });
    await page.evaluate(() => window.__apex.hudScale(90));
    expect(await btn(), "nor does the HUD move it back").toBe(60);
    await page.evaluate(() => window.__apex.btnScale(null));
    expect(await btn(), "null restores the button default").toBe(143.25);

    // Out of range clamps rather than throwing — a stored value from an older
    // build with a wider range must not be able to produce a 4x interface.
    const hi = await page.evaluate(() => window.__apex.uiScale(9999));
    expect(hi.pct).toBe(hi.max);

    // null is "forget it", not "set it to zero": the CSS default takes over and
    // nothing is left in the store to override it.
    const cleared = await page.evaluate(() => window.__apex.uiScale(null));
    expect(cleared.stored).toBeNull();
    expect(+(await read()).ui).toBeGreaterThan(0.5);
  });

  test("200% keeps title navigation reachable on phones and browser-zoom equivalents", async ({ page }) => {
    // Each cell names its contract. The never-scroll fit (#5150, UI contract
    // 2026-11-06 §3 rule 3, §4.1) is written for phone LANDSCAPE: js/ui/
    // title-layout.js fit() runs on wide shapes only, and the portrait band in
    // css/menu-destinations.css keeps its scroll fallback on purpose (the
    // portrait column is one door per row and scrolls to SETTINGS). So the
    // portrait cell keeps the ORIGINAL reachability contract (the 1.25 cap times BUTTONS SIZE, text
    // at the requested 200%, the column scrolls RACE into view) and the two
    // landscape cells carry the fit contract (no scroller, every door on screen).
    // Since #8337 row 2 (Bryce's pick A, 2026-12-04) a TOUCH cluster that no row tier fits at the 44 px paint floor
    // stops shrinking there and its column scrolls: 734x343 at 200% under this describe's coarse pointer is that
    // case (it shrank to 29.7 px doors before), so it carries the floor contract below; 960x469 still fits.
    const shapes = [
      ["phone portrait", { width: 393, height: 659 }, "scroll"],
      ["phone landscape", { width: 734, height: 343 }, "floor"],
      // 1920x937 content area at 200% browser zoom is approximately 960x469
      // CSS pixels. Browser zoom changes this viewport; DPR/render resolution do not.
      ["desktop at 200% browser zoom", { width: 960, height: 469 }, "fit"],
    ];

    for (const [name, viewport, contract] of shapes) {
      await page.setViewportSize(viewport);
      await page.goto("/");
      await page.waitForFunction(() => window.__apex && window.__apex.uiScale,
        null, { polling: 100, timeout: BOOT_MS });
      // THIS SHAPE'S 100% BASELINE: what RACE paints at UI SIZE 100 in this very
      // box, in screen px (own font-size × the cluster's zoom, the fit included).
      // The fit contract below is relative to it, not to a guessed zoom floor:
      // measured on 219157ca, 734x343 fitted to zoom 0.585 in one browser and
      // passed 0.7 in CI run 42303256107 (the base type differs by machine), so
      // a floor pinned the environment, not the contract. Frames, not wall
      // clock, as in the settle below; the fit lands two frames after a change
      // (ResizeObserver, then its rAF), and a frame that never comes is reported
      // as starvation.
      const baseline = await page.evaluate(async ({ frames, capMs }) => {
        window.__apex.uiScale(100);
        let starved = false;
        for (let n = 0; n < frames; n++) {
          let timer = 0;
          const framed = await Promise.race([
            new Promise((resolve) => requestAnimationFrame(() => resolve(true))),
            new Promise((resolve) => { timer = setTimeout(() => resolve(false), capMs); }),
          ]);
          clearTimeout(timer);
          if (!framed) { starved = true; break; }
        }
        const menu = document.getElementById("menu-buttons");
        const zoom = +getComputedStyle(menu).zoom;
        const raceFont = parseFloat(getComputedStyle(document.getElementById("mb-race")).fontSize);
        return { starved, zoom, fit: menu.style.getPropertyValue("--tf") || null, raceFont, racePainted: raceFont * zoom,
          uiScale: document.documentElement.style.getPropertyValue("--ui-scale") };
      }, { frames: 8, capMs: BOOT_MS });
      const baselineDump = JSON.stringify(baseline);
      expect(baseline.starved, `${name}: no animation frame within ${BOOT_MS} ms of uiScale(100) ${baselineDump}`).toBe(false);
      expect(baseline.racePainted, `${name}: RACE paints at 100% ${baselineDump}`).toBeGreaterThan(8);
      // DENSITY AND ZOOM SETTLE ARE FRAME CONTRACTS, NOT WALL-CLOCK ONES.
      //
      // Density: body[data-density] is written by SheetShape's --ui-scale
      // MutationObserver, which reclassifies in the NEXT animation frame
      // (js/ui/sheet-shape.js watchScale). Only the first shape ever waits on
      // it: that is the cold profile, where --ui-scale is still unset and the
      // body is "normal"; later shapes boot with the stored 200% and are
      // already compact.
      //
      // Zoom settle (#1256/#1270): every spec pins reduced motion, and
      // responsive.css answers it with a 0.01ms transition-duration on every
      // #overlay descendant, where transition-property is the initial `all` -
      // so zoom itself TRANSITIONS on #menu-brand and #menu-buttons. Until the
      // next frame services that transition, getComputedStyle().zoom returns
      // its START value, i.e. the zoom from before uiScale(200). On a coarse
      // pointer that is the 1.09 default (tokens.css): ship CI 37689983772 on
      // 76f1c6b93 read it twice ("brand geometry" 1.09 vs 1), and the buttons'
      // 1.25 cap asserted below races the same way.
      //
      // Both answers land within a frame or two of the write, but under load
      // the FRAMES are late, not the answers. Probed on this box (loadavg
      // 55-130): density flipped in the first frame after the write every time
      // (read as compact on frame 2 of the count below), yet that frame arrived
      // 13-39 s later - uiScale(200)'s own 200% relayout is a 3-12 s long
      // task, and the cold boot's tail adds a 9-26 s one behind it. The old
      // 5 s density wait and 10 s settle wait (their setTimeout polls starve the
      // same way) measured that backlog, not the code; with the first fixed,
      // the second timed out next, in the desktop shape.
      //
      // So write and count frames in ONE evaluate: compact, both elements
      // free of pending/running animations, and the brand at its compact zoom
      // within SETTLE_FRAMES rendered frames of the write is the contract,
      // with no wall clock in it. BOOT_MS caps only the wait for frames to
      // arrive at all (it is the cold-boot backlog being waited out), and that
      // case reports itself as starvation rather than as a wrong answer. The
      // cap is PER FRAME, measured from when that frame was requested: a
      // budget counted from before uiScale(200) let the synchronous relayout
      // spend it (157-335 s at loadavg 200-500), after which setTimeout(0)
      // beat every requestAnimationFrame and "starved" fired one frame in.
      // Eight, not six: the fit (#5150) lands two frames after the zoom
      // change (the ResizeObserver fires after the next layout and schedules
      // one rAF), and the fit cells below settle on its outcome too.
      const SETTLE_FRAMES = 8;
      const settle = await page.evaluate(async ({ frames, capMs, fitted }) => {
        const t0 = performance.now();
        window.__apex.uiScale(200);
        const snap = () => {
          const anims = ["menu-brand", "menu-buttons"].flatMap((id) => {
            const el = document.getElementById(id);
            if (!el) return [id + ":missing"];
            // Mask transitions are PAINT-ONLY (#3606): reduced motion gives every #overlay
            // descendant a 0.01ms `transition: all`, so each ScrollFade sf-* class flip on
            // #menu-buttons (its 48 ms mutation timer or a ResizeObserver frame, either of
            // which can land in any frame of the count) starts a fresh -webkit-mask-* /
            // mask-size transition. They change no box, so they are not part of the zoom
            // settle this counts, and the geometry asserted below cannot see them.
            return el.getAnimations().filter((a) => a.pending || a.playState === "running")
              .filter((a) => !/mask/.test(a.transitionProperty || ""))
              .map((a) => id + ":" + (a.transitionProperty || a.animationName || "?"));
          });
          const brand = document.getElementById("menu-brand");
          const brandZoom = brand ? +getComputedStyle(brand).zoom : NaN;
          const density = document.body.dataset.density;
          // A fit cell has settled only once the fit has landed: the cluster
          // no longer scrolls in either axis. CI run 42303256107 (de86b559)
          // read 960x469 one frame early — zoom 1.25, no --tf, 4px of scroll.
          const menu = document.getElementById("menu-buttons");
          const scrollY = menu ? menu.scrollHeight - menu.clientHeight : NaN;
          const scrollX = menu ? menu.scrollWidth - menu.clientWidth : NaN;
          const fitLanded = fitted === "floor" ? menu?.getAttribute("data-home-floor") === "scroll" && scrollX <= 1
            : !fitted || (scrollY <= 1 && scrollX <= 1);
          // ...and "does not scroll" is not "the fit has run" (#5578): the five-row touch cluster at the new zoom
          // overflows the VIEWPORT without scrolling, so frame 0 read ok with the 100 % --tf still on it (CI run
          // 43989398592: fit 0.971 at zoom 1.49, six doors off screen). That only waited before because every label
          // lagged its door by a frame under reduced motion. The fit lands by the third frame after a change
          // (ResizeObserver in one frame, its rAF in the next, read in the one after), so a fit cell is settled
          // once the cluster's fit and extents have stood still for QUIET frames in a row.
          const key = menu ? [menu.style.getPropertyValue("--tf"), menu.getAttribute("data-home-rows"), menu.getAttribute("data-home-floor"),
            getComputedStyle(menu).zoom, scrollY, scrollX, density].join("|") : "";
          return { density, anims, brandZoom, scrollY, scrollX, key,
            ok: density === "compact" && anims.length === 0 && Math.abs(brandZoom - 1) < 0.001 && fitLanded };
        };
        const QUIET = fitted ? 3 : 0;
        let n = 0, starved = false, compactAt = -1, maxFrameMs = 0, quiet = 0, s = snap();
        if (s.density === "compact") compactAt = 0;
        while (!(s.ok && quiet >= QUIET) && n < frames + QUIET) {
          const before = s.key;
          const asked = performance.now();
          let timer = 0;
          const framed = await Promise.race([
            new Promise((resolve) => requestAnimationFrame(() => resolve(true))),
            new Promise((resolve) => { timer = setTimeout(() => resolve(false), capMs); }),
          ]);
          clearTimeout(timer);
          maxFrameMs = Math.max(maxFrameMs, Math.round(performance.now() - asked));
          if (!framed) { starved = true; break; }
          n++;
          s = snap();
          quiet = s.key === before ? quiet + 1 : 0;
          if (compactAt < 0 && s.density === "compact") compactAt = n;
        }
        return { ...s, frames: n, quiet, compactAt, starved, maxFrameMs, ms: Math.round(performance.now() - t0),
          uiScale: document.documentElement.style.getPropertyValue("--ui-scale") };
      }, { frames: SETTLE_FRAMES, capMs: BOOT_MS, fitted: contract === "scroll" ? false : contract });
      const settleDump = JSON.stringify(settle);
      expect(settle.starved, `${name}: no animation frame within ${BOOT_MS} ms of uiScale(200) `
        + "(main thread starved, not a layout answer) " + settleDump).toBe(false);
      expect(settle.density, `${name}: body is compact within ${SETTLE_FRAMES} frames of uiScale(200) `
        + settleDump).toBe("compact");
      expect(settle.anims, `${name}: brand/buttons zoom transitions retire within ${SETTLE_FRAMES} frames `
        + settleDump).toEqual([]);

      // THE BOX IS THE LAW (#5150, UI contract 2026-11-06 §3 rules 2-3): the
      // compact cap (1.25) is the REQUEST, and js/ui/title-layout.js fit()
      // multiplies it by --tf, the zoom that keeps the whole cluster inside
      // the overlay's content box with no scroller. Until #5152 this pinned
      // the cap itself (1.25) and let the column scroll. This project is
      // Desktop Chrome (a fine pointer, body.desktop), so the cluster here is
      // the compact DESKTOP title — 16 doors in 7 rows, height-bound in a
      // 343px box — and the phone-only column rule in css/menu-destinations.css
      // never reaches it: on 219157ca one browser read 734x343 fit 0.468 →
      // zoom 0.585 with RACE at 18.7 painted px against 15.5 at 100%, and
      // 960x469 fit 0.693 → zoom 0.866, 27.7 against 18.0. A setting that
      // cannot fit shrinks until it does (D-030); what 200% owes the player is
      // that it never paints SMALLER than 100% in the same box. Contract here,
      // fit cells: geometry == cap × fit, never above the cap, RACE paints no
      // smaller than this shape's 100% baseline, the 200% request lands in the
      // cluster's own px, the cluster fits in both axes and every destination
      // sits inside the viewport.
      const scale = await page.evaluate(() => {
        const menu = document.getElementById("menu-buttons");
        const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
        const doors = [...menu.querySelectorAll(".bigbtn")].filter((b) => !b.hidden && b.getClientRects().length);
        const off = doors.filter((b) => {
          const r = b.getBoundingClientRect();
          return r.top < -1 || r.left < -1 || r.bottom > vh + 1 || r.right > vw + 1;
        }).map((b) => b.id);
        return {
          requested: getComputedStyle(document.documentElement).getPropertyValue("--ui-scale").trim(),
          brandGeometry: getComputedStyle(document.getElementById("menu-brand")).zoom,
          // The brand's own geometry is TITLE SIZE x its fit (css/menu-destinations.css); a phone ships TITLE SIZE
          // 108 (js/ui/title-layout.js PHONE_WIDE), so the compact brand is that size, never the 200 % request.
          brandSize: (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--tl-title-size")) || 1)
            * (parseFloat(document.getElementById("menu-brand").style.getPropertyValue("--tf")) || 1),
          geometry: getComputedStyle(menu).zoom,
          fit: parseFloat(menu.style.getPropertyValue("--tf")) || 1,
          raceFont: parseFloat(getComputedStyle(document.getElementById("mb-race")).fontSize),
          scrollY: menu.scrollHeight - menu.clientHeight, scrollX: menu.scrollWidth - menu.clientWidth,
          doors: doors.length, off, floor: menu.getAttribute("data-home-floor"),
          under44: doors.filter((b) => b.getBoundingClientRect().height < 44).map((b) => b.id),
          // BUTTONS SIZE multiplies the cap (css/menu-destinations.css `max(1, --tl-btns-size)`); off the wide
          // shape a title layout's compact rule multiplies it raw (css/responsive.css, #5976 188f049e).
          doorSize: document.body.dataset.shape === "wide" ? Math.max(1, TitleLayout.current("wide").btns.size / 100)
            : document.documentElement.hasAttribute("data-title-layout") ? parseFloat(getComputedStyle(menu).getPropertyValue("--tl-btns-size")) || 1 : 1,
        };
      });
      scale.racePainted = scale.raceFont * +scale.geometry;
      scale.baseline = baseline.racePainted;
      const scaleDump = JSON.stringify(scale);
      expect(scale.requested, `${name}: the preference remains honest`).toBe("2");
      expect(+scale.brandGeometry, `${name}: decorative brand geometry stays compact (TITLE SIZE x fit)`).toBeCloseTo(scale.brandSize, 3);
      expect(scale.doors, `${name}: destinations are measured ${scaleDump}`).toBeGreaterThan(5);
      if (contract === "fit") {
        expect(+scale.geometry, `${name}: compact geometry is the cap times the fit ${scaleDump}`).toBeCloseTo(1.25 * scale.doorSize * scale.fit, 2);
        expect(+scale.geometry, `${name}: the fit never grows the cap ${scaleDump}`).toBeLessThanOrEqual(1.25 * scale.doorSize + 0.001);
        // Both readings here are the compact layout (a phone-sized box is
        // compact at 100% too), so this compares like with like and holds with
        // room: CI run 42303256107 read 18.7 vs 15.5 at 734x343 and 27.7 vs
        // 18.0 at 960x469. The one percent covers the fit's margin (half a
        // percent on its first pass, title-layout.js) and nothing else. The
        // desktop windows (next test) cannot make this comparison: 200% flips
        // them to the compact layout and 100% is the normal column.
        expect(scale.racePainted, `${name}: 200% never paints RACE smaller than this box's 100% ${scaleDump}`)
          .toBeGreaterThanOrEqual(baseline.racePainted * 0.99);
        // The 200% request lands in the cluster's own units: the 1.25 cap takes
        // its share and text takes the residual 1.6, the fit scales the paint
        // uniformly. Relative to this box's own 100% label since #5199: the pin
        // was 26.4 own px, which is 1.6 x the 16.5 px label of the composition
        // #5199 replaced; the eight-row Home's label is smaller at 100% (12.58
        // own px in CI run 42737932108, 20.128 at 200% = 1.6 x exactly).
        expect(scale.raceFont, `${name}: control text carries the requested 200% in its own px ${scaleDump}`).toBeGreaterThanOrEqual(baseline.raceFont * 1.6 * 0.999);
        expect(scale.scrollY, `${name}: the fitted cluster has no vertical scroller ${scaleDump}`).toBeLessThanOrEqual(1);
        expect(scale.scrollX, `${name}: the fitted cluster has no horizontal scroller ${scaleDump}`).toBeLessThanOrEqual(1);
        expect(scale.off, `${name}: every destination is on screen without scrolling ${scaleDump}`).toEqual([]);
      } else if (contract === "floor") {
        // The touch floor (#8337): the fit stops at 44 painted px and the column scrolls; never a smaller door.
        expect(scale.floor, `${name}: the cluster holds the floor and scrolls ${scaleDump}`).toBe("scroll");
        expect(+scale.geometry, `${name}: compact geometry is the cap times the fit ${scaleDump}`).toBeCloseTo(1.25 * scale.doorSize * scale.fit, 2);
        expect(+scale.geometry, `${name}: the fit never grows the cap ${scaleDump}`).toBeLessThanOrEqual(1.25 * scale.doorSize + 0.001);
        expect(scale.raceFont, `${name}: control text carries the requested 200% in its own px ${scaleDump}`).toBeGreaterThanOrEqual(baseline.raceFont * 1.6 * 0.999);
        expect(scale.under44, `${name}: no door paints under 44 px ${scaleDump}`).toEqual([]);
        expect(scale.scrollX, `${name}: the column never scrolls sideways ${scaleDump}`).toBeLessThanOrEqual(1);
      } else {
        // Portrait: no fit runs (--tf stays 1), the cap is the geometry, the
        // text paints at the requested 200%, and the column scrolls (the click
        // below proves RACE reachable).
        expect(scale.fit, `${name}: portrait is not fitted ${scaleDump}`).toBe(1);
        expect(+scale.geometry, `${name}: compact geometry is the cap times BUTTONS SIZE ${scaleDump}`).toBeCloseTo(1.25 * scale.doorSize, 2);
        expect(scale.raceFont * +scale.geometry,
          `${name}: control text still paints at the requested 200% ${scaleDump}`).toBeGreaterThanOrEqual(33);
        expect(scale.scrollX, `${name}: the column never scrolls sideways ${scaleDump}`).toBeLessThanOrEqual(1);
      }

      // A real locator click asks Chromium to scroll the control into view. The
      // old nested 2x geometry timed out here in phone portrait even though the
      // DOM-only fit probe declared the screen clean.
      const target = await page.evaluate(async () => {
        const menu = document.getElementById("menu-buttons");
        const race = document.getElementById("mb-race");
        race.scrollIntoView({ block: "center" });
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const r = race.getBoundingClientRect();
        const m = menu.getBoundingClientRect();
        return {
          scrollable: menu.scrollHeight > menu.clientHeight + 1,
          inside: r.top >= m.top - 1 && r.bottom <= m.bottom + 1,
          x: r.left + r.width / 2, y: r.top + r.height / 2,
        };
      });
      expect(target.inside, `${name}: RACE can be scrolled fully into view`).toBe(true);
      await page.mouse.click(target.x, target.y);
      await expect(page.locator("#select")).toBeVisible();
    }
  });

  // DESKTOP-SIZED WINDOWS AT 200% NEVER HIT THE 1.25 CAP (that media query is
  // max-width 899 / max-height 699), so #menu-buttons requests the full 2x - and
  // the compact-wide live Home used to zoom its door groups by --ui-scale AGAIN
  // on top (#1238's display:contents leftover): 4x geometry on 1280x742. CAREER's
  // save line and CONTINUE's ran past the viewport's right edge and RACE sat
  // ~950px down a 742px window. Since #5152 (#5150) the 2x is a REQUEST and the
  // fit in js/ui/title-layout.js is the law: the 2x column was ~1300px in a
  // 742px window and fitted at zoom 1.14 (CI run 42285504262 on e144a336), and
  // 1920x1080 has no room either. Both windows sit where 2x of the door column
  // is about the box, and the two readings are two LAYOUTS: at 200% the body's
  // own height (742/2 = 371, 1080/2 = 540) is under --compact-at 600, so the
  // title flips to the compact layout (column hero, 2-column grid, ~1100 own px
  // for 17 doors) while 100% is the normal desktop column (867 own px). Which
  // one puts RACE larger per box px is the machine's fonts: run 42306477326 on
  // 2bab534e read 200%/100% = 1.028 at 1280x742 and 0.978 at 1920x1080; one
  // steward's browser read 0.964 and 0.956 for the same cells, the fit landing
  // in ONE pass with the box filled to 1.000. A "200% paints no smaller than
  // 100%" pin at these windows measures the environment, not the code (the
  // fourth such pin on this spec). Contract here, the one the code promises
  // (D-030: a request that cannot fit shrinks UNTIL it fits, not further): one
  // zoom (2 × --tf, never above 2); the text carries the 200% request in its
  // own px, no smaller than at 100%; or, with room to spare (fit 1), RACE
  // paints larger than 100%; every door subtitle inside its door
  // and the viewport; RACE on screen without scrolling; the whole column on
  // screen with no scroller. Making 200% paint LARGER than 100% in these
  // windows means fewer rows in the desktop compact title (three door
  // columns), the UI rebuild's lane (#5153 / #5160), not a never-scroll fix.
  test("200% home doors keep subtitles inside the door and RACE on screen on desktop windows", async ({ page }) => {
    const SETTLE_FRAMES = 8;   // the fit lands two frames after the change (see the phone test)
    for (const viewport of [{ width: 1280, height: 742 }, { width: 1920, height: 1080 }]) {
      const name = `${viewport.width}x${viewport.height}`;
      await page.setViewportSize(viewport);
      await page.goto("/");
      await page.waitForFunction(() => window.__apex && window.__apex.uiScale,
        null, { polling: 100, timeout: BOOT_MS });
      // This window's 100% baseline (as in the phone test): RACE's own font
      // size and painted size at UI SIZE 100, fit included, eight frames after
      // the write — on the SAME doors the 200% reading below gets (CONTINUE
      // shown, returning-player subtitles), so the two readings differ only in
      // the request.
      const baseline = await page.evaluate(async ({ frames, capMs }) => {
        const cont = document.getElementById("mb-continue");
        if (cont) cont.hidden = false;
        const cs = document.getElementById("mb-continue-sub");
        if (cs) cs.textContent = "2026 · ROUND 1 · BAHRAIN INTERNATIONAL CIRCUIT";
        const ks = document.getElementById("mb-career-sub");
        if (ks) ks.textContent = "YOU · ALPINE · 2026 R1 · SAKHIR";
        window.__apex.uiScale(100);
        let starved = false;
        for (let n = 0; n < frames; n++) {
          let timer = 0;
          const framed = await Promise.race([
            new Promise((resolve) => requestAnimationFrame(() => resolve(true))),
            new Promise((resolve) => { timer = setTimeout(() => resolve(false), capMs); }),
          ]);
          clearTimeout(timer);
          if (!framed) { starved = true; break; }
        }
        const menu = document.getElementById("menu-buttons");
        const zoom = +getComputedStyle(menu).zoom;
        const raceFont = parseFloat(getComputedStyle(document.getElementById("mb-race")).fontSize);
        return { starved, zoom, fit: menu.style.getPropertyValue("--tf") || null, raceFont, racePainted: raceFont * zoom };
      }, { frames: 8, capMs: BOOT_MS });
      const baselineDump = JSON.stringify(baseline);
      expect(baseline.starved, `${name}: no animation frame within ${BOOT_MS} ms of uiScale(100) ${baselineDump}`).toBe(false);
      expect(baseline.racePainted, `${name}: RACE paints at 100% ${baselineDump}`).toBeGreaterThan(8);
      // Same frame contract as the phone test above: write, then count
      // rendered frames until compact + no zoom transition is pending and the
      // fit has landed (the column no longer scrolls).
      // The returning-player strings (refreshCareerButton writes the same
      // nodes) are in place from the baseline, long enough to need their
      // ellipsis.
      const settle = await page.evaluate(async ({ frames, capMs }) => {
        window.__apex.uiScale(200);
        const snap = () => {
          const anims = ["menu-brand", "menu-buttons"].flatMap((id) => {
            const el = document.getElementById(id);
            if (!el) return [id + ":missing"];
            return el.getAnimations().filter((a) => a.pending || a.playState === "running")
              .filter((a) => !/mask/.test(a.transitionProperty || ""))   // paint-only (#3606, see the phone test)
              .map((a) => id + ":" + (a.transitionProperty || a.animationName || "?"));
          });
          const menu = document.getElementById("menu-buttons");
          const zoom = +getComputedStyle(menu).zoom;
          const fit = parseFloat(menu.style.getPropertyValue("--tf")) || 1;
          const density = document.body.dataset.density;
          const scrollY = menu.scrollHeight - menu.clientHeight;
          const raceFont = parseFloat(getComputedStyle(document.getElementById("mb-race")).fontSize);
          // The fitted cluster against the overlay's content box (the box fit()
          // measures): painted content extent over the box, the binding axis.
          const ov = document.getElementById("overlay");
          const o = ov.getBoundingClientRect(), ocs = getComputedStyle(ov), px = (v) => parseFloat(v) || 0;
          const boxH = o.height - px(ocs.paddingTop) - px(ocs.paddingBottom);
          const boxW = o.width - px(ocs.paddingLeft) - px(ocs.paddingRight);
          const fill = Math.max(menu.scrollHeight * zoom / boxH, menu.scrollWidth * zoom / boxW);
          // Settled: the zoom is the request times the fit the last frame
          // wrote, and the fit has landed (no scroller left to shrink away).
          return { density, anims, zoom, fit, scrollY, raceFont, racePainted: raceFont * zoom, fill: +fill.toFixed(4),
            boxH: +boxH.toFixed(1), boxW: +boxW.toFixed(1),
            ok: density === "compact" && anims.length === 0 && Math.abs(zoom - 2 * fit) < 0.001 && scrollY <= 1 };
        };
        let n = 0, starved = false, s = snap();
        while (!s.ok && n < frames) {
          let timer = 0;
          const framed = await Promise.race([
            new Promise((resolve) => requestAnimationFrame(() => resolve(true))),
            new Promise((resolve) => { timer = setTimeout(() => resolve(false), capMs); }),
          ]);
          clearTimeout(timer);
          if (!framed) { starved = true; break; }
          n++;
          s = snap();
        }
        // One more rendered frame so layout reflects the settled zoom.
        if (!starved) await new Promise((resolve) => requestAnimationFrame(() => resolve(true)));
        return { ...s, frames: n, starved };
      }, { frames: SETTLE_FRAMES, capMs: BOOT_MS });
      settle.baseline = { raceFont: baseline.raceFont, racePainted: baseline.racePainted, fit: baseline.fit };
      const dump = JSON.stringify(settle);
      expect(settle.starved, `${name}: no animation frame within ${BOOT_MS} ms (starved, not a layout answer) ${dump}`).toBe(false);
      expect(settle.density, `${name}: compact within ${SETTLE_FRAMES} frames ${dump}`).toBe("compact");
      expect(settle.anims, `${name}: zoom transitions retire within ${SETTLE_FRAMES} frames ${dump}`).toEqual([]);
      expect(settle.zoom, `${name}: desktop geometry is the requested 2x times the fit ${dump}`).toBeCloseTo(2 * settle.fit, 2);
      expect(settle.zoom, `${name}: the fit never grows the request ${dump}`).toBeLessThanOrEqual(2.001);
      expect(settle.raceFont, `${name}: control text carries the 200% request in its own px, no smaller than at 100% ${dump}`)
        .toBeGreaterThanOrEqual(baseline.raceFont - 0.01);
      // HOW MUCH OF THE BOX THE FIT USES IS NOT PINNED (`fill` in the dump is
      // evidence): fit() is a monotone shrink from the unfitted ratio, and a
      // smaller zoom makes the cluster wider in its own px, so wrapped rows
      // collapse and the content can land short of the box — CI run
      // 42317930151 on efc3f57b read 1280x742 fitted to 0.57 filling 90.8 %
      // (one steward's browser: 0.514, 0.9994). Growing the zoom back cannot be
      // measured by overflow: the cluster is a flex column, so a larger zoom
      // SQUEEZES the doors below their natural height instead of overflowing
      // (measured --tf 0.514 → 0.6: scrollHeight 698 → 598 own px, bottom
      // pinned at the box, no scroller). "As big as fits" needs a
      // natural-height measure; that is the UI rebuild's lane (#5153).
      if (settle.fit >= 1) {
        expect(settle.racePainted, `${name}: with room to spare, 200% paints RACE larger than 100% ${dump}`)
          .toBeGreaterThan(baseline.racePainted);
      }

      const fit = await page.evaluate(() => {
        const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
        const menu = document.getElementById("menu-buttons");
        const mz = menu.currentCSSZoom;
        const doubled = ["menu-hero", "menu-retention", "menu-primary", "menu-explore", "menu-secondary"]
          .map((id) => document.getElementById(id))
          // display:contents groups (the dense Home) have no box and so no zoom of their own: nothing to double.
          .filter((el) => el && getComputedStyle(el).display !== "contents" && typeof el.currentCSSZoom === "number" && Math.abs(el.currentCSSZoom - mz) > 0.001)
          .map((el) => `${el.id}:${el.currentCSSZoom}`);
        const over = [];
        let subs = 0;
        for (const btn of menu.querySelectorAll(".bigbtn")) {
          if (btn.hidden || !btn.getClientRects().length) continue;
          const b = btn.getBoundingClientRect();
          for (const sub of btn.querySelectorAll(".mb-sub")) {
            if (getComputedStyle(sub).display === "none" || !sub.getClientRects().length) continue;
            subs++;
            const r = sub.getBoundingClientRect();
            if (r.right > b.right + 1 || r.right > vw + 1) {
              over.push(`${btn.id} sub R${r.right.toFixed(1)} door R${b.right.toFixed(1)} vw ${vw}`);
            }
          }
        }
        const race = document.getElementById("mb-race").getBoundingClientRect();
        const m = menu.getBoundingClientRect();
        // The doors below RACE used to run past the fold at 2x and the column
        // scrolled to them; the fit (#5150) now keeps the whole column inside
        // the box, so the last door is on screen with NOTHING scrolled.
        const doors = [...menu.querySelectorAll(".bigbtn")].filter((b) => !b.hidden && b.getClientRects().length);
        const last = doors.reduce((a, b) => (b.getBoundingClientRect().bottom > a.getBoundingClientRect().bottom ? b : a));
        const overflowY = getComputedStyle(menu).overflowY;
        const overflows = menu.scrollHeight > menu.clientHeight + 1;
        const lr = last.getBoundingClientRect();
        const reach = {
          last: last.id, overflowY, overflows, scrollTop: menu.scrollTop,
          lastRect: [lr.top, lr.bottom].map((v) => +v.toFixed(1)),
          ok: !overflows && menu.scrollTop === 0 && lr.bottom <= Math.min(vh, m.bottom) + 1 && lr.top >= -1,
        };
        return {
          doubled, over, subs, reach,
          race: [race.top, race.bottom, race.left, race.right].map((v) => +v.toFixed(1)),
          menu: [m.top, m.bottom, menu.scrollTop, menu.scrollHeight, menu.clientHeight].map((v) => +v.toFixed(1)),
          raceInView: race.top >= Math.max(0, m.top) - 1 && race.bottom <= Math.min(vh, m.bottom) + 1
            && race.left >= -1 && race.right <= vw + 1,
        };
      });
      const fitDump = JSON.stringify(fit);
      expect(fit.doubled, `${name}: door groups do not zoom on top of #menu-buttons ${fitDump}`).toEqual([]);
      expect(fit.subs, `${name}: the save-line subtitles are measured ${fitDump}`).toBeGreaterThan(0);
      expect(fit.over, `${name}: every door subtitle ends inside its door and the viewport ${fitDump}`).toEqual([]);
      expect(fit.raceInView, `${name}: RACE is on screen without scrolling ${fitDump}`).toBe(true);
      expect(fit.reach.ok, `${name}: the whole door column is on screen with no scroller ${fitDump}`).toBe(true);
    }
  });

  // applyScale() (js/game.js) runs on every boot, reading straight from
  // localStorage — the slider's own oninput can't produce an out-of-range value
  // (the native <input type=range> clamps .value on assignment), but a value
  // outside [50,150] can still reach apex26.uiScale/hudScale from a direct edit
  // or an older build with a different range. The CSS custom property that
  // actually sets the on-screen size used to be read from that RAW number
  // instead of the already-clamped percentage the slider itself displays — the
  // slider would show a sane value while the real render used whatever was
  // stored, unbounded.
  test("an out-of-range stored scale clamps the applied CSS property, not just the slider label", async ({ page }) => {
    await page.setViewportSize(LANDSCAPE);
    // This test referenced `read` from "the two scales are independent" above,
    // a `const` local to THAT test's own callback — plain JS lexical scoping
    // never made it visible here, in any run order, on any worker. Not a
    // flake: a ReferenceError on the one assertion that reaches it, every time
    // this test actually runs. Each `test()` gets its own `page`, so the fix is
    // to redeclare it here rather than hoist it to describe scope, which would
    // capture whichever page happened to be in scope when the describe body
    // itself ran (none — describe bodies run before any page exists).
    const read = () => page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      return { ui: cs.getPropertyValue("--ui-scale").trim(), hud: cs.getPropertyValue("--hud-scale").trim() };
    });
    await page.addInitScript(() => {
      localStorage.setItem("apex26.uiScale", "500");
      localStorage.setItem("apex26.hudScale", "-40");
    });
    await boot(page);
    // Bounds come from the LIVE API, not literals: this test was written when
    // SCALE_MAX was 150, a merge later moved the constants to 50..175 without
    // touching the expectations here, and the test sat silently broken (it is
    // not in the CI gate). Reading __apex.uiScale().min/max keeps it honest
    // through any future range change.
    const bounds = await page.evaluate(() => {
      const u = __apex.uiScale(), h = __apex.hudScale();
      return { min: h.min, max: u.max };   // HUD SIZE floors at its own 70 % text minimum
    });
    const cs = await page.evaluate(() => {
      const s = getComputedStyle(document.documentElement);
      return { ui: s.getPropertyValue("--ui-scale").trim(), hud: s.getPropertyValue("--hud-scale").trim() };
    });
    expect(cs.ui, `500 must clamp to SCALE_MAX (${bounds.max}%)`).toBe(String(bounds.max / 100));
    expect(cs.hud, `-40 must clamp to SCALE_MIN (${bounds.min}%)`).toBe(String(bounds.min / 100));

    // The slider's own displayed value/label must read the SAME clamped number,
    // not merely a different-but-also-safe one — this is the invariant that
    // broke: the readout was always correct even while the applied CSS was not.
    const shown = await page.evaluate(() => ({
      uiInput: document.getElementById("pm-uiscale").value,
      uiLabel: document.getElementById("pm-uiscale-v").textContent,
      hudInput: document.getElementById("pm-hudscale").value,
      hudLabel: document.getElementById("pm-hudscale-v").textContent,
    }));
    expect(shown).toEqual({
      uiInput: String(bounds.max), uiLabel: Math.round(bounds.max * 100 / 70) + "%",
      hudInput: String(bounds.min), hudLabel: bounds.min + "%",
    });
  });

  test("SETTINGS is a door-index stack that pops BACK to home", async ({ page }) => {
    await page.setViewportSize(LANDSCAPE);
    await boot(page);
    await page.locator("#mb-settings").click();
    await expect(page.locator("#pm-settings-index")).toBeVisible();
    await page.locator("#pm-open-display").click();
    await expect(page.locator("#pm-panel-display")).toBeVisible();
    await expect(page.locator("#pm-settings-index")).toBeHidden();
    await expect(page.locator("#pm-panel-controls")).toBeHidden();
    const wide = await page.evaluate(() => {
      const layout = getComputedStyle(document.getElementById("pm-settings-body"));
      return { layoutCols: layout.gridTemplateColumns.split(" ").length };
    });
    expect(wide.layoutCols).toBe(1);
    await page.locator("#pm-settings-close").click();
    await expect(page.locator("#pm-settings-index")).toBeVisible();
    await expect(page.locator("#pm-panel-display")).toBeHidden();
    await expect(page.locator("#pmsettings")).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    const narrow = await page.evaluate(() => {
      const layout = getComputedStyle(document.getElementById("pm-settings-body"));
      return { layoutCols: layout.gridTemplateColumns.split(" ").length };
    });
    expect(narrow.layoutCols).toBe(1);
    await page.locator("#pm-open-controls").click();
    await expect(page.locator("#pm-panel-controls")).toBeVisible();
    await page.locator("#pm-settings-close").click();
    await expect(page.locator("#pm-settings-index")).toBeVisible();
  });

  // HUD SIZE is half the feature, so it gets the same containment test — one
  // race load, measured at each size, because building a circuit under
  // SwiftShader is by far the most expensive thing in this file.
  test("the HUD clusters stay on screen at every size", async ({ page }) => {
    test.slow();   // building a circuit under SwiftShader is the cost here
    await boot(page);
    await page.evaluate(() => window.__apex.race("bahrain"));
    // Wait for the TRACK, not for `state === "race"`. Measured: race() leaves the
    // state at "count", and the line that makes it "race" is the go() below — so
    // waiting for "race" here could never succeed and burned its whole timeout,
    // every run, before doing any of the work. waitForFunction polls on rAF and
    // this page's rAF rate collapses to ~2/s under SwiftShader (see the flag
    // comment in playwright.config.js), which is why a dead wait is expensive
    // rather than merely wrong. MEASURED, this test end to end: 12.1 min with
    // the dead wait and the GL draw running, 6.2 min with the draw skipped,
    // 16.4 s with both fixed. The wait was the dominant term by a long way —
    // far more than the 30 s it costs when driven outside the runner, because
    // Playwright's own polling is on the same starved rAF clock.
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: 60_000 });
    await page.evaluate(() => {
      // HEADLESS, because this test measures getBoundingClientRect on four DOM
      // clusters and never looks at a pixel. Leaving the GL draw on made it cost
      // 12.1 MINUTES alone on a quiet box — against a 360 s budget, so it failed
      // on the clock while every assertion in it passed. updateHud() is a SIBLING
      // of render() in the frame loop rather than a call inside it, so skipping
      // the draw leaves the HUD DOM updating exactly as before and nothing this
      // test asserts can move. The circuit build stays: the layout under test is
      // the in-race one, and there is no cheaper way to be in a race.
      window.__apex.headless(true);
      window.__apex.go(); window.__apex.jump(0.3, 50);
    });
    // No settle (was 600 ms): go() makes the state "race" synchronously, and
    // jump() then runs refreshHud(true) — a forced, synchronous HUD tick with its
    // fitHud pass (js/agent/apex.js) — before this evaluate returns.

    const CLUSTERS = [".hud-top", ".hud-bottom", "#minimap", ".dock"];
    let dockSeen = false;
    for (const pct of SCALES) {
      // The fit caps (--hud-z-*) follow HUD SIZE on the next 10 Hz HUD tick;
      // re-jumping to the same spot forces that tick synchronously (jump() ->
      // refreshHud(true), the idiom camera() uses for hud-layout.spec) instead
      // of sleeping for it (was 200 ms).
      await page.evaluate((p) => { window.__apex.hudScale(p); window.__apex.jump(0.3, 50); }, pct);
      const boxes = await page.evaluate((sels) => {
        const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
        return sels.map((s) => {
          const e = document.querySelector(s);
          if (!e) return { s, missing: true };
          const b = e.getBoundingClientRect();
          if (!b.width || !b.height) return { s, hidden: true };
          return { s, over: [b.left < -1 ? "L" : "", b.right > vw + 1 ? "R" : "",
                             b.top < -1 ? "T" : "", b.bottom > vh + 1 ? "B" : ""].filter(Boolean).join("") };
        });
      }, CLUSTERS);
      for (const b of boxes) {
        if (b.missing || b.hidden) continue;
        if (b.s === ".dock") dockSeen = true;
        expect(b.over, `${b.s} @${pct}% hangs off the ${b.over} edge`).toBe("");
      }
      // THE HUD AXIS HAS ITS OWN WCAG FLOOR. The dock zooms by the RAW
      // --hud-scale and its local --tap/--hold literals used to shadow the
      // floored global token — BOOST painted 21.6px at HUD SIZE 40% and the
      // matrix never saw it (the in-race audit cells were blind to a body-
      // class leak). getBoundingClientRect is PAINTED px under zoom, which is
      // exactly the space the 24px requirement lives in. Only asserted while
      // the dock is visible; the dockSeen guard below stops that from ever
      // becoming a silent skip of the whole feature.
      const taps = await page.evaluate(() => {
        const out = [];
        for (const id of ["btn-boost", "btn-ot", "btn-brake", "shift-up", "btn-steer-left"]) {
          const e = document.getElementById(id);
          if (!e) continue;
          const b = e.getBoundingClientRect();
          if (b.width && b.height) out.push({ id, min: Math.min(b.width, b.height) });
        }
        return out;
      });
      for (const t of taps) {
        expect(t.min, `#${t.id} @HUD ${pct}% paints ${t.min.toFixed(1)}px — under the 24px floor`)
          .toBeGreaterThanOrEqual(23.5);
      }
    }
    // A dock that never rendered means this touch context stopped being a
    // touch context and every tap assertion above was vacuous — the silent
    // skip this sweep used to allow. Fail loudly instead.
    expect(dockSeen, "the touch dock was never visible in a hasTouch context").toBe(true);
  });
});


test.describe("Broadcast map control clearance", () => {
  test.use({ ...uiTestOptions({ touch: true, viewport: W844, deviceScaleFactor: 1 }) });
  test("unplaced map clears tall left pedals while custom placement and dimensions survive", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("apex26.steerMode", JSON.stringify("tilt"));
      localStorage.setItem("apex26.hudProfile", JSON.stringify("broadcast"));
      localStorage.removeItem("apex26.hudLayout");
    });
    await boot(page);
    await page.evaluate(() => { __apex.headless(true); __apex.race("bahrain"); });
    await page.waitForFunction(() => __apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => {
      __apex.go(); __apex.park(.18);
      for (const [key,value] of [["--sal","47px"],["--sar","0px"],["--sab","21px"]]) document.documentElement.style.setProperty(key,value);
    });
    for (const hud of [70, 200]) for (const btn of [125, 150, 300]) {
      await page.evaluate(({hud,btn}) => { __apex.hudScale(hud); __apex.btnScale(btn); __apex.camera("chase"); __apex.jump(.18,60,0); }, {hud,btn});
      await waitHudControlsStable(page);
      const result = await page.evaluate(() => {
        const rect = e => { const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}; };
        const map=document.getElementById("minimap"), before=rect(map), stored=localStorage.getItem("apex26.hudLayout");
        const controls=Array.from(document.querySelectorAll(".touchbtn, #pausebtn, #btn-cam")).filter(e=>!e.hidden&&getComputedStyle(e).display!=="none"&&e.getBoundingClientRect().width);
        const original=controls.map(rect);HudLayout.clearReadouts();const after=rect(map), obstacles=controls.map(rect);
        const overlap=(a,b)=>Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
        const collisions=obstacles.map((r,i)=>({id:controls[i].id,area:overlap(after,r)})).filter(r=>r.area>.5);
        const tower=rect(document.querySelector(".hud-top"));
        HudLayout.clearReadouts();const repeated=rect(map);
        return {before,after,repeated,original,obstacles,collisions,towerOverlap:overlap(after,tower),stored,storedAfter:localStorage.getItem("apex26.hudLayout")};
      });
      expect(result.collisions, `HUD${hud}/BTN${btn}`).toEqual([]);expect(result.towerOverlap).toBe(0);
      expect(result.after.w).toBe(result.before.w);expect(result.after.h).toBe(result.before.h);
      expect(result.after.x).toBeGreaterThanOrEqual(47);expect(result.after.y).toBeGreaterThanOrEqual(0);
      expect(result.after.x+result.after.w).toBeLessThanOrEqual(844);expect(result.after.y+result.after.h).toBeLessThanOrEqual(369);
      expect(result.repeated).toEqual(result.after);expect(result.obstacles).toEqual(result.original);expect(result.storedAfter).toBe(result.stored);
    }
    const custom=await page.evaluate(()=>{
      HudLayout.set("map",{x:20,y:0,s:110});const e=document.getElementById("minimap");
      const snap=()=>({x:e.style.getPropertyValue("--hl-x"),y:e.style.getPropertyValue("--hl-y"),s:e.style.getPropertyValue("--hl-s"),saved:localStorage.getItem("apex26.hudLayout")});
      const before=snap();HudLayout.clearReadouts();return {before,after:snap(),cx:e.style.getPropertyValue("--hud-clear-x"),cy:e.style.getPropertyValue("--hud-clear-y")};
    });
    expect(custom.after).toEqual(custom.before);expect(custom.cx).toBe("");expect(custom.cy).toBe("");
  });
});

test("UI inspector verifies real scale bindings, persistence and CSS provenance", async ({ page }, testInfo) => {
  const { installInspector, inspectPage, diffInspections } = await import("../../tools/ui/explorer/inspector.mjs");
  const { writeFileSync } = await import("node:fs");
  const errors = collectPageErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.waitForFunction(() => !!window.__apex, null, { polling: 100, timeout: BOOT_MS });
  await page.evaluate(() => { __apex.agentHelp(); __apex.headless(true); });
  const open = async () => {
    await page.locator("#mb-settings").click(); await page.locator("#pm-open-appearance").click();
    // The lazy studio moves the shell slider into Menu Customization after the door opens.
    await expect(page.locator("#ap-menu-customization #pm-uiscale")).toBeVisible();
    await installInspector(page);
  };
  await open();
  const snapshot = () => page.evaluate(() => __apex.ui.inspect({ root: "#ap-menu-customization" }));
  const input = page.locator("#pm-uiscale"); const old = Number(await input.inputValue());
  await input.focus();
  const before = await snapshot();
  expect(before.controls.find(c => c.selector === "#pm-uiscale")?.value).toBe(String(old));
  await page.keyboard.press(old < 200 ? "ArrowRight" : "ArrowLeft");
  const value = Number(await input.inputValue()); expect(value).not.toBe(old);
  await expect.poll(async () => (await snapshot()).controls.find(c => c.selector === "#pm-uiscale")?.binding.runtime).toBeCloseTo(value, 5);
  const after = await inspectPage(page, { root: "#ap-menu-customization", styles: "#pm-uiscale" });
  const control = after.controls.find(c => c.selector === "#pm-uiscale");
  expect(control.role).toBe("slider"); expect(control.binding.status).toBe("matches");
  expect(control.binding.saved.value).toBe(value);
  expect(after.styles.rules.some(r => r.source?.includes("/css/") && r.line > 0)).toBe(true);
  expect(after.accessibility).toContain("Interface size");
  expect(diffInspections(before, after).changed.some(c => c.selector === "#pm-uiscale")).toBe(true);
  // A DOM-only mutation is deliberately NOT a working setting: the inspector must reject it.
  // Inspect in the same browser task: pending layout refreshes legitimately
  // restore the slider from storage between separate Playwright evaluations.
  const mutated = await input.evaluate(e => {
    const previous = Number(e.value);
    e.value = previous + (previous < 200 ? 1 : -1);
    return { previous, value: Number(e.value), report: __apex.ui.inspect({ root: "#ap-menu-customization" }) };
  });
  expect(mutated.value).not.toBe(mutated.previous);
  const binding = mutated.report.controls.find(c => c.selector === "#pm-uiscale").binding;
  expect(binding.runtime).toBeCloseTo(value, 5);
  expect(binding.saved.value).toBe(value);
  expect(mutated.report.issues.some(i => i.kind === "binding-mismatch" && i.selector === "#pm-uiscale")).toBe(true);
  await page.reload(); await page.waitForFunction(() => !!window.__apex, null, { polling: 100, timeout: BOOT_MS });
  await page.evaluate(() => __apex.headless(true)); await open();
  expect((await snapshot()).controls.find(c => c.selector === "#pm-uiscale").binding.saved.value).toBe(value);
  for (const viewport of [HOUSE_PORTRAIT, W844]) {
    await page.setViewportSize(viewport); const report = await snapshot();
    expect(report.viewport.width).toBe(viewport.width); expect(report.controls.length).toBeGreaterThan(0);
    expect(report.controls.find(c => c.selector === "#pm-uiscale").binding.status).toBe("matches");
  }
  writeFileSync(testInfo.outputPath("ui-inspection.json"), JSON.stringify(after, null, 2));
  expect(errors).toEqual([]);
});

test("UI inspector catches hit interception, inherited disability and axis-specific clipping", async ({ page }) => {
  const { inspectUI, installInspector } = await import("../../tools/ui/explorer/inspector.mjs");
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.setContent(`<style>body{margin:0}#scroll{width:900px;height:80px;overflow-y:auto;overflow-x:hidden}#wide{margin-left:1100px}#cover{position:absolute;left:0;top:100px;width:180px;height:50px;background:red}</style>
    <span id="one">Camera</span><span id="two"> height</span><input id="range" type="range" aria-labelledby="one two">
    <fieldset disabled><button id="disabled">Disabled by fieldset</button></fieldset>
    <button id="blocked" style="position:absolute;left:0;top:100px;width:180px;height:50px">Blocked</button><div id="cover"></div>
    <div id="scroll"><button id="wide">Offscreen</button><div style="height:300px"></div></div>
    <div style="width:100px;overflow:hidden"><div style="width:300px;margin-left:200px;overflow-x:auto"><button id="unreachable">Unreachable</button><div style="width:600px;height:1px"></div></div></div>
    <button id="duplicate">First</button><button id="duplicate">Second</button>
    <div id="contents" style="display:contents;overflow:hidden"><button id="contents-action" style="width:160px;height:50px">Visible action</button></div>
    <div id="outer-clip" style="width:80px;overflow:hidden"><div style="display:contents;overflow:hidden"><button id="contents-clipped" style="width:200px">Really clipped</button></div></div>
    <button aria-pressed="false">Whine</button>`);
  await page.evaluate(() => { window.__apex = { info() { throw new Error("Inspector invoked a lazy game hook"); } }; });
  await installInspector(page);
  const before = await page.evaluate(inspectUI);
  expect(before.controls.find(c => c.selector === "#range").name).toBe("Camera height");
  expect(before.controls.find(c => c.selector === "#range").role).toBe("slider");
  expect(before.controls.find(c => c.selector === "#disabled").disabled).toBe(true);
  expect(before.issues.some(i => i.kind === "blocked" && i.selector === "#blocked")).toBe(true);
  expect(before.issues.some(i => i.kind === "offscreen" && i.selector === "#wide")).toBe(true);
  expect(before.issues.some(i => i.kind === "clipped" && i.selector === "#unreachable")).toBe(true);
  expect(before.controls.find(c => c.selector === "#contents-action").reachability.clippedBy).toEqual([]);
  expect(before.controls.find(c => c.selector === "#contents-action").reachability.hit).toBe("hits");
  expect(before.controls.find(c => c.selector === "#contents-clipped").reachability.clippedBy).toContainEqual({ selector: "#outer-clip", axis: "x" });
  await page.locator("#contents-action").evaluate(e => { e.addEventListener("click", () => { e.dataset.clicked = "yes"; }); });
  await page.locator("#contents-action").click();
  await expect(page.locator("#contents-action")).toHaveAttribute("data-clicked", "yes");
  for (const c of before.controls.filter(c => ["First", "Second"].includes(c.name))) expect(await page.locator(c.selector).count()).toBe(1);
  const toggle = before.controls.find(c => c.name === "Whine");
  expect(toggle.selector).toBeTruthy(); await page.locator(toggle.selector).click();
  await page.locator(toggle.selector).evaluate(e => e.setAttribute("aria-pressed", "true"));
  expect((await page.evaluate(inspectUI)).controls.find(c => c.selector === toggle.selector).pressed).toBe("true");
});

test("UI inspector explains adaptive CSS changes without confusing layout with setting changes", async ({ page }, testInfo) => {
  const { inspectResponsive } = await import("../../tools/ui/explorer/inspector.mjs");
  const { writeFileSync } = await import("node:fs");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.setContent(`<style>
    :root{--ui-scale:1.25;--safe-l:47px;--safe-r:47px}body{margin:0;padding:10px}#sheet{box-sizing:border-box;width:100%;max-width:800px;overflow:auto}
    #row{display:flex;flex-wrap:nowrap;gap:12px}button{min-width:200px;height:50px}
    @media(max-width:500px){#row{flex-direction:column;flex-wrap:wrap}#sheet{max-height:140px}}
    </style><main id="sheet"><div id="row"><button id="first">First action</button><button>Second action</button><button>Third action</button></div></main>`);
  const report = await inspectResponsive(page, { root: "#sheet", styles: "#row", viewports: [{ width: 1280, height: 800 }, HOUSE_PORTRAIT, W844] });
  expect(page.viewportSize()).toEqual({ width: 1280, height: 800 });
  expect(report.records.every(r => r.settlement.stable && !r.settlement.truncated)).toBe(true);
  const phone = report.records[1].inspection;
  expect(phone.viewport.width).toBe(390);
  expect(phone.adaptive.visualViewport.width).toBeCloseTo(390);
  expect(phone.adaptive.rootTokens["--safe-l"]).toBe("47px");
  expect(phone.adaptive.rootTokens["--ui-scale"]).toBe("1.25");
  const row = phone.layoutContexts.find(c => c.selector === "#row");
  expect(row.computed["flex-direction"]).toBe("column");
  expect(phone.layoutContexts.find(c => c.selector === "#sheet").scroll.height).toBeGreaterThan(140);
  expect(phone.controls.find(c => c.selector === "#first").reachability.scrollY).toBe(true);
  expect(phone.styles.rules.some(r => r.media?.some(m => m.active && m.text.includes("500px")))).toBe(true);
  expect(report.records[1].diff.changed).toEqual([]);
  expect(report.records[1].diff.layoutContexts).toContain("#row");
  expect(report.records[1].diff.environmentChanged).toBe(true);
  expect(report.records[2].inspection.layoutContexts.find(c => c.selector === "#row").computed["flex-direction"]).toBe("row");
  writeFileSync(testInfo.outputPath("adaptive-inspection.json"), JSON.stringify(report, null, 2));
});

test("UI inspector keeps Garage categories actionable through a viewport sweep", async ({ page }, testInfo) => {
  const { inspectResponsive } = await import("../../tools/ui/explorer/inspector.mjs");
  const { writeFileSync } = await import("node:fs");
  const errors = collectPageErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/"); await page.waitForFunction(() => !!window.__apex, null, { polling: 100, timeout: BOOT_MS });
  await page.evaluate(() => { __apex.agentHelp(); __apex.headless(true); });
  await page.locator("#mb-garage").click();
  await expect(page.locator('#carsetup:not([aria-busy="true"])')).toBeVisible();
  // No `styles`: CSS evidence takes exactly one element, and the assertions below read only controls and layout contexts.
  const report = await inspectResponsive(page, { root: "#carsetup", viewports: [{ width: 1280, height: 800 }, HOUSE_PORTRAIT, W844] });
  for (const [i, r] of report.records.entries()) {
    const tab = r.inspection.controls.find(c => c.selector === (i === 0 ? "#cs-tab-team" : "#cs-category"));
    expect(tab).toBeTruthy();
    expect(r.settlement.stable).toBe(true);
    expect(tab.reachability.hit).toBe("hits");
    const boxless = r.inspection.layoutContexts.filter(c => !c.boxGenerated && c.computed.display === "contents");
    expect(boxless.length).toBeGreaterThan(0);
    expect(tab.reachability.clippedBy.filter(c => boxless.some(b => b.selector === c.selector))).toEqual([]);
    expect(r.inspection.errorOverlay).toEqual([]);
  }
  // The sweep restores 1280x800, where the tab strip shows; the chooser is the phone control, so pick at W844.
  await page.setViewportSize(W844);
  await page.locator("#cs-category").selectOption("team");
  await expect(page.locator("#cs-options")).toHaveAttribute("aria-labelledby", "cs-tab-team");
  writeFileSync(testInfo.outputPath("garage-adaptive-inspection.json"), JSON.stringify(report, null, 2));
  expect(errors).toEqual([]);
});

test("UI inspector bounds settlement when animation frames do not arrive", async ({ page }) => {
  const { inspectResponsive } = await import("../../tools/ui/explorer/inspector.mjs");
  await page.setContent('<button id="action">Still inspectable</button>');
  const original = page.viewportSize();
  await page.evaluate(() => {
    window.__cancelledFrames = [];
    window.requestAnimationFrame = () => 1234;
    window.cancelAnimationFrame = id => window.__cancelledFrames.push(id);
  });
  const report = await inspectResponsive(page, { viewports: [{ width: 390, height: 844 }] });
  expect(report.records[0].settlement.stable).toBe(false);
  expect(report.records[0].settlement.frames).toBe(0);
  // No frames arrive, so a second settlement budget cannot help: no retry, issues provisional.
  expect(report.records[0].settlement.retried).toBeUndefined();
  expect(report.records[0].inspection.provisional).toBe(true);
  expect(report.records[0].inspection.controls.some(c => c.selector === "#action")).toBe(true);
  expect(await page.evaluate(() => window.__cancelledFrames)).toEqual([1234]);
  expect(page.viewportSize()).toEqual(original);
});

test("UI inspector maps camera and lighting tuner inputs without invoking game hooks", async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const { SCREENS } = await import("../../tools/ui/menu-screens.mjs");
  const { installInspector, inspectUI } = await import("../../tools/ui/explorer/inspector.mjs");
  const { writeFileSync } = await import("node:fs");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/"); await page.waitForFunction(() => !!window.__apex, null, { polling: 100, timeout: BOOT_MS });
  await page.evaluate(() => { __apex.agentHelp(); __apex.headless(true); });
  await SCREENS.find(s => s.id === "cameratuner").open(page);
  await installInspector(page);
  const camera = await page.evaluate(inspectUI, { root: "#camtune" });
  const knob = camera.controls.find(c => c.binding.kind === "camera-offset" && !c.disabled);
  expect(knob).toBeTruthy(); expect(knob.binding.status).toBe("matches");
  const input = page.locator(knob.selector); await input.focus();
  await page.keyboard.press(Number(knob.value) < Number(knob.max) ? "ArrowRight" : "ArrowLeft");
  const cameraAfter = await page.evaluate(inspectUI, { root: "#camtune" });
  const moved = cameraAfter.controls.find(c => c.selector === knob.selector);
  expect(moved.value).not.toBe(knob.value); expect(moved.binding.status).toBe("matches");
  expect(moved.binding.saved.value).toBe(Number(moved.value));
  await page.locator("#ct-close").click();
  await SCREENS.find(s => s.id === "lightingtuner").open(page);
  await expect(page.locator("#lt-in-keyMul")).toBeVisible();
  await page.locator("#lt-in-keyMul").focus(); await page.keyboard.press("ArrowLeft");
  const lighting = await page.evaluate(inspectUI, { root: "#lighting" });
  const light = lighting.controls.find(c => c.selector === "#lt-in-keyMul");
  expect(light.binding.status).toBe("matches"); expect(light.binding.runtime).toBe(Number(light.value));
  expect(light.binding.saved.status).toBe("unmapped");
  writeFileSync(testInfo.outputPath("tuner-inspection.json"), JSON.stringify({ camera: cameraAfter, lighting }, null, 2));
});

test("UI inspector observes intentional hysteresis on forward and reverse paths", async ({ page }, testInfo) => {
  const { inspectResponsive } = await import("../../tools/ui/explorer/inspector.mjs");
  const { writeFileSync } = await import("node:fs");
  await page.setViewportSize({ width: 380, height: 600 });
  await page.setContent('<main id="sheet" data-pair="off">Text-only classified sheet</main>');
  await page.evaluate(() => {
    const sheet = document.getElementById("sheet");
    const update = () => { if (innerWidth >= 400) sheet.dataset.pair = "on"; else if (innerWidth <= 390) sheet.dataset.pair = "off"; };
    window.addEventListener("resize", update); update();
  });
  const report = await inspectResponsive(page, { root: "#sheet", roundTrip: true, viewports: [380, 395, 405].map(width => ({ width, height: 600 })) });
  expect(report.records.map(r => r.phase)).toEqual(["forward", "forward", "forward", "reverse", "reverse"]);
  expect(report.records.every(r => r.settlement.stable)).toBe(true);
  expect(report.paths.differencesTotal).toBe(1);
  const difference = report.paths.comparisons.find(c => c.requestedViewport.width === 395).differences[0];
  expect(difference).toEqual({ selector: "#sheet", forward: { pair: "off" }, reverse: { pair: "on" } });
  expect(page.viewportSize()).toEqual({ width: 380, height: 600 });
  writeFileSync(testInfo.outputPath("hysteresis-inspection.json"), JSON.stringify(report, null, 2));
});

test("UI inspector records bounded alternating classification evidence", async ({ page }) => {
  await page.setContent('<main id="sheet" data-density="roomy"><button>Action</button></main>');
  await page.evaluate(() => {
    window.__stopAlternating = false;
    const toggle = () => { if (window.__stopAlternating) return; const e = document.getElementById("sheet"); e.dataset.density = e.dataset.density === "roomy" ? "compact" : "roomy"; requestAnimationFrame(toggle); };
    requestAnimationFrame(toggle);
  });
  let result;
  try { result = await page.evaluate(settleLayout, { root: "#sheet" }); }
  finally { await page.evaluate(() => { window.__stopAlternating = true; }); }
  expect(result.stable).toBe(false);
  expect(result.frames).toBeLessThanOrEqual(120);
  const context = result.history.contexts.find(c => c.selector === "#sheet");
  expect(context.alternating).toBeGreaterThan(0);
  expect(context.states.length).toBeLessThanOrEqual(result.history.limits.statesPerContext);
  expect(context.evidence.length).toBeLessThanOrEqual(result.history.limits.evidencePerContext);
});

test("UI inspector exposes named container and inherited candidate sources", async ({ page }, testInfo) => {
  const { inspectPage } = await import("../../tools/ui/explorer/inspector.mjs");
  const { writeFileSync } = await import("node:fs");
  await page.setContent(`<style>
    #panel{container:panel / inline-size;width:400px;--adaptive-gap:17px}
    #row{display:flex;gap:var(--adaptive-gap)}
    @container panel (min-width:300px){#row{flex-direction:column}}
    </style><main id="panel"><div id="row"><button>First</button><button>Second</button></div></main>`);
  const report = await inspectPage(page, { root: "#panel", styles: "#row" });
  expect(report.styles.computed.find(p => p.name === "flex-direction").value).toBe("column");
  const inherited = report.styles.inherited.find(a => a.ancestor.id === "panel");
  expect(inherited).toBeTruthy();
  expect(inherited.rules.some(r => r.declarations.some(d => d.name === "--adaptive-gap" && d.value === "17px"))).toBe(true);
  const query = report.styles.rules.flatMap(r => r.containerQueries || []).find(q => q.name === "panel");
  expect(query).toBeTruthy();
  expect(query.condition.status).toBe("unavailable");
  expect(query.container.status).toBe("available");
  expect(query.container.node.id).toBe("panel");
  expect(query.container.geometry.width).toBeCloseTo(400);
  writeFileSync(testInfo.outputPath("container-inherited-inspection.json"), JSON.stringify(report, null, 2));
});

test("UI inspector joins native findings only for matching rendered provenance", async ({ page }) => {
  const { inspectPage } = await import("../../tools/ui/explorer/inspector.mjs");
  const { captureAuditEnvironment, captureAuditSelectors } = await import("../../tools/ui/explorer/audit-evidence.mjs");
  await page.setContent(`<style>:root{--ui-scale:1;--hud-scale:1;--hud-btn-scale:1;--sat:0px;--sar:0px;--sab:0px;--sal:0px;--safe-t:0px;--safe-r:0px;--safe-b:0px;--safe-l:0px;--gut:0px}</style><main id="sheet"><button id="tiny" style="width:12px;height:12px">X</button></main>`);
  const source = { sha: "a".repeat(40), dirty: false, fingerprint: null };
  const environment = await page.evaluate(captureAuditEnvironment, { root: "#sheet", source });
  const selectorIndex = await page.evaluate(captureAuditSelectors, { root: "#sheet", selectors: ["#tiny"] });
  const box = await page.locator("#tiny").boundingBox();
  const row = { screen: "fixture", environment, selectorIndex, tap: [{ el: "#tiny", w: box.width, h: box.height, sev: "tiny" }], spacing: [], type: [], overflow: [], marker: [] };
  const audits = { producer: "fit-audit", rows: [row, { ...row, error: "setup failed" }, { ...row, environment: { ...environment, pointer: { ...environment.pointer, coarse: !environment.pointer.coarse } } }] };
  const report = await inspectPage(page, { root: "#sheet", source, audits });
  expect(report.auditEvidence.cells.map(c => c.status)).toEqual(["comparable", "skipped", "incomparable"]);
  expect(report.auditEvidence.findings).toHaveLength(1);
  expect(report.auditEvidence.findings[0].mapping.status).toBe("mapped");
  expect(report.auditEvidence.findings[0].mapping.selector).toBe("#tiny");
});


// Exercise current reading preferences independently of the previous-look scale matrix.
test.describe("Race setup adaptive task", () => {
  test.use({ hasTouch: true });

  for (const textSize of ["large", "larger"]) {
    test(`race setup preserves an editable task across constrained layouts (${textSize})`, async ({ page }, testInfo) => {
      const { inspectSettled } = await import("../../tools/ui/explorer/inspector.mjs");
      const errors = collectPageErrors(page);
      await page.addInitScript(size => {
        localStorage.setItem("apex26.textSize", JSON.stringify(size));
      }, textSize);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto("/");
      await page.waitForFunction(() => !!window.__apex, null, { polling: 100, timeout: BOOT_MS });
      await page.evaluate(() => { __apex.agentHelp(); __apex.headless(true); });
      await expect(page.locator("html")).toHaveAttribute("data-text-size", textSize);
      await page.locator("#mb-race").click();
      await page.locator("#sel-go").click();
      await expect(page.locator("#race-settings")).toBeVisible();

      const chooseAnother = async selector => {
        const select = page.locator(selector);
        const next = await select.evaluate(el => [...el.options].find(option => !option.disabled && option.value !== el.value).value);
        await select.selectOption(next);
        return next;
      };
      const changeAndRestore = async (selector, nextSelector, prevSelector) => {
        const select = page.locator(selector), value = await select.inputValue();
        if (await page.locator(nextSelector).isVisible()) {
          await page.locator(nextSelector).click();
          await page.locator(prevSelector).click();
        } else {
          const changed = await chooseAnother(selector);
          await expect(select).toHaveValue(changed);
          await select.selectOption(value);
        }
      };

      const presets = page.locator("#rs-preset-options");
      const presetSummary = presets.locator(":scope > summary");
      await expect(presets).not.toHaveAttribute("open", "");
      await presetSummary.click();
      await expect(presets).toHaveAttribute("open", "");
      await page.locator("#rs-preset-quick").click();
      await expect(presetSummary).toContainText(/QUICK/i);
      await expect(page.locator("#rs-preset-quick")).toHaveAttribute("aria-pressed", "true");
      await expect(presets).toHaveAttribute("open", "");
      await presetSummary.click();
      await expect(presets).not.toHaveAttribute("open", "");

      // Native select actions and actual pointer clicks prove actionability;
      // no DOM .click(), forced click or trial-only success for task controls.
      await page.locator("#rs-weather-sel").selectOption("wet");
      await expect(presetSummary).toContainText(/CUSTOM/i);
      await page.locator("#rs-fold-field-sum").click();
      await chooseAnother("#rs-diff-sel");
      const difficulty = await page.locator("#rs-diff-sel").inputValue();
      await page.locator("#rs-fold-assists-sum").click();
      await chooseAnother("#rs-tyres-sel");
      const tyres = await page.locator("#rs-tyres-sel").inputValue();

      const weatherHelp = page.locator("#rs-weather > details[data-rs-help]");
      await expect(weatherHelp).not.toHaveAttribute("open", "");
      await weatherHelp.locator("summary").click();
      await expect(page.locator("#rs-weather-help")).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath("weather-help-open.png") });
      await weatherHelp.locator("summary").click();
      await expect(page.locator("#rs-weather-help")).not.toBeVisible();
      await page.screenshot({ path: testInfo.outputPath("weather-help-closed.png") });
      await page.evaluate(() => AppearanceOpts.setHelp("off"));
      await expect(weatherHelp).not.toBeVisible();
      await page.evaluate(() => AppearanceOpts.setHelp("on"));
      await expect(weatherHelp).toBeVisible();

      const cells = [
        { ...LANDSCAPE, scale: 109 },
        { width: 390, height: 844, scale: 109 },
        { width: 390, height: 844, scale: 150 },
        { width: 390, height: 844, scale: 200 },
        { width: 667, height: 320, scale: 200 },
        { ...W844, scale: 200 },
        { width: 1280, height: 800, scale: 100 },
        { width: 390, height: 844, scale: 150 },
      ];
      const evidence = [];
      for (const [index, cell] of cells.entries()) {
        await page.setViewportSize({ width: cell.width, height: cell.height });
        await page.evaluate(pct => __apex.uiScale(pct), cell.scale);
        const settled = await inspectSettled(page, { root: "#race-settings", styles: "#rs-body" });
        expect(settled.settlement.stable, JSON.stringify(cell)).toBe(true);
        await expect(page.locator("#rs-weather-sel")).toHaveValue("wet");
        await expect(presets).not.toHaveAttribute("open", "");
        await expect(page.locator("#rs-diff-sel")).toHaveValue(difficulty);
        await expect(page.locator("#rs-tyres-sel")).toHaveValue(tyres);
        await expect(page.locator("#rs-fold-field")).toHaveAttribute("open", "");
        await expect(page.locator("#rs-fold-assists")).toHaveAttribute("open", "");

        await page.evaluate(() => {
          document.querySelector("#race-settings > .sheet").scrollTop = 0;
          document.getElementById("rs-body").scrollTop = 0;
        });
        await page.screenshot({ path: testInfo.outputPath(`race-initial-${index}.png`) });
        if (await page.locator("#rs-duel").isVisible()) await expect(page.locator("#rs-duel-open")).toBeVisible();
        const valueFit = await page.locator("#rs-weather-sel").evaluate(el => {
          const cs = getComputedStyle(el), ctx = document.createElement("canvas").getContext("2d");
          ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
          const label = el.selectedOptions[0].textContent;
          const text = ctx.measureText(label).width + (parseFloat(cs.letterSpacing) || 0) * Math.max(0, label.length - 1);
          const nativeArrow = cs.appearance === "none" ? 0 : parseFloat(cs.fontSize);
          const glyphs = ctx.measureText(label);
          const line = parseFloat(cs.lineHeight);
          return { available: el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - nativeArrow, text,
            availableHeight: el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom),
            textHeight: Math.max(glyphs.actualBoundingBoxAscent + glyphs.actualBoundingBoxDescent,
              Number.isFinite(line) ? line : 0) };
        });
        expect(valueFit.available, "selected weather label has room to render fully").toBeGreaterThanOrEqual(valueFit.text - 1);
        expect(valueFit.availableHeight, "selected weather glyphs fit the control vertically").toBeGreaterThanOrEqual(valueFit.textHeight - 1);

        if (cell.width === 390) {
          const classification = await page.locator("#race-settings > .sheet").evaluate(el => ({
            shape: el.dataset.shape, density: el.dataset.density,
            compactAt: getComputedStyle(el).getPropertyValue("--compact-at"),
            height: el.clientHeight, width: el.clientWidth,
          }));
          await expect(page.locator("#race-settings > .sheet"), JSON.stringify(classification)).toHaveCSS("overflow-y", "auto");
          // Initial task capacity matters: pinned chrome must not consume the
          // editable view even though a nested body remains scrollable.
          await page.evaluate(() => {
            document.querySelector("#race-settings > .sheet").scrollTop = 0;
            document.getElementById("rs-body").scrollTop = 0;
          });
          const capacity = await page.evaluate(() => {
            const sh = document.querySelector("#race-settings > .sheet");
            const lap = document.getElementById("rs-laps-sel").getBoundingClientRect();
            const box = sh.getBoundingClientRect();
            return { owner: getComputedStyle(sh).overflowY, top: lap.top, bottom: lap.bottom,
              viewTop: box.top, viewBottom: Math.min(box.bottom, innerHeight) };
          });
          expect(capacity.owner).toBe("auto");
          expect(capacity.top).toBeGreaterThanOrEqual(capacity.viewTop);
          expect(capacity.bottom, "first editable row fits without scrolling past chrome").toBeLessThanOrEqual(capacity.viewBottom);
        }

        if (cell.width === 667) {
          // #5153 gap 16 (css/race-setup.css): only a TALL sheet is the page
          // scroller; a compact wide sheet keeps its head and START RACE fixed
          // and scrolls #rs-body. Swipe whichever scroller the layout designates.
          const scrollerSel = await page.evaluate(() => {
            const sh = document.querySelector("#race-settings > .sheet");
            return /auto|scroll/.test(getComputedStyle(sh).overflowY) && sh.scrollHeight > sh.clientHeight + 1 ? "#race-settings > .sheet" : "#rs-body";
          });
          const scroller = page.locator(scrollerSel);
          await scroller.evaluate(el => { el.scrollTop = 0; });
          const box = await scroller.boundingBox();
          const gesture = await page.context().newCDPSession(page);
          // Dispatch trusted touch events: synthesizeScrollGesture('touch')
          // is a no-op on this headless host even on a plain scroll fixture.
          const swipe = async (from, to) => {
            const point = y => [{ x: box.x + 24, y }];
            await gesture.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(from) });
            for (let step = 1; step <= 12; step++) {
              await gesture.send("Input.dispatchTouchEvent", {
                type: "touchMove", touchPoints: point(from + (to - from) * step / 12),
              });
            }
            await gesture.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
            // Finger release can fling; compare checkpoints only after the
            // native scroller settles, rather than against a mid-fling value.
            await scroller.evaluate(async el => {
              let previous = el.scrollTop, stable = 0;
              for (let frame = 0; frame < 180; frame++) {
                await new Promise(resolve => requestAnimationFrame(resolve));
                const now = el.scrollTop;
                stable = Math.abs(now - previous) < .1 ? stable + 1 : 0;
                if (stable >= 8) return;
                previous = now;
              }
              throw new Error("touch scroll did not settle");
            });
          };
          const scrollPath = [];
          try {
            const limit = await scroller.evaluate(el => el.scrollHeight - el.clientHeight);
            let middleCaptured = false;
            for (let step = 0; step < 32; step++) {
              const before = await scroller.evaluate(el => el.scrollTop);
              if (before >= limit - 2) break;
              await swipe(box.y + box.height * .7, box.y + box.height * .2);
              const after = await scroller.evaluate(el => el.scrollTop);
              scrollPath.push({ direction: "down", before, after, limit });
              expect(after, "each downward gesture advances the task").toBeGreaterThan(before + 1);
              if (!middleCaptured && after >= limit / 2) {
                await page.screenshot({ path: testInfo.outputPath(`race-touch-scroll-${index}.png`) });
                middleCaptured = true;
              }
            }
            expect(middleCaptured).toBe(true);
            expect(await scroller.evaluate(el => el.scrollTop), "touch reaches the end of the task").toBeGreaterThanOrEqual(limit - 2);
            await page.screenshot({ path: testInfo.outputPath(`race-touch-end-${index}.png`) });
            for (let step = 0; step < 32; step++) {
              const before = await scroller.evaluate(el => el.scrollTop);
              if (before <= 2) break;
              await swipe(box.y + box.height * .2, box.y + box.height * .7);
              const after = await scroller.evaluate(el => el.scrollTop);
              scrollPath.push({ direction: "up", before, after, limit });
              expect(after, "each upward gesture reveals earlier settings").toBeLessThan(before - 1);
            }
            expect(await scroller.evaluate(el => el.scrollTop), "touch returns to the task heading").toBeLessThanOrEqual(2);
            await page.screenshot({ path: testInfo.outputPath(`race-touch-scroll-back-${index}.png`) });
          } finally { await gesture.detach(); }

          await presetSummary.focus();
          const focusPath = [];
          for (let step = 0; step < 64; step++) {
            await page.keyboard.press("Tab");
            const focused = await page.evaluate(() => {
              const el = document.activeElement, r = el.getBoundingClientRect();
              const sh = document.querySelector("#race-settings > .sheet").getBoundingClientRect();
              return { id: el.id, tag: el.tagName, inTask: !!el.closest("#race-settings"),
                visibleHeight: Math.max(0, Math.min(r.bottom, sh.bottom, innerHeight) - Math.max(r.top, sh.top, 0)),
                height: r.height };
            });
            focusPath.push(focused);
            expect(focused.inTask).toBe(true);
            expect(focused.visibleHeight, JSON.stringify(focused)).toBeGreaterThanOrEqual(Math.min(44, focused.height) - 2);
            if (focused.id === "rs-go") break;
          }
          expect(focusPath.at(-1).id, "keyboard traversal reaches the final action").toBe("rs-go");
          await testInfo.attach(`race-scroll-focus-${textSize}`, {
            body: JSON.stringify({ scrollPath, focusPath, dom: await page.locator("#race-settings").ariaSnapshot() }),
            contentType: "application/json",
          });
          await page.screenshot({ path: testInfo.outputPath(`race-keyboard-end-${index}.png`) });
        }

        // Reach a lower control, change it, restore it, and then return to the
        // weather row. This fails if a supposedly scrollable ancestor clips
        // the control, or an action bar intercepts its actual pointer hit.
        await changeAndRestore("#rs-tyres-sel", "#rs-tyres-next", "#rs-tyres-prev");
        await expect(page.locator("#rs-tyres-sel")).toHaveValue(tyres);
        await changeAndRestore("#rs-weather-sel", "#rs-weather-next", "#rs-weather-prev");
        await expect(page.locator("#rs-weather-sel")).toHaveValue("wet");

        const geometry = await page.evaluate(() => {
          const root = document.getElementById("race-settings");
          const sheet = root.querySelector(".sheet");
          const body = document.getElementById("rs-body");
          const control = document.getElementById("rs-weather-sel").getBoundingClientRect();
          const br = body.getBoundingClientRect();
          const scrollers = [root, sheet, body].filter(el => {
            const cs = getComputedStyle(el);
            return /auto|scroll/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1;
          }).map(el => el.id || ".sheet");
          return { scrollers,
            bodyHeight: Math.max(0, Math.min(br.bottom, innerHeight) - Math.max(br.top, 0)),
            controlHeight: control.height,
            sideOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            requestedScale: getComputedStyle(document.documentElement).getPropertyValue("--ui-scale").trim(),
            appliedZoom: Number(getComputedStyle(sheet).zoom) };
        });
        expect(geometry.sideOverflow).toBeLessThanOrEqual(1);
        expect(geometry.scrollers.length).toBeLessThanOrEqual(1);
        expect(geometry.bodyHeight).toBeGreaterThanOrEqual(geometry.controlHeight);
        expect(Number(geometry.requestedScale)).toBeCloseTo(cell.scale / 100);
        // Candidate removes Race Setup fit cap: requested enlargement must
        // actually reach the sheet, rather than silently fitting smaller.
        expect(geometry.appliedZoom).toBeCloseTo(cell.scale / 100);
        await page.locator("#rs-go").click({ trial: true });
        await page.screenshot({ path: testInfo.outputPath(`race-task-${index}.png`) });
        evidence.push({ cell, geometry, settled });
      }
      await testInfo.attach("race-task-inspection", { body: JSON.stringify(evidence), contentType: "application/json" });
      await page.locator("#rs-cancel").click();
      await expect(page.locator("#race-settings")).toBeHidden();
      await expect(page.locator("#select")).toBeVisible();
      expect(errors).toEqual([]);
    });
  }
});

test.describe("Custom Home width on touch", () => {
  test.use({ ...uiTestOptions({ touch: true, viewport: LANDSCAPE, deviceScaleFactor: 1 }) });

  test("a narrow saved Home stack stays bounded and actionable after rotation", async ({ page }, testInfo) => {
    const { inspectSettled } = await import("../../tools/ui/explorer/inspector.mjs");
    const profile = {
      v: 2,
      wide: {
        btns: { x: -2, y: -2, size: 91, width: 20 },
        title: { x: 3, y: 9, size: 106 },
        art: { x: -6, y: 0, size: 88 },
        layout: "grid", side: "auto",
      },
    };
    await page.addInitScript(value => {
      localStorage.setItem("apex26.titleLayout", JSON.stringify(value));
    }, profile);
    await page.goto("/");
    await page.waitForFunction(() => !!window.__apex && !!window.SheetShape,
      null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => {
      __apex.agentHelp();
      __apex.headless(true);
      document.documentElement.dataset.titleIntro = "off";
      document.getElementById("overlay").removeAttribute("data-intro");
    });
    const input = await page.evaluate(() => ({
      coarse: matchMedia("(pointer: coarse)").matches,
      desktop: document.body.classList.contains("desktop"),
    }));
    expect(input).toEqual({ coarse: true, desktop: false });
    const saved = await page.evaluate(() => localStorage.getItem("apex26.titleLayout"));
    expect(JSON.parse(saved)).toEqual(profile);

    const observations = [];
    for (const [index, viewport] of [
      LANDSCAPE,
      PORTRAIT,
      LANDSCAPE,
    ].entries()) {
      await page.setViewportSize(viewport);
      await page.evaluate(() => window.dispatchEvent(new Event("orientationchange")));
      await expect(page.locator("body")).toHaveAttribute("data-shape", index === 1 ? "tall" : "wide");
      const settled = await inspectSettled(page, { root: "#overlay", styles: "#menu-buttons" });
      expect(settled.settlement.stable).toBe(true);
      if (index !== 1) {
        const box = await page.locator("#menu-buttons").boundingBox();
        expect(box).toBeTruthy();
        // THE FLOOR IS THE TRACK (#5167 part F; UI contract 2026-11-06 §4.1): on
        // a landscape phone a saved WIDTH under the shipped doors column fills
        // that column (the overlay's second grid track) instead of pinning the
        // cluster to 20 % of the screen. Measured before the floor at 852x393
        // with these values: a 170px cluster, fit 0.628, labels at 9.7 painted
        // px and the four utility doors one per row. The request stays on
        // record as the floor's lower bound: the track is never narrower.
        const track = await page.evaluate(() => {
          const cols = getComputedStyle(document.getElementById("overlay")).gridTemplateColumns.split(/\s+/).map(parseFloat);
          return cols[cols.length - 1];
        });
        expect(track).toBeGreaterThanOrEqual(viewport.width * 0.2);
        expect(Math.abs(box.width - track)).toBeLessThanOrEqual(1);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
      }
      const destinations = await page.locator("#menu-buttons button").evaluateAll(buttons => buttons
        .filter(button => button.getClientRects().length && !button.disabled)
        .map(button => button.id));
      expect(destinations).toContain("mb-race");
      expect(destinations).toContain("mb-settings");
      expect(destinations).toContain("mb-help");
      for (const id of destinations) {
        const button = page.locator("#" + id);
        await button.scrollIntoViewIfNeeded();
        await button.click({ trial: true });
      }
      expect(await page.evaluate(() => localStorage.getItem("apex26.titleLayout"))).toBe(saved);
      await page.screenshot({ path: testInfo.outputPath(`custom-home-${index}.png`) });
      observations.push({ viewport, destinations, settled });
    }
    await page.locator("#mb-settings").click();
    await expect(page.locator("#pmsettings")).toBeVisible();
    await page.locator("#pm-settings-close").click();
    await expect(page.locator("#pmsettings")).toBeHidden();
    await expect(page.locator("#overlay")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("apex26.titleLayout"))).toBe(saved);
    await testInfo.attach("custom-home-inspection", {
      body: JSON.stringify(observations), contentType: "application/json",
    });
  });
});

test.describe("Factory Home on touch", () => {
  // Keep finite transitions disabled while measuring the layout contract.
  test.use({ ...uiTestOptions({ touch: true, viewport: LANDSCAPE, deviceScaleFactor: 1 }), reducedMotion: "reduce" });

  test("default Home separates landscape regions and keeps destinations readable through enlargement", async ({ page }, testInfo) => {
    const { inspectSettled } = await import("../../tools/ui/explorer/inspector.mjs");
    const cdp = await page.context().newCDPSession(page);
    const observations = [];
    const ready = async () => {
      await page.waitForFunction(() => !!window.__apex && !!window.SheetShape,
        null, { polling: 100, timeout: BOOT_MS });
      await page.evaluate(() => {
        __apex.agentHelp(); __apex.headless(true);
        document.documentElement.dataset.titleIntro = "off";
        document.getElementById("overlay").removeAttribute("data-intro");
      });
    };
    await page.goto("/");
    await ready();
    expect(await page.evaluate(() => ({
      coarse: matchMedia("(pointer: coarse)").matches,
      desktop: document.body.classList.contains("desktop"),
      custom: localStorage.getItem("apex26.titleLayout"),
      scale: Number(getComputedStyle(document.documentElement).getPropertyValue("--ui-scale")),
    }))).toEqual({ coarse: true, desktop: false, custom: null, scale: 0.7 });   // 852x393 is a phone: it ships UI SIZE 70 % (#5358)

    const cells = [
      { ...LANDSCAPE, safe: { top: 0, right: 0, bottom: 0, left: 0 } },
      { ...LANDSCAPE, safe: { top: 0, right: 0, bottom: 0, left: 0 }, returning: true },
      { ...LANDSCAPE, safe: BRYCE_WINDOWS.standalone.insets, returning: true },
      { width: 1280, height: 590, safe: { top: 0, right: 59, bottom: 21, left: 59 }, returning: true },
      { width: 667, height: 320, safe: { top: 0, right: 0, bottom: 0, left: 0 } },
      { ...PORTRAIT, safe: { top: 0, right: 0, bottom: 0, left: 0 } },
      { ...LANDSCAPE, safe: { top: 0, right: 47, bottom: 21, left: 47 }, enlarged: true },
    ];
    for (const [index, cell] of cells.entries()) {
      await page.setViewportSize({ width: cell.width, height: cell.height });
      await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: cell.safe });
      if (cell.returning) {
        await page.addInitScript(() => localStorage.setItem("apex26.lastSession", JSON.stringify({
          trackId: "spa", session: "tt", flow: "gp", trackName: "Spa", at: 1,
        })));
        await page.reload(); await ready();
        await expect(page.locator("#mb-continue")).toBeVisible();
      }
      if (cell.enlarged) {
        // Retain the default layout; only the reading preference changes.
        await page.addInitScript(() => localStorage.setItem("apex26.textSize", JSON.stringify("larger")));
        await page.reload();
        await ready();
        await page.evaluate(() => __apex.uiScale(150));
        await expect(page.locator("html")).toHaveAttribute("data-text-size", "larger");
      }
      await expect(page.locator("body")).toHaveAttribute("data-shape", cell.width > cell.height ? "wide" : "tall");
      const settled = await inspectSettled(page, { root: "#overlay", styles: "#menu-buttons" });
      expect(settled.settlement.stable).toBe(true);
      const geometry = await page.evaluate(() => {
        const rect = id => {
          const r = document.getElementById(id).getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height, cx: r.x + r.width / 2 };
        };
        return { brand: rect("menu-brand"), menu: rect("menu-buttons"),
          sideOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      });
      expect(geometry.sideOverflow).toBeLessThanOrEqual(1);
      if (cell.width > cell.height && !cell.enlarged) {
        expect(geometry.brand.cx).toBeLessThan(geometry.menu.cx);
        expect(geometry.brand.x).toBeGreaterThanOrEqual(cell.safe.left - 1);
        expect(geometry.menu.x + geometry.menu.width).toBeLessThanOrEqual(cell.width - cell.safe.right + 1);
      }

      if ([852, 1280].includes(cell.width) && !cell.enlarged) {
        const fit = await page.locator("#menu-buttons").evaluate(el => ({
          scrollHeight: el.scrollHeight, clientHeight: el.clientHeight,
          clipped: [...el.querySelectorAll("button")].filter(b => !b.hidden && b.getClientRects().length).filter(b => {
            const r = b.getBoundingClientRect(), m = el.getBoundingClientRect();
            return r.top < m.top - 1 || r.bottom > m.bottom + 1;
          }).map(b => b.id),
        }));
        expect(fit.scrollHeight, "all default landscape doors fit without scrolling, including Continue and safe area").toBeLessThanOrEqual(fit.clientHeight + 1);
        expect(fit.clipped, "no door is outside the menu viewport at scrollTop zero").toEqual([]);
        const race = await page.locator("#mb-race").boundingBox();
        const timeTrial = await page.locator("#mb-tt").boundingBox();
        expect(Math.abs(race.y - timeTrial.y), "normal landscape keeps paired play destinations").toBeLessThanOrEqual(1);
        // A phone's shipped look shears the doors (#5358): a sheared door's bounding box is wider than the door by
        // height × tan(skew), so neighbours' boxes cross while the doors keep their gap. Compare the doors themselves.
        const shear = await page.locator("#mb-race").evaluate(el => Math.abs(new DOMMatrix(getComputedStyle(el).transform).c) * el.getBoundingClientRect().height);
        expect(race.x + race.width - shear).toBeLessThanOrEqual(timeTrial.x + 1);
        const practice = await page.locator("#mb-practice").boundingBox();
        const garage = await page.locator("#mb-garage").boundingBox();
        expect(Math.abs(practice.y - garage.y), "Practice and Garage share the final play row").toBeLessThanOrEqual(1);
        expect(practice.x + practice.width - shear).toBeLessThanOrEqual(garage.x + 1);
        const settings = await page.locator("#mb-settings").boundingBox();
        const help = await page.locator("#mb-help").boundingBox();
        expect(Math.abs(settings.y - help.y), "normal landscape keeps utilities in a compact strip").toBeLessThanOrEqual(1);
        const saves = await page.locator("#mb-saves").boundingBox();
        expect(Math.abs(settings.y - saves.y), "Saves stays in the normal utility strip").toBeLessThanOrEqual(1);
      }

      const destinations = await page.locator("#menu-buttons button").evaluateAll(buttons => buttons
        .filter(button => button.getClientRects().length && !button.disabled).map(button => button.id));
      expect(destinations).toContain("mb-race");
      expect(destinations).toContain("mb-help");
      for (const id of destinations) {
        const button = page.locator("#" + id);
        await button.scrollIntoViewIfNeeded();
        await button.click({ trial: true });
        const clipped = await button.evaluate((el, keepWords) => {
          const box = el.getBoundingClientRect();
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          const failures = [];
          while (walker.nextNode()) {
            const node = walker.currentNode;
            // Secondary session metadata deliberately ellipsizes; the full
            // context remains in its accessible button name. Check labels.
            if (!node.textContent.trim() || node.parentElement.closest("svg, .mb-sub")) continue;
            if (keepWords) for (const word of node.textContent.matchAll(/[A-Za-z]{4,}/g)) {
              const part = document.createRange();
              part.setStart(node, word.index); part.setEnd(node, word.index + word[0].length);
              const lines = new Set([...part.getClientRects()].filter(r => r.width > 0).map(r => Math.round(r.top)));
              if (lines.size > 1) failures.push("split word: " + word[0]);
            }
            const range = document.createRange(); range.selectNodeContents(node);
            if ([...range.getClientRects()].some(r => r.width > 0 && r.height > 0 &&
              (r.left < box.left - 2 || r.right > box.right + 2))) failures.push(node.textContent.trim());
          }
          return failures;
        }, cell.width === 852 && !cell.enlarged && ["mb-settings", "mb-phonepad"].includes(id));
        expect(clipped, `${id} ${cell.width}x${cell.height}`).toEqual([]);
        const box = await button.boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(cell.safe.left - 1);
        expect(box.x + box.width).toBeLessThanOrEqual(cell.width - cell.safe.right + 1);
        expect(box.y + box.height).toBeGreaterThan(0);
        expect(box.y).toBeLessThan(cell.height - cell.safe.bottom);
      }
      await page.locator("#mb-race").click();
      await expect(page.locator("#select")).toBeVisible();
      await page.locator("#sel-back").click();
      await expect(page.locator("#overlay")).toBeVisible();
      expect(await page.evaluate(() => localStorage.getItem("apex26.titleLayout"))).toBeNull();
      await page.screenshot({ path: testInfo.outputPath(`factory-home-${index}.png`) });
      observations.push({ cell, geometry, destinations, settled });
    }
    await page.setViewportSize(LANDSCAPE);
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 0, right: 0, bottom: 0, left: 0 } });
    await page.evaluate(() => { __apex.uiScale(109); AppearanceOpts.setTextSize("large"); TitleLayout.reset(); });
    await inspectSettled(page, { root: "#overlay" });
    const menuBefore = await page.locator("#menu-buttons").boundingBox();
    await page.evaluate(() => TitleLayout.set({ ...TitleLayout.current(), art: { x: 5, y: 0, size: 100 } }));
    await expect(page.locator("html")).toHaveAttribute("data-title-layout", "on");
    await inspectSettled(page, { root: "#overlay" });
    const menuAfter = await page.locator("#menu-buttons").boundingBox();
    // Artwork-only edits must keep the destination cluster put. #title font
    // uses cqi against the brand column, so an art size change legitimately
    // reflows title width — that is not the Home geometry contract.
    expect(menuAfter.width).toBeCloseTo(menuBefore.width, 0);
    expect(menuAfter.x).toBeCloseTo(menuBefore.x, 0);
    await page.evaluate(() => TitleLayout.reset());
    await testInfo.attach("factory-home-inspection", {
      body: JSON.stringify(observations), contentType: "application/json",
    });
    await cdp.detach();
  });
});

// #5206 — EVERY SIZE SLIDER DOES WHAT IT SAYS. Table-driven over tests/data/control-registry.json at Bryce's two
// phone cells with his exported profile (HUD SIZE 155.25, BUTTON SIZE 245): each race size slider is driven through
// the range the row offers and the rects are read back. Before the fix HUD SIZE painted nothing above 100 %, BUTTON
// SIZE was dead under 82 % and over the cap, a smaller HUD SIZE grew the steer pad and a bigger BUTTON SIZE shrank
// the gear cluster (docs/archive/notes/CONTROL-AUDIT-5206-2026-11-10.md). The pure half: tests/unit/hud-feel.test.mjs.
const CONTROL_REG = JSON.parse(readFileSync(new URL("../data/control-registry.json", import.meta.url), "utf8"));
const OWNER_PROFILE = JSON.parse(readFileSync(new URL("../../" + CONTROL_REG.profile, import.meta.url), "utf8"));
async function bootOwnerCell(page, cell, { race = true, store = {} } = {}) {
  await page.goto("/");
  await page.waitForFunction(() => window.__apex != null && window.__apex.race, null, { polling: 100, timeout: BOOT_MS });
  await page.evaluate(({ data, store }) => {
    SettingsExport.applySettings(data, {});
    for (const [k, v] of Object.entries(store)) localStorage.setItem("apex26." + k, JSON.stringify(v));
  }, { data: OWNER_PROFILE, store });
  await page.reload();
  await page.waitForFunction(() => window.__apex != null && window.__apex.race, null, { polling: 100, timeout: BOOT_MS });
  // #5655: __apex lands before the shell's boot flipper has moved the deferred sheets (settings-controls.css and the
  // rest, media="print") into the cascade; it flips them only once ALL have loaded. The race path's 1.5 s cap wait
  // hid that; race:false opened SETTINGS straight away and could measure the panel without its 44 px floors.
  // Route sheets (data-route) stay on print until their screen opens, by design.
  await page.waitForFunction(() => [...document.querySelectorAll('link[rel="stylesheet"]:not([data-route])')]
    .every((l) => l.media !== "print" && !!l.sheet), null, { polling: 100, timeout: BOOT_MS });
  const { sal, sar, sab } = cell.insets;
  if (sal || sar || sab) await page.addStyleTag({ content: `:root{--sal:${sal}px;--sar:${sar}px;--sat:0px;--sab:${sab}px;}` });
  if (!race) return;
  await page.evaluate(() => window.__apex.race("monza", "day", "dry"));
  await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
  await page.evaluate(() => window.__apex.headless(true));   // the HUD tick without the software-GL frame
  await page.waitForFunction(() => document.documentElement.style.getPropertyValue("--hud-cap") !== "", null, { polling: 100, timeout: BOOT_MS });
  // The race fit takes about a second of passes to settle after boot (measured: --hud-cap's steerKeep 1.186 -> 1.875
  // over 0.8 s at cell A). No player reaches SETTINGS in that second; a slider read inside it is a read of a draft.
  await page.waitForFunction(() => {
    const w = /** @type {any} */ (window), cap = document.documentElement.style.getPropertyValue("--hud-cap"), now = performance.now();
    if (w.__capSeen !== cap) { w.__capSeen = cap; w.__capAt = now; }
    return now - w.__capAt > 1500;
  }, null, { polling: 100, timeout: BOOT_MS });
}
// The rows wait for SETTINGS to open (#15641; the catch-up on a real open is scale-defaults.test.mjs). A real open is a
// modal over the HUD this test measures, so the screen only reads as open while one root-style write repaints the rows.
const sizeRowState = (page, id) => page.evaluate(async (id) => {
  const el = /** @type {HTMLInputElement} */ (document.getElementById(id)), w = /** @type {any} */ (window);
  const screen = /** @type {HTMLElement} */ (el.closest("dialog, .screen"));
  Object.defineProperty(screen, "hidden", { get: () => false, configurable: true });
  try {
    document.documentElement.style.setProperty("--test-rows", String(w.__rowReads = (w.__rowReads || 0) + 1));
    for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));   // scale.js repaints one frame after the write
    return { min: +el.min, max: +el.max, value: +el.value, label: document.getElementById(id + "-v").textContent };
  } finally { delete (/** @type {any} */ (screen).hidden); }
}, id);
const widths = (page, sels) => page.evaluate((sels) => sels.map((s) => {
  const el = document.querySelector(s);
  return el ? +el.getBoundingClientRect().width.toFixed(1) : 0;
}), sels);
// The audit's method: the slider's own `input` then `change` (a release; UI SIZE applies on it, #5256), then two
// forced fits, each awaited on --hud-fit-stamp (#13107).
async function driveSize(page, id, v) {
  await page.evaluate(({ id, v }) => {
    const el = /** @type {HTMLInputElement} */ (document.getElementById(id));
    el.value = String(v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, { id, v });
  for (let i = 0; i < 2; i++) await refitAndWaitStamp(page);   // two forced fits that have RUN, not two 450 ms sleeps
}
for (const [cellId, cell] of Object.entries(CONTROL_REG.cells)) {
  test.describe(`Size controls do what they say — cell ${cellId} ${cell.width}x${cell.height}, owner profile`, () => {
    test.use({ ...uiTestOptions({ touch: true, viewport: { width: cell.width, height: cell.height }, deviceScaleFactor: 1 }) });
    for (const row of CONTROL_REG.size.filter((r) => r.moves)) {
      test(`${row.id} (${row.names}): no dead travel, monotonic, the number is the painted size, nothing else moves`, async ({ page }) => {
        test.setTimeout(240_000);
        // The adaptive (automatic) HUD, where the band fit caps HUD and BUTTON SIZE: explicit empty sets. A fresh
        // phone's factory layout (hud-layout.js PHONE_STANDARD, #5977) places every piece by hand, so nothing caps there.
        await bootOwnerCell(page, cell, { store: { hudLayout: { v: 4, standard: { other: {}, helmet: {}, cockpit: {} } } } });
        // Untouched: the stored wish is kept, the thumb sits at what paints and the row says it is the cap.
        const at = await sizeRowState(page, row.id);
        expect(await page.evaluate((k) => JSON.parse(localStorage.getItem("apex26." + k)), row.key), "the stored wish survives the clamp").toBeGreaterThanOrEqual(at.max);
        expect(at.value, "the thumb is at the painted size").toBe(at.max);
        expect(at.max, "the range ends where this window stops painting").toBeLessThan(row.lim.max);
        expect(at.label, "the row shows the cap").toMatch(/ · max$/);
        // The first move pins the OTHER slider's wish to what it paints, and this row's range becomes the one that
        // keeps that painted size (BUTTON SIZE at cell A: 194 -> about 187 %). It must not collapse, and it must hold.
        await driveSize(page, row.id, at.min);
        const held = await sizeRowState(page, row.id);
        expect(held.min, "the first move leaves the minimum alone").toBe(at.min);
        expect(held.max, "the first move never widens the range").toBeLessThanOrEqual(at.max);
        expect(held.max, "and keeps at least 95 % of it").toBeGreaterThanOrEqual(at.max * 0.95);
        const stops = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round((held.min + (held.max - held.min) * t) * 4) / 4);
        const seen = [];
        // HUD SIZE paints two bands, each min(slider, its own cap) (#5256: the tower's cap no longer follows the dock, so
        // it can pass the bottom row's). A band held at its cap is named in the label; each band's widgets paint
        // exactly its number, and every step grows at least one band. Other rows: one band, `moves`, at the slider.
        const bands = row.movesTop ? [["bot", row.moves], ["top", row.movesTop]] : [["", row.moves]];
        for (const v of stops) {
          await driveSize(page, row.id, v);
          const st = await sizeRowState(page, row.id);
          expect(st.value, `${v}: the slider holds the value it was given`).toBe(v);
          expect([st.min, st.max], `${v}: the range holds while the slider moves`).toEqual([held.min, held.max]);
          expect(st.label.startsWith(relativeLabel(v, row.key === "hudBtnScale" ? 143.25 : 100)), `${v}: label "${st.label}" leads with the value`).toBe(true);
          const caps = await page.evaluate(() => UiScale.parseCaps(document.documentElement.style.getPropertyValue("--hud-cap")));
          const paints = bands.map(([k]) => (k ? Math.min(v, Math.ceil(caps[k] * 100 - 1e-6)) : v));
          bands.forEach(([k], b) => {
            if (k && paints[b] < v - 0.5) expect(st.label, `${v}: the label names the ${k === "top" ? "top" : "bottom"} row held at ${paints[b]} %`).toContain(` · ${k === "top" ? "top" : "bottom"} row ${paints[b]}%`);
          });
          seen.push({ v, paints, bands: await Promise.all(bands.map(([, sels]) => widths(page, sels))), still: await widths(page, row.still) });
        }
        for (let i = 1; i < seen.length; i++) {
          expect(seen[i].paints.some((p, b) => p > seen[i - 1].paints[b]), `${seen[i - 1].v} % -> ${seen[i].v} % grows a band (no dead travel)`).toBe(true);
          bands.forEach(([k, sels], b) => sels.forEach((sel, m) => {
            const w = seen[i].bands[b][m], was = seen[i - 1].bands[b][m], w0 = seen[0].bands[b][m];
            if (seen[i].paints[b] > seen[i - 1].paints[b]) expect(w, `${sel} grows from ${seen[i - 1].v} % to ${seen[i].v} % (no dead travel)`).toBeGreaterThan(was + 0.5);
            // The number is the painted size: widths scale with the band's number (2 % for the band's 1 % zoom grid).
            const ratio = (w / w0) / (seen[i].paints[b] / seen[0].paints[b]);
            expect(Math.abs(ratio - 1), `${sel} at ${seen[i].v} % (${k || "band"} ${seen[i].paints[b]} %) paints ${w} px, ${w0} px at ${seen[0].v} %`).toBeLessThan(0.02);
          }));
          for (let s = 0; s < row.still.length; s++) {
            expect(Math.abs(seen[i].still[s] - seen[0].still[s]), `${row.still[s]} must not move with ${row.id}: ${seen[0].still[s]} px at ${seen[0].v} %, ${seen[i].still[s]} px at ${seen[i].v} %`).toBeLessThan(1);
          }
        }
        // And back down: the first stop paints what it painted on the way up.
        await driveSize(page, row.id, stops[0]);
        const back = await widths(page, row.moves);
        for (let m = 0; m < row.moves.length; m++) expect(Math.abs(back[m] - seen[0].bands[0][m]), `${row.moves[m]} has no hysteresis`).toBeLessThan(1);
      });
    }
    // The top is NOT clamped: above the sheet's 125 % the title still grows. The bottom stops at 50 % on a phone (#5452; 70 under #5235).
    test("pm-uiscale (every menu): a phone stops at 50 % with 12 px text and 44 px rows, and the row names the zoom its own sheet paints at", async ({ page }) => {
      const ui = CONTROL_REG.size.find((r) => r.key === "uiScale");
      await bootOwnerCell(page, cell, { race: false, store: { uiScale: 40 } });
      await page.locator("#mb-settings").click();
      await page.locator("#pm-open-appearance").click();
      await expect(page.locator("#" + ui.id)).toBeVisible();
      // The sheet's entrance (sheet-in) and SheetShape's first-frame classification must land before the floor is read.
      const settled = await page.evaluate(settleLayout, { root: "#pmsettings-inner" });
      expect(settled.stable, "the settings sheet settled: " + (settled.reason || "")).toBe(true);
      const sheetZoom = () => page.evaluate((id) => +getComputedStyle(document.getElementById(id).closest(".sheet")).zoom, ui.id);
      expect(await sizeRowState(page, ui.id)).toEqual({ min: ui.phoneMin, max: ui.lim.max, value: ui.phoneMin, label: relativeLabel(ui.phoneMin, 70) });
      expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--ui-scale")), "a stored 40 % paints the minimum").toBe(String(ui.phoneMin / 100));
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem("apex26.uiScale"))), "and is raised in storage on load").toBe(ui.phoneMin);
      // At the minimum: the open panel's token-sized text paints >= 12 px and its controls >= 44 px.
      const floor = await page.evaluate(() => {
        const panel = document.getElementById("pm-panel-appearance"), z = +getComputedStyle(/** @type {Element} */ (panel.closest(".sheet"))).zoom;
        const shown = (/** @type {Element} */ el) => el.getClientRects().length > 0;
        const rows = [...panel.querySelectorAll("button, input, select")].filter(shown).map((el) => {
          const r = el.getBoundingClientRect();
          return { id: el.id || el.className || el.tagName, w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, min: Math.min(r.width, r.height) };
        });
        const least = rows.reduce((a, b) => (b.min < a.min ? b : a));
        const probe = panel.appendChild(Object.assign(document.createElement("span"), { textContent: "x" }));
        probe.style.fontSize = "var(--fs-micro)";
        const micro = parseFloat(getComputedStyle(probe).fontSize) * z;
        probe.remove();
        return { micro, tap: least.min, least: { id: least.id, w: least.w, h: least.h } };
      });
      expect(floor.micro, "the smallest type rung paints 12 px").toBeGreaterThanOrEqual(11.95);
      expect(floor.tap, "the smallest control in the panel paints 44 px: " + JSON.stringify(floor.least)).toBeGreaterThanOrEqual(43.5);
      for (const v of [100, 125, 150, 200]) {
        await page.evaluate(({ id, v }) => {
          const el = /** @type {HTMLInputElement} */ (document.getElementById(id));
          el.value = String(v);
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));   // UI SIZE applies on release (#5256)
        }, { id: ui.id, v });
        const z = Math.round(Math.min(v / 100, ui.sheetZoom) * 100);
        await expect.poll(sheetZoom, `${v} %: the sheet paints min(wish, ${ui.sheetZoom})`).toBeCloseTo(z / 100, 2);
        await expect(page.locator(`#${ui.id}-v`), `${v} %: the number is the wish, the note is what this sheet paints`).toHaveText(z < v ? `${relativeLabel(v, 70)} · this menu ${relativeLabel(z, 70)}` : relativeLabel(v, 70));
        expect(await page.evaluate(() => JSON.parse(localStorage.getItem("apex26.uiScale")))).toBe(v);
        expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--ui-scale"))).toBe(String(v / 100));
      }
    });
  });
}
