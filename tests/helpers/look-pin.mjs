// @ts-check
/** pinPreviousLook + seedLocalStorage — one place for boot look pins (#7925 m3).
 *  Init bodies are fully self-contained so addInitScript can evaluate them in the page. */

/** hud-layout: TEXT/HOME/cam plus default hud layout seeds. */
export function pinPreviousLookHud() {
  return () => {
    try {
      if (!localStorage.getItem("apex26.hudLayout")) localStorage.setItem("apex26.hudLayout", '{"v":4}');
      if (!localStorage.getItem("apex26.hudElements")) localStorage.setItem("apex26.hudElements", '{}');
      localStorage.setItem("apex26.textSize", '"normal"');
      localStorage.setItem("apex26.uiContrast", '"off"');
      localStorage.setItem("apex26.homeScene", '"garage"');
      localStorage.setItem("apex26.camMode", "3");
    } catch (_) { /* storage off */ }
  };
}

/** ui-redesign: cockpit look without hud layout seeds. */
export function pinPreviousLookRedesign() {
  return () => {
    try {
      localStorage.setItem("apex26.textSize", '"normal"');
      localStorage.setItem("apex26.uiContrast", '"off"');
      localStorage.setItem("apex26.homeScene", '"garage"');
      localStorage.setItem("apex26.camMode", "3");
    } catch (_) { /* storage off */ }
  };
}

/** ui-scale: title/garage fit without cam mode pin. */
export function pinPreviousLookTitle() {
  return () => {
    try {
      localStorage.setItem("apex26.textSize", '"normal"');
      localStorage.setItem("apex26.uiContrast", '"off"');
      localStorage.setItem("apex26.homeScene", '"garage"');
    } catch (_) { /* storage off */ }
  };
}

/** @deprecated Use a named pinPreviousLook* factory; kept for callers that pass extras. */
export function pinPreviousLook(extra = {}) {
  if (extra.hudSeed) return pinPreviousLookHud();
  if (extra.camMode === false) return pinPreviousLookTitle();
  return pinPreviousLookRedesign();
}

/** @param {import("@playwright/test").Page} page @param {Parameters<typeof pinPreviousLook>[0]} [extra] */
export async function addPinPreviousLook(page, extra = {}) {
  await page.addInitScript(pinPreviousLook(extra));
}

/** @param {import("@playwright/test").Page} page @param {{ json: object, raw: object }} store */
export async function seedLocalStorage(page, store) {
  await page.addInitScript(({ json, raw }) => {
    try {
      const p = "apex26.";
      for (const [k, v] of Object.entries(json)) localStorage.setItem(p + k, JSON.stringify(v));
      for (const [k, v] of Object.entries(raw)) localStorage.setItem(p + k, v);
    } catch (_) { /* storage off */ }
  }, store);
}