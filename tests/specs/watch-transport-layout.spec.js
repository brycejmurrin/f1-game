// @ts-check
// WATCH transport on a phone in landscape (UI scaling contract gap 19, PR #5156):
// the bar is ONE row — play, prev, next, DRIVER, the seek, a ⋯ MORE chip — and the
// chip's popover holds SPEED, CAMERA, AUTO, FOLLOW LOCK, PHOTO and the EVENT
// CHAPTERS row. The closed bar stays under 35 % of the window (it was 44 % of
// 852×393 and 61 % of the 852×283 Safari window as three rows); the open popover
// sits above the bar inside the safe area; JUMP TO EVENT shares its row with the
// picker (it used to wrap onto a row of its own, 70 % of an 844×390 screen).
import { LANDSCAPE, W844 } from "../helpers/iphone15.mjs";
import { BRYCE_WINDOWS } from "../helpers/title-fit.mjs";
import { test, expect, BOOT_MS } from "../helpers/fixtures.js";

// Portrait gives the timeline its own row. Inject the safe insets after boot.
const portrait = BRYCE_WINDOWS.portrait;
const CELLS = [
  { name: "393x852-insets", width: portrait.width, height: portrait.height, sal: portrait.insets.left, sar: portrait.insets.right, sat: portrait.insets.top, sab: portrait.insets.bottom },
  { name: "590x330", width: 590, height: 330, sal: 0, sar: 0, sab: 0 },
  { name: "568x320", width: 568, height: 320, sal: 0, sar: 0, sab: 0 },
  { name: "932x430", width: 932, height: 430, sal: 0, sar: 0, sab: 0 },
  { name: "844x390", width: W844.width, height: W844.height, sal: 0, sar: 0, sab: 0 },
  { name: "A-852x393-insets", width: LANDSCAPE.width, height: LANDSCAPE.height, sal: BRYCE_WINDOWS.standalone.insets.left, sar: BRYCE_WINDOWS.standalone.insets.right, sab: BRYCE_WINDOWS.standalone.insets.bottom },
  { name: "C-852x283-insets", width: BRYCE_WINDOWS["safari-short"].width, height: BRYCE_WINDOWS["safari-short"].height, sal: BRYCE_WINDOWS["safari-short"].insets.left, sar: BRYCE_WINDOWS["safari-short"].insets.right, sab: BRYCE_WINDOWS["safari-short"].insets.bottom },
];

for (const vp of CELLS) {
  test.describe(`WATCH bar ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: true, isMobile: true });

    const upright = vp.height > vp.width;
    test("compact closed bar, all replay settings and chapter controls visible without scrolling", async ({ page }) => {
      await page.goto("/");
      await page.waitForFunction(() => window.__apex && window.__apex.race, null, { polling: 100, timeout: BOOT_MS });
      await page.addStyleTag({ content: `:root{--sal:${vp.sal}px!important;--sar:${vp.sar}px!important;--sat:${vp.sat ?? 0}px!important;--sab:${vp.sab}px!important}` });
      await page.evaluate(() => {
        window.__apex.headless(true);
        document.querySelectorAll("#overlay, body > .screen").forEach(el => el.setAttribute("hidden", ""));
        document.body.dataset.spectator = "watch";
        // Feed the actual graphics a 0.28 s battle and a simultaneous lap record.
        const ranked = [
          { code: "NOR", prog: 1000, speed: 50, pos: 1 },
          { code: "VER", prog: 986, speed: 50, pos: 2 },
        ];
        // @ts-ignore TvGraphics is supplied by the lazy real-race bundle.
        TvGraphics.create({ state: "race", ranked }, document.body, { spectator: true, fastest: () => "VER" }).tick(0.25, true);
        const events = Array.from({ length: 6 }, (_, i) => ({ t: 60 + i * 200, lap: i + 1, kind: "pass", text: "VER passes NOR" }));
        const drivers = ["VER", "NOR", "LEC"].map((code) => ({ code, name: code + " Driver" }));
        const rep = {
          describe: () => ({ name: "TEST GP", startT: 0, drivers, events, speeds: [1, 2] }),
          status: () => ({ paused: false, T: 100, duration: 1500, speed: 1, follow: "VER", finished: false, broadcast: { auto: true, locked: false, manual: false, manualRemaining: 0 } }),
          seek() {}, setPaused() {}, eventStep() {}, setSpeed() {}, follow: () => true, setLocked() {}, setAuto() {},
        };
        // @ts-ignore
        WatchTransport.create({ camMode: 0, setCamMode() {}, snapGameCam() {}, openWatchPhoto() {} }, rep).start();
      });
      const battle = page.locator("[data-bc-battle]"), fastest = page.locator("#tvg-fastest");
      await expect(battle).toBeVisible();
      await expect(battle).toContainText("NOR");
      // Both computed positions would revert to absolute if injected defaults escaped the HUD layer.
      await expect(battle).toHaveCSS("position", "static");
      await expect(fastest).toHaveCSS("position", "static");
      await expect(fastest).toBeVisible();
      await expect(fastest).toContainText("VER");
      const closed = await page.evaluate(() => {
        const r = (s) => document.querySelector(s).getBoundingClientRect();
        const bar = r(".watch-transport"), rows = new Set([...document.querySelectorAll('.watch-transport [data-wt="controls"] > :not([hidden])')].map((e) => Math.round(e.getBoundingClientRect().top)));
        const sal = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sal")) || 0;
        const sar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sar")) || 0;
        return { pct: bar.height / innerHeight, rows: rows.size, left: bar.left, right: bar.right, sal, sar, bw: innerWidth,
          bottom: bar.bottom, bh: innerHeight, top: bar.top,
          battle: r("[data-bc-battle]").toJSON(), fastest: r("#tvg-fastest").toJSON(),
          seekBelowPlay: r('[data-wt="seek"]').top >= r('[data-wt="play"]').bottom,
          more: getComputedStyle(document.querySelector('[data-wt="more"]')).display };
      });
      expect(closed.battle.top).toBeGreaterThanOrEqual(vp.sat ?? 0);
      expect(closed.battle.bottom).toBeLessThanOrEqual(closed.fastest.top);
      expect(closed.fastest.bottom).toBeLessThanOrEqual(closed.top);
      if (upright) {
        for (const card of [closed.battle, closed.fastest]) {
          expect(card.left, "portrait leaves room for the timing tower").toBeGreaterThan(closed.bw / 2);
          expect(card.right).toBeLessThan(closed.bw - vp.sar);
        }
        expect(closed.rows, "only the timeline wraps in portrait").toBe(2);
        expect(closed.seekBelowPlay).toBe(true);
      } else {
        expect(closed.rows, "every control on one row").toBe(1);
      }
      expect(closed.bottom).toBeLessThanOrEqual(closed.bh - vp.sab + 0.5);
      expect(closed.pct, "closed bar ≤ 35 % of the window").toBeLessThanOrEqual(0.35);
      expect(closed.left).toBeGreaterThanOrEqual(closed.sal);
      expect(closed.right).toBeLessThanOrEqual(closed.bw - closed.sar);
      expect(closed.more).not.toBe("none");
      // --wt-h is written at start and again by a ResizeObserver, whose first callback lands a frame later: poll, never read once.
      await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).getPropertyValue("--wt-h").trim()), { timeout: 5000 }).toMatch(/^\d+(\.\d+)?px$/);
      const more = page.locator("#watch-more > summary");
      await more.click();
      const open = await page.evaluate(() => {
        const r = (s) => document.querySelector(s).getBoundingClientRect();
        const bar = r(".watch-transport"), box = r('[data-wt="more-box"]'), pick = r('[data-wt="chapter"]'), jump = r('[data-wt="chapter-jump"]');
        const sal = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sal")) || 0;
        const sar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sar")) || 0;
        const panel = document.querySelector('[data-wt="more-box"]');
        const controls = ["speed", "camera", "auto", "lock", "photo", "chapter", "chapter-jump"];
        const clipped = controls.filter(key => {
          const rect = r(`[data-wt="${key}"]`);
          return rect.height < 44 || rect.width < 44 || rect.top < box.top || rect.bottom > box.bottom ||
            rect.left < box.left || rect.right > box.right;
        });
        // Compact layouts may temporarily suppress the notices while More is open.
        const covered = ["[data-bc-battle]", "#tvg-fastest"].filter(selector => {
          const rect = r(selector);
          return rect.width > 0 && rect.height > 0 && getComputedStyle(document.querySelector(selector)).visibility === "visible" &&
            rect.left < box.right && rect.right > box.left && rect.top < box.bottom && rect.bottom > box.top;
        });
        return { covered, clipped, overflow: panel.scrollHeight - panel.clientHeight, barTop: bar.top, barH: bar.height, boxBottom: box.bottom, boxTop: box.top, boxLeft: box.left, boxRight: box.right, sal, sar, bw: innerWidth,
          sameRow: Math.abs(pick.bottom - jump.bottom) < 4, jumpH: jump.height, jumpR: jump.right, pickW: pick.width };
      });
      expect(open.covered, "More does not cover either visible notice").toEqual([]);
      expect(open.boxBottom, "the popover sits above the bar").toBeLessThanOrEqual(open.barTop + 0.5);
      expect(open.boxTop, "the popover stays below the top safe inset").toBeGreaterThanOrEqual(vp.sat ?? 0);
      expect(open.overflow, "the chapter row is reachable without scrolling").toBe(0);
      expect(open.clipped, "every replay setting fits with a touch target of at least 44 px").toEqual([]);
      expect(open.boxLeft).toBeGreaterThanOrEqual(open.sal);
      expect(open.boxRight).toBeLessThanOrEqual(open.bw - open.sar + 0.5);
      expect(open.sameRow).toBe(true);
      expect(open.jumpH).toBeGreaterThanOrEqual(44);
      expect(open.jumpR).toBeLessThanOrEqual(open.bw);
      expect(open.pickW).toBeGreaterThan(120);
      await more.click();
      await expect(battle).toBeVisible();
      await expect(fastest).toBeVisible();

      const view = page.locator('[data-wt="view"]'), play = page.locator('[data-wt="play"]');
      await view.click();
      await expect(view).toHaveAttribute("aria-expanded", "false");
      await expect(play).toBeHidden();
      await expect(battle).toBeHidden();
      await expect(fastest).toBeHidden();
      await view.click();
      await expect(view).toHaveAttribute("aria-expanded", "true");
      await expect(play).toBeVisible();
      await expect(battle).toBeVisible();
      await expect(fastest).toBeVisible();

      if (upright) {
        // Widening the viewport moves the focused camera picker out of More and into the inline bar.
        await more.click();
        const camera = page.locator('.watch-transport [data-wt="camera"]');
        await camera.focus();
        await expect(camera).toBeFocused();
        await page.setViewportSize({ width: 1280, height: 800 });
        await expect(more).toBeHidden();
        await expect(camera).toBeVisible();
        await expect(camera).toBeFocused();
        // The same picker is inside a closed disclosure when returning to the phone layout.
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await expect(camera).toBeHidden();
        await expect(more).toBeFocused();
      }
    });
  });
}
