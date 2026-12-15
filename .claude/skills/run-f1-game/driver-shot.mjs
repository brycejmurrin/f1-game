// @doc Capture the player viewport including menus and HUD, with rendering paused during readback.
// @skill run-f1-game
// On software GL the grid can saturate the compositor for longer than Playwright's 30s default.
// Leave simulation alone and restore the caller's render mode, including on timeout.
export async function viewportShot(page, path) {
  const previous = await page.evaluate(() => {
    const a = window.__apex;
    if (!a?.headless) return null;
    const before = a.headless();
    a.headless(true);
    return before;
  });
  try {
    return await page.screenshot({ path, scale: path ? "device" : "css", timeout: 60000 });
  } finally {
    if (previous != null) await page.evaluate(value => window.__apex.headless(value), previous);
  }
}
