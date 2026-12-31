// npx-pin.test.mjs — tools/mcp/npx-pin.sh bounds a cold npx DOWNLOAD, never the stdio server's life.
// Regression (2026-12-07): `exec timeout 45 npx <pkg>` answered initialize, then died at the bound with exit 124,
// so a fresh session's first playwright-official call read "Connection closed". A fake `npx` on PATH stands in
// for the registry: no network, no browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { ROOT } from "../helpers/root.mjs";

const PKG = "@scope/fake-mcp@1.2.3";
const COLD = `fake-mcp: ${PKG} not in npx cache; download bounded to 1s (APEX_MCP_NPX_TIMEOUT_S)\n`;

// A warm-up (`--package=<pkg> -- true`) prints noise to stdout (it must not reach the client) and can hang on
// demand; any other call is the server: it says SERVER and lives until stdin closes.
const FAKE_NPX = `#!/usr/bin/env bash
echo "$*" >> "$FAKE_NPX_LOG"
if [[ " $* " == *" -- true "* ]]; then
  [[ -n "\${FAKE_WARM_HANG:-}" ]] && exec sleep 30
  echo warm-noise
  exit 0
fi
echo SERVER
cat > /dev/null
`;

function setup() {
  const dir = mkTmpDir("npx-pin-");
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "npx"), FAKE_NPX, { mode: 0o755 });
  const cache = path.join(dir, "cache");
  return { bin, cache, log: path.join(dir, "npx.log") };
}

function launch(fx, extra = {}) {
  const child = spawn("bash", ["-c", `. tools/mcp/npx-pin.sh; exec_npx_pin fake-mcp "${PKG}" --flag`], {
    cwd: ROOT,
    env: cleanEnv({ PATH: `${fx.bin}:${process.env.PATH}`, npm_config_cache: fx.cache, FAKE_NPX_LOG: fx.log,
      APEX_MCP_NPX_TIMEOUT_S: "1", ...extra }),
    stdio: ["pipe", "pipe", "pipe"],
  });
  const out = { stdout: "", stderr: "" };
  child.stdout.on("data", (b) => { out.stdout += b; });
  child.stderr.on("data", (b) => { out.stderr += b; });
  const exited = new Promise((resolve) => child.on("exit", (code) => resolve(code)));
  return { child, out, exited };
}

const after = (ms) => new Promise((r) => setTimeout(r, ms));
const calls = (fx) => (fs.existsSync(fx.log) ? fs.readFileSync(fx.log, "utf8").trim().split("\n") : []);

test("a cold cache bounds the download only: the server outlives APEX_MCP_NPX_TIMEOUT_S", async () => {
  const fx = setup();
  const run = launch(fx);
  const early = await Promise.race([run.exited.then((code) => ({ code })), after(2500).then(() => null)]);
  assert.equal(early, null, `server died inside the bound's window (exit ${early && early.code}): ${run.out.stderr}`);
  run.child.stdin.end();
  assert.equal(await run.exited, 0);
  assert.equal(run.out.stdout, "SERVER\n", "the warm-up's stdout must not reach the JSON-RPC stream");
  assert.equal(run.out.stderr, `${COLD}warm-noise\n`, "the warm-up's own stdout goes to stderr");
  const log = calls(fx);
  assert.equal(log.length, 2, log.join(" / "));
  assert.equal(log[0], `--yes --prefer-offline --package=${PKG} -- true`);
  assert.equal(log[1], `--yes --prefer-offline ${PKG} --flag`);
});

test("a download that overruns the bound exits 124 with the lever named, and never starts the server", async () => {
  const fx = setup();
  const run = launch(fx, { FAKE_WARM_HANG: "1" });
  const code = await Promise.race([run.exited, after(10000).then(() => "hung")]);
  if (code === "hung") run.child.kill("SIGKILL");
  assert.equal(code, 124);
  assert.equal(run.out.stdout, "");
  assert.equal(run.out.stderr, `${COLD}fake-mcp: ${PKG} did not download within 1s (network? APEX_MCP_NPX_TIMEOUT_S=0 lifts the bound)\n`);
  assert.equal(calls(fx).length, 1);
});

test("APEX_MCP_NPX_TIMEOUT_S=0 execs the server with no warm-up, cold or stale", async () => {
  for (const stale of [false, true]) {
    const fx = setup();
    if (stale) cachePkg(fx, { version: "1.2.2" });
    const run = launch(fx, { APEX_MCP_NPX_TIMEOUT_S: "0" });
    run.child.stdin.end();
    assert.equal(await run.exited, 0);
    assert.equal(run.out.stdout, "SERVER\n");
    assert.deepEqual(calls(fx), [`--yes --prefer-offline ${PKG} --flag`]);
  }
});

// #13910: npx costs ~550-650 ms to resolve a pin already on disk, so a cached dir whose package.json carries the
// pinned version is exec'd with node directly. A version mismatch, or a cached dir with no usable bin, still runs npx.
function cachePkg(fx, { version, bin = { "fake-mcp": "./cli.js" } }) {
  const dir = path.join(fx.cache, "_npx", "abc", "node_modules", "@scope", "fake-mcp");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "@scope/fake-mcp", version, bin }, null, 2));
  fs.writeFileSync(path.join(dir, "cli.js"),
    `console.log("NODE " + process.argv.slice(2).join(" ")); process.stdin.resume(); process.stdin.on("end", () => process.exit(0));\n`);
}

test("a cached pin with the pinned version execs its bin with node, never npx", async () => {
  for (const bin of [{ "fake-mcp": "./cli.js" }, "cli.js", { other: "./x.js", "fake-mcp": "cli.js" }]) {
    const fx = setup();
    cachePkg(fx, { version: "1.2.3", bin });
    const run = launch(fx);
    run.child.stdin.end();
    assert.equal(await run.exited, 0, run.out.stderr);
    assert.equal(run.out.stdout, "NODE --flag\n", JSON.stringify(bin));
    assert.deepEqual(calls(fx), [], "npx must not run on a warm hit");
  }
});

test("a cached dir at another version, or with no bin npx would pick, gets the timed warm-up, then npx (#16086)", async () => {
  for (const opts of [{ version: "1.2.2" }, { version: "1.2.3", bin: { a: "./cli.js", b: "./cli.js" } }]) {
    const fx = setup();
    cachePkg(fx, opts);
    const run = launch(fx);
    run.child.stdin.end();
    assert.equal(await run.exited, 0);
    assert.equal(run.out.stdout, "SERVER\n", JSON.stringify(opts));
    assert.equal(run.out.stderr, `${COLD}warm-noise\n`);
    assert.deepEqual(calls(fx), [`--yes --prefer-offline --package=${PKG} -- true`, `--yes --prefer-offline ${PKG} --flag`]);
  }
});

test("a stale cached version whose download hangs exits 124 at the bound (#16086)", async () => {
  const fx = setup();
  cachePkg(fx, { version: "1.2.2" });
  const run = launch(fx, { FAKE_WARM_HANG: "1" });
  const code = await Promise.race([run.exited, after(10000).then(() => "hung")]);
  if (code === "hung") run.child.kill("SIGKILL");
  assert.equal(code, 124);
  assert.equal(calls(fx).length, 1, "the server never starts");
});
