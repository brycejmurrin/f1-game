// The GPU check's static server must not serve outside the repo (#12399 T1).
// tools/gfx/gpu-game-check.mjs runs a whole browser session at top level, so it
// cannot be imported: this lifts `resolveStatic` out of its source text and runs
// it with the real node:path functions it names.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "tools/gfx/gpu-game-check.mjs"), "utf8");

function loadResolveStatic() {
  const m = SRC.match(/^function resolveStatic\(root, rawUrl\) \{[\s\S]*?^\}$/m);
  assert.ok(m, "gpu-game-check.mjs no longer defines a top-level function resolveStatic(root, rawUrl)");
  // eslint-disable-next-line no-new-func
  return new Function("join", "relative", "isAbsolute", "sep", `${m[0]}\nreturn resolveStatic;`)(
    path.join, path.relative, path.isAbsolute, path.sep);
}

test("resolveStatic: a sibling directory sharing the root's prefix is refused", () => {
  const resolveStatic = loadResolveStatic();
  const name = path.basename(ROOT);
  assert.equal(resolveStatic(ROOT, `/..%2f${name}-x/a`), null);
  assert.equal(resolveStatic(ROOT, `/../${name}-x/a`), null);
  assert.equal(resolveStatic(ROOT, "/..%2f..%2fetc/passwd"), null);
});

test("resolveStatic: dotfiles and dot directories are refused", () => {
  const resolveStatic = loadResolveStatic();
  assert.equal(resolveStatic(ROOT, "/.git/config"), null);
  assert.equal(resolveStatic(ROOT, "/.env"), null);
  assert.equal(resolveStatic(ROOT, "/tools/%2egit/x"), null);
});

test("resolveStatic: a malformed escape is null, not a throw", () => {
  assert.equal(loadResolveStatic()(ROOT, "/%E0%A4%A"), null);
});

test("resolveStatic: repo files resolve, / is index.html, the query is dropped", () => {
  const resolveStatic = loadResolveStatic();
  assert.equal(resolveStatic(ROOT, "/index.html"), path.join(ROOT, "index.html"));
  assert.equal(resolveStatic(ROOT, "/"), path.join(ROOT, "index.html"));
  assert.equal(resolveStatic(ROOT, "/tools/serve.mjs?v=1"), path.join(ROOT, "tools", "serve.mjs"));
});
