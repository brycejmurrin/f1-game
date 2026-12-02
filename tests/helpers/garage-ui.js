// @ts-check
/**
 * Garage livery creator UI helpers, shared by garage livery specs so tab-panel
 * reveal stays one implementation instead of six copies.
 */

/** One car area at a time: open the area that holds a control before acting on it. */
export async function reveal(page, sel) {
  await page.evaluate((s) => {
    const pane = document.querySelector(s)?.closest('[role="tabpanel"]');
    if (pane && pane.hidden) document.getElementById(pane.getAttribute("aria-labelledby")).click();
  }, sel);
  return page.locator(sel);
}