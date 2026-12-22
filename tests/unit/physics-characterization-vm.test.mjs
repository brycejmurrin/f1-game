/* physics-characterization-vm.test.mjs — the browser characterization spec's
 * recipe, replayed in the Node VM against the SAME committed baseline.
 *
 * tests/specs/physics-characterization.spec.js pins the driving model's numbers
 * across commits; tests/data/physics-baseline.json is the ground truth it wrote
 * from a real Chromium run. This file drives tools/lib/game-vm.cjs through the
 * identical scenarios (seed, reset, scripted inputs, 1/60 steps, a physState
 * row every 15 steps, rounded to 1e-4) and asserts equality with that file —
 * so it proves two things at once: the harness IS the browser's physics, and
 * an edit that moves the model is caught in ~3 s without a browser.
 *
 * NEVER regenerate the baseline from here: it belongs to the browser spec
 * (APEX_UPDATE_BASELINE=1 npx playwright test physics-characterization). A
 * divergence is reported as the first differing scenario / step / field with
 * both values — read it, do not loosen it.
 *
 * Run: node --test tests/unit/physics-characterization-vm.test.mjs
 */
import { test, before, after } from "node:test";
import * as espree from "espree";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASELINE = path.join(HERE, "..", "data", "physics-baseline.json");

// Verbatim from the browser spec — the two lists must stay identical.
const SCENARIOS = [
  { name: "straight-line accel", seed: 7, frac: 0.05, speed: 20,
    steps: [{ n: 120, in: { throttle: true, steer: 0 } }] },
  { name: "steady corner load", seed: 7, frac: 0.28, speed: 55,
    steps: [{ n: 90, in: { throttle: true, steer: 0.6 } }] },
  { name: "trail brake into rotation", seed: 11, frac: 0.28, speed: 70,
    steps: [{ n: 45, in: { brake: true, steer: 0.5 } }, { n: 45, in: { throttle: true, steer: 0.3 } }] },
  { name: "off-track recovery", seed: 3, frac: 0.5, speed: 45, x: 11,
    steps: [{ n: 90, in: { throttle: true, steer: -0.4 } }] },
  { name: "right-hand loaded corner", seed: 5, frac: 0.83, speed: 50, wide: true,
    steps: [{ n: 90, in: { throttle: true, steer: 0.75 } }] },
  { name: "boost and x-mode on the straight", seed: 9, frac: 0.92, speed: 60, wide: true, aero: true, boost: true,
    steps: [{ n: 120, in: { throttle: true, steer: 0 } }] },
  { name: "kerb strike", seed: 13, frac: 0.368, speed: 40, x: 8.5, wide: true,
    steps: [{ n: 90, in: { throttle: true, steer: 0.5 } }] },
  { name: "ai car launch", seed: 7, frac: 0.05, speed: 20, wide: true, ai: 1,
    steps: [{ n: 120, in: { throttle: true, steer: 0 } }] },
  { name: "wet right-hand corner", seed: 5, frac: 0.83, speed: 50, wide: true, wx: "wet",
    steps: [{ n: 90, in: { throttle: true, steer: 0.75 } }] },
];
const FIELDS = ["s", "x", "speed", "slipDeg", "head", "prog"];
const WIDE = ["yawRate", "gear", "aeroX", "energy"];
const fieldsOf = (s) => [...FIELDS, ...(s.wide ? WIDE : []), ...(s.ai != null ? ["ai.s", "ai.x", "ai.speed"] : [])];
// JSON stores a rounded -0 as 0. Compare the same representation on replay.
const R = (v) => (typeof v === "number" && isFinite(v) ? (Math.round(v * 1e4) / 1e4 || 0) : v);

// Read only literal recipe data, never evaluate the browser module or import
// Playwright. Full AST equality catches durations, inputs, offsets and order.
function browserScenarios(source) {
  const ast = espree.parse(source, {ecmaVersion: "latest", sourceType: "module"});
  const literal = (node) => {
    if (node.type === "Literal") return node.value;
    if (node.type === "UnaryExpression" && node.operator === "-") return -literal(node.argument);
    if (node.type === "ArrayExpression") return node.elements.map(literal);
    if (node.type === "ObjectExpression") return Object.fromEntries(node.properties.map((p) => {
      assert.equal(p.type, "Property", "recipe must remain serializable data");
      return [p.key.name ?? p.key.value, literal(p.value)];
    }));
    assert.fail(`unsupported recipe node ${node.type}; keep browser and VM recipes comparable`);
  };
  const declaration = ast.body.filter((n) => n.type === "VariableDeclaration")
    .flatMap((n) => n.declarations).find((n) => n.id.name === "SCENARIOS");
  assert.ok(declaration, "browser recipe SCENARIOS is required");
  return literal(declaration.init);
}
const browserSource = () => fs.readFileSync(path.join(HERE, "..", "specs", "physics-characterization.spec.js"), "utf8");

test("the complete ordered scenario recipes match the browser spec", () => {
  const spec = browserSource();
  assert.deepEqual(browserScenarios(spec), SCENARIOS, "browser/VM recipe drift: compare every input, duration, lateral offset and scenario/stage order");
  assert.ok(spec.includes("if (i % 15 === 0)") && spec.includes("Math.round(v * 1e4) / 1e4"), "spec sampling or rounding changed");
  assert.ok(spec.includes("row.push(p.yawRate, c.gear, p.aeroX, c.energy)") && spec.includes("row.push(q.s, q.x, q.speed)"),
    "spec wide/ai columns changed: keep them identical to run() below");
  assert.ok(spec.includes("pinFactorySeat"),
    "browser characterization must pin factory McLaren before loadTrack so GarageDefaults cannot move the baseline");
});

test("recipe parity detects changes invisible to scenario-name checks", () => {
  const source = browserSource();
  for (const [from, to] of [["n: 120", "n: 121"], ["steer: 0.6", "steer: 0.7"],
    ["x: 11", "x: 12"], ["throttle: true, steer: 0", "throttle: false, steer: 0"],
    ["boost: true", "boost: false"], ['wx: "wet"', 'wx: "dry"'], ["ai: 1", "ai: 2"]]) {
    assert.ok(source.includes(from), `mutation anchor missing: ${from}`);
    assert.notDeepEqual(browserScenarios(source.replace(from, to)), SCENARIOS, from);
  }
  const reordered = browserScenarios(source);
  reordered.reverse();
  assert.notDeepEqual(reordered, SCENARIOS, "scenario order matters");
  const stages = browserScenarios(source);
  stages.find((s) => s.name === "trail brake into rotation").steps.reverse();
  assert.notDeepEqual(stages, SCENARIOS, "stage order matters");
});

// ONE boot for the file (createGame ~2-3 s on this box); each scenario is its
// own test so a divergence is named by scenario and the per-test wall stays
// well under the 5 s budget. reset() between scenarios is what the browser
// spec does too — the run order is the recipe.
//
// A3: grip-sensitive baselines assume dry. createGame({track}) races with
// wx||"dry", but we re-pin and assert wetness so a leftover wet enum / arc
// cannot silently rescale gripMult under the committed numbers.
let g = null;
before(async () => {
  g = await createGame({ track: "monza", wx: "dry", storage: { pace: 11, adaptiveButtons: 5 } });
  g.apex.weather("dry");
  g.apex.step(0, 1);
});
after(() => { if (g) g.close(); });

test("A3: characterization boot pins dry weather and zero wetness", () => {
  assert.equal(g.G.raceWeather, "dry");
  assert.equal(g.G.trackWetness(), 0);
  assert.equal(g.G.trackWetness(), 0);
  assert.equal(g.G.frame.wetness || 0, 0);   // render() is the one producer now (unset until a frame renders; every reader defaults to 0)
  assert.equal(g.G.gripMult({ tread: 0 }), 1);
});

function run(a, s) {
  a.weather(s.wx || "dry");
  a.step(0, 1);
  a.seed(s.seed);
  a.reset(s.frac, s.speed, s.x || 0);
  if (s.aero) a.aero(true);
  if (s.boost) a.setBoost(true);
  const trace = [];
  for (const stage of s.steps) {
    a.setInput(stage.in);
    for (let i = 0; i < stage.n; i++) {
      a.step(1 / 60, 1);
      if (i % 15 === 0) {
        const p = a.physState();
        const row = [p.s, p.x, p.speed, p.slipDeg, p.head, p.prog];
        if (s.wide) { const c = a.carAt(); row.push(p.yawRate, c.gear, p.aeroX, c.energy); }
        if (s.ai != null) { const q = a.carAt(s.ai); row.push(q.s, q.x, q.speed); }
        trace.push(row.map(R));
      }
    }
  }
  a.clearInput();
  return trace;
}

const want = JSON.parse(fs.readFileSync(BASELINE, "utf8"));
for (const s of SCENARIOS) {
  test(`"${s.name}" reproduces the browser baseline number for number`, () => {
    const w = want[s.name];
    assert.ok(Array.isArray(w), `baseline lacks scenario "${s.name}"`);
    const v = run(g.apex, s);
    assert.equal(v.length, w.length, `${v.length} rows vs baseline ${w.length}`);
    const fields = fieldsOf(s);
    for (let r = 0; r < w.length; r++) {
      assert.equal(w[r].length, fields.length, `baseline row ${r} has ${w[r].length} fields, recipe wants ${fields.length}`);
      for (let c = 0; c < fields.length; c++) {
        if (v[r][c] !== w[r][c]) {
          assert.fail(`diverges at step ${r * 15} field ${fields[c]}: vm=${v[r][c]} browser=${w[r][c]} ` +
            `(row vm=${JSON.stringify(v[r])} browser=${JSON.stringify(w[r])})`);
        }
      }
    }
  });
}

// ── Beyond monza: banking, a hairpin, and the ROOKIE assists (T4 row 18) ─────
//
// Every scenario above runs on monza with no assist, so two of the model's
// regions had no number pinned at all: the banked-road terms (bankMu and
// crossGrade in game.js updateCar, from Tracks.banking) and the steering
// assists a ROOKIE player drives with (road-follow help and racing-line pull,
// the channel AGENTS.md §Physics lets the curvature reach the driver through).
// These rows are VM-ONLY goldens (2026-12-17; re-recorded for #14132's grip pair): the
// browser baseline above is blessed by the browser spec alone, so these are
// NOT in tests/data/physics-baseline.json and never written to it. Same recipe
// shape, same run(), same 1e-4 rounding. A change that moves them is a physics
// change: re-record deliberately and say why in the PR, never loosen.
//
// Fracs measured on the VM: zandvoort 0.895 runs into the Arie Luyendyk
// banking (roll -0.31 rad at 0.911, a right-hander: k < 0); monaco 0.38 brakes to a
// near stop at the Grand Hotel hairpin's apex (k 0.097 at 0.384, a left) and
// leaves on full lock, the open-loop line that stays off the walls. ROOKIE is applied the
// way a player does it, the SETTINGS chip's own click handler.
const EXTRA = [
  { name: "zandvoort banked right", track: "zandvoort", seed: 5, frac: 0.895, speed: 55, wide: true,
    steps: [{ n: 90, in: { throttle: true, steer: 0.4 } }] },
  { name: "monaco hairpin", track: "monaco", seed: 5, frac: 0.38, speed: 10, wide: true,
    steps: [{ n: 30, in: { brake: true, steer: 1 } }, { n: 60, in: { throttle: true, steer: 1 } }] },
];
// Assist-off rows first, then the chip, then the ROOKIE twins: the chip is a
// stored setting and nothing here hands it back.
const EXTRA_RUNS = [...EXTRA.map((s) => ({ ...s, rookie: false })), ...EXTRA.map((s) => ({ ...s, rookie: true }))];
const EXTRA_GOLDEN = {
  "zandvoort banked right": [
    [3774.2697, -0.003, 55.0045, 0.0644, 0.3837, 3774.2697, 0.0539, 8, 0, 1],
    [3787.9853, -0.6271, 55.0447, -1.0782, 0.3322, 3787.9853, 0.2508, 8, 0, 1],
    [3801.5122, -2.203, 54.9823, -1.5568, 0.2678, 3801.5122, 0.2607, 8, 0, 1],
    [3814.6125, -4.5204, 54.8383, -1.5708, 0.2023, 3814.6125, 0.2625, 8, 0, 1],
    [3827.8447, -7.1145, 54.4964, -1.4828, 0.1365, 3827.8447, 0.2639, 8, 0, 1],
    [3839.864, -9.872, 52.993, -1.8081, 0.0695, 3839.864, 0.2727, 8, 0, 1],
  ],
  "monaco hairpin": [
    [1252.2117, 0.0341, 9.4206, 1.3692, -2.1109, 1252.2117, 0.1967, 2, 0, 1],
    [1253.45, 0.5524, 1.8326, 14.9797, -2.2248, 1253.45, 0.3555, 1, 0, 1],
    [1253.4084, 0.5425, -0.7258, -0.0428, -2.2316, 1253.4084, -0.1751, 1, 0, 1],
    [1253.438, 0.5514, 0.8831, -0.0478, -2.2111, 1253.438, 0.094, 1, 0, 1],
    [1253.8164, 0.7067, 2.456, 12.0497, -2.253, 1253.8164, 0.3439, 1, 0, 1],
    [1254.4219, 1.1793, 3.9619, 10.1101, -2.3444, 1254.4219, 0.3667, 1, 0, 1],
  ],
  "zandvoort banked right (ROOKIE)": [
    [3774.2695, 0.0005, 54.9939, 0.1854, 0.382, 3774.2695, 0.1553, 8, 0, 1],
    [3787.9931, -0.1988, 54.7139, -3.154, 0.2343, 3787.9931, 0.7231, 8, 0, 1],
    [3801.5618, -0.198, 53.75, -5.0253, 0.0392, 3801.5618, 0.8251, 8, 0, 1],
    [3814.8988, 0.6636, 52.6043, -5.5499, -0.162, 3814.8988, 0.734, 8, 0, 1],
    [3827.8601, 2.8176, 51.9537, -4.4432, -0.3221, 3827.8601, 0.5755, 8, 0, 1],
    [3841.116, 5.9813, 51.6671, -3.6219, -0.464, 3841.116, 0.5699, 8, 0, 1],
  ],
  "monaco hairpin (ROOKIE)": [
    [1252.2129, 0.0336, 9.4937, 1.1367, -2.1104, 1252.2129, 0.1645, 2, 0, 1],
    [1253.5569, 0.4216, 2.102, 5.5631, -2.1636, 1253.5569, 0.1788, 1, 0, 1],
    [1253.5439, 0.4189, -0.6423, -0.0312, -2.1652, 1253.5439, -0.1087, 1, 0, 1],
    [1253.5946, 0.4315, 0.967, -0.046, -2.1608, 1253.5946, 0.132, 1, 0, 1],
    [1254.0023, 0.5692, 2.5391, 5.7025, -2.2033, 1254.0023, 0.1734, 1, 0, 1],
    [1254.6974, 0.9045, 4.0636, 4.3111, -2.245, 1254.6974, 0.1609, 1, 0, 1],
  ],
};

let g2 = null;
after(() => { if (g2) g2.close(); });
for (const s of EXTRA_RUNS) {
  const label = `${s.name}${s.rookie ? " (ROOKIE)" : ""}`;
  test(`"${label}" reproduces its recorded VM golden number for number`, async () => {
    if (!g2) g2 = await createGame({ track: s.track, wx: "dry", storage: { pace: 11, adaptiveButtons: 5 } });
    if (g2.apex.info().track !== s.track) await g2.race(s.track, "day", "dry");
    assert.equal(g2.apex.info().track, s.track);
    const preset = () => JSON.parse(g2.sandbox.localStorage.getItem("apex26.preset") || "null");
    if (s.rookie && preset() !== "rookie") {
      g2.sandbox.document.getElementById("pm-preset-rookie").onclick();
      assert.equal(preset(), "rookie", "the ROOKIE chip did not take");
    }
    assert.equal(preset() === "rookie", s.rookie, "assist state differs from the recipe");
    const v = run(g2.apex, s), w = EXTRA_GOLDEN[label];
    assert.ok(Array.isArray(w), `no golden for "${label}": vm=${JSON.stringify(v)}`);
    assert.deepEqual(v, w, `"${label}" moved: vm=${JSON.stringify(v)}`);
  });
}
