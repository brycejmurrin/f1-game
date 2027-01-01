// @ts-check
// A portrait phone can be rotation-locked before a race starts. The full-screen
// landscape prompt must explain how to recover and provide actions that do not
// depend on the OS honouring manifest orientation or ScreenOrientation.lock().
import { test, expect, BOOT_MS } from "../helpers/fixtures.js";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function startPortraitRace(page, { headless = false } = {}) {
  await page.goto("/");
  // BOOT_MS, not a hand-rolled 10 s: a SwiftShader boot here measures 11-33 s (2026-09-01).
  await page.waitForFunction(() => window.__apex && window.__apex.race, null, { polling: 100, timeout: BOOT_MS });
  if (headless) await page.evaluate(() => window.__apex.headless(true));
  await page.evaluate(() => window.__apex.race("bahrain"));
  await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
  await page.evaluate(() => window.__apex.go());
  await expect(page.locator("#rotate-device")).toBeVisible();
}

// BUDGET, MEASURED. On CI run 33881691888 (Pages #1987) all three tests here
// died on "waitForFunction: Timeout 45000ms exceeded" in the change-aware
// gate, at 83.1 s / 74.4 s / 72.4 s. Nothing asserted was wrong — the page log
// shows the FIXTURE stalling:
//
//     3634ms  [car] build mclaren
//    77029ms  [car] build mercedes     <- a 73-second gap
//
// That is three parallel workers each booting a full race on one shared
// runner. BOOT_MS is 45 s and its own comment records that it was measured on
// an IDLE container (worst case 24.6 s) — a fair number for an idle box and
// far under a loaded one. 88 specs import it, so raising it is a separate
// change needing a measurement on a LOADED runner; this spec's own cost is
// what is measured here.
//
// Declared so tools/ci/select-specs.mjs EXCLUDES it rather than selecting it
// into a 120 s gate its boot alone cannot clear. An UNDECLARED budget is
// UNKNOWN, not safe. 300 s matches the other over-cap specs on this tree.
test("portrait blocker explains rotation lock and opens controls safely", async ({ page }) => {
  test.setTimeout(300_000);
  await startPortraitRace(page);
  const blocker = page.getByRole("dialog", { name: "Rotate to landscape to race" });
  await expect(blocker).toContainText("Turn off rotation lock");
  await expect(page.locator("#rotate-controls")).toBeFocused();

  await page.locator("#rotate-controls").click();
  await expect(blocker).toBeHidden();
  await expect(page.locator("#howtoplay")).toBeVisible();
  await expect(page.locator("#htp-close")).toBeFocused();

  await page.locator("#htp-close").click();
  await expect(blocker).toBeVisible();
  await expect(page.locator("#rotate-controls")).toBeFocused();
});

test("a gamepad routes to the blocker's buttons, not the car", async ({ page }) => {
  test.setTimeout(300_000);
  await startPortraitRace(page, { headless: true });
  await page.evaluate(() => {
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false }));
    const pad = { id: "Portrait recovery pad", index: 0, connected: true,
      mapping: "standard", axes: [0, 0, 0, 0], buttons };
    navigator.getGamepads = () => [pad, null, null, null];
    window.__portraitPad = pad;
    window.dispatchEvent(new Event("gamepadconnected"));
    Input.reset();
    Input.poll();
  });
  const press = async (button) => {
    const driving = await page.evaluate((button) => {
      const pad = window.__portraitPad;
      for (const b of pad.buttons) { b.pressed = false; b.value = 0; b.touched = false; }
      Input.poll(); // release the previous edge before pressing again
      Object.assign(pad.buttons[button], { pressed: true, value: 1, touched: true });
      Input.poll();
      const state = { throttle: Input.throttle(), brake: Input.braking(), steer: Input.steer(),
        boost: Input.consumeBoostToggle(), overtake: Input.consumeOvertake(),
        shiftUp: Input.consumeShiftUp(), shiftDown: Input.consumeShiftDown() };
      Object.assign(pad.buttons[button], { pressed: false, value: 0, touched: false });
      Input.poll();
      return state;
    }, button);
    expect(driving).toEqual({ throttle: false, brake: false, steer: 0,
      boost: false, overtake: false, shiftUp: false, shiftDown: false });
  };
  const blocker = page.locator("#rotate-device");
  await expect(page.locator("#rotate-controls")).toBeFocused();
  await press(0); // A opens the focused recovery control
  await expect(blocker).toBeHidden();
  await expect(page.locator("#howtoplay")).toBeVisible();
  await expect(page.locator("#htp-close")).toBeFocused();
  await press(1); // B returns through the modal's real cancel/back path
  await expect(page.locator("#howtoplay")).toBeHidden();
  await expect(blocker).toBeVisible();
  await expect(page.locator("#rotate-controls")).toBeFocused();
  await press(2); // X must not leak a boost edge behind the blocker
  await press(5); // RB navigates right while keeping the car's shift latch clear
  await expect(page.locator("#rotate-exit")).toBeFocused();
  await press(12); // D-pad up returns to OPEN CONTROLS
  await expect(page.locator("#rotate-controls")).toBeFocused();
  await press(13); // D-pad down must actually move to EXIT RACE
  await expect(page.locator("#rotate-exit")).toBeFocused();
  await press(0); // the first A only arms EXIT RACE (#16432)
  await expect(page.locator("#rotate-exit")).toHaveClass(/armed/);
  await expect(blocker).toBeVisible();
  await press(0);
  await expect(blocker).toBeHidden();
  await expect(page.locator("#overlay")).toBeVisible();
  await expect(page.locator("body")).not.toHaveClass(/in-race/);
});

test("portrait blocker can exit the race", async ({ page }) => {
  test.setTimeout(300_000);
  await startPortraitRace(page);
  const exit = page.locator("#rotate-exit");
  await exit.click(); // one tap asks, and the race is still there (#16432)
  await expect(exit).toHaveClass(/armed/);
  await expect(page.locator("#rotate-device")).toBeVisible();
  await expect(page.locator("body")).toHaveClass(/in-race/);
  // a double tap inside ARM_MIN_MS (350) is one press
  await expect.poll(() => page.evaluate(() => PauseOpts.armAge())).toBeGreaterThan(400);
  await exit.click();
  await expect(page.locator("#rotate-device")).toBeHidden();
  await expect(page.locator("#overlay")).toBeVisible();
  await expect(page.locator("body")).not.toHaveClass(/in-race/);
});

// #4323: the pause card comes back with focus where the player left it.
test("pause card regains its focused control after a rotation round trip", async ({ page }) => {
  test.setTimeout(300_000);
  await startPortraitRace(page);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator("#rotate-device")).toBeHidden();
  await expect(page.locator("#pausemenu")).toBeVisible();
  await page.locator("#pm-howto").focus();
  await expect(page.locator("#pm-howto")).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("#pausemenu")).toBeHidden();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator("#pausemenu")).toBeVisible();
  await expect(page.locator("#pm-howto")).toBeFocused();
});

// #8337 row 1: RACE IN PORTRAIT from a race the blocker alone paused drives on. The pause card
// (a TopModal) used to open, and UiLayers.anyOpen() then dropped every on-screen GAS press.
const pressGas = (page) => page.evaluate(() => document.getElementById("btn-throttle")
  .dispatchEvent(new PointerEvent("pointerdown", { pointerId: 31, pointerType: "touch", clientY: 300, bubbles: true })));

test("RACE IN PORTRAIT resumes a race the blocker paused, and GAS drives", async ({ page }) => {
  test.setTimeout(300_000);
  await startPortraitRace(page);
  await page.locator("#rotate-race").click();
  await expect(page.locator("#rotate-device")).toBeHidden();
  await expect(page.locator("#pausemenu")).toBeHidden();
  expect(await page.locator("#pausemenu").evaluate((el) => el.matches(":modal"))).toBe(false);
  await pressGas(page);
  await expect.poll(() => page.evaluate(() => window.__apex.inputState().throttle), { timeout: 10_000 }).toBe(true);
});

test("a player who paused before rotating gets the card back after RACE IN PORTRAIT", async ({ page }) => {
  test.setTimeout(300_000);
  await startPortraitRace(page);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator("#pausemenu")).toBeVisible();
  await page.locator("#pm-resume").click();
  await expect(page.locator("#pausemenu")).toBeHidden();
  await page.keyboard.press("Escape");   // the player's own pause
  await expect(page.locator("#pausemenu")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("#rotate-device")).toBeVisible();
  await expect(page.locator("#pausemenu")).toBeHidden();
  await page.locator("#rotate-race").click();
  await expect(page.locator("#rotate-device")).toBeHidden();
  await expect(page.locator("#pausemenu")).toBeVisible();
});
