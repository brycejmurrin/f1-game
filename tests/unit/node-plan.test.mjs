// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
// node-plan.test.mjs — the per-PR plan for ci.yml's node-suites job.
//
// The plan decides, on a pull request only, which multi-minute node scripts
// run. Two things must never regress: a diff the planner cannot route RUNS
// EVERYTHING (fail safe), and every script it may skip is still an
// `npm run test:<x>` line in the "Pure-node unit suites" step (deploy.mjs and
// twinned-specs.mjs derive the gate from that text, so a script wrapped out of
// that form would silently leave the derived gate).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { plan, toShell, SCOPED, RUN_ALL_PATHS, ALWAYS_ON_TOPICAL, THINNED_VM, topicalTfOverlap, adaptedGroups, circuitsOf, scriptBuilds, unitFileOwnership } from "../../tools/ci/node-plan.mjs";
import { COMMENT_ONLY_REASON, commentOnlyDiff } from "../../tools/ci/pick-tests.mjs";
import { filesFor, runGroup } from "../../tools/ci/run-group.mjs";
import { spawnSync } from "node:child_process";
import { nodeGroupPhases, fileVerdicts, runNodeGroup, withFileVerdict, streamReporter, quietLines, checkPhase } from "../../tools/ci/run-node-group.mjs";
import { collect } from "../../tools/ci/file-verdict-reporter.mjs";
import { TOOLING_FAST_FILES, tapSummary, guardsRanFiles, isPlanNeutralData } from "../../tools/ci/tooling-fast.mjs";
import { gateNodeSuites } from "../../tools/ci/deploy.mjs";
import { ADAPTED, ADAPTED_RUNNER } from "../../tools/ci/twinned-specs.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { ROOT } from "../helpers/root.mjs";

const ci = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
const groups = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/groups.json"), "utf8")).groups;
const nodeJob = ci.slice(ci.indexOf("\n  node-suites:\n"), ci.indexOf("\n  sweeps-parts:\n"));

test("every scoped script is a gate script, and every group it names exists", () => {
  const gate = gateNodeSuites();
  for (const [script, needs] of Object.entries(SCOPED)) {
    assert.ok(gate.includes(script), `${script} is not in ci.yml's Pure-node unit suites step`);
    for (const g of needs || []) assert.ok(groups[`test:${g}`], `${script} names group test:${g}, which tests/groups.json lacks`);
  }
  for (const g of adaptedGroups()) assert.equal(groups[`test:${g}`]?.kind, "browser", `adapted group test:${g}`);
  assert.ok(adaptedGroups().length >= 1, "the ADAPTED specs must resolve to at least one browser group");
});

test("a UI-only diff skips the VM slices; the fast scripts are never in the plan's hands", () => {
  const p = plan(["js/ui/hud.js", "css/hud.css"]);
  assert.equal(p.all, false);
  assert.ok(p.skip.includes("test:game-vm-a"), "a HUD edit must not rebuild 40 circuits");
  assert.ok(p.skip.includes("test:game-vm-b1"));
  // #5241 G3: game-vm-b2 used to be skipped here too, but the browser plan drops agent-determinism, dev-tools and
  // persistence for this diff as VM-covered and their twins live in game-vm-b2, so it runs for them (and only that
  // reason runs it: no group rule names game-vm-b2 for a HUD edit).
  assert.ok(p.run.includes("test:game-vm-b2") && p.forced["test:game-vm-b2"]?.length === 3, JSON.stringify(p.forced));
  assert.deepEqual(p.circuits, []);
  const sh = toShell(p);
  assert.match(sh, /unset APEX_CIRCUITS/);
  assert.match(sh, /planned\(\) \{/);
  assert.equal(p.skipTf, true, "matched PR plans thin tooling-fast overlap on topical riders");
  assert.match(sh, /export NODE_PLAN_SKIP_TF=1/);
});

test("known unit ownership narrows the node plan, while tooling-fast and unknown files stay safe", () => {
  const vm = plan(["tests/unit/real-replay-vm.test.mjs"]);
  assert.equal(vm.all, false);
  assert.ok(vm.run.includes("test:game-vm-b1") && vm.run.includes("test:game-vm-b2"), JSON.stringify(vm));
  assert.ok(vm.run.includes("test:game-vm-a") && vm.skip.includes("test:node-slow"), JSON.stringify(vm));

  const fast = plan(["tests/unit/select-screen-fixes.test.mjs"]);
  assert.equal(fast.all, false);
  assert.deepEqual(fast.run, [], JSON.stringify(fast));
  assert.ok(fast.skip.includes("test:game-vm-b1"), JSON.stringify(fast));

  const unregistered = "tests/unit/" + "new-" + "unregistered.test.mjs";
  const unknown = plan([unregistered]);
  assert.equal(unknown.all, true, JSON.stringify(unknown));
  assert.match(unknown.reason, /unowned unit file/);
  const ownership = unitFileOwnership(["tests/unit/real-replay-vm.test.mjs", unregistered]);
  assert.ok(ownership.owned.get("tests/unit/real-replay-vm.test.mjs")?.includes("game-vm-b1"));
  assert.deepEqual(ownership.unknown, [unregistered]);
});

test("PR matched plans skip only tooling-fast ∩ always-on topical; --all and fail-safe do not", () => {
  const tf = new Set(TOOLING_FAST_FILES);
  const overlap = topicalTfOverlap();
  // audit4 E1 (2026-10-26): the floor carve moved every always-on topical file out of tooling-fast, so the
  // planner has nothing left to skip; a reappearing overlap is a double run, not a feature.
  assert.deepEqual(overlap, [], "a file in both tooling-fast and an always-on topical group runs twice per CI run");
  for (const f of overlap) {
    assert.ok(tf.has(f), `${f} must be in tooling-fast (anti-vacuity)`);
    assert.ok(ALWAYS_ON_TOPICAL.some((s) => (groups[s]?.files || []).includes(f)),
      `${f} must belong to an always-on topical group`);
  }
  // A file not in tooling-fast is never in the skip set.
  for (const script of ALWAYS_ON_TOPICAL) {
    for (const f of groups[script]?.files || []) {
      if (!tf.has(f)) assert.ok(!overlap.includes(f), `${f} onlyHere must not be planner-skipped`);
    }
  }
  const matched = plan(["js/ui/hud.js"]);
  assert.equal(matched.skipTf, true);
  assert.deepEqual(matched.skipTfFiles, overlap);
  for (const script of ALWAYS_ON_TOPICAL) {
    const kept = filesFor(script, { skipTf: true });
    for (const f of kept) assert.ok(!tf.has(f), `${script} --skip-tf must not keep ${f}`);
    for (const f of groups[script].files) if (!tf.has(f)) assert.ok(kept.includes(f), `${script} must keep onlyHere ${f}`);
  }
  // Deploy / nightly / infra fail-safe: every file.
  const allPlan = plan([]);
  assert.equal(allPlan.skipTf, false);
  assert.deepEqual(allPlan.skipTfFiles, []);
  assert.match(toShell(allPlan), /unset NODE_PLAN_SKIP_TF/);
  assert.match(toShell(plan(["package.json"])), /unset NODE_PLAN_SKIP_TF/);
  for (const script of ALWAYS_ON_TOPICAL)
    assert.deepEqual(filesFor(script, { skipTf: false }), groups[script].files);
});

test("a fail-safe all plan on a pull request thins like a matched one; other events keep every file", () => {
  // run-group --skip-tf drops only what guards ran for this event (guardsRanFiles), so an `all` PR plan may thin:
  // before, a TRACKED-path PR re-ran the tooling-fast members of test:game-vm-b1 the guards shards had just run.
  const changed = ["package.json"];
  const pr = plan(changed, "", undefined, { event: "pull_request" });
  assert.equal(pr.all, true);
  assert.equal(pr.skipTf, true);
  assert.deepEqual(pr.skipTfFiles, topicalTfOverlap());
  assert.equal(toShell(pr).split("\n").filter((l) => l === "export NODE_PLAN_SKIP_TF=1").length, 1);
  for (const event of ["push", "schedule", "workflow_dispatch", undefined]) {
    const p = plan(changed, "", undefined, { event });
    assert.equal(p.all, true);
    assert.equal(p.skipTf, false, `${event}: deploy / Pages / nightly never thin`);
    assert.deepEqual(p.skipTfFiles, []);
  }
  // No diff on a PR: no base, nothing is known to have run, so nothing thins.
  assert.equal(plan([], "", undefined, { event: "pull_request" }).skipTf, false);
});

test("matched PR runners preserve generated flags, exact remaining rosters and isolation", () => {
  for (const script of [...ALWAYS_ON_TOPICAL, ...THINNED_VM]) {
    const calls = [];
    const files = filesFor(script, { skipTf: true });
    assert.equal(runGroup(script, { skipTf: true, announce() {}, fileVerdict: false,
      execute(cmd, args, opts) { calls.push({ cmd, args, opts }); return { status: 0 }; },
    }), 0);
    const doc = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/groups.json"), "utf8"));
    const expected = files.length ? nodeGroupPhases({ ...groups[script], files }, doc.isolatedFiles) : [];
    assert.deepEqual(calls.map(call => call.args), expected, script);
    for (const call of calls) {
      assert.equal(call.cmd, process.execPath);
      assert.equal(call.opts.env.NODE_TEST_CONTEXT, undefined);
      assert.ok(call.opts.env.NODE_COMPILE_CACHE || process.env.NODE_DISABLE_COMPILE_CACHE === "1" || process.env.NODE_V8_COVERAGE || process.env.APEX_JS_COVERAGE === "1");
    }
  }
  // Explicit group-owned deadline and serial flags survive filtering, and a
  // remaining isolated benchmark runs in its own exclusive phase.
  const shared = TOOLING_FAST_FILES[0], isolated = "isolated.test.mjs", ordinary = "ordinary.test.mjs";
  const doc = { isolatedFiles: [isolated], groups: { "test:fixture": {
    kind: "node", flags: ["--test-timeout=4321", "--test-concurrency=1"], files: [shared, ordinary, isolated],
  } } };
  const calls = [];
  assert.equal(runGroup("test:fixture", { doc, skipTf: true, announce() {}, fileVerdict: false,
    env: { NODE_TEST_CONTEXT: "child-v8" }, execute(cmd, args) { calls.push(args); return { status: 0 }; },
  }), 0);
  assert.deepEqual(calls, [isolated, ordinary].map(file => ["--test", "--test-timeout=4321", "--test-concurrency=1", file]));
  for (const result of [{ status: 7 }, { status: null, signal: "SIGTERM" }, { status: 0, error: new Error("launch") }]) {
    let launched = 0;
    assert.notEqual(runGroup("test:fixture", { doc, announce() {}, fileVerdict: false, execute() { launched++; return result; } }), 0);
    assert.equal(launched, 1, "a failed isolated phase prevents ordinary work");
  }
});

test("a circuit-only diff runs the elevation twin narrowed to that circuit", () => {
  const p = plan(["js/circuits/imola.js", "js/circuits/scenery/imola.js"]);
  assert.ok(p.run.includes("test:game-vm-a"));
  assert.deepEqual(p.circuits, ["imola"]);
  assert.match(toShell(p), /export APEX_CIRCUITS='imola'/);
});

test("a circuit-only diff skips the scripts whose files never build that circuit (read, not listed)", () => {
  // imola: raced by no game-vm-b twin (they sit on monza and a handful of
  // others), but it has a foundation spec, which foundation-core-vm (node-slow)
  // globs — so node-slow stays, the two vm-b halves go.
  const imola = plan(["js/circuits/imola.js"]);
  assert.deepEqual(imola.circuits, ["imola"]);
  assert.ok(imola.run.includes("test:game-vm-a") && imola.run.includes("test:node-slow"), JSON.stringify(imola));
  assert.ok(imola.skip.includes("test:game-vm-b1") && imola.skip.includes("test:game-vm-b2"), JSON.stringify(imola));
  assert.match(imola.why["test:game-vm-b1"], /no file builds imola/);
  // portimao: in the elevation roster only — vm-a alone, scoped.
  const portimao = plan(["js/circuits/portimao.js"]);
  assert.deepEqual(portimao.run, ["test:game-vm-a"], JSON.stringify(portimao));
  // monza: raced by nearly every twin — every VM script runs, scoped to monza.
  const monza = plan(["js/circuits/monza.js"]);
  for (const s of ["test:game-vm-a", "test:game-vm-b1", "test:game-vm-b2", "test:node-slow"]) assert.ok(monza.run.includes(s), s);
  assert.deepEqual(monza.circuits, ["monza"]);
  // circuitsOf: literals, helper imports one hop, the foundation glob, and null for a roster walk.
  assert.ok(circuitsOf("tests/unit/flyby-fleet.test.mjs").has("sochi"), "FLEET comes through the helper import");
  assert.ok(circuitsOf("tests/unit/foundation-core-vm.test.mjs").has("imola") && circuitsOf("tests/unit/foundation-core-vm.test.mjs").has("albert_park"));
  assert.equal(circuitsOf("tests/unit/prop-clipping.test.mjs"), null, "a fleet sweep walks the roster");
  assert.equal(circuitsOf("tests/unit/" + "nowhere-" + Date.now() + ".mjs"), null, "unreadable reads as everything");
  assert.equal(scriptBuilds("test:no-such-script", ["imola"]), true, "an unknown script runs");
});

test("a game.js diff runs every VM slice, unscoped", () => {
  const p = plan(["js/game.js"]);
  for (const s of ["test:game-vm-a", "test:game-vm-b1", "test:game-vm-b2", "test:node-slow"]) assert.ok(p.run.includes(s), s);
  assert.deepEqual(p.circuits, [], "game.js is not a circuit file: the whole fleet");
});

test("fail safe: no diff, an infra path, a unit file, a harness, or an unrouted path runs everything", () => {
  for (const changed of [[], ["package.json"], ["tests/unit/" + "new-unregistered.test.mjs"], ["tools/lib/game-vm.cjs"],
                         ["tests/data/physics-baseline.json"], ["some/unknown/file.txt"], [".github/workflows/ci.yml"],
                         ["tools/ci/pick-unit-slices.mjs"], ["tools/ci/node-plan.mjs"],
                         ["tools/ci/geometry-paths.mjs"], ["tools/ci/twinned-specs.mjs"],
                         ["tools/ci/ci-select-specs-step.sh"], ["tools/ci/ci-resolve-before.sh"]]) {
    const p = plan(changed);
    assert.equal(p.all, true, `${JSON.stringify(changed)} must run everything (${p.reason})`);
    assert.deepEqual(p.skip, []);
    assert.deepEqual([...p.run].sort(), Object.keys(SCOPED).sort());
  }
  for (const re of RUN_ALL_PATHS) assert.ok(re instanceof RegExp);
});

// Lens 11 N4 (2026-12-03): 80 of 237 merged PRs ran every VM script only because they carried a ratchet fragment.
test("a ratchet fragment or the generated impact map does not send the plan to run-everything; other tests/data does", () => {
  // Joined: fixture paths, not references the docs lint or the pin index should follow.
  const frag = ["tests/data/ratchets.d", "claude--topic-0000.json"].join("/");
  const map = ["tests/data", "impact-map.json"].join("/");
  const ui = ["js/ui", "hud.js"].join("/");
  const alone = plan([ui], "", undefined, { dropped: [] });
  for (const extra of [[frag], [map], [frag, map]]) {
    const p = plan([ui, ...extra], "", undefined, { dropped: [] });
    assert.equal(p.all, false, `${extra.join(" + ")} beside a UI edit keeps the matched plan (${p.reason})`);
    assert.deepEqual(p.run, alone.run, "the fragment adds no script");
    assert.equal(p.skipTf, true);
  }
  const only = plan([frag], "", undefined, { dropped: [] });
  assert.equal(only.all, false);
  assert.deepEqual(only.run, [], "a fragment alone reaches no VM script");
  // The exemption is exactly the shared predicate: every other tests/data path, and a non-JSON file in the
  // fragment directory, still runs everything.
  assert.equal(isPlanNeutralData(frag), true);
  for (const f of [["tests/data", "ratchets.json"].join("/"), ["tests/data", "flaky-quarantine.json"].join("/"),
    frag.replace(".json", ".txt"), ["tests/data/ratchets.d/sub", "x.json"].join("/")]) {
    assert.equal(isPlanNeutralData(f), false, f);
    const p = plan([ui, frag, f], "", undefined, { dropped: [] });
    assert.equal(p.all, true, `${f} still runs everything`);
    assert.equal(p.reason, `infra path changed (${f})`, "the reason names the path that forced it, never the exempt fragment");
  }
  // A harness beside a fragment still wins.
  assert.equal(plan([frag, "tools/lib/game-vm.cjs"], "", undefined, { dropped: [] }).all, true);
  // Why the exemption is safe: no file of a script this plan can skip reads the ratchet table or the impact map.
  const readers = [];
  for (const script of Object.keys(SCOPED)) {
    for (const f of groups[script]?.files || []) {
      if (/ratchets(\.d|\.json|\.mjs)|impact-map/.test(fs.readFileSync(path.join(ROOT, f), "utf8"))) readers.push(`${script}: ${f}`);
    }
  }
  assert.deepEqual(readers, [], "a file of a skippable script reads a ratchet or impact-map input: node-plan must not skip that script for one");
});

test("ci.yml: the node-suites job plans on a pull request and guards exactly the scoped scripts", () => {
  assert.match(nodeJob, /fetch-depth: 0/, "the plan diffs against the PR base; a depth-1 clone cannot");
  assert.match(nodeJob, /- name: Plan the slices for this diff/);
  // `$BASE`, resolved by tools/ci/ci-pr-base.sh — never the event's base.sha directly.
  assert.match(nodeJob, /node tools\/ci\/node-plan\.mjs --since "\$BASE" --sh > "\$PLAN"/);
  assert.doesNotMatch(nodeJob, /node-plan\.mjs --since "\$PR_BASE"/, "the event's base.sha lags one sync behind the test commit's base");
  assert.match(nodeJob, /node tools\/ci\/node-plan\.mjs --all --sh > "\$PLAN"/, "a non-PR event runs everything");
  assert.match(nodeJob, /\. "\$\{RUNNER_TEMP:-\.\}\/node-plan\.sh"/, "the suites step must source the plan");
  const step = nodeJob.slice(nodeJob.indexOf("- name: Pure-node unit suites"));
  for (const script of Object.keys(SCOPED)) {
    if (THINNED_VM.includes(script)) continue;   // the thinned form, pinned below
    const re = new RegExp(`if planned ${script.replace(/[-]/g, "\\-")}; then\\n\\s+npm run ${script}\\n\\s+fi`);
    assert.match(step, re, `${script} must be guarded by planned() and stay an npm run line`);
  }
  // SIX SLICES (2026-09-30): the elevation twin is sharded across two runners
  // (APEX_CIRCUIT_SHARD, tools/lib/circuit-scope.cjs), game-vm-b is two
  // groups.json partitions, vm-page and node-slow stand alone.
  // Matrix rows come from select's plan step / pick-unit-slices (path-gated runners),
  // not a static `slice:` list — same contract as ci-coverage + pick-unit-slices tests.
  assert.match(nodeJob, /include: \$\{\{ fromJSON\(needs\.node-slices\.outputs\.slices\) \}\}/);
  for (const id of ["vm-a1", "vm-a2", "vm-b1", "vm-b2", "vm-b3", "page-a", "page-b", "slow"])
    assert.match(step, new RegExp(`${id}\\)`), `case arm for ${id}`);
  assert.match(step, /vm-a1\)\n(?:\s+#.*\n)*\s+export APEX_CIRCUIT_SHARD=1\/2\n\s+if planned test:game-vm-a; then/, "vm-a1 is the first half of the roster");
  assert.match(step, /vm-a2\)\n(?:\s+#.*\n)*\s+export APEX_CIRCUIT_SHARD=2\/2\n\s+if planned test:game-vm-a; then/, "vm-a2 is the second half");
  assert.equal((step.match(/npm run test:game-vm-a\n/g) || []).length, 2, "both halves run the one script");
  const b1 = groups["test:game-vm-b1"].files, b2 = groups["test:game-vm-b2"].files, b3 = groups["test:game-vm-b3"].files;
  assert.deepEqual([...b1, ...b2, ...b3].sort(), [...groups["test:game-vm-b"].files].sort(), "b1 + b2 + b3 is exactly game-vm-b");
  assert.equal(new Set([...b1, ...b2, ...b3]).size, b1.length + b2.length + b3.length, "b1, b2 and b3 are disjoint");
  // #7253 P2: game-vm (the whole local VM suite) is exactly a ∪ b. cam-surge-hold sat in b only, so
  // `npm run test:game-vm` never ran it; both lists are now derived ("union", gen-test-groups resolveUnions).
  const vmA = groups["test:game-vm-a"].files, vmB = groups["test:game-vm-b"].files;
  assert.deepEqual([...groups["test:game-vm"].files].sort(), [...new Set([...vmA, ...vmB])].sort(), "game-vm is exactly game-vm-a ∪ game-vm-b");
  assert.deepEqual(groups["test:game-vm"].union, ["test:game-vm-a", "test:game-vm-b1", "test:game-vm-b2", "test:game-vm-b3"], "game-vm is derived from a, b1, b2, b3");
  assert.deepEqual(groups["test:game-vm-b"].union, ["test:game-vm-b1", "test:game-vm-b2", "test:game-vm-b3"], "game-vm-b is derived from b1, b2, b3");
  // The seconds-long scripts are NOT guarded by planned(): a script skip there
  // buys nothing. On a matched PR they thin tooling-fast overlap via
  // run-group --skip-tf; the npm run else-branch stays for gateNodeSuites.
  for (const script of gateNodeSuites().filter((s) => !(s in SCOPED)))
    assert.doesNotMatch(step, new RegExp(`planned ${script}\\b`), `${script} must always run`);
  for (const script of ALWAYS_ON_TOPICAL) {
    const esc = script.replace(/[-]/g, "\\-");
    assert.match(step, new RegExp(
      `if \\[ -n "\\$\\{NODE_PLAN_SKIP_TF:-\\}" \\]; then node tools/ci/run-group\\.mjs ${esc} --skip-tf; else\\n\\s+npm run ${esc}\\n\\s+fi`),
      `${script} must thin TF on PR and keep npm run for the deploy gate`);
  }
  // The planned VM slices thin the same way, INSIDE planned(): the five VM
  // files tooling-fast already runs (Structural guards shares this job's `if:`)
  // are dropped on a matched plan, every onlyHere file stays (T5, 2026-10-05).
  const tf = new Set(TOOLING_FAST_FILES);
  for (const script of THINNED_VM) {
    const esc = script.replace(/[-]/g, "\\-");
    assert.match(step, new RegExp(
      `if planned ${esc}; then\\n\\s+if \\[ -n "\\$\\{NODE_PLAN_SKIP_TF:-\\}" \\]; then node tools/ci/run-group\\.mjs ${esc} --skip-tf; else\\n\\s+npm run ${esc}\\n\\s+fi\\n\\s+fi`),
      `${script} must thin TF on a matched plan and keep npm run for the deploy gate`);
    assert.ok(gateNodeSuites().includes(script), `${script} must still parse from the npm run else-branch`);
    const kept = filesFor(script, { skipTf: true });
    assert.ok(kept.length > 0, `${script} --skip-tf must leave its onlyHere files`);
    for (const f of groups[script].files) assert.equal(kept.includes(f), !tf.has(f), `${script}: ${f}`);
  }
  assert.ok(THINNED_VM.flatMap((s) => groups[s].files).some((f) => tf.has(f)),
    "anti-vacuity: at least one game-vm-b file is in tooling-fast, or THINNED_VM is dead weight");
  assert.ok(gateNodeSuites().filter((s) => ALWAYS_ON_TOPICAL.includes(s)).length === ALWAYS_ON_TOPICAL.length,
    "every always-on topical script must still parse from the npm run else-branch");
});

test("a spec edit: an ADAPTED spec runs vm-page; a twinned spec's group runs no VM script (2026-10-05)", () => {
  // select-specs counts an ADAPTED spec as VM-covered, so vm-page is the only
  // place its edit can run on a pull request; pick-tests' spec-owner route is
  // stripped here, so a plain browser-spec edit stays the rules' answer.
  const adapted = plan(["tests/specs/logging.spec.js"]);
  assert.equal(adapted.all, false);
  assert.deepEqual(adapted.run, ["test:vm-page-a"], "logging is in page-a");
  const twinned = plan(["tests/specs/collisions-deep.spec.js"]);
  assert.deepEqual(twinned.groups, ["audit"], "the owner route must not reach the VM planner");
  // #5241 G3: this pinned `run: []`, but select-specs drops the edited twinned spec from the browser legs (0 shards),
  // so the edit ran NOWHERE. Its twin collisions-deep-vm lives in game-vm-b1, which now runs for it alone.
  assert.deepEqual(twinned.run, ["test:game-vm-b1"]);
  assert.deepEqual(twinned.forced, { "test:game-vm-b1": ["tests/specs/collisions-deep.spec.js"] });
});

test("L9: a circuit an ADAPTED spec builds keeps test:vm-page in the plan (2026-10-09)", () => {
  // The runner names no circuit — it spawns one child per ADAPTED spec — so
  // circuitsOf() used to return an empty Set, scriptBuilds("test:vm-page",
  // ["cota"]) was false, and cota-foundation.spec.js (VM-covered, so dropped
  // from the browser gate) ran nowhere on a cota-only PR.
  const runner = circuitsOf(ADAPTED_RUNNER);
  for (const id of ["cota", "imola", "albert_park", "bahrain", "monza"]) assert.ok(runner.has(id), `${id} missing from the runner's circuits`);
  for (const spec of Object.keys(ADAPTED)) for (const id of circuitsOf(spec) || []) assert.ok(runner.has(id), `${spec} -> ${id}`);
  assert.equal(scriptBuilds("test:vm-page-a", ["cota"]), true);
  assert.equal(scriptBuilds("test:vm-page-b", ["cota"]), false);
  assert.equal(scriptBuilds("test:vm-page-b", ["dijon"]), false, "a circuit no ADAPTED spec builds still skips");
  const cota = plan(["js/circuits/cota.js"]);
  assert.ok(cota.run.includes("test:vm-page-a"), JSON.stringify(cota.skip));
  assert.ok(!cota.run.includes("test:vm-page-b"));
  assert.ok(!plan(["js/circuits/dijon.js"]).run.some((s) => s.startsWith("test:vm-page")));
});


// ── AUDIT W6 (2026-11-10): what the PR tiers actually run ─────────────────────
// On a js/-only pull request the guards shards run `tooling-fast --changed` (a
// SELECTION) while vm-b1/b2 and the always-on riders ran `run-group --skip-tf`,
// which dropped EVERY tooling-fast member: a member the selection left out ran
// in no PR job (game-vm, physics-characterization-vm, real-replay-vm, ...).
const JS_ONLY_DIFFS = [
  ["js/game.js"], ["js/physics/tyre-model.js"], ["js/ui/hud.js"], ["css/hud.css"],
  ["js/circuits/monza.js"], ["js/audio/engine.js"], ["js/track/tracks.js", "js/ui/hud.js"],
].filter((d) => d.every((f) => fs.existsSync(path.join(ROOT, f))));

test("W6: on a js-only PR every file of every node-suites script that runs is run by some PR job", () => {
  assert.ok(JS_ONLY_DIFFS.length >= 4, "anti-vacuity: the sample diffs must exist in the tree");
  let rescued = 0;
  for (const diff of JS_ONLY_DIFFS) {
    const guards = guardsRanFiles(diff, "pull_request");
    assert.equal(guards.mode, "changed", `${diff}: a js-only PR narrows the guards shards`);
    const ran = new Set(guards.files);
    const p = plan(diff);
    const scripts = [...ALWAYS_ON_TOPICAL, ...THINNED_VM.filter((s) => p.run.includes(s))];
    for (const script of scripts) {
      const kept = new Set(filesFor(script, { skipTf: p.skipTf, ran: guards.files }));
      for (const f of groups[script].files) {
        assert.ok(kept.has(f) || ran.has(f), `${diff.join("+")}: ${script} member ${f} runs in no PR job`);
        if (kept.has(f) && TOOLING_FAST_FILES.includes(f)) rescued++;
      }
      // Never double-billed either: what guards ran is not re-run here.
      for (const f of kept) assert.ok(!ran.has(f), `${script}: ${f} already ran in Structural guards`);
    }
  }
  assert.ok(rescued > 0, "anti-vacuity: some tooling-fast member is now run by its topical script");
  const vm = guardsRanFiles(["js/game.js"], "pull_request");
  const b1 = filesFor("test:game-vm-b1", { skipTf: true, ran: vm.files });
  for (const f of ["tests/unit/game-vm.test.mjs", "tests/unit/physics-characterization-vm.test.mjs", "tests/unit/real-replay-vm.test.mjs"]) {
    if (groups["test:game-vm-b1"].files.includes(f) && !vm.files.includes(f)) assert.ok(b1.includes(f), `${f} must run on vm-b1 for a js/game.js PR`);
  }
});

test("W6: a full guards run still thins the riders; an unknown guards run thins nothing", () => {
  for (const [diff, ev] of [[["tools/ci/run-group.mjs"], "pull_request"], [["js/game.js"], "push"], [["js/game.js"], undefined]]) {
    const g = guardsRanFiles(diff, ev);
    assert.equal(g.mode, "full", `${diff} on ${ev}`);
    assert.deepEqual(g.files, TOOLING_FAST_FILES.filter((f) => !f.startsWith("//")));
  }
  for (const script of THINNED_VM) {
    assert.deepEqual(filesFor(script, { skipTf: true, ran: [] }), groups[script].files, "no base: nothing is known to have run");
  }
});

test("W6: run-group fails a phase whose clean exit verified nothing, per file", () => {
  const doc = { isolatedFiles: [], groups: { "test:fixture": { kind: "node", files: ["a.test.mjs", "b.test.mjs"] } } };
  const cwd = mkTmpDir("apex-run-group-");
  try {
    const summaryFor = (b) => ({ [path.join(cwd, "a.test.mjs")]: { enqueued: 2, done: 2, pass: 2, fail: 0, skipped: 0, todo: 0, fileMarker: null },
      [path.join(cwd, "b.test.mjs")]: b });
    const exec = (b) => (cmd, args) => {
      const dest = args.filter((a) => a.startsWith("--test-reporter-destination=")).pop().split("=")[1];
      fs.writeFileSync(dest, JSON.stringify(summaryFor(b)));
      return { status: 0 };
    };
    const logs = [];
    const good = { enqueued: 1, done: 1, pass: 1, fail: 0, skipped: 0, todo: 0, fileMarker: null };
    const exited = { enqueued: 0, done: 0, pass: 0, fail: 0, skipped: 0, todo: 0, fileMarker: "pass" };
    assert.equal(runGroup("test:fixture", { doc, cwd, env: {}, announce() {}, execute: exec(good) }), 0);
    const realErr = console.error; console.error = (m) => logs.push(m);
    try { assert.equal(runGroup("test:fixture", { doc, cwd, env: {}, announce() {}, execute: exec(exited) }), 1); }
    finally { console.error = realErr; }
    assert.match(logs.join("\n"), /FAIL b\.test\.mjs: exit 0 but registered no tests/);
    assert.deepEqual(fs.readdirSync(path.join(cwd, "artifacts/run")), [], "summaries are cleaned up");
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
});

test("W6: fileVerdicts names each empty, truncated or all-skipped file", () => {
  const root = "/r";
  const c = (o) => ({ enqueued: 1, done: 1, pass: 1, fail: 0, skipped: 0, todo: 0, fileMarker: null, ...o });
  const summary = { "/r/ok.mjs": c({}), "/r/marker.mjs": c({ enqueued: 0, done: 0, pass: 0, fileMarker: "pass" }),
    "/r/cut.mjs": c({ enqueued: 3, done: 1 }), "/r/skip.mjs": c({ pass: 0, skipped: 1 }) };
  const out = fileVerdicts(summary, ["ok.mjs", "marker.mjs", "cut.mjs", "skip.mjs", "absent.mjs"], { root, allSkipOk: {} });
  assert.deepEqual(out.map((v) => v.file), ["marker.mjs", "cut.mjs", "skip.mjs", "absent.mjs"]);
  assert.match(out[1].reason, /only 1 of 3/);
  assert.deepEqual(fileVerdicts(summary, ["skip.mjs"], { root, allSkipOk: { "skip.mjs": "why" } }), []);
  // The reporter's fold: the runner's own per-file entry is the marker, not a test.
  const ev = (type, name, nesting = 0, extra = {}) => ({ type, data: { file: "/w/t/x.test.mjs", name, nesting, ...extra } });
  const folded = collect([ev("test:enqueue", "t/x.test.mjs"), ev("test:pass", "t/x.test.mjs", 0, { details: { type: "test" } })], "/w");
  assert.deepEqual(folded["/w/t/x.test.mjs"], { enqueued: 0, done: 0, pass: 0, fail: 0, skipped: 0, todo: 0, fileMarker: "pass" });
  assert.equal(withFileVerdict(["--test", "--test-reporter=dot", "x"], "/d"), null, "a forwarded reporter keeps the bare exit code");
});

test("W6: run-node-group fails a real `node --test` phase whose file process.exit(0)s", async () => {
  const dir = mkTmpDir("apex-run-node-group-");
  try {
    fs.writeFileSync(path.join(dir, "ok.test.mjs"), 'import { test } from "node:test"; test("one", () => {});\n');
    fs.writeFileSync(path.join(dir, "early.test.mjs"), 'import { test } from "node:test"; process.exit(0); test("never", () => {});\n');
    fs.writeFileSync(path.join(dir, "mid.test.mjs"), 'import { test } from "node:test"; test("a", () => {}); test("b", () => { process.exit(0); }); test("c", () => {});\n');
    const doc = (files) => ({ isolatedFiles: [], groups: { "test:x": { kind: "node", files: files.map((f) => path.join(dir, f)) } } });
    const quiet = async (files) => {
      const realErr = console.error; const lines = []; console.error = (m) => lines.push(String(m));
      try { return { r: await runNodeGroup("test:x", [], { doc: doc(files), stdio: "ignore" }), lines }; }
      finally { console.error = realErr; }
    };
    assert.deepEqual((await quiet(["ok.test.mjs"])).r, { code: 0, signal: null });
    for (const bad of ["early.test.mjs", "mid.test.mjs"]) {
      const { r, lines } = await quiet(["ok.test.mjs", bad]);
      assert.deepEqual(r, { code: 1, signal: null }, `${bad}: node --test exits 0 here; the per-file verdict must not`);
      assert.ok(lines.some((l) => l.includes(bad)), lines.join("\n"));
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("#14088 R8: an agent's captured run streams dot plus per-file verdicts; a terminal keeps spec and CI keeps TAP", () => {
  assert.equal(streamReporter({ isTTY: true, env: { CI: "1" } }), "spec");
  assert.equal(streamReporter({ isTTY: false, env: { CI: "true" } }), "tap");
  assert.equal(streamReporter({ isTTY: false, env: { GITHUB_ACTIONS: "true" } }), "tap");
  assert.equal(streamReporter({ isTTY: false, env: {} }), "dot");
  assert.equal(withFileVerdict(["--test", "x"], "/d", "dot")[1], "--test-reporter=dot");
  const c = (o) => ({ enqueued: 1, done: 1, pass: 1, fail: 0, skipped: 0, todo: 0, fileMarker: null, ...o });
  const summary = { "/r/ok.mjs": c({ pass: 3 }), "/r/red.mjs": c({ pass: 1, fail: 2 }), "/r/crash.mjs": c({ pass: 0, fileMarker: "fail" }) };
  const lines = quietLines(summary, { root: "/r" });
  assert.deepEqual(lines, ["FAIL red.mjs: 2 failed, 1 passed", "FAIL crash.mjs: 1 failed, 0 passed", "= node phase: 3 files, 4 passed, 3 failed, 0 skipped, 0 todo"]);
  assert.deepEqual(tapSummary(lines.join("\n")), tapSummary(""), "never read as a TAP footer");
  const dir = mkTmpDir("apex-quiet-phase-");
  try {
    const dest = path.join(dir, "v.json"), said = { dot: [], tap: [] };
    for (const reporter of ["dot", "tap"]) {
      fs.writeFileSync(dest, JSON.stringify(summary));
      assert.equal(checkPhase(["ok.mjs"], dest, { root: "/r", reporter, say: (l) => said[reporter].push(l) }), true);
    }
    assert.deepEqual(said, { dot: lines, tap: [] });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("#14088 R8: a red quiet phase names the file, prints a load-time crash's own output and keeps the full TAP; a green one leaves no file", () => {
  const dir = mkTmpDir("apex-quiet-red-");
  try {
    fs.writeFileSync(path.join(dir, "ok.test.mjs"), 'import { test } from "node:test"; test("one", () => { console.log("chatter"); });\n');
    fs.writeFileSync(path.join(dir, "crash.test.mjs"), 'console.error("before the crash"); throw new Error("LOADBOOM");\n');
    const env = cleanEnv({ CI: "" });
    const go = (names) => {
      const doc = { isolatedFiles: [], groups: { "test:x": { kind: "node", files: names.map((n) => path.join(dir, n)) } } };
      const src = `import { runNodeGroup } from ${JSON.stringify(new URL("../../tools/ci/run-node-group.mjs", import.meta.url).href)};
process.exitCode = (await runNodeGroup("test:x", [], { doc: ${JSON.stringify(doc)} })).code;`;
      return spawnSync(process.execPath, ["--input-type=module", "-e", src], { encoding: "utf8", env, timeout: 30_000 });
    };
    const red = go(["ok.test.mjs", "crash.test.mjs"]);
    assert.equal(red.status, 1, red.stderr);
    const lines = red.stdout.split("\n");
    const seen = (all, wanted) => all.filter((l) => wanted.has(l));
    const failLine = `FAIL ${path.relative(ROOT, path.join(dir, "crash.test.mjs"))}: 1 failed, 0 passed`;
    assert.deepEqual(seen(lines, new Set([failLine, "  | before the crash", "  | Error: LOADBOOM", "chatter"])),
      [failLine, "  | before the crash", "  | Error: LOADBOOM"], "the crash's own output, never a passing file's chatter");
    const [label, kept] = lines.at(-2).split(": ");
    assert.equal(label, "full TAP");
    const tap = fs.readFileSync(path.join(ROOT, kept), "utf8").split("\n");
    fs.rmSync(path.join(ROOT, kept));
    assert.deepEqual(seen(tap, new Set(["# chatter", "# Error: LOADBOOM"])).sort(), ["# Error: LOADBOOM", "# chatter"]);
    const green = go(["ok.test.mjs"]);
    assert.equal(green.status, 0, green.stderr);
    assert.equal(green.stdout.split("\n").at(-2), "= node phase: 1 files, 1 passed, 0 failed, 0 skipped, 0 todo", "no TAP path after a green phase");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("#6757: run-node-group --help prints usage and exits 0 before reading the roster", () => {
  const r = spawnSync(process.execPath, ["tools/ci/run-node-group.mjs", "--help"], { encoding: "utf8" });
  assert.equal(r.status, 0);
  assert.equal(r.stdout.split(" ").slice(0, 3).join(" "), "usage: node tools/ci/run-node-group.mjs");
});

// The same fixture pick-tests.test.mjs pins: comment rewording is the docs tier, one code token is not.
const COMMENT_ONLY_DIFF = `diff --git a/js/physics/tyre-model.js b/js/physics/tyre-model.js
index 1111111..2222222 100644
--- a/js/physics/tyre-model.js
+++ b/js/physics/tyre-model.js
@@ -10,7 +10,8 @@
 /**
- * Old wording of the wear curve.
+ * New wording of the wear curve,
+ * now on two lines.
  */
 function wear(t) {
-  // grip falls off past the cliff
+  // grip falls off past the cliff (#123)
   return t * 0.5;
@@ -40,5 +41,5 @@
    * the middle of a long JSDoc block: the hunk opens inside it
-   * stale line
+   * fresh line
    */
   const k = 2; /* trailing block */
-  /* one-line block */
+  /* one-line block, reworded */
`;
const ONE_TOKEN_DIFF = COMMENT_ONLY_DIFF.replace("   return t * 0.5;", "-  return t * 0.5;\n+  return t * 0.6;");

test("a comment-only JS diff selects the docs tier; one code token stays on the code path (#10604)", () => {
  const f = "js/ui/hud.js";
  assert.equal(commentOnlyDiff(COMMENT_ONLY_DIFF), true);
  assert.equal(commentOnlyDiff(ONE_TOKEN_DIFF), false);
  const docs = plan([f], "", undefined, { diffs: { [f]: COMMENT_ONLY_DIFF } });
  assert.equal(docs.all, false);
  assert.equal(docs.reason, COMMENT_ONLY_REASON);
  assert.deepEqual(docs.groups, ["tooling-fast"]);
  assert.deepEqual(docs.run, []);
  const plain = plan([f]);
  const code = plan([f], "", undefined, { diffs: { [f]: ONE_TOKEN_DIFF } });
  const absent = plan([f], "", undefined, { diffs: {} });
  assert.equal(code.reason, plain.reason);
  assert.deepEqual(code.groups, plain.groups);
  assert.deepEqual(code.run, plain.run);
  assert.deepEqual(absent.groups, plain.groups, "a path with no diff stays on the code path");
  assert.ok(plain.run.length > 0, "the code path still runs a scoped script");
  assert.equal(plan(["tools/ci/node-plan.mjs"], "", undefined, { diffs: { "tools/ci/node-plan.mjs": COMMENT_ONLY_DIFF } }).all, true,
    "a comment-only harness path still fail-safes to every script");
});
