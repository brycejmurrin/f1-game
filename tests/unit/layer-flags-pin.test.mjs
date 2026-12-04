// #7924 m7: the layers TopModal leaves alone (they place their own focus) are a
// `selfFocus` flag on UiLayers DEFS, not a second table in modal.js. This pins
// the derived list to the five layers modal.js's LAYER_SKIP named on the day
// it moved (deploy tip c52287ae). modal.js behaviour on the flag: uilayers-modal-order and menu-a11y-audit.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (name) => fs.readFileSync(path.join(ROOT, name), "utf8");

function bootLayers() {
  const context = {
    window: {},
    document: { getElementById: () => null, querySelectorAll: () => [] },
    getComputedStyle: () => ({ zIndex: "auto", visibility: "visible" }),
    Log: { info() {}, warn() {} },
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read("js/ui/layers.js"), context, { filename: absSrc("js/ui/layers.js") });
  return context.window.UiLayers;
}

test("UiLayers.SELF_FOCUS_IDS equals the LAYER_SKIP table it replaced", () => {
  const U = bootLayers();
  assert.deepEqual([...U.SELF_FOCUS_IDS].sort(),
    ["ceremony-cooldown", "dock-edit-bar", "photo-controls", "rotate-device", "thumb-trainer"]);
  assert.deepEqual([...U.SELF_FOCUS_IDS.filter((id) => U.LAYER_IDS.indexOf(id) < 0)], [], "every flagged id is a layer");
});

test("the needsBox flag names exactly the layers that need a geometry read (was the NEEDS_BOX table)", () => {
  const s = read("js/ui/layers.js");
  const ids = [...s.matchAll(/\{ id: "([\w-]+)"[^}]*needsBox: 1/g)].map((m) => m[1]).sort();
  assert.deepEqual(ids, ["camtune", "lighting", "rotate-device"]);
});
