// LEARN's THUMB DRILL (js/learn-drills/thumb-drill.js, #6927): LEARN › VEGAS THUMB DRILL stages a Las Vegas Time
// Trial, the cue card shows the corner's script, a lap closes on a summary card, RETRY LAP puts the world back, and
// quitting restores the session the player had. The scoring itself is pinned in tests/unit/thumb-drill.test.mjs.
import { test, expect, BOOT_MS } from "../helpers/fixtures.js";

async function boot(page) {
  await page.goto("/");
  await page.waitForFunction(() => window.__apex && window.__apex.race, null, { polling: 100, timeout: BOOT_MS });
}

test("Vegas Thumb Drill: start from LEARN, cue, lap summary, RETRY LAP, and the session restored on quit", async ({ page }) => {
  test.setTimeout(BOOT_MS + 120000);
  await boot(page);
  const before = await page.evaluate(() => ({ session: window.__apex.info().session, flow: window.__apex.info().flow }));
  await page.locator("#mb-learn").click();
  await page.locator("#learn-open-thumbs-drive").click();
  await page.waitForFunction(() => {
    const i = window.__apex.info();
    return i.state === "race" && i.track === "vegas" && !i.warming;
  }, null, { polling: 100, timeout: BOOT_MS });
  expect(await page.evaluate(() => window.__apex.info().session)).toBe("tt");

  // The cue card names a corner from the trainer's script.
  const cue = page.locator("#thumb-drill");
  await expect(cue).toBeVisible();
  await expect(cue.locator("strong")).toHaveText(/\S/);
  await page.waitForFunction(() => ThumbDrill.state() && ThumbDrill.state().marked, null, { polling: 100, timeout: 20000 });

  // Through T17 and over the line: hold GAS and the LEFT arrow, the corner's own script (flat, ◀). Render off: on a
  // software-GL box the rendered race runs near a tenth of real time (measured 2026-11-26, ~4 m of arc a second).
  // The first crossing only ends the run-up, which is no lap (#14486 R3); the second closes a lap begun at the line.
  // The hop to half distance between them is seen as a teleport, so the run-up's open windows are dropped.
  await page.evaluate(() => { window.__apex.headless(true); window.__apex.jump(0.978, 45, 0); });
  await page.keyboard.down("ArrowUp");
  await page.keyboard.down("ArrowLeft");
  await expect.poll(() => page.evaluate(() => window.__apex.physState().s), { intervals: [50], timeout: 60000 }).toBeLessThan(1000);
  const card = page.locator("#thumb-drill-lap");
  await expect(card).toBeHidden();
  const hopT = await page.evaluate(() => { window.__apex.jump(0.5, 45, 0); return window.__apex.obs().raceT; });
  await expect.poll(() => page.evaluate(() => window.__apex.obs().raceT), { intervals: [50], timeout: 60000 }).toBeGreaterThan(hopT + 0.6);
  await page.evaluate(() => { window.__apex.jump(0.978, 45, 0); });
  await expect(card).toBeVisible({ timeout: 60000 });
  await page.keyboard.up("ArrowLeft");
  await page.keyboard.up("ArrowUp");
  await expect(card.locator("strong")).toHaveText(/^LAP THUMBS \d+% · \d+\/17 corners · best \d+%/);
  await expect(card.locator("#td-corners span").first()).toHaveText(/^T17 \d+%$/);
  // The bests ride the trainer's store in their own field, beside the off-track corner bests.
  const best = await page.evaluate(() => ThumbTrainer.readBest().track || {});
  expect(typeof best.lap).toBe("number");

  // RETRY LAP: the coach restores the checkpoint at the line, the card goes, the cue carries on.
  await page.locator("#td-retry").click();
  await expect(card).toBeHidden();
  await expect(cue).toBeVisible();

  // Quit: the drill restores the player's own session and flow, and leaves nothing on screen.
  await page.locator("#pausebtn").click();
  await page.locator("#pm-quit").click();
  await page.waitForFunction(() => PauseOpts.armAge() >= PauseOpts.ARM_MIN_MS, null, { polling: 100, timeout: 5000 });
  await page.locator("#pm-quit").click();
  await page.waitForFunction(() => window.__apex.info().state === "menu", null, { polling: 100, timeout: 20000 });
  await page.waitForFunction(() => ThumbDrill.state() === null, null, { polling: 100, timeout: 5000 });
  await expect(page.locator("#thumb-drill")).toHaveCount(0);
  const after = await page.evaluate(() => ({ session: window.__apex.info().session, flow: window.__apex.info().flow }));
  expect(after).toEqual(before);
});

// #14513: the Telemetry and Rain drills' live RETRY on Bryce's phone (852x393, touch): it takes the tap, at 44 px or
// more, and neither it nor its card sits on a driving control.
test.describe("LEARN drill live RETRY on a phone", () => {
  test.use({ viewport: { width: 852, height: 393 }, hasTouch: true });

  for (const id of ["telemetry", "rain"]) test(`${id}: RETRY takes a tap and covers no touch control`, async ({ page }) => {
    test.setTimeout(BOOT_MS + 120000);
    await boot(page);
    const launched = await page.evaluate((drill) => window.__apex.drillLaunch(drill), id);
    expect(launched.ok, JSON.stringify(launched)).toBe(true);
    await page.waitForFunction(() => { const d = window.__apex.drillState(); return d.state === "race" && !d.staging; }, null, { polling: 100, timeout: BOOT_MS });
    const retry = page.locator(`#learn-${id}-retry`);
    await expect(retry).toBeVisible({ timeout: 30000 });
    const seen = await page.evaluate((drill) => {
      const button = document.getElementById(`learn-${drill}-retry`), r = button.getBoundingClientRect();
      const card = document.getElementById(`learn-${drill}-guide`).getBoundingClientRect();
      const controls = [...document.querySelectorAll(".touchbtn, #pausebtn")].filter((b) => b.checkVisibility({ visibilityProperty: true }));
      const over = controls.filter((b) => { const c = b.getBoundingClientRect();
        return c.width > 0 && c.height > 0 && c.left < card.right && c.right > card.left && c.top < card.bottom && c.bottom > card.top; });
      button.addEventListener("click", () => { button.dataset.tapped = "1"; });
      return { hit: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === button, height: r.height,
        controls: controls.length, over: over.map((b) => b.id || b.className) };
    }, id);
    expect(seen.height).toBeGreaterThanOrEqual(44);
    expect(seen.hit).toBe(true);
    expect(seen.controls, "the touch controls are on screen").toBeGreaterThan(2);
    expect(seen.over).toEqual([]);
    await retry.tap();
    await expect(retry).toHaveAttribute("data-tapped", "1");
  });
});
