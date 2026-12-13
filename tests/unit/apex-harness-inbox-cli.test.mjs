// apex-harness-inbox-cli.test.mjs — the inbox names the binary that is missing (#11532 m3).
// The inbox reads through readHarnessGithub, whose curl fallback tags its ENOENT `missing: "curl"`
// (#11518): a host with neither gh nor curl must not be told only to install the GitHub CLI.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readHarnessInbox } from "../../tools/mcp/apex-harness-inbox.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const origin = async () => "brycejmurrin/f1-game";

test("an inbox read on a PATH with neither gh nor curl is cli_unavailable naming both", async (t) => {
  const priorPath = process.env.PATH;
  process.env.PATH = mkTmpDir("inbox-no-cli-");
  t.after(() => {
    if (priorPath === undefined) delete process.env.PATH;
    else process.env.PATH = priorPath;
  });
  const result = await readHarnessInbox({ recipient: "codex" }, { origin });
  assert.equal(result.ok, false);
  assert.equal(result.error, "cli_unavailable");
  assert.equal(result.message, "Neither the GitHub CLI nor curl is on the MCP host. Install either one.");
});
