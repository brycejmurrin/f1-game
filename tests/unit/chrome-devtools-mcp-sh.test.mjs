// #11517 m4: tools/mcp/chrome-devtools-mcp.sh writes the WebGPU flag list to a mktemp file; under set -e a failing
// node used to exit before the rm and leave the file behind. Run the real script with a node stub that fails only
// on that call, with TMPDIR pointed at an empty directory, and find nothing left in it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { ROOT } from "../helpers/root.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

const SH = path.join(ROOT, "tools/mcp/chrome-devtools-mcp.sh");

function runWithStub(t, { failWgpu }) {
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "cdmcp-sh-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "bin"), tmp = path.join(dir, "tmp");
  fs.mkdirSync(bin); fs.mkdirSync(tmp);
  // The stub fails the flag-list call (and, on the passing run, every later node call so nothing real launches).
  fs.writeFileSync(path.join(bin, "node"), [
    "#!/bin/bash",
    'for a in "$@"; do case "$a" in *webgpu-chrome-args.cjs) ' + (failWgpu ? 'echo "stub: node failed" >&2; exit 7' : 'echo --enable-unsafe-webgpu; exit 0') + ';; esac; done',
    'case "$*" in *phone-windows.json*|*chromium-path.mjs*) exec "' + process.execPath + '" "$@";; esac',
    'echo "stub: refusing $*" >&2; exit 9',
  ].join("\n") + "\n", { mode: 0o755 });
  const r = spawnSync("bash", [SH, "run"], {
    encoding: "utf8", cwd: ROOT, timeout: 30000,
    env: { ...cleanEnv(), PATH: `${bin}:${process.env.PATH}`, TMPDIR: tmp, CHROMIUM_PATH: "/bin/true",
      APEX_CDT_BROWSER_URL: "", APEX_MCP_PREFLIGHT_SECS: "0", APEX_CHROME_WAIT_S: "0" },
  });
  return { r, left: fs.readdirSync(tmp) };
}

test("a failing node leaves no mktemp file behind", (t) => {
  const { r, left } = runWithStub(t, { failWgpu: true });
  assert.equal(r.status, 7, r.stderr);
  assert.deepEqual(r.stderr.split("\n").filter((l) => l === "stub: node failed"), ["stub: node failed"], r.stderr);
  assert.deepEqual(left, [], "the EXIT trap removed the temp file");
});

test("the normal path still removes its temp file", (t) => {
  const { r, left } = runWithStub(t, { failWgpu: false });
  assert.notEqual(r.status, 7, "the flag list was read; the script failed later, at the stubbed launch");
  assert.deepEqual(left, []);
});
