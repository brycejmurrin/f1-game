// prune-branches — the deletion rule behind .github/workflows/prune-branches.yml.
// A branch is pruned only when it is MERGED (an ancestor of the deploy branch,
// or exactly a merged PR's head), no open PR has it as its head, and it is
// quiet for min-age days; claude/claims/* markers go on age alone (a day); the
// deploy branch, the default branch, gh-pages and --keep matches never go.
// Pure: git and the clock come in as fixtures. The workflow is pinned to
// dispatch-only and dry-run by default, so nothing deletes on a push.
// Importing the module runs nothing (argv-guarded). Under a second.
import "../helpers/git-fixture-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { selectPrunable, applyPreset, PRESETS, parseRefs, parseHeads, archiveRefs, migrateTagRefs, landedRefs, archiveFallback, DEPLOY } from "../../tools/ci/prune-branches.mjs";
import { LEDGER_BRANCH } from "../../tools/ci/codex-admission.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { ROOT } from "../helpers/root.mjs";

const NOW = 1_800_000_000, DAY = 86400;
const b = (name, ageDays, sha = name) => ({ name, sha, time: NOW - ageDays * DAY });
const merged = new Set(["m-old", "m-new", "m-pr", DEPLOY, "main", "gh-pages", "keep-me"]);
const isMerged = (sha) => merged.has(sha);

test("only merged, quiet branches with no open PR are pruned; everything else says why it stayed", () => {
  const branches = [b("m-old", 30), b("m-new", 1), b("m-pr", 30), b("unmerged", 30), b(DEPLOY, 30), b("main", 30),
    b("gh-pages", 30), b("keep-me", 30)];
  const { prune, kept } = selectPrunable(branches, {
    defaultBranch: "main", openHeads: new Set(["m-pr"]), keep: /^keep-/, minAgeDays: 7, now: NOW, isMerged,
  });
  assert.deepEqual(prune, ["m-old"]);
  assert.deepEqual(Object.fromEntries(kept.map((k) => [k.name, k.why])), {
    "m-new": "recent", "m-pr": "open PR", unmerged: "not merged", [DEPLOY]: "deploy branch", main: "default branch",
    "gh-pages": "protected name", "keep-me": "--keep",
  });
});

test("the Codex admission ledger stays, also under an opt-in no-history prune", () => {
  const { prune, kept } = selectPrunable([b(LEDGER_BRANCH, 90), b("orphan", 90)], { minAgeDays: 1, now: NOW, isMerged: () => false,
    verdicts: new Map([[LEDGER_BRANCH, "no-history"], ["orphan", "no-history"]]), allow: new Set(["absorbed", "no-history"]) });
  assert.deepEqual(prune, ["orphan"]);
  assert.deepEqual(kept, [{ name: LEDGER_BRANCH, why: "protected name" }]);
});

test("a squash-merged branch goes only while its tip IS the merged PR's head", () => {
  const heads = parseHeads("sq\tS1\nsq-pushed-after\tP1\n\nbad-line\n");
  const { prune, kept } = selectPrunable([b("sq", 30, "S1"), b("sq-pushed-after", 30, "P2"), b("other", 30, "S1")],
    { now: NOW, isMerged: () => false, mergedHeads: heads });
  assert.deepEqual(prune, ["sq"]);
  assert.deepEqual(kept.map((k) => k.why), ["not merged", "not merged"], "a later push, or the same sha under another name, is not proof");
});

test("claims markers are pruned on age alone, a day at least, and an open PR still wins", () => {
  const { prune, kept } = selectPrunable([b("claude/claims/old", 2), b("claude/claims/live", 0.5), b("claude/claims/pr", 9)],
    { now: NOW, minAgeDays: 0, isMerged: () => false, openHeads: new Set(["claude/claims/pr"]) });
  assert.deepEqual(prune, ["claude/claims/old"]);
  assert.deepEqual(kept.map((k) => k.why), ["live claim", "open PR"]);
});

test("an ABSORBED verdict prunes; a judgement verdict only when opted in, and the reason is kept", () => {
  const branches = [b("abs", 30), b("sup", 30), b("closed", 30), b("work", 30)];
  const verdicts = new Map([["abs", "absorbed"], ["sup", "superseded"], ["closed", "pr-closed"], ["work", "unmerged"]]);
  const plain = selectPrunable(branches, { now: NOW, isMerged: () => false, verdicts });
  assert.deepEqual(plain.prune, ["abs"]);
  assert.equal(plain.reasons.get("abs"), "absorbed");
  assert.deepEqual(plain.kept.map((k) => [k.name, k.why]), [["sup", "superseded"], ["closed", "pr-closed"], ["work", "unmerged"]]);
  const opted = selectPrunable(branches, { now: NOW, isMerged: () => false, verdicts, allow: new Set(["absorbed", "superseded"]) });
  assert.deepEqual(opted.prune, ["abs", "sup"]);
});

test("a lossy prune is archived to refs/archive (outside any clone) first; merged, absorbed and expired claims are not", () => {
  const reasons = new Map([["m", "merged"], ["a", "absorbed"], ["claude/claims/c", "expired claim"], ["u", "unmerged"], ["n", "no-history"]]);
  assert.deepEqual(archiveRefs([...reasons.keys()], reasons, (n) => "sha-" + n),
    ["sha-u:refs/archive/u", "sha-n:refs/archive/n"]);
});

test("the first run's archive TAGS move to refs/archive, and nothing else is touched", () => {
  const got = migrateTagRefs("s1 refs/tags/archive/cursor/x-1\ns2 refs/tags/v1.0\n\ns3 refs/tags/archive/zz\n");
  assert.deepEqual(got, { push: ["s1:refs/archive/cursor/x-1", "s3:refs/archive/zz"], tags: ["refs/tags/archive/cursor/x-1", "refs/tags/archive/zz"] });
});

test("push results are read per ref: a refused ref falls back to a tag, the rest count as landed", () => {
  // Run 37086262369: GitHub refused 71 of 81 refs/archive pushes (commits that
  // touch .github/workflows/ need a `workflows` permission the Actions token
  // lacks) and landed 10 in the same batch.
  const out = "To https://github.com/o/r\n*\taaa:refs/archive/ok\t[new reference]\n" +
    "!\tbbb:refs/archive/wf\t[remote rejected] (refusing to allow a GitHub App to create or update workflow)\n" +
    "-\t:refs/tags/archive/ok\t[deleted]\nDone\n";
  const landed = landedRefs(out);
  assert.deepEqual([...landed].sort(), ["refs/archive/ok", "refs/tags/archive/ok"]);
  assert.deepEqual(archiveFallback(["aaa:refs/archive/ok", "bbb:refs/archive/wf"], landed), ["bbb:refs/tags/archive/wf"]);
  assert.deepEqual([...landedRefs("")], []);
});

test("the claims board is never pruned, however old or unmerged", () => {
  const { prune, kept } = selectPrunable([b("claude/claims-board", 30)], { now: NOW, isMerged: () => true });
  assert.deepEqual(prune, []);
  assert.equal(kept[0].why, "protected name");
});

test("the phone-shots orphan branch (issue screenshots, #5246) is never pruned", () => {
  const { prune, kept } = selectPrunable([b("phone-shots", 30)], { now: NOW, isMerged: () => true });
  assert.deepEqual(prune, []);
  assert.equal(kept[0].why, "protected name");
});

test("--also refuses a verdict that is not a judgement call (merged/active)", async () => {
  const { main } = await import("../../tools/ci/prune-branches.mjs");
  const err = console.error; let said = "";
  console.error = (m) => { said += m; };
  try { assert.equal(main(["--also", "active"]), 2); } finally { console.error = err; }
  assert.match(said, /--also takes/);
});

test("a branch with no readable commit time is kept, never read as old", () => {
  const { prune, kept } = selectPrunable([{ name: "m-old", sha: "m-old", time: NaN }], { now: NOW, isMerged });
  assert.deepEqual(prune, []);
  assert.equal(kept[0].why, "recent");
});

test("parseRefs reads for-each-ref lines and drops origin/HEAD", () => {
  const text = `refs/remotes/origin/HEAD\taaa\t1\nrefs/remotes/origin/claude/x\tbbb\t${NOW}\n\nrefs/remotes/origin/cursor/y-1\tccc\t5\n`;
  assert.deepEqual(parseRefs(text), [{ name: "claude/x", sha: "bbb", time: NOW }, { name: "cursor/y-1", sha: "ccc", time: 5 }]);
});

test("--apply without the open-PR list refuses (an unknown PR set is not an empty one)", async () => {
  const { main } = await import("../../tools/ci/prune-branches.mjs");
  const err = console.error; let said = "";
  console.error = (m) => { said += m; };
  try { assert.equal(main(["--apply"]), 2); } finally { console.error = err; }
  assert.match(said, /--prs or --open-heads/);
});

test("the workflow is dispatch-only, dry-run by default, and passes --apply only when ticked", () => {
  const yml = fs.readFileSync(path.join(ROOT, ".github/workflows/prune-branches.yml"), "utf8");
  const on = yml.slice(yml.indexOf("\non:"), yml.indexOf("\npermissions:"));
  assert.match(on, /workflow_dispatch:/);
  assert.doesNotMatch(on, /\n  (push|pull_request|schedule):/, "nothing may delete branches on its own");
  assert.match(on, /apply:[\s\S]*?default: false/);
  assert.match(yml, /if \[ "\$APPLY" = "true" \]; then args\+=\(--apply\); fi/);
  assert.match(yml, /--prs "\$RUNNER_TEMP\/prs.json" --runs "\$RUNNER_TEMP\/runs.json"/);
  assert.match(yml, /--state all [^\n]*headRefName,headRefOid,baseRefName/);
  assert.match(yml, /--quiet-hours "\$\{QUIET:-48\}"/, "the audit surveys no-PR branches quiet for 48 h");
  assert.match(on, /quiet_hours:[\s\S]*?default: "48"/);
  assert.match(yml, /if \[ -n "\$ALSO" \]; then args\+=\(--also "\$ALSO"\); fi/);
  assert.match(on, /also:[\s\S]*?default: ""/, "no verdict beyond merged/absorbed is deleted unless a person names it");
  assert.match(yml, /contents: write/);
  assert.match(yml, /fetch-depth: 0/);
});

test("apply checks each audited tip and accepts merge evidence only for the requested base", (t) => {
  const artifacts = path.join(ROOT, "artifacts");
  fs.mkdirSync(artifacts, { recursive: true });
  const dir = fs.mkdtempSync(path.join(artifacts, "prune-refs-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const remote = path.join(dir, "remote.git");
  const work = path.join(dir, "work");
  fs.mkdirSync(work);
  const git = (...args) => execFileSync("git", args, { cwd: work, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { ...cleanEnv(), GIT_AUTHOR_NAME: "fixture", GIT_COMMITTER_NAME: "fixture", GIT_AUTHOR_EMAIL: "t@example.org", GIT_COMMITTER_EMAIL: "t@example.org" } }).trim();
  git("init", "--bare", remote);
  git("init", "-b", "deploy");
  git("remote", "add", "origin", remote);
  git("commit", "--allow-empty", "-m", "initial deploy");
  git("push", "origin", "HEAD:refs/heads/deploy", "HEAD:refs/heads/advanced", "HEAD:refs/heads/unchanged");
  fs.writeFileSync(path.join(work, "feature"), "work");
  git("add", "feature");
  git("commit", "-m", "feature");
  const feature = git("rev-parse", "HEAD");
  git("push", "origin", ...["integration-pr", "deploy-pr", "unknown-base", "open-pr"].map((b) => "HEAD:refs/heads/" + b));
  git("reset", "--soft", "HEAD~");
  git("commit", "-m", "squashed feature");
  git("push", "origin", "HEAD:refs/heads/deploy");
  // Another writer updates the server without refreshing the auditor's origin/advanced.
  const auditedTip = git("rev-parse", "refs/remotes/origin/advanced");
  git("--git-dir", remote, "update-ref", "refs/heads/advanced", feature, auditedTip);
  assert.equal(git("rev-parse", "refs/remotes/origin/advanced"), auditedTip);
  const merged = { state: "MERGED", mergedAt: "2026-01-01T00:00:00Z", headRefOid: feature };
  const prs = [
    { ...merged, number: 1, headRefName: "integration-pr", baseRefName: "integration" },
    { ...merged, number: 2, headRefName: "deploy-pr", baseRefName: "deploy" },
    { ...merged, number: 3, headRefName: "unknown-base" },
    { number: 4, headRefName: "open-pr", baseRefName: "integration", state: "OPEN", headRefOid: feature },
  ];
  fs.writeFileSync(path.join(work, "prs.json"), JSON.stringify(prs));
  const result = spawnSync(process.execPath, [path.join(ROOT, "tools/ci/prune-branches.mjs"), "--apply", "--no-audit",
    "--prs", "prs.json", "--min-age-days", "0", "--base", "deploy"], { cwd: work, encoding: "utf8" });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /= prune deleted 2 failed 1/);
  for (const name of ["advanced", "integration-pr", "unknown-base", "open-pr"])
    assert.equal(git("--git-dir", remote, "rev-parse", "refs/heads/" + name), feature, name);
  assert.equal(git("ls-remote", remote, "refs/heads/unchanged", "refs/heads/deploy-pr"), "");
});

// #13992 (#13186 M8): --preset fleet narrows the same lossy sweep to fleet-claims/* and handover/* heads.
test("--preset fleet: only fleet-claims/* and handover/*, the cursor preset's verdicts and age", () => {
  const argv = applyPreset(["--preset", "fleet"]);
  const at = (f) => argv[argv.indexOf(f) + 1];
  assert.equal(at("--also"), PRESETS.cursor["--also"]);
  assert.equal(at("--min-age-days"), "7");
  const only = new RegExp(at("--only"));
  assert.deepEqual(["fleet-claims/13001", "handover/orch-1", "cursor/x", "claude/handover/y", "fleet-claimsx/1"].filter((n) => only.test(n)),
    ["fleet-claims/13001", "handover/orch-1"]);
  const verdicts = new Map([["fleet-claims/old", "unmerged"], ["handover/old", "pr-closed"], ["handover/young", "unmerged"]]);
  const { prune } = selectPrunable([b("fleet-claims/old", 20), b("handover/old", 9), b("handover/young", 2), b("cursor/old", 20)], {
    only, minAgeDays: 7, now: NOW, isMerged, verdicts, allow: new Set(["absorbed", ...at("--also").split(",")]),
  });
  assert.deepEqual(prune, ["fleet-claims/old", "handover/old"]);
});

// R10 E10 (#13426): the weekly cursor/* sweep. --preset cursor narrows to cursor/*, opts the lossy verdicts in
// (archived first by archiveRefs) and waits 7 days; an explicit flag wins over the preset.
test("--preset cursor: only cursor/*, pr-closed/unmerged/superseded opted in, min-age 7d, archive first", () => {
  const argv = applyPreset(["--preset", "cursor", "--prs", "p.json"]);
  const at = (f) => argv[argv.indexOf(f) + 1];
  assert.equal(at("--only"), "^cursor/");
  assert.equal(at("--also"), "pr-closed,unmerged,superseded");
  assert.equal(at("--min-age-days"), "7");
  assert.equal(argv.filter((a) => a === "--preset").length, 0, "the preset flag is consumed");
  const own = applyPreset(["--preset", "cursor", "--min-age-days", "14"]);
  assert.equal(own.filter((a) => a === "--min-age-days").length, 1);
  assert.equal(own[own.indexOf("--min-age-days") + 1], "14", "an explicit flag beats the preset");
  assert.equal(applyPreset(["--preset", "nope"]), null);
  assert.deepEqual(applyPreset(["--apply"]), ["--apply"]);
  assert.deepEqual(Object.keys(PRESETS), ["cursor", "fleet"]);

  const p = PRESETS.cursor;
  const verdicts = new Map([["cursor/closed-a", "pr-closed"], ["cursor/stale-b", "unmerged"], ["cursor/dup-c", "superseded"],
    ["cursor/young", "unmerged"], ["claude/closed", "pr-closed"], ["cursor/post", "post-merge"]]);
  const branches = [b("cursor/closed-a", 10), b("cursor/stale-b", 30), b("cursor/dup-c", 8), b("cursor/young", 3),
    b("cursor/open", 30), b("claude/closed", 30), b("cursor/post", 30), b("m-old", 30)];
  const { prune, kept, reasons } = selectPrunable(branches, {
    only: new RegExp(p["--only"]), minAgeDays: Number(p["--min-age-days"]), now: NOW, isMerged,
    openHeads: new Set(["cursor/open"]), verdicts, allow: new Set(["absorbed", ...p["--also"].split(",")]),
  });
  assert.deepEqual(prune, ["cursor/closed-a", "cursor/dup-c", "cursor/stale-b"]);
  assert.deepEqual(Object.fromEntries(kept.map((k) => [k.name, k.why])), {
    "cursor/young": "recent", "cursor/open": "open PR", "claude/closed": "--only", "cursor/post": "post-merge", "m-old": "--only",
  });
  // none of the three is lossless, so every one is archived before its delete
  assert.deepEqual(archiveRefs(prune, reasons, (n) => "sha-" + n), prune.map((n) => `sha-${n}:refs/archive/${n}`));
});

test("the workflow's keep lookahead spells --only ^cursor/ (the weekly dispatch's inputs)", () => {
  const keep = /^(?!cursor\/)/;
  const names = ["claude/x", "codex/y", "main", "cursorx/z", "cursor/abc-123"];
  assert.deepEqual(names.map((n) => keep.test(n)), [true, true, true, true, false]);
});
