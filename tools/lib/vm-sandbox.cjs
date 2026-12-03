"use strict";
// The pieces both track VM loaders build their sandbox from (#7408 row 14, first carve):
// @doc Shared sandbox, console stub and `runFile` for the two track VM loaders (`verify-track.cjs`, `track-build-vm.cjs`).
// @skill agent-view
// tools/track/verify-track.cjs and tools/lib/track-build-vm.cjs. Each keeps its own GLX stub, assets
// default (opt-in in verify-track, opt-out in track-build-vm: ~50 suites measured without the pack) and
// load list; folding the two buildContext()s into one is the rest of the row.

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const noop = () => {};

/** A console that never prints; `warn` and `error` go to `keep` when given (verify-track captures them). */
function consoleStub(keep) {
  const k = keep || noop;
  return { log: noop, warn: k, error: k, info: noop, debug: noop, trace: noop, assert: noop, group: noop,
    groupEnd: noop, table: noop, dir: noop, count: noop, time: noop, timeEnd: noop };
}

/** The browser globals the engine scripts read, plus `GLX` and a console; `window` aliases the sandbox. */
function trackSandbox(GLX, console) {
  const sandbox = {
    Math, Array, Float32Array, Float64Array, Uint16Array, Uint32Array, Object, JSON,
    isNaN, isFinite, parseInt, parseFloat,
    GLX,
    console: console || consoleStub(),
  };
  // Many IIFEs reference `window.Foo`.
  sandbox.window = sandbox;
  return sandbox;
}

/**
 * runFile(relPath) for `ctx`: top-level `const` (column 0) becomes `var` so each global lands on the
 * sandbox (a VM `const` is not visible as ctx.Foo). `absFilename` names the run by absolute path, so V8
 * coverage attributes it to the source file.
 */
function makeRunFile(ctx, root, { absFilename = false } = {}) {
  return function runFile(relPath) {
    const file = path.join(root, relPath);
    const src = fs.readFileSync(file, "utf8").replace(/^const\b/gm, "var");
    vm.runInContext(src, ctx, { filename: absFilename ? file : relPath });
  };
}

module.exports = { consoleStub, trackSandbox, makeRunFile };
