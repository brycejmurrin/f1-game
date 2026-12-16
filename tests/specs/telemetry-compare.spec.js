// @ts-check
// Data hub TELEMETRY — multi-lane comparison + cross-session (race vs quali).
// Drives the real telemetry UI with a stubbed F1API (the live endpoints are
// network-blocked), a small circular GPS lap per driver so the map + dots draw.
import { test, expect } from "@playwright/test";
import { createRequire } from "node:module";
import { collectPageErrors } from "../helpers/fixtures.js";

const { LAZY_DATA } = createRequire(import.meta.url)("../../tools/manifest.cjs");

async function dataReady(page) {
  const scriptErrors = [];
  const onPageError = error => scriptErrors.push(error.message);
  page.on("pageerror", onPageError);
  await page.goto("/version.json");
  await page.setContent('<dialog id="datahub" class="screen" hidden></dialog>');
  await page.evaluate(() => { window.Teams = { LIST: [] }; });
  // Standalone fixtures supply the app's core dependencies first: Log for
  // requests/open, M4 for telemetry-model's eval-time clamp binding, and Dom
  // for hub.js's eval-time element binding.
  await page.addScriptTag({ url: "/js/core/log.js" });
  await page.addScriptTag({ url: "/js/core/mat4.js" });
  // hub.js binds Dom.el at evaluation time, just as the app does.
  await page.addScriptTag({ url: "/js/ui/dom.js" });
  await page.addScriptTag({ url: "/js/ui/modal.js" });
  await page.evaluate(() => { TopModal.wire(document.getElementById("datahub")); });
  // hub.js and schedule.js call I18n.t / I18n.date at render and init time.
  await page.addScriptTag({ url: "/js/core/i18n.js" });
  // The app loads TrackMaps eagerly for the telemetry map's shared markers.
  await page.addScriptTag({ url: "/js/ui/track-maps.js" });
  // The manifest's LAZY_DATA in order — every tab module, then the hub, which
  // calls each Data*.create() at evaluation time (tools/manifest.cjs LAZY_DATA_EDGES).
  for (const file of LAZY_DATA) await page.addScriptTag({ url: "/" + file });
  page.off("pageerror", onPageError);
  expect(scriptErrors, "standalone data scripts initialize without errors").toEqual([]);
  expect(await page.evaluate(() => typeof F1API !== "undefined" && typeof DataHub !== "undefined")).toBe(true);
}

// A circular lap: N drivers each get GPS + car data so map dots and delta draw.
// Different lap durations per driver so deltas are non-trivial.
async function stubApi(page) {
  await page.evaluate(() => {
    const SESSIONS = [
      { sessionKey: 9997, meetingKey: 1234, year: 2026, name: "Qualifying", type: "Qualifying", circuit: "Montreal", country: "Canada" },
      { sessionKey: 9999, meetingKey: 1234, year: 2026, name: "Race", type: "Race", circuit: "Montreal", country: "Canada" }
    ];
    const DRIVERS = [
      { num: 1,  code: "NOR", name: "Lando Norris",   color: "FF8000", team: "McLaren" },
      { num: 63, code: "RUS", name: "George Russell", color: "27F4D2", team: "Mercedes" },
      { num: 16, code: "LEC", name: "Charles Leclerc", color: "E8002D", team: "Ferrari" },
      { num: 44, code: "HAM", name: "Lewis Hamilton",  color: "E8002D", team: "Ferrari" },
      { num: 81, code: "PIA", name: "Oscar Piastri",   color: "FF8000", team: "McLaren" },
      { num: 12, code: "ANT", name: "Kimi Antonelli",  color: "27F4D2", team: "Mercedes" },
      { num: 14, code: "ALO", name: "Fernando Alonso", color: "229971", team: "Aston Martin" }
    ];
    function lap(dur) {
      const car = [], loc = [], t0 = 1e12;
      for (let i = 0; i * 0.1 <= dur; i++) {
        const t = i * 0.1, a = (t / dur) * 2 * Math.PI;
        car.push({ t, date: t0 + t * 1000, speed: 200 + 40 * Math.sin(a), throttle: 80, brake: 0, gear: 6, rpm: 11000, drs: 8 });
      }
      for (let i = 0; i * 0.27 <= dur; i++) {
        const t = i * 0.27, a = (t / dur) * 2 * Math.PI;
        loc.push({ x: 3000 + 1600 * Math.cos(a), y: 4000 + 1400 * Math.sin(a), date: t0 + t * 1000 });
      }
      return { car, loc };
    }
    F1API.schedule = () => Promise.resolve([]);
    F1API.driverStandings = () => Promise.resolve([]);
    F1API.constructorStandings = () => Promise.resolve([]);
    F1API.sessionResult = () => Promise.resolve([]);
    F1API.latestSession = () => Promise.resolve(SESSIONS[1]);   // default to Race
    F1API.meetings = () => Promise.resolve([{ meetingKey: 1234, name: "Canadian GP", year: 2026 }]);
    F1API.sessionsForMeeting = () => Promise.resolve(SESSIONS);
    F1API.sessionDrivers = () => Promise.resolve(DRIVERS.slice());
    // duration keyed off driver so laps differ; race (9999) a touch slower than quali
    const base = { 1: 75.1, 63: 75.6, 16: 76.0, 44: 76.4, 81: 76.6, 12: 76.8, 14: 77.2 };
    const duration = (sk, num) => base[num] + (sk === 9999 ? 0.8 : 0);
    F1API.fastestLap = (sk, num) => {
      const dur = duration(sk, num);
      return Promise.resolve({ lapNumber: 44, lapDuration: dur, s1: dur * 0.3, s2: dur * 0.4, s3: dur * 0.3,
        dateStart: new Date(1e12).toISOString() });
    };
    F1API.carData = (sk, num) => Promise.resolve(lap(duration(sk, num)).car);
    F1API.locationData = (sk, num) => Promise.resolve(lap(duration(sk, num)).loc);
    F1API.stints = () => Promise.resolve([]);
    F1API.pits = () => Promise.resolve([]);
    F1API.request = () => Promise.resolve([]); // Optional context stays offline in this fixture.
  });
}

async function openTelemetry(page) {
  await stubApi(page);
  await page.evaluate(() => { DataHub.init(document.getElementById("datahub")); DataHub.open(); });
  await page.locator(".dh-tab").filter({ hasText: "TELEMETRY" }).click();
  await expect(page.locator(".dh-dchip").first()).toBeVisible();
}

test("more drivers: three lanes load, each with its own colour and map dot", async ({ page }) => {
  await dataReady(page);
  await openTelemetry(page);

  // pick three drivers
  for (const c of ["NOR", "RUS", "LEC"]) await page.locator(".dh-dchip", { hasText: c }).click();
  await expect(page.locator(".dh-livecard .dh-row")).toHaveCount(3);   // three lanes in the tray
  await page.locator(".dh-livebtn", { hasText: "COMPARE 3 LAPS" }).click();

  // popup: three legend chips, three map-legend chips, and a drawn map
  await expect(page.locator(".dh-tpopup")).toBeVisible();
  await expect(page.locator(".dh-thead").nth(0)).toContainText("PRIMARY TRACE");
  await expect(page.locator(".dh-thead").nth(1)).toContainText("COMPARISON TRACE");
  await expect(page.locator(".dh-thead").nth(2)).toContainText("EXTRA TRACE");
  const chart = page.locator("canvas[aria-label^='Telemetry trace chart']");
  await expect(chart).toHaveAttribute("role", "img");
  const summary = page.locator("#dh-telem-summary");
  await page.getByText("TEXT SUMMARY", { exact: true }).click();
  await expect(summary).toContainText("Selected drivers: NOR (primary trace), RUS (comparison trace), LEC (extra trace)");
  await expect(summary).toContainText("speed 200 km/h");
  await chart.click({ position: { x: 150, y: 80 } });
  await expect(summary).not.toContainText("Time —.");
  await page.locator(".dh-trestart").click();
  await expect(summary).toContainText("Time 0:00.00.");
  await expect(page.locator(".dh-legend .dh-codechip")).toHaveCount(3);
  await expect(page.getByRole("button", { name: "Map · Drivers. Switch to Speed" })).toBeVisible();
  await expect(page.locator(".dh-maplegend .dh-legend-item")).toHaveCount(4);   // 3 lanes + driver filter hint
  await expect(page.locator(".dh-laneboard-row")).toHaveCount(3);               // per-lane board (3-6 only)
  await expect(page.locator(".dh-delta")).toBeVisible();

  // the map canvas actually rendered something
  const painted = await page.locator("canvas.dh-map").evaluate((c) => {
    const g = c.getContext("2d"); const d = g.getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return true;
    return false;
  });
  expect(painted).toBe(true);
});

test("keyboard steps on both charts and replay share one lap clock", async ({ page }) => {
  await dataReady(page);
  await openTelemetry(page);
  for (const code of ["NOR", "RUS"]) await page.locator(".dh-dchip", { hasText: code }).click();
  await page.getByRole("button", { name: "COMPARE 2 LAPS", exact: true }).click();
  const trace = page.locator("canvas[aria-label^='Telemetry trace chart']");
  const gap = page.locator("canvas.dh-delta");
  const summary = page.locator("#dh-telem-summary");
  await expect(trace).toHaveAttribute("tabindex", "0");
  await expect(gap).toHaveAttribute("tabindex", "0");
  await trace.press("ArrowRight");
  await expect(summary).toContainText("Time 0:00.10.");
  await gap.press("ArrowRight");
  await expect(summary).toContainText("Time 0:00.20.");
  await trace.press("ArrowLeft");
  await expect(summary).toContainText("Time 0:00.10.");
  await page.getByRole("button", { name: "Track Replay", exact: true }).click();
  const panel = page.locator("[data-telemetry-replay]");
  await expect(panel.locator("output")).toHaveText("0.10 s");
  await panel.getByRole("slider").press("ArrowRight");
  await expect(panel.locator("output")).toHaveText("0.11 s");
  await page.getByRole("button", { name: "Charts", exact: true }).click();
  await expect(summary).toContainText("Time 0:00.11.");
  await gap.press("Home");
  await expect(page.locator("[data-chart-time]")).toHaveText("0:00.00");
  await expect(summary).toContainText("Time 0:00.00.");
});

test("cross-session: one driver's race lap vs qualifying lap", async ({ page }) => {
  await dataReady(page);
  await openTelemetry(page);

  // default session is Race — pick Norris
  await page.locator(".dh-dchip", { hasText: "NOR" }).click();
  await expect(page.locator(".dh-livecard .dh-row")).toHaveCount(1);

  // switch the SESSION dropdown to Qualifying; the tray must SURVIVE the switch
  const sesSel = page.locator(".dh-pick-select").nth(1);
  await sesSel.selectOption({ label: "Qualifying" });
  await expect(page.locator(".dh-dchip").first()).toBeVisible();
  await expect(page.locator(".dh-livecard .dh-row")).toHaveCount(1);   // Norris@Race still there

  // pick Norris again — now from Qualifying — for a second lane
  await page.locator(".dh-dchip", { hasText: "NOR" }).click();
  const rows = page.locator(".dh-livecard .dh-row");
  await expect(rows).toHaveCount(2);
  // both lanes are NOR, disambiguated by a session badge (R / Q)
  await expect(page.locator(".dh-lane-ses")).toHaveCount(2);
  const badges = await page.locator(".dh-lane-ses").allTextContents();
  expect(badges.sort()).toEqual(["Q", "R"]);

  await page.locator(".dh-livebtn", { hasText: "COMPARE 2 LAPS" }).click();
  await expect(page.locator(".dh-tpopup")).toBeVisible();
  // title tags each NORRIS with its session; subtitle marks it cross-session
  await expect(page.locator(".dh-tpopup-title")).toContainText("Norris R");
  await expect(page.locator(".dh-tpopup-title")).toContainText("Norris Q");
  await expect(page.locator(".dh-tpopup-sub")).toContainText("cross-session");
  await expect(page.locator("canvas[aria-label^='Telemetry trace chart']")).toHaveAccessibleName(/NOR R .*NOR Q /);
  await expect(page.locator("#dh-telem-summary")).toContainText("NOR R (primary trace), NOR Q (comparison trace)");
});

test("a lane can be removed from the tray before loading", async ({ page }) => {
  await dataReady(page);
  await openTelemetry(page);
  for (const c of ["NOR", "RUS"]) await page.locator(".dh-dchip", { hasText: c }).click();
  await expect(page.locator(".dh-livecard .dh-row")).toHaveCount(2);
  await page.locator(".dh-row", { hasText: "NOR" }).locator(".dh-lane-x").click();
  await expect(page.locator(".dh-livecard .dh-row")).toHaveCount(1);
  await expect(page.locator(".dh-livecard .dh-row")).toContainText("RUS");
});

test("a seventh selection preserves the six laps and promoting the last lap updates the reference", async ({ page }) => {
  await dataReady(page);
  await openTelemetry(page);
  const codes = ["NOR", "RUS", "LEC", "HAM", "PIA", "ANT"];
  for (const code of codes) await page.locator(".dh-dchip", { hasText: code }).click();
  const extra = page.getByRole("button", { name: "Select Fernando Alonso" });
  await extra.click();
  await expect(extra).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("status").filter({ hasText: "Limit of 6 laps" })).toContainText("Fernando Alonso");
  const tray = page.locator(".dh-livecard .dh-row .dh-codechip");
  await expect(tray).toHaveText(codes);
  await page.getByRole("button", { name: "Make Kimi Antonelli R the reference" }).click();
  await expect(tray).toHaveText(["ANT", ...codes.slice(0, 5)]);
  await expect(tray.first()).toBeFocused();
  await page.getByRole("button", { name: "COMPARE 6 LAPS", exact: true }).click();
  await expect(page.locator("#dh-telem-summary")).toContainText("ANT (primary trace), NOR (comparison trace)");
});

test.describe("landscape phone comparison", () => {
  test.use({ viewport: { width: 852, height: 393 }, hasTouch: true });
  for (const count of [4, 6]) test(`${count} drivers leave the trace and replay transport in view without scrolling`, async ({ page }) => {
    await dataReady(page);
    for (const file of ["tokens", "components", "dialogs", "data"]) await page.addStyleTag({ url: `/css/${file}.css` });
    await page.evaluate(() => { Object.assign(document.body.dataset, { width: "wide", shape: "wide", density: "compact" }); });
    await openTelemetry(page);
    const selected = ["NOR", "RUS", "LEC", "HAM", "PIA", "ANT"].slice(0, count);
    for (const c of selected) await page.locator(".dh-dchip", { hasText: c }).tap();
    const codes = count === 6 ? ["NOR", "PIA", "RUS", "LEC", "HAM", "ANT"] : selected;
    if (count === 6) {
      await page.getByRole("button", { name: "Make Oscar Piastri R the comparison", exact: true }).tap();
      const tray = page.locator(".dh-livecard .dh-row .dh-codechip");
      await expect(tray).toHaveText(codes);
      await expect(tray.nth(1)).toBeFocused();
    }
    await page.getByRole("button", { name: `COMPARE ${count} LAPS`, exact: true }).tap();
    await expect(page.getByRole("combobox", { name: "Chart preset" })).toHaveValue("speed");
    const layout = page.getByRole("button", { name: "Overlay traces", exact: true });
    await expect(layout).toHaveAttribute("aria-pressed", "false");
    await expect(layout).toHaveText("Rows");
    const trace = page.locator("canvas[aria-label^='Telemetry trace chart']");
    await expect(trace).toBeInViewport({ ratio: 1 });
    await expect(trace).toHaveAccessibleName(new RegExp(codes[count - 1] + " .*extra trace"));
    await expect(page.locator(".dh-laneboard-code")).toHaveText(codes);
    for (const key of ["throttle", "brake", "rpm", "gear"]) {
      await expect(page.locator(`[data-gauge="${key}"]`)).toHaveCount(count);
    }
    await expect(page.locator("#dh-telem-summary")).toContainText(`NOR (primary trace), ${codes[1]} (comparison trace)`);
    await expect(page.locator(".dh-delta")).toBeInViewport();
    if (count === 6) {
      const lastDriver = page.locator(".dh-legend button.dh-codechip", { hasText: "ANT" });
      const preset = page.locator("[data-chart-preset]");
      const throttle = page.locator(".dh-legend button.dh-legend-item", { hasText: "THR" });
      await expect(lastDriver).toHaveAttribute("aria-pressed", "true");
      await lastDriver.tap();
      await expect(lastDriver).toHaveAttribute("aria-pressed", "false");
      const drivers = page.locator("[data-driver-filter] > button");
      const panel = page.locator("[data-driver-panel]");
      const compareLast = panel.getByRole("button", { name: "Compare NOR with ANT", exact: true });
      const restore = panel.getByRole("button", { name: "Restore", exact: true });
      const shown = page.locator('.dh-legend button.dh-codechip[aria-pressed="true"]');
      await expect(drivers).toHaveText("Drivers 5/6");
      await drivers.tap();
      await expect(panel.locator("[data-driver-vs]")).toHaveCount(5);
      await expect(restore).toBeDisabled();
      await panel.getByRole("button", { name: "Compare NOR with PIA", exact: true }).tap();
      await expect(panel).toBeHidden();
      await expect(drivers).toBeFocused();
      await expect(drivers).toHaveText("Drivers 2/6");
      await expect(layout).toHaveAttribute("aria-pressed", "true");
      await expect(shown).toHaveText(["NOR", "PIA"]);
      await drivers.tap();
      await compareLast.tap();
      await expect(shown).toHaveText(["NOR", "ANT"]);
      await expect(trace).toHaveAccessibleName(/NOR .primary trace., ANT .comparison trace./);
      await expect(page.locator(".dh-thead").nth(5)).toContainText("COMPARISON TRACE");
      await drivers.tap();
      await expect(compareLast).toHaveAttribute("aria-pressed", "true");
      await restore.tap();
      await expect(shown).toHaveText(codes.slice(0, 5));
      await expect(drivers).toHaveText("Drivers 5/6");
      await expect(layout).toHaveAttribute("aria-pressed", "false");
      await expect(lastDriver).toHaveAttribute("aria-pressed", "false");
      await expect(page.locator("[data-chart-time]")).toHaveText("0:00.00");
      await expect(throttle).toHaveAttribute("aria-pressed", "false");
      await preset.selectOption("all");
      await expect(throttle).toHaveAttribute("aria-pressed", "true");
      const traceHeight = () => trace.evaluate(canvas => canvas.getBoundingClientRect().height);
      const rowsHeight = await traceHeight();
      await layout.tap();
      await expect(layout).toHaveAttribute("aria-pressed", "true");
      await expect(layout).toHaveText("Overlay");
      await expect.poll(traceHeight).toBeLessThan(rowsHeight);
      await expect(preset).toHaveValue("all");
      await expect(lastDriver).toHaveAttribute("aria-pressed", "false");
      await layout.tap();
      await expect(layout).toHaveAttribute("aria-pressed", "false");
      await expect.poll(traceHeight).toBe(rowsHeight);
      await expect(lastDriver).toHaveAttribute("aria-pressed", "false");
      await lastDriver.tap();
      await expect(lastDriver).toHaveAttribute("aria-pressed", "true");
      await drivers.tap();
      await panel.getByRole("button", { name: "Done", exact: true }).tap();
      await expect(drivers).toBeFocused();
      await expect(panel).toBeHidden();
      await drivers.tap();
      await compareLast.tap();
      await drivers.tap();
      await panel.getByRole("button", { name: "All", exact: true }).tap();
      await expect(shown).toHaveText(codes);
      await expect(layout).toHaveAttribute("aria-pressed", "false");
      await drivers.tap();
      await expect(restore).toBeDisabled();
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
      await expect(drivers).toBeFocused();
      await expect(page.locator(".dh-tpopup")).toBeVisible();
      await throttle.tap();
      await expect(preset).toHaveValue("custom");
      await expect(throttle).toHaveAttribute("aria-pressed", "false");
    }
    await page.getByRole("button", { name: "Next sample", exact: true }).tap();
    await expect(page.locator("#dh-telem-summary")).toContainText("Time 0:00.10.");
    await page.getByRole("button", { name: "Previous sample", exact: true }).tap();
    await expect(page.locator("#dh-telem-summary")).toContainText("Time 0:00.00.");
    await page.getByRole("button", { name: "Track Replay", exact: true }).tap();
    const panel = page.locator("[data-telemetry-replay]");
    await expect(panel.locator("[data-replay-gap]")).toHaveText(codes.map((code, i) => code + (i ? " +0.00s" : " REF")));
    await expect(panel.getByRole("button", { name: "PLAY", exact: true })).toBeInViewport({ ratio: 1 });
    await expect(panel.locator("canvas")).toBeInViewport({ ratio: 1 });
    await expect(panel.getByRole("slider")).toBeInViewport({ ratio: 1 });
    const last = panel.getByRole("button", { name: count === 6 ? "Follow Kimi Antonelli" : "Follow Lewis Hamilton", exact: true });
    await last.tap();
    await expect(last).toHaveAttribute("aria-current", "true");
    await expect(panel.locator('[data-replay-gap][aria-current="true"]')).toHaveCount(1);
    await expect(panel.locator("[data-replay-gap]").first()).toHaveText("NOR REF");
    await panel.getByRole("button", { name: /^options$/i }).tap();
    const follow = panel.getByRole("combobox", { name: "Follow", exact: true });
    await expect(follow).toHaveValue(String(count - 1));
    await follow.selectOption("0");
    await expect(last).toHaveAttribute("aria-current", "false");
    await expect(panel.getByRole("button", { name: "Follow Lando Norris", exact: true })).toHaveAttribute("aria-current", "true");
    await page.getByRole("button", { name: "Close telemetry", exact: true }).tap();
    await expect(page.getByRole("button", { name: "Select Lando Norris" })).toBeFocused();
  });
});

test("mobile replay expansion preserves scrubbing, focus and parent telemetry", async ({ page }) => {
  const errors = collectPageErrors(page);
  await page.setViewportSize({width:390,height:844});
  await dataReady(page);
  for (const file of ["tokens", "components", "dialogs", "data"]) {
    await page.addStyleTag({ url: `/css/${file}.css` });
  }
  await page.evaluate(() => { document.body.dataset.width = "narrow"; document.body.dataset.shape = "tall"; });
  await openTelemetry(page);
  await page.locator('.dh-dchip',{hasText:'NOR'}).click();
  await page.getByRole('button', { name: 'LOAD FASTEST LAP', exact: true }).click();
  const views = page.getByRole("group", { name: "Telemetry view" });
  const charts = views.getByRole("button", { name: "Charts", exact: true });
  const track = views.getByRole("button", { name: "Track Replay", exact: true });
  const chart = page.locator("canvas[aria-label^='Telemetry trace chart']");
  const panel=page.locator('[data-telemetry-replay]');
  await expect(charts).toHaveAttribute("aria-pressed", "true");
  await expect(chart).toBeVisible();
  await expect(panel).toBeHidden();
  await track.click();
  await expect(track).toHaveAttribute("aria-pressed", "true");
  await expect(chart).toBeHidden();
  await expect(page.locator(".dh-tpopup[open]")).toHaveCount(1);
  await expect(panel.getByText(/track width unavailable/)).toBeVisible();
  await expect(panel.getByRole("slider")).toBeInViewport({ ratio: 1 });
  await panel.getByRole('button',{name:'EXPAND',exact:true}).click();
  await expect(page.locator('[data-replay-expanded]')).toBeVisible();
  const options = panel.getByRole("button", { name: /^options$/i });
  await expect(options).toHaveAttribute("aria-expanded", "false");
  await expect(panel.locator("[data-replay-options]")).toBeHidden();
  await options.click();
  await expect(options).toHaveAttribute("aria-expanded", "true");
  await expect(panel.getByRole('combobox',{name:'Follow',exact:true})).toBeVisible();
  await panel.getByRole('button',{name:'Zoom in on map',exact:true}).click();
  await expect(panel.getByRole('combobox',{name:'Zoom',exact:true})).toHaveValue('custom');
  await panel.getByRole('button',{name:'MOVE MAP',exact:true}).click();
  await expect(panel.getByRole('button',{name:'MOVE MAP',exact:true})).toHaveAttribute('aria-pressed','true');
  await panel.getByRole('button',{name:'MOVE MAP',exact:true}).click();
  await panel.getByRole('combobox',{name:'Telemetry',exact:true}).selectOption('gear');
  await panel.getByRole('button',{name:'RESET VIEW',exact:true}).click();
  await expect(panel.getByRole('combobox',{name:'Zoom',exact:true})).toHaveValue('140');
  await expect(panel.getByRole('combobox',{name:'Zoom',exact:true}).locator('option[value="custom"]')).toHaveAttribute('disabled','');
  await page.keyboard.press("Escape");
  await expect(options).toBeFocused();
  await expect(page.locator("[data-replay-expanded]")).toBeVisible();
  await expect(panel.locator("[data-replay-options]")).toBeHidden();
  await panel.getByRole('slider').fill('20');
  await expect(panel.locator('output')).toHaveText('20.00 s');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-replay-expanded]')).toHaveCount(0);
  await expect(panel.getByRole('button',{name:'EXPAND',exact:true})).toBeFocused();
  await panel.getByRole('button',{name:'EXPAND',exact:true}).click();
  await page.locator('[data-replay-expanded]').getByRole('button',{name:'Close replay',exact:true}).click();
  await expect(page.locator('[data-replay-expanded]')).toHaveCount(0);
  await charts.click();
  await expect(panel).toBeHidden();
  await expect(chart).toBeVisible();
  await track.click();
  await expect(panel.locator("output")).toHaveText("20.00 s");
  await charts.click();
  await page.getByTitle("Restart lap", { exact: true }).click();
  await track.click();
  await expect(panel.locator('output')).toHaveText('0.00 s');
  await page.getByRole('button',{name:'Close telemetry',exact:true}).click();
  await expect(panel).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Track Replay remains available with car timing and no location data", async ({ page }) => {
  await dataReady(page);
  await openTelemetry(page);
  await page.evaluate(() => { F1API.locationData = () => Promise.resolve([]); });
  await page.locator(".dh-dchip", { hasText: "NOR" }).click();
  await page.getByRole("button", { name: "LOAD FASTEST LAP", exact: true }).click();
  await page.getByRole("button", { name: "Track Replay", exact: true }).click();
  const replay = page.locator("[data-telemetry-replay]");
  await expect(replay.getByText(/Location data unavailable for this lap/)).toBeVisible();
  await expect(replay.locator("[data-replay-empty]")).toBeVisible();
  await expect(replay.getByRole("button", { name: "Follow Lando Norris", exact: true })).toBeDisabled();
  await expect(replay.getByText(/showing feed positions/i)).toHaveCount(0);
  await replay.getByRole("slider").fill("10");
  await expect(replay.locator("output")).toHaveText("10.00 s");
  await page.getByRole("button", { name: "Charts", exact: true }).click();
  await expect(page.locator("canvas[aria-label^='Telemetry trace chart']")).toBeVisible();
});
