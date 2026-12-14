/* determinism-bisect.test.mjs — opt-in step-hash trace + first-divergent-step
 * finder. Injects one Math.random() read that perturbs player.speed and checks
 * the tool localises it to that step and field (#2963).
 *
 * Run: node --test tests/unit/determinism-bisect.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { MCP, ROOT, callTools, rpc } from "../helpers/apex-tools-mcp.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { executeSimulationTrace } from "../../tools/mcp/apex-sim-trace.mjs";
import {
  findFirstDivergence,
  hashState,
  flattenState,
  parseArgs,
  runStepTrace,
} from "../../tools/check/determinism-bisect.mjs";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

let g = null;
before(async () => {
  g = await createGame({ track: "monza", stepTrace: true });
  await g.race("monza");
});
after(() => { if (g) g.close(); });

test("bisect CLI defaults the right seed to either left alias and respects explicit seeds in either order", () => {
  const seeds = (args) => {
    const { seedA, seedB } = parseArgs(args);
    return [seedA, seedB];
  };
  assert.deepEqual(seeds([]), [42, 42]);
  assert.deepEqual(seeds(["--seed-b", "7"]), [42, 7]);
  for (const flag of ["--seed", "--seed-a"]) {
    const left = [flag, "13"], right = ["--seed-b", "7"];
    assert.deepEqual(seeds(left), [13, 13]);
    assert.deepEqual(seeds([...left, ...right]), [13, 7]);
    assert.deepEqual(seeds([...right, ...left]), [13, 7]);
  }
});

test("findFirstDivergence is null on identical synthetic traces", () => {
  const row = {
    step: 0,
    player: { s: 1, x: 0, speed: 50, px: 0, pz: 0, head: 0 },
    field: [{ id: 0, code: "P", s: 1, x: 0, speed: 50, prog: 1 }],
    rng: { seed: 42, stream: 99 },
    timers: { pending: 0, rows: [] },
  };
  assert.equal(findFirstDivergence([row], [structuredClone(row)]), null);
  assert.equal(hashState(row).length, 40);
});

test("findFirstDivergence names the step and field on a planted diff", () => {
  const a = {
    step: 3,
    player: { s: 1, x: 0, speed: 50, px: 0, pz: 0, head: 0 },
    field: [],
    rng: { seed: 1, stream: 1 },
    timers: { pending: 0, rows: [] },
  };
  const b = structuredClone(a);
  b.player.speed = 51;
  const d = findFirstDivergence([a, a, a, a], [a, a, a, b]);
  assert.ok(d, "expected a divergence");
  assert.equal(d.step, 3);
  assert.ok(d.fields.includes("player.speed"), d.fields.join(","));
  assert.ok(Object.keys(flattenState(a)).some((k) => k.startsWith("player.")));
});

test("stepTrace is empty when opt-in is off (zero cost default)", async () => {
  const plain = await createGame({ track: "monza" });
  try {
    await plain.race("monza");
    plain.apex.headless(true);
    plain.apex.reset(0.02, 55, 0, 42);
    plain.step(5);
    assert.deepEqual(plain.stepTrace, []);
  } finally {
    plain.close();
  }
});

test("a failed step trace restores the borrowed VM's controls and headless mode", async () => {
  const failure = new Error("trace interrupted");
  try {
    for (const [headless, input] of [[false, null], [true, { brake: true }]]) {
      g.apex.headless(headless);
      g.apex.setInput(input);
      await assert.rejects(runStepTrace({
        game: g, steps: 1,
        inject() { throw failure; },
      }), error => error === failure);
      assert.deepEqual({ input: g.G._testInput, headless: g.apex.headless() }, { input, headless });
    }
  } finally {
    g.apex.clearInput();
    g.apex.headless(false);
  }
});

test("one Math.random() inject is localised to its step and player.speed", async () => {
  const steps = 24;
  const injectAt = 11;
  const baseline = await runStepTrace({ seed: 42, steps, game: g });
  const poisoned = await runStepTrace({
    seed: 42,
    steps,
    game: g,
    injectBefore: (i, handle) => {
      if (i !== injectAt) return;
      // One unseeded Math.random() read that reaches a hashed field — the
      // shape a cosmetic-vs-sim leak takes when Math.random touches physics.
      const delta = 0.25 + Math.random() * 0.5;
      const p = handle.G && handle.G.player;
      assert.ok(p, "player must exist for the inject");
      p.speed = (p.speed || 0) + delta;
    },
  });
  assert.equal(baseline.length, steps);
  assert.equal(poisoned.length, steps);
  assert.equal(findFirstDivergence(baseline, baseline), null, "same seed must match itself");
  const d = findFirstDivergence(baseline, poisoned);
  assert.ok(d, "inject must produce a divergence");
  assert.equal(d.step, injectAt, `expected step ${injectAt}, got ${d.step}`);
  assert.ok(
    d.fields.some((f) => f === "player.speed" || f.startsWith("player.speed")),
    `expected player.speed among fields, got: ${d.fields.slice(0, 20).join(", ")}`,
  );
});

test("VM trace receipts preserve provenance and pinpoint the first changed field offline", async () => {
  const root = mkTmpDir("sim-trace-");
  const before = { head: "a".repeat(40), tree: "b".repeat(40), dirty: false };
  const after = { ...before, tree: "c".repeat(40), dirty: true };
  const sources = [before, after];
  const record = { op: "record", track: "monza", seed: 42, ticks: 4, input: { brake: false } };
  const saved = await executeSimulationTrace(record, { root, identify: () => sources.shift(), run: options => runStepTrace({ ...options, game: g }) });
  assert.equal(saved.browser, false);
  assert.equal(saved.source.state, "changed");
  assert.deepEqual(saved.source.before, before);
  assert.deepEqual(saved.source.after, after);
  assert.equal(saved.recipe.tickHz, 60);
  assert.equal(saved.recipe.input.throttle, true);
  const filename = path.join(root, saved.receipt.path);
  const document = JSON.parse(fs.readFileSync(filename, "utf8"));
  assert.equal(document.trace.length, 4);
  assert.equal(document.trace[0].rng.seed, 42);
  const compare = (a, b) => executeSimulationTrace({ op: "compare", before: a, after: b }, { root, run: () => assert.fail("compare started a VM") });
  const equal = await compare(saved.receipt, saved.receipt);
  assert.equal(equal.verdict, "equal");
  assert.equal(equal.comparedTicks, 4);
  assert.equal(equal.sources.before.state, "changed");
  assert.ok(document.trace[0].timers.rows.length > 0);
  const later = await executeSimulationTrace(record, { root, identify: () => after,
    run: async () => document.trace.map(row => ({ ...row, timers: {
      ...row.timers, rows: row.timers.rows.map(timer => ({ ...timer, at: 1000000 })) } })) });
  assert.equal((await compare(saved.receipt, later.receipt)).verdict, "equal");

  function writeCase(value) {
    const relative = `artifacts/simulation-traces/${randomUUID()}.json`;
    const data = typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value);
    fs.writeFileSync(path.join(root, relative), data);
    return { path: relative, sha256: createHash("sha256").update(data).digest("hex") };
  }

  const changed = structuredClone(document);
  const oldSpeed = changed.trace[2].player.speed;
  changed.trace[2].player.speed += 0.25;
  const different = await compare(saved.receipt, writeCase(changed));
  assert.equal(different.verdict, "different");
  assert.deepEqual(different.firstDifference, { tick: 2, fieldCount: 1,
    fields: [{ field: "player.speed", before: oldSpeed, after: oldSpeed + 0.25, beforePresent: true, afterPresent: true }] });

  const other = await executeSimulationTrace({ ...record, seed: 7 }, { root, identify: () => before, run: options => runStepTrace({ ...options, game: g }) });
  const mismatch = await compare(saved.receipt, other.receipt);
  assert.equal(mismatch.verdict, "incomparable");
  assert.equal(mismatch.reason, "recipe");
  assert.equal((await compare(saved.receipt, writeCase({ ...document, schema: 2 }))).reason, "trace_schema");
  for (const [value, code] of [
    ["{", "trace_invalid"],
    [{ ...document, recipeDigest: "wrong" }, "trace_invalid"],
    [{ ...document, trace: document.trace.slice(0, -1) }, "trace_invalid"],
    [{ ...document, trace: [{ ...document.trace[0], player: { ...document.trace[0].player, speed: [] } }, ...document.trace.slice(1)] }, "trace_invalid"],
    [Buffer.alloc(2 * 1024 * 1024 + 1), "trace_too_large"],
  ]) {
    await assert.rejects(compare(saved.receipt, writeCase(value)), { traceCode: code });
  }
  await assert.rejects(compare(saved.receipt, { ...saved.receipt, sha256: "a".repeat(64) }), { traceCode: "trace_changed" });
  await assert.rejects(compare(saved.receipt, { ...saved.receipt, path: "scratch/../../outside.json" }), { traceCode: "bad_args" });
  const link = `artifacts/simulation-traces/${randomUUID()}.json`;
  fs.symlinkSync(filename, path.join(root, link));
  await assert.rejects(compare(saved.receipt, { ...saved.receipt, path: link }), { code: "ELOOP" });
});

test("MCP trace schema exposes nested args and validates dry-run plans before spawning", () => {
  const [catalog] = rpc([{ jsonrpc: "2.0", id: 1, method: "tools/list" }]);
  const tool = catalog.result.tools.find(({ name }) => name === "apex_sim_trace");
  // #11184: readOnlyHint false is the MCP default, so the compact listing omits it; the full listing states it.
  const full = JSON.parse(spawnSync(process.execPath, [MCP, "list-tools"], { encoding: "utf8", cwd: ROOT }).stdout)
    .find(({ name }) => name === "apex_sim_trace");
  assert.equal(full.annotations.readOnlyHint, false);
  assert.equal(full.annotations.destructiveHint, false);
  assert.equal(tool.annotations.readOnlyHint, undefined, "compact omits a default-valued hint");
  assert.equal(tool.annotations.destructiveHint, false);
  assert.equal(tool.inputSchema.properties.input.properties.steer.type, "number");
  assert.deepEqual(tool.inputSchema.properties.before.required, ["path", "sha256"]);
  const ref = { path: `artifacts/simulation-traces/${randomUUID()}.json`, sha256: "a".repeat(64) };
  const [record, compare, mixed, malformed, tooMany] = callTools([
    [tool.name, { op: "record", dryRun: true, track: "Monza", seed: 7 }],
    [tool.name, { op: "compare", before: ref, after: ref, dryRun: true }],
    [tool.name, { op: "compare", before: ref, after: ref, dryRun: true, ticks: 5 }],
    [tool.name, { op: "compare", before: { ...ref, sha256: "not-a-sha" }, after: ref, dryRun: true }],
    [tool.name, { op: "record", dryRun: true, ticks: 301 }],
  ]).map(({ body }) => body);
  assert.equal(record.recipe.track, "monza");
  assert.equal(record.recipe.seed, 7);
  assert.equal(record.recipeDigest, `sha256:${createHash("sha256").update(JSON.stringify(record.recipe)).digest("hex")}`);
  assert.equal(record.receipt, undefined);
  assert.deepEqual(compare, { ok: true, dryRun: true, browser: false, op: "compare", before: ref, after: ref });
  assert.deepEqual([mixed.error, malformed.error, tooMany.error], ["bad_args", "bad_args", "bad_args"]);
});
