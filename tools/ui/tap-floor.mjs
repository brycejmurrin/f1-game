// tap-floor — ONE tap-target floor and ONE measuring rule for the layout tools.
// @doc Shared tap floors (WCAG 24 + body `--tap`) and in-page measure (label union, ÷ zoom) for the layout tools.
// @skill survey-ui-matrix
//
// WHY ONE FILE. layout-audit judged taps against body `--tap` + 24, menu-mock
// against a hard 44 (touch) / 24 (pointer), fit-audit against 44 / 24 — and
// none of them measured the same box: only layout-audit took the <label> of a
// checkbox, and none divided out the `.sheet` zoom (`zoom: var(--ui-scale)`),
// so a 52 CSS-px row painted at 1.09 read as 57 and passed a floor it was
// never compared against in the right unit. Three tools, three answers for the
// same button. Here: the floors, and the rule, once.
//
// THE FLOORS.
//   wcag  — 24 CSS px, WCAG 2.2 SC 2.5.8 (AA): a CONFORMANCE floor; under it is
//           a defect (https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html).
//   comfy — the game's own `--tap` token READ OFF <body> (css/tokens.css raises
//           it on `body:not(.desktop)`, so :root answers the desktop 44 on a
//           phone); 44 when unreadable. A house comfort target, not conformance.
//   comfyPaint — body's `--tap-paint` (52 painted px on touch at 100% UI SIZE).
//   smallTapsFloor — max(comfy, comfyPaint) in CSS px: layout-audit's soft list
//           judges on this so a 44px-painted control is not hidden when `--tap`
//           reads 63 at UI SIZE 70% (#13149).
// THE MEASURE (.claude/skills/survey-ui-matrix/references/probes.md §1):
//   - a checkbox/radio is activated by its whole <label>: measure the union;
//   - `--tap` is declared INSIDE the zoom, so compare in CSS px: divide the
//     painted box by `el.currentCSSZoom` (https://developer.mozilla.org/en-US/docs/Web/API/Element/currentCSSZoom).
//   - judge on min(width, height), as every tool did before this file, with
//     0.5 px of slack for the zoom division's rounding (52 × 1.15 ÷ 1.15).
//
// PAGE SIDE. A page.evaluate() function cannot import, so the same functions
// below are stringified into TAP_FLOOR_SRC, which installs `window.__apexTap`.
// Call `ensureTapFloor(page)` before a probe that uses it (idempotent; a
// navigation drops it, so call it per cell, not once per context).

export const WCAG_MIN = 24;
export const COMFY_FALLBACK = 44;
export const TAP_SLACK = 0.5;
// Bump when the rule changes, so cached cells (menu-mock's cellCache) re-measure.
export const TAP_RULE_VERSION = 3;

/** The two floors, from the body's computed `--tap` string ("52px", "" when unset). */
export function readFloors(tapVar) {
  const comfy = parseFloat(tapVar);
  return { wcag: WCAG_MIN, comfy: comfy > 0 ? comfy : COMFY_FALLBACK };
}

/** Resolved custom-property length on `body` in CSS px (0 when unset/unreadable). */
export function readCustomLengthPx(body, prop, getComputedStyle) {
  const cs = getComputedStyle(body);
  const n = parseFloat(cs.getPropertyValue(prop));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Floors from live body tokens (same unit as measureTapTarget's CSS px). */
export function readFloorsFromBody(body, getComputedStyle) {
  const comfy = readCustomLengthPx(body, "--tap", getComputedStyle) || COMFY_FALLBACK;
  const paint = readCustomLengthPx(body, "--tap-paint", getComputedStyle);
  const comfyPaint = paint > 0 ? paint : comfy;
  return { wcag: WCAG_MIN, comfy, comfyPaint, smallTapsFloor: smallTapsFloorFor(comfy, comfyPaint) };
}

/** The soft tap list uses the stricter of layout `--tap` and painted `--tap-paint`. */
export function smallTapsFloorFor(comfy, comfyPaint) {
  const paint = comfyPaint > 0 ? comfyPaint : comfy;
  return Math.max(comfy, paint);
}

/** Union of two DOMRect-likes. */
export function unionRect(a, b) {
  const left = Math.min(a.left, b.left), top = Math.min(a.top, b.top);
  const right = Math.max(a.right, b.right), bottom = Math.max(a.bottom, b.bottom);
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

/** Painted box → CSS px (the unit `--tap` is written in). */
export function toCssPx(rect, zoom) {
  const z = zoom > 0 ? zoom : 1;
  return { w: rect.width / z, h: rect.height / z };
}

/** {tiny: under WCAG 24, small: under the comfort floor}, on min(w, h). */
export function judgeTap(size, floors) {
  const m = Math.min(size.w, size.h);
  return { tiny: m < floors.wcag - TAP_SLACK, small: m < floors.comfy - TAP_SLACK };
}

/** In-page: the activation target of `el` — painted box (label union) plus its CSS-px size. */
export function measureTapTarget(el, root) {
  const r = el.getBoundingClientRect();
  let box = r;
  if (/^(checkbox|radio)$/.test(el.type || "")) {
    const scope = () => root || document;
    const lab = (el.closest && el.closest("label"))
      || (el.id && scope().querySelector(`label[for="${CSS.escape(el.id)}"]`));
    if (lab) {
      const lr = lab.getBoundingClientRect();
      if (lr.width >= 1 && lr.height >= 1) box = unionRect(r, lr);
    }
  }
  const zoom = el.currentCSSZoom > 0 ? el.currentCSSZoom : 1;
  const css = toCssPx(box, zoom);
  return { box, w: css.w, h: css.h, zoom };
}

/** In-page: is `el` rendered at all? A control inside a CLOSED <details> keeps a real
 *  getBoundingClientRect() and ordinary display/visibility/opacity (the hiding is
 *  `content-visibility: hidden` on the ::details-content pseudo-element, which no
 *  ancestor walk can see), so a sweep that tests only those three judges controls
 *  nobody can see or tap: 16 of fit-audit's 17 "tap targets" on SETTINGS › DISPLAY
 *  (docs/notes/GEOMETRY-TRUTH-HUNT-2-2026-11-10.md T2). checkVisibility() is the
 *  question being asked; an engine without it falls back to the old answer. */
export function isRendered(el) {
  return typeof el.checkVisibility !== "function" || el.checkVisibility();
}

export const TAP_FLOOR_SRC = `(() => {
  if (window.__apexTap && window.__apexTap.v === ${TAP_RULE_VERSION}) return true;
  const WCAG_MIN = ${WCAG_MIN}, COMFY_FALLBACK = ${COMFY_FALLBACK}, TAP_SLACK = ${TAP_SLACK};
  ${readFloors.toString()}
  ${readCustomLengthPx.toString()}
  ${readFloorsFromBody.toString()}
  ${smallTapsFloorFor.toString()}
  ${unionRect.toString()}
  ${toCssPx.toString()}
  ${judgeTap.toString()}
  ${measureTapTarget.toString()}
  ${isRendered.toString()}
  window.__apexTap = {
    v: ${TAP_RULE_VERSION}, WCAG_MIN, TAP_SLACK,
    floors: () => readFloorsFromBody(document.body, getComputedStyle),
    measure: measureTapTarget,
    judge: judgeTap,
    rendered: isRendered,
  };
  return true;
})()`;

/** Install `window.__apexTap` in the page's current document. */
export async function ensureTapFloor(page) {
  await page.evaluate(TAP_FLOOR_SRC);
}
