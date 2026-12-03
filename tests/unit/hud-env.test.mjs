// HudEnv (#7924 member 3; #7401 P4, P5; #7344 item 4): UiScale.env() is the ONE reader of
// --ui-scale / --hud-scale / --hud-btn-scale on <html>. Pins the snapshot contract (inline vs
// cascade, frozen, `rev` still on a no-op) and that the HUD and menu files no longer parse the
// three variables by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { loadUiScale } from "../helpers/ui-scale-load.mjs";

const ROOT = new URL("../../", import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, ROOT), "utf8");

function load({ inline = {}, computed = null } = {}) {
  const style = { ...inline };
  const decl = (o) => ({ getPropertyValue: (k) => (o[k] === undefined ? "" : String(o[k])) });
  const ctx = {
    document: { documentElement: { style: decl(style) } },
    Log: { info() {}, warn() {} },
  };
  if (computed) ctx.getComputedStyle = () => decl({ ...computed, ...style });
  vm.createContext(ctx);
  loadUiScale(ctx);   // the named-filename load (vm-filename-lint, tree.vmSrcLoads)
  ctx.UiScale = vm.runInContext("UiScale", ctx);
  return { UiScale: ctx.UiScale, style };
}

test("env() reads the inline wishes; 0 = unset", () => {
  const { UiScale } = load({ inline: { "--hud-scale": "1.5" } });
  const e = UiScale.env();
  assert.equal(e.hud, 1.5);
  assert.equal(e.ui, 0);
  assert.equal(e.btn, 0);
  assert.equal(e.css, false);
  assert.ok(Object.isFrozen(e));
});

test("env(true) reads the cascade; inline wins, the media default fills the rest", () => {
  const { UiScale } = load({ inline: { "--ui-scale": "0.61" }, computed: { "--ui-scale": "0.7", "--hud-scale": "1", "--hud-btn-scale": "" } });
  const e = UiScale.env(true);
  assert.deepEqual([e.ui, e.hud, e.btn, e.css], [0.61, 1, 0, true]);
  assert.equal(UiScale.current(), 0.61);
});

test("no CSSOM: env(true) is all 0 and current() is 1 (the old `|| 1` fallback)", () => {
  const { UiScale } = load();
  const e = UiScale.env(true);
  assert.deepEqual([e.ui, e.hud, e.btn], [0, 0, 0]);
  assert.equal(UiScale.current(), 1);
});

test("rev does not move on a no-op; it moves when a value changes", () => {
  const { UiScale, style } = load({ inline: { "--hud-scale": "1.2" } });
  const a = UiScale.env(), b = UiScale.env();
  assert.equal(a, b, "a no-op read hands back the same snapshot");
  style["--hud-scale"] = "1.3";
  const c = UiScale.env();
  assert.notEqual(c.rev, a.rev);
  assert.equal(c.hud, 1.3);
  assert.equal(UiScale.env(), c);
});

test("the size variables have one reader: no hand parse left in the HudEnv call sites", () => {
  const files = ["js/ui/hud.js", "js/ui/hud-layout.js", "js/ui/hud-relative.js", "js/ui/hud-minimap.js",
    "js/ui/title-layout.js", "js/ui/look-avail.js", "js/editor/designer.js", "js/garage/setup-sheet.js"];
  const hand = /getPropertyValue\(\s*["']--(?:hud|ui)-scale["']\s*\)|--ui-scale\\s\*:/;
  for (const f of files) assert.ok(!hand.test(read(f)), `${f} parses a size variable by hand; read UiScale.env()`);
  // sheet-shape.js keeps ONE: classifyBody() runs at its own eval, before game.js applies UI SIZE (its comment).
  const left = read("js/ui/sheet-shape.js").match(/getPropertyValue\(\s*["']--ui-scale["']\s*\)/g) || [];
  assert.equal(left.length, 1, "sheet-shape.js: only classifyBody's read remains");
});
