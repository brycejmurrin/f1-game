// The camera-rig files the VM camera tools evaluate, in load order: one list (#7408 row 24).
// @doc The camera-rig file list and its VM loader, shared by `cam-motion.mjs` and `cam-corners.mjs`.
// @skill f1-animation-cameras
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** GameCams + CamFeel and what they read at eval, in tools/manifest.cjs order. js/core/mat4.js is not
 *  here: a bare context loads it first (CamFov aliases M4.clamp at eval); a verify-track context has it. */
export const CAMERA_RIG_FILES = Object.freeze([
  "js/track/core/space.js",
  "js/camera/fov-mode.js",
  "js/camera/feel.js",
  "js/camera/extra-rigs.js",
  "js/camera/vantage-ride.js",
  "js/camera/vantage.js",
]);

/**
 * Evaluate the rig into `ctx`. `constToVar` rewrites top-level `const` to `var` so each global lands
 * on the context object (`ctx.GameCams`); without it, read them with `vm.runInContext("GameCams", ctx)`.
 */
export function loadCameraRig(ctx, { withMat4 = false, constToVar = false } = {}) {
  const files = withMat4 ? ["js/core/mat4.js", ...CAMERA_RIG_FILES] : CAMERA_RIG_FILES;
  for (const rel of files) {
    let src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    // space.js is `const TrackSpace`. Later files call it, so the binding has to
    // land on the sandbox even when the rest of the rig stays lexical const.
    if (constToVar || rel === "js/track/core/space.js") src = src.replace(/^const\b/gm, "var");
    vm.runInContext(src, ctx, { filename: rel });
  }
  return ctx;
}
