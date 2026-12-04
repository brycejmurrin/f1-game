// @ts-check
// Tests for button/touch steer mode: auto-throttle, disabled calibrate button,
// stable settings-menu layout, and race-settings layout (portrait + landscape).
// fixtures' test (not @playwright/test) so apex26.gfxBackend=webgl2 is pinned —
// shared CI coverage is native GLX; TLX product coverage lives in tlx-probes.
// Without that pin this file cold-booted TLX after a long selected shard and
// waitReady died at BOOT_MS with the title screen still up (CI run 36967469812).
import { test, expect, BOOT_MS, clickLive, bootApex, collectPageErrors } from "../helpers/fixtures.js";
import { galleryPath } from "../helpers/output-paths.js";
import { uiTestOptions } from "../../tools/lib/ui-device-profile.mjs";

// DPR 1 is an intentional low-raster geometry profile, not native-device pixel evidence.
const PORTRAIT  = { width: 390, height: 844 };
const LANDSCAPE = { width: 844, height: 390 };

test.describe("Garage categories — touch scrolling", () => {
  test.use({ ...uiTestOptions({ touch: true, viewport: LANDSCAPE, deviceScaleFactor: 1 }) });

  async function garage(page, scale) {
    await page.addInitScript((pct) => localStorage.setItem("apex26.uiScale", String(pct)), scale);
    await page.goto("/");
    await waitReady(page);
    await page.evaluate(() => window.__apex.headless(true));
    await page.locator("#mb-garage").tap();
    await page.waitForFunction(() => document.querySelectorAll('#cs-tabs [role="tab"]').length > 0,
      null, { polling: 100, timeout: BOOT_MS });
  }

  async function swipe(context, page, axis, distance, group, edge = "inner") {
    const point = await page.locator("#cs-tabs").evaluate((rail, arg) => {
      const r = rail.getBoundingClientRect();
      const row = [...rail.querySelectorAll(".cs-tab-row")].find((el) => el.dataset.tier === arg.group);
      if (!row) throw new Error(`missing category group: ${arg.group}`);
      const visible = [...row.querySelectorAll(".cs-tab")].map((tab) => tab.getBoundingClientRect())
        .filter((b) => b.width > 0 && b.height > 0 && b.left >= r.left - 1 && b.right <= r.right + 1 && b.top >= r.top - 1 && b.bottom <= r.bottom + 1);
      const b = arg.edge === "last" ? visible[visible.length - 1] : visible[Math.max(0, visible.length - 2)];
      if (!b) throw new Error("no category button inside the scrollport");
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    }, { group, edge });
    const hit = await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      const rail = document.getElementById("cs-tabs");
      return { ok: !!(el && rail && (el === rail || rail.contains(el))), tag: el ? (el.getAttribute("data-cs-cat") || el.id || el.tagName) : "none" };
    }, point);
    if (!hit.ok) throw new Error(`category swipe missed #cs-tabs (${hit.tag} at ${Math.round(point.x)},${Math.round(point.y)})`);
    const cdp = await context.newCDPSession(page);
    try {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
      for (let step = 1; step <= 12; step++) {
        const moved = { ...point, [axis]: point[axis] + distance * step / 12 };
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [moved] });
        // Give each sample a compositor frame, as a real moving finger does.
        await page.evaluate(() => new Promise(requestAnimationFrame));
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally { await cdp.detach(); }
  }

  test("vertical category buttons scroll both groups and still activate on a tap", async ({ page, context }) => {
    await garage(page, 75);
    await expect(page.locator("#cs-inner")).toHaveAttribute("data-pair", "on");
    const rail = page.locator("#cs-tabs");
    // Keep the pan axis consistent through both DOM groups, including the
    // display:contents wrappers whose touch policy differs between engines.
    const blocked = await rail.locator(".cs-tab").evaluateAll((tabs) => tabs.flatMap((tab) => {
      const denied = [];
      for (let e = tab; e && e.id !== "cs-tabs"; e = e.parentElement) {
        const action = getComputedStyle(e).touchAction;
        if (action !== "auto" && action !== "manipulation" && !action.split(/\s+/).includes("pan-y")) {
          denied.push({ category: tab.getAttribute("data-cs-cat"), action });
        }
      }
      return denied;
    }));
    expect(blocked, "every category permits the vertical rail's pan gesture").toEqual([]);
    const selected = await rail.locator('[aria-selected="true"]').getAttribute("data-cs-cat");
    await swipe(context, page, "y", -90, "Performance categories");
    await expect.poll(() => rail.evaluate((el) => el.scrollTop)).toBeGreaterThan(20);
    await expect(rail.locator('[aria-selected="true"]')).toHaveAttribute("data-cs-cat", selected);
    // Start the next gesture on a finishing/setup button, away from the thumb.
    const end = await rail.evaluate((el) => { el.scrollTop = el.scrollHeight; return el.scrollTop; });
    await swipe(context, page, "y", 90, "Finishing and setup categories");
    await expect.poll(() => rail.evaluate((el) => el.scrollTop)).toBeLessThan(end - 20);
    await rail.locator('[data-cs-cat="livery"]').tap();
    await expect(page.locator("#cs-options")).toHaveAttribute("aria-labelledby", "cs-tab-livery");
  });

  test("the portrait category strip still scrolls horizontally over its buttons", async ({ page, context }) => {
    await page.setViewportSize(PORTRAIT);
    await garage(page, 115);
    await expect(page.locator("#cs-inner")).toHaveAttribute("data-pair", "off");
    const rail = page.locator("#cs-tabs");
    // data-pair flips in the same classify pass that makes #cs-tabs the
    // horizontal scroller. Swiping on the first paint scrolls a node the next
    // rebuild replaces, so scrollLeft is 0 and the retry — once the strip has
    // stopped changing — passes (#2742, render shard, scrollLeft received 0).
    await page.waitForFunction(() => {
      const el = document.getElementById("cs-tabs");
      const inner = document.getElementById("cs-inner");
      if (!el || !inner || inner.dataset.pair !== "off") return false;
      const overflowX = getComputedStyle(el).overflowX;
      if (overflowX !== "auto" && overflowX !== "scroll") return false;
      if (el.scrollWidth <= el.clientWidth + 20) return false;
      const box = el.getBoundingClientRect();
      const sig = `${el.querySelectorAll(".cs-tab").length}:${el.scrollWidth}:${Math.round(box.width)}x${Math.round(box.height)}`;
      if (el._apexStripSig !== sig) { el._apexStripSig = sig; el._apexStripHits = 0; }
      el._apexStripHits += 1;
      return el._apexStripHits >= 3;
    }, null, { polling: 100, timeout: BOOT_MS });
    const travel = await rail.evaluate((el) => {
      const railBox = el.getBoundingClientRect();
      const next = [...el.querySelectorAll(".cs-tab")].find((t) => t.getBoundingClientRect().left > railBox.left + 8);
      const w = next ? next.getBoundingClientRect().width : 80;
      const delta = next ? next.getBoundingClientRect().left - railBox.left : 140;
      // Past the mandatory snap midpoint, so a zero-velocity release cannot return home.
      return Math.ceil(delta + w * 0.6);
    });
    await swipe(context, page, "x", -Math.max(travel, 80), "Performance categories", "last");
    await expect.poll(() => rail.evaluate((el) => el.scrollLeft), { timeout: 5_000 }).toBeGreaterThan(20);
    await rail.locator('[data-cs-cat="aero"]').tap();
    await expect(page.locator("#cs-options")).toHaveAttribute("aria-labelledby", "cs-tab-aero");
  });
});

test("CAM touch long-press keeps the picker open after normal capture release", async ({ page, context }) => {
  await page.setViewportSize(LANDSCAPE);
  await page.goto("/");
  await waitReady(page);
  await page.evaluate(() => { window.__apex.headless(true); window.__apex.race("bahrain"); });
  await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
  await page.evaluate(() => window.__apex.go());
  const cam = page.locator("#btn-cam");
  await expect(cam).toBeVisible();
  const box = await cam.boundingBox();
  expect(box).not.toBeNull();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
  await page.waitForFunction(() => document.getElementById("campicker")?.hidden === false, null, { polling: 100, timeout: 5000 });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(page.locator("#campicker")).toBeVisible();
  await page.locator('#campicker [data-category="chase"]').click();
  await page.locator('#campicker [data-idx="1"]').click();
  await expect(cam).toHaveText("FAR");
  await expect(page.locator("#campicker")).toBeHidden();
});

// Shipped TEXT SIZE large / HOME SCENE photo change the select strip's tile
// width, so tablet 768px can leave row 8's snap target at 0 (CI Expected >0,
// Received 0). Pin the previous look so this file stays a touch-scroll
// contract, not a type-scale test.
const PIN_PREVIOUS_LOOK = () => {
  try {
    localStorage.setItem("apex26.textSize", '"normal"');
    localStorage.setItem("apex26.uiContrast", '"off"');
    localStorage.setItem("apex26.homeScene", '"garage"');
  } catch (_) {}
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(PIN_PREVIOUS_LOOK);
});

// A sheet enters with `sheet-in` (0.19s, translateY(10px) scale(0.985) — see
// css/components.css), so a sheet measured or photographed mid-flight is
// genuinely 0.985x its final size and 10px low. Read as layout, that is a
// phantom shift of exactly the kind "buttons keep their positions" exists to
// catch — it was comparing a still-animating sheet against a settled one.
// Waiting it out does not work: the game parks its rAF loop behind the menu, so
// the document stops producing frames and the animation clock stops with it —
// the entrance sits frozen at t=0 until some input forces a frame. Turn the
// motion off instead. css/components.css gates every sheet animation behind
// `prefers-reduced-motion: no-preference`, so the reduced mode lands the final
// layout on the first frame; these are layout and behaviour tests and none of
// them assert motion. It has to be this per-page call — `test.use({
// reducedMotion })` does not reach the page under this config (matchMedia still
// reports no-preference).
async function waitReady(page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  // BOOT_MS, not a hand-rolled 10 s: a SwiftShader boot here measures 11-33 s (2026-09-01).
  await page.waitForFunction(() => window.__apex && window.__apex.race, null, { polling: 100, timeout: BOOT_MS });
}

// Wait for the game to RENDER `n` more frames (cameraState().renderFrame is the
// render loop's own counter). For a NEGATIVE check — "that input did not move
// the view", "the menu survived the keyup" — this is the state to wait on: the
// loop has had real frames in which to react, however slow the box is.
async function awaitRenderFrames(page, n = 2) {
  const f0 = await page.evaluate(() => window.__apex.cameraState().renderFrame);
  await page.waitForFunction(({ f0, n }) => window.__apex.cameraState().renderFrame >= f0 + n,
    { f0, n }, { polling: 100, timeout: BOOT_MS });
}

async function openPauseMenu(page) {
  await page.evaluate(() => window.__apex.race("bahrain"));
  await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
  // `go()` IS LOAD-BEARING for the lighting-tuner walk (and every other
  // ADVANCED VISUALS door): syncSettingsAvailability disables #pm-lighting
  // unless state === "race", and race() starts in COUNTDOWN. park() freezes
  // the sim, so a park mid-count freezes the gantry too — lighting stays
  // disabled, .click() fires no handler, and openLightingPhotoMode never
  // reaches photo-mode. lighting-tuner-grade / ui-redesign already call go()
  // first; this file was relying on the countdown finishing before park.
  await page.evaluate(() => { window.__apex.go(); window.__apex.park(0.1); });
  await page.waitForFunction(() => {
    const b = document.getElementById("pausebtn");
    return !!b && !b.hidden;
  }, null, { polling: 100, timeout: BOOT_MS });
  // Race is rendering (park keeps the loop for the parked view) — Playwright's
  // actionability poll shares that main thread (see clickLive / lighting-tuner-grade).
  await clickLive(page, "pausebtn");
  await page.waitForFunction(() => !document.getElementById("pausemenu").hidden,
    null, { polling: 100, timeout: BOOT_MS });
}

// Steering / lighting / gears controls now live on the SETTINGS sub-menu.
async function openPauseSettings(page) {
  await openPauseMenu(page);
  await page.locator("#pm-settings").click();
  await page.locator("#pmsettings").waitFor({ state: "visible" });
}

async function openPauseControls(page) {
  await openPauseSettings(page);
  await page.locator("#pm-open-controls").click();
  await page.locator("#pm-panel-controls").waitFor({ state: "visible" });
}

async function cycleToPauseSteerMode(page, targetText) {
  // STEERING INPUT is a setting row: pick the mode in its select.
  // Assert the option EXISTS first. selectOption() matches a bare string against
  // the option's VALUE and simply retries when nothing matches, so a wrong mode
  // name burns the whole 60 s budget and then reports a bare timeout — which
  // reads exactly like the SwiftShader actionability stalls elsewhere in this
  // suite, and is not one. Two cases below asked for "button" when the value has
  // always been "buttons" (STEER_MODES in js/game.js), and that one character
  // was twice written off as a pre-existing environmental failure. A list
  // mismatch now fails in a second, naming the options that do exist.
  const mode = targetText.toLowerCase();
  const values = await page.locator("#pm-steer-sel option").evaluateAll((os) => os.map((o) => o.value));
  expect(values, `#pm-steer-sel has no option "${mode}"`).toContain(mode);
  // TILT: enableTilt()'s no-sensor path (hard-deny or 1.5 s without gyroSeen)
  // flips back to BUTTONS and leaves #pm-calib disabled — CI run 38033644776
  // failed "calibrate button enabled in tilt mode" that way. headless() gates
  // both fallbacks (game.js); seed a reading so gyroSeen is true if a sensor
  // API exists. Drive the select via change event (same as sliders.spec) —
  // Playwright selectOption({force}) sometimes sets the value without firing
  // change under hasTouch, so setSteerMode never ran.
  if (mode === "tilt") {
    await page.evaluate(() => { if (window.__apex) window.__apex.headless(true); });
  }
  await page.evaluate((mode) => {
    const sel = document.getElementById("pm-steer-sel");
    sel.value = mode;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  }, mode);
  if (mode === "tilt") {
    await page.evaluate(() => {
      try {
        const e = new Event("deviceorientation");
        Object.assign(e, { alpha: 0, beta: 0, gamma: 8, absolute: false });
        window.dispatchEvent(e);
      } catch (_) { /* no DOE */ }
    });
  }
  await page.waitForFunction((mode) => {
    const sel = document.getElementById("pm-steer-sel");
    const calib = document.getElementById("pm-calib");
    if (!sel || !calib || sel.value !== mode) return false;
    return mode === "tilt" ? !calib.disabled : !!calib.disabled;
  }, mode, { polling: 100, timeout: 5000 });
}

async function openLightingPhotoMode(page) {
  await openPauseSettings(page);
  // Menu clicks stay as locator.click: the pause menu parks the render loop, so
  // Playwright's stability checks are cheap here (lighting-tuner-grade's table).
  await page.locator("#pm-open-visual").click();
  await expect(page.locator("#pm-visual-tuners")).toHaveAttribute("open", "");
  // openSettings() re-runs syncSettingsAvailability; after go() the door is live.
  await page.waitForFunction(() => {
    const b = document.getElementById("pm-lighting");
    return !!b && !b.disabled;
  }, null, { polling: 100, timeout: BOOT_MS });
  await page.locator("#pm-lighting").click();
  await page.waitForFunction(() => document.body.classList.contains("lt-open"),
    null, { polling: 100, timeout: BOOT_MS });
  // Free Camera remains on the toolbar even when compact tools are folded.
  await expect(page.locator("#lighting .ew-toolbar #pc-toggle")).toBeVisible();
  // Opening the tuner starts the live-preview render path — #pc-toggle must
  // use clickLive or the actionability poll pays for SwiftShader frames.
  await clickLive(page, "pc-toggle");
  await page.waitForFunction(() => document.body.classList.contains("photo-mode"),
    null, { polling: 100, timeout: BOOT_MS });
}

async function expectNormalRaceControls(page) {
  const state = await page.evaluate(() => ({
    lightingHidden: document.getElementById("lighting").hidden,
    pauseHidden: document.getElementById("pausemenu").hidden,
    photoControlsHidden: document.getElementById("photo-controls").hidden,
    ltOpen: document.body.classList.contains("lt-open"),
    photoMode: document.body.classList.contains("photo-mode"),
    pauseButtonHidden: document.getElementById("pausebtn").hidden,
  }));
  expect(state).toEqual({
    lightingHidden: true,
    pauseHidden: true,
    photoControlsHidden: true,
    ltOpen: false,
    photoMode: false,
    pauseButtonHidden: false,
  });
}

test.describe("Lighting tuner — pause lifecycle", () => {
  test.use({ ...uiTestOptions({ touch: true, viewport: LANDSCAPE, deviceScaleFactor: 1 }) });

  // ESCAPE IS ONE STEP BACK, not the emergency exit it used to be. It called
  // setPaused(false), which threw away the fly-cam, the tuner panel AND the
  // pause in a single press — three screens for one key. #photo-controls is a
  // layer in its own right now (js/ui/layers.js) carrying
  // data-esc-close="pc-exit", so the first press lands you back on the panel
  // you opened the camera from. The pause key and gamepad Start below keep the
  // old all-the-way-out behaviour, which is the point of the distinction.
  test("Escape leaves tuner-owned photo mode and leaves the tuner open", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await openLightingPhotoMode(page);
    await page.keyboard.press("Escape");
    await expect(page.locator("body")).not.toHaveClass(/photo-mode/);
    await expect(page.locator("body")).toHaveClass(/lt-open/);
    expect(await page.evaluate(() => document.getElementById("lighting").hidden)).toBe(false);
    expect(await page.evaluate(() => document.getElementById("photo-controls").hidden)).toBe(true);
  });

  // #2159: with phone insets the fly-cam bar ran 59px into the docked panel and
  // a tap on FREE CAMERA landed on the bar (a Chromium calc mis-resolution of
  // `--dock-px / --ui-scale`). The bar must end left of the panel.
  test("fly-cam bar stays clear of the docked tuner panel with phone insets", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await openLightingPhotoMode(page);
    const geo = await page.evaluate(async () => {
      for (const [k, v] of [["--sal", "47px"], ["--sar", "47px"], ["--sab", "21px"]]) document.documentElement.style.setProperty(k, v);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const bar = document.getElementById("pc-bar").getBoundingClientRect();
      const panel = document.getElementById("lighting-inner").getBoundingClientRect();
      const t = document.getElementById("pc-toggle").getBoundingClientRect();
      const hit = document.elementFromPoint(t.x + t.width / 2, t.y + t.height / 2);
      return { barRight: bar.right, panelLeft: panel.left, hit: hit && hit.closest("#pc-toggle") ? "pc-toggle" : hit && hit.id,
        covered: hit && !hit.closest("#pc-toggle") ? hit.tagName + "." + String(hit.className) + " in #" + (hit.closest("[id]") || {}).id : null,
        rects: { toggle: [t.x, t.y, t.width, t.height].map(Math.round), hit: hit ? [hit.getBoundingClientRect().x, hit.getBoundingClientRect().y, hit.getBoundingClientRect().width, hit.getBoundingClientRect().height].map(Math.round) : null,
          panel: [panel.x, panel.y, panel.width, panel.height].map(Math.round), bar: [bar.x, bar.y, bar.width, bar.height].map(Math.round) },
        view: document.getElementById("lighting-inner").dataset.editorView, body: document.body.className } ;
    });
    expect(geo.barRight, JSON.stringify(geo)).toBeLessThan(geo.panelLeft);
    expect(geo.hit, JSON.stringify(geo)).toBe("pc-toggle");
  });

  // …and pressing it again walks the real route back out, one screen per press.
  test("Escape walks free cam -> tuner -> visual studio -> settings -> pause -> racing", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await openLightingPhotoMode(page);
    const scene = page.locator("#pc-scene"), launcher = page.locator("#pc-toggle");
    await expect(scene).toBeFocused();
    const target = await page.evaluate(() => window.__apex.camState().tgt);
    await page.keyboard.down("ArrowLeft");
    try {
      await page.waitForFunction((before) => window.__apex.camState().tgt.some((v, i) => Math.abs(v - before[i]) > 0.1),
        target, { polling: 100, timeout: BOOT_MS });
    } finally {
      await page.keyboard.up("ArrowLeft");
    }
    await page.keyboard.press("Tab");
    await expect(launcher).toBeFocused();
    const panel = page.locator("#pc-panel"), camera = page.locator("#pc-focus-camera");
    await panel.focus();
    await page.keyboard.press("Space");
    await expect(panel).toHaveText("SHOW PANEL");
    await page.keyboard.press("Space");
    await expect(panel).toHaveText("HIDE PANEL");
    await camera.focus();
    await page.keyboard.press("Enter");
    await expect(scene).toBeFocused();
    const where = async () => page.evaluate(() => {
      const $ = (id) => document.getElementById(id);
      return {
        photo: document.body.classList.contains("photo-mode"),
        lighting: !$("lighting").hidden,
        // Tuners hide Settings while preserving their originating page.
        visual: !$("pmsettings").hidden && !$("pm-panel-visual").hidden,
        settingsHome: !$("pm-settings-index").hidden,
        settings: !$("pmsettings").hidden,
        pause: !$("pausemenu").hidden,
      };
    });
    const expectAt = async (want) => { const got = await where(); expect(got, "got " + JSON.stringify(got)).toEqual(want); };
    await page.keyboard.press("Escape");
    await expectAt({ photo: false, lighting: true, visual: false, settingsHome: false, settings: false, pause: false });
    await expect(launcher).toBeFocused();
    await page.keyboard.press("Escape");
    await expectAt({ photo: false, lighting: false, visual: true, settingsHome: false, settings: true, pause: false });
    await page.keyboard.press("Escape");
    await expectAt({ photo: false, lighting: false, visual: false, settingsHome: true, settings: true, pause: false });
    await page.keyboard.press("Escape");
    await expectAt({ photo: false, lighting: false, visual: false, settingsHome: false, settings: false, pause: true });
    await page.keyboard.press("Escape");
    await expectAt({ photo: false, lighting: false, visual: false, settingsHome: false, settings: false, pause: false });
  });

  /* ESCAPE MUST BE ABLE TO PAUSE AT ALL, which is not as obvious as it sounds:
     #pausemenu is a <dialog>, so opening it from a keydown handler hands Chrome
     a close-watcher mid-keypress and the watcher consumes the KEYUP of the very
     Escape that opened it. Measured before the fix: shown on keydown, hidden
     again on keyup, i.e. one press did nothing at all. js/input/input.js
     preventDefaults the Escape it spends on PAUSE, which suppresses the close
     request. Without that line this test fails and the ladder above still
     passes, so it earns its place. */
  test("Escape pauses a running race, and the menu survives the keyup", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await page.evaluate(() => window.__apex.race("bahrain"));
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => { window.__apex.go(); window.__apex.jump(0.2, 40, 0); });
    // PAUSE acts only in a running race with the pause door up (openPauseMenu's wait).
    await page.waitForFunction(() => {
      const b = document.getElementById("pausebtn");
      return window.__apex.info().state === "race" && !!b && !b.hidden;
    }, null, { polling: 100, timeout: BOOT_MS });
    // focus must be off the pause BUTTON, or this measures the button's own key
    // handling rather than the global one.
    await page.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur());
    await page.keyboard.press("Escape");
    await expect(page.locator("#pausemenu")).toBeVisible();
    // Then let the browser run two animation frames past the keyup (the bug closed
    // the menu again on it). Browser frames, not render frames: a bare pause menu
    // stops render(), so cameraState().renderFrame would never advance here.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    expect(await page.evaluate(() => document.getElementById("pausemenu").hidden)).toBe(false);
  });

  test("pause key leaves tuner-owned photo mode and restores race controls", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await openLightingPhotoMode(page);
    await page.evaluate(() => window.dispatchEvent(
      new KeyboardEvent("keydown", { code: "KeyP", bubbles: true })
    ));
    await expectNormalRaceControls(page);
  });

  test("gamepad pause leaves tuner-owned photo mode and restores race controls", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await openLightingPhotoMode(page);
    await page.evaluate(() => {
      const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false }));
      const pad = { connected: true, mapping: "standard", axes: [0, 0, 0, 0], buttons };
      navigator.getGamepads = () => [pad, null, null, null];
      window.dispatchEvent(new Event("gamepadconnected"));
      Input.poll();
      buttons[9] = { pressed: true, value: 1, touched: true };
      Input.poll();
    });
    await expectNormalRaceControls(page);
  });
});

/* THE FREE CAMERA'S TOUCH CONTROLS — the half of the tuner nothing had ever
   exercised. Everything above drives photo mode's LIFECYCLE (does it open, does
   it close); nothing pressed #pc-move or #pc-look or asserted that photoMove /
   photoLook ever became non-zero, so the sticks could break outright and CI
   would stay green. They did break, on iPad specifically, and each test here
   pins one of the reasons.

   Pointer events are dispatched rather than driven through page.touchscreen
   because these are about the HANDLERS' bookkeeping — which pointer owns a
   drag, what happens when one is taken away mid-hold — and that needs pointerId
   control the high-level helper does not offer. */
test.describe("Lighting tuner — free camera touch controls", () => {
  test.use({ ...uiTestOptions({ touch: true, viewport: LANDSCAPE, deviceScaleFactor: 1 }) });

  // Press a stick `dy` px above its centre and report what the handler stored.
  const pressStick = (page, id, dy) => page.evaluate(({ id, dy }) => {
    const el = document.getElementById(id);
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const opts = (cy) => ({ pointerId: 7, pointerType: "touch", isPrimary: true,
      bubbles: true, cancelable: true, clientX: x, clientY: cy, buttons: 1 });
    el.dispatchEvent(new PointerEvent("pointerdown", opts(y)));
    el.dispatchEvent(new PointerEvent("pointermove", opts(y + dy)));
    return { rect: { w: r.width, h: r.height }, nub: el.querySelector(".pc-nub").style.transform };
  }, { id, dy });

  test("a touch drag on the MOVE stick registers", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await openLightingPhotoMode(page);
    const res = await pressStick(page, "pc-move", -30);
    expect(res.rect.w, "the stick is laid out and hittable").toBeGreaterThan(10);
    // The nub tracking the finger is the observable proof the handler ran to
    // completion — it is set on the same line that writes the movement vector,
    // AFTER the setPointerCapture that used to be able to throw and abort here.
    expect(res.nub).toMatch(/translate\(0px, *-\d/);
  });

  /* THE LATCH. css/hud.css display:none's the whole overlay the moment a
     .screen.dim opens, and HIDE HUD does the same — both can fire with a thumb
     down. A touch pointer holds IMPLICIT capture, so removing the element loses
     the capture instead of delivering a pointerup: the vector kept its last
     value and updatePhotoCam flew the camera away for good, with no control
     left on screen to stop it. wirePhotoStick listens for lostpointercapture. */
  test("a stick taken away mid-hold does not latch the camera on", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await openLightingPhotoMode(page);
    await pressStick(page, "pc-move", -30);
    const held = await page.evaluate(() => document.querySelector("#pc-move .pc-nub").style.transform);
    expect(held, "the stick is held before we yank it").toMatch(/translate\(0px, *-\d/);

    const after = await page.evaluate(async () => {
      const el = document.getElementById("pc-move");
      // What the CSS does when a modal opens over the fly-cam.
      document.getElementById("photo-controls").style.display = "none";
      el.dispatchEvent(new PointerEvent("lostpointercapture", { pointerId: 7, bubbles: true }));
      await new Promise((r) => setTimeout(r, 50));
      return el.querySelector(".pc-nub").style.transform;
    });
    // The browser normalises the `translate(0,0)` the code writes into
    // `translate(0px, 0px)`, so match on "no offset" rather than on the literal.
    expect(after.replace(/\s|px/g, "")).toBe("translate(0,0)");
  });

  /* THE RESTORE EYE (#3562). With the photo UI hidden, #pc-restore is the only
     control on screen. Buttons activate on Space KEYUP, and photo mode's Space
     = camera-up alias preventDefault'ed it on both edges, so a keyboard user
     could hide the controls and never get them back. Tap and Space both work. */
  test("#pc-restore brings the hidden photo UI back on a tap and on Space", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await openLightingPhotoMode(page);
    const hidden = () => page.evaluate(() => document.body.classList.contains("pc-uihidden"));
    await page.tap("#pc-hud");
    expect(await hidden(), "HIDE HUD hides the photo UI").toBe(true);
    await page.tap("#pc-restore");
    expect(await hidden(), "a tap on the eye restores it").toBe(false);
    await page.tap("#pc-hud");
    await page.focus("#pc-restore");
    await page.keyboard.press("Space");
    expect(await hidden(), "Space on the focused eye restores it").toBe(false);
  });

  /* THE CANCELLED DRAG. iOS fires pointercancel with no pointerup whenever the
     system claims a touch. photoMouse.drag latched true, and because the window
     pointermove handler accepted ANY pointer, the finger working a thumbstick
     then also fed the look-drag and the view whipped between two positions —
     which reads as "the sticks don't work". */
  test("a cancelled scene drag releases, and a foreign pointer cannot move it", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await openLightingPhotoMode(page);
    // camState() is the observable: the fly-cam publishes through dbgCam, so
    // "did that pointer move the view" is answerable without reading privates.
    const eye = () => page.evaluate(() => window.__apex.camState().eye.slice());
    // Negative checks: give the fly-cam rendered frames in which it could move.
    const settle = () => awaitRenderFrames(page, 2);

    const ev = (type, id, x, y, onCanvas) => page.evaluate(({ type, id, x, y, onCanvas }) => {
      const target = onCanvas ? document.getElementById("game") : window;
      target.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch",
        isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY: y, buttons: 1 }));
    }, { type, id, x, y, onCanvas });

    // A drag owned by pointer 3 must ignore pointer 9 entirely.
    await ev("pointerdown", 3, 400, 200, true);
    const before = await eye();
    await ev("pointermove", 9, 760, 340, false);
    await settle();
    expect(await eye(), "a pointer that never touched the canvas must not steer the view")
      .toEqual(before);

    // Cancel with no pointerup — the iOS case — must release the drag.
    await ev("pointercancel", 3, 400, 200, true);
    await ev("pointermove", 3, 820, 420, false);
    await settle();
    expect(await eye(), "a cancelled drag is over; later moves are inert").toEqual(before);
  });

  /* THE LAYOUT, and the one bug that could only ever show on a touch device.
     #lighting-inner is a `.sheet`, and css/components.css puts
     `zoom: var(--ui-scale)` on every sheet — so the panel PAINTS --dock-w x
     --ui-scale wide, while css/hud.css positioned the LOOK stick and the
     climb/dive column from the unscaled --dock-w. --ui-scale ships at 1 on every
     pointer (it used to be 1.15 under `(pointer: coarse)`), so the arithmetic
     was exact on every desktop and short by 15-30% when a player raised UI SIZE:
     measured, the stick cleared the panel by ~13px at 115% and sat ON it at
     UI SIZE 130%. */
  for (const scale of ["1", "1.15", "1.3"]) {
    test(`the LOOK stick clears the tuner panel at UI scale ${scale}`, async ({ page }) => {
      await page.goto("/");
      await waitReady(page);
      await openLightingPhotoMode(page);
      const box = await page.evaluate((s) => {
        document.documentElement.style.setProperty("--ui-scale", s);
        // force layout after the custom-property change
        void document.body.offsetWidth;
        const panel = document.getElementById("lighting-inner").getBoundingClientRect();
        const look = document.getElementById("pc-look").getBoundingClientRect();
        const alt = document.querySelector(".pc-altcol").getBoundingClientRect();
        return { panelLeft: panel.left, panelW: panel.width, lookRight: look.right, altRight: alt.right };
      }, scale);
      expect(box.panelW, "the panel is actually laid out").toBeGreaterThan(10);
      expect(box.lookRight,
        `LOOK stick (right ${box.lookRight}) must stay left of the panel (left ${box.panelLeft})`)
        .toBeLessThanOrEqual(box.panelLeft);
      expect(box.altRight,
        `climb/dive column (right ${box.altRight}) must stay left of the panel (left ${box.panelLeft})`)
        .toBeLessThanOrEqual(box.panelLeft);
    });
  }
});

// hasTouch prevents game from adding body.desktop class (which hides steer/calib btns)
test.describe("Pause menu — tilt mode", () => {
  test.use({ ...uiTestOptions({ touch: true, viewport: LANDSCAPE, deviceScaleFactor: 1 }) });

  test("calibrate button enabled in tilt mode", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await openPauseControls(page);
    await cycleToPauseSteerMode(page, "tilt");   // waits on the select + #pm-calib state
    const calib = page.locator("#pm-calib");
    await expect(calib).toBeVisible();
    await expect(calib).toBeEnabled();
    await page.screenshot({ path: galleryPath("ui-button-touch", "pause-tilt-landscape.png") });
  });
});

test.describe("Pause menu — button mode", () => {
  test.use({ ...uiTestOptions({ touch: true, viewport: LANDSCAPE, deviceScaleFactor: 1 }) });

  test("calibrate button disabled (still visible) in button mode", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await openPauseControls(page);
    await cycleToPauseSteerMode(page, "buttons");   // waits on the select + #pm-calib state
    // Disabled, NOT hidden — hiding it reflowed the settings grid so the next
    // tap landed on a different button (see setSteerMode in game.js).
    const calib = page.locator("#pm-calib");
    await expect(calib).toBeVisible();
    await expect(calib).toBeDisabled();
    await page.screenshot({ path: galleryPath("ui-button-touch", "pause-button-landscape.png") });
  });
});

test.describe("Pause menu — touch mode", () => {
  test.use({ ...uiTestOptions({ touch: true, viewport: LANDSCAPE, deviceScaleFactor: 1 }) });

  test("calibrate button disabled (still visible) in touch mode", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await openPauseControls(page);
    await cycleToPauseSteerMode(page, "touch");   // waits on the select + #pm-calib state
    const calib = page.locator("#pm-calib");
    await expect(calib).toBeVisible();
    await expect(calib).toBeDisabled();
    await page.screenshot({ path: galleryPath("ui-button-touch", "pause-touch-landscape.png") });
  });
});

// Regression: changing STEER used to hide pm-calib/pm-gears, reflowing the
// settings grid mid-interaction — the next tap aimed at one button landed on
// another (worst case HIDE HUD, which closed the whole menu). Every settings
// button must keep its exact position across a steer-mode change.
test.describe("Pause settings — stable layout", () => {
  test.use({ ...uiTestOptions({ touch: true, viewport: LANDSCAPE, deviceScaleFactor: 1 }) });

  test("buttons keep their positions when steer mode changes", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await openPauseControls(page);
    await cycleToPauseSteerMode(page, "tilt");   // waits on the select + #pm-calib state

    const ids = ["pm-steer", "pm-calib", "adv-feel-details", "pm-advanced", "pm-settings-close"];
    const grab = () => page.evaluate((ids) => {
      const out = {};
      for (const id of ids) {
        const r = document.getElementById(id).getBoundingClientRect();
        out[id] = { x: Math.round(r.x), y: Math.round(r.y) };
      }
      return out;
    }, ids);

    const before = await grab();
    await page.locator("#pm-steer-next").click();   // tilt -> buttons (hides nothing now)
    await expect(page.locator("#pm-steer-sel")).not.toHaveValue("tilt");
    const after = await grab();
    expect(after).toEqual(before);

    // and the control aimed at AFTER the change still receives the tap. RESOLUTION
    // replaces the old SOUND toggle here: it is a same-grid setting row, so it
    // still proves the tap landed on the control the thumb was aimed at.
    await page.locator("#pm-settings-close").click();
    await page.locator("#pm-open-graphics").click();
    await expect(page.locator("#pm-display-adv")).toHaveAttribute("open", "");
    const resBefore = await page.locator("#pm-res-sel").inputValue();
    await page.locator("#pm-res-next").click();
    await expect(page.locator("#pm-res-sel")).not.toHaveValue(resBefore);
    await expect(page.locator("#pmsettings")).toBeVisible();   // menu did not collapse
  });
});

test.describe("Pause — HOW TO PLAY", () => {
  test.use({ ...uiTestOptions({ touch: true, viewport: LANDSCAPE, deviceScaleFactor: 1 }) });

  test("opens the help sheet over the pause menu and BACK returns to it", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await openPauseMenu(page);

    await page.locator("#pm-howto").click();
    await expect(page.locator("#howtoplay")).toBeVisible();
    expect(await page.evaluate(() => document.getElementById("pausemenu").hidden)).toBe(false);

    await page.locator("#htp-close").click();
    await expect(page.locator("#howtoplay")).toBeHidden();
    await expect(page.locator("#pausemenu")).toBeVisible();

    // A pause press closes the innermost sheet first — the help sheet, not the
    // menu under it (which would strand the help sheet over the race). Gamepad
    // Start is the path that reaches the pause callback here: the on-screen
    // pause button only ever pauses, and a keyboard Esc is swallowed while a
    // menu sheet is open (input.js's menuOverlayOpen gate).
    await page.locator("#pm-howto").click();
    await expect(page.locator("#howtoplay")).toBeVisible();
    await page.evaluate(() => {
      const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false }));
      const pad = { connected: true, mapping: "standard", axes: [0, 0, 0, 0], buttons };
      navigator.getGamepads = () => [pad, null, null, null];
      window.dispatchEvent(new Event("gamepadconnected"));
      Input.poll();
      buttons[9] = { pressed: true, value: 1, touched: true };   // Start
      Input.poll();
    });
    await expect(page.locator("#howtoplay")).toBeHidden();
    await expect(page.locator("#pausemenu")).toBeVisible();

    // Resuming never leaves it up.
    await page.locator("#pm-howto").click();
    await expect(page.locator("#howtoplay")).toBeVisible();
    await page.evaluate(() => document.getElementById("pm-resume").click());
    await expect(page.locator("#howtoplay")).toBeHidden();
  });
});

test.describe("Auto-throttle in button/touch mode", () => {
  test.use({ ...uiTestOptions({ touch: true, viewport: LANDSCAPE, deviceScaleFactor: 1 }) });

  test("throttle button visible in button mode", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await openPauseControls(page);
    await cycleToPauseSteerMode(page, "buttons");
    await page.locator("#pm-settings-close").click();   // CONTROLS → home
    await page.locator("#pm-settings-close").click();   // home → pause
    await page.locator("#pm-resume").click();
    await page.locator("#pausemenu").waitFor({ state: "hidden" });

    // Button mode exposes an explicit GAS button for manual throttle control.
    // Unconditional: wrapped in a count() guard this passed even with the
    // button deleted, which is the regression the test exists to catch.
    await expect(page.locator("#btn-throttle")).toBeVisible();
    await page.screenshot({ path: galleryPath("ui-button-touch", "hud-button-mode.png") });
  });
});

test.describe("Race settings — portrait layout", () => {
  test.use({ viewport: PORTRAIT });

  test("chips are compact inline and RACE! button is visible", async ({ page }) => {
    // STOP THE RENDER LOOP BEFORE CLICKING. Playwright's actionability check
    // waits for two stable animation frames, and this app's rAF-driven render
    // loop starves them under SwiftShader — so `#sel-go` measured visible,
    // stable, enabled and hit-testing to itself, and `.click()` still timed out.
    // `headless(true)` is the idiom the rest of the suite already uses. These
    // two tests assert DOM geometry, so a scene that does not paint costs them
    // nothing; it is the whole reason they were the two that hung.
    await page.goto("/");
    await waitReady(page);
    await page.evaluate(() => window.__apex.headless(true));
    await page.locator("#mb-race").click();
    await page.locator("#select").waitFor({ state: "visible" });
    // NEXT on the select screen opens race settings. YOUR CAR is the garage
    // door beside it — this spec is about the settings sheet, not the garage.
    await page.locator("#sel-go").click();
    await page.locator("#race-settings").waitFor({ state: "visible" });
    // RACE! button must be visible without scrolling
    await expect(page.locator("#rs-go")).toBeVisible();
    await page.screenshot({ path: galleryPath("ui-button-touch", "race-settings-portrait.png") });
  });
});

/* #sel-tracks became THE STRIP on 2026-09-09 (css/menus.css): one .track-row
   per circuit in a single row that pans SIDEWAYS, snapping so a flick settles on
   whole tiles. These two cases were written against the vertical list it
   replaced and were not updated with it, so they asserted overflow-y:auto on a
   box that is now overflow-y:hidden, and a vertical overflow that no longer
   exists (measured scrollHeight === clientHeight === 84).
   What they are FOR survives the redesign and is what they check now: the strip
   owns its own scroll region and keeps a flick inside it, so panning the
   circuits never scrolls the page behind them. Only the axis changed. */
test.describe("Selection screen — iOS tablet portrait layout", () => {
  // tablet-768x1024-low-raster: tablet identity with intentional DPR 1 geometry stress.
  test.use({ ...uiTestOptions({ device: "iPad Mini", touch: true, viewport: { width: 768, height: 1024 }, deviceScaleFactor: 1 }) });

  test("the track strip owns an independent horizontal scroll area", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await page.locator("#mb-race").click();
    await page.locator("#select").waitFor({ state: "visible" });

    // Tracks are filled after the sheet opens. A first paint can still report
    // scrollWidth === clientWidth (Pages 39083584427: Expected >0, Received 0
    // on the later scrollLeft assert after a zero-overflow aim). Wait until the
    // strip actually overflows, same pattern as the garage category strip.
    await page.waitForFunction(() => {
      const list = document.getElementById("sel-tracks");
      if (!list) return false;
      const cs = getComputedStyle(list);
      if (cs.overflowX !== "auto" || cs.overflowY !== "hidden") return false;
      return list.scrollWidth > list.clientWidth;
    }, null, { polling: 100, timeout: BOOT_MS });

    const before = await page.locator("#sel-tracks").evaluate((list) => ({
      clientWidth: list.clientWidth,
      scrollWidth: list.scrollWidth,
      overflowX: getComputedStyle(list).overflowX,
      overflowY: getComputedStyle(list).overflowY,
    }));
    expect(before.overflowX).toBe("auto");
    // the cross axis is deliberately clipped: the strip is one row tall
    expect(before.overflowY).toBe("hidden");
    expect(before.scrollWidth).toBeGreaterThan(before.clientWidth);

    // #sel-tracks uses scroll-snap-type:x proximity + scroll-snap-align:start
    // on each .track-row (#1022; was center). A magic scrollLeft (120) or a
    // centre-aim lands inside the first tile's start-snap basin and snaps
    // straight back to 0 on CI (tablet 768×1024) — af2cd8c5d / selected-2 red
    // (Expected >0, Received 0). Aim at the *start-aligned* scrollLeft of a
    // mid/late row (offsetLeft − scroll-padding) so proximity locks onto that
    // snap instead of the first tile.
    const aimed = await page.locator("#sel-tracks").evaluate((list) => {
      const rows = [...list.querySelectorAll(".track-row")];
      if (!rows.length) return { ok: false, reason: "no-rows" };
      const row = rows[Math.min(8, rows.length - 1)];
      const pad = parseFloat(getComputedStyle(list).scrollPaddingInlineStart) || 0;
      // start align: scrollLeft that puts row's start at the padded snap edge
      const target = Math.max(0, row.offsetLeft - pad);
      if (!(target > 0)) return { ok: false, reason: "target-not-positive", target };
      list.scrollLeft = target;
      return { ok: true, target, scrollLeft: list.scrollLeft, row: row.textContent?.trim() };
    });
    expect(aimed.ok, aimed.reason || "aim").toBe(true);
    expect(aimed.target).toBeGreaterThan(0);
    await expect.poll(
      () => page.locator("#sel-tracks").evaluate((list) => list.scrollLeft),
      { polling: 100 }
    ).toBeGreaterThan(0);
  });
});

test.describe("Selection screen — iOS phone portrait touch scrolling", () => {
  test.use({ ...uiTestOptions({ touch: true, viewport: PORTRAIT, deviceScaleFactor: 1 }) });

  test("the track strip contains horizontal scroll gestures", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await page.locator("#mb-race").click();
    await page.locator("#select").waitFor({ state: "visible" });

    // Same settle as the tablet twin: assert overflow only after the strip fills.
    await page.waitForFunction(() => {
      const list = document.getElementById("sel-tracks");
      return !!(list && list.scrollWidth > list.clientWidth);
    }, null, { polling: 100, timeout: BOOT_MS });

    const list = await page.locator("#sel-tracks").evaluate((element) => ({
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
      overscrollX: getComputedStyle(element).overscrollBehaviorX,
      touchAction: getComputedStyle(element).touchAction,
    }));
    expect(list.scrollWidth).toBeGreaterThan(list.clientWidth);
    // contain is what stops a sideways flick from rubber-banding the whole
    // page on iOS; manipulation (not pan-x, 2026-11-24) pans the strip and
    // refuses double-tap zoom on its chips. Both halves are asserted.
    expect(list.overscrollX).toBe("contain");
    expect(list.touchAction).toBe("manipulation");
  });
});

test.describe("Race settings — landscape layout", () => {
  test.use({ viewport: LANDSCAPE });

  test("fits without scrolling in landscape", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await page.evaluate(() => window.__apex.headless(true));   // see the portrait twin
    await page.locator("#mb-race").click();
    await page.locator("#select").waitFor({ state: "visible" });
    // NEXT on the select screen opens race settings. YOUR CAR is the garage
    // door beside it — this spec is about the settings sheet, not the garage.
    await page.locator("#sel-go").click();
    await page.locator("#race-settings").waitFor({ state: "visible" });
    // The sheet's content is laid out once its last control is (reduced motion:
    // the final layout lands on the first frame, see waitReady).
    await expect(page.locator("#rs-go")).toBeVisible();
    // Panel must not overflow
    const scrollable = await page.evaluate(() => {
      const panel = document.getElementById("race-settings");
      return panel ? panel.scrollHeight > panel.clientHeight : false;
    });
    expect(scrollable).toBe(false);
    await page.screenshot({ path: galleryPath("ui-button-touch", "race-settings-landscape.png") });
  });
});

// Per-scheme touch-dock REPOSITION (js/ui/dock-layout.js). Fail-before: a
// moved right dock is forgotten on reload, or switching STEERING INPUT
// clobbers the other scheme's offsets. Scheme switches are driven through
// DockLayout.apply (same path store.subscribe uses) — opening pause after a
// mid-race dock translate timed out on CI (pausebtn under the moved column).
async function checkHudVisibilityEditors(page, testInfo) {
  const errors = collectPageErrors(page), warnings = [];
  page.on("console", message => {
    if (message.type() === "error") errors.push(message.text());
    if (message.type() === "warning") warnings.push(message.text());
  });
  await page.goto("/");
  await expect(page).toHaveTitle(/Apex 26/);
  await waitReady(page);
  await page.evaluate(() => window.__apex.headless(true));
  await openPauseSettings(page);
  await page.locator("#pm-open-display").click();
  await page.locator("#pm-hud-details > summary").click();
  await page.locator("#pm-hudlayout > summary").click();
  for (const id of ["map", "gaps", "mirror"]) {
    await page.locator("#pm-hl-el-sel").selectOption(id);
    await page.locator("#pm-hl-visibility-sel").selectOption("off");
    await expect(page.locator("#pm-hud" + id + "-sel")).toHaveValue("off");
  }
  await page.locator("#pm-hudlayout > summary").click();
  await page.locator("#pm-hud-arrange").click();
  await expect(page.locator("#hud-arrange-bar")).toBeVisible();
  await page.locator("#hud-arrange-move").click();
  await page.locator("#hud-arrange-section").selectOption("look");
  for (const id of ["map", "gaps", "mirror"]) {
    await page.locator("#hud-arrange-element").selectOption(id);
    await expect(page.locator("#hud-arrange-vis")).toHaveValue("off");
    await page.locator("#hud-arrange-vis").selectOption(id === "mirror" ? "auto" : "on");
    await expect(page.locator("#pm-hud" + id + "-sel")).toHaveValue("off");
  }
  // Previewed pieces are revealed for editing while the saved values stay off.
  await expect(page.locator("#minimap")).toBeVisible();
  await page.locator("#hud-arrange-element").selectOption("map");
  const visibility = page.locator("#hud-arrange-vis");
  await visibility.focus();
  await page.keyboard.press("Home");
  await expect(visibility).toHaveValue("auto");
  await page.keyboard.press("End");
  await expect(visibility).toHaveValue("off");
  await page.keyboard.press("ArrowUp");
  await expect(visibility).toHaveValue("on");
  await expect(page.locator("#pm-hudmap-sel")).toHaveValue("off");
  await page.locator("#hud-arrange-move").click();
  expect((await page.locator("#hud-arrange-bar").boundingBox()).height).toBeLessThan(80);
  await page.screenshot({ path: testInfo.outputPath("hud-controls-" + page.viewportSize().width + ".png") });
  await page.locator("#hud-arrange-done").click();
  await expect(page.locator("#pmsettings")).toBeVisible();
  await page.locator("#pm-hudlayout > summary").click();
  for (const id of ["map", "gaps", "mirror"]) {
    await page.locator("#pm-hl-el-sel").selectOption(id);
    await expect(page.locator("#pm-hl-visibility-sel")).toHaveValue(id === "mirror" ? "auto" : "on");
  }
  expect(await page.evaluate(() => ["hudMapVis", "hudGapsVis", "hudMirror"].map(key => JSON.parse(localStorage.getItem("apex26." + key))))).toEqual(["on", "on", "auto"]);
  await testInfo.attach("console-health", { body: JSON.stringify({ errors, warnings }), contentType: "application/json" });
  expect(errors, "HUD controls have no console or uncaught application errors").toEqual([]);
}

async function checkAdaptiveHudEditor(page, testInfo, sizes) {
  const errors = collectPageErrors(page);
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.addInitScript(() => {
    localStorage.setItem("apex26.textSize", '"larger"');
    localStorage.setItem("apex26.hudScale", '150');
  });
  await page.goto("/"); await expect(page).toHaveTitle(/Apex 26/); await waitReady(page);
  await page.evaluate(() => window.__apex.headless(true));
  await openPauseSettings(page);
  await page.locator("#pm-open-display").click();
  await page.locator("#pm-hud-details > summary").click();
  await page.evaluate(() => {
    for (const [key, value] of Object.entries({ "--sal": "44px", "--sar": "12px", "--sat": "18px", "--sab": "12px" })) document.documentElement.style.setProperty(key, value);
  });
  await page.locator("#pm-hud-arrange").click();
  await page.locator("#hud-arrange-element").selectOption("map");
  await page.locator("#hud-arrange-move").focus(); await page.keyboard.press("ArrowRight");
  const saved = await page.evaluate(() => localStorage.getItem("apex26.hudLayout"));
  const bar = page.locator("#hud-arrange-bar");
  // #5198 (Bryce): the toolbar is FIXED-SIZE chrome like CAM / PAUSE, NOT scaled by TEXT SIZE / HUD SIZE. At
  // TEXT large + HUD 155 % it used to paint ~715x217 on his 393 px tall phone and hide the widgets being arranged.
  // 14 px is the shared HUD/touch Arrange console size in css/touch-controls.css (#8400); TEXT larger must not move it.
  expect(await bar.evaluate(el => parseFloat(getComputedStyle(el).fontSize)), "toolbar text is fixed chrome, not TEXT SIZE (#5198)").toBe(14);
  for (const viewport of sizes) {
    await page.setViewportSize(viewport);
    await expect(bar).toBeVisible();
    await expect(page.locator("#hud-arrange-element")).toHaveValue("map");
    await expect.poll(() => page.evaluate(() => {
      const r = document.getElementById("hud-arrange-bar").getBoundingClientRect();
      return r.left >= 52-.5 && r.top >= 26-.5 && r.right <= innerWidth-20+.5 && r.bottom <= innerHeight-20+.5;
    })).toBe(true);
    const geometry = await bar.evaluate(el => ({ width: el.clientWidth, content: el.scrollWidth }));
    expect(geometry.content, "toolbar controls wrap without sideways scrolling").toBeLessThanOrEqual(geometry.width+1);
    await expect(page.locator("#hud-arrange-done")).toBeInViewport();
    expect(await page.evaluate(() => localStorage.getItem("apex26.hudLayout")), "responsive fitting never rewrites saved positions").toBe(saved);
    await page.screenshot({ path: testInfo.outputPath("hud-adaptive-" + viewport.width + "x" + viewport.height + ".png") });
  }
  const sizeBefore = await page.evaluate(() => HudLayout.get("map").s);
  await page.locator("#hud-arrange-move").click();
  await page.locator("#hud-arrange-larger").click();
  const sizeAfter = await page.evaluate(() => HudLayout.get("map").s);
  expect(sizeAfter, "Larger adds ten points to the adopted painted size").toBeCloseTo(sizeBefore + 10, 8);
  const sizeLabel = await page.locator("#hud-arrange-name").textContent();
  // "N%" (of the factory size, #5977) and, when the map paints under a zoom, " · M% painted" (#5256).
  const parts = /^(\d+(?:\.\d+)?)%(?: · (\d+(?:\.\d+)?)% painted)?$/.exec(sizeLabel);
  expect(parts, `the toolbar reports a readable percentage: "${sizeLabel}"`).not.toBeNull();
  expect(parts[1].length, "each figure stays short").toBeLessThanOrEqual(7);
  // The painted figure is the stored factor times the zoom the map paints under.
  const painted = sizeAfter * await page.evaluate(() => document.getElementById("minimap").currentCSSZoom || 1);
  expect(Math.abs(parseFloat(parts[2] ?? parts[1]) - painted), "four significant digits keep relative rounding within 0.05%").toBeLessThanOrEqual(painted * .0005);
  await page.locator("#hud-arrange-done").click();
  await expect(page.locator("#pmsettings")).toBeVisible();
  await testInfo.attach("console-health", { body: JSON.stringify({ errors }), contentType: "application/json" });
  expect(errors).toEqual([]);
}

for (const shape of [
  { name: "desktop", viewport: { width: 1280, height: 720 }, hasTouch: false },
  { name: "touch", viewport: LANDSCAPE, hasTouch: true },
]) test.describe("Title HUD editor — " + shape.name, () => {
  test.use({ ...uiTestOptions({ touch: shape.hasTouch, viewport: shape.viewport, deviceScaleFactor: 1 }) });
  test("previews race readouts, owns keyboard focus and restores the title on exit", async ({ page }, testInfo) => {
    const errors = collectPageErrors(page);
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    await page.goto("/"); await expect(page).toHaveTitle(/Apex 26/); await waitReady(page);
    await page.evaluate(() => window.__apex.headless(true));
    await page.locator("#mb-settings").click();
    await page.locator("#pm-open-display").click();
    await page.locator("#pm-hud-details > summary").click();
    await page.locator("#pm-hudmap-sel").selectOption("on");
    for (const door of ["Escape", "DONE"]) {
      const saved = await page.evaluate(() => localStorage.getItem("apex26.hudLayout"));
      await page.locator("#pm-hud-arrange").click();
      const bar = page.locator("#hud-arrange-bar");
      await expect(bar).toBeVisible(); await expect(page.locator("#hud")).toBeVisible();
      await expect(page.locator("#overlay")).toBeHidden();
      for (const selector of [".hud-top", "#minimap", "#hud-limits", "#announce"]) await expect(page.locator(selector)).toBeVisible();
      await expect(page.locator("#hud-arrange-element")).toBeFocused();
      expect(await page.evaluate(() => UiLayers.top()?.id)).toBe("hud-arrange-bar");
      expect(await page.evaluate(() => localStorage.getItem("apex26.hudLayout"))).toBe(saved);
      await page.locator("#hud-arrange-element").focus();
      await page.keyboard.press("Shift+Tab"); await expect(page.locator("#hud-arrange-done")).toBeFocused();
      await page.keyboard.press("Tab"); await expect(page.locator("#hud-arrange-element")).toBeFocused();
      for (let i = 0; i < 12; i++) {
        await page.keyboard.press("Tab");
        expect(await bar.evaluate(el => el.contains(document.activeElement))).toBe(true);
      }
      await page.locator("#hud-arrange-element").selectOption("map");
      const before = await page.evaluate(() => HudLayout.get("map").x);
      await page.locator("#hud-arrange-move").focus(); await page.keyboard.press("ArrowRight");
      expect(await page.evaluate(() => HudLayout.get("map").x)).toBe(before + 1);
      await expect(page.locator("#hud-arrange-move")).toBeFocused();
      await page.locator("#hud-arrange-move").click();
      await page.locator("#hud-arrange-reset").click();
      if (door === "Escape") await page.screenshot({ path: testInfo.outputPath("title-hud-" + shape.name + ".png") });
      if (door === "Escape") await page.keyboard.press("Escape"); else await page.locator("#hud-arrange-done").click();
      await expect(bar).toBeHidden(); await expect(page.locator("#hud")).toBeHidden();
      await expect(page.locator("#overlay")).toBeVisible(); await expect(page.locator("#pmsettings")).toBeVisible();
    }
    await testInfo.attach("console-health", { body: JSON.stringify({ errors }), contentType: "application/json" });
    expect(errors).toEqual([]);
  });
});

test.describe("Race Arrange workspace", () => {
  test.use({ ...uiTestOptions({ touch: true, viewport: LANDSCAPE, deviceScaleFactor: 1 }) });

  test("Appearance opens on the first tap and both tabs save only on Apply", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("apex26.steerMode", "buttons"));
    await page.goto("/");
    await waitReady(page);
    await page.evaluate(() => window.__apex.headless(true));
    await page.locator("#mb-settings").tap();
    await page.locator("#pm-open-appearance").tap();
    await page.locator("#appearance-arrange-screen").selectOption("hud");
    const launcher = page.locator("#appearance-arrange button.arrange-route");
    expect(await page.evaluate(() => typeof HudArrange)).toBe("undefined");
    await launcher.tap();
    await expect(page.locator("#hud-arrange-bar")).toBeVisible();
    await page.locator("#hud-arrange-cancel").tap();
    await expect(launcher).toBeFocused();
    await page.locator("#pm-settings-close").tap();
    const savedSettings = () => page.evaluate(() => Object.fromEntries([
      "hudLayout", "dockLayout", "hudBtnScale", "hudScale", "hudBtnShape", "hudBotKeep", "hudIslandLayout",
    ].map(key => [key, localStorage.getItem("apex26." + key)])));
    const baseline = await savedSettings();
    const arrange = page.locator("#pm-arrange-layout");
    const hudNotch = page.locator("#hud-arrange-notch-guide");
    const hudElement = page.locator("#hud-arrange-element");
    const buttons = page.locator("#dock-edit-bar");
    const control = key => buttons.locator(`[data-k="${key}"]`);

    async function editBothTabs() {
      await arrange.tap();
      await hudNotch.selectOption("right");
      await hudElement.selectOption("map");
      await page.locator("#hud-arrange-move").tap();
      await page.locator("#hud-arrange-right").tap();
      await page.locator("#hud-arrange-switch").tap();
      await expect(control("notch")).toHaveValue("right");
      await control("tools").tap();
      await control("target").selectOption("btn-throttle");
      await control("section").selectOption("shape");
      await control("width").selectOption("125");
      await control("notch").selectOption("off");
      await control("target").selectOption("all");
      await control("section").selectOption("size");
      await control("smaller").tap();
      expect(await savedSettings()).toEqual(baseline);
    }

    await editBothTabs();
    await control("switch").tap();
    await expect(hudNotch).toHaveValue("off");
    await expect(hudElement).toHaveValue("map");
    await page.locator("#hud-arrange-cancel").tap();
    await expect(arrange).toBeFocused();
    expect(await savedSettings()).toEqual(baseline);

    await editBothTabs();
    await page.locator("#dock-edit-done").tap();
    await expect(arrange).toBeFocused();
    const saved = await savedSettings();
    expect(saved.hudLayout).not.toBe(baseline.hudLayout);
    expect(JSON.parse(saved.hudLayout).byIsland.right).toBeDefined();
    expect(JSON.parse(saved.dockLayout).byIsland.right.buttons.controls["btn-throttle"].width).toBe(125);
    expect(saved.hudBtnScale).not.toBe(baseline.hudBtnScale);
    expect(saved.hudIslandLayout).toBe(baseline.hudIslandLayout);
    await page.reload();
    await waitReady(page);
    expect(await savedSettings()).toEqual(saved);
  });
});

test.describe("HUD — ARRANGE HUD on-screen editor", () => {
  // The on-screen editor for MOVE & SIZE (js/ui/hud-arrange.js). Landscape touch:
  // the player this exists for, and the shape where pieces meet the docks.
  test.use({ ...uiTestOptions({ touch: true, viewport: LANDSCAPE, deviceScaleFactor: 1 }) });

  test("visibility stays consistent between the slider and on-screen editors on touch", async ({ page }, testInfo) => {
    await checkHudVisibilityEditors(page, testInfo);
  });

  test("adapts to short touch landscape sizes without ending the edit", async ({ page }, testInfo) => {
    await checkAdaptiveHudEditor(page, testInfo, [{ width: 640, height: 300 }, { width: 480, height: 240 }, LANDSCAPE]);
  });

  test.describe("desktop toolbar placement", () => {
    test.use({ ...uiTestOptions({ touch: false, viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 }) });

    test("visibility stays consistent between the slider and on-screen editors on desktop", async ({ page }, testInfo) => {
      await checkHudVisibilityEditors(page, testInfo);
    });

    test("adapts through narrow portrait and desktop sizes without losing selection", async ({ page }, testInfo) => {
      await checkAdaptiveHudEditor(page, testInfo, [{ width: 640, height: 300 }, { width: 320, height: 480 }, { width: 1280, height: 720 }]);
    });

    test("entry uses the populated toolbar size without a later position jump", async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem("apex26.textSize", '"large"'));
      await page.goto("/");
      await waitReady(page);
      await page.evaluate(() => window.__apex.headless(true));
      await openPauseSettings(page);
      await page.evaluate(() => window.__apex.camera("chase"));
      await page.locator("#pm-open-display").click();
      await page.locator("#pm-hud-details > summary").click();
      await page.locator("#pm-hud-arrange").click();
      const bar = page.locator("#hud-arrange-bar");
      const before = await bar.boundingBox();
      expect(before).not.toBeNull();
      // Re-evaluate the same selection: neither content nor HUD changed.
      await page.locator("#hud-arrange-element").dispatchEvent("change");
      const after = await bar.boundingBox();
      expect(after).not.toBeNull();
      expect(Math.abs(after.x - before.x)).toBeLessThan(1);
      expect(Math.abs(after.y - before.y)).toBeLessThan(1);
      expect(after.width).toBe(before.width);
      expect(after.height).toBe(before.height);
    });
  });

  test("drag moves a piece, − / + size it, RESET restores it, DONE gives the pause card back", async ({ page }) => {
    await page.addInitScript(() => localStorage.removeItem("apex26.hudLayout"));
    await page.goto("/");
    await waitReady(page);
    await page.evaluate(() => window.__apex.headless(true));
    await openPauseSettings(page);
    await page.locator("#pm-open-display").click();
    await page.locator("#pm-hud-details > summary").click();
    const btn = page.locator("#pm-hud-arrange");
    await expect(btn).toBeVisible();
    await expect(btn).toHaveAttribute("aria-pressed", "false");

    await btn.click();
    await page.waitForFunction(() => document.body.hasAttribute("data-hud-arrange"), null, { polling: 100, timeout: BOOT_MS });
    // Editing hides SETTINGS and PAUSED (showModal dialogs make the rest of the page inert).
    await expect(page.locator("#pmsettings")).toBeHidden();
    await expect(page.locator("#pausemenu")).toBeHidden();
    await expect(page.locator("#hud-arrange-bar")).toBeVisible();
    // A fresh store: the map sits at this device's factory placement (on a phone, hud-layout.js PHONE_STANDARD).
    const factory = await page.evaluate(() => HudLayout.get("map"));
    expect(await page.locator("[data-hl-arr]").count()).toBeGreaterThan(5);
    // The pieces the race hides until something happens show sample content while arranging.
    await expect(page.locator("#announce")).toBeVisible();

    // DRAG the track map ~100 px right, 40 px down with the primary pointer.
    const box = await page.locator("#minimap").boundingBox();
    expect(box).not.toBeNull();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(cx + 10 * i, cy + 4 * i);
    await page.mouse.up();
    await page.waitForFunction(() => HudLayout.get("map").x > 0, null, { polling: 100, timeout: BOOT_MS });
    const moved = await page.evaluate(() => HudLayout.get("map"));
    expect(moved.x).toBeGreaterThan(5);
    expect(moved.y).toBeGreaterThan(3);
    await expect(page.locator("#hud-arrange-element")).toHaveValue("map");

    // − / + act on the piece last touched; RESET returns it to the shipped layout.
    await page.locator("#hud-arrange-move").click();
    await page.locator("#hud-arrange-larger").click();
    expect((await page.evaluate(() => HudLayout.get("map"))).s).toBeCloseTo(moved.s + 10, 8);
    await page.locator("#hud-arrange-smaller").click();
    expect((await page.evaluate(() => HudLayout.get("map"))).s).toBeCloseTo(moved.s, 8);
    await page.locator("#hud-arrange-smaller").click();
    expect((await page.evaluate(() => HudLayout.get("map"))).s).toBeCloseTo(moved.s - 10, 8);
    await page.locator("#hud-arrange-reset").click();
    expect(await page.evaluate(() => HudLayout.get("map")), "RESET restores the factory placement").toEqual(factory);

    // The drag again, then DONE: the layout persists, every handle is released, the
    // sample content goes, and the pause card comes back.
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 60, cy);
    await page.mouse.up();
    await page.waitForFunction(() => HudLayout.get("map").x > 0, null, { polling: 100, timeout: BOOT_MS });
    await page.locator("#hud-arrange-done").click();
    await page.waitForFunction(() => !document.body.hasAttribute("data-hud-arrange"), null, { polling: 100, timeout: BOOT_MS });
    expect(await page.locator("[data-hl-arr]").count()).toBe(0);
    await expect(page.locator("#announce")).toBeHidden();
    await expect(page.locator("#pmsettings")).toBeVisible();
    await expect(btn).toHaveAttribute("aria-pressed", "false");
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("apex26.hudLayout")));
    const prof = Object.values(stored).find((p) => p && typeof p === "object" && Object.values(p).some((set) => set && set.map));
    expect(prof, "the drag is in apex26.hudLayout").toBeTruthy();
  });

  test("HIDE removes a piece from the race, it stays a ghost while arranging, SHOW brings it back", async ({ page }) => {
    await page.addInitScript(() => { localStorage.removeItem("apex26.hudLayout"); localStorage.removeItem("apex26.hudElements"); });
    await page.goto("/");
    await waitReady(page);
    await page.evaluate(() => window.__apex.headless(true));
    await openPauseSettings(page);
    await page.locator("#pm-open-display").click();
    await page.locator("#pm-hud-details > summary").click();
    await page.locator("#pm-hud-arrange").click();
    await page.waitForFunction(() => document.body.hasAttribute("data-hud-arrange"), null, { polling: 100, timeout: BOOT_MS });
    await page.locator("#hud-arrange-move").click();
    await page.locator("#hud-arrange-section").selectOption("look");
    const vis = page.locator("#hud-arrange-vis");
    // Keyboard access starts with the first visible piece selected.
    await expect(page.locator("#hud-arrange-element")).toHaveValue("tower");
    await expect(vis).toBeEnabled();
    await vis.selectOption("off");
    await expect(vis).toHaveValue("off");
    await vis.selectOption("on");
    expect(await page.evaluate(() => ["pos", "lap", "time", "best", "delta"].every(id => HudElements.isOn(id)))).toBe(true);
    // Touch the sector plate (a press with no movement selects it).
    const sec = await page.locator("#hud-sectors").boundingBox();
    expect(sec).not.toBeNull();
    await page.mouse.move(sec.x + sec.width / 2, sec.y + sec.height / 2);
    await page.mouse.down();
    await page.mouse.up();
    await expect(page.locator("#hud-arrange-element")).toHaveValue("sectors");
    await expect(vis).toBeEnabled();
    await expect(vis).toHaveValue("on");
    await vis.selectOption("off");
    // The draft shows a ghost; Apply commits its visibility.
    expect(await page.evaluate(() => HudElements.isOn("sectors"))).toBe(true);
    await expect(page.locator("#hud-sectors")).toHaveAttribute("data-hl-off", "");
    await expect(page.locator("#hud-sectors")).toBeVisible();
    await expect(vis).toHaveValue("off");
    // DONE: the race hide list is back and the plate is gone from the race.
    await page.locator("#hud-arrange-done").click();
    await page.waitForFunction(() => !document.body.hasAttribute("data-hud-arrange"), null, { polling: 100, timeout: BOOT_MS });
    expect(await page.evaluate(() => (document.body.dataset.hudHide || "").split(" "))).toContain("sectors");
    await expect(page.locator("#hud-sectors")).toBeHidden();
    // Back in: SHOW restores it.
    await page.locator("#pm-hud-arrange").click();
    await page.waitForFunction(() => document.body.hasAttribute("data-hud-arrange"), null, { polling: 100, timeout: BOOT_MS });
    // By the picker this time: ARRANGE shows a piece's SAVED spot (hud-race-keep-5678), and the
    // PHONE_STANDARD sectors seed, authored with 59 px insets, saves it at 838.9..873.6 on this
    // inset-free 844 screen, so its centre is off the glass (measured 2026-11-20).
    await page.locator("#hud-arrange-element").selectOption("sectors");
    await page.locator("#hud-arrange-move").click();
    await page.locator("#hud-arrange-section").selectOption("look");
    await expect(vis).toHaveValue("off");
    await vis.selectOption("on");
    expect(await page.evaluate(() => HudElements.isOn("sectors"))).toBe(false);
    await page.locator("#hud-arrange-done").click();
    await page.waitForFunction(() => !document.body.hasAttribute("data-hud-arrange"), null, { polling: 100, timeout: BOOT_MS });
    expect(await page.evaluate(() => (document.body.dataset.hudHide || "").split(" "))).not.toContain("sectors");
  });

  test("keyboard radio moves one step and disabled readouts remain editable while paused", async ({ page }) => {
    await page.addInitScript(() => localStorage.removeItem("apex26.hudLayout"));
    await page.goto("/");
    await waitReady(page);
    await page.evaluate(() => window.__apex.headless(true));
    await openPauseSettings(page);
    await page.locator("#pm-open-display").click();
    await page.locator("#pm-hud-details > summary").click();
    const original = await page.evaluate(() => Object.fromEntries(["rel", "strat", "inputs"].map(id =>
      [id, { hidden: document.getElementById("hud-" + id).hidden, on: HudElements.isOn(id) }])));
    await page.locator("#pm-hud-arrange").click();
    const picker = page.locator("#hud-arrange-element");
    for (const id of ["rel", "strat", "inputs"]) {
      await picker.selectOption(id);
      await expect(page.locator("#hud-" + id)).toBeVisible();
    }
    await picker.selectOption("announce");
    const before = await page.locator("#announce").boundingBox();
    await page.locator("#hud-arrange-move").focus();
    await page.keyboard.press("ArrowRight");
    const after = await page.locator("#announce").boundingBox();
    // An automatic card: HudLayout persists whole percentages, so the first placement snaps the
    // visible origin to that grid, then adds the step. A stored placement (the phone's
    // PHONE_STANDARD seed, x -43.505 %) moves by exactly one step of the screen.
    const seeded = await page.evaluate(() => document.getElementById("announce").hasAttribute("data-hl-user"));
    const expectedX = seeded ? before.x + LANDSCAPE.width / 100
      : LANDSCAPE.width * (0.5 + Math.round((before.x / LANDSCAPE.width - 0.5) * 100 + 1) / 100);
    const expectedY = seeded ? before.y : LANDSCAPE.height * (0.25 + Math.round((before.y / LANDSCAPE.height - 0.25) * 100) / 100);
    expect(Math.abs(after.x - expectedX)).toBeLessThan(2);
    expect(Math.abs(after.y - expectedY)).toBeLessThan(2);
    await page.keyboard.press("Shift+ArrowDown");
    const shifted = await page.locator("#announce").boundingBox();
    expect(Math.abs(shifted.y - after.y - LANDSCAPE.height / 20)).toBeLessThan(2);
    await picker.selectOption("inputs");
    await page.locator("#hud-arrange-move").click();
    await page.locator("#hud-arrange-section").selectOption("look");
    await expect(page.locator("#hud-arrange-vis")).toHaveValue("off");
    await page.locator("#hud-arrange-vis").selectOption("on");
    await expect(page.locator("#hud-arrange-vis")).toHaveValue("on");
    await page.locator("#hud-arrange-vis").selectOption("off");
    await page.locator("#hud-arrange-done").click();
    expect(await page.evaluate(() => Object.fromEntries(["rel", "strat", "inputs"].map(id =>
      [id, { hidden: document.getElementById("hud-" + id).hidden, on: HudElements.isOn(id) }])))).toEqual(original);
  });

  test("crowded optional previews remain editable after fitting at maximum sizes", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.removeItem("apex26.hudLayout");
      for (const [key, value] of Object.entries({ hudScale: 200, hudBtnScale: 300, hudProfile: "standard", textSize: "large" })) {
        localStorage.setItem("apex26." + key, JSON.stringify(value));
      }
    });
    await page.goto("/");
    await waitReady(page);
    await page.evaluate(() => window.__apex.headless(true));
    await openPauseSettings(page);
    await page.evaluate(() => window.__apex.camera("chase"));
    await page.locator("#pm-open-display").click();
    await page.locator("#pm-hud-details > summary").click();
    await page.evaluate(() => {
      for (const [name, value] of [["--sal", "59px"], ["--sar", "59px"], ["--sab", "21px"]]) {
        document.documentElement.style.setProperty(name, value);
      }
    });
    await page.locator("#pm-hud-arrange").click();
    // The first tap loads hud-arrange.js through ScriptLoader; data-hl-arr is tagged only once Arrange is on (#8574).
    await expect(page.locator("#pm-hud-arrange")).toHaveAttribute("aria-pressed", "true");
    await page.evaluate(() => {
      for (const id of ["rel", "strat", "inputs"]) HudLayout.set(id, { s: 200 });
      GameHud.invalidateFit();
      HudLayout.clearReadouts();
    });
    // Crowding cannot auto-drop a panel whose geometry the user owns.
    for (const id of ["rel", "strat", "inputs"]) {
      expect(await page.locator("#hud-" + id).evaluate(el => ({
        manual: el.hasAttribute("data-hl-user"), editable: el.hasAttribute("data-hl-arr"), dropped: el.hasAttribute("data-col-drop"),
      }))).toEqual({ manual: true, editable: true, dropped: false });
    }
    const toolbar = await page.locator("#hud-arrange-bar").boundingBox();
    expect(toolbar).not.toBeNull();
    expect(toolbar.x).toBeGreaterThanOrEqual(59);
    expect(toolbar.x + toolbar.width).toBeLessThanOrEqual(LANDSCAPE.width - 59);
    expect(toolbar.y).toBeGreaterThanOrEqual(0);
    expect(toolbar.y + toolbar.height).toBeLessThanOrEqual(LANDSCAPE.height - 21);
    await page.locator("#hud-arrange-move").click();
    const picker = page.locator("#hud-arrange-element");
    for (const id of ["rel", "strat", "inputs"]) {
      await picker.selectOption(id);
      await expect(page.locator("#hud-" + id)).toBeVisible();
      await page.locator("#hud-arrange-smaller").click();
      expect(await page.evaluate(id => HudLayout.get(id).s, id)).toBe(190);
      await expect(page.locator("#hud-" + id)).toBeVisible();
    }
    await page.locator("#hud-arrange-done").click();
    await expect(page.locator("#hud-arrange-bar")).toBeHidden();
    // Isolate the CSS drop rule from producer visibility and restore every
    // temporary DOM change synchronously: manual geometry ignores auto-drop,
    // while the same visible panel under automatic layout still obeys it.
    const dropDisplays = await page.evaluate(() => {
      const el = document.getElementById("hud-inputs"), body = document.body;
      const attrs = ["hidden", "style", "data-col-drop", "data-hl-user"].map(name => [name, el.getAttribute(name)]);
      const hudHide = body.getAttribute("data-hud-hide");
      try {
        el.hidden = false;
        el.style.removeProperty("display");
        body.setAttribute("data-hud-hide", (hudHide || "").split(/\s+/).filter(id => id && id !== "inputs").join(" "));
        el.removeAttribute("data-col-drop");
        const baseline = getComputedStyle(el).display;
        el.setAttribute("data-col-drop", "");
        const manual = getComputedStyle(el).display;
        el.removeAttribute("data-hl-user");
        return { baseline, manual, automatic: getComputedStyle(el).display };
      } finally {
        for (const [name, value] of attrs) {
          if (value === null) el.removeAttribute(name); else el.setAttribute(name, value);
        }
        if (hudHide === null) body.removeAttribute("data-hud-hide"); else body.setAttribute("data-hud-hide", hudHide);
      }
    });
    expect(dropDisplays.baseline).not.toBe("none");
    expect(dropDisplays.manual).toBe(dropDisplays.baseline);
    expect(dropDisplays.automatic).toBe("none");
  });

  test("a dragged radio card leaves auto-placement and stays where it was dropped; RESET hands it back", async ({ page }) => {
    await page.addInitScript(() => localStorage.removeItem("apex26.hudLayout"));
    await page.goto("/");
    await waitReady(page);
    await page.evaluate(() => window.__apex.headless(true));
    await openPauseSettings(page);
    await page.locator("#pm-open-display").click();
    await page.locator("#pm-hud-details > summary").click();
    await page.locator("#pm-hud-arrange").click();
    await page.waitForFunction(() => document.body.hasAttribute("data-hud-arrange"), null, { polling: 100, timeout: BOOT_MS });
    const card = page.locator("#announce");
    await expect(card).toBeVisible();
    // The factory placement RESET returns to: automatic, or on a phone the PHONE_STANDARD seed.
    const factory = await page.evaluate(() => ({ v: HudLayout.get("announce"), placed: document.body.hasAttribute("data-radio-placed") }));
    // Drop in the tower's row (the phone report, 2026-10-14), BESIDE the tower:
    // a card dropped on it is moved off after DONE (HudRadioLane.keepMoved, #8623 N1),
    // and the centred phone tower spans the viewport's middle. Stay in the left half:
    // this checks manual placement, not edge clamping.
    const tower = await page.locator(".hud-top").boundingBox();
    const a0 = await card.boundingBox();
    const right = tower.x + tower.width + 12;
    const tx = right <= LANDSCAPE.width / 2 ? right : tower.x - 12 - a0.width, ty = tower.y;
    const sx = a0.x + 20, sy = a0.y + 10;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(sx + (tx - a0.x) * i / 10, sy + (ty - a0.y) * i / 10);
    await page.mouse.up();
    await page.waitForFunction(() => document.body.hasAttribute("data-radio-placed"), null, { polling: 100, timeout: BOOT_MS });
    const placed = await page.evaluate(() => ({ top: document.body.classList.contains("hud-radio-top"), corner: document.body.hasAttribute("data-radio-corner") }));
    expect(placed, "no auto slot once moved").toEqual({ top: false, corner: false });
    const a1 = await card.boundingBox();
    expect(Math.abs(a1.x - tx), "dropped where the finger let go (x)").toBeLessThanOrEqual(6);
    expect(Math.abs(a1.y - ty), "dropped where the finger let go (y)").toBeLessThanOrEqual(6);
    await page.locator("#hud-arrange-done").click();
    await page.waitForFunction(() => !document.body.hasAttribute("data-hud-arrange"), null, { polling: 100, timeout: BOOT_MS });
    // A race message after DONE, through a refit, shows at the drop point.
    await page.evaluate(() => {
      document.getElementById("announce-who").textContent = "RACE CONTROL";
      document.getElementById("announce-text").textContent = "TRACK LIMITS 2/4";
      document.getElementById("announce").hidden = false;
      if (window.GameHud && GameHud.invalidateFit) GameHud.invalidateFit();
    });
    await page.waitForFunction(([x, y]) => {
      const r = document.getElementById("announce").getBoundingClientRect();
      return Math.abs(r.left - x) <= 6 && Math.abs(r.top - y) <= 6;
    }, [tx, ty], { polling: 100, timeout: 5000 }).catch(() => {});
    const a2 = await card.boundingBox();
    expect(Math.abs(a2.x - tx), "message at the drop point (x)").toBeLessThanOrEqual(6);
    expect(Math.abs(a2.y - ty), "message at the drop point (y)").toBeLessThanOrEqual(6);
    await page.evaluate(() => HudLayout.resetEl("announce"));
    await page.waitForFunction((placed) => document.body.hasAttribute("data-radio-placed") === placed, factory.placed, { polling: 100, timeout: BOOT_MS });
    expect(await page.evaluate(() => HudLayout.get("announce")), "RESET restores the factory placement").toEqual(factory.v);
  });

  test("rotation exits both Arrange drafts and keeps restored Settings interactive above Pause", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await page.evaluate(() => window.__apex.headless(true));
    await openPauseSettings(page);
    await page.locator("#pm-open-display").click();
    await page.locator("#pm-hud-details > summary").click();
    await page.locator("#pm-hud-arrange").click();
    await page.waitForFunction(() => document.body.hasAttribute("data-hud-arrange"), null, { polling: 100, timeout: BOOT_MS });
    const savedLayouts = () => page.evaluate(() =>
      ["hudLayout", "dockLayout"].map(key => localStorage.getItem("apex26." + key)));
    const before = await savedLayouts();
    await page.locator("#hud-arrange-element").selectOption("map");
    await page.locator("#hud-arrange-move").click();
    await page.locator("#hud-arrange-right").click();
    await page.locator("#hud-arrange-switch").click();
    const control = key => page.locator(`#dock-edit-bar [data-k="${key}"]`);
    await control("target").selectOption("btn-brake");
    await control("tools").click();
    await control("section").selectOption("shape");
    await control("width").selectOption("125");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator("#dock-edit-bar")).toBeHidden();
    await expect(page.locator("#hud-arrange-bar")).toBeHidden();
    expect(await savedLayouts()).toEqual(before);
    await page.setViewportSize(LANDSCAPE);
    await page.waitForFunction(() => document.getElementById("rotate-device").getAttribute("aria-hidden") === "true", null, { polling: 100, timeout: BOOT_MS });
    await expect(page.locator("#pmsettings")).toBeVisible();
    await expect(page.locator("#pausemenu")).toBeHidden();
    // Real clicks prove native modal order: a visible Settings sheet can still
    // be inert underneath a Pause dialog in the browser's top layer.
    await page.locator("#pm-settings-close").click();
    for (let i = 0; i < 3 && await page.locator("#pmsettings").isVisible(); i++) {
      await page.locator("#pm-settings-close").click();
    }
    await expect(page.locator("#pmsettings")).toBeHidden();
    await expect(page.locator("#pausemenu")).toBeVisible();
    await page.locator("#pm-resume").click();
    await expect(page.locator("#pausemenu")).toBeHidden();
    expect(await page.evaluate(() => window.__apex.inputState().gate.anyOpen)).toBe(false);
  });

  test("Escape ends arranging without driving the car", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await page.evaluate(() => window.__apex.headless(true));
    await openPauseSettings(page);
    await page.locator("#pm-open-display").click();
    await page.locator("#pm-hud-details > summary").click();
    await page.locator("#pm-hud-arrange").click();
    await page.waitForFunction(() => document.body.hasAttribute("data-hud-arrange"), null, { polling: 100, timeout: BOOT_MS });
    // A press on GAS while arranging is the editor's, never the pedal's (THROTTLE = LATCH would launch the car).
    const gas = page.locator("#btn-throttle");
    if (await gas.isVisible()) {
      const g = await gas.boundingBox();
      await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
      await page.mouse.down();
      await page.mouse.up();
    }
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.body.hasAttribute("data-hud-arrange"), null, { polling: 100, timeout: BOOT_MS });
    await expect(page.locator("#pmsettings")).toBeVisible();
    // js/input/input.js paints a latched GAS as .on; the press went to the editor, so it never latched.
    await expect(page.locator("#btn-throttle")).not.toHaveClass(/\bon\b/);
  });
});

test.describe("Touch dock — REPOSITION per scheme", () => {
  // Landscape: portrait arms #rotate-device over the pause button (see
  // hud-layout.spec.js). Dock offsets are pad-fraction so orientation is
  // irrelevant to the persistence / per-scheme assertions here.
  test.use({ ...uiTestOptions({ touch: true, viewport: LANDSCAPE, deviceScaleFactor: 1 }) });

  const SEED = {
    tilt: { L: { x: 0, y: 0 }, R: { x: 0, y: 0 } },
    buttons: { L: { x: 0, y: 0 }, R: { x: 0.22, y: 0.08 } },
    touch: { L: { x: 0, y: 0 }, R: { x: 0, y: 0 } },
  };

  test("a driver can move the steering group outward and customize Gas separately", async ({ page }, testInfo) => {
    await page.goto("/");
    await waitReady(page);
    await page.evaluate(() => window.__apex.headless(true));
    await openPauseControls(page);
    await page.locator("#pm-dock-reposition").click();
    const bar = page.locator("#dock-edit-bar");
    const control = key => bar.locator('[data-k="' + key + '"]');
    await control("tools").click();
    await control("target").selectOption("steer");
    const left = page.locator("#btn-steer-left");
    const origin = await left.boundingBox();
    const x = origin.x + origin.width / 2, y = origin.y + origin.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 28, y, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await left.boundingBox()).x).toBeLessThan(origin.x - 1);

    await control("target").selectOption("drive");
    await control("section").selectOption("shape");
    await control("layout").selectOption("gas-above");
    const gasButton = page.locator("#btn-throttle"), brakeButton = page.locator("#btn-brake");
    const upperGas = await gasButton.boundingBox(), lowerBrake = await brakeButton.boundingBox();
    expect(upperGas.y + upperGas.height).toBeLessThanOrEqual(lowerBrake.y + 1);
    await control("layout").selectOption("gas-left");
    const leftGas = await gasButton.boundingBox(), rightBrake = await brakeButton.boundingBox();
    expect(leftGas.x + leftGas.width).toBeLessThanOrEqual(rightBrake.x + 1);
    await control("layout").selectOption("action-grid");
    const boost = await page.locator("#btn-boost").boundingBox(), ot = await page.locator("#btn-ot").boundingBox();
    expect(boost.x + boost.width).toBeLessThanOrEqual(ot.x + 1);
    expect(Math.abs(boost.y + boost.height - ot.y - ot.height)).toBeLessThan(1);
    await control("layout").selectOption("pedal-row");
    await control("target").selectOption("btn-throttle");
    await control("section").selectOption("size");
    await control("bigger").click();
    await control("bigger").click();
    const beforeShape = await gasButton.boundingBox();
    await control("section").selectOption("shape");
    await control("shape").selectOption("paddle-left");
    await expect(gasButton).toHaveCSS("border-top-left-radius", "50%");
    await expect(gasButton).toHaveCSS("border-top-right-radius", "12%");
    const gas = await page.locator("#btn-throttle").boundingBox();
    const brake = await page.locator("#btn-brake").boundingBox();
    expect(gas.width / brake.width).toBeGreaterThan(1.1);
    expect([gas.width, gas.height]).toEqual([beforeShape.width, beforeShape.height]);
    await testInfo.attach("custom-touch-controls", { body: await page.screenshot(), contentType: "image/png" });
    await control("done").click();
    const saved = () => page.evaluate(() => GameStore.store.get("dockLayout", null).buttons);
    const expected = await saved();
    expect(expected.controls["btn-throttle"].size).toBeGreaterThan(100);
    expect(expected.controls["btn-brake"]).toBeUndefined();
    await page.reload();
    await waitReady(page);
    expect(await saved()).toEqual(expected);
  });

  test("buttons offset persists across reload; tilt stays identity", async ({ page }) => {
    await page.addInitScript((bag) => {
      localStorage.setItem("apex26.dockLayout", JSON.stringify(bag));
      localStorage.setItem("apex26.steerMode", JSON.stringify("buttons"));
    }, SEED);

    await page.goto("/");
    await waitReady(page);
    await openPauseControls(page);
    await expect(page.locator("#pm-dock-reposition")).toBeVisible();
    await expect(page.locator("#pm-dock-reposition")).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator("#pm-dock-reset")).toBeVisible();

    // Leave menus before racing so #pausebtn stays reachable.
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");

    await page.evaluate(() => window.__apex.race("bahrain"));
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => window.__apex.park(0.1));

    // Boot already loaded SEED; create() painted buttons. Assert live transform.
    await page.waitForFunction(() => {
      const tx = document.getElementById("dock-right").style.transform || "";
      return /^translate\(/.test(tx);
    }, null, { polling: 100, timeout: BOOT_MS });
    expect(await page.locator("#dock-right").evaluate((el) => el.style.transform)).toMatch(/^translate\(/);

    // Per-scheme isolation via the same apply() store.subscribe calls.
    await page.evaluate((bag) => {
      // Lexical global from the classic script tag (same as GameStore in other specs).
      DockLayout.apply("tilt", bag, {
        L: document.getElementById("dock-left"),
        R: document.getElementById("dock-right"),
      });
    }, SEED);
    expect(await page.locator("#dock-right").evaluate((el) => el.style.transform || "")).toBe("");

    await page.evaluate((bag) => {
      DockLayout.apply("buttons", bag, {
        L: document.getElementById("dock-left"),
        R: document.getElementById("dock-right"),
      });
    }, SEED);
    expect(await page.locator("#dock-right").evaluate((el) => el.style.transform)).toMatch(/^translate\(/);

    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("apex26.dockLayout")).buttons.R);
    expect(stored.x).toBeCloseTo(SEED.buttons.R.x, 5);
    expect(stored.y).toBeCloseTo(SEED.buttons.R.y, 5);

    // Reload keeps the init-script seed; boot paint must restore buttons translate.
    await page.reload();
    await waitReady(page);
    await page.evaluate(() => window.__apex.race("bahrain"));
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => window.__apex.park(0.1));
    await page.waitForFunction(() => {
      const tx = document.getElementById("dock-right").style.transform || "";
      return /^translate\(/.test(tx);
    }, null, { polling: 100, timeout: BOOT_MS });
  });

  test("RESET DOCK LAYOUT clears only the current scheme", async ({ page }) => {
    await page.addInitScript((bag) => {
      localStorage.setItem("apex26.dockLayout", JSON.stringify(bag));
      localStorage.setItem("apex26.steerMode", JSON.stringify("buttons"));
    }, SEED);

    await page.goto("/");
    await waitReady(page);
    await openPauseControls(page);
    await cycleToPauseSteerMode(page, "buttons");
    await page.locator("#pm-dock-reset").click({ force: true });
    await page.waitForFunction(() => {
      const bag = JSON.parse(localStorage.getItem("apex26.dockLayout") || "{}");
      return bag.buttons && bag.buttons.R && bag.buttons.R.x === 0 && bag.buttons.R.y === 0;
    }, null, { polling: 100, timeout: 5000 });
    const afterReset = await page.evaluate(() => JSON.parse(localStorage.getItem("apex26.dockLayout")));
    expect(afterReset.buttons.R.x).toBe(0);
    expect(afterReset.buttons.R.y).toBe(0);
    // tilt was already identity in SEED; RESET must not invent offsets there.
    expect(afterReset.tilt.R.x).toBe(0);
  });
});

// HOW TO PLAY is the one screen a new player opens to find out what the game
// IS, and it listed RACE, SEASON and TIME TRIAL only — so the long game and the
// only way to play against another person were both invisible from it. This is
// the guard that a mode added later gets a line here too.
test("HOW TO PLAY names every way to play", async ({ page }) => {
  await bootApex(page);
  await page.locator("#mb-help").click();
  await expect(page.locator("#howtoplay")).toBeVisible();
  const body = await page.locator("#howtoplay .sheet-body").innerText();
  for (const mode of ["RACE", "SEASON", "TIME TRIAL", "CAREER", "QUALIFYING", "RACE A FRIEND"])
    expect(body).toContain(mode);
  // The title screen's own buttons are the list it has to keep up with.
  const buttons = await page.evaluate(() =>
    [...document.querySelectorAll("#menu-hero button, #menu-primary button, #menu-garage button, #menu-explore button, #menu-create button")]
      .map((b) => b.innerText.trim()).filter(Boolean));
  expect(buttons.length).toBeGreaterThan(3);
  expect(buttons.some((t) => /WATCH/i.test(t))).toBe(true);
  expect(buttons.some((t) => /PHOTO/i.test(t))).toBe(true);
});

test.describe("Arrange map clearance handoff", () => {
  test.use({ ...uiTestOptions({ touch: true, viewport: { width: 844, height: 390 }, deviceScaleFactor: 1 }) });
  test("first keyboard move and resize keep an automatically cleared map at its painted origin", async ({ page }) => {
    await page.addInitScript(() => {
      for (const [key,value] of Object.entries({hudProfile:"broadcast",steerMode:"tilt",hudScale:70,hudBtnScale:300})) localStorage.setItem("apex26."+key,JSON.stringify(value));
      localStorage.removeItem("apex26.hudLayout");
    });
    await page.goto("/"); await waitReady(page);
    await page.evaluate(() => window.__apex.headless(true)); await openPauseSettings(page);
    await page.locator("#pm-open-display").click(); await page.locator("#pm-hud-details > summary").click();
    await page.evaluate(() => {
      for (const [key,value] of [["--sal","47px"],["--sar","0px"],["--sab","21px"]]) document.documentElement.style.setProperty(key,value);
      __apex.camera("chase"); __apex.jump(.18,60,0);
    });
    await page.locator("#pm-hud-arrange").click(); await page.locator("#hud-arrange-element").selectOption("map");
    const snap = () => page.evaluate(() => {
      const e=document.getElementById("minimap"),r=e.getBoundingClientRect();
      return {x:r.x,y:r.y,w:r.width,h:r.height,value:HudLayout.get("map"),clearX:parseFloat(e.style.getPropertyValue("--hud-clear-x"))||0,clearY:parseFloat(e.style.getPropertyValue("--hud-clear-y"))||0,user:e.hasAttribute("data-hl-user")};
    });
    const before=await snap(); expect(before.user).toBe(false); expect(Math.abs(before.clearX)+Math.abs(before.clearY)).toBeGreaterThan(1);
    await page.locator("#hud-arrange-move").focus(); await page.keyboard.press("ArrowRight");
    const moved=await snap();
    // First edit adopts the painted box; ArrowRight then moves exactly 1% of the viewport.
    expect(moved.user).toBe(true);
    expect(Math.abs(moved.x-before.x-8.44)).toBeLessThanOrEqual(1);
    expect(Math.abs(moved.y-before.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(moved.w-before.w)).toBeLessThanOrEqual(1);
    expect(Math.abs(moved.h-before.h)).toBeLessThanOrEqual(1);
    await page.locator("#hud-arrange-move").click();
    await page.locator("#hud-arrange-reset").click();
    const reset=await snap(); expect(reset.user).toBe(false); expect(Math.abs(reset.clearX)+Math.abs(reset.clearY)).toBeGreaterThan(1);
    await page.locator("#hud-arrange-larger").click(); const resized=await snap();
    expect(resized.value.s).toBeCloseTo(moved.value.s+10, 8); expect(resized.user).toBe(true);
    expect(Math.abs(resized.x-reset.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(resized.y-reset.y)).toBeLessThanOrEqual(1);
    const sizeRatio=resized.value.s/moved.value.s;
    // Allow at most one painted pixel of rounding in either scaled dimension.
    expect(Math.abs(resized.w/reset.w-sizeRatio)).toBeLessThanOrEqual(1/reset.w);
    expect(Math.abs(resized.h/reset.h-sizeRatio)).toBeLessThanOrEqual(1/reset.h);
    await page.locator("#hud-arrange-done").click();
  });
});

test.describe("Settings Appearance — touch targets", () => {
  test.use({ ...uiTestOptions({ touch: true, viewport: LANDSCAPE, deviceScaleFactor: 1 }) });

  test("ADVANCED disclosure summary is at least --tap tall", async ({ page }) => {
    await page.goto("/");
    await waitReady(page);
    await page.evaluate(() => window.__apex.headless(true));
    await page.locator("#mb-settings").tap();
    await page.locator("#pm-open-appearance").tap();
    const sum = page.locator("#pmsettings details[data-as=\"advanced\"] > summary");
    await sum.waitFor({ state: "attached", timeout: BOOT_MS });
    await sum.scrollIntoViewIfNeeded();
    const h = await sum.evaluate((e) => e.getBoundingClientRect().height);
    expect(h).toBeGreaterThanOrEqual(43.5);
  });
});

test.describe("Settings Appearance — preset names at phone landscape", () => {
  // 932x430 is the iPhone Pro Max landscape: wider than the old 900px phone guard, so five 67px tiles clipped
  // BROADCAST to "BROADCAS" at UI SIZE 150 (layout-audit, 2026-10-17). UI contract 2026-11-06 gap 4: the gallery
  // auto-fits tiles of at least three taps across the one-column studio (four at UI 100, three at 109-150), so
  // the property that matters is asserted directly — every tile ≥ 3 × --tap wide and no name clipped — not a
  // column count (the old three-up pin read 4 on this cell once the tablet split went).
  test.use({ ...uiTestOptions({ touch: true, viewport: { width: 932, height: 430 }, deviceScaleFactor: 1 }) });

  test("preset tiles stay at least three taps wide with whole names at 932x430, UI SIZE 150", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("apex26.uiScale", "150"));
    await page.goto("/");
    await waitReady(page);
    await page.evaluate(() => window.__apex.headless(true));
    await page.locator("#mb-settings").tap();
    await page.locator("#pm-open-appearance").tap();
    const list = page.locator('#appearance-studio [data-as="preset-list"]');
    await expect(page.locator("#pmsettings-inner")).toHaveAttribute("data-density", "compact");
    // Settings mounts the lazy studio before revealing its panel. Hidden tiles have zero layout width.
    await list.locator("button[data-preset] strong").first().waitFor({ state: "visible", timeout: BOOT_MS });
    await page.evaluate(() => document.fonts.ready);
    const m = await list.evaluate((e) => {
      const tap = parseFloat(getComputedStyle(e).getPropertyValue("--tap")) || 0;
      const tiles = [...e.querySelectorAll("button[data-preset]")];
      return {
        tap, cols: getComputedStyle(e).gridTemplateColumns.split(" ").length,
        minW: Math.min(...tiles.map((b) => b.clientWidth)),
        clipped: tiles.filter((b) => { const s = b.querySelector("strong"); return s && s.scrollWidth > s.clientWidth + 1; })
          .map((b) => (b.textContent || "").trim()),
      };
    });
    expect(m.cols, "a phone page never drops to a two-up gallery: " + JSON.stringify(m)).toBeGreaterThanOrEqual(3);
    expect(m.minW, "every tile is at least three taps wide: " + JSON.stringify(m)).toBeGreaterThanOrEqual(m.tap * 3 - 1);
    expect(m.clipped, "no preset name is clipped").toEqual([]);
  });
});

for (const shape of [
  { name: 'phone portrait', touch: true, viewport: PORTRAIT },
  { name: 'phone landscape', touch: true, viewport: LANDSCAPE },
  { name: 'tablet', device: 'iPad Mini', touch: true, viewport: { width: 768, height: 1024 } },
  { name: 'desktop', touch: false, viewport: { width: 1280, height: 720 } },
]) test.describe(`UI probe identity — ${shape.name}`, () => {
  const profile = uiTestOptions({ ...shape, deviceScaleFactor: 1 });
  test.use(profile);
  test('uses the requested CSS viewport, screen and input identity', async ({ page }) => {
    await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><button>Tap target</button>');
    const actual = await page.evaluate(() => ({ width: innerWidth, height: innerHeight,
      screen: { width: screen.width, height: screen.height }, dpr: devicePixelRatio,
      touch: navigator.maxTouchPoints > 0, coarse: matchMedia('(pointer:coarse)').matches,
      ua: navigator.userAgent, scale: visualViewport.scale }));
    expect({ width: actual.width, height: actual.height }).toEqual(shape.viewport);
    expect(actual.screen).toEqual(profile.contextOptions.screen);
    expect(actual.touch).toBe(shape.touch);
    expect(actual.coarse).toBe(shape.touch);
    expect(actual.dpr).toBe(1);
    expect(actual.scale).toBe(1);
    if (shape.touch) expect(actual.ua).toMatch(shape.device ? /iPad/ : /iPhone/);
    else expect(actual.ua).not.toMatch(/iPhone|iPad|Android/);
  });
});
