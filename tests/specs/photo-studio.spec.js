// @ts-check
import { LANDSCAPE, PORTRAIT, W844 } from "../helpers/iphone15.mjs";
import { writeFile } from "node:fs/promises";
import { BRYCE_WINDOWS } from "../helpers/title-fit.mjs";
import { readProfile } from "../../tools/lib/bryce-phone.mjs";
import { test, expect, BOOT_MS, clickLive } from "../helpers/fixtures.js";

// The legacy LOAD SETTINGS export (TEXT large, the garage look): the UI scaling contract (PR #5154) measures at it.
// It is the October 2026 LEGACY export (tools/lib/bryce-phone.mjs `legacy`: HUD 155, BUTTON 245), a heavy fixture, not his phone today.
const LEGACY_PROFILE = readProfile("legacy");
// Window A of the contract: an iPhone 15 held sideways, notch left, home
// indicator below. Headless reports env(safe-area-inset-*) as 0, so inject it.
const { left, right, top, bottom } = BRYCE_WINDOWS.standalone.insets;
const NOTCH_A = `:root{--sal:${left}px!important;--sar:${right}px!important;--sat:${top}px!important;--sab:${bottom}px!important}`;

test.use({ viewport: LANDSCAPE, hasTouch: true });

async function boot(page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("apex26.resMode", '"low"'));
  await page.goto("/");
  await page.waitForFunction(() => window.__apex && window.__apex.race,
    null, { polling: 100, timeout: BOOT_MS });
}
/** Open folded studio groups (#14345) by their summary, as a player does. */
async function unfold(page, ...ids) {
  for (const id of ids) {
    const group = page.locator("#ps-group-" + id);
    if (!(await group.evaluate((el) => el.open))) await group.locator(":scope > summary").click();
    await expect(group).toHaveAttribute("open", "");
  }
}
async function present(page) {
  await page.evaluate(() => __apex.awaitPresent(20000));
}
async function controls(page, ids) {
  const boxes = await page.evaluate((ids) => ids.map((id) => {
    const el = document.getElementById(id), r = CssZoom.viewportRect(el);
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { id, x, y, inside: r.x >= -0.5 && r.y >= -0.5 &&
      r.x + r.width <= innerWidth + 0.5 && r.y + r.height <= innerHeight + 0.5,
      hit: hit === el || el.contains(hit) };
  }), ids);
  for (const b of boxes) {
    expect(b.inside, `${b.id} inside viewport`).toBe(true);
    expect(b.hit, `${b.id} receives input`).toBe(true);
  }
  return boxes;
}
async function nativeClick(page, id) {
  const [b] = await controls(page, [id]);
  await page.mouse.click(b.x, b.y);
}
async function evidence(page, info, name) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const path = info.outputPath(`${name}.png`);
    await writeFile(path, Buffer.from(shot.data, "base64"));
    await info.attach(name, { path, contentType: "image/png" });
  } finally { await cdp.detach(); }
}

test("static Home leaves the desktop Garage visible behind Photo Studio", async ({ page, pageErrors }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await page.evaluate(() => AppearanceStudio.setScene("static", "still"));
  await clickLive(page, "mb-photo");
  await page.waitForFunction(() => PhotoStudio.state().open && PhotoStudio.state().source === "home",
    null, { polling: 100, timeout: BOOT_MS });
  // The scene can finish drawing underneath an opaque Home gradient.
  await expect(page.locator("#overlay")).toHaveCSS("background-image", "none");
  expect(pageErrors).toEqual([]);
});

test("a cold title Photo Studio opens on the home garage without waiting for home-ready", async ({ page, pageErrors }) => {
  test.setTimeout(120000);
  await boot(page);
  await page.evaluate(() => {
    AppearanceStudio.setScene("garage", "still");
    AppearanceStudio.setHomeCamera("hero");
  });
  // The other garage specs wait for #overlay[data-home-ready] first. This one
  // clicks while that flag may still be unset; the door holds until Home draws.
  // PhotoStudio is a lexical global (the same read as the circuit spec). It is
  // not a property of window, so window.PhotoStudio stays empty while the studio
  // is open. The title also builds the default circuit in the background; that
  // Bahrain log is not this door's subject.
  await clickLive(page, "mb-photo");
  await page.waitForFunction(() => {
    const studio = document.getElementById("photo-studio");
    const state = PhotoStudio.state();
    return !!(studio && !studio.hidden && state.open && state.source === "home");
  }, null, { polling: 100, timeout: BOOT_MS });
  expect(pageErrors).toEqual([]);
});

test("Title circuit photo provides a car to place without starting a race", async ({ page, pageErrors }, info) => {
  // Three scene switches, capture and native pixel readbacks measured 113 s
  // on idle SwiftShader. This full lifecycle needs ~1.8x that, not a boot budget.
  test.setTimeout(210000);
  await boot(page);
  await page.evaluate(() => __apex.agentHelp());
  await clickLive(page, "mb-photo");
  await page.locator("#ps-subject").selectOption("circuit");
  await page.waitForFunction(() => PhotoStudio.state().open && PhotoStudio.state().source === "home-track",
    null, { polling: 100, timeout: BOOT_MS });
  await present(page);
  await evidence(page, info, "title-circuit-car");
  expect(await page.evaluate(() => __apex.cars().length)).toBe(1);
  const start = await page.evaluate(() => __apex.physState());
  await unfold(page, "car");
  await page.locator("#ps-car-position").fill("25");
  await page.locator("#ps-car-offset").fill("3");
  const view = await page.evaluate(() => __apex.freeCam());
  expect(view.eye).toHaveLength(3);
  await page.locator("#ps-car-rotation").fill("90");
  const rotatedView = await page.evaluate(() => __apex.freeCam());
  expect(rotatedView.eye).toEqual(view.eye);
  expect(rotatedView.target).toEqual(view.target);
  const placed = await page.evaluate(() => __apex.physState());
  expect(placed.s).toBeGreaterThan(start.s + 100);
  expect(placed.x).toBeCloseTo(3);
  expect(Math.hypot(placed.px - start.px, placed.pz - start.pz)).toBeGreaterThan(100);
  expect(placed.head).not.toBe(start.head);
  await present(page);
  await evidence(page, info, "title-circuit-placed");
  await page.setViewportSize({ width: 1440, height: 900 });
  await present(page);
  await evidence(page, info, "title-circuit-desktop");
  expect((await page.evaluate(() => __apex.physState())).s).toBeCloseTo(placed.s);
  // HELMET VISOR is the HELMET seat's only (#6397): hidden on CHASE, shown once seated.
  await expect(page.locator("#ps-group-visor")).toBeHidden();
  await page.locator("#ps-shots").getByRole("button", { name: "HELMET" }).click();
  expect(await page.evaluate(() => __apex.freeCam().pov)).toBe("helmet");
  await expect(page.locator("#ps-group-visor")).toBeVisible();
  await unfold(page, "visor");
  await page.locator("#ps-visor-level").selectOption("medium");
  await page.locator("#ps-visor-beams").selectOption("strong");
  await page.locator("#ps-visor-style").selectOption("scratches");
  await clickLive(page, "ps-capture");
  await page.waitForFunction(() => PhotoStudio.state().captured && !PhotoStudio.state().busy,
    null, { polling: 100, timeout: BOOT_MS });
  // A capture opens the review; BACK TO CAMERA returns to the subject controls (#8590).
  await nativeClick(page, "ps-back-camera");
  await page.locator("#ps-subject").selectOption("garage");
  await page.waitForFunction(() => PhotoStudio.state().open && PhotoStudio.state().source === "home",
    null, { polling: 100, timeout: BOOT_MS });
  expect(await page.evaluate(() => __apex.cars().length)).toBe(0);
  await page.locator("#ps-subject").selectOption("circuit");
  await page.waitForFunction(() => PhotoStudio.state().open && PhotoStudio.state().source === "home-track",
    null, { polling: 100, timeout: BOOT_MS });
  expect(await page.evaluate(() => __apex.cars().length)).toBe(1);
  await clickLive(page, "ps-close");
  await expect(page.locator("#photo-studio")).toBeHidden();
  expect(await page.evaluate(() => __apex.cars().length)).toBe(0);
  expect(pageErrors).toEqual([]);
});

test("Appearance prepares a Photo Studio subject and keeps its captured preview through layout edits", async ({ page, pageErrors }) => {
  await boot(page);
  await clickLive(page, "mb-settings");
  await clickLive(page, "pm-open-appearance");
  await page.locator("#appearance-show-screen-layouts").click();
  await page.getByLabel("Screen to arrange").selectOption("photo-studio");
  await page.getByLabel("Choose page state first").check();
  await page.locator(".arrange-route").tap();
  const start = page.getByRole("button", { name: "Start arranging" });
  await expect(start).toBeVisible();
  await page.locator("#ps-subject").selectOption("circuit");
  await page.waitForFunction(() => PhotoStudio.state().open && PhotoStudio.state().source === "home-track",
    null, { polling: 100, timeout: BOOT_MS });
  await expect(start).toBeVisible();
  await present(page);
  await clickLive(page, "ps-capture");
  const photo = page.locator("#ps-preview");
  await expect(photo).toHaveJSProperty("complete", true);
  await expect.poll(() => photo.evaluate(img => img.naturalWidth), { timeout: BOOT_MS }).toBeGreaterThan(0);
  const before = await photo.evaluate(img => img.getBoundingClientRect().width);
  const source = await photo.evaluateHandle(img => img.currentSrc);
  await start.tap();
  const editor = page.locator('#screen-arranger[data-editing-screen="photo-studio"]');
  await editor.getByLabel("Region", { exact: true }).selectOption("preview");
  await editor.getByRole("button", { name: "Tools", exact: true }).tap();
  await editor.getByRole("button", { name: "Width −", exact: true }).tap();
  await expect.poll(() => photo.evaluate(img => img.getBoundingClientRect().width)).toBeLessThan(before);
  await editor.getByRole("button", { name:"Cancel", exact:true }).tap();
  await expect(editor).toHaveCount(0);
  expect(await photo.evaluate(img => img.getBoundingClientRect().width)).toBeCloseTo(before, 1);
  expect(await photo.evaluate((img, original) => img.currentSrc === original, source)).toBe(true);
  await source.dispose();
  expect(pageErrors).toEqual([]);
});

test("Home photo retains its shot across rotation at 200%, captures, and returns its camera", async ({ page, pageErrors }, info) => {
  await boot(page);
  await page.evaluate(() => {
    AppearanceStudio.setScene("garage", "still");
    AppearanceStudio.setHomeCamera("hero");
  });
  await page.waitForSelector('#overlay[data-home-ready="1"]', { timeout: BOOT_MS });
  const before = await page.evaluate(() => __apex.garageCam());
  await page.locator("#mb-photo").focus();
  expect(await page.evaluate(() => document.activeElement.id)).toBe("mb-photo");
  await clickLive(page, "mb-photo");
  await page.locator("#ps-shots button").filter({ hasText: "TOP" }).evaluate((b) => b.click());
  await page.evaluate(() => __apex.uiScale(200));
  await present(page);
  const top = await page.evaluate(() => __apex.garageCam());
  expect(top.el).not.toBe(before.el);
  for (const [name, viewport] of [["home-landscape-200", LANDSCAPE], ["home-portrait-200", PORTRAIT]]) {
    await page.setViewportSize(viewport);
    await present(page);
    const current = await page.evaluate(() => __apex.garageCam());
    for (const key of ["az", "el", "dist", "pan"]) expect(current[key]).toEqual(top[key]);
    await controls(page, ["ps-capture", "ps-close"]);
    await evidence(page, info, name);
  }
  await nativeClick(page, "ps-capture");
  await page.waitForFunction(() => PhotoStudio.state().captured && !PhotoStudio.state().busy &&
    document.getElementById("ps-preview").naturalWidth > 0, null, { polling: 100, timeout: BOOT_MS });
  await expect(page.locator("#ps-back-camera")).toBeVisible();
  await expect(page.locator("#ps-review-title")).toBeFocused();
  await expect(page.locator("#ps-capture")).toBeHidden();
  await evidence(page, info, "home-captured");
  // #3656: a live view below native resolution (an iPhone's title scene) still
  // photographs at the full backing size, and keeps its own scale afterwards.
  const shoot = async (scale) => {
    await nativeClick(page, "ps-back-camera");
    await expect(page.locator("#ps-capture")).toBeFocused();
    await page.evaluate((s) => __apex.renderScale(s), scale);
    await present(page);
    await nativeClick(page, "ps-capture");
    await page.waitForFunction(() => !PhotoStudio.state().busy, null, { polling: 100, timeout: BOOT_MS });
    return page.evaluate(() => ({ w: PhotoStudio.state().width, h: PhotoStudio.state().height, live: __apex.renderScale().scale }));
  };
  const full = await shoot(1), half = await shoot(0.5);
  expect(full.w * full.h).toBeGreaterThan(0);
  expect([half.w, half.h], "photo at renderScale 0.5 = the renderScale 1 photo").toEqual([full.w, full.h]);
  expect(half.live).toBeCloseTo(0.5);
  await page.evaluate(() => __apex.renderScale(true));
  await nativeClick(page, "ps-close");
  await expect(page.locator("#photo-studio")).toBeHidden();
  await page.waitForSelector('#overlay[data-home-ready="1"]', { timeout: BOOT_MS });
  const restored = await page.evaluate(() => __apex.garageCam());
  for (const key of ["az", "el", "dist", "pan"]) expect(restored[key]).toEqual(before[key]);
  await expect(page.locator("#mb-photo")).toBeFocused();
  expect(pageErrors).toEqual([]);
});

test("Garage photo offers the Team tab's room, crew and lighting at phone size and saves the pick", async ({ page, pageErrors }, info) => {
  await page.setViewportSize(W844);
  await boot(page);
  await page.evaluate(() => AppearanceStudio.setScene("garage", "still"));
  await page.waitForSelector('#overlay[data-home-ready="1"]', { timeout: BOOT_MS });
  await clickLive(page, "mb-photo");
  // SUBJECT and CAMERA are open; the rest starts folded, and a circuit group leaves no empty summary (#14345).
  await expect(page.locator("#ps-shots")).toBeVisible();
  await expect(page.locator("#ps-look-mood-row")).toBeHidden();
  await expect(page.locator("#ps-group-conditions > summary")).toBeHidden();
  const foot = () => page.evaluate(() => { const r = CssZoom.viewportRect(document.getElementById("ps-capture")); return [Math.round(r.x), Math.round(r.y)]; });
  const summary = page.locator("#ps-group-garage > summary"), shut = await foot();
  expect(await summary.evaluate((el) => CssZoom.viewportRect(el).height), "a summary meets the 44 px tap floor").toBeGreaterThanOrEqual(44);
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#ps-look-mood-row")).toBeVisible();
  expect(await foot(), "opening a group leaves CAPTURE in place").toEqual(shut);
  const looks = await page.evaluate(() => ["room", "crew", "mood"].map((k) => {
    const sel = document.getElementById("ps-look-" + k);
    return { k, value: sel.value, n: sel.options.length, label: document.getElementById("ps-look-" + k + "-row-label").textContent };
  }));
  expect(looks.map((l) => l.label)).toEqual(["Garage", "Crew", "Lighting"]);
  for (const l of looks) expect(l.n, l.k + " lists the Team tab's options").toBeGreaterThan(1);
  await page.locator("#ps-look-mood-row").scrollIntoViewIfNeeded();
  const [box] = await controls(page, ["ps-look-mood"]);
  const h = await page.evaluate(() => CssZoom.viewportRect(document.getElementById("ps-look-mood")).height);
  expect(h, "LIGHTING select meets the 44 px tap floor").toBeGreaterThanOrEqual(44);
  await page.selectOption("#ps-look-mood", "night");
  expect(await page.evaluate(() => [GarageScene.mood(), localStorage.getItem("apex26.garageMood")])).toEqual(["night", "night"]);
  await present(page);
  await evidence(page, info, "garage-photo-looks-844x390");
  expect(box.hit).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.locator("#photo-studio")).toBeHidden();
  expect(await page.evaluate(() => GarageScene.mood()), "a garage look is a saved pick, not a preview").toBe("night");
  expect(pageErrors).toEqual([]);
});
test("Race Photo Studio inherits the presented lens before the player chooses a shot", async ({ page, pageErrors }) => {
  test.setTimeout(210000);
  const tolerance = 0.1 * Math.PI / 180, projectionWait = { timeout: 20000 };
  await boot(page);
  await page.evaluate(async () => {
    __apex.seed(42);
    __apex.headless(true);
    await __apex.race("bahrain", "day", "dry");
    __apex.go(); __apex.camera("chase"); __apex.park(0.1);
    __apex.headless(false);
  });
  for (const viewport of [LANDSCAPE, { width: 800, height: 800 }]) {
    await page.setViewportSize(viewport);
    const before = await page.evaluate(async () => {
      const shown = __apex.awaitPresent(30000);
      __apex.snapCam(true);
      await shown;
      const fov = __apex.camState().lens.fovY;
      document.getElementById("pausebtn").click();
      return fov;
    });
    await clickLive(page, "pm-photo");
    await expect(page.locator("#photo-studio")).toBeVisible();
    await present(page);
    const opening = await page.evaluate(async () => {
      const lenses = [];
      for (let i = 0; i < 8; i++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        lenses.push(__apex.camState().lens.fovY);
      }
      return lenses;
    });
    for (const fov of opening) expect(Math.abs(fov - before)).toBeLessThan(tolerance);

    await page.locator("#ps-focal-length").evaluate((/** @type {HTMLInputElement} */ input) => {
      input.value = "80";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect.poll(() => page.evaluate(() => __apex.camState().lens.fovY), projectionWait).toBeLessThan(before);
    await page.getByRole("button", { name: "RESET LENS", exact: true }).click();
    const lensDelta = (expected) => page.evaluate((target) => Math.abs(__apex.camState().lens.fovY - target), expected);
    await expect.poll(() => lensDelta(before), projectionWait).toBeLessThan(tolerance);
    await page.getByRole("button", { name: "WIDE", exact: true }).click();
    await expect.poll(() => lensDelta(80 * Math.PI / 180), projectionWait).toBeLessThan(tolerance);

    await clickLive(page, "ps-close");
    await expect(page.locator("#photo-studio")).toBeHidden();
    await clickLive(page, "pm-resume");
    await present(page);
    await expect.poll(() => lensDelta(before), projectionWait).toBeLessThan(tolerance);
  }
  expect(pageErrors).toEqual([]);
});

test("Paused race photo keeps controls reachable at 200% and isolates panel scrolling", async ({ page, pageErrors }, info) => {
  // Race boot, two rotations at 200% each waiting for the sheet fit, a scroll
  // and the portrait gate measured 119-128 s on SwiftShader (2026-10-20, 3
  // runs); the default 120 s cut the lifecycle off after its last assertion.
  test.setTimeout(210000);
  await boot(page);
  await page.evaluate(async () => {
    __apex.headless(true);
    await __apex.race("bahrain", "day", "dry");
    __apex.go(); __apex.park(0.1);
  });
  await clickLive(page, "pausebtn");
  await clickLive(page, "pm-photo");
  await expect(page.getByRole("group", { name: "PLACE YOUR CAR" })).toBeVisible();
  for (const id of ["ps-car-position", "ps-car-offset", "ps-car-rotation"]) await expect(page.locator("#" + id)).toBeEnabled();
  await page.evaluate(() => { __apex.uiScale(200); __apex.headless(false); });
  for (const [name, viewport] of [["race-landscape-200", LANDSCAPE], ["race-portrait-200", PORTRAIT]]) {
    await page.setViewportSize(viewport);
    await present(page);
    // SheetShape caps the sheet's scale (--sheet-scale, data-fit="on") a few
    // frames after the viewport/scale change — seconds under software GL. Until
    // it lands the panel is laid out at the uncapped 200% (432 px painted in a
    // 393 px viewport, CAPTURE at y370-435). Settled geometry is what a player
    // sees, so wait for the fit before asserting reachability.
    await expect(page.locator("#ps-panel")).toHaveAttribute("data-fit", "on", { timeout: 30000 });
    await expect.poll(() => page.evaluate(() => {
      const r = CssZoom.viewportRect(document.getElementById("ps-capture"));
      return r.y >= -0.5 && r.y + r.height <= innerHeight + 0.5;
    }), { timeout: 30000 }).toBe(true);
    await controls(page, ["ps-capture", "ps-close", "pc-move", "pc-look", "pc-up", "pc-down"]);
    await expect(page.locator("#pausemenu")).toBeHidden();
    await expect(page.locator("#rotate-device")).toBeHidden();
    await evidence(page, info, name);
  }
  const speed = await page.evaluate(() => __apex.freeCam().speed);
  const body = await page.locator("#ps-body").evaluate((el) => {
    el.scrollTop = 0;
    const r = CssZoom.viewportRect(el);
    return { x: r.x + r.width / 2, y: r.y + Math.min(r.height / 2, 80),
      overflow: getComputedStyle(el).overflowY, scrollable: el.scrollHeight > el.clientHeight };
  });
  expect(body.overflow).toMatch(/auto|scroll/);
  expect(body.scrollable).toBe(true);
  await page.mouse.move(body.x, body.y);
  await page.mouse.wheel(0, 240);
  await expect.poll(() => page.locator("#ps-body").evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => __apex.freeCam().speed)).toBe(speed);
  await nativeClick(page, "ps-close");
  await expect(page.locator("#photo-studio")).toBeHidden();
  // The existing portrait race gate resumes ownership after leaving Photo.
  // It retains pause and yields the card again upon rotation to landscape.
  await expect(page.locator("#rotate-device")).toBeVisible();
  await page.setViewportSize(LANDSCAPE);
  await expect(page.locator("#pausemenu")).toBeVisible();
  await expect(page.locator("#rotate-device")).toBeHidden();
  expect(await page.evaluate(() => __apex.freeCam().open)).toBe(false);
  expect(pageErrors).toEqual([]);
});

test("Paused race photo at the owner's export on a notched phone keeps the LOOK stick clear of the side panel (UI contract gap 18)", async ({ page, pageErrors }, info) => {
  // One race boot plus a settings import and reload: ~60-90 s on SwiftShader.
  test.setTimeout(180000);
  await boot(page);
  const imp = await page.evaluate((d) => SettingsExport.applySettings(d, {}), LEGACY_PROFILE);
  expect(imp.ok, "owner export imports: " + JSON.stringify(imp)).toBe(true);
  await page.reload();
  await page.waitForFunction(() => window.__apex && window.__apex.race, null, { polling: 100, timeout: BOOT_MS });
  await page.addStyleTag({ content: NOTCH_A });
  await page.evaluate(async () => {
    __apex.headless(true);
    await __apex.race("bahrain", "day", "dry");
    __apex.go(); __apex.park(0.1);
  });
  await clickLive(page, "pausebtn");
  await clickLive(page, "pm-photo");
  await expect(page.locator("#photo-studio")).toBeVisible();
  // The dock is `--ps-dock-px: min(300px * UI, 38vw)` (css/photo-studio.css) and
  // the LOOK stick parks left of it: measured 2026-11-06 at this export, panel
  // 297 px wide at x 461, stick right edge 353 — 108 px clear. SheetShape may
  // still be fitting the panel for a few frames under software GL.
  const geom = () => page.evaluate(() => {
    const r = (s) => CssZoom.viewportRect(document.querySelector(s));
    const look = r(".pc-look-wrap"), panel = r("#ps-panel"), move = r(".pc-move-wrap");
    return { lookLeft: look.x, lookRight: look.x + look.width, lookBottom: look.y + look.height,
      panelLeft: panel.x, panelRight: panel.x + panel.width, moveLeft: move ? move.x : null, vw: innerWidth, vh: innerHeight };
  });
  await expect.poll(async () => { const g = await geom(); return g.lookRight <= g.panelLeft + 0.5; }, { timeout: 30000 }).toBe(true);
  const g = await geom();
  expect(g.lookRight, `LOOK stick (right ${g.lookRight}) clears the panel (left ${g.panelLeft})`).toBeLessThanOrEqual(g.panelLeft + 0.5);
  expect(g.panelRight, "panel inside the right safe inset").toBeLessThanOrEqual(g.vw - 59 + 1);
  expect(g.lookBottom, "stick above the home indicator").toBeLessThanOrEqual(g.vh - 21 + 1);
  if (g.moveLeft != null) expect(g.moveLeft, "MOVE stick inside the notch inset").toBeGreaterThanOrEqual(59 - 1);
  await controls(page, ["ps-capture", "ps-close", "pc-move", "pc-look"]);
  await nativeClick(page, "ps-close");
  await expect(page.locator("#photo-studio")).toBeHidden();
  expect(pageErrors).toEqual([]);
});

test("Portrait photo: DOCK top keeps a 4:5 subject's lower half clear with the sticks below; HIDE folds the sheet (#7017)", async ({ page, pageErrors }, info) => {
  // One race boot and three portrait windows, each waiting for the sheet fit under software GL.
  test.setTimeout(210000);
  await boot(page);
  await page.evaluate(async () => {
    __apex.headless(true);
    await __apex.race("bahrain", "day", "dry");
    __apex.go(); __apex.park(0.1);
  });
  await clickLive(page, "pausebtn");
  await clickLive(page, "pm-photo");
  await expect(page.locator("#photo-studio")).toBeVisible();
  await page.evaluate(() => { __apex.headless(false);
    const s = document.getElementById("ps-aspect"); s.value = "portrait"; s.dispatchEvent(new Event("change", { bubbles: true })); });
  const geom = () => page.evaluate(() => {
    const r = (s) => { const el = document.querySelector(s); return el ? CssZoom.viewportRect(el) : null; };
    const panel = r("#ps-panel"), guide = r("#ps-guide");
    return { vh: innerHeight, panelTop: panel.y, panelBottom: panel.y + panel.height, panelH: panel.height,
      guideMid: guide.y + guide.height / 2, guideBottom: guide.y + guide.height,
      sticks: [".pc-move-wrap", ".pc-look-wrap"].map(r).filter(Boolean).map((b) => ({ top: b.y, bottom: b.y + b.height })) };
  });
  const { top, bottom } = BRYCE_WINDOWS.portrait.insets;
  await page.addStyleTag({ content: `:root{--sal:0px!important;--sar:0px!important;--sat:${top}px!important;--sab:${bottom}px!important}` });
  let docked = false;
  for (const [name, viewport] of [["portrait-393", PORTRAIT], ["portrait-390", { width: 390, height: 844 }], ["portrait-360", { width: 360, height: 780 }]]) {
    await page.setViewportSize(viewport);
    await present(page);
    // SheetShape writes data-fit="on" only when it CAPS the scale; at the default UI SIZE the settled answer is "off".
    await expect(page.locator("#ps-panel")).toHaveAttribute("data-fit", /^(on|off)$/, { timeout: 30000 });
    if (!docked) {
      const bottomSheet = await geom();
      expect(bottomSheet.panelTop, "bottom sheet: the reported overlap of the subject's lower half").toBeLessThan(bottomSheet.guideBottom);
      await nativeClick(page, "ps-dock"); docked = true;
      await expect(page.locator("#photo-studio")).toHaveAttribute("data-dock", "top");
      expect(await page.evaluate(() => localStorage.getItem("apex26.photoDock"))).toBe("top");
    }
    await expect.poll(async () => { const g = await geom(); return g.panelBottom <= g.guideMid + 0.5; }, { timeout: 30000 }).toBe(true);
    const g = await geom();
    expect(g.panelTop, `${name}: sheet under the top inset`).toBeGreaterThanOrEqual(top - 1);
    expect(g.sticks.length, `${name}: both sticks present`).toBe(2);
    for (const st of g.sticks) {
      expect(st.top, `${name}: stick clears the top sheet`).toBeGreaterThanOrEqual(g.panelBottom - 0.5);
      expect(st.bottom, `${name}: stick above the home indicator`).toBeLessThanOrEqual(g.vh - bottom + 1);
    }
    await controls(page, ["ps-dock", "ps-collapse", "ps-capture", "ps-close", "pc-move", "pc-look"]);
    await evidence(page, info, name + "-top");
  }
  const open = await geom();
  await nativeClick(page, "ps-collapse");
  await expect(page.locator("#photo-studio")).toHaveAttribute("data-sheet", "collapsed");
  await expect(page.locator("#ps-collapse")).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#ps-body")).toBeHidden();
  const folded = await geom();
  expect(folded.panelH, "collapsed: head and CAPTURE bar only").toBeLessThan(open.panelH * 0.7);
  await controls(page, ["ps-dock", "ps-collapse", "ps-capture", "ps-close"]);
  await evidence(page, info, "portrait-collapsed");
  // Bottom dock, still folded: the sticks ride just above the folded bar, not mid-frame (Bryce's screenshot).
  await nativeClick(page, "ps-dock");
  await expect(page.locator("#photo-studio")).toHaveAttribute("data-dock", "bottom");
  await expect.poll(async () => { const g = await geom(); return g.sticks.every((st) => st.bottom <= g.panelTop + 0.5 && st.top >= g.guideMid); }, { timeout: 30000 }).toBe(true);
  await controls(page, ["ps-collapse", "ps-capture", "pc-move", "pc-look"]);
  await evidence(page, info, "portrait-collapsed-bottom");
  await nativeClick(page, "ps-collapse");
  await expect(page.locator("#ps-body")).toBeVisible();
  await nativeClick(page, "ps-close");
  await expect(page.locator("#photo-studio")).toBeHidden();
  expect(pageErrors).toEqual([]);
});

test("Accent lists receive real keyboard events through menu navigation", async ({ page, pageErrors }) => {
  await boot(page);
  await page.evaluate(() => __apex.headless(true));
  await clickLive(page, "mb-settings");
  await clickLive(page, "pm-open-appearance");
  await page.locator('[data-as="advanced"] > summary').click();
  await page.locator("#pm-general-sum").click();
  const menu = page.locator("#pm-menuaccent-swatches"), hud = page.locator("#pm-hudaccent-swatches");
  const choices = await menu.locator('[role="option"]').evaluateAll((bs) => bs.map((b) => b.dataset.accent));
  const hudBefore = await hud.locator('[aria-selected="true"]').getAttribute("data-accent");
  await menu.locator('[tabindex="0"]').focus();
  for (const [key, index] of [["End", choices.length - 1], ["Home", 0], ["ArrowRight", 1], ["ArrowDown", 2], ["ArrowLeft", 1], ["ArrowUp", 0]]) {
    await page.keyboard.press(key);
    await expect(menu.locator('[aria-selected="true"]')).toHaveAttribute("data-accent", choices[index]);
    await expect(menu.locator('[tabindex="0"]')).toHaveCount(1);
    await expect(menu.locator('[aria-selected="true"]')).toBeFocused();
  }
  expect(await hud.locator('[aria-selected="true"]').getAttribute("data-accent")).toBe(hudBefore);
  await page.keyboard.press("Tab");
  expect(await menu.evaluate((el) => el.contains(document.activeElement))).toBe(false);
  await menu.locator('[tabindex="0"]').focus();
  await menu.locator('[tabindex="0"]').dispatchEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true });
  expect(await menu.evaluate((el) => el.contains(document.activeElement))).toBe(false);
  await expect(menu.locator('[aria-selected="true"]')).toHaveAttribute("data-accent", choices[0]);
  await hud.locator('[tabindex="0"]').focus();
  await page.keyboard.press("End");
  await expect(hud.locator('[aria-selected="true"]')).toHaveAttribute("data-accent", "custom");
  await expect(hud.locator('[tabindex="0"]')).toHaveCount(1);
  await page.locator("#pm-hudaccent-hextext").fill("#123456");
  await page.locator("#pm-hudaccent-hextext").press("Tab");
  expect(await hud.evaluate((el) => el.contains(document.activeElement))).toBe(false);
  expect(pageErrors).toEqual([]);
});

// Two native IndexedDB connections, without two expensive game renderers.
// Both pages run the production Studio DOM/import/save code on one origin.
test("Two tabs atomically retain six durable photos after concurrent saves", async ({ context, page }) => {
  await context.route("**/__photo-storage", (route) => route.fulfill({
    contentType: "text/html", body: '<div id="photo-studio" hidden></div>',
  }));
  const other = await context.newPage(), tabs = [page, other];
  try {
    for (const [i, tab] of tabs.entries()) {
      await tab.goto("/__photo-storage");
      await tab.addScriptTag({ url: "/js/ui/setting-row.js" });
      // Body is LAZY_UI_PRESETS (#4978); this bare page has no ScriptLoader, so load it explicitly (#7923 m6: library first).
      await tab.addScriptTag({ url: "/js/ui/photo-library.js" });
      await tab.addScriptTag({ url: "/js/ui/dom.js" });   // photo-studio-ui paints aria-pressed through Dom.paintPressed (#9297)
      await tab.addScriptTag({ url: "/js/ui/photo-studio-ui.js" });
      await tab.addScriptTag({ url: "/js/ui/photo-studio.js" });
      await tab.evaluate((i) => {
        window.DrivingLine = { shown: () => true, setPhoto: () => {} };   // this bare page loads no render modules
        window.studio = PhotoStudio.create({ $: (id) => document.getElementById(id), setTimeOfDay: () => "day", weather: () => "dry" }, { garage: {} });
        window.studio.open({ source: "garage", metadata: { title: `Tab ${i}` } });
      }, i);
      await expect(tab.locator("#ps-library")).toContainText("Capture a frame");
      const png = await tab.evaluate(() => {
        const c = document.createElement("canvas"); c.width = c.height = 8;
        c.getContext("2d").fillRect(0, 0, 8, 8); return c.toDataURL().split(",")[1];
      });
      await tab.locator("#ps-import").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
      await expect(tab.locator("#ps-message")).toContainText("Personal photo imported");
    }
    await page.evaluate(() => new Promise((resolve, reject) => {
      const open = indexedDB.open("apex26.photoLibrary", 1);
      open.onsuccess = () => {
        const db = open.result, tx = db.transaction("photos", "readwrite"), s = tx.objectStore("photos");
        for (let i = 1; i <= 5; i++) s.put({ id: `seed-${i}`, at: i, title: `Seed ${i}`, blob: new Blob(["seed"]), thumb: "" });
        tx.oncomplete = () => { db.close(); resolve(); }; tx.onabort = () => reject(tx.error);
      }; open.onerror = () => reject(open.error);
    }));
    let arrived = 0, release;
    const barrier = new Promise((resolve) => { release = resolve; });
    await context.exposeBinding("photoReadsReady", async () => {
      if (++arrived === 2) release();
      await barrier;
    });
    // The old read/list-then-put implementation must see the same five rows.
    // Delay only notification AFTER a native readonly transaction completes;
    // native write transactions remain unmodified and active request callbacks
    // retain IndexedDB's genuine cross-tab serialization.
    for (const tab of tabs) await tab.evaluate(() => {
      const native = IDBDatabase.prototype.transaction;
      let armed = true;
      IDBDatabase.prototype.transaction = function (...args) {
        const tx = native.apply(this, args);
        if (armed && tx.mode === "readonly" && tx.objectStoreNames.contains("photos")) {
          armed = false;
          Object.defineProperty(tx, "oncomplete", { set(handler) {
            tx.addEventListener("complete", async (event) => {
              await window.photoReadsReady(); handler.call(tx, event);
            }, { once: true });
          } });
        }
        return tx;
      };
    });
    await Promise.all(tabs.map((tab) => tab.locator("#ps-save").click()));
    for (const tab of tabs) {
      await expect(tab.locator("#ps-message")).toHaveText("Saved to My Photos on this device.");
      await expect(tab.locator("#ps-save")).toHaveText("SAVED");   // one capture is stored once (#16435)
    }
    const photos = await page.evaluate(() => new Promise((resolve, reject) => {
      const open = indexedDB.open("apex26.photoLibrary", 1);
      open.onsuccess = () => {
        const db = open.result, tx = db.transaction("photos"), req = tx.objectStore("photos").getAll();
        tx.oncomplete = () => { db.close(); resolve(req.result.map((p) => ({ title: p.title,
          type: p.blob.type, size: p.blob.size, thumb: p.thumb }))); };
        tx.onabort = () => reject(tx.error);
      }; open.onerror = () => reject(open.error);
    }));
    expect(photos.map((p) => p.title).sort()).toEqual(["Seed 2", "Seed 3", "Seed 4", "Seed 5", "Tab 0", "Tab 1"]);
    for (const photo of photos.filter((p) => p.title.startsWith("Tab "))) {
      expect(photo.type).toBe("image/jpeg"); expect(photo.size).toBeGreaterThan(0);
      expect(photo.thumb).toMatch(/^data:image\/jpeg;base64,/);
    }
  } finally { await other.close(); }
});

test("Photo Studio sizes the actual movement and look sticks independently", async ({ page }, info) => {
  await boot(page);
  await page.evaluate(async () => {
    __apex.headless(true);
    await __apex.race("monza");
    __apex.go();
  });
  await clickLive(page, "pausebtn");
  async function arrangeSticks() {
    await expect(page.locator("#pm-settings")).toBeVisible();
    await clickLive(page, "pm-settings");
    await clickLive(page, "pm-open-appearance");
    await page.locator("#appearance-show-screen-layouts").click();
    await page.getByLabel("Screen to arrange").selectOption("photo-controls");
    await page.locator(".arrange-route").tap();
    await expect(page.locator('#screen-arranger[data-editing-screen="photo-controls"]')).toBeVisible();
  }
  await arrangeSticks();
  const editor = page.locator('#screen-arranger[data-editing-screen="photo-controls"]');
  const region = editor.getByLabel("Region", { exact: true });
  const diameter = (id) => page.locator(id).evaluate(el => el.getBoundingClientRect().width);
  const move = () => diameter("#pc-move");
  const look = () => diameter("#pc-look");
  const action = name => editor.getByRole("button", { name, exact: true }).tap();
  const shippedMove = await move(), shippedLook = await look();
  await region.selectOption("move");
  await action("Tools");
  await editor.getByRole("button", { name: /Diameter.*\+/i }).tap();
  const wider = await move();
  expect(wider).toBeGreaterThan(shippedMove);
  expect(await look()).toBeCloseTo(shippedLook, 1);
  await region.selectOption("look");
  await editor.getByRole("button", { name: /Diameter.*[−-]/i }).tap();
  const narrower = await look();
  expect(narrower).toBeLessThan(shippedLook);
  await action("Apply");
  await expect(editor).toHaveCount(0);
  expect(await move()).toBeCloseTo(wider, 1);
  expect(await look()).toBeCloseTo(narrower, 1);
  for (const id of ["pc-move", "pc-look"]) {
    expect(await page.locator("#" + id).evaluate(el => {
      const r = el.getBoundingClientRect();
      return Math.abs(r.height - r.width) < 0.1 &&
        el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
  }
  await evidence(page, info, "photo-studio-custom-sticks");
  await clickLive(page, "ps-close");
  await arrangeSticks();
  await region.selectOption("move");
  await action("Tools");
  await action("Reset region");
  await action("Apply");
  expect(await move()).toBeCloseTo(shippedMove, 1);
  expect(await look()).toBeCloseTo(narrower, 1);
});
