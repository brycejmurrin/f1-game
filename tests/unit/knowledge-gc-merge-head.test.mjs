// knowledge-gc-merge-head — a note's git date is readable mid-merge (#8151).
// The pre-commit guard of a sync merge runs before the merge commit exists: HEAD is still the PR's pre-merge head.
// An undated note the merged-in side added had no HEAD commit, so dateOf() fell to 1970 and knowledge-retention
// called it stale, blocking every sync of a branch older than the note. noteGitDates() also walks MERGE_HEAD.
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { initRepo } from "../helpers/git-fixture-env.mjs";
import { noteGitDates } from "../../tools/docs/knowledge-gc.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
// The tip's note commit is dated through the process env (gitIn inherits it), then the env is restored.
const datedCommit = (g, date, ...a) => {
  const keep = [process.env.GIT_COMMITTER_DATE, process.env.GIT_AUTHOR_DATE];
  process.env.GIT_COMMITTER_DATE = process.env.GIT_AUTHOR_DATE = date;
  try { return g("commit", ...a); } finally {
    if (keep[0] === undefined) delete process.env.GIT_COMMITTER_DATE; else process.env.GIT_COMMITTER_DATE = keep[0];
    if (keep[1] === undefined) delete process.env.GIT_AUTHOR_DATE; else process.env.GIT_AUTHOR_DATE = keep[1];
  }
};
const OLD = path.posix.join("docs", "notes", "OLD-NOTE.md");
const NEW = path.posix.join("docs", "notes", "UNDATED-REPORT.md");
const write = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };

test("noteGitDates: an undated note the merged-in side added is dated from MERGE_HEAD before the merge commit exists", () => {
  const dir = (fs.mkdirSync(path.join(ROOT, "artifacts"), { recursive: true }), fs.mkdtempSync(path.join(ROOT, "artifacts", "kgc-merge-")));
  try {
    const git = initRepo(dir, { branch: "pr" });
    write(dir, OLD, "# old\n");
    git("add", "-A"); git("commit", "-q", "-m", "base");
    git("checkout", "-q", "-b", "tip");
    write(dir, NEW, "# new on the tip\n");
    git("add", "-A"); datedCommit(git, "2026-12-01T12:00:00Z", "-q", "-m", "tip adds a note");
    git("checkout", "-q", "pr");
    write(dir, "src.txt", "pr work\n");
    git("add", "-A"); git("commit", "-q", "-m", "pr work");
    git("merge", "-q", "--no-ff", "--no-commit", "tip");

    const dates = noteGitDates(dir);
    assert.equal(dates.get(NEW), "2026-12-01", "mid-merge: the merged-in note has its commit date, not none (dateOf's 1970 fallback)");
    assert.ok(dates.has(OLD), "HEAD's own notes are still dated");

    git("merge", "--abort");
    assert.equal(noteGitDates(dir).has(NEW), false, "no merge in progress: HEAD's history only, as before");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
