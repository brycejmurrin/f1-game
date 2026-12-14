// Shared finite-transition readiness; decorative infinite animations do not block capture.
// @doc Serializable menu readiness predicate, used with bounded Playwright polling.
export function menuReady(sel) {
  const el = document.querySelector(sel);
  if (!el) return true; // audit records missing roots as findings
  // A document crossfade can still own hit testing after the menu itself settles.
  // Its pseudo-elements live outside the menu subtree.
  if (document.activeViewTransition) return false;
  const animations = el.getAnimations ? el.getAnimations({ subtree: true }) : [];
  const pending = animations.some((a) => {
    if (a.playState !== "running" && a.playState !== "pending") return false;
    const timing = a.effect?.getComputedTiming?.();
    return !timing || (timing.iterations !== Infinity && timing.endTime !== Infinity);
  });
  const style = getComputedStyle(el);
  return !pending && Number(style.opacity) > 0 && style.visibility !== "hidden" && style.display !== "none";
}

// THE CIRCUIT PREVIEW HAS SETTLED: js/ui/select-screen.js has fitted and drawn
// #sel-preview-map, or the bounded wait gives up and the probe measures what is
// there. Serializable (page.waitForFunction ships its source), so no closures.
// A draw stamps `data-drawn`; before it the canvas holds the shell's 520x300
// attribute default and nothing else, which an aspect-only check accepted at
// once wherever the box still matched that buffer (both iPad cells read
// `map 520x300 BLANK` on 2026-10-05 while the real draw was seconds away). So:
// drawn, or — for a build without the stamp — off the default buffer or inked,
// and in every case a real buffer whose aspect matches its box.
export function previewMapSettled() {
  const cv = document.getElementById("sel-preview-map");
  if (!cv || typeof cv.getContext !== "function") return true; // nothing to wait for
  if (cv.width <= 8 || cv.height <= 8) return false;
  if (!cv.hasAttribute("data-drawn") && cv.width === 520 && cv.height === 300) {
    let inked = false;
    try {
      const d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 8) { inked = true; break; }
    } catch (_) { inked = false; }
    if (!inked) return false;
  }
  const r = cv.getBoundingClientRect();
  const z = cv.currentCSSZoom || 1;
  const bufferAspect = cv.width / cv.height;
  const boxAspect = (r.width / z) / Math.max(1, r.height / z);
  return Math.abs(bufferAspect - boxAspect) / Math.max(bufferAspect, boxAspect, 0.001) < 0.03;
}

/** id, the screen root, and the first title-door click. Each tool keeps its own opener. */
export const MENU_DOORS = Object.freeze([
  { id: "title", root: "#overlay", firstClick: null },
  { id: "select", root: "#select", firstClick: "#mb-race" },
  { id: "garage", root: "#carsetup", firstClick: "#mb-garage" },
  { id: "settings", root: "#pmsettings", firstClick: "#mb-settings" },
  { id: "career", root: "#career", firstClick: "#mb-career" },
  { id: "datahub", root: "#datahub", firstClick: "#mb-data" },
  { id: "howtoplay", root: "#howtoplay", firstClick: "#mb-help" },
  { id: "vsfriend", root: "#vsfriend", firstClick: "#mb-vs" },
  { id: "pause", root: "#pausemenu", firstClick: "#pausebtn" },
  { id: "hud", root: "#hud", firstClick: null },
  { id: "hudpause", root: "#pausemenu", firstClick: "#pausebtn" },
]);

const DOOR_BY_ID = new Map(MENU_DOORS.map((door) => [door.id, door]));

export function menuDoor(id) {
  const door = DOOR_BY_ID.get(id);
  if (!door) throw new Error(`unknown menu door: ${id}`);
  return door;
}

/** css-play's catalog, in list order: a named subset of MENU_DOORS. */
export const CSS_PLAY_DOOR_IDS = Object.freeze([
  "title", "select", "garage", "settings", "career", "datahub", "howtoplay", "vsfriend", "pause", "hud", "hudpause",
]);

/**
 * flows' rotate/dpad catalog: a named subset of MENU_DOORS.
 * `name` is the probe id; `openTail` is that tool's own clicks after the door's first click.
 */
export const FLOW_DOOR_SPEC = Object.freeze([
  { id: "title", name: "title" },
  { id: "select", name: "select" },
  { id: "settings", name: "settings" },
  { id: "settings", name: "settings-appearance", openTail: Object.freeze(["#pm-open-appearance"]) },
  { id: "career", name: "career" },
  { id: "howtoplay", name: "help" },
  { id: "datahub", name: "datahub" },
]);
