// The shipped CAM_MODES ids in runtime index order, read from
// js/camera/mode-switch.js so a test stub cannot drift
// from the indices the game really produces.
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./root.mjs";

const text = fs.readFileSync(path.join(ROOT, "js/camera/mode-switch.js"), "utf8");
const block = text.slice(text.indexOf("const CAM_MODES = ["), text.indexOf("];", text.indexOf("const CAM_MODES = [")));

export const CAM_MODE_IDS = Object.freeze([...block.matchAll(/\{\s*id:\s*"([^"]+)"/g)].map((m) => m[1]));
export const camModeStubs = () => CAM_MODE_IDS.map((id) => ({ id }));
/** A CamModes stub over `modes` with the module's activeMode / activeId readers (first mode when out of range). */
export const camModesStub = (modes, extra) => Object.assign({
  CAM_MODES: modes,
  activeMode: (G) => modes[G.camMode] || modes[0],
  activeId: (G) => (modes[G.camMode] || modes[0] || {}).id,
}, extra);
