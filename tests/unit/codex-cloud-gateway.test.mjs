import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const TOOL = "tools/env/codex-cloud-gateway.py";
const ID = "6b277325-7010-83e8-a18c-bfc9e4f7f0f0";
const ENV = "38513877-5eca-419a-81da-62ff971ca45a~asenvcfg_fixture";
const URL = "https://chatgpt.com/local/" + ID;
const PIN = "SHA256:" + "a".repeat(43);
const KEY_MARK = "FAKEKEYVALUE0123456789";
const TOKEN = "fakeGatewayFixtureToken0123456";

function rig(t) {
  const dir = mkTmpDir("codex-cloud-gateway-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (name, source, mode = 0o600) => {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, source, { mode });
    return file;
  };
  const log = put("calls", "");
  put("ssh-keygen", `#!/usr/bin/env python3
import os, pathlib, sys
assert "APEX_SSH_PRIVATE_KEY" not in os.environ
if "-y" in sys.argv:
    key = pathlib.Path(sys.argv[-1])
    assert key.stat().st_mode & 0o777 == 0o600
    assert os.environ["MOCK_KEY_MARK"] in key.read_text()
else:
    print("256", os.environ["MOCK_PIN"], "host (ED25519)")
`, 0o755);
  put("ssh", `#!/usr/bin/env python3
import json, os, pathlib, shlex, subprocess, sys
assert "APEX_SSH_PRIVATE_KEY" not in os.environ
args = sys.argv[1:]
with open(os.environ["MOCK_LOG"], "a") as log:
    log.write(json.dumps(args) + "\\n")
if "StrictHostKeyChecking=accept-new" in args:
    keyfile = next(x.split("=", 1)[1] for x in args if x.startswith("UserKnownHostsFile="))
    pathlib.Path(keyfile).write_text("fixture host key")
    sys.exit(1)
assert "StrictHostKeyChecking=yes" in args
shell, login, command = shlex.split(args[-1])
assert (shell, login) == ("bash", "-lc")
# The local executor's login startup injects Cloud bindings. It isn't the SSH peer.
sys.exit(subprocess.run(["bash", "-c", command]).returncode)
`, 0o755);
  const codex = put("codex", `#!/usr/bin/env python3
import json, os, sys, time
assert "APEX_SSH_PRIVATE_KEY" not in os.environ
token = os.environ["MOCK_TOKEN"]
identity = os.environ["MOCK_ID"]
if sys.argv[1:3] == ["app-server", "--stdio"]:
    for line in sys.stdin:
        req = json.loads(line)
        if "id" in req:
            response = {"authToken": token} if req["method"] == "getAuthStatus" else {}
            print(json.dumps({"id": req["id"], "result": response}), flush=True)
    sys.exit(0)
print(token, file=sys.stderr, flush=True)
if os.environ.get("MOCK_TURN_FAILURE"):
    sys.exit(7)
assert "--cloud" in sys.argv and "--skip-git-repo-check" in sys.argv and "--json" in sys.argv
if "resume" in sys.argv:
    assert sys.argv[sys.argv.index("resume") + 1] == identity
else:
    assert sys.argv[sys.argv.index("--env") + 1] == os.environ["MOCK_ENV"]
assert sys.argv[-1] == os.environ["MOCK_PROMPT"]
for event in [{"type": "thread.started", "thread_id": identity}, {"type": "turn.started"}]:
    print(json.dumps(event), flush=True)
if os.environ.get("MOCK_SLOW"):
    time.sleep(2)
print(json.dumps({"type":"item.completed", "item":{"type":"agent_message", "text":"OK Bearer " + token}}))
`, 0o755);
  put("websockets/__init__.py", "");
  put("websockets/asyncio/__init__.py", "");
  put("websockets/asyncio/client.py", `
import json, os
class connect:
    def __init__(self, endpoint, **kwargs):
        assert endpoint == "wss://codex-cloud-backend.chatgpt.com/"
        assert "openai-bearer." + os.environ["MOCK_TOKEN"] in kwargs["subprotocols"]
    async def open(self): return self
    def __await__(self): return self.open().__await__()
    async def send(self, raw): self.req = json.loads(raw)
    async def close(self): pass
    async def recv(self):
        req = self.req
        identity = os.environ["MOCK_ID"]
        row = {"id": identity, "name": "Hunter", "status": {"type": "idle"},
               "environments": [{"configId": os.environ["MOCK_ENV"]}], "updatedAt": 42,
               "secret": os.environ["MOCK_TOKEN"]}
        if req["method"] == "thread/list":
            assert req["params"]["archived"] is False
            if req["params"].get("cursor") == "page2":
                out = {"data": [row], "nextCursor": None}
            else:
                out = {"data": [{**row, "environments": []}], "nextCursor": "page2"}
        elif req["method"] == "thread/read":
            assert req["params"] == {"threadId": identity, "includeTurns": False}
            out = {"thread": row}
        else:
            assert req["method"] == "initialize"
            out = {}
        return json.dumps({"id": req["id"], "result": out})
`);
  const env = cleanEnv({
    PATH: dir + ":" + process.env.PATH,
    PYTHONPATH: dir,
    APEX_GATEWAY_HOST: "100.64.0.10",
    APEX_SSH_USER: "ubuntu",
    APEX_GATEWAY_ED25519_SHA256: PIN,
    APEX_SSH_PRIVATE_KEY: ["-----BEGIN OPENSSH PRIVATE KEY-----", KEY_MARK, "-----END OPENSSH PRIVATE KEY-----"].join("\n"),
    APEX_GATEWAY_CODEX_BIN: codex,
    APEX_CODEX_CLOUD_ENV_ID: ENV,
    MOCK_LOG: log,
    MOCK_PIN: PIN,
    MOCK_KEY_MARK: KEY_MARK,
    MOCK_TOKEN: TOKEN,
    MOCK_ID: ID,
    MOCK_ENV: ENV,
    MOCK_PROMPT: "Line one\nquote ' and $(command) stay literal",
  });
  return {
    env,
    put,
    calls: () => fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)),
    run: (args, options = {}) => {
      const r = spawnSync("python3", [TOOL, ...args], { input: "", encoding: "utf8", ...options, env: { ...env, ...options.env } });
      assert.ifError(r.error);
      return r;
    },
  };
}

test("validates selectors and prompts without connecting", (t) => {
  const r = rig(t);
  for (const [args, diagnostic, env] of [
    [["exec", "--env", "ccarenv_example", "--dry-run"], "codex-cloud-gateway.py exec: error: argument --env: a ccarenv_ runtime ID cannot select a saved Cloud environment"],
    [["exec", "--dry-run"], "codex-cloud-gateway.py: error: exec requires --env or APEX_CODEX_CLOUD_ENV_ID", { APEX_CODEX_CLOUD_ENV_ID: "" }],
    [["resume", "legacy_task"], "codex-cloud-gateway.py resume: error: argument thread_id: expected a Cloud thread UUID"],
    [["list", "--limit", "0"], "codex-cloud-gateway.py: error: --limit must be positive"],
    [["exec", "--prompt", "a", "--prompt-file", "b"], "codex-cloud-gateway.py exec: error: argument --prompt-file: not allowed with argument --prompt"],
    [["exec"], "codex-cloud-gateway: provide a non-empty prompt via --prompt, --prompt-file or stdin"],
  ]) {
    const result = r.run(args, { env });
    assert.notEqual(result.status, 0);
    assert.equal(result.stderr.trimEnd().split("\n").at(-1), diagnostic);
    assert.equal(result.stdout, "");
  }
  assert.deepEqual(r.calls(), []);
});

test("dry-run renders pinned SSH and both remote command layouts without prompt text", (t) => {
  const r = rig(t);
  for (const [args, remote] of [
    [["exec"], "exec --cloud --skip-git-repo-check --env '" + ENV + "' --json"],
    [["resume", ID], "exec --cloud --skip-git-repo-check --json resume " + ID],
  ]) {
    const result = r.run([...args, "--dry-run", "--prompt", TOKEN]);
    assert.equal(result.status, 0, result.stderr);
    const plan = result.stdout.trimEnd().split("\n");
    assert.equal(plan[0], "Transport: pinned Tailscale SSH over proxy:8088, IPv4 100.64.0.0/10");
    assert.equal(plan[2], "ssh-keygen -l -E sha256 -f '<temporary known_hosts>'");
    assert.equal(plan[3], "Require one ED25519 fingerprint matching APEX_GATEWAY_ED25519_SHA256 before authentication.");
    assert.equal(plan[5], "Remote argv: '<APEX_GATEWAY_CODEX_BIN>' " + remote + " '<prompt>'");
    assert.equal(plan[6], "Prompt travels in the SSH stdin payload.");
    assert.equal(result.stderr, "");
  }
  assert.deepEqual(r.calls(), []);
});

test("pins before authenticating, forwards literal prompt text, and normalizes exec and resume JSONL", (t) => {
  const r = rig(t);
  const file = r.put("prompt", r.env.MOCK_PROMPT);
  for (const args of [["exec", "--prompt-file", file], ["resume", ID]]) {
    const result = r.run([...args, "--json"], { input: r.env.MOCK_PROMPT });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.deepEqual(JSON.parse(result.stdout), {
      thread_id: ID, url: URL, status: "completed", exit_code: 0, reply: "OK Bearer [REDACTED CREDENTIAL]",
    });
  }
  assert.equal(r.calls().length, 4);
  assert.deepEqual(r.calls().map((call) => call.filter((arg) => arg.startsWith("StrictHostKeyChecking="))), [
    ["StrictHostKeyChecking=accept-new"], ["StrictHostKeyChecking=yes"],
    ["StrictHostKeyChecking=accept-new"], ["StrictHostKeyChecking=yes"],
  ]);
});

test("an incorrect pin prevents authenticated SSH", (t) => {
  const r = rig(t);
  const result = r.run(["exec", "--prompt", r.env.MOCK_PROMPT], { env: { MOCK_PIN: "wrong" } });
  assert.notEqual(result.status, 0);
  assert.equal(result.stderr, "codex-cloud-gateway: gateway ED25519 host key fingerprint mismatch\n");
  assert.equal(r.calls().length, 1);
});

test("detached exec acknowledges the thread and failed turns suppress raw diagnostics", (t) => {
  const r = rig(t);
  const started = r.run(["exec", "--prompt", r.env.MOCK_PROMPT, "--detach", "--json"], { env: { MOCK_SLOW: "1" } });
  assert.equal(started.status, 0, started.stderr);
  assert.deepEqual(JSON.parse(started.stdout), { thread_id: ID, url: URL, status: "started" });
  const error = r.run(["exec", "--prompt", r.env.MOCK_PROMPT, "--detach", "--json"], { env: { MOCK_TURN_FAILURE: "1" } });
  assert.equal(error.status, 7, error.stderr);
  assert.deepEqual(JSON.parse(error.stdout), { thread_id: null, url: null, status: "failed", exit_code: 7 });
  assert.equal(error.stderr, "codex-cloud-gateway: Codex did not complete the turn\n");
});

test("list paginates past non-matching threads and status normalizes hosted metadata", (t) => {
  const r = rig(t);
  for (const args of [["list", "--limit", "1", "--env", ENV], ["status", ID]]) {
    const result = r.run([...args, "--json"]);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { tasks: [{
      id: ID, status: "idle", environment_id: ENV, title: "Hunter", url: URL, updated_at: 42,
    }] });
  }
});
