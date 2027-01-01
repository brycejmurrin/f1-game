// @ts-check
// Photo Studio TIME & WEATHER + PHOTO LIGHTING: the on-track studio changes the session's time of day and weather
// through the lighting tuner's own seam (G.setTimeOfDay / G.weather), live; PHOTO LIGHTING exposes TUNE_DEFS knobs
// on a private layer over shipped presets. Every close and RESET put conditions/knobs back, so physics and the race are
// untouched (js/ui/photo-studio.js).
import { test, expect, BOOT_MS, clickLive } from "../helpers/fixtures.js";
import { CONTRACT_WINDOWS, LANDSCAPE, PORTRAIT } from "../helpers/iphone15.mjs";

import { BRYCE_WINDOWS } from "../helpers/title-fit.mjs";

test.use({ viewport: LANDSCAPE, hasTouch: true });

const TODS = ["dawn", "day", "dusk", "night", "default"];
const WXS = ["dry", "overcast", "fog", "wet", "rain", "storm", "snow"];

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
const light = (page) => page.evaluate(() => JSON.stringify(__apex.lightState()));
// TIME chips rebuild on the deferred path (setTimeOfDay defer:true, #7059): the world is null mid-build and a
// weather chip only re-lights a built world, so wait for the rebuilt world and a signature that holds still.
const built = (page) => page.evaluate(() => typeof __apex.lightState().trackNight === "boolean");
async function settledLight(page) {
  let last = "", stable = 0;
  for (let i = 0; i < 120 && stable < 3; i++) {
    await page.waitForTimeout(150);
    const now = (await built(page)) ? await light(page) : "";
    stable = now !== "" && now === last ? stable + 1 : 0;
    last = now;
  }
  return last;
}
// The day preset: sun high, world built by day. Polled, so a frame that still shows the previous scene fails
// loudly here (with that scene) instead of becoming a wrong baseline.
const waitDay = (page, what) => expect.poll(() => page.evaluate(() => {
  const l = __apex.lightState();
  return { tod: __apex.setTimeOfDay(), night: l.builtNight, liveNight: l.trackNight, high: l.sunY > 0.5 };
}), { message: what, timeout: 30000 }).toEqual({ tod: "day", night: false, liveNight: false, high: true });
const phys = (page) => page.evaluate(() => {
  const p = __apex.physState();
  return { s: p.s, x: p.x, px: p.px, pz: p.pz, speed: p.speed, head: p.head, lap: __apex.cars().length };
});

test("Paused race photo changes time of day and weather live, resets, and leaves the race untouched", async ({ page, pageErrors }) => {
  test.setTimeout(240000);
  await boot(page);
  // Await shipped presets before seeding so RESET baselines resolve (sunElev etc.).
  await page.waitForFunction(() => window.LightPresets, null, { polling: 100, timeout: BOOT_MS });
  await page.evaluate(async () => {
    __apex.headless(true);
    await __apex.race("bahrain", "day", "dry");
    __apex.go(); __apex.park(0.1);
  });
  const exposure = await page.evaluate(() => {
    const base = LightTune.LT.exposureMul;
    const tuned = base === 1.2 ? 1.4 : 1.2;
    const applied = __apex.lightTune({ exposureMul: tuned }).exposureMul;
    return { base, tuned, applied };
  });
  expect(exposure.applied).toBe(exposure.tuned);
  const before = await phys(page);
  await clickLive(page, "pausebtn");
  await clickLive(page, "pm-photo");
  await expect(page.locator("#ps-group-car")).toBeVisible();
  expect(await phys(page), "opening preserves the paused race pose").toEqual(before);
  await expect(page.locator("#ps-tod"), "TIME & WEATHER opens folded").toBeHidden();
  await unfold(page, "car", "conditions", "lighting");
  for (const [id, value] of [["ps-car-position", "25"], ["ps-car-offset", "3"], ["ps-car-rotation", "90"]]) {
    await page.locator("#" + id).evaluate((el, v) => {
      el.value = v; el.dispatchEvent(new Event("input", { bubbles: true }));
    }, value);
  }
  expect((await phys(page)).x).toBe(3);
  expect((await phys(page)).speed).toBe(0);
  await expect(page.locator("#ps-tod")).toBeVisible();
  await expect(page.locator("#ps-lt-tabs")).toBeVisible();
  expect(await page.evaluate(() => [__apex.setTimeOfDay(), __apex.weather()])).toEqual(["day", "dry"]);
  await expect(page.locator("#ps-cond-reset")).toBeDisabled();
  // PHOTO LIGHTING: a knob write is temporary; RESET returns open-time values.
  expect(await page.evaluate(() => LightTune.LT.exposureMul)).toBe(exposure.base);
  const beforeSun = await page.evaluate(() => LightTune.LT.sunElev);
  await page.locator("#ps-lt-tab-sun-moon").click();
  await page.locator("#ps-lt-in-sunElev").evaluate((el) => {
    el.value = String(Math.min(+el.max, +el.value + 5));
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(await page.evaluate(() => LightTune.LT.sunElev)).not.toBe(beforeSun);
  await expect(page.locator("#ps-lt-reset")).toBeEnabled();
  await clickLive(page, "ps-lt-reset");
  expect(await page.evaluate(() => LightTune.LT.sunElev)).toBe(beforeSun);

  // Every time of day: the hook follows the row and the resolved scene changes. DEFAULT is Bahrain's NIGHT
  // (`night: true`, #16156), so the two are never neighbours here; they are compared below.
  let seen = await settledLight(page);
  const scenes = {};
  for (const tod of ["dawn", "dusk", "default", "day", "night"]) {
    await page.locator("#ps-tod").selectOption(tod);
    expect(await page.evaluate(() => __apex.setTimeOfDay())).toBe(tod);
    const now = await settledLight(page);
    expect(now, `scene changed for ${tod}`).not.toBe(seen);
    seen = scenes[tod] = now;
  }
  // NIGHT came from DAY, so wait for the dark world: the old one is relit before the deferred rebuild drops it.
  await expect.poll(() => page.evaluate(() => __apex.lightState().builtNight),
    { message: "night world built", timeout: 30000 }).toBe(true);
  expect(await settledLight(page), "DEFAULT lights a night circuit exactly like NIGHT").toBe(scenes.default);
  const lum = () => page.evaluate(() => __apex.lightState().ambientSky.reduce((t, v) => t + v, 0));
  await page.locator("#ps-tod").selectOption("day");
  await waitDay(page, "day scene before the luminance check");
  await settledLight(page);
  const dayLum = await lum();
  await page.locator("#ps-tod").selectOption("night");
  await settledLight(page);
  expect(await lum(), "night is darker than day").toBeLessThan(dayLum);
  await page.locator("#ps-tod").selectOption("day");

  // Every weather: the hook follows the row; the lighting differs from dry for each lateral/wet state.
  await waitDay(page, "day scene before the weather loop");
  const dry = await settledLight(page);
  for (const wx of WXS.slice(1)) {
    await page.locator("#ps-weather").selectOption(wx);
    expect(await page.evaluate(() => __apex.weather())).toBe(wx);
    expect(await settledLight(page), `scene changed for ${wx}`).not.toBe(dry);
    await expect(page.locator("#ps-weather")).toHaveValue(wx);
  }
  await expect(page.locator("#ps-cond-reset")).toBeEnabled();

  // RESET returns the conditions the session came with.
  await clickLive(page, "ps-cond-reset");
  expect(await page.evaluate(() => [__apex.setTimeOfDay(), __apex.weather()])).toEqual(["day", "dry"]);
  await expect(page.locator("#ps-tod")).toHaveValue("day");
  await expect(page.locator("#ps-weather")).toHaveValue("dry");
  await expect(page.locator("#ps-cond-reset")).toBeDisabled();
  await waitDay(page, "RESET returns the day scene");
  expect(await settledLight(page)).toBe(dry);

  // A change left in place is still put back by DONE.
  await page.locator("#ps-tod").selectOption("night");
  await page.locator("#ps-weather").selectOption("rain");
  await clickLive(page, "ps-close");
  await expect(page.locator("#photo-studio")).toBeHidden();
  expect(await page.evaluate(() => [__apex.setTimeOfDay(), __apex.weather()])).toEqual(["day", "dry"]);
  await waitDay(page, "DONE restores the day world");
  // DONE rebuilds the track asynchronously. Until it exists the tuner has no profile key.
  await settledLight(page);
  expect(await page.evaluate(() => LightTune.LT.exposureMul)).toBe(exposure.tuned);
  expect(await phys(page)).toEqual(before);
  // A second visit must retain the same full lighting panel, with fresh session values.
  await clickLive(page, "pm-photo");
  await unfold(page, "lighting");
  await expect(page.locator("#ps-lt-tabs")).toBeVisible();
  const controls = await page.evaluate(() => LightTune.TUNE_DEFS.map(d => d.id));
  for (const id of controls) await expect(page.locator("#ps-lt-in-" + id)).toHaveCount(1);
  await page.locator("#ps-lt-tab-sun-moon").click();
  await expect(page.locator("#ps-lt-in-sunElev")).toHaveValue(String(beforeSun));
  await page.locator("#ps-lt-in-sunElev").evaluate(el => {
    el.value = String(Math.min(+el.max, +el.value + 5));
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(await page.evaluate(() => LightTune.LT.sunElev)).not.toBe(beforeSun);
  await clickLive(page, "ps-close");
  await expect(page.locator("#photo-studio")).toBeHidden();
  expect(await page.evaluate(() => LightTune.LT.sunElev)).toBe(beforeSun);
  expect(await phys(page)).toEqual(before);
  expect(pageErrors).toEqual([]);
});

test("Time & weather controls fit the phone sheet at 852x393 and 390x844", async ({ page, pageErrors }) => {
  test.setTimeout(240000);
  await boot(page);
  await page.evaluate(async () => {
    __apex.headless(true);
    await __apex.race("bahrain", "day", "dry");
    __apex.go(); __apex.park(0.1);
  });
  await clickLive(page, "pausebtn");
  await clickLive(page, "pm-photo");
  await unfold(page, "conditions");
  await page.evaluate(() => __apex.headless(false));
  for (const viewport of [LANDSCAPE, PORTRAIT]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => __apex.awaitPresent(20000));
    for (const id of ["ps-tod", "ps-weather", "ps-cond-reset", "ps-capture", "ps-close"]) {
      await page.evaluate((id) => document.getElementById(id).scrollIntoView({ block: "nearest" }), id);
      const r = await page.evaluate((id) => {
        const el = document.getElementById(id), b = CssZoom.viewportRect(el), hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
        const pane = CssZoom.viewportRect(document.getElementById("ps-panel"));
        const range = document.createRange(); range.selectNodeContents(el);
        return { id, w: b.width, h: b.height, hit: hit === el || el.contains(hit),
          inside: b.x >= pane.x - 0.5 && b.x + b.width <= pane.x + pane.width + 0.5 && b.y >= -0.5 && b.y + b.height <= innerHeight + 0.5,
          clipped: el.scrollWidth > el.clientWidth + 1,
          lines: el.tagName === "BUTTON" ? new Set([...range.getClientRects()].map((q) => Math.round(q.top))).size : 1 };
      }, id);
      const tag = `${id} @${viewport.width}x${viewport.height}`;
      expect(r.hit, `${tag} receives input`).toBe(true);
      expect(r.inside, `${tag} inside the sheet and viewport`).toBe(true);
      expect(r.clipped, `${tag} not clipped`).toBe(false);
      expect(r.lines, `${tag} label on one line (no mid-word break)`).toBe(1);
      expect(r.h, `${tag} tap height`).toBeGreaterThanOrEqual(40);
    }
  }
  expect(pageErrors).toEqual([]);
});

test("Title circuit photo changes time and weather for the shoot and restores Home", async ({ page, pageErrors }) => {
  test.setTimeout(240000);
  await boot(page);
  const home = await page.evaluate(() => [__apex.setTimeOfDay(), __apex.weather()]);
  await clickLive(page, "mb-photo");
  await page.locator("#ps-subject").selectOption("circuit");
  await page.waitForFunction(() => PhotoStudio.state().open && PhotoStudio.state().source === "home-track",
    null, { polling: 100, timeout: BOOT_MS });
  await unfold(page, "conditions");
  await expect(page.locator("#ps-tod")).toBeVisible();
  const start = await phys(page);
  await page.locator("#ps-tod").selectOption("night");
  await page.locator("#ps-weather").selectOption("rain");
  expect(await page.evaluate(() => [__apex.setTimeOfDay(), __apex.weather()])).toEqual(["night", "rain"]);
  expect(await phys(page)).toEqual(start);
  await clickLive(page, "ps-cond-reset");
  expect(await page.evaluate(() => [__apex.setTimeOfDay(), __apex.weather()])).toEqual(home);
  await page.locator("#ps-weather").selectOption("fog");
  await clickLive(page, "ps-close");
  await expect(page.locator("#photo-studio")).toBeHidden();
  expect(await page.evaluate(() => [__apex.setTimeOfDay(), __apex.weather()])).toEqual(home);

  // The garage subject has no track to light: the group stays out of it.
  await clickLive(page, "mb-photo");
  await page.locator("#ps-subject").selectOption("garage");
  await page.waitForFunction(() => PhotoStudio.state().open && PhotoStudio.state().source === "home",
    null, { polling: 100, timeout: BOOT_MS });
  await expect(page.locator("#ps-group-conditions"), "no empty summary in the garage").toBeHidden();
  await clickLive(page, "ps-close");
  expect(pageErrors).toEqual([]);
});

test("Photo Studio keeps the landscape side dock usable during composition and review", async ({ page, pageErrors }) => {
  test.setTimeout(240000);
  await boot(page);
  // Pin the live garage Home (as photo-studio.spec.js does): the default scene sets
  // home-ready only after a lazy circuit build, which can outlast BOOT_MS on a busy runner.
  await page.evaluate(() => AppearanceStudio.setScene("garage", "still"));
  await page.waitForSelector('#overlay[data-home-ready="1"]', { timeout: BOOT_MS });
  await clickLive(page, "mb-photo");
  await expect(page.locator("#ps-panel")).toBeVisible();

  // At 568×320 and 640×360 the portrait height once combined with the
  // landscape width, leaving less than a single tap between header and footer.
  const small = [{ width: 568, height: 320 }, { width: 640, height: 360 }];
  const windows = [...small, ...CONTRACT_WINDOWS.map(w => w.viewport), BRYCE_WINDOWS.safari];
  for (const review of [false, true]) {
    if (review) {
      await clickLive(page, "ps-capture");
      await expect(page.locator("#ps-back-camera")).toBeVisible({ timeout: BOOT_MS });
    }
    for (const { width, height } of windows) {
      await page.setViewportSize({ width, height });
      const tag = `${width}×${height} ${review ? "review" : "camera"}`;
      // HIDE folds the side sheet in every form (#14169); DOCK is portrait-phone only. Review mode hides
      // the whole tool group (photo-studio-ui.js review()), as before.
      if (review) await expect(page.locator("#ps-sheet-tools"), tag).toBeHidden();
      else await expect(page.locator("#ps-collapse"), tag).toBeVisible();
      await expect(page.locator("#ps-dock"), tag).toBeHidden();
      await expect.poll(() => page.evaluate(() => {
        const panel = CssZoom.viewportRect(document.getElementById("ps-panel"));
        const body = CssZoom.viewportRect(document.getElementById("ps-body"));
        return panel.height > innerHeight * 0.75 && panel.x > 0 && body.height >= 88;
      }), { message: tag + " leaves two tap heights for settings" }).toBe(true);
      if (review) {
        const columns = await page.locator("#ps-group-photo").evaluate(el =>
          getComputedStyle(el).gridTemplateColumns.split(" ").length);
        expect(columns, tag).toBe(width <= 640 ? 1 : 2);
        if (width <= 640) {
          for (const id of ["ps-aspect-row", "ps-postcard-row"]) {
            const [prev, next] = await page.locator("#" + id + " [data-step]").evaluateAll(
              buttons => buttons.map(button => CssZoom.viewportRect(button).toJSON()));
            expect(next.y, tag + " " + id + " arrows stay together").toBeCloseTo(prev.y, 0);
            expect(next.x, tag).toBeGreaterThanOrEqual(prev.x + prev.width);
          }
        }
      }
    }
  }
  expect(pageErrors).toEqual([]);
});
