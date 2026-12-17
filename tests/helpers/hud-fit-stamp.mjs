// HUD FIT STAMP — the one wait for "a HUD fit has RUN" (#13107). fitHud publishes
// --hud-fit-stamp (js/ui/hud.js syncPhoneFit → hud-fit.js phoneFitStampSync) once the
// fit lands on a touch page; invalidateFit voids it. A spec that sleeps "for the 10 Hz
// HUD tick" races that tick, and on a frozen page waits on a fit that never comes:
// updateHud(false) returns early while G.frozen. Wait on the stamp instead.
// Touch pages only: a desktop fit publishes no stamp (phoneFitStampSync's isDesktop gate).

/**
 * Force one HUD fit, frozen or not: __apex.jump → refreshHud(true) runs fitHud even
 * while G.frozen (#2941 / #2825). It parks the player at 10 % of the lap, 60 km/h.
 * @param {import("@playwright/test").Page} page
 */
export async function forceHudFit(page) {
  await page.evaluate(() => {
    try { if (window.__apex && window.__apex.jump) window.__apex.jump(0.1, 60, 0); } catch (_) { /* */ }
  });
}

/**
 * Re-fit NOW and wait until that fit has published a NEW --hud-fit-stamp:
 * invalidateFit voids the stamp, forceHudFit runs fitHud, and a numeric stamp other
 * than the one held before proves a fit ran after the call.
 * @param {import("@playwright/test").Page} page
 * @param {number} [timeout]
 */
export async function refitAndWaitStamp(page, timeout = 10_000) {
  const prev = await page.evaluate(() => {
    const st = document.documentElement.style.getPropertyValue("--hud-fit-stamp");
    if (typeof GameHud !== "undefined" && GameHud.invalidateFit) GameHud.invalidateFit();
    return st;
  });
  await forceHudFit(page);
  await page.waitForFunction((before) => {
    const st = document.documentElement.style.getPropertyValue("--hud-fit-stamp");
    if (/^\d+$/.test(st) && st !== before) return true;
    try { if (window.__apex && window.__apex.jump) window.__apex.jump(0.1, 60, 0); } catch (_) { /* */ }
    return false;
  }, prev, { polling: 100, timeout });
}
