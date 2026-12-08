// dom-pressed-roving.test.mjs — Dom.paintPressed and Dom.rovingStep (#7151 UI row; #6455 rows 1 + 5).
// The table is the behaviour of the hand-written copies they replace: the select-screen
// filter chips and the PHOTO STUDIO lighting tabs wrapped ArrowLeft/ArrowRight and
// jumped on Home/End. appearance-opts' accent chips CLAMP and also take Up/Down: that
// copy disagrees on purpose and stays local (#7151 PR body), not unified silently.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/ui/dom.js"), "utf8");

function load() {
  const ctx = vm.createContext({});
  vm.runInContext(SRC + "\n;globalThis.Dom = Dom;", ctx, { filename: absSrc("js/ui/dom.js") });
  return ctx.Dom;
}

test("Dom.rovingStep: wrap on the arrows, Home/End jump, other keys null", () => {
  const { rovingStep } = load();
  // [key, at, count, want]
  const table = [
    ["ArrowRight", 0, 4, 1], ["ArrowRight", 3, 4, 0], ["ArrowLeft", 0, 4, 3], ["ArrowLeft", 2, 4, 1],
    ["Home", 2, 4, 0], ["End", 0, 4, 3], ["ArrowRight", 0, 1, 0], ["ArrowLeft", 0, 1, 0],
    ["ArrowUp", 1, 4, null], ["ArrowDown", 1, 4, null], ["Enter", 1, 4, null], [" ", 1, 4, null],
  ];
  for (const [key, at, count, want] of table) {
    assert.equal(rovingStep(key, at, count), want, `rovingStep(${JSON.stringify(key)}, ${at}, ${count})`);
  }
});

test("Dom.paintPressed writes one spelling from a truthy state", () => {
  const { paintPressed } = load();
  const attrs = {};
  const node = { setAttribute: (k, v) => { attrs[k] = v; } };
  for (const [on, want] of [[true, "true"], [false, "false"], [1, "true"], [0, "false"], [null, "false"], ["x", "true"]]) {
    paintPressed(node, on);
    assert.equal(attrs["aria-pressed"], want, `paintPressed(${JSON.stringify(on)})`);
  }
  // The VM realm has its own TypeError, so match the name, not the constructor.
  assert.throws(() => paintPressed(null, true), { name: "TypeError" }, "a null element throws, like the copies");
});
