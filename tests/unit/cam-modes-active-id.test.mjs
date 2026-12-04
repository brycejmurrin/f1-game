/* CamModes.activeId / activeMode (#7927 m4, #7668 row 21): the player's camera
 * mode by id, read through one helper instead of CAM_MODES[G.camMode] at each
 * call site. Pins every index -> id and the out-of-range fallback. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const src = fs.readFileSync(path.join(ROOT, "js/camera/mode-switch.js"), "utf8");

function load() {
  const window = {};
  vm.runInNewContext(src, { window, Log: { info() {}, warn() {} } }, { filename: absSrc("js/camera/mode-switch.js") });
  return window.CamModes;
}

test("activeId reads back the id of every camera index", () => {
  const CamModes = load();
  const ids = CamModes.CAM_MODES.map((m) => m.id);
  assert.ok(ids.length > 10, "the full camera roster loaded");
  for (let i = 0; i < ids.length; i++) {
    const G = { camMode: i };
    assert.equal(CamModes.activeId(G), ids[i], `index ${i}`);
    assert.equal(CamModes.activeMode(G), CamModes.CAM_MODES[i]);
    assert.equal(CamModes.activeMode(G).label, CamModes.CAM_MODES[i].label);
  }
});

test("an out-of-range index reads as the first mode, never throws", () => {
  const CamModes = load();
  for (const camMode of [-1, CamModes.CAM_MODES.length, undefined, null]) {
    assert.equal(CamModes.activeId({ camMode }), CamModes.CAM_MODES[0].id, String(camMode));
  }
});

test("every saved slot round-trips to a mode activeId can name", () => {
  const CamModes = load();
  for (let i = 0; i < CamModes.CAM_MODES.length; i++) {
    const G = { camMode: CamModes.fromSaved(CamModes.toSaved(i)) };
    assert.equal(CamModes.activeId(G), CamModes.CAM_MODES[i].id);
  }
});
