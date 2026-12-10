// The garage pit board centres its three text lines on the board (#10169).
//
// paintDress places the board header, the two driver numbers and the two
// driver codes at D_BOARD.x + D_BOARD.w / 2. The team wordmark painted just
// before it sets textAlign "left" and nothing reset it, so every board line
// started at the board's centre and ran off its right half. A recording 2D
// context captures textAlign at each fillText; the board lines are the calls
// whose x is the board's centre.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const BOARD_CX = 512 + 256 / 2;   // D_BOARD = { x: 512, w: 256 } in js/garage/scene-dress.js

function paint() {
  const calls = [];
  const state = { textAlign: "start" };
  const ctx2d = new Proxy(state, {
    get(t, k) {
      if (k === "fillText") return (text, x, y) => calls.push({ text: String(text), x, y, align: t.textAlign });
      if (k === "measureText") return () => ({ width: 10 });
      if (k === "createLinearGradient" || k === "createRadialGradient") return () => ({ addColorStop() {} });
      if (k === "getImageData") return () => ({ data: new Uint8ClampedArray(4) });
      if (k in t) return t[k];
      return () => undefined;
    },
    set(t, k, v) { t[k] = v; return true; },
  });
  const document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) };
  const ctx = vm.createContext({
    document, LiveryTex: {}, console, Math, Object, Array, Number, String, JSON, Float32Array, Uint16Array,
    Uint32Array, isFinite, parseFloat, parseInt, Date,
    Log: { info() {}, warn() {}, error() {}, debug() {}, enabled: () => false },
  });
  for (const f of ["js/track/core/geom.js", "js/track/core/pit.js", "js/garage/scene-prims.js", "js/garage/scene-dress.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const GarageDress = vm.runInContext("GarageDress", ctx);
  const team = { id: "mclaren", name: "McLaren", short: "MCL",
                 drivers: [{ name: "A", code: "AAA", num: 4 }, { name: "B", code: "BBB", num: 81 }] };
  GarageDress.paintDress(team, { c1: [0.95, 0.45, 0.05], c2: [0.05, 0.05, 0.06] }, null);
  return calls;
}

test("pit board header, numbers and codes are drawn centre-aligned at the board's centre x", () => {
  const board = paint().filter((c) => c.x === BOARD_CX);
  assert.deepEqual(board.map((c) => c.text), ["MCL", "4", "AAA", "81", "BBB"]);
  for (const c of board) assert.equal(c.align, "center", `"${c.text}" drawn with textAlign ${c.align}`);
});
