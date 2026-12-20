// #8169: Escape on TT Results follows data-esc-close (res-garage) over data-esc="none".
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { ROOT } from "../helpers/root.mjs";

function rig(attrs, doorId = "res-garage") {
  const clicks = [];
  const door = { id: doorId, disabled: false, click() { clicks.push(doorId); } };
  const layer = { id: "results", getAttribute: (k) => (k in attrs ? attrs[k] : null), contains: () => false };
  const ctx = {
    window: { UiLayers: { top: () => layer } },
    document: { getElementById: (id) => (id === doorId ? door : null), querySelectorAll: () => [], addEventListener() {} },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  loadDom(ctx);
  vm.runInContext(fs.readFileSync(`${ROOT}/js/ui/modal.js`, "utf8"), ctx, { filename: absSrc("js/ui/modal.js") });
  let prevented = false;
  const e = { key: "Escape", keyCode: 27, preventDefault() { prevented = true; }, stopPropagation() {} };
  ctx.window.TopModal.onEscape(e);
  return { clicks, prevented };
}

test("Results with the Garage door: Escape presses res-garage", () => {
  const r = rig({ "data-esc": "none", "data-esc-close": "res-garage" });
  assert.deepEqual(r.clicks, ["res-garage"]);
  assert.equal(r.prevented, true);
});

test("Results without the door still swallows Escape and presses nothing", () => {
  const r = rig({ "data-esc": "none" });
  assert.deepEqual(r.clicks, []);
  assert.equal(r.prevented, true);
});

// #14018: the race is already saved, so Back/Esc/pad B on Results presses MENU. The shipped
// markup names res-menu; tt-garage-door-flow-vm pins ttGarageDoor restoring it.
test("Results as shipped: Escape presses MENU (#res-menu)", () => {
  const html = fs.readFileSync(`${ROOT}/index.html`, "utf8");
  const tag = html.match(/<dialog id="results"[^>]*>/)[0];
  const attr = (k) => (tag.match(new RegExp(`${k}="([^"]*)"`)) || [])[1];
  assert.equal(attr("data-esc-close"), "res-menu");
  const r = rig({ "data-esc": attr("data-esc"), "data-esc-close": attr("data-esc-close") }, "res-menu");
  assert.deepEqual(r.clicks, ["res-menu"]);
  assert.equal(r.prevented, true);
});

