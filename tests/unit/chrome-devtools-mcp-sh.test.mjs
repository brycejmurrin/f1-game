// #11517 m4: tools/mcp/chrome-devtools-mcp.sh writes the WebGPU flag list to a mktemp file; under set -e a failing
// node used to exit before the rm and leave the file behind. Run the real script with a node stub that fails only
// on that call, with TMPDIR pointed at an empty directory, and find nothing left in it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { ROOT } from "../helpers/root.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

const SH = path.join(ROOT, "tools/mcp/chrome-devtools-mcp.sh");

function runWithStub(t, { failWgpu, webgpu = true }) {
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
      APEX_CDT_BROWSER_URL: "", APEX_CDT_WEBGPU: webgpu ? "1" : "", APEX_MCP_PREFLIGHT_SECS: "0", APEX_CHROME_WAIT_S: "0" },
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

test("the default launch does not pass SwiftShader WebGPU adapter pins", (t) => {
  const { r, left } = runWithStub(t, { failWgpu: true, webgpu: false });
  assert.notEqual(r.status, 7, r.stderr);
  assert.deepEqual(left, [], "the flag list was not written");
});

function between(src, start, end) {
  const i = src.indexOf(start);
  const j = src.indexOf(end, i + start.length);
  assert.ok(i >= 0 && j > i, `slice ${start} .. ${end}`);
  return src.slice(i, j);
}

test("local_ok reads package.json once and does not execute the bin", () => {
  const src = fs.readFileSync(SH, "utf8");
  const localOk = between(src, "local_ok() {", "local_pinned_ok() {");
  const run = between(src, "run_mcp() {", "cmd_build() {");
  const times = (text, needle) => text.split(needle).length - 1;
  assert.equal(times(localOk, "--help"), 0);
  assert.equal(times(localOk, '-f "$BIN"'), 1);
  assert.equal(times(src, "APEX_CHROME_WAIT_S:-0"), 1);
  assert.equal(times(src, "APEX_CHROME_WAIT_S:-10"), 0);
  assert.equal(times(src, '--browserUrl "$APEX_CDT_BROWSER_URL" --memoryDebugging --no-usage-statistics'), 1);
  assert.equal(times(src, "MCP_ARGS+=(--no-usage-statistics)"), 1);
  assert.equal(times(run, "local_pinned_ok"), 1, run);

  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "cdmcp-ver-"));
  try {
    const repo = path.join(dir, "repo");
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, "package.json"), JSON.stringify({ version: "1.11.0" }));
    const bin = path.join(repo, "bin.js");
    fs.writeFileSync(bin, "#!/bin/bash\necho executed-bin >&2\nexit 0\n", { mode: 0o755 });
    const count = path.join(dir, "node-calls");
    fs.writeFileSync(path.join(dir, "node"), `#!/bin/bash\necho "$#" >> ${JSON.stringify(count)}\nexec ${JSON.stringify(process.execPath)} "$@"\n`, { mode: 0o755 });
    const fns = between(src, "clone_version() {", "run_mcp() {");
    const r = spawnSync("bash", ["-c", [
      "set -euo pipefail",
      fns,
      "local_pinned_ok && pinned=yes || pinned=no",
      'printf "pinned=%s version=%s\\n" "$pinned" "$_CLONE_VERSION"',
      "local_pinned_ok",
      "clone_version >/dev/null",
    ].join("\n")], {
      encoding: "utf8",
      env: { ...cleanEnv(), PATH: `${dir}:/usr/bin:/bin`, REPO: repo, BIN: bin, MCP_PIN_VERSION: "1.11.0" },
    });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(r.stdout.split("pinned=yes version=1.11.0").length > 1, true, r.stdout);
    assert.equal(r.stderr.split("executed-bin").length, 1, r.stderr);
    assert.equal(fs.readFileSync(count, "utf8").trim().split("\n").filter(Boolean).length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a missing Chromium warns after 0s by default", async () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "cdmcp-wait-"));
  fs.writeFileSync(path.join(dir, "node"), "#!/bin/bash\nexit 1\n", { mode: 0o755 });
  const env = cleanEnv({ PATH: `${dir}:/usr/bin:/bin`, APEX_MCP_PREFLIGHT_SECS: "0", APEX_MCP_NPX_TIMEOUT_S: "1" });
  delete env.APEX_CHROME_WAIT_S;
  delete env.CHROMIUM_PATH;
  delete env.CHROME;
  delete env.PW_CHROMIUM;
  const child = spawn("bash", [SH, "run"], { cwd: ROOT, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  const started = Date.now();
  let stderr = "";
  try {
    const saw = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 2500);
      const take = () => {
        if (!stderr.includes("No Chromium found after 0s")) return;
        clearTimeout(timer);
        resolve(true);
      };
      child.stderr.on("data", (d) => { stderr += d; take(); });
      child.on("exit", () => { clearTimeout(timer); resolve(stderr.includes("No Chromium found after 0s")); });
    });
    assert.equal(saw, true, stderr);
    assert.ok(Date.now() - started < 2500, `warning took ${Date.now() - started} ms`);
  } finally {
    const pid = child.pid;
    if (pid) { try { process.kill(-pid, "SIGTERM"); } catch { try { child.kill("SIGTERM"); } catch { /* already gone */ } } }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// #13910: the unpinned (no scratch clone) default resolved the npm package through `npm exec … command -v`
// (~260 ms) plus a node realpath on every start. A warm cache whose package.json is exactly the pin now goes
// straight to the patcher with the cached package as --source-root; a version mismatch still asks npm.
function runResolve(t, version, { npm = "exit 3", timeoutS = "0" } = {}) {
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "cdmcp-pin-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // A copy of the launcher under dir: its ROOT is dir, so a scratch clone in the checkout never picks the pinned path.
  const bin = path.join(dir, "bin"), log = path.join(dir, "calls.log"), mcp = path.join(dir, "tools", "mcp");
  fs.mkdirSync(mcp, { recursive: true });
  fs.mkdirSync(path.join(dir, "tests", "data"), { recursive: true });
  fs.copyFileSync(path.join(ROOT, "tests/data/phone-windows.json"), path.join(dir, "tests/data/phone-windows.json"));
  for (const name of ["chrome-devtools-mcp.sh", "npx-pin.sh", "mcp-preflight.sh"]) fs.copyFileSync(path.join(ROOT, "tools/mcp", name), path.join(mcp, name));
  const pkg = path.join(dir, "cache", "_npx", "abc", "node_modules", "chrome-devtools-mcp");
  fs.mkdirSync(path.join(pkg, "build", "src", "bin"), { recursive: true });
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(pkg, "build", "src", "bin", "chrome-devtools-mcp.js"), "");
  const pin = fs.readFileSync(SH, "utf8").match(/^MCP_NPM_PACKAGE="chrome-devtools-mcp@([^"]+)"/m)[1];
  fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "chrome-devtools-mcp", version: version ?? pin,
    bin: { "chrome-devtools-mcp": "./build/src/bin/chrome-devtools-mcp.js", "chrome-devtools": "./build/src/bin/x.js" } }, null, 2));
  // node: the viewport and Chromium reads run for real; the patcher call is logged and stops the launch.
  fs.writeFileSync(path.join(bin, "node"), [
    "#!/bin/bash",
    'case "$*" in *phone-windows.json*|*chromium-path.mjs*) exec "' + process.execPath + '" "$@";; esac',
    'echo "node $*" >> "' + log + '"; exit 9',
  ].join("\n") + "\n", { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "npm"), '#!/bin/bash\necho "npm $*" >> "' + log + '"\n' + npm + "\n", { mode: 0o755 });
  const r = spawnSync("bash", [path.join(mcp, "chrome-devtools-mcp.sh"), "run"], {
    encoding: "utf8", cwd: dir, timeout: 30000,
    env: { ...cleanEnv(), PATH: `${bin}:${process.env.PATH}`, npm_config_cache: path.join(dir, "cache"), CHROMIUM_PATH: "/bin/true",
      APEX_CDT_BROWSER_URL: "", APEX_CDT_WEBGPU: "", APEX_MCP_PREFLIGHT_SECS: "0", APEX_CHROME_WAIT_S: "0", APEX_MCP_NPX_TIMEOUT_S: timeoutS },
  });
  return { r, pkg, dir, calls: fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : [] };
}

test("a warm pinned npx cache reaches the patcher with no npm exec and no realpath node call", (t) => {
  const { pkg, dir, calls } = runResolve(t);
  assert.equal(calls.length, 1, calls.join(" / "));
  const argv = calls[0].split(" ");
  assert.deepEqual(argv.slice(0, 4), ["node", path.join(dir, "tools/mcp/chrome-devtools-runtime.mjs"), "--source-root", pkg], calls[0]);
});

test("a cached chrome-devtools-mcp at another version still resolves through npm exec", (t) => {
  const { r, calls } = runResolve(t, "0.0.1");
  assert.deepEqual((calls[0] || "").split(" ").slice(0, 4), ["npm", "exec", "--yes", "--prefer-offline"], calls.join(" / "));
  assert.notEqual(r.status, 0, "the stub npm fails, so the launch stops before any server");
});

test("a stale cached version resolves under the time bound (#16086)", (t) => {
  const started = Date.now();
  const { r, calls } = runResolve(t, "0.0.1", { npm: "exec sleep 8", timeoutS: "1" });
  assert.equal(calls.length, 1, calls.join(" / "));
  assert.ok(r.stderr.includes("resolve bounded to 1s"), r.stderr);
  assert.equal(r.status, 1, r.stderr);
  assert.ok(Date.now() - started < 7000, "the hung resolve was cut at the bound");
});

// #15709: clients that do not negotiate MCP roots still need artifact paths under the repo.
test("run_mcp launches with both --workspace roots for artifacts and temp", () => {
  const src = fs.readFileSync(SH, "utf8");
  const run = between(src, "run_mcp() {", "cmd_build() {");
  const execChunk = run.slice(run.indexOf('exec node "$runtime_bin"'));
  assert.match(
    run,
    /mkdir -p "\$ROOT\/artifacts\/chrome-devtools-mcp"[\s\S]*--workspace "\$ROOT\/artifacts\/chrome-devtools-mcp"[\s\S]*--workspace "\$\{TMPDIR:-\/tmp\}"/,
    execChunk,
  );
});
