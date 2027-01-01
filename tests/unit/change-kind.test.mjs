// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
import "../helpers/git-fixture-env.mjs"; // FIRST: fixture git must not see the caller's GIT_* (#1807)
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { changeKind, changedSince, readyBrowserExempt } from "../../tools/ci/change-kind.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { gitIn, initRepo, commitAll } from "../helpers/git-fixture-env.mjs";

test("changeKind classifies docs, css, and code without a pull_request paths filter", () => {
  assert.equal(changeKind([]), "empty");
  assert.equal(changeKind(["docs/TESTING.md", "AGENTS.md"]), "docs");
  assert.equal(changeKind([".claude/skills/x/SKILL.md"]), "docs");
  assert.equal(changeKind(["css/hud.css"]), "css");
  assert.equal(changeKind(["css/hud.css", "README.md"]), "css");
  assert.equal(changeKind(["js/game.js"]), "code");
  assert.equal(changeKind(["css/hud.css", "js/ui/hud.js"]), "code");
});

test("executable agent config under .claude/.cursor/.codex is code, not docs; only Markdown there is prose", () => {
  // Premise: /^\.claude\// once made a hook edit "docs", so docs-only mode
  // skipped bash-guard-hardening / cross-tool-guards / pre-commit-guards — the
  // tests that exec the hook. A selector that cannot place a change selects MORE.
  for (const f of [
    ".claude/hooks/bash-guard.sh", ".claude/hooks/protect-files.py", ".claude/hooks/README.md",
    ".claude/settings.json", ".claude/settings.local.json",
    ".claude/skills/lighting-tuner/scripts/bake.mjs", ".claude/workflows/total-audit.js",
    ".githooks/pre-commit", ".cursor/hooks/shell-guard.sh", ".cursor/hooks.json", ".cursor/mcp.json",
    ".cursor/environment.json", ".codex/hooks/shell-guard.sh", ".codex/hooks.json", ".codex/config.toml",
  ]) assert.equal(changeKind([f]), "code", f);
  assert.equal(changeKind([".claude/hooks/bash-guard.sh", "AGENTS.md"]), "code");
  assert.equal(changeKind([".claude/settings.json", "css/hud.css"]), "code");
  // Prose stays prose.
  for (const f of [".claude/skills/x/SKILL.md", ".claude/memory/MEMORY.md", ".claude/rules/ci-tools.md",
    ".cursor/rules/apex-shared.mdc", ".cursor/BUGBOT.md", "docs/TESTING.md"]) {
    assert.equal(changeKind([f]), "docs", f);
  }
});

test("the ready PR browser exemption covers only prose and named Node reporting tools", () => {
  const reporting = ["docs/TESTING.md", "README.md", "tools/ci/queue-depth.mjs", "tests/unit/ci-watch.test.mjs"];
  assert.ok(readyBrowserExempt(reporting));
  assert.equal(readyBrowserExempt([]), false);
  for (const path of ["tools/ci/run-playwright.mjs", "tools/desktop/stage.mjs", "docs/archive/manual-probes/skid-probe.spec.js",
    "assets/atlases/README.md", "js/ui/hud.js", "package-lock.json", ".github/workflows/ci.yml", "tests/specs/smoke.spec.js"]) {
    assert.equal(readyBrowserExempt([...reporting, path]), false, path);
  }
});

test("a git mv keeps the rename source so a js/ file leaving for docs/ still classifies as code", () => {
  // Premise (ledger M36): --name-only would list only the destination (docs/),
  // and changeKind would answer "docs" — skipping code steps for a moved
  // source file. changedSince must feed both ends so the kind stays "code".
  // Use js/ui/hud.js (already pinned above) — not js/game.js — so this fixture
  // does not raise tree.rawGameReads (source-pin-hygiene).
  const dir = mkTmpDir("apex-change-kind-");
  const g = gitIn(dir);
  const src = "js/ui/hud.js";
  const dst = "docs/TESTING.md";
  try {
    initRepo(dir);
    fs.mkdirSync(path.join(dir, "js/ui"), { recursive: true });
    fs.mkdirSync(path.join(dir, "docs"), { recursive: true });
    // Body long enough for git's rename detector (same shape as changed-files.test).
    fs.writeFileSync(path.join(dir, src), "// body for rename detection\n".repeat(20));
    commitAll(dir, "base");
    g("mv", src, dst);
    g("commit", "-qam", "moved a js/ file into docs/");
    const nameOnly = g("diff", "--name-only", "HEAD~1").split("\n").filter(Boolean);
    assert.deepEqual(nameOnly, [dst], "premise: --name-only loses the source");
    assert.equal(changeKind(nameOnly), "docs", "premise: destination alone looks docs-only");
    const paths = changedSince("HEAD~1", { cwd: dir });
    assert.deepEqual(paths.sort(), [dst, src].sort());
    assert.equal(readyBrowserExempt(paths), false, "a move out of runtime code still needs a browser");
    assert.equal(changeKind(paths), "code", "rename source must keep the diff classified as code");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("the four prose-only owners are named in change-kind and disagree exactly where they mean to (#7408 row 26)", async () => {
  const ck = await import("../../tools/ci/change-kind.mjs");
  const ss = await import("../../tools/ci/select-specs.mjs");
  const pr = await import("../../tools/ci/pages-rearm.mjs");
  assert.equal(ss.DOCS_ONLY, ck.DOCS_ONLY, "select-specs re-exports the change-kind list");
  // pages-rearm keeps pages.yml's filter itself (the workflows sparse-check-out that one file).
  const row = (f) => [ck.isCiDocs(f), ck.isSelectorDocs(f), pr.isProse(f), ck.isDeployProse(f)];
  //                                             ci     select pages  deploy
  assert.deepEqual(row("docs/TESTING.md"),       [true,  true,  true,  true]);
  assert.deepEqual(row("AGENTS.md"),             [true,  true,  true,  true]);
  assert.deepEqual(row(".claude/skills/x/SKILL.md"), [true, true, true, true]);
  assert.deepEqual(row(".claude/skills/x/run.mjs"), [false, true, true, false], "code to CI, prose to the filters");
  assert.deepEqual(row(".codex/config.toml"),    [false, false, true, false], "only pages.yml ignores .codex/");
  assert.deepEqual(row(".claude/hooks/x.md"),    [false, true,  true,  true], "a hook tree is never CI prose");
  assert.deepEqual(row("tools/ci/deploy.mjs"),   [false, false, false, false]);
});

test("#16052: .agents/ JSON configs and hooks are never CI docs, while .agents/ markdown is", async () => {
  const { isCiDocs } = await import("../../tools/ci/change-kind.mjs");
  assert.equal(isCiDocs(".agents/environment.json"), false);
  assert.equal(isCiDocs(".agents/mcp_config.json"), false);
  assert.equal(isCiDocs(".agents/hooks/guard.md"), false);
  assert.equal(isCiDocs(".agents/agents/worker.md"), true);
});
