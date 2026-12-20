// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
// @doc tip-sweep (#7907, D4 A on #7517): every 2 h, the browser groups no merge since their last sweep routed; tip-sweep.yml runs them and tip-alarm reads the verdict.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { builtinModules } from "node:module";
import { execFileSync } from "node:child_process";
import { parse as parseYAML } from "yaml";
import { planGroup, planSweep, lastSweeps, sweepGroups, routeGroups, IGNORABLE, LANES, JOB_PREFIX, EXCLUDED, SWEEP_SHARDS, RUN_CAP_MIN, shardMinutes, shardInclude, groupOfJob, loadShardPlanner } from "../../tools/ci/tip-sweep.mjs";
import { shardPlan, runShardArgs, groupFiles } from "../../tools/ci/remote-group.mjs";
import { WATCHED } from "../../tools/ci/tip-alarm.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

/** A fixture router: each merge's files name the groups it routes (`route:A,B`). */
const route = (files) => new Set(files.flatMap((f) => (f.match(/^route:(.*)$/)?.[1] || "").split(",").filter(Boolean)));
const m = (sha, ...files) => ({ sha, files });
const entry = (group, merges, o = {}) => ({ group, merges, at: "", red: false, ...o });
const workflow = () => parseYAML(fs.readFileSync(new URL("../../.github/workflows/tip-sweep.yml", import.meta.url), "utf8"));

test("Done-when: merges routing {A, B} out of {A, B, C, D} plan {C, D}; an unmoved tip plans nothing", () => {
  // Each merge routes {A, B} (a merge routing only B after one routing A re-opens A: the next test).
  const merges = [m("1111111111", "route:A,B"), m("2222222222", "route:A,B", "js/car/parts.js")];
  const p = planSweep({ entries: ["A", "B", "C", "D"].map((g) => entry(g, merges)), route });
  assert.deepEqual(p.include, [{ group: "C", lane: 1 }, { group: "D", lane: 2 }]);
  assert.deepEqual(p.skipped.map((s) => s.group), ["A", "B"]);
  assert.equal(p.reasons.C, "no merge since 11111111 routed it");
  const still = planSweep({ entries: ["A", "B", "C", "D"].map((g) => entry(g, [])), route });
  assert.deepEqual(still.include, []);
  assert.equal(still.reasons.C, "the tip has not moved since its last sweep");
});

test("a merge that routes the group covers it only up to itself; a later unrouted runtime merge re-opens it", () => {
  assert.equal(planGroup({ group: "A", merges: [m("1", "route:B"), m("2", "route:A")], route }).plan, false, "A's run covered the earlier merge too");
  const d = planGroup({ group: "A", merges: [m("1", "route:A"), m("2", "route:B")], route });
  assert.deepEqual(d, { plan: true, reason: "no merge since 2 routed it" });
});

test("docs-only merges move nothing; a red last sweep is re-run even on an unmoved tip, and goes first", () => {
  assert.deepEqual(["docs/DECISIONS.md", ".claude/skills/a/SKILL.md", "js/car/parts.js", "tools/ci/tip-alarm.mjs"].map((f) => IGNORABLE.test(f)), [true, true, false, false]);
  assert.deepEqual(planGroup({ group: "A", merges: [m("1", "docs/DECISIONS.md", "AGENTS.md")], route }), { plan: false, reason: "only docs moved since its last sweep" });
  assert.deepEqual(planGroup({ group: "A", merges: [], red: true, route }), { plan: true, reason: "its last sweep was red" });
  const p = planSweep({ route, max: 2, entries: [entry("B", [m("1", "js/car/parts.js")], { at: "2026-12-01T00:00:00Z" }), entry("C", [m("1", "js/car/parts.js")]), entry("Z", [], { red: true, at: "2026-12-07T00:00:00Z" })] });
  assert.deepEqual(p.include.map((i) => i.group), ["Z", "C"], "red first, then the stalest base (never swept sorts first)");
  assert.deepEqual(p.deferred, ["B"], "past the cap: deferred, its base kept for the next sweep");
});

test("lanes stay within the fleet-wide browser lanes", () => {
  const p = planSweep({ route, max: 20, entries: Array.from({ length: 12 }, (_, i) => entry(`g${String(i).padStart(2, "0")}`, [m("1", "js/car/parts.js")])) });
  assert.ok(p.include.every((i) => i.lane >= 1 && i.lane <= LANES));
});

test("lastSweeps: each group's newest verdict job sets its base; cancelled / skipped jobs and other jobs do not", () => {
  const runs = [
    { head_sha: "new", created_at: "t2", jobs: [{ name: "sweep A", conclusion: "failure" }, { name: "sweep B", conclusion: "cancelled" }, { name: "Plan the tip sweep", conclusion: "success" }] },
    { head_sha: "old", created_at: "t1", jobs: [{ name: "sweep A", conclusion: "success" }, { name: "sweep B", conclusion: "success" }] },
  ];
  const s = lastSweeps(runs);
  assert.deepEqual(s.get("A"), { sha: "new", red: true, at: "t2" });
  assert.deepEqual(s.get("B"), { sha: "old", red: false, at: "t1" });
  assert.equal(s.size, 2);
});

test("the real groups: browser groups with a file list, webkit excluded; perf-frametime routes from no js/ edit (B1b)", () => {
  const groups = JSON.parse(fs.readFileSync(new URL("../../tests/groups.json", import.meta.url), "utf8")).groups;
  const all = sweepGroups(groups);
  const has = new Set(all);
  assert.deepEqual(["perf-frametime", "ui", "test", ...EXCLUDED].map((g) => has.has(g)), [true, true, false, ...[...EXCLUDED].map(() => false)]);
  assert.equal(routeGroups(["js/ui/hud.js"]).has("perf-frametime"), false, "the acceptance case: a HUD merge leaves perf-frametime unrouted");
});

test("tip-sweep.yml: schedule + dispatch on the deploy branch, admit before shard planner setup; tip-alarm watches it", () => {
  const wf = workflow();
  assert.deepEqual(Object.keys(wf.on).sort(), ["schedule", "workflow_dispatch"]);
  assert.deepEqual(wf.permissions, {});
  assert.equal(wf.concurrency["cancel-in-progress"], false);
  const [, admit, setup, install, plan] = wf.jobs.plan.steps;
  assert.equal(admit.id, "admit");
  assert.equal(setup.with["node-version"], "22");
  assert.equal(install.run, "npm ci --ignore-scripts");
  assert.deepEqual([setup.if, install.if], Array(2).fill("steps.admit.outcome == 'success'"));
  assert.equal(plan.run, "node tools/ci/tip-sweep.mjs --github --shards");
  assert.equal(wf.jobs.sweep.name, `${JOB_PREFIX}\${{ matrix.name }}`);
  assert.equal(wf.jobs.sweep.concurrency.group, "browser-group-lane-${{ matrix.lane }}");
  assert.equal(wf.jobs.sweep.strategy["fail-fast"], false);
  assert.equal(WATCHED["tip-sweep.yml"].sweepJobs, JOB_PREFIX);
  const alarm = parseYAML(fs.readFileSync(new URL("../../.github/workflows/tip-alarm.yml", import.meta.url), "utf8"));
  assert.equal(alarm.on.workflow_run.workflows.at(-1), wf.name);
});

test("--github with ADMIT=0 plans nothing and exits 0 (a busy pool defers, never reds)", () => {
  const [, ...args] = workflow().jobs.plan.steps.at(-1).run.split(" ");
  const out = execFileSync(process.execPath, args, { cwd: new URL("../../", import.meta.url), encoding: "utf8", env: cleanEnv({ ADMIT: "0", PATH: "/nonexistent" }) });
  assert.equal(out.split("\n")[0], "= tip-sweep 0 group(s): Linux queue busy (queue-depth --admit-optional): every group keeps its base for the next sweep");
});

test("#9366: circuits is planned in shards that each fit in half the run cap at the measured pace (no timeout widened)", () => {
  const cfg = fs.readFileSync(new URL("../../playwright.config.js", import.meta.url), "utf8");
  assert.equal(Number(/process\.env\.CI \? (\d+) : 0\) \* 60_000/.exec(cfg)?.[1]), RUN_CAP_MIN, "RUN_CAP_MIN is Playwright's CI globalTimeout");
  assert.ok(SWEEP_SHARDS.circuits, "the group that timed out at 121/225 (job 147188342729) is sharded");
  assert.ok(SWEEP_SHARDS.ui, "#11942: ui timed out at 229/396 with 0 failed (job 151613433259), so it is sharded");
  for (const [g, s] of Object.entries(SWEEP_SHARDS)) {
    assert.ok(shardMinutes(s) <= RUN_CAP_MIN / 2, `${g}: ${shardMinutes(s).toFixed(1)} min per shard > half of ${RUN_CAP_MIN}`);
    assert.ok(shardMinutes({ ...s, shards: 1 }) > RUN_CAP_MIN, `${g}: one job would not fit, the measurement that made it a shard group`);
  }
  const scripts = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8")).scripts;
  const inc = shardInclude([{ group: "perf-frametime", lane: 1 }, { group: "circuits", lane: 2 }], { planFor: (g, n) => shardPlan(g, n, scripts) });
  const circ = inc.filter((e) => e.group === "circuits");
  assert.deepEqual(circ.map((e) => e.name), ["circuits 1/4", "circuits 2/4", "circuits 3/4", "circuits 4/4"]);
  assert.deepEqual(inc[0], { group: "perf-frametime", name: "perf-frametime", shard: 1, total: 1, plan: "", lane: 1 }, "an unsharded group is one whole job");
  const ui = shardInclude([{ group: "ui", lane: 1 }], { planFor: (g, n) => shardPlan(g, n, scripts) });
  assert.deepEqual(ui.map((e) => e.name), ["ui 1/4", "ui 2/4", "ui 3/4", "ui 4/4"], "#11942: ui runs as four time-packed shards");
  assert.deepEqual(inc.map((e) => e.lane), [1, 2, 3, 4, 5]);
  const wf = workflow().jobs.sweep;
  const resolve = (template, row) => template.replace(/\$\{\{ matrix\.(\w+) \}\}/g, (_, key) => String(row[key]));
  const runGroup = wf.steps.find((step) => step.name === "Run the group");
  const upload = wf.steps.find((step) => step.name === "Failure artifacts");
  const jobNames = inc.map((row) => resolve(wf.name, row));
  const artifacts = inc.map((row) => resolve(upload.with.name, row));
  assert.deepEqual(jobNames, ["sweep perf-frametime", ...[1, 2, 3, 4].map((i) => `sweep circuits ${i}/4`)]);
  assert.deepEqual(artifacts, ["tip-sweep-artifacts-perf-frametime-1-of-1", ...[1, 2, 3, 4].map((i) => `tip-sweep-artifacts-circuits-${i}-of-4`)]);
  const invoke = (row) => {
    const vars = Object.fromEntries(["GROUP", "PLAN", "SHARD", "TOTAL"].map((key) => [key.toLowerCase(), resolve(runGroup.env[key], row)]));
    return runShardArgs(vars, scripts);
  };
  assert.equal(invoke(inc[0]).mode, "count", "the workflow runs a whole unsharded group at 1/1");
  // Every shard is a valid --run-shard input and the shards cover each circuits spec file exactly (pieces count once).
  const seen = [];
  for (const e of circ) {
    const r = invoke(e);
    assert.ok(!r.error && r.mode === "time", JSON.stringify(r));
    seen.push(...r.units.map((u) => u.split("#")[0]));
  }
  assert.deepEqual([...new Set(seen)].sort(), [...groupFiles("circuits", scripts)].sort());
  assert.deepEqual(shardInclude([{ group: "circuits" }], { planFor: () => ({ error: "x" }) }).map((e) => e.name), ["circuits"], "no plan: the whole group, never a dropped one");
});

test("#9366: a sharded group's jobs are one sweep verdict per run", () => {
  assert.deepEqual(["sweep circuits 2/4", "sweep ui", "sweep perf-frametime"].map(groupOfJob), ["circuits", "ui", "perf-frametime"]);
  const runs = [
    { head_sha: "c", created_at: "t3", jobs: [{ name: "sweep circuits 1/4", conclusion: "success" }, { name: "sweep circuits 2/4", conclusion: "cancelled" }] },
    { head_sha: "b", created_at: "t2", jobs: [{ name: "sweep circuits 1/2", conclusion: "success" }, { name: "sweep circuits 2/2", conclusion: "failure" }] },
    { head_sha: "a", created_at: "t1", jobs: [{ name: "sweep ui 1/2", conclusion: "success" }, { name: "sweep ui 2/2", conclusion: "success" }] },
  ];
  const s = lastSweeps(runs);
  assert.deepEqual(s.get("circuits"), { sha: "b", red: true, at: "t2" }, "a cancelled shard is no verdict; a red shard reds the group");
  assert.deepEqual(s.get("ui"), { sha: "a", red: false, at: "t1" });
});

test("incomplete or inconsistent green receipts keep the last sweep base", () => {
  const ok = (name) => ({ name, conclusion: "success" });
  const last = { head_sha: "old", jobs: [ok("sweep circuits")] };
  for (const names of [
    ["sweep circuits 1/4"],
    ["sweep circuits 1/2", "sweep circuits 1/2"],
    ["sweep circuits 1/2", "sweep circuits 2/3"],
    ["sweep circuits", "sweep circuits 2/2"],
  ]) {
    const latest = { head_sha: "new", jobs: names.map(ok) };
    assert.equal(lastSweeps([latest, last]).get("circuits").sha, "old", names.join(", "));
  }
  const full = { head_sha: "new", jobs: [ok("sweep circuits 2/2"), ok("sweep circuits 1/2")] };
  assert.equal(lastSweeps([full, last]).get("circuits").sha, "new");
  const actualFailure = { head_sha: "new", jobs: [{ name: "sweep circuits 1/4", conclusion: "failure" }] };
  assert.equal(lastSweeps([actualFailure, last]).get("circuits").red, true);
});

/** The repo files a module's STATIC import graph loads (import/export … from, bare `import "x"`); a dynamic import()
 *  is not followed. Returns { files, bare: ["<file>: <specifier>"] } for every non-builtin bare specifier. */
function staticGraph(entry) {
  const builtins = new Set(builtinModules);
  const files = new Set(), bare = [];
  const stack = [path.resolve(entry)];
  const re = /^[ \t]*(?:import|export)\b(?:[^;"'`]*?\bfrom\s*|\s*)["']([^"']+)["']/gm;
  while (stack.length) {
    const f = stack.pop();
    if (files.has(f)) continue;
    files.add(f);
    const src = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [, spec] of src.matchAll(re)) {
      if (spec.startsWith(".")) stack.push(path.resolve(path.dirname(f), spec));
      else if (!spec.startsWith("node:") && !builtins.has(spec)) bare.push(`${path.relative(process.cwd(), f)}: ${spec}`);
    }
  }
  return { files, bare };
}

test("#9393: admission deferral runs with no node_modules: tip-sweep.mjs and queue-depth.mjs import no npm package", () => {
  for (const entry of ["tools/ci/tip-sweep.mjs", "tools/ci/queue-depth.mjs"]) {
    const { files, bare } = staticGraph(entry);
    assert.ok(files.size > 3, `${entry}: the walker followed its relative imports (${files.size} files)`);
    assert.deepEqual(bare, [], `${entry} statically loads an npm package before admission: load it lazily`);
  }
  // The walker catches the #9374 regression: remote-group.mjs reaches espree through select-budget.mjs.
  assert.ok(staticGraph("tools/ci/remote-group.mjs").bare.some((b) => b.endsWith(": espree")), "the walker sees espree");
});

test("#9393: loadShardPlanner (the lazy --shards path) plans circuits exactly as remote-group shardPlan", async () => {
  const scripts = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8")).scripts;
  const planFor = await loadShardPlanner(scripts);
  assert.deepEqual(planFor("circuits", SWEEP_SHARDS.circuits.shards), shardPlan("circuits", SWEEP_SHARDS.circuits.shards, scripts));
});

// #13678 item 4: a merge that routes `circuits` without touching terrain-over-road's paths ran its VM twin, not the
// browser loop, so it no longer covers the group and the tip sweep (and its alarm) runs the loop on the tip.
test("routeGroups: circuits counts as covered only when the merge reached terrain-over-road's paths", async () => {
  const { pick } = await import("../../tools/ci/pick-tests.mjs");
  const spec = "tests/specs/props-over-road.spec.js";
  assert.ok(pick([spec]).has("circuits"), "precondition: pick-tests routes this file to circuits");
  assert.equal(routeGroups([spec]).has("circuits"), false, "the merge skipped the browser loop: not coverage");
  assert.equal(routeGroups(["js/track/tracks.js"]).has("circuits"), true);
  assert.equal(routeGroups(["js/circuits/monza.js"]).has("circuits"), true);
  const merges = [{ sha: "a".repeat(40), files: ["js/circuits/monza.js"] }, { sha: "b".repeat(40), files: [spec] }];
  assert.equal(planGroup({ group: "circuits", merges }).plan, true, "a later loop-skipping merge leaves circuits uncovered");
});
