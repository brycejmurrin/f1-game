// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
"use strict";
// change-driver-tools — contracts for the verification drivers
// (tools/ci/verify-change.mjs, tools/ci/bump-cache.mjs, tools/ci/test-honesty.mjs).
//
// These three exist to make AGENTS.md rules executable (one browser group per
// batch, bump-is-last-edit, no silent skips). A driver that drifts from the
// rules it encodes is worse than no driver — an agent will trust it INSTEAD
// of the prose. So the rules are asserted here, against the real CLIs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { selectionReceipt } from "../../tools/ci/pick-tests.mjs";
import { formatRunGroupHelp, parseRunGroupArgs, runGroup, USAGE, wantsRunGroupHelp } from "../../tools/ci/run-group.mjs";
import { loadGroups } from "../../tools/gen/gen-test-groups.mjs";
import { DOCS_FAST_TEST_FILES } from "../../tools/ci/docs-fast-tests.mjs";
import { testsPinning } from "../../tools/ci/tooling-fast-select.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

import { ROOT } from "../helpers/root.mjs";
import { scaledMs } from "../helpers/load-scale.mjs";
const run = (args, opts = {}) => {
  try {
    return { out: execFileSync(process.execPath, args, { cwd: ROOT, encoding: "utf8", ...opts }), status: 0 };
  } catch (e) {
    return { out: (e.stdout || "") + (e.stderr || ""), status: e.status };
  }
};

// Keep verdict tests bounded and offline. A plan never needs these stubs;
// a run's CI advisory must not read real git refs or contact GitHub here.
function driverEnv(t, { stubFastGate = false } = {}) {
  const dir = mkTmpDir("change-driver-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "git"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  if (stubFastGate) {
    fs.writeFileSync(path.join(dir, "node"), `#!${process.execPath}
const tool = process.argv[2];
if (tool === "tools/ci/bump-cache.mjs") console.log(JSON.stringify({consistent: true}));
else if (tool !== "tools/ci/tooling-fast.mjs") process.exit(90);
`, { mode: 0o755 });
  }
  // Hermetic against the runner's own PR head: a train/* GITHUB_HEAD_REF short-circuits tooling-fast's scope (#8526);
  // cleanEnv drops every runner variable, GITHUB_HEAD_REF included (#8547).
  return { ...cleanEnv(), PATH: dir + path.delimiter + process.env.PATH };
}

// ── verify-change --plan ─────────────────────────────────────────────────────

test("verify-change routes a circuit edit to verify-track and graph.js to graph-parity", () => {
  const plan = JSON.parse(run(["tools/ci/verify-change.mjs", "--plan",
    "js/circuits/monza.js", "js/track/scenery/graph.js"]).out);
  assert.deepEqual(plan.fast.verifyTrack, ["monza"]);
  assert.equal(plan.fast.graphParity, true);
  assert.equal(plan.fast.cacheCheck, true);
  assert.equal(plan.sweepsBeforeDeployPush, true, "track+circuit changes must carry the union-sweeps reminder");
});

test("verify-change drains piped plan and verdict JSON before exiting", async (t) => {
  // Explicit paths model a large diff. Unclaimed paths give the run a large
  // receipt without launching the test suite or contacting GitHub.
  const files = Array.from({ length: 1200 }, (_, i) => `icons/${"asset-".repeat(18)}${i}.png`);
  const env = driverEnv(t, { stubFastGate: true });
  for (const [flag, expectedStatus] of [["--plan", 0], ["--json", 2]]) {
    const child = spawn(process.execPath, ["tools/ci/verify-change.mjs", flag, ...files],
      { cwd: ROOT, env, stdio: ["ignore", "pipe", "inherit"] });
    let text = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { text += chunk; });
    child.stdout.once("data", () => {
      child.stdout.pause();
      setTimeout(() => child.stdout.resume(), 500).unref();
    });
    child.once("exit", () => child.stdout.resume());
    const [status] = await once(child, "close");

    assert.equal(status, expectedStatus, flag);
    const result = JSON.parse(text);
    assert.deepEqual(result.unclaimed, files, flag);
    assert.deepEqual(result.receipts.map((receipt) => receipt.file), files, flag);
  }
});

test("verify-change hands graph-parity an explicit BASE (never the bare HEAD default)", (t) => {
  // Bare `graph-parity --all` diffs only the UNCOMMITTED part against HEAD and,
  // on a clean tree (the change already committed), exits 2 "nothing to
  // compare" — which phase 1 counted as a FAIL. The plan carries the baseline:
  // the merge-base the default selection diffs against, or --since's ref.
  const plan = JSON.parse(run(["tools/ci/verify-change.mjs", "--plan", "js/track/scenery/graph.js"]).out);
  let mb = "";
  try {
    mb = execFileSync("git", ["merge-base", "HEAD", "origin/claude/f1-game-project-26h3ng"], { cwd: ROOT, encoding: "utf8" }).trim();
  } catch (_) { /* shallow / no remote: the HEAD~1 fallback applies */ }
  if (mb) assert.equal(plan.fast.graphParityBase, mb, "default baseline = merge-base with the deploy branch");
  else assert.ok(plan.fast.graphParityBase === null || /^[0-9a-f]{40}$/.test(plan.fast.graphParityBase));
  const since = JSON.parse(run(["tools/ci/verify-change.mjs", "--plan", "--since", "deadbeef", "js/track/scenery/graph.js"]).out);
  assert.equal(since.fast.graphParityBase, "deadbeef", "--since names the baseline outright");
  const none = JSON.parse(run(["tools/ci/verify-change.mjs", "--plan", "js/circuits/monza.js"]).out);
  assert.equal(none.fast.graphParityBase, null, "no graph.js, no graph-parity baseline");

  // The run path: a stub node fails graph-parity unless BASE reached it.
  const env = driverEnv(t, { stubFastGate: true });
  const stubDir = env.PATH.split(path.delimiter)[0];
  fs.writeFileSync(path.join(stubDir, "node"), `#!${process.execPath}
const tool = process.argv[2];
if (tool === "tools/ci/bump-cache.mjs") console.log(JSON.stringify({consistent: true}));
else if (tool === "tools/track/graph-parity.cjs") process.exit(process.env.BASE === "deadbeef" ? 0 : 91);
else if (tool !== "tools/ci/tooling-fast.mjs") process.exit(90);
`, { mode: 0o755 });
  const r = run(["tools/ci/verify-change.mjs", "--fast", "--json", "--since", "deadbeef", "js/track/scenery/graph.js"], { env });
  const out = JSON.parse(r.out);
  const gp = out.phases.find((p) => p.name.startsWith("graph-parity"));
  assert.ok(gp, r.out);
  assert.equal(gp.ok, true, `graph-parity must run with BASE=deadbeef: ${JSON.stringify(gp)}`);
});

test("verify-change batches carry AT MOST ONE browser group each (the 120s-timeout rule)", () => {
  // game.js fans out to the widest selection this repo has; if the rule holds
  // there it holds everywhere.
  const plan = JSON.parse(run(["tools/ci/verify-change.mjs", "--plan", "js/game.js", "index.html", "css/hud.css"]).out);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const isBrowser = (g) => /run-playwright/.test(pkg.scripts[`test:${g}`]);
  assert.ok(plan.batches.length >= 1, "a game.js change must select browser groups");
  for (const batch of plan.batches) {
    const browsers = batch.filter(isBrowser);
    assert.ok(browsers.length <= 1, `batch ${JSON.stringify(batch)} pairs browser groups: ${browsers.join(",")}`);
    assert.ok(!batch.includes("tooling-fast"), "tooling-fast is phase 1's inline gate — batching it runs it twice");
  }
});

test("verify-change batches are size 1 (sequential groups, browser or node)", () => {
  const plan = JSON.parse(run(["tools/ci/verify-change.mjs", "--plan", "js/game.js", "tools/ci/test-bg.mjs"]).out);
  assert.ok(plan.batches.length >= 1);
  for (const batch of plan.batches) {
    assert.equal(batch.length, 1,
      `batch ${JSON.stringify(batch)} bunches groups — sequential default is one group per batch`);
  }
});

test("tooling-fast npm script uses the sequential runner", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.match(pkg.scripts["test:tooling-fast"], /tools\/ci\/tooling-fast\.mjs/,
    "test:tooling-fast must invoke tools/ci/tooling-fast.mjs (concurrency=1 + per-file logging)");
  assert.ok(fs.existsSync(path.join(ROOT, "tools/ci/tooling-fast.mjs")));
});

test("verify-change --plan on a docs-only change selects no browser batches", () => {
  const plan = JSON.parse(run(["tools/ci/verify-change.mjs", "--plan", "docs/TESTING.md"]).out);
  assert.equal(plan.fast.toolingFast, true, "docs integrity is a real test");
  assert.equal(plan.fast.toolingFastReason, "docs-only");
  // The shared docs set (tools/ci/docs-fast-tests.mjs) plus every test that names the edited file (x-test-selection
  // F1: a test reading one doc runs when that doc changes), counted from the two sources, not the selector.
  const expected = new Set([...DOCS_FAST_TEST_FILES, ...testsPinning("docs/TESTING.md")]);
  assert.equal(plan.fast.toolingFastFiles, expected.size, "docs-only edits run the shared docs set plus the tests pinned to docs/TESTING.md");
  assert.ok(plan.fast.toolingFastEstimatedMs > 0, "the plan should expose a measured timing estimate");
  assert.ok(plan.fast.toolingFastCriticalPathMs > 0);
  assert.ok(plan.fast.toolingFastCriticalPathMs <= plan.fast.toolingFastEstimatedMs);
  assert.deepEqual(plan.batches, [], "no browser minutes for a prose change");
});

test("verify-change --plan exposes a diff-sized tooling-fast budget", () => {
  const source = JSON.parse(run(["tools/ci/verify-change.mjs", "--plan", "js/ui/hud.js"]).out);
  const unit = JSON.parse(run(["tools/ci/verify-change.mjs", "--plan", "tests/unit/real-replay-vm.test.mjs"]).out);
  assert.ok(source.fast.toolingFastFiles < 632, "source edits should not plan the full tooling-fast floor");
  assert.ok(unit.fast.toolingFastFiles < source.fast.toolingFastFiles, "a direct unit edit should be narrower than its source pins");
  // File count is the size signal. Estimated ms can invert under shard packing:
  // a narrow unit pin that pulls a few slow tests onto the critical path can
  // outlast a wider but faster source pin set (hud.js 122 files / ~456s vs
  // real-replay-vm 29 files / ~514s locally on 2026-10-19).
  assert.ok(source.fast.toolingFastEstimatedMs > 0);
  assert.ok(unit.fast.toolingFastEstimatedMs > 0);
  assert.ok(source.fast.toolingFastCriticalPathMs <= source.fast.toolingFastEstimatedMs);
  assert.ok(unit.fast.toolingFastCriticalPathMs <= unit.fast.toolingFastEstimatedMs);
});

test("verify-change reports UNMATCHED, not pass, for a diff no rule claimed", (t) => {
  // The asymmetry above was the bug: that test pins "an empty batch list is
  // correct for prose" and never asserts the VERDICT, so an empty batch list
  // from the opposite cause — no rule claimed the files at all — reported the
  // same `pass`, exit 0. pick-tests.mjs's --json output publishes a three-way `reason`
  // precisely so a caller can tell those apart, and this tool called the raw
  // pick() Map API and dropped it. What made it matter: .claude/skills/check-changes
  // calls --fast the default for verify-agent, and apex-tools-mcp runs it as
  // apex_verify_change_fast — so an agent asking "did I break anything?" after
  // a .github/, package.json, playwright.config.js, icons/ or vendor/ edit was
  // told no, on the strength of one advisory cache-check. PERF-FINDINGS 2j.
  const r = run(["tools/ci/verify-change.mjs", "--fast", "--json", ".github/workflows/ci.yml"], { env: driverEnv(t) });
  const out = JSON.parse(r.out);
  assert.equal(out.verdict, "unmatched",
    "a diff no rule claimed must not report pass — the selection is not trustworthy");
  assert.equal(r.status, 2, "finish() maps anything but pass/fail to exit 2, which apex-tools-mcp allows");
  assert.deepEqual(out.unclaimed, [".github/workflows/ci.yml"],
    "the verdict must NAME what went unclaimed, or it is just a different silent answer");

  // The counter-test, and it is the one that matters: a fix that makes every
  // no-op run loud is worse than the bug. A change a rule DOES claim must still
  // select normally and must never report unmatched.
  const ok = JSON.parse(run(["tools/ci/verify-change.mjs", "--plan", "js/render/glx/glx.js"]).out);
  assert.ok(ok.batches.length > 0, "a js/ change must still select batches");
  assert.equal(ok.fast.toolingFast, true);
});

test("verify-change and pick-tests publish the shared per-path selection receipt", (t) => {
  const scripts = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts;
  assert.deepEqual(selectionReceipt([], scripts), { reason: "none", receipts: [], unclaimed: [] });
  for (const [files, expectedReason] of [
    [["docs/TESTING.md"], "matched"],
    [["playwright.config.js"], "unmatched"],
    [["docs/TESTING.md", "playwright.config.js"], "partial"],
    [[".claude/skills/check-changes/SKILL.md"], "matched"],
  ]) {
    const receipt = selectionReceipt(files, scripts);
    assert.equal(receipt.reason, expectedReason);
    const selected = run(["tools/ci/pick-tests.mjs", "--json", ...files]);
    const planned = run(["tools/ci/verify-change.mjs", "--plan", ...files]);
    assert.equal(selected.status, 0, selected.out);
    assert.equal(planned.status, 0, planned.out);
    const pick = JSON.parse(selected.out), plan = JSON.parse(planned.out);
    assert.equal(pick.reason, receipt.reason);
    assert.equal(plan.selection, receipt.reason);
    for (const key of ["receipts", "unclaimed"]) {
      assert.deepEqual(pick[key], receipt[key], `pick-tests ${key} must preserve per-path coverage`);
      assert.deepEqual(plan[key], receipt[key], `verify-change ${key} must preserve per-path coverage`);
    }
  }

  // Exercise the actual finish path with a simulated successful fast gate.
  // A claimed docs path must never conceal an uncovered configuration path,
  // even when no batches remain and the ordinary finish path would say pass.
  const result = run(["tools/ci/verify-change.mjs", "--json", "docs/TESTING.md", "playwright.config.js"],
    { env: driverEnv(t, { stubFastGate: true }) });
  assert.equal(result.status, 2, result.out);
  const verdict = JSON.parse(result.out);
  assert.equal(verdict.verdict, "partial");
  assert.deepEqual(verdict.unclaimed, ["playwright.config.js"]);
  assert.deepEqual(verdict.receipts, selectionReceipt(["docs/TESTING.md", "playwright.config.js"], scripts).receipts);
  assert.ok(verdict.phases.every((phase) => phase.ok), "partial comes from coverage, not a failed gate");
});

// ── bump-cache against a fixture shell (never the real one) ─────────────────

test("bump-cache: --check catches drift, --apply hashes assets and keeps the generation; --advance moves it", () => {
  // artifacts/ is GITIGNORED, so it does not exist in a fresh checkout — mkdtemp
  // straight into it is ENOENT on any clone that has not run a test yet, which
  // is every CI run. It passed locally only because an earlier run had created
  // the directory, and read as flaky in a fresh one because whichever suite got
  // there first created it for the rest. Same fix, same idiom, as
  // the since-deleted lighting-campaign test: own the mkdir, and use artifacts/tmp.
  const dir = mkTmpDir("bumpfix-");
  try {
    fs.writeFileSync(path.join(dir, "a.js"), "alpha\n");
    fs.writeFileSync(path.join(dir, "b.css"), "beta\n");
    fs.writeFileSync(path.join(dir, "c.js"), "gamma\n");
    fs.writeFileSync(path.join(dir, "index.html"),
      `<meta name="apex-build" content="7">\n<script src="a.js?v=bad"></script>\n<link href="b.css?v=bad">\n<script src="c.js?v=bad"></script>\n`);
    fs.writeFileSync(path.join(dir, "version.json"), `{ "build": 7 }\n`);

    const drift = run(["tools/ci/bump-cache.mjs", "--check", "--json", "--root", dir]);
    assert.equal(drift.status, 1, "stale content hashes must exit 1");
    assert.equal(JSON.parse(drift.out).consistent, false);

    // Plain --apply rehashes and KEEPS the committed generation: the deploy
    // stamps the real one from the commit count (pages.yml, 2026-09-01).
    const kept = JSON.parse(run(["tools/ci/bump-cache.mjs", "--apply", "--json", "--root", dir]).out);
    assert.equal(kept.applied, 7, "--apply must not advance the placeholder generation");
    const applied = JSON.parse(run(["tools/ci/bump-cache.mjs", "--apply", "--advance", "--json", "--root", dir]).out);
    assert.equal(applied.applied, 8, "--advance is the old max+1 behaviour");
    const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
    for (const rel of ["a.js", "b.css", "c.js"]) {
      const hash = createHash("sha256").update(fs.readFileSync(path.join(dir, rel))).digest("hex").slice(0, 12);
      assert.match(html, new RegExp(`${rel.replace(".", "\\.")}\\?v=${hash}`));
    }
    assert.match(html, /name="apex-build" content="8"/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "version.json"), "utf8")).build, 8);

    const ok = run(["tools/ci/bump-cache.mjs", "--check", "--root", dir]);
    assert.equal(ok.status, 0, "post-apply the shell must be consistent");

    const before = Object.fromEntries([...html.matchAll(/(?:src|href)="([^"?]+)\?v=([a-f0-9]{12})"/g)]
      .map((m) => [m[1], m[2]]));
    fs.writeFileSync(path.join(dir, "a.js"), "alpha changed\n");
    JSON.parse(run(["tools/ci/bump-cache.mjs", "--apply", "--json", "--root", dir]).out);
    const changedHtml = fs.readFileSync(path.join(dir, "index.html"), "utf8");
    const after = Object.fromEntries([...changedHtml.matchAll(/(?:src|href)="([^"?]+)\?v=([a-f0-9]{12})"/g)]
      .map((m) => [m[1], m[2]]));
    assert.notEqual(after["a.js"], before["a.js"], "changed asset gets a new URL");
    assert.equal(after["b.css"], before["b.css"], "unchanged CSS keeps its warm-cache URL");
    assert.equal(after["c.js"], before["c.js"], "unchanged JS keeps its warm-code-cache URL");

    JSON.parse(run(["tools/ci/bump-cache.mjs", "--apply", "--at", "42", "--json", "--root", dir]).out);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "version.json"), "utf8")).build, 42);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("bump-cache refuses --apply on the repo shell (hashes are stamped at deploy)", () => {
  // The committed shell reads ?v=dev on every tag; a habitual repo-side
  // --apply would put 151 hashes back and reopen the churn gen-shell closed.
  const r = run(["tools/ci/bump-cache.mjs", "--apply", "--json"]);
  assert.equal(r.status, 2, "plain --apply must refuse with exit 2");
  assert.match(JSON.parse(r.out).error, /refusing --apply on the repo shell/);
  assert.match(JSON.parse(r.out).error, /gen-shell/, "the refusal must point at the generator");
});

test("bump-cache --check on the REAL shell agrees with the load-order guard", () => {
  // Ordinarily green; goes red exactly when someone edits assets and forgets
  // the bump, which is the tool's whole reason to exist.
  const real = run(["tools/ci/bump-cache.mjs", "--check", "--json"]);
  const v = JSON.parse(real.out);
  assert.equal(real.status, 0, `shell inconsistent: ${JSON.stringify(v.assetMismatches)}; shell ${v.shellBuild} vs version.json ${v.versionJson}`);
  assert.equal(v.mode, "repo");
  assert.ok(v.tagCount > 100, "the shell has ~150 versioned tags; a collapse means the regex or index.html broke");
});

// ── test-honesty: the suite stays honest ────────────────────────────────────

test("test-honesty finds no unexplained skips (the silent-skip ratchet)", () => {
  const r = run(["tools/ci/test-honesty.mjs", "--json"]);
  const v = JSON.parse(r.out);
  assert.ok(v.scanned > 150, "scanner must actually walk tests/");
  // New skips need a `// SKIP-OK: <reason>` comment or a reason argument —
  // a skipped suite that reports green is how test:visual shipped 40/40
  // while testing nothing (docs/PERF-FINDINGS.md).
  assert.deepEqual(v.detail, [], "unexplained skip/fixme/empty-body sites — annotate or fix them");
});

// ── AUDIT W6 (2026-11-10): no deploy base is a refusal; generated files run gen:check ──

test("W6: with no deploy base the selectors refuse instead of answering for HEAD~1", (t) => {
  // driverEnv's git always fails: neither origin/<deploy> nor <deploy> resolves.
  const env = driverEnv(t);
  const pick = run(["tools/ci/pick-tests.mjs"], { env, stdio: "pipe" });
  assert.equal(pick.status, 4, pick.out);
  assert.match(pick.out, /\[pick-tests\] no deploy base/);
  assert.doesNotMatch(pick.out, /fatal: Not a valid object name/, "one refusal line, not a git fatal per ref");
  const json = run(["tools/ci/pick-tests.mjs", "--json"], { env, stdio: "pipe" });
  assert.equal(json.status, 4);
  assert.equal(JSON.parse(json.out.split("\n")[0]).reason, "no-deploy-base");
  assert.equal(run(["tools/ci/pick-tests.mjs", "js/game.js"], { env, stdio: "pipe" }).status, 0, "explicit paths need no base");
  const vc = run(["tools/ci/verify-change.mjs", "--plan"], { env, stdio: "pipe" });
  assert.equal(vc.status, 2, vc.out);
  assert.match(vc.out, /\[verify-change\] no deploy base/);
  const tf = run(["tools/ci/tooling-fast.mjs", "--changed", "--jobs=1"], { env, stdio: "pipe" });
  assert.equal(tf.status, 4, tf.out);
  assert.match(tf.out, /\[tooling-fast\] no deploy base/);
  assert.match(tf.out, /= run failed|FAILED|failed/i);
  const scope = run(["tools/ci/tooling-fast.mjs", "--print-scope"], { env: { ...env, GITHUB_EVENT_NAME: "pull_request" }, stdio: "pipe" });
  assert.equal(scope.status, 0);
  assert.match(scope.out, /^mode=full\nreason=no deploy base/m, "the guards shards fail safe to the whole floor");
});

test("W6: a generated file in the diff runs gen:check in verify-change's fast phase", (t) => {
  const plan = JSON.parse(run(["tools/ci/verify-change.mjs", "--plan", "js/roster.js"]).out);
  assert.equal(plan.fast.toolingFastReason, "generated-only");
  assert.equal(plan.fast.genCheck, true, "the selection said genCheck: the plan must carry it");
  const env = driverEnv(t, { stubFastGate: true });
  const stubDir = env.PATH.split(path.delimiter)[0];
  fs.writeFileSync(path.join(stubDir, "npm"), "#!/bin/sh\ncase \"$*\" in *gen:check*) echo 'gen-shell: js/roster.js is stale'; exit 1;; esac\nexit 0\n", { mode: 0o755 });
  const r = run(["tools/ci/verify-change.mjs", "--fast", "--json", "js/roster.js"], { env, stdio: "pipe" });
  const out = JSON.parse(r.out.slice(r.out.indexOf("{")));
  const gen = out.phases.find((p) => p.name === "gen:check");
  assert.ok(gen, r.out);
  assert.equal(gen.ok, false);
  assert.equal(out.verdict, "fail", "a hand-edited generated file must not pass the fast gate");
  assert.equal(r.status, 1);
});

test("test-honesty --strict: a test NAME is not a reason; bare and reasonless skip/todo options are scanned", () => {
  const dir = mkTmpDir("tmp-test-honesty-");
  try {
    fs.mkdirSync(path.join(dir, "tests"), { recursive: true });
    const site = (name, body) => fs.writeFileSync(path.join(dir, "tests", `${name}.test.mjs`), body);
    // each line is one planted site; the name says which way it must go
    site("bad-decl-skip", 'test.skip("the tyre model", () => { assert.ok(1); });\n');
    site("bad-describe-skip", 'describe.skip("pit lane", () => {});\n');
    site("bad-todo", 'test.todo("wet weather");\n');
    site("bad-cond-no-reason", "test.skip(!process.env.X);\n");
    site("bad-option-true", 'test("name", { skip: true }, () => {});\n');
    site("bad-option-todo", 'test("Baku\'s night", { todo: true }, () => {});\n');
    site("bad-option-cond", 'test("n", { skip: process.platform !== "linux" }, () => {});\n');
    site("bad-option-next-line", 'test("n",\n  { skip: true }, () => {});\n');
    site("ok-cond-reason", 'test.skip(!process.env.X, "opt-in: set X=1");\n');
    site("ok-cond-reason-next-line", 'test.skip(true,\n  "retired: see #12");\n');
    site("ok-skip-ok", '// SKIP-OK: flaky on CI, #123\ntest.skip("n", () => {});\n');
    site("ok-option-reason", 'test("n", { skip: !hasPack && "no pack installed" }, () => {});\n');
    site("ok-option-computed", 'test("n", { skip: probe.skip }, () => {});\n');
    site("ok-option-off", 'test("n", { skip: false }, () => {});\n');
    // a bare identifier is a reason only when its declaration is one (deep-test-truth P6, #10409)
    site("bad-option-bool-ident", 'const FLAG = process.env.X === "1";\ntest("n", { skip: FLAG }, () => {});\n');
    site("ok-option-reason-ident", 'const WHY = !hasPack && "no pack installed";\ntest("n", { skip: WHY }, () => {});\n');
    site("ok-in-string", 'const src = `test.skip("not now", async () => {});`;\n');
    site("baselined", 'test("old one", { skip: true }, () => {});\n');
    const baseline = path.join(dir, "baseline.json");
    const rows = [{ file: ["tests", "baselined.test.mjs"].join("/"), text: "old one", reason: "predates the rule" }];
    fs.writeFileSync(baseline, JSON.stringify({ baseline: rows }));
    const r = run(["tools/ci/test-honesty.mjs", "--json", "--strict", "--root", dir, "--baseline", baseline]);
    assert.equal(r.status, 1, r.out);
    const v = JSON.parse(r.out);
    const bad = [...new Set(v.detail.map((f) => path.basename(f.file, ".test.mjs")))].sort();
    assert.deepEqual(bad, ["bad-cond-no-reason", "bad-decl-skip", "bad-describe-skip", "bad-option-bool-ident", "bad-option-cond", "bad-option-next-line",
      "bad-option-todo", "bad-option-true", "bad-todo"]);
    assert.equal(v.baselined, 1);
    assert.deepEqual(v.stale, []);
    // shrink-only: a baseline row that matches no site is stale and fails --strict on its own
    for (const f of fs.readdirSync(path.join(dir, "tests"))) if (f.startsWith("bad-")) fs.rmSync(path.join(dir, "tests", f));
    fs.writeFileSync(baseline, JSON.stringify({ baseline: [...rows, { file: ["tests", "gone.test.mjs"].join("/"), text: "x", reason: "r" }] }));
    const s = run(["tools/ci/test-honesty.mjs", "--json", "--strict", "--root", dir, "--baseline", baseline]);
    assert.equal(s.status, 1, s.out);
    assert.deepEqual(JSON.parse(s.out).stale.map((b) => b.file), [["tests", "gone.test.mjs"].join("/")]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("test-honesty --strict (#5014, #10310): an early bare, valued or braced return before any assert is unexplained; nested, delegated and late returns are not", () => {
  const dir = mkTmpDir("tmp-test-honesty-");
  try {
    fs.mkdirSync(path.join(dir, "tests"), { recursive: true });
    const site = (name, body) => fs.writeFileSync(path.join(dir, "tests", `${name}.test.mjs`), body);
    site("bad-early-one-line", 'test("x", () => { if (!fs.existsSync(p)) return; assert.ok(1) });\n');
    site("bad-early-after-const", 'test("chrome", async () => {\n  const chrome = process.env.C || "/usr/local/bin/google-chrome";\n  if (!fs.existsSync(chrome)) return;\n  assert.ok(1);\n});\n');
    site("ok-assert-first", 'test("x", () => {\n  assert.ok(a);\n  if (!b) return;\n  assert.ok(b);\n});\n');
    site("ok-nested-callback", 'test("x", async () => {\n  const out = await run((url) => {\n    if (!url) return;\n    return 1;\n  });\n  assert.ok(out);\n});\n');
    site("ok-t-skip", 'test("x", (t) => {\n  if (!row) return t.skip("nothing to triage");\n  assert.ok(row);\n});\n');
    site("ok-skip-ok", 'test("x", () => {\n  // SKIP-OK: absent store is the passing state\n  if (!fs.existsSync(dir)) return;\n  assert.ok(1);\n});\n');
    site("bad-early-braced", 'test("x", () => {\n  if (!ready) { return; }\n  assert.ok(1);\n});\n');
    site("bad-early-valued", 'test("x", () => {\n  if (!ready) return got;\n  assert.ok(1);\n});\n');
    site("bad-early-braced-valued", 'test("x", () => {\n  if (!ready) {\n    return null;\n  }\n  assert.ok(1);\n});\n');
    site("ok-delegated-skip", 'test("x", (t) => {\n  if (!sizes.size) return noListing(t);\n  assert.ok(1);\n});\n');
    site("ok-regex-brackets", 'test("x", () => {\n  const f = (b) => {\n    const m = b.match(/^ \\[([^\\]]*)\\]$/m);\n    if (m) return m[1];\n    return "";\n  };\n  assert.ok(f);\n});\n');
    const baseline = path.join(dir, "baseline.json");
    fs.writeFileSync(baseline, JSON.stringify({ baseline: [] }));
    const r = run(["tools/ci/test-honesty.mjs", "--json", "--strict", "--root", dir, "--baseline", baseline]);
    assert.equal(r.status, 1, r.out);
    const v = JSON.parse(r.out);
    assert.deepEqual(v.detail.map((f) => [path.basename(f.file, ".test.mjs"), f.line, f.kind]).sort(), [["bad-early-after-const", 3, "early-return"],
      ["bad-early-braced", 2, "early-return"], ["bad-early-braced-valued", 2, "early-return"], ["bad-early-one-line", 1, "early-return"], ["bad-early-valued", 2, "early-return"]]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("test-honesty (#10310 P3): a plain module under tests/specs that declares tests is scanned (tests/specs/foundation/*.js)", () => {
  const dir = mkTmpDir("tmp-test-honesty-");
  try {
    fs.mkdirSync(path.join(dir, "tests", "specs", "foundation"), { recursive: true });
    fs.writeFileSync(path.join(dir, "tests", "specs", "foundation", "planted.js"),
      'export default function register() {\n  test.skip("later", async () => {});\n  test("x", async () => {});\n}\n');
    fs.writeFileSync(path.join(dir, "tests", "specs", "foundation", "helper.js"), "export const BOOT = 1;\n");
    const baseline = path.join(dir, "baseline.json");
    fs.writeFileSync(baseline, JSON.stringify({ baseline: [] }));
    const r = run(["tools/ci/test-honesty.mjs", "--json", "--strict", "--root", dir, "--baseline", baseline]);
    assert.equal(r.status, 1, r.out);
    const v = JSON.parse(r.out);
    assert.equal(v.scanned, 1, "the helper module declares no test and is not scanned");
    assert.deepEqual(v.detail.map((f) => [f.line, f.kind]), [[2, "skip"], [3, "empty-body"]]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("test-honesty --strict (#10270): a focused .only / { only: true } fails naming file:line; SKIP-OK and the baseline never excuse it", () => {
  const dir = mkTmpDir("tmp-test-honesty-");
  try {
    fs.mkdirSync(path.join(dir, "tests", "specs"), { recursive: true });
    const site = (name, body) => fs.writeFileSync(path.join(dir, "tests", `${name}.test.mjs`), body);
    site("bad-test-only", 'test("fails", () => { assert.ok(0); });\ntest.only("passes", () => { assert.ok(1); });\n');
    site("bad-describe-only", 'describe("a", () => { test("x", () => assert.ok(0)); });\n// SKIP-OK: not an excuse for a focus\ndescribe.only("b", () => { test("y", () => assert.ok(1)); });\n');
    site("bad-option-only", 'test("n", { only: true }, () => { assert.ok(1); });\n');
    site("bad-baselined-only", 'it.only("old focus", () => { assert.ok(1); });\n');
    fs.writeFileSync(path.join(dir, "tests", "specs", "bad-spec.spec.js"), 'test.only("focused spec", async () => { expect(1).toBe(1); });\n');
    site("ok-only-in-string", 'const src = `test.only("fixture", () => {});`;\nconst s2 = \'describe.only("x")\';\n');
    site("ok-only-commented", '// test.only("was focused", () => {});\ntest("n", () => { assert.ok(1); });\n');
    site("ok-only-array-option", 'test("n", () => { assert.ok(render(p, { only: ["chat"] })); });\n');
    const baseline = path.join(dir, "baseline.json");
    fs.writeFileSync(baseline, JSON.stringify({ baseline: [{ file: ["tests", "bad-baselined-only.test.mjs"].join("/"), text: "old focus", reason: "r" }] }));
    const r = run(["tools/ci/test-honesty.mjs", "--json", "--strict", "--root", dir, "--baseline", baseline]);
    assert.equal(r.status, 1, r.out);
    const v = JSON.parse(r.out);
    assert.deepEqual(v.detail.map((f) => [path.basename(f.file).replace(/\.(test|spec)\.m?js$/, ""), f.line, f.kind]).sort(), [
      ["bad-baselined-only", 1, "only"], ["bad-describe-only", 3, "only"], ["bad-option-only", 1, "only-option"],
      ["bad-spec", 1, "only"], ["bad-test-only", 2, "only"]]);
    const human = run(["tools/ci/test-honesty.mjs", "--strict", "--root", dir, "--baseline", baseline]);
    assert.ok(human.out.split("\n").includes(`  ${["tests", "bad-test-only.test.mjs"].join("/")}:2  [only]  test.only("passes", () => { assert.ok(1); });`), human.out);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("#10270: both Playwright configs set forbidOnly from CI (a focused spec fails a CI run, still runs locally)", () => {
  const read = (file, ci) => {
    const env = cleanEnv();
    delete env.CI;
    if (ci) env.CI = ci;
    const src = `const m = await import(${JSON.stringify(path.join(ROOT, file))}); console.log(JSON.stringify(m.default.forbidOnly));`;
    return JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", src], { cwd: ROOT, encoding: "utf8", env }));
  };
  for (const file of ["playwright.config.js", "playwright.gpu.config.js"]) {
    assert.deepEqual([read(file, "true"), read(file, "1"), read(file, null)], [true, true, false], file);
  }
});

test("test-honesty: the shipped baseline is not stale (it only shrinks)", () => {
  const v = JSON.parse(run(["tools/ci/test-honesty.mjs", "--json"]).out);
  assert.deepEqual(v.stale, [], "delete stale rows from tests/data/test-honesty-baseline.json");
});

// ── #6501 row 6: an empty diff is not a pass ─────────────────────────────────
test("verify-change --fast on an empty diff is nothing-ran (exit 2), and the run verdict carries the selection", (t) => {
  const env = driverEnv(t, { stubFastGate: true });
  // An empty staged diff: a git that succeeds and prints nothing.
  fs.writeFileSync(path.join(env.PATH.split(path.delimiter)[0], "git"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const r = run(["tools/ci/verify-change.mjs", "--fast", "--json", "--staged"], { env });
  const out = JSON.parse(r.out);
  assert.equal(out.verdict, "nothing-ran", r.out);
  assert.equal(out.files, 0);
  assert.equal(typeof out.selection, "string");
  assert.deepEqual(out.batches, []);
  assert.equal(r.status, 2);
});

// ── #10270 member 3: the sweeps shards keep the per-file verdict ─────────────
test("#10270: run-group --files reds a process.exit(0)-mid-run file and a zero-test file; a clean slice passes", () => {
  const cwd = mkTmpDir("apex-run-group-files-");
  try {
    const put = (f, body) => fs.writeFileSync(path.join(cwd, f), `import { test } from "node:test";\n${body}\n`);
    put("good.test.mjs", 'test("one", () => {});\ntest("two", () => {});');
    put("exit-mid.test.mjs", 'test("first", () => { setTimeout(() => process.exit(0), 0); });\ntest("never runs", async () => { await new Promise((r) => setTimeout(r, 200)); throw new Error("red"); });');
    put("zero.test.mjs", "// registers no test");
    const doc = { isolatedFiles: [], groups: { "test:fixture": { kind: "node", flags: ["--test-concurrency=1"], files: ["good.test.mjs", "exit-mid.test.mjs", "zero.test.mjs"] } } };
    const execute = (cmd, args, opts) => spawnSync(cmd, args, { ...opts, stdio: "pipe" });
    const logs = [];
    const realErr = console.error; console.error = (m) => logs.push(String(m));
    const go = (only) => runGroup("test:fixture", { doc, cwd, env: cleanEnv(), announce() {}, execute, only });
    try {
      assert.equal(go(["good.test.mjs"]), 0, logs.join("\n"));
      assert.equal(go(["good.test.mjs", "exit-mid.test.mjs"]), 1, "a file that exits 0 mid-run is red");
      assert.equal(go(["zero.test.mjs"]), 1, "a file with no test is red");
      assert.equal(go([]), 0, "an empty slice is SKIPPED, not whole-repo discovery");
    } finally { console.error = realErr; }
    assert.deepEqual(logs.filter((l) => l.startsWith("FAIL ")).map((l) => l.split(":")[0]), ["FAIL exit-mid.test.mjs", "FAIL zero.test.mjs"]);
    assert.throws(() => go(["elsewhere.test.mjs"]), /outside test:fixture/);
    assert.deepEqual(parseRunGroupArgs(["test:sweeps", "--test-timeout=900000", "--files=a.mjs,b.mjs"]),
      { script: "test:sweeps", skipTf: false, only: ["a.mjs", "b.mjs"], extraArgs: ["--test-timeout=900000"] });
    assert.deepEqual(parseRunGroupArgs(["test:sweeps", "--files="]).only, []);
    assert.deepEqual(parseRunGroupArgs(["test:sweeps"]), { script: "test:sweeps", skipTf: false, extraArgs: [] }, "no --files: no only key");
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
});

test("#12983: run-group --help / -h print usage and files without spawning a test phase", () => {
  assert.equal(wantsRunGroupHelp(["test:service-worker", "--help"]), true);
  assert.equal(wantsRunGroupHelp(["--help"]), true);
  assert.equal(wantsRunGroupHelp(["test:x", "--skip-tf"]), false);
  const doc = loadGroups();
  const swFiles = doc.groups["test:service-worker"].files;
  const text = formatRunGroupHelp(["test:service-worker", "--help"], doc);
  assert.deepEqual(text.split("\n"), [USAGE, "", "test:service-worker (node)", ...swFiles.map((f) => `  ${f}`)]);
  const noGroupLines = formatRunGroupHelp(["--help"], doc).split("\n");
  assert.equal(noGroupLines[0], USAGE);
  assert.equal(noGroupLines[2], "node groups:");
  assert.ok(noGroupLines.includes("  test:service-worker"));
  for (const args of [
    ["tools/ci/run-group.mjs", "--help"],
    ["tools/ci/run-group.mjs", "test:service-worker", "--help"],
    ["tools/ci/run-group.mjs", "test:service-worker", "-h"],
  ]) {
    const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: "utf8", timeout: scaledMs(30_000) });
    assert.equal(r.status, 0, `${args.join(" ")} stderr=${r.stderr}`);
    assert.equal(r.stderr, "", "help must not run tests");
    assert.ok(r.stdout.startsWith(USAGE), "help prints run-group usage, not node’s");
    if (args.includes("test:service-worker")) {
      assert.deepEqual(
        r.stdout.split("\n").slice(3).filter(Boolean).map((l) => l.replace(/^  /, "")),
        swFiles,
      );
    }
  }
  assert.equal(
    spawnSync(process.execPath, ["tools/ci/run-group.mjs", "test:nope", "--help"], { cwd: ROOT, encoding: "utf8", timeout: scaledMs(30_000) }).status,
    2,
  );
});

test("#10270: no step in ci.yml's sweeps job runs a bare node --test", () => {
  const ci = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  const start = ci.indexOf("\n  sweeps:\n"), end = ci.indexOf("\n  sweeps-roll-up:\n");
  assert.ok(start > 0 && end > start, "the sweeps job is where this test looks for it");
  const job = ci.slice(start, end).split("\n");
  const code = job.filter((l) => !/^\s*(#|\/\/)/.test(l));
  assert.deepEqual(code.filter((l) => /\bnode\s+--test\b/.test(l)), [], "route sweeps through run-group (the per-file verdict)");
  const runners = code.filter((l) => l.includes("run-group.mjs test:sweeps")).map((l) => l.trim());
  assert.equal(runners.length, 2, "the shard script and the targeted step both use run-group");
  assert.deepEqual(runners.map((l) => l.includes("--files=")), [true, true]);
});

test("verify-change --json heartbeats file progress on stderr and keeps stdout JSON", { timeout: scaledMs(20_000) }, async (t) => {
  const env = driverEnv(t);
  env.VERIFY_CHANGE_HEARTBEAT_MS = "500";
  const stub = env.PATH.split(path.delimiter)[0];
  // Extensionless, and the repo is "type": "module", so this stub is ESM: no require.
  fs.writeFileSync(path.join(stub, "node"), `#!${process.execPath}
const tool = process.argv[2];
if (tool === "tools/ci/bump-cache.mjs") {
  process.stdout.write(JSON.stringify({ consistent: true }) + "\\n");
  process.exit(0);
}
if (tool !== "tools/ci/tooling-fast.mjs") process.exit(90);
const total = 30;
for (let i = 1; i <= total; i++) process.stdout.write("[tooling-fast] PASS  " + i + "/" + total + " f" + i + ".test.mjs duration=1ms\\n");
setTimeout(() => process.exit(0), 2200);
`, { mode: 0o755 });
  const child = spawn(process.execPath, ["tools/ci/verify-change.mjs", "--fast", "--json", "docs/TESTING.md"], {
    cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"],
  });
  // Kill before driverEnv's after-hook deletes the PATH stub: a timed-out test
  // otherwise leaves verify-change running, PATH falls through to real node,
  // and the child starts the full tooling-fast floor.
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); });
  let stdout = "";
  const beats = [];
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => {
    const now = Date.now();
    const lines = [];
    for (const line of chunk.split("\n")) {
      if (line.slice(0, "= running ".length) === "= running ") lines.push(line);
    }
    if (lines.length) beats.push({ t: now, lines });
  });
  const [status] = await once(child, "close");
  assert.equal(status, 0, stdout);
  const verdict = JSON.parse(stdout);
  assert.equal(verdict.verdict, "pass");
  const phase = verdict.phases.find((p) => p.name === "tooling-fast");
  assert.equal(Boolean(phase && phase.ok), true);
  let leaks = 0;
  for (const line of stdout.split("\n")) {
    if (line.slice(0, "= running ".length) === "= running ") leaks += 1;
  }
  assert.equal(leaks, 0, "progress stays off the JSON stdout");
  assert.ok(beats.length >= 3, `a run longer than the interval prints more than one line, saw ${beats.length}`);
  assert.ok(beats.length <= 6, `progress is throttled to the interval, saw ${beats.length}`);
  for (const beat of beats) assert.equal(beat.lines.length, 1, "one progress line per interval, not a burst");
  for (let i = 1; i < beats.length; i++) {
    assert.ok(beats[i].t - beats[i - 1].t >= 400, "heartbeats arrived closer together than the interval");
  }
  for (const beat of beats) {
    const body = beat.lines[0].slice("= running ".length);
    const slash = body.indexOf("/");
    const mid = body.indexOf(" files, ");
    const n = Number(body.slice(0, slash));
    const m = Number(body.slice(slash + 1, mid));
    const sec = Number(body.slice(mid + " files, ".length, -1));
    assert.equal(body.slice(-1), "s");
    assert.equal(n, 30);
    assert.equal(m, 30);
    assert.equal(Number.isFinite(sec), true);
  }
});
