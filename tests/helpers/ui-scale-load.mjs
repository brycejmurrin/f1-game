// ui-scale-load.mjs — load js/ui/scale.js (the `UiScale` global, HudEnv's home, #7924) into a hand-built VM context.
// In the page scale.js loads right after ui-shape.js, before sheet-shape, the HUD, the garage and the editor, which
// read the size variables through UiScale.env() / UiScale.current(). Idempotent: a context that already has UiScale is
// left alone (a second `const UiScale` would throw). Evaluating scale.js reads nothing; create(G) is never called here.
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "./abs-src.mjs";

const SRC = fs.readFileSync(absSrc("js/ui/scale.js"), "utf8");
const DEFAULTS = fs.readFileSync(absSrc("js/data/settings-defaults.js"), "utf8");

/** The boot script scale.js reads at eval (HudEnv's keys come from its `hud` tag, #7924 m5). Idempotent. */
export function loadSettingsDefaults(ctx) {
  const c = vm.isContext(ctx) ? ctx : vm.createContext(ctx);
  if (vm.runInContext("typeof SettingsDefaults", c) === "undefined") vm.runInContext(DEFAULTS, c, { filename: absSrc("js/data/settings-defaults.js") });
  return c;
}

export function loadUiScale(ctx) {
  const c = loadSettingsDefaults(ctx);
  if (vm.runInContext("typeof UiScale", c) === "undefined") vm.runInContext(SRC, c, { filename: absSrc("js/ui/scale.js") });
  return c;
}
