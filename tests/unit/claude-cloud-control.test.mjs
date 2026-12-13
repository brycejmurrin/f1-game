// A signed-out profile is profile_auth_required, not cloud_control_error (#11518 m1): the exit is checked before the parse.
import "../helpers/git-fixture-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { controlClaudeCloud } from "../../tools/mcp/apex-claude-cloud-control.mjs";
import { mkOutsideTemp } from "../helpers/apex-tools-mcp.mjs";
import { initRepo } from "../helpers/git-fixture-env.mjs";

function fixture(t) {
  const base = mkOutsideTemp("claude-cloud-auth-");
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, "checkout");
  fs.mkdirSync(root);
  initRepo(root)("remote", "add", "origin", "https://github.com/brycejmurrin/f1-game.git");
  const profile = path.join(base, "profile");
  fs.mkdirSync(profile, { mode: 0o700 });
  const env = { APEX_CLAUDE_CLOUD_PROFILE_DIR: profile, APEX_CLAUDE_CLOUD_ALLOWED_SESSIONS: "cse_adopted" };
  return { root, env };
}

const followup = { operation: "followup", sessionId: "cse_adopted", prompt: "fixture" };

for (const [label, auth] of [
  ["a non-zero exit with plain text", { exit: 1, stdout: "Not logged in. Run claude auth login.\n" }],
  ["a non-zero exit with empty output", { exit: 1, stdout: "" }],
  ["a zero exit with non-JSON output", { exit: 0, stdout: "Logged out\n" }],
]) {
  test(`auth status with ${label} is profile_auth_required`, async (t) => {
    const { root, env } = fixture(t);
    const calls = [];
    const result = await controlClaudeCloud(followup, { root, env, run: async (argv) => {
      calls.push(argv);
      return argv[0] === "auth" ? auth : { exit: 0, stdout: "{}" };
    } });
    assert.equal(result.ok, false);
    assert.equal(result.error, "profile_auth_required");
    assert.deepEqual(calls, [["auth", "status", "--json"]], "nothing is submitted without a signed-in profile");
  });
}

test("a signed-in claude.ai profile still reaches submission", async (t) => {
  const { root, env } = fixture(t);
  const result = await controlClaudeCloud(followup, { root, env, run: async (argv) => argv[0] === "auth"
    ? { exit: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai" }) }
    : { exit: 0, stdout: JSON.stringify({ ok: true, session_id: "cse_adopted" }) } });
  assert.equal(result.ok, true);
  assert.equal(result.delivery, "queued");
});
