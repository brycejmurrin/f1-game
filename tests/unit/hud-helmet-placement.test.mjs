/* Helmet visor HUD — ERS pill and portrait PLAN line placement (DOM/CSS pins). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { cssRules, decl } from "../helpers/css-rules.mjs";
import { readCssSource } from "../helpers/css-source.mjs";
import { loadUiShape } from "../helpers/ui-shape-load.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";

const CAMG = fs.readFileSync(path.join(ROOT, "js/camera/cam-groups.js"), "utf8");
const PACK = fs.readFileSync(path.join(ROOT, "js/ui/hud-layout-pack.js"), "utf8");
const LAYOUT_SRC = CAMG + "\n" + PACK + "\n" + fs.readFileSync(path.join(ROOT, "js/ui/hud-layout.js"), "utf8");
const CSS = readCssSource("css/hud.css");
const rules = cssRules(CSS);

function loadHudLayout() {
  const ctx = {
    console,
    document: { readyState: "complete", body: { classList: { contains: () => false } },   // a touch screen: no body.desktop
      getElementById: () => null, querySelector: () => null, addEventListener() {} },
    GameStore: { store: { get: (_k, d) => d, set() {} } },
  };
  vm.createContext(ctx);
  loadDom(ctx);
  loadUiShape(ctx);
  vm.runInContext(LAYOUT_SRC + "; this.HudLayout = HudLayout;", ctx);
  return ctx.HudLayout;
}

test("touch HELMET docks ENERGY in the bottom strip (not mid-visor y:-37)", () => {
  const H = loadHudLayout();
  const e = H.get("energy", "helmet");   // a fresh touch screen: the shipped touch seat
  assert.notEqual(e.y, -37, "y:-37 floated the ERS pill mid-visor (player shots 2026-10-07)");
  assert.ok(e.y >= -10 && e.y <= -2, `ENERGY y=${e.y} should sit in the bottom chip band beside TYRES, not above the wheel`);
  assert.equal(e.x, 0, "touch helmet ENERGY stays centred on the strip anchor until CSS docks it on the left column");
});

test("touch helmet ENERGY stays in the cluster grid beside the gear (never anchored to the later-sibling tyre)", () => {
  const src = CSS.replace(/\/\*[\s\S]*?\*\//g, "");
  // anchor() cannot resolve a LATER sibling: tethering ENERGY to the tyre dropped the bar onto the gear plate (852x393 helmet).
  assert.doesNotMatch(src, /body\[data-hl-set="helmet"\]:not\(\.desktop\) #hud-energy\s*\{[^}]*position-anchor:/,
    "helmet touch ENERGY must not tether to the tyre anchor");
  assert.match(src, /body\[data-hl-set="helmet"\]:not\(\.desktop\) #hud-tyre\[data-hl\]:not\(\[data-hl-v4\]\)\s*\{\s*translate:\s*none/,
    "only automatic TYRES drop the shipped translate; manual offsets remain intact");
});

test("portrait helmet touch hides the PLAN row when it would crowd GEAR/SPEED", () => {
  const src = CSS.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(src,
    /@media \(orientation: portrait\) and \(max-width: 500px\)[\s\S]*body\[data-hl-set="helmet"\]:not\(\.desktop\) #hud-plan:not\(:empty\)\s*\{\s*display:\s*none/,
    "PLAN must not paint over the centred gear readout on 390×844 helmet");
  assert.equal(decl(rules, "#hud-plan:empty", "display"), "none", "empty plan still collapses everywhere");
});
