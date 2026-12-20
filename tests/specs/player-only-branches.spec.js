// @ts-check
// Harness seam #13168 (test-audit T1): prove player-only blur-pause branches under Chromium.
import { test, expect, BOOT_MS, bootApex, waitApex } from "../helpers/fixtures.js";
import { asPlayer } from "../helpers/player-browser.mjs";

const LANDSCAPE = { width: 844, height: 390 };

test.describe("player-only branches", () => {
  test.use({ viewport: LANDSCAPE });

  async function bootPlayerRace(page) {
    await bootApex(page, {
      pre: async (p) => {
        await asPlayer(p);
        await p.emulateMedia({ reducedMotion: "reduce" });
      },
    });
    await page.evaluate(() => {
      window.__apex.headless(true);
      window.Log.clear();
    });
    await page.evaluate(() => window.__apex.race("bahrain"));
    await waitApex(page, () => window.__apex.info().track != null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => window.__apex.go());
    await expect(page.locator("#loading")).toBeHidden({ timeout: BOOT_MS });
    await waitApex(page, () => window.__apex.info().state === "race", { polling: 100, timeout: BOOT_MS });
  }

  /**
   * platform-session blur pause needs focus lost and a 250 ms settle. Resolve only once that settle has run:
   * a 250 ms timer armed after the blur listener's own fires after it (timers keep arm order), so the pause
   * decision is made before any assertion, however loaded the runner (#14084: a 1 s expect raced the settle).
   */
  async function blurWithoutFocus(page) {
    await page.evaluate(() => new Promise((resolve) => {
      Object.defineProperty(document, "hasFocus", { configurable: true, value: () => false });
      window.dispatchEvent(new Event("blur"));
      setTimeout(resolve, 250);
    }));
  }

  test("solo race: window blur opens pause (why=blur via __apex)", async ({ page }) => {
    await bootPlayerRace(page);
    await blurWithoutFocus(page);
    await expect(page.locator("#pausemenu")).toBeVisible({ timeout: 1000 });
    const why = await page.evaluate(() => {
      const row = window.__apex.logs({ ns: "game" }).find((r) => /Race paused/.test(r.msg));
      const m = row && row.msg.match(/why=(\S+)/);
      return m && m[1];
    });
    expect(why).toBe("blur");
  });

  test("VS FRIEND loopback race: window blur does not pause", async ({ page }) => {
    await bootPlayerRace(page);
    const session = await page.evaluate(() => window.__apex.netLoopback({ nowMs: 1000, latencyMs: 0, interpDelayMs: 0 }));
    expect(session.ok).toBe(true);
    expect(await page.evaluate(() => window.__apex.net().active)).toBe(true);
    await blurWithoutFocus(page);
    expect(await page.evaluate(() => document.getElementById("pausemenu").hidden)).toBe(true);
    expect(await page.evaluate(() => window.__apex.logs({ ns: "game" }).some((r) => /Race paused/.test(r.msg)))).toBe(false);
  });
});