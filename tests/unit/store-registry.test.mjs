/* store-registry.test.mjs — a tripwire over every apex26.* key in js/ (R3-PERSISTENCE-8).
 *
 * There is no registry of storage keys (js/career/season-cal.js says so: "There
 * is no generic migration registry for store keys"). js/data/settings-defaults.js
 * names ~20 keys and SettingsExport's SPEC ~150: two partial lists. The round-3
 * persistence hunt measured the rest by scanning source, at 78cb4831b:
 *
 *   217 distinct keys / 515 call sites over three lanes — JSON store.get/set/write,
 *   raw store.raw/rawSet/rawDel, direct localStorage.*Item("apex26.…") — plus
 *   module-level `const K = "apex26.…"` aliases;
 *    57 keys with NO WRITER in code (dev/latch flags set by hand or through
 *       __apex, or written through a computed key the scan cannot see);
 *    10 keys READ WITH DIFFERENT DEFAULTS at different call sites.
 *
 * This file pins the two defect-shaped counts as a RATCHET: the writer-less and
 * mixed-default sets may shrink, never grow. A new key that is written and read
 * with one default passes untouched (totals are a scanner-health floor only —
 * a ceiling on them would turn every PR that adds a setting red). A new
 * writer-less key fails by name: give it a writer, or add it to WRITERLESS with
 * the reason it is set by hand (and document it in docs/DEBUG-HOOKS.md). A key
 * that grows a second default fails with every site listed.
 *
 * NOT IN SCOPE: the per-key schema-version table (`{k, lane, type, def, v,
 * migrate}`) the hunt proposed. That is a follow-up; this is its inventory.
 *
 * The scanner is the hunter's (scratch/hunt3-persistence/inventory.cjs), kept
 * for the original direct lanes, with AST-proven indirect writers added. js/circuits/ is excluded
 * (circuit data writes no keys), as are lighting/elev `presets.js` data tables
 * (not `setup-presets.js`, which writes `setupPresets.<team>`).
 *
 * Run: node --test tests/unit/store-registry.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import * as espree from "espree";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, jsFiles, walk, lsWrappers, tlxLatchSites } from "../helpers/store-key-scan.mjs";

const STORE_RX = /\b(store|G\.store|GameStore\.store|s|st|S|this\._store|_store)\.(get|set|write|raw|rawSet|rawDel)\(\s*(["'`])([A-Za-z0-9_.\-]+)\3\s*(?:,\s*([^)]{0,80}))?/g;
const LS_RX = /localStorage\.(getItem|setItem|removeItem)\(\s*(["'`])(apex26\.[A-Za-z0-9_.\-]+)\2\s*(?:,\s*([^)]{0,60}))?/g;
const CONST_RX = /\b(?:const|let|var)\s+([A-Z_][A-Z0-9_]*)\s*=\s*(["'])(apex26\.[A-Za-z0-9_.\-]+)\2/g;
const READ = new Set(["get", "raw", "getItem"]), WRITE = new Set(["set", "write", "rawSet", "setItem"]);

// Shared savers in another file whose key argument reaches store.set (the per-file scan cannot follow them).
// Each entry is proven by the test "cross-file writers forward their key to store.set" below (#7923 m19).
const CROSS_FILE_WRITERS = new Map([["SettingRow.saveDelta", { index: 1, lane: "json", op: "set", file: "js/ui/setting-row.js", fn: "saveDelta" }]]);

// Resolve only evidenced storage writes: lexical const aliases, parameters
// forwarded by local functions, and literal configuration properties. A helper
// NAME or a {key: ...} object alone is never proof of a persisted value.
function indirectWriters(src, file) {
  const ast = espree.parse(src, { ecmaVersion: "latest", sourceType: "module", loc: true });
  const scopes = new WeakMap(), functions = new Map(), calls = [], mutations = [];
  const childNodes = (node) => Object.entries(node).filter(([key]) => key !== "loc").flatMap(([, value]) =>
    Array.isArray(value) ? value.filter((x) => x && typeof x.type === "string") : value && typeof value.type === "string" ? [value] : []);
  function visit(node, parentScope) {
    if (node.type === "FunctionDeclaration" && node.id) parentScope.bindings.set(node.id.name, { kind: "function", node });
    let scope = parentScope;
    const fn = /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(node.type);
    if (node.type === "Program" || node.type === "BlockStatement" || fn) scope = { parent: parentScope, bindings: new Map() };
    scopes.set(node, scope);
    if (fn) {
      functions.set(node, { node, scope, summaries: new Map() });
      node.params.forEach((param, index) => { if (param.type === "Identifier") scope.bindings.set(param.name, { kind: "param", fn: node, index }); });
    }
    if (node.type === "VariableDeclaration") for (const d of node.declarations) if (d.id.type === "Identifier")
      scope.bindings.set(d.id.name, { kind: node.kind === "const" ? "const" : "mutable", init: d.init, scope });
    if (node.type === "CallExpression") calls.push(node);
    if (node.type === "AssignmentExpression" || node.type === "UpdateExpression") mutations.push(node);
    for (const child of childNodes(node)) visit(child, scope);
  }
  visit(ast, null);
  function binding(scope, name) { for (let s = scope; s; s = s.parent) if (s.bindings.has(name)) return s.bindings.get(name); return null; }
  // Even a parameter's meaning is no longer proven after reassignment.
  for (const node of mutations) {
    const target = node.left || node.argument;
    let object = target;
    while (object.type === "MemberExpression") object = object.object;
    if (object.type === "Identifier") { const b = binding(scopes.get(node), object.name); if (b) b.changed = true; }
  }
  const property = (node) => node && !node.computed && node.property.type === "Identifier" ? node.property.name
    : node && node.computed && node.property.type === "Literal" ? node.property.value : null;
  function expression(node, scope, seen = new Set()) {
    if (!node) return null;
    if (node.type === "Literal" && typeof node.value === "string") return { kind: "key", key: node.value, complete: true };
    if (node.type === "Identifier") {
      const b = binding(scope, node.name); if (!b || b.changed || seen.has(b)) return null;
      if (b.kind === "param") return { kind: "param", fn: b.fn, index: b.index, path: [] };
      if (b.kind !== "const") return null;
      return expression(b.init, b.scope, new Set([...seen, b]));
    }
    if (node.type === "BinaryExpression" && node.operator === "+") {
      const left = expression(node.left, scope, seen), right = expression(node.right, scope, seen);
      if (!left || left.kind !== "key") return null;
      return { kind: "key", key: left.key + (left.complete && right && right.kind === "key" ? right.key : ""),
        complete: !!(left.complete && right && right.kind === "key" && right.complete) };
    }
    if (node.type === "MemberExpression") {
      const name = property(node), object = expression(node.object, scope, seen);
      if (name !== null && object && object.kind === "param") return { ...object, path: [...object.path, name] };
    }
    return null;
  }
  function functionOf(node, scope) {
    if (!node || node.type !== "Identifier") return null;
    const b = binding(scope, node.name); if (!b || b.changed) return null;
    return b.kind === "function" ? functions.get(b.node) : b.kind === "const" ? functions.get(b.init) : null;
  }
  function objectProperty(node, names, scope, seen = new Set()) {
    if (!names.length) return expression(node, scope);
    if (node && node.type === "Identifier") {
      const b = binding(scope, node.name);
      if (!b || b.kind !== "const" || b.changed || seen.has(b)) return null;
      return objectProperty(b.init, names, b.scope, new Set([...seen, b]));
    }
    if (!node || node.type !== "ObjectExpression" || node.properties.some((p) => p.type === "SpreadElement")) return null;
    const props = node.properties.filter((p) => p.type === "Property" && !p.computed && (p.key.name || p.key.value) === names[0]);
    if (props.length !== 1 || props[0].kind !== "init") return null;
    return objectProperty(props[0].value, names.slice(1), scope, seen);
  }
  const records = [], emitted = new Set();
  function evidence(value, call, lane, op) {
    if (!value) return false;
    if (value.kind === "param") {
      const info = functions.get(value.fn), id = JSON.stringify([value.index, value.path, lane, op]);
      if (!info || info.summaries.has(id)) return false;
      info.summaries.set(id, { index: value.index, path: value.path, lane, op }); return true;
    }
    if (!/^(?:apex26\.)?[A-Za-z0-9_.-]+$/.test(value.key)) return false;
    if (lane === "ls" && !value.key.startsWith("apex26.")) return false;
    const key = value.key.replace(/^apex26\./, ""), at = file + ":" + call.loc.start.line, id = JSON.stringify([key, at, lane, op]);
    if (!emitted.has(id)) { records.push({ key, lane, op, at, extra: "", proof: "AST storage-write forwarding" }); emitted.add(id); }
    return false;
  }
  function memberName(node) { return node.type === "Identifier" ? node.name : node.type === "MemberExpression" && property(node) !== null ? memberName(node.object) + "." + property(node) : ""; }
  for (const call of calls) {
    const name = memberName(call.callee), match = /^(store|G\.store|GameStore\.store|s|st|S|this\._store|_store)\.(set|write|rawSet)$/.exec(name);
    if (match) evidence(expression(call.arguments[0], scopes.get(call)), call, match[2] === "rawSet" ? "raw" : "json", match[2]);
    else if (name === "localStorage.setItem") evidence(expression(call.arguments[0], scopes.get(call)), call, "ls", "setItem");
    else if (CROSS_FILE_WRITERS.has(name)) { const w = CROSS_FILE_WRITERS.get(name); evidence(expression(call.arguments[w.index], scopes.get(call)), call, w.lane, w.op); }
  }
  // A finite fixed point handles wrappers forwarding to another local wrapper.
  for (let round = 0, changed = true; changed && round <= functions.size; round++) {
    changed = false;
    for (const call of calls) {
      const info = functionOf(call.callee, scopes.get(call)); if (!info) continue;
      for (const summary of info.summaries.values()) changed = evidence(objectProperty(call.arguments[summary.index], summary.path, scopes.get(call)), call, summary.lane, summary.op) || changed;
    }
  }
  return records;
}

// #5532: a key passed to a file-local localStorage wrapper (`const on = (k) => localStorage.getItem(k)`,
// tlx-post.js _fmtOn) is a read or write of that key. The wrapper set comes from the helper the
// save-schema tripwire uses, so the two scans see the same wrappers. Literal and const-alias keys only.
function wrapperSites(src, file) {
  const ast = espree.parse(src, { ecmaVersion: "latest", sourceType: "module", loc: true, range: true });
  const wrappers = lsWrappers(ast), alias = new Map(), out = [];
  if (!wrappers.size) return out;
  walk(ast, (n) => {
    if (n.type === "VariableDeclarator" && n.id && n.id.type === "Identifier" && n.init
      && n.init.type === "Literal" && typeof n.init.value === "string") alias.set(n.id.name, n.init.value);
  });
  walk(ast, (n) => {
    if (n.type !== "CallExpression" || !n.callee || n.callee.type !== "Identifier" || !wrappers.has(n.callee.name)) return;
    const a0 = n.arguments[0], op = wrappers.get(n.callee.name).op;
    const key = a0 && a0.type === "Literal" && typeof a0.value === "string" ? a0.value
      : a0 && a0.type === "Identifier" && alias.has(a0.name) ? alias.get(a0.name) : null;
    if (!key || !key.startsWith("apex26.") || !(READ.has(op) || WRITE.has(op) || op === "removeItem")) return;
    out.push({ key: key.replace(/^apex26\./, ""), lane: "ls", op, at: `${file}:${n.loc.start.line}`, extra: "", proof: "wrapper " + n.callee.name });
  });
  return out;
}

function inventory(files = jsFiles()) {
  const recs = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, f), "utf8");
    recs.push(...indirectWriters(src, f), ...wrapperSites(src, f), ...tlxLatchSites(src, f));
    src.split("\n").forEach((ln, i) => {
      let m;
      STORE_RX.lastIndex = 0;
      while ((m = STORE_RX.exec(ln))) {
        if ((m[1] === "s" || m[1] === "st" || m[1] === "S") && !/store|Store|\bs\b/.test(src)) continue;
        const lane = m[2] === "raw" || m[2] === "rawSet" || m[2] === "rawDel" ? "raw" : "json";
        recs.push({ key: m[4].replace(/^apex26\./, ""), lane, op: m[2], at: `${f}:${i + 1}`, extra: (m[5] || "").trim() });
      }
      LS_RX.lastIndex = 0;
      while ((m = LS_RX.exec(ln))) recs.push({ key: m[3].replace(/^apex26\./, ""), lane: "ls", op: m[1], at: `${f}:${i + 1}`, extra: (m[4] || "").trim() });
      CONST_RX.lastIndex = 0;
      while ((m = CONST_RX.exec(ln))) recs.push({ key: m[3].replace(/^apex26\./, ""), lane: "const", op: m[1], at: `${f}:${i + 1}`, extra: "" });
    });
  }
  const by = new Map();
  for (const r of recs) { if (!by.has(r.key)) by.set(r.key, []); by.get(r.key).push(r); }
  const writerless = [], defaults = new Map();
  for (const [k, rs] of by) {
    if (!rs.some((r) => WRITE.has(r.op)) && !rs.some((r) => r.lane === "const")) writerless.push(k);
    const gets = rs.filter((r) => r.op === "get");
    const defs = new Set(gets.map((r) => r.extra.replace(/\s+/g, "")));
    if (defs.size > 1) defaults.set(k, gets.map((r) => `${r.extra.replace(/\s+/g, "") || "(none)"} @ ${r.at}`));
  }
  return { keys: by.size, sites: recs.length, writerless: writerless.sort(), defaults };
}

// Measured at 78cb4831b; pruned at #5532 (14 names had gained a writer or gone). Remove a name when its key
// gains a writer or goes away: the stale-name test below fails by name until you do.
// tlxMir11 / tlxTag8 / tlxGodray11 are hand-set phone format trims (#2649), read through tlx-post.js _fmtOn.
const WRITERLESS = new Set(`backgroundMotion breakBarriers c1Pileup career debris debrisCap devApi
  fieldLod forceMobileTier gfxBootStepMs gfxDebug glErrDrain glxInstPerPass grLite homeCamera homeScene iceRelayOnly
  inputDebug instCellCache marbleGrip mirrorBodyLod mirrorInstEvery modelInst moonShadowCadence multiDraw musicStream nostrRelays
  propsUnchunked r2Airborne r3Contact spatialUpscaleGather tlxArrayNearest
  tlxChunkMerge tlxChunkRelease tlxForceBatches tlxForceHw tlxInstPad tlxLampStatic tlxMirLampCap tlxMirrorSweep tlxMobile tlxPack
  tlxAoFold tlxBloom11 tlxMirFold tlxPostFixedMats tlxRoadNormalV2 tlxShadowOff tlxSharedUniforms tlxSkipBatches tlxSkyCache ssrDayGate tlxPartWrap tlxPoolRoot tlxSkyCache512 tlxCoalesce tlxSharedTex tlxAttrInst tlxDynUsage liveryAsync tlxCasterAttr tlxMirWarmLazy tlxPad4 tlxMirMips tlxDepthDiscard tlxTagDiscard tlxScene11 tlxDrawWarm tlxWarmFx tlxWarmPlus glxChunkAlign tlxMaterialDetail tlxSharpenLimit tlxFixedTargets
  turn turnApi wgxInsetInPass wgxPackAsync wgxTransient carWarmSlice tlxWarmBeforePack tlxPackAsync
  tlxMir11 tlxTag8 tlxGodray11`.split(/\s+/).filter(Boolean));
// tlxSharpenLimit is a manual default-off TLX post-chain prototype; see docs/DEBUG-HOOKS.md.
// mirrorBodyLod is a manual reload-only experiment, disabled by default; see docs/DEBUG-HOOKS.md.
// padDeadzone needs no exception: wireTune forwards its literal key to store.set (steer-tuning.js).
// tlxMaterialDetail is a manual reload-only material-array anisotropy setting (4 default, 8 opt-in).
// carWarmSlice is the manual race-car warm slicing kill switch (PERF-HUNT-4 F3.3).
// tlxWarmBeforePack is hunt 5 A kill switch: "0" restores the pack gate on the TLX race-entry warm.
// gfxBootStepMs is a localStorage-only renderer boot step timeout cap (see docs/DEBUG-HOOKS.md).
// Read with two defaults at 78cb4831b — mostly deliberate "is it set at all?"
// probes (null) beside the real default, but the scan cannot tell a probe from
// drift. Remove a name when its call sites agree.
const MIXED_DEFAULTS = new Set(["adaptiveButtons", "autoThrottle", "careerSlot", "gripSteer", "hudProfile", "pace",
  "throttleLatch", "tyreWear", "volRadio"]);   // volMusic and volSfx settled (#7934 PR A); volRadio: announcer/race-radio/captions/race-mix-audition still pass 0.8 — drop it when they read RadioVoice.volume()

const inv = inventory();
const listDefaults = (keys) => keys.map((k) => `  apex26.${k}:\n    ` + inv.defaults.get(k).join("\n    ")).join("\n");

test("the scanner still sees the store (health floor, not a ceiling)", (t) => {
  t.diagnostic(`${inv.keys} keys / ${inv.sites} sites; ${inv.writerless.length} writer-less; ${inv.defaults.size} with mixed defaults`);
  assert.ok(WRITERLESS.size <= 96, `WRITERLESS grew to ${WRITERLESS.size} (ceiling 96): add a writer, not a name`);   // +tlxScene11 (phoneperf 2026-10-24: scene colour rg11b10 A/B, "0" keeps RGBA16F, "1" forces it on a desktop); +tlxTagDiscard (phoneperf A-P2 kill switch: "0" keeps the scene ssrTag store on WebGL2, the depth discard's twin); +tlxFixedTargets (#2655: "1" draws the TLX post chain into a sub-rect of present-sized fixed targets, so a governor step reallocates nothing; default off, set by hand);  +tlxMaterialDetail (manual reload-only material-array anisotropy, 4 default / 8 opt-in); +tlxSharpenLimit (manual default-off TLX post-chain prototype); +tlxPackAsync (#2149 kill switch: "0" restores TLX's synchronous pack readback); +touchDragSpeed (DRAG AT SPEED wireTune row, same lane as touchRange); wind (weather phase 2) is NOT listed: the race settings WIND row writes it; +gfxBootStepMs (renderer-boot.js read-only cap raise for slow-CI specs; set in tests/specs/track-switch-memory.spec.js and tlx-probes.spec.js); +tlxWarmBeforePack (hunt 5 A kill switch: "0" restores the pack gate on the TLX race-entry warm); +carWarmSlice (PERF-HUNT-4 F3.3 kill switch, lane CAR: set by hand to restore the single-task race car warm and the menu prep without FieldLod steps); +tlxMirWarmLazy (PERF-HUNT-4 B-F3.1 A/B knob, lane TLX-H4); +tlxCasterAttr (PERF-HUNT-4 A-H4 A/B knob, lane TLX-H4); +glxChunkAlign (PERF-HUNT-4 C-P7, lane GLX-C); +wgxInsetInPass, wgxPackAsync, wgxTransient (PERF-HUNT-4 C-P2 / C-P4 / C-P6 A/B knobs, lane WGX); +liveryAsync (PERF-HUNT-4 C-P3 kill switch, lane CAR: set by hand to restore the synchronous canvas upload); +tlxPad4, tlxMirMips, tlxDepthDiscard, tlxDrawWarm (PERF-HUNT-4 A-W2 / A-H5 / A-P1 / A-W1 A/B knobs, lane TLX-W); +tlxDynUsage (PERF-HUNT-4 A-H1 kill switch, lane RENDER-S); +tlxCoalesce, tlxSharedTex, tlxAttrInst (PERF-HUNT-3 R1 / R2-B14 / R8-A2, lane TLX-2); +ssrDayGate, tlxPartWrap, tlxPoolRoot, tlxSkyCache512 (PERF-HUNT-3 R7 / R9 / R6 / R5 A/B levers; R3 tlxTagLess retired with its registry row, #10404); +tlxRoadNormalV2, tlxAoFold, tlxBloom11, tlxMirFold, moonShadowCadence (TLX-PERF-HUNT tier 2 A/B knobs); +glxInstPerPass (PERF-HUNT-2 G8; G11 glxPerspScalar retired with its registry row, #10404)
  assert.ok(MIXED_DEFAULTS.size <= 10, `MIXED_DEFAULTS grew to ${MIXED_DEFAULTS.size} (ceiling 10): settle the defaults, not the list`);
  assert.ok(inv.keys >= 200, `only ${inv.keys} apex26.* keys found (217 measured) — the scan has stopped seeing them`);
  assert.ok(inv.sites >= 480, `only ${inv.sites} call sites found (515 measured) — the scan has stopped seeing them`);
  assert.ok(inv.keys < inv.sites, "every key has at least one site");
});

test("RATCHET: no new apex26.* key without a writer in code", () => {
  const fresh = inv.writerless.filter((k) => !WRITERLESS.has(k));
  assert.deepEqual(fresh, [], `new writer-less key(s): ${fresh.map((k) => "apex26." + k).join(", ")} — nothing in js/ writes `
    + "them, so they are invisible except by grep. Add a writer, or add the name to WRITERLESS with why it is set by hand "
    + "(and list the flag in docs/DEBUG-HOOKS.md).");
  assert.ok(inv.writerless.length <= WRITERLESS.size, `${inv.writerless.length} writer-less keys > ${WRITERLESS.size}`);
});

// #5532: a WRITERLESS name whose key gained a writer or went away is a parked entry nobody re-reads;
// it hides the next real writer-less key under a list that looks full. Prune it by name.
test("WRITERLESS holds no stale name (every listed key is still read and still writer-less)", () => {
  const live = new Set(inv.writerless);
  assert.deepEqual([...WRITERLESS].filter((k) => !live.has(k)).sort(), [],
    "these WRITERLESS names now have a writer in js/ or are no longer read: remove them from the list");
});

test("RATCHET: no new key read with two different defaults", (t) => {
  const known = [...inv.defaults.keys()].filter((k) => MIXED_DEFAULTS.has(k)).sort();
  t.diagnostic(`known mixed defaults (ratcheted, ${known.length}):`);
  for (const k of known) t.diagnostic(`  apex26.${k}: ${inv.defaults.get(k).join("; ")}`);
  const fresh = [...inv.defaults.keys()].filter((k) => !MIXED_DEFAULTS.has(k)).sort();
  assert.deepEqual(fresh, [], `new key(s) read with different defaults at different sites:\n${listDefaults(fresh)}\n`
    + `make the sites agree (or name the probe). Already known, still to settle:\n${listDefaults(known)}`);
  assert.ok(inv.defaults.size <= MIXED_DEFAULTS.size);
});

// The scanner is the likeliest thing to be wrong, so it is asked a question it
// must get right, on a probe file holding one case of each lane.
test("the scanner sees a second default and a writer-less key in every lane", () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "sr-"));
  try {
    const f = path.relative(ROOT, path.join(dir, "probe.js"));
    fs.writeFileSync(path.join(ROOT, f), [
      'const K_ALIAS = "apex26.aliased";',
      'const a = store.get("twoDefs", 0.6), b = G.store.get("twoDefs");',
      'const c = store.raw("rawFlag"), d = localStorage.getItem("apex26.lsFlag");',
      'store.set("paired", 1); store.get("paired", 1);',
    ].join("\n"));
    const got = inventory([f]);
    assert.deepEqual([...got.defaults.keys()], ["twoDefs"]);
    assert.deepEqual(got.writerless, ["lsFlag", "rawFlag", "twoDefs"], "an aliased const and a written key are not writer-less");
    assert.equal(got.keys, 5);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// #5532: tlx-post.js read three flags through `_fmtOn = (k) => localStorage.getItem(k) === "1"` and the
// inventory never saw them. A key read only through a wrapper must be writer-less; one written through a
// wrapper, or directly, is not; a wrapper over a non-apex26 key and a dynamic argument add nothing.
test("keys read or written through a local localStorage wrapper are in the inventory", () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "sr-wrap-"));
  try {
    const f = path.relative(ROOT, path.join(dir, "probe.js"));
    fs.writeFileSync(path.join(ROOT, f), [
      'const on = (k) => { try { return localStorage.getItem(k) === "1"; } catch (_) { return false; } };',
      'function lsSet(key, v) { localStorage.setItem(key, v); }',
      'const K_ALIASED = "apex26.wrapAliasRead";',
      'const a = on("apex26.wrapReadOnly"), b = on(K_ALIASED), c = on("other.notOurs"), d = on(dynamicKey);',
      'lsSet("apex26.wrapWritten", "1"); const e = on("apex26.wrapWritten");',
      'localStorage.setItem("apex26.directWritten", "1"); const g = on("apex26.directWritten");',
    ].join("\n"));
    const got = inventory([f]);
    assert.deepEqual(got.writerless, ["wrapReadOnly"],
      "a wrapper read of a never-written key is writer-less; K_ALIASED is a const alias (registered), the written keys are not");
    assert.equal(got.keys, 4, "wrapReadOnly, wrapAliasRead, wrapWritten, directWritten");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the tlx-post.js phone format trims are seen through _fmtOn", () => {
  const file = "js/render/three/tlx-post.js", got = inventory([file]);
  const trims = got.writerless.filter((k) => /^tlx(Mir11|Tag8|Godray11)$/.test(k));
  assert.deepEqual(trims, ["tlxGodray11", "tlxMir11", "tlxTag8"], "the three trims are read through _fmtOn and have no writer");
});

test("indirect writers require a lexical path to a real storage write", () => {
  const code = `
    const KEY = "conditionCues";
    store.set(KEY, true);
    function identitySet(key, value) { return store.set(key, value); }
    function setIdentityValue(team, key, value) { return store.write(key, value); }
    function section(dev) { const save = () => store.set(dev.key, dev.get()); return save; }
    identitySet("customTeam", {});
    setIdentityValue(teamId, "livery.custom." + teamId, []);
    section({ key: "pad", get: () => ({}) });
  `;
  const got = indirectWriters(code, "fixture.js");
  for (const key of ["conditionCues", "customTeam", "livery.custom.", "pad"])
    assert.ok(got.some((r) => r.key === key && WRITE.has(r.op) && r.proof), key + " has a storage-write proof");
});

test("production helper/config writers are independently discovered at their actual call sites", () => {
  const cases = [
    ["js/ui/condition-cue-controls.js", "conditionCues", /store\.set\(KEY,/],
    ["js/ui/key-binds.js", "pad", /key: "pad"/],
  ];
  for (const [file, key, expected] of cases) {
    const source = fs.readFileSync(path.join(ROOT, file), "utf8"), lines = source.split("\n");
    const proof = indirectWriters(source, file).find((r) => r.key === key);
    assert.ok(proof, file + " supplies an actual writer proof for " + key);
    assert.match(lines[Number(proof.at.split(":").at(-1)) - 1], key === "pad" ? /section\(\{/ : expected);
    assert.match(source, expected);
  }
});

test("lookalike helpers, unused configs, comments and shadowing cannot hide unknown developer flags", () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "sr-indirect-"));
  try {
    const file = path.relative(ROOT, path.join(dir, "probe.js"));
    fs.writeFileSync(path.join(ROOT, file), `
      store.get("unknownDev", false);
      store.get("readHelper", false);
      store.get("unusedConfig", false);
      store.get("wrongProperty", false);
      store.get("commentOnly", false);
      store.get("shadowed", false);
      store.get("outerAlias", false);
      store.get("mutatedConfig", false);
      function identitySet(key, value) { return store.get(key); }
      identitySet("readHelper", true);
      const unused = { key: "unusedConfig" };
      function section(dev) { store.set(dev.key, true); }
      section({ name: "wrongProperty" });
      // section({key:"commentOnly"});
      const text = 'section({key:"commentOnly"})';
      function writer(key, value) { store.set(key, value); }
      function nested() { function writer() {} writer("shadowed", true); }
      const KEY = "outerAlias";
      { const KEY = "innerOnly"; store.set(KEY, true); }
      const config = {key:"mutatedConfig"}; config.key = "changed"; section(config);
    `);
    assert.deepEqual(inventory([file]).writerless,
      ["commentOnly", "mutatedConfig", "outerAlias", "readHelper", "shadowed", "unknownDev", "unusedConfig", "wrongProperty"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("local forwarding chains resolve writers without treating a read-only wrapper as a writer", () => {
  const got = indirectWriters(`
    function writeValue(key, value) { return store.rawSet(key, value); }
    function forward(key, value) { return writeValue(key, value); }
    function readOnly(key) { return store.raw(key); }
    const CONFIG = { key: "configured" };
    function configured(options) { return forward(options.key, "1"); }
    configured(CONFIG); forward("forwarded", "1"); readOnly("not-written");
  `, "chain.js");
  assert.ok(got.some((r) => r.key === "configured" && r.op === "rawSet"));
  assert.ok(got.some((r) => r.key === "forwarded" && r.op === "rawSet"));
  assert.equal(got.some((r) => r.key === "not-written"), false);
});

// T4-15: both key tripwires walk js/ through tests/helpers/store-key-scan.mjs; pin what it includes.
test("the shared js/ walk includes the engine and skips circuit data, vendored code and presets tables", () => {
  const files = jsFiles();
  assert.ok(files.includes("js/game.js") && files.includes("js/core/save-schema-registry.js"));
  assert.ok(files.includes("js/garage/setup-presets.js"), "setup-presets.js writes setupPresets.* and must be scanned");
  assert.ok(!files.some((f) => f.startsWith("js/circuits/") || f.endsWith("/presets.js") || f.endsWith("/elev-presets.js") || /vendor|three\/lib/.test(f)));
});

test("cross-file writers forward their key to store.set", () => {
  for (const [name, w] of CROSS_FILE_WRITERS) {
    const ctx = vm.createContext({ window: {} });
    vm.runInContext(fs.readFileSync(path.join(ROOT, w.file), "utf8"), ctx, { filename: absSrc(w.file) });
    const [head, member] = name.split("."), writes = [];
    const args = [{ set: (k, v) => writes.push(k) }, "probeKey", 1, false];
    ctx.window[head][member](...args);
    assert.deepEqual(writes, [args[w.index]], `${name} must forward argument ${w.index} as the key of store.set, or its callers are not writers`);
  }
});
