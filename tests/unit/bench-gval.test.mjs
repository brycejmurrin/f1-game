// bench.html reads the framed game's GLX without eval: the page CSP has no 'unsafe-eval', so a win.eval reader threw,
// was swallowed, and every BENCHMARK report said backend "unknown" with a null lamp state (#10850).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const HTML = readFileSync(join(ROOT, "bench.html"), "utf8");
const SCRIPT = HTML.replace(/<!--[\s\S]*?-->/g, "").replace(/^\s*\/\/.*$/gm, "");

test("bench.html makes no eval call (CSP has no 'unsafe-eval')", () => {
  assert.doesNotMatch(SCRIPT, /\beval\s*\(|\bnew\s+Function\s*\(/);
});

function loadGcall() {
  const m = HTML.match(/function gcall\(win, name, method\) \{[\s\S]*?\n\}\n/);
  assert.ok(m, "gcall is defined in bench.html");
  return vm.runInNewContext(m[0] + ";gcall", {}, { filename: absSrc("bench.html") });
}

test("gcall returns the method's value from the frame's window", () => {
  const gcall = loadGcall();
  const win = { GLX: { backendState: () => ({ api: "webgpu" }), lampShadowState: () => ({ arms: 3 }) } };
  assert.equal(gcall(win, "GLX", "backendState").api, "webgpu");
  assert.equal(gcall(win, "GLX", "lampShadowState").arms, 3);
});

test("gcall is null when GLX, the method, or the call is missing or throws", () => {
  const gcall = loadGcall();
  assert.equal(gcall({}, "GLX", "backendState"), null);
  assert.equal(gcall({ GLX: {} }, "GLX", "backendState"), null);
  assert.equal(gcall({ GLX: { backendState: () => { throw new Error("x"); } } }, "GLX", "backendState"), null);
});
