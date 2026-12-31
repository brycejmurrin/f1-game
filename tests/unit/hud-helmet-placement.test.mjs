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
  vm.runInContext("UiShape = Object.freeze(Object.assign({}, UiShape, { phone: () => true }));", ctx, { filename: "test:ui-shape-phone" });   // the seat is a phone's (#16040)
  vm.runInContext(LAYOUT_SRC + "; this.HudLayout = HudLayout;", ctx);
  return ctx.HudLayout;
}

test("touch HELMET docks ENERGY in the bottom strip (not mid-visor y:-37)", () => {
  const H = loadHudLayout();
  const e = H.get("energy", "helmet", "minimal");   // a fresh phone in a style without its own phone seed: the shipped touch seat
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

test("touch rel and announce keep the 10 CSS px painted floor when --hud-z-top caps the band (helmet all-on, 852×393)", () => {
  const src = CSS.replace(/\/\*[\s\S]*?\*\//g, "");
  const optStart = src.indexOf("#hud-rel, #hud-strat, #hud-inputs");
  const microFloor = src.indexOf("--fs-micro: max(var(--fs-hud-micro)");
  const relHudZ = src.indexOf("--hud-z: var(--hud-z-top", optStart);
  assert.ok(optStart >= 0 && relHudZ > optStart && relHudZ < microFloor,
    "RELATIVE / STRATEGY / INPUTS publish --hud-z before the --fs-micro floor reads it");
  assert.equal(decl(rules, "#announce", "font-size"), "var(--fs-3)", "main #announce card still uses the token");
  assert.equal(
    decl(rules, "#announce", "--fs-3"),
    "max(var(--fs-hud-3), calc(var(--fs-hud-3) / 1.6 / var(--hud-z, 1)))",
    "announce body carries an --fs-3 floor beside micro",
  );
  const paintedMicro = (fs, z) => Math.max(fs, fs / 1.4 / z) * z;
  const painted3 = (fs, z) => Math.max(fs, fs / 1.6 / z) * z;
  const zCap = 0.49;
  assert.ok(paintedMicro(14, zCap) >= 9.99, `rel micro paints ${paintedMicro(14, zCap).toFixed(2)}px at z=${zCap}`);
  assert.ok(painted3(16, zCap) >= 9.99, `announce fs-3 paints ${painted3(16, zCap).toFixed(2)}px at z=${zCap}`);
});

test("touch announce who uses floored micro type (hud-mock’s smallest announce ink)", () => {
  assert.equal(decl(rules, "#announce-who", "font-size"), "var(--fs-micro)",
    "the channel line is micro, not --fs-3; it must ride the band’s --fs-micro floor");
  const zCap = 0.49;
  const paintedMicro = (fs, z) => Math.max(fs, fs / 1.4 / z) * z;
  assert.ok(paintedMicro(14, zCap) >= 9.99,
    `announce-who paints ${paintedMicro(14, zCap).toFixed(2)}px at z=${zCap}`);
});

test("portrait helmet touch hides the PLAN row when it would crowd GEAR/SPEED", () => {
  const src = CSS.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(src,
    /@media \(orientation: portrait\) and \(max-width: 500px\)[\s\S]*body\[data-hl-set="helmet"\]:not\(\.desktop\) #hud-plan:not\(:empty\)\s*\{\s*display:\s*none/,
    "PLAN must not paint over the centred gear readout on 390×844 helmet");
  assert.equal(decl(rules, "#hud-plan:empty", "display"), "none", "empty plan still collapses everywhere");
});
