// #16518: the Telemetry Detective's result card, with its chart panel in it, on Bryce's phone. Two real runs (the
// autopilot law, stepped headless) bring up the comparison card; then a player's taps pick a cause, THIS CORNER and
// RETRY. Before the fix the card ran to y = 605 on a 393 px screen with no scroll. The scoring is pinned in
// tests/unit/drill-telemetry{,-vm}.test.mjs.
import { test, expect, bootApex, BOOT_MS } from "../helpers/fixtures.js";

const PHONES = [
  { name: "852x393", viewport: { width: 852, height: 393 }, insets: { top: 0, right: 59, bottom: 21, left: 59 } },
  { name: "393x852", viewport: { width: 393, height: 852 }, insets: { top: 59, right: 0, bottom: 34, left: 0 } },
];

/** One clean run to its result card. `late` seconds off the pedals first, so the run loses time to the reference. */
async function runToCard(page, late) {
  await page.evaluate((s) => {
    const a = window.__apex;
    a.headless(true);
    if (s) a.act({ steer: 0, throttle: false, brake: false }, 1 / 60, s * 60);
  }, late);
  for (let i = 0; i < 9 && !(await page.locator("#drill-card").count()); i++) {
    const r = await page.evaluate(() => window.__apex.rollout({ policy: "autopilot", laps: 1, seconds: 10 }));
    expect(r && r.ok !== false, "rollout refused: " + JSON.stringify(r)).toBe(true);
  }
  await page.evaluate(() => { window.__apex.headless(false); });   // the chart panel goes in on a drawn frame
  await expect(page.locator("#drill-card")).toBeVisible();
}

/** Every button on the card, scrolled to as a player would: its box, and whether a tap at its middle reaches it. */
const reach = (page) => page.evaluate(() => [...document.querySelectorAll("#drill-card button")].map((b) => {
  b.scrollIntoView({ block: "nearest" });
  const r = b.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return { id: b.id, hit: hit === b, height: r.height, onScreen: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth };
}));

/** The phone's own insets, through the tokens' override (headless reports env(safe-area-inset-*) as 0), then the drill. */
async function launchDrill(page, id, insets) {
  await page.addInitScript((v) => {
    addEventListener("DOMContentLoaded", () => {
      for (const [k, px] of Object.entries(v)) document.documentElement.style.setProperty("--safe-area-inset-" + k, px + "px");
    });
  }, insets);
  await bootApex(page);
  const launched = await page.evaluate((d) => window.__apex.drillLaunch(d), id);
  expect(launched.ok, JSON.stringify(launched)).toBe(true);
  await page.waitForFunction(() => { const d = window.__apex.drillState(); return d.state === "race" && !d.staging; }, null, { polling: 100, timeout: BOOT_MS });
}
async function bindAutopilot(page) {
  await page.evaluate(() => { LazyBundles.live().ensurePerfRig(); });
  await expect.poll(() => page.evaluate(() => typeof SoakRun !== "undefined" && !!SoakRun.policy("autopilot", { laps: 1 })),
    { message: "the autopilot law (SoakRun) never bound", timeout: BOOT_MS }).toBe(true);
}

for (const phone of PHONES) test.describe(`Telemetry Detective result card at ${phone.name}`, () => {
  test.use({ viewport: phone.viewport, hasTouch: true });

  test("every button can be reached: pick a cause, THIS CORNER, RETRY", async ({ page }) => {
    test.setTimeout(BOOT_MS + 150000);
    await launchDrill(page, "telemetry", phone.insets);
    if (phone.viewport.height > phone.viewport.width) await page.locator("#rotate-race").tap();   // RACE IN PORTRAIT
    await bindAutopilot(page);

    await runToCard(page, 0);   // the reference
    await expect(page.locator("#drill-card-verdict")).toHaveText(/^Reference recorded/);
    await page.locator("#drill-card-retry").tap();
    await expect(page.locator("#drill-card")).toHaveCount(0);
    await runToCard(page, 1.5);
    await expect(page.locator("#learn-telemetry-scrub canvas")).toBeVisible();

    const box = await page.evaluate(() => {
      const c = document.getElementById("drill-card").getBoundingClientRect(), b = document.getElementById("drill-card-body") || document.getElementById("drill-card");
      const pick = document.getElementById("learn-telemetry-pick").getBoundingClientRect().bottom;
      const over = ["drill-card-retry", "drill-card-back"].map((id) => document.getElementById(id).getBoundingClientRect().bottom);
      return { top: Math.round(c.top), left: Math.round(c.left), right: Math.round(c.right), bottom: Math.round(c.bottom), buttons: Math.round(Math.max(...over)), wide: b.scrollWidth - b.clientWidth,
        below: Math.round(pick - b.getBoundingClientRect().bottom) };
    });
    expect(box.top).toBeGreaterThanOrEqual(phone.insets.top);
    expect(box.left).toBeGreaterThanOrEqual(phone.insets.left);
    expect(box.right).toBeLessThanOrEqual(phone.viewport.width - phone.insets.right);
    expect(box.bottom, "the card ends inside the safe area").toBeLessThanOrEqual(phone.viewport.height - phone.insets.bottom);
    expect(box.buttons, "RETRY and BACK TO LESSON show without a scroll").toBeLessThanOrEqual(box.bottom);
    expect(box.wide, "nothing in the card is cut off sideways").toBeLessThanOrEqual(0);

    if (phone.viewport.width > phone.viewport.height) expect(box.below, "the cause chips and THIS CORNER show without a scroll").toBeLessThanOrEqual(0);

    const buttons = await reach(page);
    expect(buttons.map((b) => b.id)).toEqual(["learn-telemetry-brake", "learn-telemetry-speed", "learn-telemetry-throttle",
      "learn-telemetry-pick", "drill-card-retry", "drill-card-back"]);
    for (const b of buttons) {
      expect(b, b.id).toMatchObject({ hit: true, onScreen: true });
      expect(b.height, b.id).toBeGreaterThanOrEqual(44);
    }

    const verdict = page.locator("#drill-card-verdict");
    await expect(verdict).toHaveText(/^You lost/);
    await page.locator("#learn-telemetry-speed").tap();
    await expect(page.locator("#learn-telemetry-speed")).toHaveAttribute("aria-pressed", "true");
    await page.locator("#learn-telemetry-pick").tap();
    await expect(verdict, "THIS CORNER answers").toHaveText(/^(Right corner|Not there)/);
    await expect(verdict).toBeInViewport();
    await page.locator("#drill-card-retry").tap();
    await expect(page.locator("#drill-card")).toHaveCount(0);
  });
});

// #16644: the result card was see-through over the guide card, which stays up behind it, so two texts printed at once.
test.describe("a result card over its guide card at 852x393", () => {
  test.use({ viewport: PHONES[0].viewport, hasTouch: true });

  /** What is painted where the two cards overlap: the guide is up, the result card is above it and its ground is solid. */
  const cover = (page, guide) => page.evaluate((id) => {
    const card = document.getElementById("drill-card"), g = document.getElementById(id);
    const a = card.getBoundingClientRect(), b = g.getBoundingClientRect(), css = getComputedStyle(card);
    const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    c.fillStyle = css.backgroundColor; c.fillRect(0, 0, 1, 1);
    return { overlap: Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top),
      above: !!(g.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING) && +css.zIndex >= +getComputedStyle(g).zIndex,
      alpha: c.getImageData(0, 0, 1, 1).data[3], opacity: css.opacity };
  }, guide);

  test("Aero: no instruction text shows through, and no message covers the card until it closes", async ({ page }) => {
    test.setTimeout(BOOT_MS + 150000);
    await launchDrill(page, "aero", PHONES[0].insets);
    await bindAutopilot(page);
    await runToCard(page, 0);
    await expect(page.locator("#learn-aero-guide")).toBeVisible();   // it comes back on a drawn frame
    expect(await cover(page, "learn-aero-guide")).toEqual({ overlap: true, above: true, alpha: 255, opacity: "1" });

    // #16657: #announce (z 15) painted over the card (z 12). Here it is as its painter leaves it
    // (js/race/announce-banner.js), read in the same task, before a tick can take it down.
    const message = () => page.evaluate(() => {
      const card = document.getElementById("drill-card")?.getBoundingClientRect(), el = document.getElementById("announce");
      document.getElementById("announce-text").textContent = "FULL THROTTLE EARLIER NEXT TIME, THEN HOLD IT TO THE LINE";
      el.hidden = false;
      const r = el.getBoundingClientRect();
      return { painted: r.width > 0 && getComputedStyle(el).visibility === "visible",
        over: !!card && r.width > 0 && r.left < card.right && r.right > card.left && r.top < card.bottom && r.bottom > card.top };
    });
    expect(await message(), "its box is kept, over the card, and unpainted").toEqual({ painted: false, over: true });
    await page.locator("#drill-card-retry").tap();
    await expect(page.locator("#drill-card")).toHaveCount(0);
    await expect.poll(async () => (await message()).painted, { timeout: BOOT_MS }).toBe(true);
  });

  test("Racing Lines: no instruction text shows through, and its question can still be answered", async ({ page }) => {
    test.setTimeout(BOOT_MS + 150000);
    await launchDrill(page, "lines", PHONES[0].insets);
    await bindAutopilot(page);
    await runToCard(page, 0);
    await expect(page.locator("#learn-lines-guide")).toBeVisible();   // it comes back on a drawn frame
    expect(await cover(page, "learn-lines-guide")).toEqual({ overlap: true, above: true, alpha: 255, opacity: "1" });

    // Gate times far under any real run's, so the autopilot's own run cannot win. Three counted apexes bring the question up; the scoring is pinned in tests/unit/drill-lines-vm.test.mjs.
    await page.evaluate(() => ["early", "geometric", "late"].forEach((variant, i) =>
      LinesDrill.score({}, { clean: true }, { variant, gateS: 5 - i / 2, miss: 0.3 })));
    const late = page.locator("#learn-lines-ask-late");
    await expect(late).toBeVisible();
    await late.tap();
    await expect(late).toBeHidden();
    await expect(page.locator("#drill-card-verdict")).toHaveText(/^Right: LATE/);
  });
});

/** #16682: LEARN scrolled on past its last door into a band two tap heights tall, kept for a BACK button that has its own row. */
async function expectLearnEndsOnItsLastDoor(page) {
  await page.locator("#mb-learn").tap();
  await expect(page.locator("#learn-close")).toBeVisible();
  for (const { name, viewport, insets } of PHONES) {
    await page.setViewportSize(viewport);
    await page.evaluate((v) => { for (const [k, px] of Object.entries(v)) document.documentElement.style.setProperty("--safe-area-inset-" + k, px + "px"); }, insets);
    const end = () => page.evaluate(() => {
      const list = document.querySelector("#learn .sheet-body"), door = [...list.querySelectorAll("button")].at(-1);
      list.scrollTop = list.scrollHeight;
      const l = list.getBoundingClientRect(), d = door.getBoundingClientRect(), back = document.getElementById("learn-close").getBoundingClientRect();
      const at = (y) => door.contains(document.elementFromPoint(d.x + d.width / 2, y));
      return { scrolls: list.scrollTop > 0, whole: d.height > 0 && d.top >= l.top && d.bottom <= l.bottom + 0.5,
        tappable: at(d.top + 3) && at(d.top + d.height / 2) && at(d.bottom - 3),
        clearOfBack: d.bottom <= back.top || d.top >= back.bottom, aboveBack: d.bottom <= back.top, band: l.bottom - d.bottom };
    });
    // BACK is under the list upright and in the heading row sideways. Polled: the sheet settles on the resize's own frames.
    await expect.poll(end, { message: name }).toMatchObject({ scrolls: true, whole: true, tappable: true, clearOfBack: true, aboveBack: viewport.height > viewport.width });
    expect((await end()).band, name + ": blank space under the last door").toBeLessThan(24);
  }
  await page.evaluate(() => { for (const k of ["top", "right", "bottom", "left"]) document.documentElement.style.removeProperty("--safe-area-inset-" + k); });
  await page.setViewportSize(PHONES[0].viewport);
  await page.locator("#learn-close").tap();
  await expect(page.locator("#learn")).toBeHidden();
}

/** #16682: the upright and desktop pause cards are a two-column grid, where a hidden RESTART left half the row empty. */
async function expectSettingsFillsTheRow(page) {
  const doors = (hidden) => page.evaluate((h) => {
    document.getElementById("pm-restart").hidden = h;
    SheetShape.reclassify();
    const box = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, width: r.width }; };
    return { resume: box("pm-resume"), restart: box("pm-restart"), settings: box("pm-settings") };
  }, hidden);
  for (const viewport of [PHONES[1].viewport, { width: 1728, height: 1117 }]) {
    await page.setViewportSize(viewport);
    if (viewport.height > viewport.width) await page.locator("#rotate-race").tap();   // RACE IN PORTRAIT: the pause was the player's, so its card comes back
    await expect(page.locator("#pm-resume")).toBeVisible();
    const at = `${viewport.width}x${viewport.height}: `;
    // Polled: the sheet settles on the resize's own frames.
    await expect.poll(async () => {
      const { resume, restart, settings } = await doors(false);
      return Math.max(...[restart.top - settings.top, restart.width - settings.width, restart.left - resume.left, settings.right - resume.right].map(Math.abs));
    }, { message: at + "RESTART and SETTINGS share the row in equal halves" }).toBeLessThan(1);
    const { resume, restart, settings } = await doors(true);
    expect(restart.width, at + "RESTART is hidden").toBe(0);
    expect(Math.abs(settings.left - resume.left), at + "SETTINGS starts where RESUME does").toBeLessThan(1);
    expect(Math.abs(settings.width - resume.width), at + "SETTINGS fills the row").toBeLessThan(1);
  }
}

// #16657: RESTART hides once a championship round is over (tests/unit/race-flow-fixes-vm.test.mjs pins when) and left its cell empty.
test.describe("the phone pause card's door row at 852x393", () => {
  test.use({ viewport: PHONES[0].viewport, hasTouch: true });

  test("no empty cell without RESTART in the default, SIDE RIGHT and WIDE layouts, nor in the two columns at 393x852 and 1728x1117; no blank band ends LEARN", async ({ page }) => {
    test.setTimeout(BOOT_MS + 90000);
    await bootApex(page);
    // One boot for the three: a sixth test() here would move this spec out of ci-gate-selection's over-budget fixture.
    await expectLearnEndsOnItsLastDoor(page);
    await page.evaluate(() => window.__apex.race("monza", null, null, { grid: "tier" }));
    await page.evaluate(() => { window.__apex.park(0.1); document.getElementById("pausebtn").click(); });
    await expect(page.locator("#pm-resume")).toBeVisible();
    const row = (layout, side, hidden) => page.evaluate(([l, s, h]) => {
      const de = document.documentElement.dataset, $ = (id) => document.getElementById(id);
      if (l) de.pauseLayout = l; else delete de.pauseLayout;
      if (s) de.pauseSide = s; else delete de.pauseSide;
      $("pm-restart").hidden = h;
      SheetShape.reclassify();
      const body = $("pm-restart").parentElement, css = getComputedStyle(body), z = body.currentCSSZoom || 1, b = body.getBoundingClientRect();
      const y = $("pm-settings").getBoundingClientRect(), mid = y.top + y.height / 2;
      const cells = [...body.children].filter((c) => { const r = c.getBoundingClientRect(); return r.width && r.top < mid && r.bottom > mid; })
        .map((c) => ({ id: c.id, r: c.getBoundingClientRect() })).sort((p, q) => p.r.left - q.r.left);
      // The client box: a desktop-style browser keeps a 15px scrollbar gutter (.sheet-body, css/components.css) that is no cell.
      const left = b.left + body.clientLeft * z;
      const edges = [left + parseFloat(css.paddingLeft) * z, ...cells.flatMap((c) => [c.r.left, c.r.right]), left + (body.clientWidth - parseFloat(css.paddingRight)) * z];
      const holes = []; for (let i = 0; i < edges.length; i += 2) holes.push(edges[i + 1] - edges[i]);
      return { ids: cells.map((c) => c.id), hole: Math.max(...holes), gap: (parseFloat(css.columnGap) || 0) * z };
    }, [layout, side, hidden]);
    for (const [layout, side, full] of [["", "", ["pm-race-context", "pm-restart", "pm-settings"]],
      ["", "right", ["pm-settings", "pm-restart", "pm-race-context"]], ["wide", "", ["pm-resume", "pm-restart", "pm-settings", "pm-quit"]]]) {
      for (const hidden of [false, true]) {
        const tag = `${layout || "grid"} ${side || "left"} RESTART ${hidden ? "hidden" : "shown"}`, r = await row(layout, side, hidden);
        expect(r.ids, tag).toEqual(hidden ? full.filter((id) => id !== "pm-restart") : full);
        expect(r.hole, tag + ": the widest space in the row is the grid's own gap").toBeLessThanOrEqual(r.gap + 2);
      }
    }
    await row("", "", false);
    await expectSettingsFillsTheRow(page);
  });
});
