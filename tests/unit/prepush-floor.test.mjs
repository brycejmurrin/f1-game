// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
// prepush-floor.test.mjs — the faster, truer pre-push floor (orchestration review 2026-10-29, Part 1 findings 2-3, Part 2 findings 2 and 5).
// @doc tooling-fast generated-file mapping + sync-merge, pick-tests standalone/shared-UI specs + new-module checklist, preflip-probe, ready-gate advisory.
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  GENERATED_FILES, GENERATED_SEED_TESTS, generatedOnlyPaths, generatorSourceTests, isGenShellOnlyChange, selectSyncMerge, selectToolingFastChanged,
  stripGenShellBlocks, syncMergePaths, syncMergeScope, SYNC_REGEN_SUBJECT, runToolingFast, cleanAutoMerged,
} from "../../tools/ci/tooling-fast.mjs";
import {
  NEW_MODULE_CHECKLIST, addedGlobals, assetSpecs, extraSpecs, newModuleTriggers, sharedUiSpecs, standaloneSpecs,
} from "../../tools/ci/pick-tests.mjs";
import { bgHint, preflipAdvisory, probeState, probeSteps, probeVerdictLine, receiptCovers, runProbe, stepTimedOut } from "../../tools/ci/preflip-probe.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { gitIn, initRepo } from "../helpers/git-fixture-env.mjs";

// Fixture paths built at runtime: docs-integrity scans string literals for files that must exist.
const fake = (...p) => p.join("/");
const matches = (text, re, msg) => assert.equal(re.test(String(text)), true, msg ?? `${re} did not match: ${String(text).slice(0, 200)}`);
const PROBE_REL = fake("js", "__probe_new_module.js");
const ALL = ["tests/unit/generated-docs.test.mjs", "tests/unit/docs-integrity.test.mjs", "tests/unit/load-order.test.mjs", fake("tests", "unit", "other.test.mjs")];
const sel = (changed, extra = {}) => selectToolingFastChanged(changed, { allFiles: ALL, scripts: {}, pinIndex: new Map(), ...extra });

test("stripGenShellBlocks drops @gen-shell regions, markers included, and keeps the rest", () => {
  const a = "x\n<!-- @gen-shell:scripts -->\n<script src=a.js></script>\n<!-- /@gen-shell:scripts -->\ny";
  const b = "x\n<!-- @gen-shell:scripts -->\n<script src=b.js></script>\n<script src=c.js></script>\n<!-- /@gen-shell:scripts -->\ny";
  assert.equal(stripGenShellBlocks(a), "x\ny");
  assert.ok(isGenShellOnlyChange(a, b));
  assert.ok(!isGenShellOnlyChange(a, b.replace("\ny", "\nz")), "an authored line outside the blocks is not generator output");
  const sw = "a\n// @gen-shell:sw-lazy-agent\n'x',\n// /@gen-shell:sw-lazy-agent\nb";
  assert.equal(stripGenShellBlocks(sw), "a\nb");
});

test("generatedOnlyPaths: always-generated files are dropped; index.html only when the diff is inside @gen-shell", () => {
  const pairs = {
    "index.html": { before: "a\n<!-- @gen-shell:css -->\nold\n<!-- /@gen-shell:css -->", after: "a\n<!-- @gen-shell:css -->\nnew\n<!-- /@gen-shell:css -->" },
    "sw.js": { before: "a\n", after: "a\nauthored();\n" },
  };
  const got = generatedOnlyPaths(["index.html", "sw.js", "js/roster.js", "tests/data/impact-map.json", fake("js", "other.js")], { filePairs: pairs });
  assert.deepEqual(got.sort(), ["index.html", "js/roster.js", "tests/data/impact-map.json"]);
  for (const k of Object.keys(GENERATED_FILES)) assert.ok(GENERATED_FILES[k].source, `${k} names its source`);
});

test("a generated-only diff selects gen:check + the docs tests, not the whole floor", () => {
  const r = sel(["tests/data/impact-map.json", "docs/agent-index.json", "js/roster.js"]);
  assert.equal(r.reason, "generated-only");
  assert.equal(r.genCheck, true);
  assert.deepEqual(r.files, GENERATED_SEED_TESTS.filter((f) => ALL.includes(f)));
  assert.ok(r.files.length < ALL.length);
});

test("index.html with only gen-shell changes does not widen; with an authored line it still does", () => {
  const blocks = (x) => `h\n<!-- @gen-shell:scripts -->\n${x}\n<!-- /@gen-shell:scripts -->`;
  const ok = sel(["index.html"], { filePairs: { "index.html": { before: blocks("a"), after: blocks("b") } } });
  assert.equal(ok.reason, "generated-only");
  const authored = sel(["index.html"], {
    filePairs: { "index.html": { before: blocks("a"), after: blocks("a") + "\n<div id=new></div>" } },
    fileDiffs: { "index.html": "+<div id=new></div>\n" },
  });
  assert.equal(authored.reason, "tracked", "an authored shell edit stays fail-safe");
});

test("a generated file beside an authored source keeps the authored selection and adds gen:check", () => {
  const r = sel(["tests/data/impact-map.json", "tools/manifest.cjs"]);
  assert.equal(r.reason, "tracked", "manifest.cjs is authored and widens on its own merits");
  assert.equal(r.genCheck, true);
});

test("a header edit in an authored generator source selects that generator's --check test (#6380)", () => {
  const archT = "tests/unit/gen-arch-table.test.mjs";
  const docsT = "tests/unit/generated-docs.test.mjs";
  assert.deepEqual([...generatorSourceTests([fake("js", "camera", "cam-picker.js")])], [archT]);
  assert.deepEqual([...generatorSourceTests([fake("tools", "ci", "ci-watch.mjs")])], [docsT]);
  assert.equal(generatorSourceTests([fake("docs", "x.md"), fake("css", "menu.css")]).size, 0);
  // Synthetic: a js file pinned to one unrelated test still gets the arch-table check beside it.
  const all = [archT, docsT, fake("tests", "unit", "other.test.mjs")];
  const js = fake("js", "camera", "cam-picker.js");
  const r = selectToolingFastChanged([js], { allFiles: all, topicalFiles: [], pinIndex: new Map([[js, new Set([all[2]])]]) });
  assert.equal(r.reason, "matched");
  assert.deepEqual(r.files.sort(), [archT, all[2]].sort());
  // An unpinned edit keeps its fail-safe full run: the seed never narrows it.
  assert.equal(selectToolingFastChanged([js], { allFiles: all, topicalFiles: [], pinIndex: new Map() }).reason, "no-pin-match");
  // The real tree: #6368's c3a4ef4b diff (a cam-picker.js header edit) selected 219 files without the arch check.
  const real = selectToolingFastChanged([js, fake("js", "input", "input.js")]);
  const toolsSel = selectToolingFastChanged([fake("tools", "shot", "agent.mjs")]);
  assert.deepEqual([real.files.indexOf(archT) >= 0, toolsSel.files.indexOf(docsT) >= 0], [true, true],
    `${real.reason}/${toolsSel.reason}: the arch-table check (js/) or the tools/README.md check (tools/) is missing`);
});

test("syncMergePaths: a pure tip merge is a sync; a hand-resolved merge and a plain commit are not", () => {
  const dir = mkTmpDir("sync-merge-");
  const git = gitIn(dir);
  try {
    initRepo(dir, { branch: "tip" });
    fs.writeFileSync(path.join(dir, "a.txt"), "1\n"); git("add", "."); git("commit", "-qm", "base");
    git("checkout", "-qb", "work");
    fs.writeFileSync(path.join(dir, "mine.txt"), "m\n"); git("add", "."); git("commit", "-qm", "mine");
    assert.equal(syncMergePaths(dir, { tipRef: "tip" }), null, "a plain commit is not a sync");
    git("checkout", "-q", "tip");
    fs.writeFileSync(path.join(dir, "a.txt"), "2\n"); fs.writeFileSync(path.join(dir, "b.txt"), "b\n"); git("add", "."); git("commit", "-qm", "tip moves");
    git("checkout", "-q", "work"); git("merge", "-q", "--no-edit", "tip");
    assert.deepEqual(syncMergePaths(dir, { tipRef: "tip" }).sort(), ["a.txt", "b.txt"]);
    assert.equal(syncMergePaths(dir, { tipRef: "work" }), null, "a HEAD already on the deploy branch (the tip is itself a merge) is not a sync");
    fs.writeFileSync(path.join(dir, "dirty.txt"), "x\n");
    assert.equal(syncMergePaths(dir, { tipRef: "tip" }), null, "an untracked edit is authored work");
    fs.rmSync(path.join(dir, "dirty.txt"));
    // a merge commit that also edits a file the tip did not give it is authored work
    fs.writeFileSync(path.join(dir, "a.txt"), "hand\n"); git("add", "."); git("commit", "-q", "--amend", "--no-edit");
    assert.equal(syncMergePaths(dir), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("selectSyncMerge: gen:check + docs-integrity only", () => {
  const r = selectSyncMerge(["a", "b", "c"], { allFiles: ALL });
  assert.equal(r.reason, "sync-merge");
  assert.equal(r.genCheck, true);
  assert.equal(r.changed, 3);
  assert.deepEqual([...r.files].sort(), [...GENERATED_SEED_TESTS].sort());
});

test("syncMergeScope: names what the MERGE decided — both-sides paths and non-tip content — through a regen commit", () => {
  const dir = mkTmpDir("sync-scope-");
  const git = gitIn(dir);
  const put = (f, t) => fs.writeFileSync(path.join(dir, f), t);
  try {
    initRepo(dir, { branch: "tip" });
    put("a.txt", "1\n"); put("digest.json", "base\n"); put("shared.txt", "l1\nl2\nl3\nl4\nl5\nl6\nl7\nl8\n"); git("add", "."); git("commit", "-qm", "base");
    git("checkout", "-qb", "work");
    put("mine.txt", "m\n"); put("digest.json", "mine\n"); put("shared.txt", "MINE\nl2\nl3\nl4\nl5\nl6\nl7\nl8\n"); git("add", "."); git("commit", "-qm", "mine");
    assert.equal(syncMergeScope(dir, { tipRef: "tip" }), null, "a plain commit is not a sync");
    git("checkout", "-q", "tip");
    put("a.txt", "2\n"); put("b.txt", "b\n"); put("digest.json", "theirs\n"); put("shared.txt", "l1\nl2\nl3\nl4\nl5\nl6\nl7\nTHEIRS\n"); git("add", "."); git("commit", "-qm", "tip moves");
    git("checkout", "-q", "work");
    try { git("merge", "-q", "--no-edit", "tip"); } catch (_) { /* digest.json conflicts, as scenery-locations.json does */ }
    put("digest.json", "regenerated\n"); git("add", "."); git("commit", "-q", "--no-edit");
    const s = syncMergeScope(dir, { tipRef: "tip" });
    assert.deepEqual(s.paths.sort(), ["a.txt", "b.txt", "digest.json", "shared.txt"]);
    assert.deepEqual(s.impure, ["digest.json"], "the conflicted, regenerated file; a.txt and b.txt hold the tip's content");
    assert.deepEqual(s.clean, ["shared.txt"], "git merged shared.txt with no conflict and HEAD kept git's result: CI proves it, not the floor");
    assert.equal(syncMergePaths(dir, { tipRef: "tip" }), null, "the strict shortcut (CI) still refuses an impure sync");
    put("gen.txt", "g\n"); git("add", "."); git("commit", "-qm", SYNC_REGEN_SUBJECT);
    assert.deepEqual(syncMergeScope(dir, { tipRef: "tip" }).impure, ["digest.json", "gen.txt"], "deploy.mjs's regen commit on top is part of the sync");
    put("shared.txt", "MINE\nl2\nl3\nl4\nl5\nl6\nHAND\nTHEIRS\n"); git("add", "."); git("commit", "-qm", SYNC_REGEN_SUBJECT);
    git("reset", "-q", "--soft", "HEAD~2"); git("commit", "-qm", SYNC_REGEN_SUBJECT);
    const hand = syncMergeScope(dir, { tipRef: "tip" });
    assert.deepEqual(hand.impure, ["digest.json", "gen.txt", "shared.txt"], "a clean auto-merge edited by hand afterwards is the syncer's decision again");
    assert.deepEqual(hand.clean, []);
    put("more.txt", "x\n"); git("add", "."); git("commit", "-qm", "authored after the sync");
    assert.equal(syncMergeScope(dir, { tipRef: "tip" }), null, "an authored commit on top is not a sync");
    git("reset", "-q", "--hard", "HEAD~1"); put("dirty.txt", "x\n");
    assert.equal(syncMergeScope(dir, { tipRef: "tip" }), null, "a dirty tree is authored work");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const deploy = fs.readFileSync(new URL("../../tools/ci/deploy.mjs", import.meta.url), "utf8");
  assert.equal(deploy.includes(`REGEN_MESSAGE = ${JSON.stringify(SYNC_REGEN_SUBJECT)}`), true, "SYNC_REGEN_SUBJECT is deploy.mjs's REGEN_MESSAGE");
});

test("cleanAutoMerged fails safe: no merge-tree, no tree, or a conflicted path keeps every path impure", () => {
  const head = () => "b1";
  assert.deepEqual([...cleanAutoMerged(() => { throw Object.assign(new Error("old git"), { status: 129 }); }, "p1", "p2", ["x"], head)], []);
  assert.deepEqual([...cleanAutoMerged(() => "not-a-tree", "p1", "p2", ["x"], head)], []);
  const conflicted = () => { throw Object.assign(new Error("conflicts"), { status: 1, stdout: `${"a".repeat(40)}\nx\n` }); };
  assert.deepEqual([...cleanAutoMerged(conflicted, "p1", "p2", ["x"], head)], [], "a path merge-tree could not merge is the syncer's decision");
  const tree = "a".repeat(40);
  const ok = (...a) => (a[0] === "merge-tree" ? tree : "b1");
  assert.deepEqual([...cleanAutoMerged(ok, "p1", "p2", ["x"], head)], ["x"], "HEAD holds exactly git's clean result");
  assert.deepEqual([...cleanAutoMerged(ok, "p1", "p2", ["x"], () => "b2")], [], "HEAD changed git's result");
});

test("selectSyncMerge: impure paths add only their own tests; a run-all impure path still widens", () => {
  const gen = selectSyncMerge(["a", "docs/agent-index.json"], { allFiles: ALL, scripts: {}, pinIndex: new Map(), impure: ["docs/agent-index.json"] });
  assert.equal(gen.reason, "sync-merge+generated-only");
  assert.equal(gen.genCheck, true);
  assert.equal(gen.changed, 2);
  assert.equal(gen.impure, 1);
  assert.deepEqual([...gen.files].sort(), [...GENERATED_SEED_TESTS].sort(), "a regenerated digest costs gen:check and the seeds, not the branch diff");
  const wide = selectSyncMerge(["a"], { allFiles: ALL, scripts: {}, pinIndex: new Map(), impure: [fake("tests", "helpers", "whatever.mjs")] });
  assert.equal(wide.files.length, ALL.length, "an impure path that forces the floor still forces it");
  assert.ok(wide.widened);
});

test("--quiet ends a red run with the failing file names and the log path", async () => {
  const dir = mkTmpDir("quiet-red-");
  const bad = path.join(dir, "bad.test.mjs");
  fs.writeFileSync(bad, 'import t from "node:test"; import a from "node:assert"; t("x", () => a.equal(1, 2));\n');
  const logPath = path.join(dir, "run.log");
  const seen = [];
  const orig = console.log;
  console.log = (m) => seen.push(String(m));
  try { await runToolingFast([bad], { quiet: true, logPath, localTimingsPath: null, timings: {} }); } finally { console.log = orig; fs.rmSync(dir, { recursive: true, force: true }); }
  const text = seen.join("\n");
  matches(text, /failing files: .*bad\.test\.mjs/);
  matches(text, /log: .*run\.log/);
  const named = text.search(/failing files:/), verdict = text.search(/= run failed/);
  assert.equal(named >= 0 && named < verdict, true, "named before the verdict line");
});

test("standaloneSpecs names a spec that addScriptTag-loads a changed module (#4188)", () => {
  const specs = { "photo-studio.spec.js": 'await tab.addScriptTag({ url: "/js/ui/photo-studio.js" });', "other.spec.js": "// js/ui/photo-studio.js mentioned in a comment only" };
  const r = standaloneSpecs(["js/ui/photo-studio.js"], { specsDir: "x", read: (n) => specs[n], });
  assert.deepEqual(r, []);   // readdir of the fake dir fails closed
  const dir = mkTmpDir("specs-");
  try {
    for (const [n, t] of Object.entries(specs)) fs.writeFileSync(path.join(dir, n), t);
    const got = standaloneSpecs(["js/ui/photo-studio.js", fake("js", "other.js")], { specsDir: dir });
    assert.deepEqual(got, [{ spec: "tests/specs/photo-studio.spec.js", module: "js/ui/photo-studio.js" }]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the real tree: photo-studio.js reaches photo-studio.spec.js; the shared UI layer reaches the menu specs (#4194)", () => {
  assert.ok(extraSpecs(["js/ui/photo-studio.js"]).some((r) => r.spec === "tests/specs/photo-studio.spec.js"));
  const ui = sharedUiSpecs(["js/ui/modal.js"]).map((r) => r.spec);
  assert.deepEqual(["tests/specs/menu-keyboard.spec.js", "tests/specs/ui-scale.spec.js"].filter((x) => ui.includes(x)).length, 2);
  assert.deepEqual(sharedUiSpecs(["js/car/parts.js"]), []);
  for (const r of extraSpecs(["js/ui/modal.js"])) assert.ok(fs.existsSync(path.join(process.cwd(), r.spec)), `${r.spec} exists`);
});

test("assetSpecs names a spec that names the changed file's assets/ subdirectory, path or escaped regex (#5334)", () => {
  const specs = { "a.spec.js": "if (/assets\\/sfx\\/f1_engine\\.mp3/.test(url)) hit++;", "b.spec.js": 'await fetch("/assets/pack/index.json");', "c.spec.js": "// sfx only in prose" };
  const specPath = (n) => path.posix.join("tests", "specs", n);   // fake names: built, so no comment-path check sees them
  const dir = mkTmpDir("specs-");
  try {
    for (const [n, t] of Object.entries(specs)) fs.writeFileSync(path.join(dir, n), t);
    assert.deepEqual(assetSpecs(["assets/sfx/f1_engine.mp3", "assets/music/menu.mp3", "js/ui/dom.js"], { specsDir: dir }),
      [{ spec: specPath("a.spec.js"), module: "assets/sfx/f1_engine.mp3" }]);
    assert.deepEqual(assetSpecs(["assets/pack/a.ktx2", "assets/pack/b.ktx2"], { specsDir: dir }),
      [{ spec: specPath("b.spec.js"), module: "assets/pack/a.ktx2" }]);
    assert.deepEqual(assetSpecs(["js/ui/dom.js"], { specsDir: dir }), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the real tree: an assets/sfx/ diff names audio-smoke.spec.js, the spec that asserts the engine sample fetch (#5334)", () => {
  assert.deepEqual(extraSpecs(["assets/sfx/f1_engine.mp3"]),
    [{ spec: "tests/specs/audio-smoke.spec.js", module: "assets/sfx/f1_engine.mp3", kind: "names-asset-dir" }]);
});

test("new-module checklist: triggers on an added js module, a tools/perf script or an added global", () => {
  assert.deepEqual(newModuleTriggers([fake("js", "ui", "new.js"), fake("docs", "x.md"), fake("tools", "perf", "p.mjs")]).modules, [fake("js", "ui", "new.js"), fake("tools", "perf", "p.mjs")]);
  assert.deepEqual(newModuleTriggers([fake("docs", "x.md")]), { modules: [], globals: [] });
  assert.deepEqual(addedGlobals("+const Foo = (() => {\n+  const inner = (x) => 1;\n+window.Bar = Foo;\n-const Old = (function"), ["Foo", "Bar"]);
  const text = NEW_MODULE_CHECKLIST.join("\n");
  for (const k of ["boot-load-budget", "LAZY", "race-session-lazy", "results-cam", "ui-sheets-audit", "game-ctx.d.ts", "agent-index", "agentHelp", "policies.json"]) matches(text, new RegExp(k));
  const rule = fs.readFileSync(path.join(process.cwd(), ".claude/rules/game-code.md"), "utf8");
  for (const k of ["boot-load-budget", "race-session-lazy", "results-cam", "ui-sheets-audit", "game-ctx.d.ts", "agent-index", "policies.json"]) matches(rule, new RegExp(k), `game-code.md carries ${k}`);
});

test("pick-tests prints the checklist for a new js module on the command line", () => {
  const artifacts = path.join(process.cwd(), "artifacts"); fs.mkdirSync(artifacts, { recursive: true });
  const fixture = fs.mkdtempSync(path.join(artifacts, "pick-tests-cli-"));
  try {
    for (const dir of ["tools/ci", "tools/lib", "js"]) fs.mkdirSync(path.join(fixture, dir), { recursive: true });
    for (const rel of ["tools/ci/pick-tests.mjs", "tools/lib/changed-files.mjs", "tools/lib/git-run.mjs"])
      fs.copyFileSync(path.join(process.cwd(), rel), path.join(fixture, rel));
    fs.writeFileSync(path.join(fixture, "package.json"), JSON.stringify({ scripts: {} }));
    fs.writeFileSync(path.join(fixture, PROBE_REL), '\"use strict\";\nconst ProbeNew = (() => ({}))();\n');
    const out = execFileSync("node", ["tools/ci/pick-tests.mjs", PROBE_REL], { cwd: fixture, encoding: "utf8" });
    matches(out, /NEW MODULE \/ GLOBAL/);
    matches(out, /boot-load-budget/);
  } finally { fs.rmSync(fixture, { recursive: true, force: true }); }
});

test("probeSteps: ratchets, fixture audit, assert-pin ratchet, then units (dropped by --skip-units)", () => {
  assert.deepEqual(probeSteps().map((s) => s.name), ["ratchets", "fixture-consumer-audit", "assert-pin ratchet", "units"]);
  assert.deepEqual(probeSteps({ skipUnits: true }).map((s) => s.name), ["ratchets", "fixture-consumer-audit", "assert-pin ratchet"]);
  const units = probeSteps().at(-1).cmd.join(" ");
  matches(units, /--changed/);
  matches(units, /--no-sync-shortcut/, "the probe's merge HEAD must not select the sync shortcut");
});

test("runProbe: merges the tip, runs every step, reports red steps and a conflict, and removes the worktree", () => {
  const calls = [];
  const mk = (merge, failName) => (cmd, args, opts = {}) => {
    calls.push([cmd, ...args].join(" "));
    if (cmd === "git" && args[0] === "rev-parse") return { status: 0, stdout: `${args[1].includes("origin") ? "t" : "h"}1234567890\n`, stderr: "" };
    if (cmd === "git" && args[0] === "merge" && args[1] !== "--abort") return { status: merge, stdout: "", stderr: "" };
    if (cmd === "git" && args[0] === "diff") return { status: 0, stdout: fake("js", "other.js") + "\n", stderr: "" };
    if (cmd === "node" && args.some((a) => a.includes("ratchets.mjs")) && failName) return { status: 1, stdout: "10 over its ceiling", stderr: "" };
    return { status: 0, stdout: "", stderr: "" };
  };
  const green = runProbe({ head: "hhh", skipUnits: true, exec: mk(0, false), root: mkTmpDir("probe-") });
  assert.equal(green.state, "passed");
  assert.equal(green.steps.length, 3);
  assert.ok(calls.some((c) => c.startsWith("git worktree remove")), "worktree removed");
  const red = runProbe({ head: "hhh", skipUnits: true, exec: mk(0, true), root: mkTmpDir("probe-") });
  assert.equal(red.state, "failed");
  matches(red.steps[0].tail, /over its ceiling/);
  matches(probeVerdictLine(red), /^= preflip failed - ratchets red on the merge/);
  const conflict = runProbe({ head: "hhh", skipUnits: true, exec: mk(1, false), root: mkTmpDir("probe-") });
  assert.equal(conflict.state, "conflict");
  assert.deepEqual(conflict.conflicts, [fake("js", "other.js")]);
  matches(probeVerdictLine(conflict), /^= preflip conflict/);
});

test("preflip: a step at its own cap with no FAIL line reads timeout, not failed (#5401); a FAIL line keeps it red", () => {
  const capped = { status: null, signal: "SIGTERM", error: Object.assign(new Error("spawnSync node ETIMEDOUT"), { code: "ETIMEDOUT" }) };
  assert.equal(stepTimedOut(capped, "START 1/756 a.test.mjs\nPASS  1/756 a.test.mjs"), true);
  assert.equal(stepTimedOut(capped, "FAIL  3/756 some-suite duration=2s"), false, "a FAIL line before the cap is a real red");
  assert.equal(stepTimedOut({ status: 1, signal: null }, ""), false, "an exit 1 is a red, not a cap");
  const tip = "t1234567890", head = "h1234567890";
  const timeout = { tip, head, state: probeState([{ name: "ratchets", ok: true }, { name: "units", ok: false, timedOut: true, capS: 900 }]),
    steps: [{ name: "ratchets", ok: true }, { name: "units", ok: false, timedOut: true, capS: 900 }] };
  assert.equal(timeout.state, "timeout");
  assert.equal(probeVerdictLine(timeout), "= preflip timeout - units (900 s) hit the probe's cap with no FAIL line on the merge with tip t1234567 (head h1234567); not a verdict on the code, the ready tier runs the full gate");
  const both = [{ name: "ratchets", ok: false }, { name: "units", ok: false, timedOut: true, capS: 900 }];
  assert.equal(probeState(both), "failed", "a real red outranks a cap");
  assert.equal(probeVerdictLine({ tip, head, state: "failed", steps: both }), "= preflip failed - ratchets red on the merge with tip t1234567 (head h1234567); also hit the cap with no FAIL line: units (900 s)");
  assert.equal(probeState([{ name: "ratchets", ok: true }]), "passed");
  const calls = [];
  const exec = (cmd, args) => {
    calls.push(cmd);
    if (cmd === "git" && args[0] === "rev-parse") return { status: 0, stdout: `${args[1].includes("origin") ? "t" : "h"}1234567890\n`, stderr: "" };
    if (cmd === "node" && args.includes("tools/ci/tooling-fast.mjs")) return { ...capped, stdout: "PASS  1/756 a.test.mjs\n", stderr: "" };
    return { status: 0, stdout: "", stderr: "" };
  };
  const r = runProbe({ head: "hhh", exec, root: mkTmpDir("probe-") });
  assert.equal(r.state, "timeout");
  assert.equal(r.ok, false, "a capped step is never a pass");
  assert.equal(r.steps.at(-1).timedOut, true);
  assert.equal(r.steps.at(-1).capS, 900);
});

test("receiptCovers: a green receipt for the same head and deploy tip is reusable", () => {
  const head = "a".repeat(40), tip = "b".repeat(40);
  const ok = { ok: true, state: "passed", head, tip, steps: [] };
  assert.equal(receiptCovers(ok, head, tip), true);
  assert.equal(receiptCovers(ok, head, "c".repeat(40)), false);
  assert.equal(receiptCovers({ ...ok, state: "failed", ok: false }, head, tip), false);
});

test("preflipAdvisory: absent, stale and current receipts are one advisory line each, never an error", () => {
  matches(preflipAdvisory(null, "abc", 7), /^advisory: no pre-flip probe .*--pr 7/);
  matches(preflipAdvisory({ head: "aaaaaaaa11", state: "passed", steps: [], tip: "t" }, "bbbbbbbb22", 7), /not head bbbbbbbb/);
  const cur = preflipAdvisory({ head: "abc", tip: "def", state: "failed", steps: [{ name: "ratchets", ok: false }] }, "abc", 7);
  matches(cur, /^advisory: preflip failed - ratchets red/);
});

// #9173 F13: the default probe runs for minutes; --help and the start line give the background form and the runtime.
test("preflip: bgHint names the expected runtime, the one background task and its wait line", () => {
  const [run, wait] = bgHint({ pr: 42 });
  matches(run, /^expect 5-15 min \(units 452 s on 2026-12-07; caps 23 min\); run it as ONE background task: node tools\/ci\/preflip-probe\.mjs --pr 42 > artifacts\/logs\/preflip-42\.log 2>&1$/);
  assert.equal(wait, "then wait: node tools/ci/wait-for.mjs --background --timeout 30 --log-matches artifacts/logs/preflip-42.log '^= preflip'");
  matches(bgHint({ skipUnits: true })[0], /^expect ~1 min .* --skip-units > artifacts\/logs\/preflip-head\.log/);
});

// #13989 m1 (#13151 B1-R6): push.mjs --open opens or refreshes the branch's draft PR in the same call, 3 lines.
test("push.mjs --open: args, open-pr when no PR, gh-body refresh when one is open", async () => {
  const { parseArgs, openStep } = await import("../../tools/ci/push.mjs");
  assert.deepEqual(parseArgs(["--issue", "12", "--title=T", "--plan", "a;b"]), { tail: 8, dryRun: false, open: true, fwd: { "--issue": "12", "--title": "T", "--plan": "a;b" } });
  assert.deepEqual(parseArgs(["--open"]).fwd, {});
  assert.deepEqual([parseArgs(["--title", "T"]), parseArgs(["--issue", "x"]), parseArgs(["--open", "--goal"])],
    [{ error: "--title needs --open (or --issue <n>)" }, { error: "--issue takes an issue number" }, { error: "--goal takes a value" }]);
  const runs = [];
  const node = (out, status = 0) => (script, args) => { runs.push([script, ...args]); return { status, output: out }; };
  const none = () => ({ json: [] }), open = () => ({ json: [{ number: 41, html_url: "https://github.com/o/r/pull/41" }] });
  let r = openStep({ branch: "claude/x", fwd: { "--issue": "12", "--title": "T", "--goal": "G" }, call: none, node: node("open-pr: opened draft #42: https://github.com/o/r/pull/42\nhttps://github.com/o/r/pull/42") });
  assert.deepEqual(r, { code: 0, lines: ["= pr #42 opened https://github.com/o/r/pull/42", 'next: subscribe_pr_activity #42 and one send_later backstop (steward §Push); node tools/ci/gh-body.mjs --pr 42 --set "next: …"'] });
  assert.deepEqual(runs.pop(), ["tools/ci/open-pr.mjs", "--issue", "12", "--title", "T", "--goal", "G"]);
  r = openStep({ branch: "claude/x", fwd: { "--title": "T" }, call: none, node: node("https://github.com/o/r/pull/43") });
  assert.equal(r.lines[0], "= pr #43 opened https://github.com/o/r/pull/43");
  assert.deepEqual(runs.pop(), ["tools/ci/open-pr.mjs", "--no-issue", "--title", "T"], "no --issue: open-pr --no-issue");
  r = openStep({ branch: "claude/x", fwd: { "--issue": "12" }, call: open, node: node("gh-body: ok") });
  assert.equal(r.lines[0], "= pr #41 refreshed (lease 4h, head: pushed sha) https://github.com/o/r/pull/41");
  assert.equal(r.lines.length, 2);
  assert.deepEqual(runs.pop(), ["tools/ci/gh-body.mjs", "--pr", "41", "--lease", "4h", "--head"]);
  r = openStep({ branch: "claude/x", call: none, node: node("") });
  assert.deepEqual(r, { code: 4, lines: ['= pr failed: no open PR for claude/x; add --title "…" (and --issue <n>, --goal, --plan) to open it'] });
  r = openStep({ branch: "claude/x", fwd: { "--title": "T" }, call: none, node: node("open-pr refused: an older claim", 1) });
  assert.deepEqual([r.code, r.lines], [4, ["open-pr refused: an older claim", "= pr failed: open-pr exit 1"]]);
  r = openStep({ branch: "claude/x", call: () => ({ error: "HTTP 502" }), node: node("") });
  assert.deepEqual([r.code, r.lines], [4, ["= pr failed: listing open PRs for claude/x: HTTP 502"]]);
});
