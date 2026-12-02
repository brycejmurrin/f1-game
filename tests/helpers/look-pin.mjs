// @ts-check
/** pinPreviousLook + seedLocalStorage — one place for boot look pins (#7925 m3). */

const PREFIX = "apex26.";

const DEFAULT_JSON = Object.freeze({
  textSize: "normal",
  uiContrast: "off",
  homeScene: "garage",
});

const DEFAULT_RAW = Object.freeze({
  camMode: "3",
});

/**
 * Init script body: pin TEXT/HOME/cam (and optional hud seeds) before app boot.
 * @param {{ json?: Record<string, unknown>, raw?: Record<string, string>, hudSeed?: boolean, camMode?: boolean }} [extra]
 */
export function pinPreviousLookInPage(extra = {}) {
  const json = { ...DEFAULT_JSON, ...(extra.json || {}) };
  const raw = { ...(extra.camMode === false ? {} : DEFAULT_RAW), ...(extra.raw || {}) };
  try {
    if (extra.hudSeed) {
      if (!localStorage.getItem(PREFIX + "hudLayout")) localStorage.setItem(PREFIX + "hudLayout", '{"v":4}');
      if (!localStorage.getItem(PREFIX + "hudElements")) localStorage.setItem(PREFIX + "hudElements", '{}');
    }
    for (const [k, v] of Object.entries(json)) localStorage.setItem(PREFIX + k, JSON.stringify(v));
    for (const [k, v] of Object.entries(raw)) localStorage.setItem(PREFIX + k, v);
  } catch (_) { /* storage off */ }
}

/** @param {Parameters<typeof pinPreviousLookInPage>[0]} [extra] */
export function pinPreviousLook(extra) {
  return () => pinPreviousLookInPage(extra);
}

/** @param {import("@playwright/test").Page} page @param {Parameters<typeof pinPreviousLookInPage>[0]} [extra] */
export async function addPinPreviousLook(page, extra = {}) {
  await page.addInitScript(pinPreviousLookInPage, extra);
}

/** @param {import("@playwright/test").Page} page @param {{ json: object, raw: object }} store */
export async function seedLocalStorage(page, store) {
  await page.addInitScript(({ json, raw }) => {
    try {
      for (const [k, v] of Object.entries(json)) localStorage.setItem(PREFIX + k, JSON.stringify(v));
      for (const [k, v] of Object.entries(raw)) localStorage.setItem(PREFIX + k, v);
    } catch (_) { /* storage off */ }
  }, store);
}