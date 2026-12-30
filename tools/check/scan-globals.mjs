#!/usr/bin/env node
// @doc Derives the REAL global-reference graph of the IIFE build (espree/eslint-scope): assigns, eval-time reads, edges.
// @skill check-changes
/**
 * scan-globals.mjs — derive the REAL global-reference graph of the IIFE build.
 *
 *   node tools/check/scan-globals.mjs             # scan, print summary, write artifacts/dep-graph.json
 *   node tools/check/scan-globals.mjs --check     # + assert manifest FULL order is a valid toposort
 *                                           #   of the derived eval-time edges, and report which
 *                                           #   HARD_EDGES / DEFERRED_EDGES rows are derivable
 *   node tools/check/scan-globals.mjs --json      # print the graph JSON to stdout instead of a summary
 *
 * Bedrock Phase 0 ("Observe" — docs/research/ARCHITECTURE-REDESIGN-2026-08.md).
 * Every js/ file is a "use strict" IIFE assigning one global; load order is
 * hand-maintained in tools/manifest.cjs with HARD_EDGES naming the eval-time
 * dependencies. Nothing derived those edges from the code until now. This
 * scanner parses every FULL + DEFERRED + LAZY_AGENT + LAZY_RACE + LAZY_SCENERY
 * + LAZY_DATA + LAZY_NET file with espree, resolves references
 * with eslint-scope, and reports per file:
 *
 *   assigns      globals the file creates AT EVAL TIME. Two idioms:
 *                  - Program-level declarations (`const Log = (function(){…})()`,
 *                    `const M4 = …; const V3 = …` — top-level const/let/var IS a
 *                    global lexical binding across classic scripts)
 *                  - window/globalThis property writes executed during evaluation
 *                    (`window.PhysicsConsts = {…}`, the circuits'
 *                    `(window.TrackDefs = window.TrackDefs || []).push(…)`, the
 *                    shader files' `window.GLXShaders = Object.assign(…)`)
 *   assignsCall  window-property writes that only happen inside functions invoked
 *                later (e.g. tlx.js's debug `window.scene = …`, apex.js exposing
 *                `__apex` inside create()).
 *   evalReads    module globals referenced DURING evaluation — destructures like
 *                tracks.js's `const {…} = TrackGeom`, template-literal shader
 *                interpolation, window.X reads at the top level. This is the
 *                class of dependency HARD_EDGES records: violating one is a
 *                ReferenceError (or silent undefined for window.X) at load.
 *   callReads    module globals referenced only inside deferred function bodies.
 *   typeofReads  reads guarded by `typeof X` — safe on an absent global, so they
 *                are NOT ordering constraints (gfx.js probing TLX/WGX). Includes
 *                reads in the arm a `typeof X` test proves defined
 *                (`typeof X === "undefined" ? null : X.y`, `typeof X !== "undefined" && X.y`).
 *
 * EVAL vs CALL: a reference is eval-time when every enclosing function is an
 * immediately-invoked function expression (callee of its parent CallExpression).
 * game.js's `(async function(){…})()` wrapper counts as eval-time throughout —
 * conservative, and safe only because game.js loads LAST (asserted in --check).
 *
 * EVIDENCE, NEVER A PRUNER. Known false-negative classes, surfaced rather than
 * silently missed:
 *   - `window[expr]` / `globalThis[expr]` with a non-literal key cannot be
 *     resolved statically -> listed per site under `unscannable`.
 *   - a function VALUE passed to a runner that calls it during evaluation
 *     (`[…].forEach(fn)` at top level) is classified call-time, not eval-time.
 * So: absence of a derived edge is NOT proof no dependency exists. Do not
 * delete a manifest edge on this scanner's word alone; the --check report
 * (derived-eval / call-time-only / underivable per HARD_EDGES row) is the
 * evidence trail for the Phase-2 EVAL_EDGES/CALL_EDGES split.
 *
 * Output: artifacts/dep-graph.json (gitignored). Consumers that need the scan
 * live (tests/unit/global-registry.test.mjs) import scanRepo() and never read
 * the artifact — a fresh clone needs no artifacts/ state.
 *
 * Exit codes: 0 clean; 1 parse failure or (--check) a toposort violation.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import * as espree from "espree";
import * as eslintScope from "eslint-scope";
import { isMain } from "../lib/is-main.mjs";
import { cachedResult, linterVersion } from "../lib/lint-cache.mjs";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const manifest = require(path.join(ROOT, "tools", "manifest.cjs"));

// ---------------------------------------------------------------------------
// Environment names: reads of these are host/builtin references, not module
// dependencies. Anything unresolved that is neither here nor assigned by a
// scanned file lands in `externalReads` — the "reading an undeclared global"
// finding. Generous on purpose; a stale entry here only mutes a finding.
const ENV = new Set([
  // ECMAScript builtins
  "Object", "Array", "String", "Number", "Boolean", "Math", "JSON", "Date",
  "RegExp", "Error", "TypeError", "RangeError", "SyntaxError", "EvalError",
  "ReferenceError", "URIError", "AggregateError", "Promise", "Symbol", "Proxy",
  "Reflect", "Map", "Set", "WeakMap", "WeakSet", "WeakRef", "FinalizationRegistry",
  "Function", "BigInt", "Infinity", "NaN", "undefined", "globalThis",
  "parseInt", "parseFloat", "isNaN", "isFinite", "eval",
  "encodeURIComponent", "decodeURIComponent", "encodeURI", "decodeURI",
  "escape", "unescape", "structuredClone", "queueMicrotask", "Intl", "Atomics",
  "ArrayBuffer", "SharedArrayBuffer", "DataView", "Float32Array", "Float64Array",
  "Int8Array", "Int16Array", "Int32Array", "Uint8Array", "Uint8ClampedArray",
  "Uint16Array", "Uint32Array", "BigInt64Array", "BigUint64Array",
  // browser / DOM / Web APIs
  "window", "self", "document", "navigator", "location", "history", "screen",
  "console", "alert", "confirm", "prompt", "localStorage", "sessionStorage",
  "indexedDB", "caches", "crypto", "performance", "fetch", "Request", "Response",
  "Headers", "AbortController", "AbortSignal", "URL", "URLSearchParams",
  "Blob", "File", "FileReader", "FormData", "TextEncoder", "TextDecoder",
  "WebSocket", "XMLHttpRequest", "EventSource", "BroadcastChannel",
  "setTimeout", "clearTimeout", "setInterval", "clearInterval",
  "requestAnimationFrame", "cancelAnimationFrame", "requestIdleCallback",
  "getComputedStyle", "matchMedia", "devicePixelRatio", "innerWidth", "innerHeight",
  "addEventListener", "removeEventListener", "dispatchEvent", "open", "close",
  "Event", "CustomEvent", "ErrorEvent", "MessageChannel", "MessagePort",
  "MutationObserver", "ResizeObserver", "IntersectionObserver", "PerformanceObserver",
  "DOMParser", "XMLSerializer", "Node", "Element", "HTMLElement", "HTMLCanvasElement",
  "HTMLInputElement", "HTMLAnchorElement", "HTMLVideoElement", "HTMLImageElement", "HTMLAudioElement",
  "SVGElement", "DocumentFragment", "Range", "Selection", "NodeFilter",
  "Image", "Audio", "Option", "OffscreenCanvas", "ImageData", "ImageBitmap",
  "createImageBitmap", "Path2D", "CanvasRenderingContext2D",
  "WebGLRenderingContext", "WebGL2RenderingContext", "WebGLTexture",
  "AudioContext", "webkitAudioContext", "OfflineAudioContext", "AudioWorkletNode",
  "AnalyserNode", "GainNode", "OscillatorNode", "MediaStream",
  "MediaStreamTrack", "MediaRecorder", "MediaSource", "MediaMetadata",
  "RTCPeerConnection", "RTCSessionDescription", "RTCIceCandidate",
  "BarcodeDetector", "Notification", "Worker", "SharedWorker", "ServiceWorker",
  "GamepadEvent", "Gamepad", "TouchEvent", "PointerEvent", "KeyboardEvent",
  "MouseEvent", "WheelEvent", "DragEvent", "FocusEvent", "InputEvent",
  "DeviceOrientationEvent", "DeviceMotionEvent", "ScreenOrientation",
  "DOMMatrix", "DOMPoint", "DOMRect", "FontFace", "CSS", "CSSStyleSheet",
  "visualViewport", "speechSynthesis", "SpeechSynthesisUtterance",
  "IDBKeyRange", "IDBObjectStore", "IDBDatabase",
  "btoa", "atob", "frames", "top", "parent", "origin", "name", "opener",
  "scrollTo", "scrollBy", "scrollX", "scrollY", "pageXOffset", "pageYOffset",
  "customElements", "reportError", "postMessage", "focus", "blur", "print", "stop",
  "CompressionStream", "DecompressionStream", "orientation",
  // WebGPU host constants (js/render/webgpu/wgx.js)
  "GPUBufferUsage", "GPUDevice", "GPUColorWrite", "GPUMapMode", "GPUShaderStage", "GPUTextureUsage",
  // Node-side hosts the same files run under (track-build VM, tools)
  "process", "global", "require", "module", "exports", "Buffer",
  "__dirname", "__filename",
  // vendored / injected libraries the deferred backends expect
  "THREE", "RAPIER",
]);

const WINDOW_ALIASES = new Set(["window", "globalThis", "self"]);

// ---------------------------------------------------------------------------
// AST helpers.

const VISITOR_KEYS = espree.VisitorKeys;

/** Annotate child->parent so scope references can be classified by position, and
 *  return every member access on a window alias, in visit order. One pass over the
 *  parser's own child keys: walking Object.keys() of every node, twice, was over a
 *  quarter of the scan (#15430). An unknown node type falls back to its own keys. */
function annotateParents(ast) {
  const windowMembers = [];
  (function visit(node, parent) {
    node.parent = parent;
    if (node.type === "MemberExpression" && node.object.type === "Identifier" && WINDOW_ALIASES.has(node.object.name))
      windowMembers.push(node);
    for (const k of VISITOR_KEYS[node.type] || Object.keys(node)) {
      if (k === "parent") continue;
      const child = node[k];
      if (Array.isArray(child)) { for (const n of child) if (n && typeof n.type === "string") visit(n, node); }
      else if (child && typeof child.type === "string") visit(child, node);
    }
  })(ast, null);
  return windowMembers;
}

/** 1-based line of a source offset, counting the line terminators the parser counts. */
const lineAt = (src, offset) => src.slice(0, offset).split(/\r\n|[\n\r\u2028\u2029]/).length;

const FN_TYPES = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

function nearestFunction(node) {
  for (let n = node; n; n = n.parent) if (FN_TYPES.has(n.type)) return n;
  return null;
}

/** An IIFE: a function expression that is the callee of its own CallExpression.
 *  (espree elides parentheses, so `(function(){})()` parents directly.) */
function isIife(fn) {
  return fn.type !== "FunctionDeclaration" &&
         fn.parent && fn.parent.type === "CallExpression" && fn.parent.callee === fn;
}

/** True when `node` executes during the file's initial evaluation: every
 *  enclosing function is an IIFE. An async IIFE counts (see header caveat). */
function isEvalTime(node) {
  for (let fn = nearestFunction(node); fn; fn = nearestFunction(fn.parent)) {
    if (!isIife(fn)) return false;
  }
  return true;
}

function isTypeofGuarded(idNode) {
  return (idNode.parent &&
          idNode.parent.type === "UnaryExpression" && idNode.parent.operator === "typeof") ||
         isBehindTypeofTest(idNode);
}

const UNDEF = (n) => n && n.type === "Literal" && n.value === "undefined";
const TYPEOF_OF = (n, name) => n && n.type === "UnaryExpression" && n.operator === "typeof" &&
  n.argument.type === "Identifier" && n.argument.name === name;

/** True when `test` evaluating to `truthy` proves global `name` is defined:
 *  `typeof X !== "undefined"` (truthy), `typeof X === "undefined"` (falsy), through `&&`, `||` and `!`. */
function provesDefined(test, name, truthy) {
  if (!test) return false;
  if (test.type === "UnaryExpression" && test.operator === "!") return provesDefined(test.argument, name, !truthy);
  if (test.type === "LogicalExpression") {
    if (test.operator === "&&" && truthy) return provesDefined(test.left, name, true) || provesDefined(test.right, name, true);
    if (test.operator === "||" && !truthy) return provesDefined(test.left, name, false) || provesDefined(test.right, name, false);
    return false;
  }
  if (test.type !== "BinaryExpression") return false;
  const pair = TYPEOF_OF(test.left, name) ? test.right : TYPEOF_OF(test.right, name) ? test.left : null;
  if (!UNDEF(pair)) return false;
  if (test.operator === "!==" || test.operator === "!=") return truthy;
  if (test.operator === "===" || test.operator === "==") return !truthy;
  return false;
}

/** A read only reached when a `typeof X` test has proved X defined: the guarded arm of a ternary or `if`,
 *  or the right side of `typeof X !== "undefined" && X…` (#7405: screen-regions.js's SettingsNav,
 *  touch-button-actions.js's GameStore). Safe on an absent global, so not an ordering constraint. */
function isBehindTypeofTest(idNode) {
  const name = idNode.name;
  for (let child = idNode, p = idNode.parent; p; child = p, p = p.parent) {
    if (p.type === "ConditionalExpression" || p.type === "IfStatement") {
      if (child === p.consequent && provesDefined(p.test, name, true)) return true;
      if (child === p.alternate && provesDefined(p.test, name, false)) return true;
    } else if (p.type === "LogicalExpression" && child === p.right) {
      if (p.operator === "&&" && provesDefined(p.left, name, true)) return true;
      if (p.operator === "||" && provesDefined(p.left, name, false)) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Per-file scan.

const SET_FIELDS = ["assigns", "assignsCall", "evalReads", "callReads", "typeofReads"];
const SCAN_VERSION = `${linterVersion(import.meta.url)}-${eslintScope.version}`;

/** scanSourceUncached through the shared result cache (tools/lib/lint-cache.mjs): same record, one parse per
 *  (scanner, file, source) across processes. Several guard files and CLI children scan the same tree (#15430).
 *  @returns per-file record; `reads` are raw name sets, filtered later. */
export function scanSource(src, file) {
  const plain = cachedResult({ namespace: "scan-globals", version: SCAN_VERSION, file, src }, () => {
    const rec = scanSourceUncached(src, file);
    for (const k of SET_FIELDS) rec[k] = [...rec[k]];
    return rec;
  });
  for (const k of SET_FIELDS) plain[k] = new Set(plain[k]);
  return plain;
}

export function scanSourceUncached(src, file) {
  const ast = espree.parse(src, { ecmaVersion: "latest", sourceType: "script", range: true });
  const windowMembers = annotateParents(ast);
  const sm = eslintScope.analyze(ast, { ecmaVersion: 2023, sourceType: "script" });
  const globalScope = sm.globalScope;

  const assigns = new Set();        // eval-time global creation
  const assignsCall = new Set();    // window.X writes inside deferred functions
  const evalReads = new Set();
  const callReads = new Set();
  const typeofReads = new Set();
  const unscannable = [];           // dynamic window[<expr>] sites
  const bracketLiteral = [];        // window["X"] sites (resolved, but flagged)

  // (a) Program-level declarations: the classic-script global bindings.
  for (const node of ast.body) {
    if (node.type === "VariableDeclaration") {
      for (const d of node.declarations) if (d.id.type === "Identifier") assigns.add(d.id.name);
    } else if (node.type === "FunctionDeclaration" || node.type === "ClassDeclaration") {
      if (node.id) assigns.add(node.id.name);
    }
  }

  // (b) Unresolved identifier references (eslint-scope `through` on the global
  // scope): reads of other files' lexical globals, implicit-global writes.
  const unresolvedIds = new Set();                  // identifier NODES, for (c)
  for (const ref of globalScope.through) unresolvedIds.add(ref.identifier);
  for (const ref of globalScope.through) {
    const id = ref.identifier;
    const nm = id.name;
    if (WINDOW_ALIASES.has(nm)) continue;          // handled via member walk
    const evalT = isEvalTime(id);
    if (ref.isWrite()) {
      (evalT ? assigns : assignsCall).add(nm);
      if (!ref.isRead()) continue;                  // pure write
    }
    if (isTypeofGuarded(id)) { typeofReads.add(nm); continue; }
    (evalT ? evalReads : callReads).add(nm);
  }

  // (c) window/globalThis property access: the other assignment idiom, plus
  // the unscannable bracket-access class.
  for (const node of windowMembers) {
    // the object must actually be the HOST object: an unresolved reference,
    // not a local `self`/`window` shadow (transport.js's `const self = {…}`
    // endpoints were the measured false positive)
    if (!unresolvedIds.has(node.object)) continue;
    let nm = null;
    if (!node.computed && node.property.type === "Identifier") {
      nm = node.property.name;
    } else if (node.computed && node.property.type === "Literal" && typeof node.property.value === "string") {
      nm = node.property.value;
      bracketLiteral.push({ line: lineAt(src, node.range[0]), name: nm });
    } else {
      unscannable.push({
        line: lineAt(src, node.range[0]),
        site: src.slice(node.range[0], Math.min(node.range[1], node.range[0] + 80)).replace(/\s+/g, " "),
      });
    }
    if (nm !== null && !ENV.has(nm)) {
      const evalT = isEvalTime(node);
      const isWrite = node.parent && node.parent.type === "AssignmentExpression" && node.parent.left === node;
      if (isWrite) (evalT ? assigns : assignsCall).add(nm);
      else if (node.parent && node.parent.type === "UnaryExpression" && node.parent.operator === "typeof") typeofReads.add(nm);
      else (evalT ? evalReads : callReads).add(nm);
    }
  }

  return { file, assigns, assignsCall, evalReads, callReads, typeofReads, unscannable, bracketLiteral };
}

// ---------------------------------------------------------------------------
// Repo scan.

/** Every lazy roster the scan covers, one name per bundle: a bundle is loaded
 *  on its own (ensureX), so provider-before-reader is checked bundle by bundle. */
export const LAZY_BUNDLES = ["LAZY_AGENT", "LAZY_RACE", "LAZY_RACE_SESSION", "LAZY_TRACK_BUILD", "LAZY_GARAGE_EXTERIOR",
  "LAZY_CIRCUIT", "LAZY_SCENERY", "LAZY_DATA", "LAZY_NET", "LAZY_AUDIO", "LAZY_EDITOR", "LAZY_XR", "LAZY_CAM_EDITOR",
  "LAZY_CAREER_UI", "LAZY_CAREER", "LAZY_UI_PRESETS", "LAZY_SAVES_DATA", "LAZY_GARAGE_SETUP", "LAZY_RESULTS_SHEET", "LAZY_GFX_HI", "LAZY_PACK_DECODE", "LAZY_DECAL_CACHE",
  "LAZY_PERF", "LAZY_REAL_RACE", "LAZY_LEARN", "LAZY_DRILL_FORK", "LAZY_DEBRIS", "LAZY_DEV"];

export function listFiles(catalog = manifest) {
  // LAZY_AGENT (dev/test surface) + LAZY_RACE (race payload). Both are tagless
  // and injected at runtime, and both ASSIGN globals other files read at call
  // time — light-presets.js assigns window.LightPresets, which light-store.js
  // and game.js read. Leaving a lazy roster out of the scan does not make the
  // read safe, it makes it invisible.
  const lazyBundles = {};
  for (const name of LAZY_BUNDLES) lazyBundles[name] = (catalog[name] || []).slice();
  const lazy = Object.values(lazyBundles).flat();
  return {
    full: catalog.FULL.slice(),
    deferred: Object.fromEntries(Object.entries(catalog.DEFERRED).map(([k, v]) => [k, v.slice()])),
    lazy,
    lazyBundles,
    all: [...catalog.FULL, ...Object.values(catalog.DEFERRED).flat(), ...lazy],
  };
}

/** Scan every FULL + DEFERRED + LAZY_AGENT file. Returns { files, order, assignedBy, graph }. */
export function scanRepo(root = ROOT, { catalog = manifest, scanFile } = {}) {
  const { full, deferred, lazy, lazyBundles, all } = listFiles(catalog);
  const files = new Map();
  const errors = [];
  for (const rel of new Set(all)) {
    const src = scanFile ? null : fs.readFileSync(path.join(root, rel), "utf8");
    try {
      files.set(rel, scanFile ? scanFile(rel) : scanSource(src, rel));
    } catch (e) {
      errors.push({ file: rel, error: String(e && e.message || e) });
    }
  }

  // Which files assign each module global (eval-time assigns only — a global
  // that exists solely as a call-time expando is not a load-order provider).
  const assignedBy = new Map();
  for (const rec of files.values())
    for (const nm of rec.assigns) {
      if (!assignedBy.has(nm)) assignedBy.set(nm, []);
      assignedBy.get(nm).push(rec.file);
    }

  return { full, deferred, lazy, lazyBundles, all, files, assignedBy, errors };
}

/** Serializable graph: reads filtered to module globals; the rest kept as
 *  externalReads evidence. */
export function buildGraph(scan) {
  const { full, deferred, lazy = [], files, assignedBy, errors } = scan;
  const isModuleGlobal = (nm) => assignedBy.has(nm);
  const out = { generatedAt: new Date().toISOString(), fileCount: files.size, errors, files: {}, globals: {}, evalEdges: [] };
  for (const [nm, owners] of [...assignedBy].sort()) out.globals[nm] = owners;

  const index = new Map(full.map((f, i) => [f, i]));
  for (const rel of [...full, ...Object.values(deferred).flat(), ...lazy]) {
    const r = files.get(rel);
    if (!r) continue;
    const filt = (set) => [...set].filter(isModuleGlobal).sort();
    const external = [...r.evalReads, ...r.callReads]
      .filter((nm) => !isModuleGlobal(nm) && !ENV.has(nm)).sort();
    out.files[rel] = {
      assigns: [...r.assigns].sort(),
      assignsCall: filt(r.assignsCall),
      evalReads: filt(r.evalReads),
      callReads: filt(r.callReads),
      typeofReads: filt(r.typeofReads),
      externalReads: [...new Set(external)],
      unscannable: r.unscannable,
      bracketLiteral: r.bracketLiteral,
    };
    // Derived eval edges (provider = first assigner in FULL order; a name the
    // file itself eval-assigns is self-satisfying — the `window.X = window.X
    // || …` accumulator idiom — and emits no edge).
    for (const nm of r.evalReads) {
      if (!isModuleGlobal(nm) || r.assigns.has(nm)) continue;
      const owners = assignedBy.get(nm).filter((f) => index.has(f));
      if (!owners.length) continue; // provided only by a deferred group
      const provider = owners.reduce((a, b) => (index.get(a) <= index.get(b) ? a : b));
      out.evalEdges.push([provider, rel, nm]);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// --check: toposort + manifest-edge coverage.

export function checkGraph(scan) {
  const { full, deferred, lazy = [], lazyBundles = null, files, assignedBy } = scan;
  const index = new Map(full.map((f, i) => [f, i]));
  const deferredSet = new Set(Object.values(deferred).flat());
  const report = { toposort: [], deferredProvided: [], hardEdges: [], deferredEdges: [], lazyEdges: [] };

  // (a) FULL order is a valid topological sort of the derived eval edges:
  // every eval-read has SOME provider at an earlier-or-same index. ("Some",
  // not "all": accumulator globals like GLXShaders/TrackDefs have many
  // writers and the scan does not track which KEYS a reader needs.)
  const check = (rel, orderIndexOf) => {
    const r = files.get(rel);
    if (!r) return;
    for (const nm of r.evalReads) {
      if (!assignedBy.has(nm) || r.assigns.has(nm)) continue;
      const owners = assignedBy.get(nm);
      const ok = owners.some((f) => {
        const oi = orderIndexOf(f);
        return oi !== null && oi <= orderIndexOf(rel);
      });
      if (!ok) {
        if (owners.every((f) => deferredSet.has(f))) {
          report.deferredProvided.push({ file: rel, name: nm, providers: owners });
        } else {
          report.toposort.push({ file: rel, name: nm, providers: owners });
        }
      }
    }
  };
  for (const rel of full) check(rel, (f) => (index.has(f) ? index.get(f) : null));
  for (const group of Object.values(deferred)) {
    const gi = new Map(group.map((f, i) => [f, i]));
    // a deferred file may read anything in FULL (always evaluated first) or
    // anything earlier in its own group.
    for (const rel of group)
      check(rel, (f) => (index.has(f) ? -1 : gi.has(f) ? gi.get(f) : null));
  }
  // Each lazy bundle is its own load: a file may read anything in FULL (always
  // evaluated first) or anything earlier in ITS OWN bundle. A provider that sits
  // in another bundle does not count, however early that bundle is listed. (A
  // caller that passes only the flat `lazy` list gets the old one-bundle check.)
  for (const group of lazyBundles ? Object.values(lazyBundles) : (lazy.length ? [lazy] : [])) {
    const gi = new Map(group.map((f, i) => [f, i]));
    for (const rel of group)
      check(rel, (f) => (index.has(f) ? -1 : gi.has(f) ? gi.get(f) : null));
  }

  // (b) Manifest edge coverage: is each hand-recorded [before, after] pair
  // derivable, and at what strength?
  const classify = (before, after) => {
    const b = files.get(before), a = files.get(after);
    if (!b || !a) return { verdict: "unscanned" };
    const provided = new Set([...b.assigns, ...b.assignsCall]);
    const hit = (set) => [...set].filter((nm) => provided.has(nm));
    const evalHit = hit(a.evalReads);
    if (evalHit.length) return { verdict: "eval", via: evalHit };
    const callHit = hit(a.callReads);
    if (callHit.length) return { verdict: "call-time", via: callHit };
    const typeofHit = hit(a.typeofReads);
    if (typeofHit.length) return { verdict: "typeof-only", via: typeofHit };
    return { verdict: "underivable", via: [] };
  };
  for (const [before, after] of manifest.HARD_EDGES)
    report.hardEdges.push({ before, after, ...classify(before, after) });
  for (const [before, after] of manifest.DEFERRED_EDGES)
    report.deferredEdges.push({ before, after, ...classify(before, after) });
  for (const [before, after] of (manifest.LAZY_EDGES || []))
    report.lazyEdges.push({ before, after, ...classify(before, after) });

  return report;
}

// ---------------------------------------------------------------------------
// Selected classic-script and private-function capability contracts.
// node tools/check/scan-globals.mjs --boundaries [--json]
// Contracts live in tests/data/module-boundaries.json; this mode does not scan
// the global graph or write artifacts. It is an architecture guard, not a
// security sandbox/purity proof: injected effects and alias/data-flow are not
// traced. Function declarations are extracted uniquely and checked in isolation.
// <value> permits a whole capability; <index> permits reviewed collection access.
// Date.parse is allowed explicitly, while ambient clocks remain forbidden.
// API: https://eslint.org/docs/latest/extend/scope-manager-interface
const DENIED = new Set(["window", "globalThis", "self", "eval", "Function", "document", "navigator",
  "fetch", "XMLHttpRequest", "WebSocket", "localStorage", "sessionStorage", "indexedDB", "caches",
  "setTimeout", "setInterval", "requestAnimationFrame", "performance", "crypto"]);

export function readContracts(root = ROOT) {
  const config = JSON.parse(fs.readFileSync(path.join(root, "tests/data/module-boundaries.json"), "utf8"));
  if (config.version !== 1 || !config.modules || !Object.keys(config.modules).length) throw new Error("invalid boundary contracts");
  if (!config.functions || typeof config.functions !== "object") throw new Error("missing function contracts");
  return config;
}

/** Return located violations; unresolved references are checked at ALL execution times. */
export function checkSource(source, contract, file = "<source>") {
  if (!contract || typeof contract.export !== "string" || !contract.globals) throw new Error("invalid module contract");
  for (const [name, members] of Object.entries(contract.globals)) {
    if (DENIED.has(name) || !Array.isArray(members) || members.some((m) => typeof m !== "string" || m === "*")
      || (name === "Date" && (members.length !== 1 || members[0] !== "parse"))) {
      throw new Error(`invalid permitted capability: ${name}`);
    }
  }
  const violations = [];
  const add = (node, rule, detail) => violations.push({ file, line: node.loc.start.line, column: node.loc.start.column + 1, rule, detail });
  let ast;
  try { ast = espree.parse(source, { ecmaVersion: 2022, sourceType: "script", loc: true, range: true }); }
  catch (error) { return [{ file, line: error.lineNumber || 1, column: error.column || 1, rule: "parse", detail: error.message }]; }
  const parents = new Map();
  const writeTargets = new Set();
  // Assignment patterns contain both targets and reads (computed keys/default
  // expressions). Visit only target positions, never all pattern descendants.
  function markTarget(node) {
    if (!node) return;
    if (node.type === "Identifier" || node.type === "MemberExpression") writeTargets.add(node);
    else if (node.type === "ArrayPattern") node.elements.forEach(markTarget);
    else if (node.type === "ObjectPattern") {
      for (const prop of node.properties) markTarget(prop.type === "RestElement" ? prop.argument : prop.value);
    } else if (node.type === "AssignmentPattern") markTarget(node.left);
    else if (node.type === "RestElement") markTarget(node.argument);
  }
  function walk(node, parent) {
    if (!node || typeof node.type !== "string") return;
    if (parent) parents.set(node, parent);
    if (node.type === "AssignmentExpression" || node.type === "ForOfStatement" || node.type === "ForInStatement") markTarget(node.left);
    if (node.type === "UpdateExpression" || (node.type === "UnaryExpression" && node.operator === "delete")) markTarget(node.argument);
    if (node.type === "ThisExpression" || node.type === "ImportExpression") add(node, "escape", `${node.type} is outside this classic-script contract`);
    if (node.type === "MemberExpression") {
      const key = node.computed ? node.property.value : node.property.name;
      if (key === "constructor" || key === "__proto__") add(node, "escape", `reflective ${key} access is outside this contract`);
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) { for (const child of value) walk(child, node); }
      else if (value && typeof value === "object") walk(value, node);
    }
  }
  walk(ast);
  const scopes = eslintScope.analyze(ast, { ecmaVersion: 2022, sourceType: "script", ignoreEval: true });
  const declared = scopes.globalScope.variables.map((v) => v.name);
  if (declared.length !== 1 || declared[0] !== contract.export) add(ast, "exports", `expected sole top-level binding ${contract.export}, found ${declared.join(", ") || "none"}`);
  for (const ref of scopes.globalScope.through) {
    const id = ref.identifier;
    const allowed = Object.hasOwn(contract.globals, id.name) ? contract.globals[id.name] : undefined;
    const parent = parents.get(id);
    let member = "<value>";
    if (parent?.type === "MemberExpression" && parent.object === id) {
      member = parent.computed ? (parent.property.type === "Literal" && typeof parent.property.value === "string" ? parent.property.value : "<index>") : parent.property.name;
    }
    if (DENIED.has(id.name) || !allowed?.includes(member)) add(id, "global", `forbidden capability ${id.name}${member === "<value>" ? "" : `.${member}`}`);
    let target = id;
    while (parents.get(target)?.type === "MemberExpression" && parents.get(target).object === target) target = parents.get(target);
    if (ref.isWrite() || writeTargets.has(target)) {
      add(id, "global-write", `cannot write through global ${id.name}`);
    }
  }
  return violations;
}

/** Check a private declaration with captured names treated as dependencies.
 * Ambiguous/missing declarations fail closed; no arbitrary string/regex slicing.
 */
export function checkFunctionSource(source, name, contract, file = "<source>") {
  let ast;
  try { ast = espree.parse(source, { ecmaVersion: 2022, sourceType: "script", loc: true, range: true }); }
  catch (error) { return [{ file, line: error.lineNumber || 1, column: error.column || 1, rule: "parse", detail: error.message }]; }
  const matches = [];
  function visit(node) {
    if (!node || typeof node.type !== "string") return;
    if (node.type === "FunctionDeclaration" && node.id?.name === name) matches.push(node);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === "object") visit(value);
    }
  }
  visit(ast);
  if (matches.length !== 1) return [{ file, line: 1, column: 1, rule: "function", detail: `expected one declaration ${name}, found ${matches.length}` }];
  const node = matches[0];
  const extracted = "\n".repeat(node.loc.start.line - 1) + " ".repeat(node.loc.start.column) + source.slice(...node.range);
  return checkSource(extracted, { ...contract, export: name }, file).map((v) => ({ ...v, scope: name }));
}

/** Missing sources and parse errors fail closed; no dependency-graph timing inference. */
export function checkRepo(root = ROOT, contracts = readContracts(root)) {
  const violations = [];
  const checked = [];
  for (const file of new Set([...Object.keys(contracts.modules), ...Object.keys(contracts.functions)])) {
    if (!file.startsWith("js/") || file.split("/").includes("..") || !file.endsWith(".js")) throw new Error(`invalid source path: ${file}`);
    let source;
    try { source = fs.readFileSync(path.join(root, file), "utf8"); }
    catch (error) { violations.push({ file, line: 1, column: 1, rule: "source", detail: error.message }); continue; }
    if (contracts.modules[file]) {
      checked.push(file);
      violations.push(...checkSource(source, contracts.modules[file], file));
    }
    for (const [name, contract] of Object.entries(contracts.functions[file] || {})) {
      checked.push(`${file}#${name}`);
      violations.push(...checkFunctionSource(source, name, contract, file));
    }
  }
  return { checked, violations };
}

// ---------------------------------------------------------------------------
// CLI.

function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has("--help") || args.has("-h")) {
    console.log("usage: node tools/check/scan-globals.mjs [--json]\n"
      + "  Scans every shipped script for global writers/readers, prints a summary and writes artifacts/dep-graph.json.\n"
      + "  --boundaries [--json]: check selected capability contracts only; no graph artifact.\n"
      + "  --help: this text; nothing is scanned and no artifact is written.");
    return;
  }
  if (args.has("--boundaries")) {
    try {
      if ([...args].some((arg) => arg !== "--boundaries" && arg !== "--json")) throw new Error("usage: scan-globals.mjs --boundaries [--json]");
      const result = checkRepo();
      if (args.has("--json")) console.log(JSON.stringify(result, null, 2));
      else {
        for (const v of result.violations) console.error(`${v.file}:${v.line}:${v.column} ${v.rule}: ${v.detail}`);
        console.log(`module boundaries: ${result.checked.length} checked, ${result.violations.length} violations`);
      }
      process.exitCode = result.violations.length ? 1 : 0;
    } catch (error) { console.error(error.message); process.exitCode = 1; }
    return;
  }
  const scan = scanRepo();
  if (scan.errors.length) {
    for (const e of scan.errors) console.error(`PARSE FAIL ${e.file}: ${e.error}`);
    process.exit(1);
  }
  const graph = buildGraph(scan);

  const outPath = path.join(ROOT, "artifacts", "dep-graph.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(graph, null, 2) + "\n");

  if (args.has("--json")) { console.log(JSON.stringify(graph, null, 2)); return; }

  const nFiles = graph.fileCount;
  const nGlobals = Object.keys(graph.globals).length;
  const shared = Object.entries(graph.globals).filter(([, o]) => o.length > 1);
  const unscannable = Object.entries(graph.files).filter(([, r]) => r.unscannable.length);
  const external = Object.entries(graph.files).filter(([, r]) => r.externalReads.length);
  console.log(`scan-globals: ${nFiles} files, ${nGlobals} globals, ${graph.evalEdges.length} derived eval edges`);
  console.log(`  multi-writer globals: ${shared.map(([nm, o]) => `${nm}(${o.length})`).join(", ") || "none"}`);
  if (unscannable.length) {
    console.log(`  UNSCANNABLE window[<expr>] sites (evidence gap, listed, never pruned):`);
    for (const [f, r] of unscannable)
      for (const u of r.unscannable) console.log(`    ${f}:${u.line}  ${u.site}`);
  }
  if (external.length) {
    console.log(`  external reads (not assigned by any manifest file, not in ENV):`);
    for (const [f, r] of external) console.log(`    ${f}: ${r.externalReads.join(", ")}`);
  }
  console.log(`  wrote ${path.relative(ROOT, outPath)}`);

  if (args.has("--check")) {
    const report = checkGraph(scan);
    const counts = {};
    for (const e of report.hardEdges) counts[e.verdict] = (counts[e.verdict] || 0) + 1;
    console.log(`\n--check: HARD_EDGES ${manifest.HARD_EDGES.length} rows: ` +
      Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(", "));
    for (const e of report.hardEdges.filter((e) => e.verdict !== "eval"))
      console.log(`    [${e.verdict}] ${e.before} -> ${e.after}` +
        (e.via && e.via.length ? `  via ${e.via.join(",")}` : ""));
    const dcounts = {};
    for (const e of report.deferredEdges) dcounts[e.verdict] = (dcounts[e.verdict] || 0) + 1;
    console.log(`  DEFERRED_EDGES ${manifest.DEFERRED_EDGES.length} rows: ` +
      Object.entries(dcounts).map(([k, v]) => `${v} ${k}`).join(", "));
    for (const e of report.deferredEdges.filter((e) => e.verdict !== "eval"))
      console.log(`    [${e.verdict}] ${e.before} -> ${e.after}` +
        (e.via && e.via.length ? `  via ${e.via.join(",")}` : ""));
    const lcounts = {};
    for (const e of report.lazyEdges) lcounts[e.verdict] = (lcounts[e.verdict] || 0) + 1;
    console.log(`  LAZY_EDGES ${(manifest.LAZY_EDGES || []).length} rows: ` +
      Object.entries(lcounts).map(([k, v]) => `${v} ${k}`).join(", "));
    for (const e of report.lazyEdges.filter((e) => e.verdict !== "eval"))
      console.log(`    [${e.verdict}] ${e.before} -> ${e.after}` +
        (e.via && e.via.length ? `  via ${e.via.join(",")}` : ""));
    if (report.deferredProvided.length) {
      console.log(`  deferred-provided eval reads (ordering enforced by the injection await, not tag order):`);
      for (const d of report.deferredProvided)
        console.log(`    ${d.file} reads ${d.name} <- ${d.providers.join(", ")}`);
    }
    if (report.toposort.length) {
      console.log(`\n  TOPOSORT VIOLATIONS (eval read with no provider loaded first):`);
      for (const v of report.toposort)
        console.log(`    ${v.file} eval-reads ${v.name} <- ${v.providers.join(", ") || "(nobody)"}`);
      process.exit(1);
    }
    console.log(`  toposort: manifest FULL order is a valid topological sort of the derived eval edges`);
  }
}

const invokedDirectly = isMain(import.meta.url);
if (invokedDirectly) main();
