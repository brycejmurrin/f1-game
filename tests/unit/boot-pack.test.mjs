// tools/ci/boot-pack.mjs (#13524 PR 4): tip, tree, issue + last 5 claims, PR files, pick-tests, skills. Fixture API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { main, pack, render } from "../../tools/ci/boot-pack.mjs";

const has = (text, needle) => String(text).split(needle).length > 1;

const ISSUE = {
  number: 13524, title: "retro: harness", state: "open",
  labels: [{ name: "claimed" }], user: { login: "brycejmurrin" },
  created_at: "2026-12-18T08:34:00Z",
  body: "Fix tools/ci/boot-pack.mjs and pick-tests --changed.",
};
const COMMENTS = [
  { user: { login: "brycejmurrin" }, created_at: "2026-12-18T08:40:00Z", html_url: "https://example.test/1", issue_url: "https://api.github.com/repos/o/r/issues/13524", body: "claims #13524 — cursor:one (PR1)" },
  { user: { login: "someone" }, created_at: "2026-12-18T08:41:00Z", html_url: "https://example.test/2", issue_url: "https://api.github.com/repos/o/r/issues/13524", body: "not a claim" },
  { user: { login: "brycejmurrin" }, created_at: "2026-12-18T08:48:00Z", html_url: "https://example.test/3", issue_url: "https://api.github.com/repos/o/r/issues/13524", body: "claims #13524 — cursor:bc-e10e6407-3d70-5c80-8356-ac4075e4daef (PR4)" },
];

function request(p) {
  if (p === "issues/13524") return { json: ISSUE };
  if (p.startsWith("issues/13524/comments")) return { json: COMMENTS };
  if (p.startsWith("issues/13524/timeline")) return { json: [] };
  if (p === "pulls/9") return { json: { number: 9, title: "boot pack", state: "open", draft: true, mergeable_state: "clean", labels: [{ name: "lane:cursor" }], head: { sha: "a".repeat(40), ref: "cursor/x" } } };
  if (p.startsWith("pulls/9/files")) return { json: [{ filename: "tools/ci/boot-pack.mjs", status: "added", additions: 10, deletions: 0 }] };
  return { error: "HTTP 404" };
}

const status = () => ({ branch: "cursor/x", ahead: 1, behind: 0, dirty: [] });
const pick = () => ({ reason: "matched", files: ["tools/ci/boot-pack.mjs"], groups: ["tooling-fast"] });

test("pack gathers issue, last claim comments, pick-tests preview and skill hints", () => {
  const doc = pack({ issue: "13524", pr: "9", request, status, pick, fetch: false });
  assert.equal(doc.error, undefined);
  assert.equal(doc.issue.number, 13524);
  assert.equal(doc.claims.length, 2);
  assert.equal(doc.claims.at(-1).body.slice(-4), "PR4)");
  assert.equal(doc.pr.files[0].file, "tools/ci/boot-pack.mjs");
  assert.deepEqual(doc.pickTests.groups, ["tooling-fast"]);
  assert.equal(doc.skills.filter((s) => s.split("check-changes").length > 1).length, 1);
  assert.equal(doc.rules.filter((r) => r === ".cursor/rules/ci-tools.mdc").length, 1);
  assert.equal(doc.reminder.refs, "Refs #13524");
  const text = render(doc);
  assert.equal(has(text, "tip:"), true);
  assert.equal(has(text, "ahead 1 / behind 0"), true);
  assert.equal(has(text, "working tree: clean"), true);
  assert.equal(has(text, "OWNED:"), true);
});

test("main --json prints the pack; missing --issue is usage; unknown flag names a hint", () => {
  const out = [];
  assert.equal(main(["--help"], { log: (l) => out.push(l) }), 0);
  const help = out.join("\n");
  assert.equal(has(help, "--issue"), true);
  assert.equal(has(help, "json keys:"), true);
  const err = [];
  assert.equal(main([], { err: (l) => err.push(l) }), 2);
  const bad = [];
  assert.equal(main(["--issue", "13524", "--jir"], { err: (l) => bad.push(l) }), 2);
  assert.equal(has(bad.join("\n"), "unknown argument --jir"), true);
});
