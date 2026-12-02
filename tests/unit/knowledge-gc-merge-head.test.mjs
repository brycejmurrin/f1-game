// knowledge-gc-merge-head — a note's git date is readable mid-merge (#8151).
// The pre-commit guard of a sync merge runs before the merge commit exists: HEAD is still the PR's pre-merge head.
// An undated note the merged-in side added had no HEAD commit, so dateOf() fell to 1970 and knowledge-retention
// called it stale, blocking every sync of a branch older than the note. noteGitDates() also walks MERGE_HEAD.
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stripGitLocalEnv } from "../helpers/git-fixture-env.mjs";
import { noteGitDates } from "../../tools/docs/knowledge-gc.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ENV = { ...stripGitLocalEnv(process.env), GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const git = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: ENV }).trim();
const gitAt = (date, cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...ENV, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } }).trim();
const OLD = path.posix.join("docs", "notes", "OLD-NOTE.md");
const NEW = path.posix.join("docs", "notes", "UNDATED-REPORT.md");
const write = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };

test("noteGitDates: an undated note the merged-in side added is dated from MERGE_HEAD before the merge commit exists", () => {
  const dir = (fs.mkdirSync(path.join(ROOT, "artifacts"), { recursive: true }), fs.mkdtempSync(path.join(ROOT, "artifacts", "kgc-merge-")));
  try {
    git(dir, "init", "-q", "-b", "pr");
    write(dir, OLD, "# old\n");
    git(dir, "add", "-A"); git(dir, "commit", "-q", "-m", "base");
    git(dir, "checkout", "-q", "-b", "tip");
    write(dir, NEW, "# new on the tip\n");
    git(dir, "add", "-A"); gitAt("2026-12-01T12:00:00Z", dir, "commit", "-q", "-m", "tip adds a note");
    git(dir, "checkout", "-q", "pr");
    write(dir, "src.txt", "pr work\n");
    git(dir, "add", "-A"); git(dir, "commit", "-q", "-m", "pr work");
    git(dir, "merge", "-q", "--no-ff", "--no-commit", "tip");

    const dates = noteGitDates(dir);
    assert.equal(dates.get(NEW), "2026-12-01", "mid-merge: the merged-in note has its commit date, not none (dateOf's 1970 fallback)");
    assert.ok(dates.has(OLD), "HEAD's own notes are still dated");

    git(dir, "merge", "--abort");
    assert.equal(noteGitDates(dir).has(NEW), false, "no merge in progress: HEAD's history only, as before");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
