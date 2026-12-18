/**
 * Player-mode Playwright helper.
 *
 * Playwright sets `navigator.webdriver === true`, so production branches that
 * gate on automation never run in ordinary specs: window blur pause
 * (platform-session), document leave guards, resume countdown, and TopModal
 * click-shield paths that exempt automation. `asPlayer(page)` installs an init
 * script that reports `navigator.webdriver === false` on `Navigator.prototype`
 * before navigation, matching title-fit.spec.js.
 *
 * @param {import('@playwright/test').Page} page
 */
export function asPlayer(page) {
  return page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "webdriver", { configurable: true, get: () => false });
  });
}