"use strict";
// The pieces both track VM loaders build their sandbox from (#7408 row 14, first carve):
// @doc Shared sandbox, console stub, `runFile`, load plan and assets default for the two track VM loaders.
// @skill agent-view
// tools/track/verify-track.cjs and tools/lib/track-build-vm.cjs. Each keeps its own GLX stub; the assets
// default and the load list live here as named values (ASSETS_DEFAULT, trackLoadPlan) so the fold of the two
// buildContext()s (#7935 m5 row 14, 2-3 PRs) can move verify-track onto track-build-vm without re-deriving them.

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

/**
 * Each loader's `opts.assets` default, recorded rather than flipped (#7408 row 14). verify-track opts IN: ~50
 * suites reuse its context for numbers measured without the baked pack, and only its CLI guard (verifyTrack,
 * --all, --custom) asks for it. track-build-vm opts OUT: its audits were blind to all 36 baked models until the
 * pack went in. Changing either default re-measures those suites first.
 */
const ASSETS_DEFAULT = Object.freeze({ verifyTrack: false, trackBuildVm: true });

/** Give the sandbox the baked asset pack, as a browser build has it (without `Assets`, bakedModel() returns false). */
function installAssets(sandbox, on) {
  if (on) sandbox.Assets = require("./pack-assets.cjs").packAssets();
  return sandbox;
}

const BUILD_PROPS_ENTRY = "js/track/scenery/build-props.js";
const TRACKS_ENTRY = "js/track/tracks.js";

/**
 * The run list for `manifest.TRACK_VM`, "@circuits" expanded to every circuit def (CIRCUITS order, never
 * readdir: the GENERATED meta.js would add picker stubs) followed by the split-out scenery closures.
 *   order "manifest" (verify-track): TRACK_VM as written; `split` is files.length.
 *   order "wrapped" (track-build-vm): every engine file except build-props.js and tracks.js, then `split` (where
 *     the caller installs its TrackGeom emitter wrappers), then the circuits, the scenery, build-props.js and
 *     tracks.js. Both of those destructure TrackGeom at load time, so the wrappers must already be in place.
 * The two orders run the same files; they differ only in where build-props.js and circuit-elevations.js fall
 * relative to the circuit defs (pinned in tests/unit/float-audit-harness.test.mjs).
 * @returns {{ files: string[], split: number }}
 */
function trackLoadPlan(manifest, { order = "manifest" } = {}) {
  const circuits = [...manifest.CIRCUITS.map((id) => manifest.circuitPath(id)), ...manifest.LAZY_SCENERY];
  if (order === "manifest") {
    const files = manifest.TRACK_VM.flatMap((e) => (e === "@circuits" ? circuits : [e]));
    return { files, split: files.length };
  }
  if (order !== "wrapped") throw new Error(`trackLoadPlan: unknown order ${JSON.stringify(order)}`);
  const prelude = manifest.TRACK_VM.filter((e) => e !== "@circuits" && e !== TRACKS_ENTRY && e !== BUILD_PROPS_ENTRY);
  return { files: [...prelude, ...circuits, BUILD_PROPS_ENTRY, TRACKS_ENTRY], split: prelude.length };
}

module.exports = { consoleStub, trackSandbox, makeRunFile, ASSETS_DEFAULT, installAssets, trackLoadPlan, BUILD_PROPS_ENTRY, TRACKS_ENTRY };
