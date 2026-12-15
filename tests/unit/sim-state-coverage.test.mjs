/* sim-state-coverage.test.mjs — the SimState census (#7397 P2, #7931 member 1).
 *
 * WHY. Every determinism leak that reached the deploy branch was a module-level
 * or closure `let` that a reset or a restore forgot (js/core/sim-state.js
 * header). This census reads the race and physics modules that the step drives
 * and lists every such `let`: each is OWNED by a SimState part, or KNOWN-UNOWNED
 * here. A new `let` fails until it is one or the other, and the unowned list is
 * SHRINK-ONLY: an entry whose `let` is gone fails until it is deleted, and the
 * count below may only fall.
 *
 * WHAT COUNTS as state: a `let` in a module's top-level scope (the IIFE body),
 * or a `let` a nested function captures (a factory's closure). A `let` only its
 * own function reads is a local and is not listed.
 *
 * OWNED means: the part is registered by js/core/sim-state.js (checked in the
 * VM), and for a "reset" or "continues" part, the module's reset() assigns the
 * `let`. A "race" part owns a `let` only through capture/restore (pitStep, #10752).
 *
 * Race control (js/race/race-control.js `st`) is one object with
 * snapshot()/load() (#7931 member 1), owned by the "continues" part
 * raceControl (#7931 member 2): clear() runs its reset(), st = blankState().
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import * as espree from "espree";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";

// OWNED: file → { part, lets }. The part must be registered; a "reset" part's
// module must assign every listed let in its reset().
const OWNED = {
  "js/physics/incident-sim.js": { part: "incidents", lets: ["_fallbacks", "_forced", "_handbacks", "_incidents", "_lastKind", "_promoted", "_seq", "_tick"] },
  "js/physics/debris-world.js": { part: "debris", lets: ["_active", "_stepSkips", "_tick"] },
  // The pools' counters (LAZY_DEBRIS, #8255): DebrisWorld.reset() calls DebrisPools' reset(), which assigns them.
  "js/physics/debris-pools.js": { part: "debris", lets: ["_furnBuilt", "_lastForce", "_lastImpact", "_marbleRoll", "_marbleSeq",
    "_panelSeq", "_panelsBroken", "_seq", "_spawnedTotal"] },
  "js/race/race-control.js": { part: "raceControl", lets: ["neutralNow", "neutralSeq", "st"] },
  // The pit wall's per-step memo record (#10752): captured and restored through PitStrategy.stepMemo(G).
  "js/race/pit-strategy.js": { part: "pitStep", lets: ["_sm"] },
};
// KNOWN_UNOWNED: file → lets no part owns yet. Shrink-only. A file with none
// still stays listed: it is in the census.
const KNOWN_UNOWNED = {
  "js/race/race-control.js": [
    "_s8Done", "allowFlag", "enabled", "flagFell", "gripMemo", "gripWin", "lineCars", "ringCars", "ringOk",
    "ringTotal", "stopSrc"
  ],
  "js/race/damage.js": [],
  "js/race/lap-record.js": ["live"],   // the newest bag current() hands SimState's sectorValid part: a handle, not race state
  "js/race/pit-lane.js": ["_lastCue", "zone", "zoneFor"],
  // the per-step flag/caution/tread memo moved with the STRATEGY half (#7883 R10)
  // …and the tyre catalog row with the own/pick half (#9280)
  // the per-step flag/caution/tread/reference-lap memo is one record now, owned by "pitStep" (#10752)
  "js/race/pit-strategy.js": ["tyreCat"],
  "js/race/weather-arc.js": [
    "_grooveH", "_sv", "_sw", "arc", "base", "changeable", "grooveEnd", "memo", "ownT", "plan"
  ],
  "js/race/wind.js": ["_gOff", "_gPk", "_mean", "_p", "_pin", "_seedK", "_st", "_t", "_tMean", "_trackK", "level"],
  "js/race/sporting-regs.js": [
    "ahead", "code", "finished", "hold", "nA", "nN", "now", "pen", "primed", "t", "warned", "who"
  ],
  "js/race/start-lights.js": ["_countCam"],
  "js/race/jump-start-penalty.js": ["cueHold", "cueShown"],
  "js/physics/incident-sim.js": ["G", "_c1", "_r2", "_r3", "onLapInvalidated"],
  "js/physics/debris-world.js": [
    "G", "RAPIER", "_P", "_breakBarriers", "_capOverride", "_capRev", "_colliderCar", "_drawPoseGen", "_dynCars",
    "_enabled", "_events", "_floorY", "_furnList", "_furnTrack", "_loadErr", "_loadPromise", "_loadState",
    "_loadTries", "_loadUnsupported", "_marbleGripOn", "_mirrors", "_mpH", "_mpHum", "_mpOk", "_mpS", "_mpX",
    "_worldGen", "_worldTrack", "timer", "world"
  ],
  "js/physics/debris-pools.js": [
    "_cap", "_carForce", "_cnx", "_cnz", "_furn", "_furnHandles", "_furnS", "_furnSortedFor", "_furnSortedN",
    "_marbleCap", "_marbles", "_panelHandles", "_panels", "_slots", "_spallCool", "sourcedTotal"
  ],
  "js/physics/collide.js": [
    "_arcL", "_arcNB", "_arcWidth", "_colCbLast", "_colCbRub", "_colShifted", "_colTouched", "motion",
    "motionTime", "motionTrack", "netPlay", "player", "sweepGeneration", "track"
  ],
  "js/physics/tyre-model.js": ["level"],
  "js/physics/wheel-state.js": [
    "_enabled", "_gen", "_level", "_levelResolved", "_resolved", "_thermal", "_thermalResolved"
  ],
  "js/physics/ai-drive.js": ["L", "_btCols", "_lookLastD", "_lookSorted", "greenAt", "n", "open", "pRank", "pS"],
  "js/physics/ai-strategy.js": ["best", "out", "pinStart", "pinStops", "traitsOf", "twoCompound"],
  "js/physics/brake-cue.js": ["cfg", "conditionAware", "inst", "lastMs", "lastU", "level", "nextT"],
  "js/physics/grip-steer.js": ["k", "level"],
  "js/physics/body-attitude.js": ["G", "decayDt", "enabled", "heaveDecay", "pitchDecay", "pitchScale", "rollDecay"],
  "js/physics/ai-band.js": ["_mode"],
  "js/physics/aero-zones.js": ["zones"],
};
const UNOWNED_CEILING = 158;   // lower it when an entry goes; never raise it

function walkNodes(node, visit, parent) {
  if (!node || typeof node.type !== "string") return;
  if (visit(node, parent) === false) return;
  for (const [k, v] of Object.entries(node)) {
    if (k === "parent") continue;
    if (Array.isArray(v)) for (const x of v) walkNodes(x, visit, node);
    else if (v && typeof v === "object") walkNodes(v, visit, node);
  }
}
const isFn = (n) => /Function/.test(n.type);
/** The state lets of one source: module-level (depth ≤ 1: the script or its IIFE body) and captured closure lets. */
function stateLets(src) {
  const ast = espree.parse(src, { ecmaVersion: 2024, sourceType: "script" });
  const out = new Set();
  function visitFn(body, depth) {
    const stmts = body.type === "BlockStatement" || body.type === "Program" ? body.body : [];
    const lets = [];
    for (const s of stmts) if (s.type === "VariableDeclaration" && s.kind === "let")
      for (const d of s.declarations) if (d.id.type === "Identifier") lets.push(d.id.name);
    const inner = new Set(), kids = [];
    walkNodes(body, (n) => {
      if (n === body) return true;
      if (isFn(n)) { kids.push(n); walkNodes(n, (m) => { if (m.type === "Identifier") inner.add(m.name); }); return false; }
      return true;
    });
    for (const l of lets) if (depth <= 1 || inner.has(l)) out.add(l);
    for (const k of kids) if (k.body) visitFn(k.body, depth + 1);
  }
  visitFn(ast, 0);
  return [...out].sort();
}
/** Identifiers a module's reset() functions assign. */
function resetAssigns(src) {
  const ast = espree.parse(src, { ecmaVersion: 2024, sourceType: "script" });
  const names = new Set();
  walkNodes(ast, (n) => {
    const fn = n.type === "FunctionDeclaration" && n.id && n.id.name === "reset" ? n
      : n.type === "Property" && n.key && n.key.name === "reset" && isFn(n.value) ? n.value : null;
    if (fn) walkNodes(fn, (m) => {
      if (m.type === "AssignmentExpression" && m.left.type === "Identifier") names.add(m.left.name);
      if (m.type === "UpdateExpression" && m.argument.type === "Identifier") names.add(m.argument.name);
    });
  });
  return names;
}
function loadSimState() {
  const ctx = vm.createContext({});
  vm.runInContext(read("js/race/car-fields.js"), ctx, { filename: absSrc("js/race/car-fields.js") });
  vm.runInContext(read("js/core/sim-state.js"), ctx, { filename: absSrc("js/core/sim-state.js") });
  return ctx.SimState;
}

test("every state let in the census modules is owned by a part or known-unowned", () => {
  const extra = [];
  for (const file of Object.keys(KNOWN_UNOWNED)) {
    const known = new Set([...KNOWN_UNOWNED[file], ...(OWNED[file] ? OWNED[file].lets : [])]);
    for (const l of stateLets(read(file))) if (!known.has(l)) extra.push(file + " " + l);
  }
  assert.deepEqual(extra, [], "a new module or closure let: register it with a SimState part (OWNED) " +
    "or, with a why, add it to KNOWN_UNOWNED in this file");
});

test("the unowned list only shrinks: no stale entry, and the count is at most the ceiling", () => {
  const stale = [];
  let n = 0;
  for (const [file, lets] of Object.entries(KNOWN_UNOWNED)) {
    const live = new Set(stateLets(read(file)));
    for (const l of lets) { n++; if (!live.has(l)) stale.push(file + " " + l); }
  }
  assert.deepEqual(stale, [], "these lets are gone: delete them from KNOWN_UNOWNED and lower UNOWNED_CEILING");
  assert.ok(n <= UNOWNED_CEILING, `${n} unowned lets over the ceiling ${UNOWNED_CEILING}: own them instead`);
  assert.equal(n, UNOWNED_CEILING, `${n} unowned lets: lower UNOWNED_CEILING to ${n}`);
});

test("an owned let names a registered part, and a reset part's reset() assigns it", () => {
  const SS = loadSimState();
  const life = Object.fromEntries(SS.describe().map((p) => [p.name, p.life]));
  for (const [file, { part, lets }] of Object.entries(OWNED)) {
    assert.ok(Object.hasOwn(KNOWN_UNOWNED, file), file + " is in the census (list it in KNOWN_UNOWNED, even with [])");
    assert.ok(life[part], `${file}: part ${part} is registered`);
    const live = new Set(stateLets(read(file)));
    for (const l of lets) assert.ok(live.has(l), `${file} ${l}: gone — drop it from OWNED`);
    if (life[part] === "reset" || life[part] === "continues") {
      const assigned = resetAssigns(read(file));
      for (const l of lets) assert.ok(assigned.has(l), `${file} ${l}: the ${part} part resets it only if reset() assigns it`);
    }
  }
});

test("the census reads what it claims (a captured closure let counts, a plain local does not)", () => {
  const lets = stateLets(`var M = (function () {
    let mod = 0;
    function create() { let kept = 0, local = 1; const f = () => kept++; return local + f(); }
    function helper() { let tmp = 2; return tmp; }
    return { create, helper };
  })();`);
  assert.deepEqual(lets, ["kept", "mod"]);
});

// #11838 P2 — not a census row, but the pose cache that W.poseGen feeds: the
// world bumps that generation on EVERY executed step, so a sleeping slot must
// key its cache on its own pose, or one awake neighbour re-uploads them all.
// A pool re-uploads only when a slot's version moves, so zero uploads of the
// sleeping pool across 60 stepped generations is zero version changes.
test("debris draw: sleeping slots keep their version while an awake neighbour steps 60 times (#11838 P2)", () => {
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(`${ROOT}/js/physics/debris-draw.js`, "utf8"), ctx, { filename: absSrc("js/physics/debris-draw.js") });
  const drawPool = vm.runInContext("DebrisDraw.drawPool", ctx);
  const uploads = { shard: [], marble: [] };
  const gfx = { createInstancedBatch: (geom, mats) => ({ key: geom.key, instances: mats.length / 16 }),
    updateInstances: (b, mats, n) => uploads[b.key].push(Array.from(mats).slice(0, n * 16)),
    drawInstanced: () => {}, freeInstancedBatch: () => {}, createMesh: () => ({}), draw: () => {} };
  const slot = (x, asleep) => {
    const st = { x, asleep };
    return { live: true, scale: 1, st, body: { isSleeping: () => st.asleep,
      translation: () => ({ x: st.x, y: 0, z: 0 }), rotation: () => ({ x: 0, y: 0, z: 0, w: 1 }) } };
  };
  const pool = key => ({ key, geom: () => ({ key }), opts: {}, all: false, unitScale: false });
  const sleepers = Array.from({ length: 8 }, (_, i) => slot(i, true)), awake = slot(100, false);
  let gen = 1;
  const frame = () => { drawPool(gfx, pool("shard"), 24, sleepers, gen); drawPool(gfx, pool("marble"), 24, [awake], gen); };
  frame();
  assert.equal(uploads.shard.length, 1); assert.equal(uploads.marble.length, 1);
  for (let step = 0; step < 60; step++) {
    awake.st.x += 0.5; gen++;    // debris-world: every executed world.step bumps _drawPoseGen
    frame();
  }
  assert.equal(uploads.marble.length, 61, "the awake neighbour still uploads every step");
  assert.equal(uploads.shard.length, 1, "no sleeping slot changed version, so no re-upload");
  // A re-seat of a sleeping body (posed()/respawn) still repacks it.
  sleepers[3].st.x = 42; gen++; frame();
  assert.equal(uploads.shard.length, 2); assert.equal(uploads.shard.at(-1)[3 * 16 + 12], 42);
});
