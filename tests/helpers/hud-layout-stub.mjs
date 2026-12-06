// js/ui/hud-elements.js derives its rows from HudLayout.WIDGETS at eval (#7924 m6; the roster loads
// js/ui/hud-layout.js first). A harness that loads hud-elements.js without the real HudLayout gets the
// real table through stubHudLayout(ctx): `HudLayout = { WIDGETS }`, evaluated once in its own context.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "./abs-src.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
let widgets = null;

/** HudLayout.WIDGETS from the real js/ui/hud-layout.js (frozen rows). */
export function hudWidgets() {
  if (widgets) return widgets;
  const c = vm.createContext({});
  for (const f of ["js/camera/cam-groups.js", "js/ui/hud-layout-pack.js", "js/ui/hud-layout.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8") + (f.endsWith("hud-layout.js") ? "\n;this.HL = HudLayout;" : ""), c, { filename: absSrc(f) });
  }
  return (widgets = c.HL.WIDGETS);
}

/** Give `ctx` a HudLayout carrying only WIDGETS, unless it already has one. */
export function stubHudLayout(ctx) {
  if (vm.runInContext("typeof HudLayout", ctx) === "undefined") ctx.HudLayout = { WIDGETS: hudWidgets() };
  return ctx;
}
