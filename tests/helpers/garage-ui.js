// garage-ui.js — shared Playwright helpers for the GARAGE / CAR STUDIO specs (#8024, #7925 m2).
//
// `reveal(page, sel)` was copied byte for byte into six livery specs. The `openSetup` bodies in the garage specs
// differ on purpose (which tab, which wait) and are not unified here. A copied `async function reveal(page, sel)` in
// a spec is counted shrink-only in tests/unit/test-helper-ratchets.test.mjs.

/**
 * The control `sel` sits in a tab panel that may be hidden; click that panel's tab first, then return its locator.
 * A raw DOM click on the tab (no actionability wait), exactly as the copies did.
 */
export async function reveal(page, sel) {
  await page.evaluate((s) => {
    const pane = document.querySelector(s)?.closest('[role="tabpanel"]');
    if (pane && pane.hidden) document.getElementById(pane.getAttribute("aria-labelledby")).click();
  }, sel);
  return page.locator(sel);
}
