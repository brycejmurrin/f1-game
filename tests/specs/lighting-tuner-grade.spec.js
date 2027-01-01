// @ts-check
// fixtures' test (not @playwright/test) so apex26.gfxBackend=webgl2 is pinned
// — shared CI coverage is native GLX; TLX product coverage lives in tlx-probes.
import { test, expect, BOOT_MS, TRACK_MS } from "../helpers/fixtures.js";
import { uiTestOptions } from "../../tools/lib/ui-device-profile.mjs";
import { brycePhone, seedStoreInPage } from "../../tools/lib/bryce-phone.mjs";
import { CAM_MODE_IDS } from "../helpers/camera-modes.mjs";
import fs from "node:fs";
import path from "node:path";
import { galleryPath } from "../helpers/output-paths.js";
// BUDGETS, FROM A MEASUREMENT. Every wait below was under the worst case this
// class of box actually posts: measured idle (loadavg 0.00, three cold boots,
// scratch/perf/boot-budget.mjs) the page needs up to 24.6 s to publish __apex
// and 16.9 s to build a track, and this file was asking for 15 s and 25 s. See
// the BOOT_MS note in tests/helpers/fixtures.js — these are the same numbers.

// FOUR OF THE FIVE TESTS HERE ARE GENUINELY OVER THE DEFAULT 120 s BUDGET, not
// flaky. Solo at APEX_WORKERS=1 on a quiet box: 191.3 / 173.7 / 155.6 / 135.5 s;
// on a CI runner one reached 210.8 s. Only "IMAGE & COLOUR exposes ordered…"
// (~70 s) fits. The cost is real — each test boots the game, races bahrain,
// walks pause → SETTINGS → LIGHTING → IMAGE & COLOUR, then fans a lighting
// profile across all 40 circuits and undoes it, under SwiftShader.
//
// WHY A FILE-LEVEL BUDGET AND NOT test.slow(): test.slow() is called INSIDE the
// test body, so it cannot extend the fixture phase that runs BEFORE the body.
// With test.slow() this file still failed on CI with
// "Test timeout of 120000ms exceeded while setting up \"context\"" — at exactly
// 120.0 s, the base budget, because the multiplier had not been applied yet.
// test.describe.configure({ timeout }) is set at collection time and covers
// setup as well (same form as zandvoort-foundation.spec.js). It also survives
// CI passing an explicit `--timeout=120000` on the command line, which is what
// the change-aware job does.
// 600_000 -> 300_000, DOWNWARD, because the work shrank. The old caps (360 s,
// then 600 s) were sized around a walk that spent minutes in Playwright's
// actionability checks — see the click table below. With that walk driven
// in-page the five tests measure 20.3 / 72.6 / 84.5 / 46.1 / 35.5 s solo on a
// quiet box, 259 s for the file against 2540 s before. 300 s is ~3.5x the
// slowest of them, which leaves room for the group contention this file's own
// history documents (see docs/TESTING.md, "the second worker costs ~1.9x" and
// the spread that follows it) without leaving a cap that no longer describes
// anything real. A cap far above the work does not add safety; it just hides
// the next regression until the job's timeout-minutes catches it.
test.describe.configure({ timeout: 300_000 });

// THE MENU WALK IS DISPATCHED, NOT CLICKED — and that is a measurement, not a
// shortcut. MEASURED in this container with ONE browser and nothing else
// running (scratch/tuner/cost-probe.mjs), clicking the same five ids the walk
// used to click:
//
//   #pausebtn          85031 ms   (mid-race: the game is rendering)
//   #pm-settings         469 ms   (paused, tuner shut: the loop returns early)
//   DISPLAY door         585 ms
//   ADVANCED VISUALS      281 ms
//   #pm-lighting         281 ms
//   IMAGE & COLOUR tab 82928 ms   (tuner open: the loop renders again)
//   #lt-spread-edits      78 s    (tuner open)
//
// A CLICK IS EXPENSIVE EXACTLY WHILE THE GAME IS RENDERING, and only then — the
// four orders of magnitude between #pausebtn and #pm-settings are not a rAF
// rate (that stayed 0.12-0.27/s throughout, and was actually LOWEST on the
// cheap clicks) but main-thread occupancy: a SwiftShader frame holds the thread
// for seconds, and Playwright's stability and hit-target checks run on that
// same thread. js/game.js only renders while paused if the lighting or camera
// tuner is open (the live-preview branch), which is why the two ends of this
// walk are slow and the middle is instant. That is the whole reason three tests
// in this file were red: they were not testing anything slow, they were paying
// for frames nobody looked at.
//
// What is LOST by dispatching is the proof that these buttons are visible,
// enabled and hit-testable. That is not this file's subject (grading and COPY
// ALL semantics are), and it is already covered by real Playwright clicks on
// the SAME route in tests/specs/ui-button-touch.spec.js (openLightingPhotoMode:
// #pm-settings, #pm-open-visual, #pm-lighting) and by menu-survey. The dispatched
// form here is the one tests/specs/ui-redesign.spec.js already uses for this
// exact walk, so it is the established idiom for this path, not a new one.
const walkToImageTuner = async (page) => {
  // `go()` IS LOAD-BEARING, and its absence is what the slow walk was hiding.
  // js/game.js:syncSettingsAvailability disables #pm-lighting unless
  // `state === "race"`, and `race()` starts in the COUNTDOWN state. The old
  // walk never called go() either — it just spent 85 s inside its first click
  // (see the table above), and the countdown ran out while Playwright waited.
  // Dispatching made the walk instant and the countdown was still going, so
  // #pm-lighting was disabled, a disabled button's .click() fires no handler,
  // and the panel silently never opened. ui-redesign's version of this walk has
  // always called go() first; the dependency was real, it was just paid for by
  // accident here.
  await page.evaluate(() => { window.__apex.go(); window.__apex.park(0.1); });
  // waitForFunction with polling:100, NOT waitForSelector. MEASURED: the
  // selector form timed out after 45 s having already logged "locator resolved
  // to visible" — its visibility check polls the same main thread a SwiftShader
  // frame is holding, so it is no cheaper than a click. A plain `hidden` read
  // on a fixed poll is.
  await page.waitForFunction(() => {
    const b = document.getElementById("pausebtn");
    return !!b && !b.hidden;
  }, null, { polling: 100, timeout: BOOT_MS });
  await page.evaluate(() => {
    document.getElementById("pausebtn").click();
    document.getElementById("pm-settings").click();
    document.getElementById("pm-open-visual").click();
    document.getElementById("pm-lighting").click();
  });
  // Same reason as the pausebtn wait: `expect(locator).toBeVisible()` polls
  // visibility on the held thread. This is the form ui-redesign uses.
  await page.waitForFunction(() => !document.getElementById("lighting").hidden,
    null, { polling: 100, timeout: BOOT_MS });
  await page.evaluate(() => document.getElementById("lt-tab-image-colour").click());
};

// HEADLESS before race(): every test in this file reads the tuner's DOM and
// __apex.lightTune() state — not one samples a pixel — and __apex.headless(true)
// skips render() (js/game.js). Rendering was the whole cost: on the Linux
// Smoke runner of a gfx dispatch (runs 3495/3497, shard 4) each of these five
// tests spent 7-12 min drawing Bahrain frames nobody read, the boot's 45 s
// waits died at `applyRaceSettings` +226 s, and all five failed twice over
// on timeouts alone (docs/notes/DEFECT-LEDGER.md). headlessMode persists
// across race() calls, so the monza re-race below stays headless too.
async function bootHeadless(page, track) {
  await page.waitForFunction(() => window.__apex?.race, null, { polling: 100, timeout: BOOT_MS });
  await page.evaluate((t) => { window.__apex.headless(true); window.__apex.race(t); }, track);
}

async function openImageTuner(page) {
  await page.goto("/");
  await bootHeadless(page, "bahrain");
  await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: TRACK_MS });
  // The shipped presets are the LAZY_RACE payload, not awaited by boot or by
  // race(). Until they land every track resolves to TUNE_DEFS defaults, so a
  // lightCopy("look") made then skips each knob that equals a default and the
  // target later resolves its own preset instead. Pages 38570932657 (#1956):
  // monza read roadRough 1 / shadowStr 1.15 / starBright 0.55 (defaults + its
  // own night|wet preset) against bahrain's 0.85 / 0.88 / 1.
  await page.waitForFunction(() => window.LightPresets != null, null, { polling: 100, timeout: TRACK_MS });
  await walkToImageTuner(page);
}

async function reopenImageTuner(page) {
  await walkToImageTuner(page);
}

test("IMAGE & COLOUR exposes ordered professional grading sections", async ({ page }) => {
  await openImageTuner(page);
  const headings = await page.locator('.lt-group[data-group="IMAGE & COLOUR"] .lt-section').allTextContents();
  expect(headings).toEqual(["TONAL RANGE", "RGB LIFT / GAMMA / GAIN", "COLOUR", "LENS & FINISH"]);
  for (const id of [
    "blacks", "shadows", "midtones", "highlights", "whites", "toe", "shoulder",
    "liftR", "liftG", "liftB", "gammaR", "gammaG", "gammaB", "gainR", "gainG", "gainB",
  ]) await expect(page.locator("#lt-in-" + id)).toBeVisible();
});

// COPY ALL spreads the condition on screen to every other circuit at the same
// time and weather. The fan-out itself is pinned in tests/unit/light-store-copy.test.mjs
// against a three-track fixture; what only the browser can show is the PANEL —
// that the two chips arm before they fire, that they write the real Tracks.LIST,
// and that UNDO puts it back. Read through localStorage rather than the tuner,
// because the profiles being written belong to tracks that are not loaded.
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("apex26.lightTune") || "{}"));

test("COPY ALL arms, spreads the condition to every other track, and undoes", async ({ page }) => {
  await openImageTuner(page);
  await page.evaluate(() => {
    document.getElementById("lt-tod-dusk").click();
    document.getElementById("lt-wx-wet").click();
    window.__apex.lightTune({ gainB: 1.2 });
  });
  expect((await stored(page))["bahrain|dusk|wet"].gainB).toBeCloseTo(1.2);

  // THE ARM/FIRE PAIR RUNS IN ONE evaluate, AND THE REASON IS A RACE THIS TEST
  // CANNOT WIN FROM OUTSIDE THE PAGE. The armed state is held by a wall-clock
  // `setTimeout(ltDisarm, 20000)` in js/lighting/tuner-panel.js, so every millisecond
  // between the click and the read is spent against that window. MEASURED here
  // (scratch/tuner/arm-probe.mjs, ONE browser, nothing else running): the
  // arming click landed 78 s after it was issued (the tuner renders, so the
  // main thread is held — see the walk note above), and the disarm fired 28.7 s
  // after the arm — while a single `locator.textContent()` round trip was still
  // in flight. So the previous form asserted `/^COPY TO \d+\?$/` and read
  // `"MY EDITS"`: not a broken chip, a chip that had already timed out by the
  // time the answer came back. Driving both clicks and both reads inside the
  // page makes the sequence atomic with respect to that timer.
  //
  // Nothing is weakened. `el.click()` runs the real onclick handler, the reads
  // are the real DOM and the real localStorage, and every assertion below is
  // the one that was there before — including that the FIRST click writes
  // nothing, which is the whole point of an arming chip.
  const seq = await page.evaluate(() => {
    const el = document.getElementById("lt-spread-edits");
    const keys = () => Object.keys(JSON.parse(localStorage.getItem("apex26.lightTune") || "{}"));
    const out = {};
    el.click(); out.armedText = el.textContent; out.armedKeys = keys();
    el.click(); out.firedText = el.textContent; out.firedKeys = keys();
    return out;
  });
  expect(seq.armedText).toMatch(/^COPY TO \d+\?$/);     // first click ARMS…
  expect(seq.armedKeys).toEqual(["bahrain|dusk|wet"]);   // …and writes nothing
  expect(seq.firedText).toMatch(/^COPIED \d+ ✓$/);       // second click fires
  const after = await stored(page);
  const targets = Object.keys(after).filter((k) => k !== "bahrain|dusk|wet");
  expect(targets.length).toBeGreaterThan(20);            // every other circuit on the LIST
  for (const k of targets) {
    expect(k).toMatch(/\|dusk\|wet$/);                   // …and no other condition
    expect(after[k].gainB).toBeCloseTo(1.2);
  }
  // MY EDITS sends only what was tuned here, so nothing else rides along.
  expect(Object.keys(after["monza|dusk|wet"])).toEqual(["gainB"]);

  await page.evaluate(() => document.getElementById("lt-spread-undo").click());
  // expect.poll, not a bare expect: UNDO deletes 39 profiles, and a plain
  // `expect(await stored(page))` reads localStorage exactly ONCE with no retry,
  // so on a slow runner it can sample mid-undo. Same defect class as the COPIED
  // assertion above — that one merely happened to fail first. Found by grepping
  // the rest of the file after fixing it, which is the habit this repo's
  // findings doc argues for.
  await expect.poll(() => stored(page).then(Object.keys), { timeout: 30_000 })
    .toEqual(["bahrain|dusk|wet"]);
});

test("switching the previewed condition disarms a pending COPY ALL", async ({ page }) => {
  await openImageTuner(page);
  // THE ONE REAL PLAYWRIGHT CLICK LEFT IN THIS FILE, kept deliberately. Every
  // other click here is dispatched (see the walk note above), which runs the
  // handler but proves nothing about the button being visible, enabled and
  // hit-testable. No other spec clicks a `#lt-tod-*` / `#lt-wx-*` preview chip
  // at all, so without this one the tuner's own chips would have no actionable
  // coverage anywhere in the suite. This test is the cheapest of the three to
  // carry it: it does not fan out across 40 circuits and does not reload.
  await page.locator("#lt-tod-dusk").click();
  await page.evaluate(() => window.__apex.lightTune({ gainB: 1.2 }));
  // IN-PAGE, AND HERE IT IS THE DIFFERENCE BETWEEN A TEST AND A VACUOUS ONE.
  // The armed chip belongs to dusk. Moving to night must not let the next click
  // copy the night profile instead — a confirmation that survives the thing it
  // was confirming is worse than none. But arming also expires on its own after
  // 20 s of wall clock, and a Playwright click in this container was MEASURED at
  // 78 s (see the arm/fire note in the test above). Driven from outside, the
  // "MY EDITS" below was therefore satisfied by the ARM TIMER rather than by the
  // condition switch — the assertion would have held with the disarm-on-switch
  // behaviour deleted. Inside one synchronous block no timer can fire, so the
  // only thing that can clear the chip is the tod button's own handler.
  const seq = await page.evaluate(() => {
    const chip = document.getElementById("lt-spread-edits");
    const out = {};
    chip.click(); out.armed = chip.textContent;
    document.getElementById("lt-tod-night").click(); out.afterSwitch = chip.textContent;
    // This click only ARMS the (now night) condition — it does not fire, so no
    // copy happens.
    chip.click(); out.rearmed = chip.textContent;
    return out;
  });
  expect(seq.armed).toMatch(/^COPY TO \d+\?$/);
  expect(seq.afterSwitch).toBe("MY EDITS");
  expect(seq.rearmed).toMatch(/^COPY TO \d+\?$/);
  // The one stored key is the ordinary tuner edit from above (dusk|dry —
  // weather was never switched to wet in this test), persisted by the plain
  // slider path and untouched by COPY ALL either way.
  expect(Object.keys(await stored(page))).toEqual(["bahrain|dusk|dry"]);
});

test("__apex.lightCopy('look') levels every track at that condition, and undoes", async ({ page }) => {
  await openImageTuner(page);
  await page.evaluate(() => { window.__apex.setTimeOfDay("night"); window.__apex.weather("wet"); });
  const r = await page.evaluate(() => window.__apex.lightCopy("look"));
  expect(r.ok).toBe(true);
  expect(r.mode).toBe("look");
  expect(r.tracks).toBeGreaterThan(20);
  // Same look means the same RESOLVED values, which is what a target with its own
  // shipped preset has to end up at — so compare against the source's live set.
  const src = await page.evaluate(() => window.__apex.lightTune());
  await page.evaluate(() => window.__apex.race("monza"));
  // BOOT_MS, not a hand-rolled 30 s: a SwiftShader boot here measures 11-33 s (2026-09-01).
  await page.waitForFunction(() => window.__apex.info().track === "monza",
    null, { polling: 100, timeout: BOOT_MS });
  const monza = await page.evaluate(() => {
    window.__apex.setTimeOfDay("night"); window.__apex.weather("wet");
    return window.__apex.lightTune();
  });
  expect(monza).toEqual(src);

  await page.evaluate((undo) => window.__apex.lightCopy({ undo }), r.undo);
  expect(Object.keys(await stored(page)).some((k) => k.startsWith("monza|"))).toBe(false);
});

test("new grading controls clamp, persist, reset, and export", async ({ page }) => {
  await openImageTuner(page);
  // RESET restores the resolved Bahrain profile, including the circuit and time layers.
  const readGrade = () => page.evaluate(() => {
    const { shadows, gammaG, gainB } = window.__apex.lightTune();
    return { shadows, gammaG, gainB };
  });
  const shipped = await readGrade();
  await page.evaluate(() => window.__apex.lightTune({ shadows: 9, gammaG: 0.1, gainB: 1.25 }));
  // Read the clamp bounds from the REGISTRY, not from memory. This assertion was
  // written as toBe(1) when SHADOWS shipped at min/max -1..1, and 7eaf012e
  // ("widen + refine every tuner slider") deliberately widened it to -1.5..1.5
  // without updating the spec — so the test asserted an old design and went red
  // on a change that was correct. Hard-coding a bound here re-arms that trap
  // every time a slider is retuned; deriving it means the test checks what it
  // actually cares about (clamping HAPPENS, and to the declared edge) and is
  // silent about a range the tuner is free to change. Same rule as mcp-probe
  // traps-scene.md §Verify TUNE_DEFS by grep: read TUNE_DEFS for knob work.
  const bounds = await page.evaluate(() => {
    // BARE `LightTune`, not `window.LightTune`. js/lighting/lighting.js declares it
    // as `const LightTune = (function () {`, and a top-level `const` in a
    // CLASSIC script creates a script-scoped binding — it is NOT a property of
    // window, unlike `var` or the explicit `window.X =` form that ariastate.js,
    // css-zoom.js and sheetshape.js use. So `window.LightTune` was undefined and
    // this line threw `Cannot read properties of undefined (reading
    // 'TUNE_DEFS')`. The bare identifier resolves through the same global scope
    // the page's own modules use, which is how every other LightTune reader in
    // tests/ already does it. This was the only `window.LightTune` in the tree.
    const pick = (id) => (LightTune.TUNE_DEFS.find((d) => d.id === id) || {});
    return { shadowsMax: pick("shadows").max, gammaGMin: pick("gammaG").min };
  });
  expect(bounds.shadowsMax, "SHADOWS has no max in TUNE_DEFS — the clamp test would be vacuous").toBeGreaterThan(0);
  expect(bounds.gammaGMin, "GAMMA·GREEN has no min in TUNE_DEFS — the clamp test would be vacuous").toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__apex.lightTune().shadows)).toBe(bounds.shadowsMax);
  expect(await page.evaluate(() => window.__apex.lightTune().gammaG)).toBe(bounds.gammaGMin);
  await page.reload();
  // The same declared budgets as openImageTuner — these two were the only bare
  // waitForFunction calls in the file, so they inherited the config default
  // while every other boot/track wait had already been measured.
  await bootHeadless(page, "bahrain");
  await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: TRACK_MS });
  expect(await page.evaluate(() => window.__apex.lightTune().gainB)).toBeCloseTo(1.25);

  await reopenImageTuner(page);
  await page.evaluate(() => document.getElementById("lt-copy").click());
  await expect(page.locator("#lt-json")).toHaveValue(/"gainB": 1\.25/);
  await page.evaluate(() => document.getElementById("lt-reset").click());
  expect(await readGrade()).toEqual(shipped);
});

// #5562, 844x390 landscape touch regression. The docked sheet is 380 own px wide, under the 640 the rail
// tier needs, so the compact rail-off tier IS the phone. At UI SIZE 70 (his) it hid the TIME / WEATHER chips and
// the profile label; at 55 the sheet is NOT compact (390 / 0.55 = 709 own px > 620), so the tools disclosure has
// no summary, and a window-height query closed it anyway: no tabs, scope, RESET or COPY in any tuner.
const bootMonza = async (page) => {
  await page.goto("/");
  await bootHeadless(page, "monza");
  await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: TRACK_MS });
};
const PHONE_TUNER_TIERS = [{ ui: 70, density: "compact" }, { ui: 55, density: "normal" }];
for (const tier of PHONE_TUNER_TIERS) test.describe("tuners on a landscape phone at UI SIZE " + tier.ui, () => {
  test.use({ ...uiTestOptions({ touch: true, viewport: { width: 844, height: 390 }, deviceScaleFactor: 1 }) });
  const boot = async (page) => {
    await page.addInitScript((ui) => { try { localStorage.setItem("apex26.uiScale", String(ui)); } catch (_) { /* fresh boot */ } }, tier.ui);
    await bootMonza(page);
  };
  // In-page: the sheet's tier, its tools door, and what a player can reach once the door is used.
  const readTools = (page, ids) => page.evaluate(({ sheetId, count, one }) => {
    const sheet = document.getElementById(sheetId), tools = sheet.querySelector(".ew-tools"), summary = tools.querySelector("summary");
    const shown = (el) => !!el && el.checkVisibility({ visibilityProperty: true }) && el.getClientRects().length > 0;
    const before = { density: sheet.dataset.density, rail: sheet.dataset.rail, open: tools.open, summary: shown(summary) };
    if (!tools.open && before.summary) summary.click();
    return { ...before, door: tools.open, shown: [...sheet.querySelectorAll(count)].filter(shown).length, one: shown(document.getElementById(one)) };
  }, ids);

  test("the lighting tuner shows the TIME / WEATHER chips and the profile it is writing to", async ({ page }) => {
    await boot(page);
    await walkToImageTuner(page);
    await page.waitForFunction(() => !!document.getElementById("lighting-inner").dataset.density, null, { polling: 100, timeout: BOOT_MS });
    const got = await readTools(page, { sheetId: "lighting-inner", count: "#lt-preview .opt-btn", one: "lt-profile" });
    expect({ density: got.density, rail: got.rail }, "the tier this cell is about").toEqual({ density: tier.density, rail: "off" });
    expect(got.open || got.summary, "the tools are open, or their summary is there to open them").toBe(true);
    expect(got.door, "the tools open").toBe(true);
    expect(got.shown, "all ten TIME / WEATHER chips").toBe(10);
    expect(got.one, "the profile label").toBe(true);
    const label = await page.evaluate(() => {
      document.getElementById("lt-tod-night").click();
      return document.getElementById("lt-profile").textContent;
    });
    expect(label.startsWith("MONZA \u00b7 NIGHT \u00b7 "), "NIGHT retargets the profile: " + label).toBe(true);
  });

  test("the camera tuner keeps a way to its mode tabs and RESET", async ({ page }) => {
    await boot(page);
    await page.evaluate(() => { window.__apex.go(); window.__apex.park(0.1); });
    await page.waitForFunction(() => { const b = document.getElementById("pausebtn"); return !!b && !b.hidden; }, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => {
      document.getElementById("pausebtn").click();
      document.getElementById("pm-settings").click();
      document.getElementById("pm-open-visual").click();
      document.getElementById("pm-camtune").click();
    });
    // The camera tuner is a lazy bundle: the click resolves after its load.
    await page.waitForFunction(() => !document.getElementById("camtune").hidden && !!document.getElementById("camtune-inner").dataset.density,
      null, { polling: 100, timeout: BOOT_MS });
    const got = await readTools(page, { sheetId: "camtune-inner", count: "#ct-modes .lt-tab", one: "ct-reset" });
    expect(got.density, "the tier this cell is about").toBe(tier.density);
    expect(got.open || got.summary, "the tools are open, or their summary is there to open them").toBe(true);
    expect(got.door, "the tools open").toBe(true);
    expect(got.shown, "every camera-mode tab").toBe(CAM_MODE_IDS.length);
    expect(got.one, "RESET").toBe(true);
  });

  // #14017 N3: the compact flyby rail sat in a 35% disclosure and showed 77 of its 295 px; the drawer now gets all space
  // between the toolbar and DONE.
  test("the flyby editor shows its rail with DONE pinned", async ({ page }) => {
    await boot(page);
    await page.evaluate(() => { window.__apex.go(); window.__apex.park(0.1); });
    await page.waitForFunction(() => { const b = document.getElementById("pausebtn"); return !!b && !b.hidden; }, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => {
      document.getElementById("pausebtn").click();
      document.getElementById("pm-settings").click();
      document.getElementById("pm-open-visual").click();
      document.getElementById("pm-flyby").click();
    });
    await page.waitForFunction(() => !document.getElementById("flyby").hidden && !!document.getElementById("flyby-inner").dataset.density,
      null, { polling: 100, timeout: BOOT_MS });
    const got = await readTools(page, { sheetId: "flyby-inner", count: "#fb-shots .lt-tab", one: "fb-close" });
    expect(got.density, "the tier this cell is about").toBe(tier.density);
    expect(got.door, "the tools open").toBe(true);
    expect(got.one, "DONE").toBe(true);
    const fit = await page.evaluate(() => {
      const sheet = document.getElementById("flyby-inner"), rail = document.getElementById("fb-rail").getBoundingClientRect();
      const box = sheet.getBoundingClientRect(), foot = sheet.querySelector(":scope > .sheet-foot").getBoundingClientRect();
      const done = document.getElementById("fb-close").getBoundingClientRect();
      // Visible = the rail clipped by every scrollport it sits in: the disclosure, the sheet, the pinned foot.
      const tools = sheet.querySelector(":scope > .ew-tools").getBoundingClientRect();
      return { railH: Math.max(0, Math.min(rail.bottom, foot.top, tools.bottom, box.bottom) - Math.max(rail.top, box.top, tools.top)),
        doneOnScreen: done.bottom <= innerHeight + 1 && done.top >= 0 };
    });
    if (tier.density === "compact") expect(fit.railH, "the flyby rail's visible height").toBeGreaterThanOrEqual(160);
    expect(fit.doneOnScreen, "DONE stays pinned on screen").toBe(true);
  });
});

// #14227: at the rows' tap floor the open tools drawer scrolls by itself, and a cut row gave no cue.
const WINDOWS = JSON.parse(fs.readFileSync(new URL("../data/phone-windows.json", import.meta.url), "utf8")).windows;
for (const name of ["safari-short", "portrait"]) test.describe("the tools drawer in the " + name + " window", () => {
  const { width, height } = WINDOWS[name];
  test.use({ ...uiTestOptions({ touch: true, viewport: { width, height }, deviceScaleFactor: 1 }) });

  test("an open drawer fades the edge that hides rows", async ({ page }) => {
    await openImageTuner(page);
    await page.waitForFunction(() => !!document.getElementById("lighting-inner").dataset.density, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => {
      const tools = document.querySelector("#lighting-inner > .ew-tools");
      if (!tools.open) tools.querySelector("summary").click();
    });
    const read = () => page.evaluate(() => {
      const tools = document.querySelector("#lighting-inner > .ew-tools"), has = (c) => tools.classList.contains(c);
      const left = tools.scrollHeight - tools.clientHeight - tools.scrollTop;
      // Inside the sheet, above DONE: a drawer the sheet itself clips would hide rows that no fade reports.
      const foot = document.querySelector("#lighting-inner > .sheet-foot").getBoundingClientRect();
      const inside = tools.getBoundingClientRect().bottom <= foot.top + 1;
      return { open: tools.open, clips: tools.scrollHeight > tools.clientHeight + 2, inside, below: left > 2 === has("sf-b"), above: tools.scrollTop > 2 === has("sf-t"), sideways: has("sf-l") || has("sf-r") };
    });
    // Polled: ScrollFade repaints 48 ms after the toggle, and on the scroll event.
    // Both windows clip it (84 of 298 px short, 140 of 388 px portrait), so the cue is really exercised.
    const cued = { open: true, clips: true, inside: true, below: true, above: true, sideways: false };
    await expect.poll(read, { message: "at the top", timeout: BOOT_MS }).toEqual(cued);
    await page.evaluate(() => { const t = document.querySelector("#lighting-inner > .ew-tools"); t.scrollTop = t.scrollHeight; });
    await expect.poll(read, { message: "scrolled to the end", timeout: BOOT_MS }).toEqual(cued);
  });
});

// #15767. Check the range AND its label inside the row scrollport before any scroll.
function visibleSliders(id) {
  const sheet = document.getElementById(id + "-inner");
  const rows = sheet.querySelector(":scope > [id$='-rows']");
  const box = rows.getBoundingClientRect(), foot = sheet.querySelector(".sheet-foot").getBoundingClientRect();
  return [...rows.querySelectorAll("input[type=range]")].filter(input => {
    const r = input.closest(".tune-row").getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.top >= Math.max(0, box.top) - 1 &&
      r.bottom <= Math.min(innerHeight, foot.top, box.bottom) + 1 && r.left >= box.left - 1 && r.right <= box.right + 1;
  }).map(el => el.id);
}

async function openWorkspace(page, id) {
  await bootMonza(page);
  await page.evaluate(() => { window.__apex.go(); window.__apex.park(0.1); });
  await page.waitForFunction(() => !document.getElementById("pausebtn")?.hidden, null, { polling: 100, timeout: BOOT_MS });
  await page.evaluate(name => {
    for (const key of ["pausebtn", "pm-settings", "pm-open-visual", "pm-" + name]) document.getElementById(key).click();
  }, id);
  await page.waitForFunction(name => !document.getElementById(name).hidden && !!document.getElementById(name + "-inner").dataset.density,
    id, { polling: 100, timeout: BOOT_MS });
}

test.describe("lighting in a portrait tablet bottom sheet", () => {
  test.use({ ...uiTestOptions({ touch: true, viewport: { width: 834, height: 1194 }, deviceScaleFactor: 1 }) });
  test("each category returns to its first whole sliders", async ({ page }) => {
    await openWorkspace(page, "lighting");
    const drawer = page.locator("#lighting-inner > .ew-tools");
    const tabs = await page.locator("#lt-tabs [role=tab]").evaluateAll(items => items.map(el => el.id));
    expect(tabs).toHaveLength(11);
    await drawer.locator("summary").click();
    const footer = await page.locator("#lighting-inner > .sheet-foot").boundingBox();
    for (const action of ["lt-reset", "lt-copy"]) {
      const button = page.locator("#" + action);
      await button.scrollIntoViewIfNeeded();
      await button.click({ trial: true });
      const box = await button.boundingBox();
      expect(box.y + box.height).toBeLessThanOrEqual(footer.y + 1);
    }
    await drawer.locator("summary").click();
    for (const tab of tabs) {
      await drawer.locator("summary").click();
      await page.locator("#" + tab).click();
      await expect(drawer).not.toHaveAttribute("open", "");
      await expect(page.locator("#" + tab)).toHaveAttribute("aria-selected", "true");
      const sliders = await page.evaluate(visibleSliders, "lighting");
      // FX defines just one knob in js/lighting/knobs.js.
      if (tab === "lt-tab-fx") expect(sliders).toEqual(["lt-in-particleMul"]);
      else expect(sliders.length, tab).toBeGreaterThanOrEqual(2);
    }
  });
});

test.describe("standalone phone editors", () => {
  const { width, height, insets } = WINDOWS.standalone;
  test.use({ ...uiTestOptions({ touch: true, viewport: { width, height }, deviceScaleFactor: 1 }) });
  for (const id of ["lighting", "camtune", "flyby"]) test(id + " opens on sliders and the drawer clears DONE", async ({ page }) => {
    await page.addInitScript(seedStoreInPage, brycePhone().localStorage);
    await page.addInitScript(({ left, right, bottom }) => {
      document.addEventListener("DOMContentLoaded", () => {
        const style = document.documentElement.style;
        style.setProperty("--sal", left + "px"); style.setProperty("--sar", right + "px"); style.setProperty("--sab", bottom + "px");
      });
    }, insets);
    await openWorkspace(page, id);
    const drawer = page.locator("#" + id + "-inner > .ew-tools");
    await expect(drawer).not.toHaveAttribute("open", "");
    expect((await page.evaluate(visibleSliders, id)).length).toBeGreaterThanOrEqual(1);
    if (id === "flyby") {
      await expect(page.locator('#loading[data-phase="hold"] #ld-card')).toBeVisible();
      expect(await page.evaluate(() => document.getElementById("ld-card").getBoundingClientRect().right <=
        document.getElementById("flyby-inner").getBoundingClientRect().left)).toBe(true);
    }
    await drawer.locator("summary").click();
    await expect(drawer).toHaveAttribute("open", "");
    expect(await drawer.evaluate(el => el.getBoundingClientRect().bottom <= el.parentElement.querySelector(".sheet-foot").getBoundingClientRect().top + 1)).toBe(true);
    if (id === "camtune") {
      await expect(drawer.locator("#ct-scope")).toBeVisible();
      const copy = page.locator("#ct-copy-from");
      await copy.focus();
      for (const size of [{ width: 1280, height: 900 }, { width, height }]) {
        await page.setViewportSize(size);
        await expect(page.locator("#camtune-inner")).toHaveAttribute("data-density", size.height === height ? "compact" : "normal");
        await expect(copy).toBeFocused();
        await expect(copy).toBeVisible();
      }
    }
    if (id !== "flyby") return;
    expect(await page.locator("#fb-ops button").evaluateAll(buttons => buttons.filter(b => {
      const r = b.getBoundingClientRect();
      return !r.height || r.bottom > document.getElementById("fb-close").getBoundingClientRect().top ||
        document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) !== b;
    }).map(b => b.id))).toEqual([]);
    // #14347. The scroller now ends above the foot. Its fades must follow
    // the scroll position without masking the pinned button.
    const read = () => drawer.evaluate(el => {
      const sheet = el.parentElement, done = document.getElementById("fb-close"), d = done.getBoundingClientRect();
      const left = el.scrollHeight - el.clientHeight - el.scrollTop;
      return {
        clips: el.scrollHeight > el.clientHeight + 2,
        below: (left > 2) === el.classList.contains("sf-b"), above: (el.scrollTop > 2) === el.classList.contains("sf-t"),
        mask: getComputedStyle(sheet).maskImage,
        done: d.top >= 0 && d.bottom <= innerHeight && document.elementFromPoint((d.left + d.right) / 2, (d.top + d.bottom) / 2) === done,
      };
    });
    const cued = { clips: true, below: true, above: true, mask: "none", done: true };
    for (const y of [0, 150, 1e6]) {
      await drawer.evaluate((el, v) => { el.scrollTop = v; }, y);
      await expect.poll(read, { timeout: BOOT_MS }).toEqual(cued);
    }
  });
});

// #16352. Computed layout on Bryce phone windows — must fail when FOG WARM sits under DONE
// or preset chips wrap below the --tap-paint floor (regression on head 7036f6da).
function ltAtmosphereFogAboveDone() {
  const rows = document.getElementById("lt-rows");
  const foot = document.querySelector("#lighting-inner > .sheet-foot");
  const inner = document.getElementById("lighting-inner");
  const done = document.getElementById("lt-close");
  const knob = document.getElementById("lt-in-fogTint");
  const row = knob?.closest(".adv-item") || knob?.closest(".tune-row");
  if (!rows || !foot || !row || !inner || !done) return { ok: false, reason: "missing-nodes" };
  rows.scrollTop = 0;
  const rb = rows.getBoundingClientRect();
  const rr = row.getBoundingClientRect();
  const ft = foot.getBoundingClientRect();
  const sheet = inner.getBoundingClientRect();
  const clipBottom = Math.min(ft.top, rb.bottom);
  const visTop = Math.max(rr.top, rb.top);
  const visBottom = Math.min(rr.bottom, clipBottom);
  const visibleInRows = visBottom > visTop + 2;
  const fogOk = visibleInRows && visBottom <= ft.top + 1 && rr.bottom <= ft.top + 1 &&
    rr.left >= rb.left - 1 && rr.right <= rb.right + 1;
  const dr = done.getBoundingClientRect();
  const cx = (dr.left + dr.right) / 2;
  const cy = (dr.top + dr.bottom) / 2;
  const doneOk = dr.height > 2 && dr.width > 2 &&
    dr.top >= sheet.top - 1 && dr.bottom <= sheet.bottom + 1 &&
    dr.top >= 0 && dr.bottom <= innerHeight && dr.left >= 0 && dr.right <= innerWidth &&
    document.elementFromPoint(cx, cy) === done;
  return {
    ok: fogOk && doneOk,
    fogOk,
    doneOk,
    fogBottom: Math.round(rr.bottom),
    footTop: Math.round(ft.top),
    rowsBottom: Math.round(rb.bottom),
    fogTop: Math.round(rr.top),
    rowsTop: Math.round(rb.top),
    visTop: Math.round(visTop),
    visBottom: Math.round(visBottom),
    doneTop: Math.round(dr.top),
    doneBottom: Math.round(dr.bottom),
    sheetBottom: Math.round(sheet.bottom),
    scrollTop: rows.scrollTop,
  };
}

function camPresetChipGeometry() {
  const inner = document.getElementById("camtune-inner");
  if (!inner) return { ok: false, reason: "missing-inner", tapPx: 0, chips: [] };
  const panel = inner.getBoundingClientRect();
  const probe = inner.appendChild(document.createElement("div"));
  probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;width:0;height:0;min-width:var(--tap-paint);min-height:var(--tap-paint);";
  const probeR = probe.getBoundingClientRect();
  const tapPx = Math.min(probeR.width, probeR.height);
  probe.remove();
  const chips = [...document.querySelectorAll("#camtune-inner :is(#ct-presets, #ct-copyrow) > .opt-btn")]
    .filter((el) => {
      const label = el.textContent.trim().replace(/\s+/g, " ");
      return /close\s*up/i.test(label) || /→/.test(label) || /\bfrom\b/i.test(label) ||
        /^stock$/i.test(label) || /^calm$/i.test(label);
    });
  return {
    tapPx,
    chips: chips.map((el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        label: el.textContent.trim().replace(/\s+/g, " ").slice(0, 24),
        nowrap: cs.whiteSpace === "nowrap",
        tapOk: r.width + 0.5 >= tapPx,
        singleLine: r.height > 0 && el.scrollHeight <= el.clientHeight + 2,
        inPanel: r.width > 0 && r.left >= panel.left - 1 && r.right <= panel.right + 1,
      };
    }),
  };
}

function camChipLabelVisibility() {
  const chips = [...document.querySelectorAll("#camtune-inner :is(#ct-presets, #ct-copyrow) > .opt-btn")];
  const parseRgb = (value) => {
    const m = String(value).match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/);
    if (!m) return null;
    return { r: +m[1], g: +m[2], b: +m[3], a: m[4] == null ? 1 : +m[4] };
  };
  const bgOf = (el) => {
    let node = el;
    while (node && node.nodeType === 1) {
      const c = parseRgb(getComputedStyle(node).backgroundColor);
      if (c && c.a > 0.05) return getComputedStyle(node).backgroundColor;
      node = node.parentElement;
    }
    return getComputedStyle(document.body).backgroundColor;
  };
  const clips = (node) => {
    const cs = getComputedStyle(node);
    return [cs.overflow, cs.overflowX, cs.overflowY].some((v) => v && v !== "visible");
  };
  return chips.map((el) => {
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
    const label = el.textContent.trim().replace(/\s+/g, " ");
    const chip = el.getBoundingClientRect();
    if (!label) {
      return { label, ok: false, reason: "empty-label" };
    }
    const range = document.createRange();
    range.selectNodeContents(el);
    const text = range.getBoundingClientRect();
    const inside = (outer, inner, pad = 1) =>
      inner.left >= outer.left - pad && inner.right <= outer.right + pad &&
      inner.top >= outer.top - pad && inner.bottom <= outer.bottom + pad;
    const clippedBy = [];
    let anc = el;
    while (anc) {
      if (clips(anc) && !inside(anc.getBoundingClientRect(), text)) clippedBy.push(anc.id || anc.className);
      anc = anc.parentElement;
    }
    const cx = (text.left + text.right) / 2;
    const cy = (text.top + text.bottom) / 2;
    const hit = document.elementFromPoint(cx, cy);
    const color = getComputedStyle(el).color;
    const background = bgOf(el);
    const ok = text.width > 0 && text.height > 0 &&
      inside(chip, text) && clippedBy.length === 0 &&
      hit === el &&
      color !== background;
    return {
      label,
      ok,
      textW: Math.round(text.width * 10) / 10,
      textH: Math.round(text.height * 10) / 10,
      insideChip: inside(chip, text),
      clippedBy,
      hit: hit ? (hit.id || hit.tagName) : null,
      color,
      background,
    };
  });
}

async function openLtAtmosphere(page) {
  await page.evaluate(() => {
    const tools = document.querySelector("#lighting-inner > .ew-tools");
    const summary = tools?.querySelector("summary");
    if (summary && !tools.open) summary.click();
    const tab = document.getElementById("lt-tab-atmosphere") ||
      document.querySelector('#lt-tabs [data-group="ATMOSPHERE"]');
    tab?.click();
    const rows = document.getElementById("lt-rows");
    if (rows) rows.scrollTop = 0;
  });
  await page.waitForFunction(() => document.getElementById("lt-in-fogTint")?.offsetParent != null,
    null, { polling: 100, timeout: BOOT_MS });
}

async function addBryceInsets(page, insets) {
  await page.addInitScript(({ left, right, bottom, top }) => {
    document.addEventListener("DOMContentLoaded", () => {
      const s = document.documentElement.style;
      s.setProperty("--sal", left + "px"); s.setProperty("--sar", right + "px");
      s.setProperty("--sab", bottom + "px"); s.setProperty("--sat", (top || 0) + "px");
    });
  }, insets);
}

test.describe("#16352 phone landscape-852x393", () => {
  const { width, height, insets } = WINDOWS.standalone;
  test.use({ ...uiTestOptions({ touch: true, viewport: { width, height }, deviceScaleFactor: 1 }) });

  test("atmosphere FOG WARM sits above DONE at scroll top", async ({ page }) => {
    await page.addInitScript(seedStoreInPage, brycePhone().localStorage);
    await addBryceInsets(page, insets);
    await openWorkspace(page, "lighting");
    await openLtAtmosphere(page);
    const geom = await page.evaluate(ltAtmosphereFogAboveDone);
    await page.screenshot({ path: galleryPath("16352", "after-lightingtuner-atmosphere__bryce-standalone.png") });
    expect(geom.ok, JSON.stringify(geom)).toBe(true);
    await page.locator("#lt-in-fogTint").focus();
    await expect(page.locator("#lt-in-fogTint")).toBeFocused();
    await page.locator("#lt-close").focus();
    await expect(page.locator("#lt-close")).toBeFocused();
  });

  test("camera preset and copy chips keep tap width on one line", async ({ page }) => {
    await page.addInitScript(seedStoreInPage, brycePhone().localStorage);
    await addBryceInsets(page, insets);
    await openWorkspace(page, "camtune");
    await page.evaluate(() => {
      const tools = document.querySelector("#camtune-inner > .ew-tools");
      const summary = tools?.querySelector("summary");
      if (summary && !tools.open) summary.click();
    });
    const data = await page.evaluate(camPresetChipGeometry);
    expect(data.tapPx, "--tap-paint probe in #camtune-inner").toBeGreaterThan(40);
    const closeUp = data.chips.find((c) => /close\s*up/i.test(c.label));
    const copyChip = data.chips.find((c) => /→/.test(c.label) || /from/i.test(c.label));
    const stock = data.chips.find((c) => /^stock$/i.test(c.label));
    const calm = data.chips.find((c) => /^calm$/i.test(c.label));
    expect(closeUp, "CLOSE UP preset chip").toBeTruthy();
    expect(copyChip, "copy FROM → HERE chip").toBeTruthy();
    expect(stock, "STOCK preset chip").toBeTruthy();
    expect(calm, "CALM preset chip").toBeTruthy();
    for (const c of data.chips) {
      expect(c.nowrap, c.label).toBe(true);
      expect(c.tapOk, `${c.label} painted floor >= ${data.tapPx}`).toBe(true);
      expect(c.singleLine, c.label).toBe(true);
      expect(c.inPanel, c.label).toBe(true);
    }
    const labels = await page.evaluate(camChipLabelVisibility);
    expect(labels.length, "every preset and copy chip").toBeGreaterThan(0);
    for (const row of labels) {
      expect(row.ok, JSON.stringify(row)).toBe(true);
    }
    await page.screenshot({ path: galleryPath("16352", "after-cameratuner-presets__bryce-standalone.png") });
  });
});

async function enablePortraitRace(page) {
  await page.addInitScript(() => { try { localStorage.setItem("apex26.portraitOk", "1"); } catch (_) { /* harness */ } });
}

test.describe("#16352 phone portrait-393x852", () => {
  const { width, height, insets } = WINDOWS.portrait;
  test.use({ ...uiTestOptions({ touch: true, viewport: { width, height }, deviceScaleFactor: 1 }) });

  test("atmosphere FOG WARM sits above DONE at scroll top", async ({ page }) => {
    await page.addInitScript(seedStoreInPage, brycePhone().localStorage);
    await enablePortraitRace(page);
    await addBryceInsets(page, insets);
    await openWorkspace(page, "lighting");
    await openLtAtmosphere(page);
    const geom = await page.evaluate(ltAtmosphereFogAboveDone);
    await page.screenshot({ path: galleryPath("16352", "after-lightingtuner-atmosphere__bryce-portrait.png") });
    expect(geom.ok, JSON.stringify(geom)).toBe(true);
    await page.locator("#lt-in-fogTint").focus();
    await expect(page.locator("#lt-in-fogTint")).toBeFocused();
    await page.locator("#lt-close").focus();
    await expect(page.locator("#lt-close")).toBeFocused();
  });

  test("camera preset and copy chips keep tap width on one line", async ({ page }) => {
    await page.addInitScript(seedStoreInPage, brycePhone().localStorage);
    await enablePortraitRace(page);
    await addBryceInsets(page, insets);
    await openWorkspace(page, "camtune");
    await page.evaluate(() => {
      const tools = document.querySelector("#camtune-inner > .ew-tools");
      const summary = tools?.querySelector("summary");
      if (summary && !tools.open) summary.click();
    });
    const data = await page.evaluate(camPresetChipGeometry);
    expect(data.tapPx, "--tap-paint probe in #camtune-inner").toBeGreaterThan(40);
    const closeUp = data.chips.find((c) => /close\s*up/i.test(c.label));
    const copyChip = data.chips.find((c) => /→/.test(c.label) || /from/i.test(c.label));
    const stock = data.chips.find((c) => /^stock$/i.test(c.label));
    const calm = data.chips.find((c) => /^calm$/i.test(c.label));
    expect(closeUp, "CLOSE UP preset chip").toBeTruthy();
    expect(copyChip, "copy FROM → HERE chip").toBeTruthy();
    expect(stock, "STOCK preset chip").toBeTruthy();
    expect(calm, "CALM preset chip").toBeTruthy();
    for (const c of data.chips) {
      expect(c.nowrap, c.label).toBe(true);
      expect(c.tapOk, `${c.label} painted floor >= ${data.tapPx}`).toBe(true);
      expect(c.singleLine, c.label).toBe(true);
      expect(c.inPanel, c.label).toBe(true);
    }
    const labels = await page.evaluate(camChipLabelVisibility);
    expect(labels.length, "every preset and copy chip").toBeGreaterThan(0);
    for (const row of labels) {
      expect(row.ok, JSON.stringify(row)).toBe(true);
    }
    await page.screenshot({ path: galleryPath("16352", "after-cameratuner-presets__bryce-portrait.png") });
  });
});
