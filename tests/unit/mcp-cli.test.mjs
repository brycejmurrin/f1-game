// mcp-cli.test.mjs — the MCP surface that stays on the fast gate: mcp-cli.mjs
// probe mode (dry-run call plans), the Chrome wrapper's flags and release pin,
// gfx-probe's backend flags, and the Playwright MCP pin. Nothing here launches
// a browser or needs network. The probe bridge has its own suite in
// tests/manual/probe-mcp.test.mjs, run by path (the tinyfish proxy left 2026-11-03).
import { nativeMcpConfig } from "../helpers/agent-output-launch.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { ROOT } from "../helpers/root.mjs";
const MCP_JSON = path.join(ROOT, ".mcp.json");
const MCP_CLI = path.join(ROOT, "tools/mcp/mcp-cli.mjs");
const CD_SH = path.join(ROOT, "tools/mcp/chrome-devtools-mcp.sh");

test("chrome-devtools-mcp.sh clone/build never prompts npx", () => {
  const src = fs.readFileSync(CD_SH, "utf8");
  assert.match(src, /npx --yes tsx/);
  assert.match(src, /npx --yes tsc/);
  assert.doesNotMatch(src, /^\s*npx tsx /m);
});

test("chrome-devtools-mcp.sh help lists clone / verify / run", () => {
  const r = spawnSync("bash", [CD_SH, "help"], { encoding: "utf8" });
  // help is the default unknown-path; script exits 1 with usage on bad cmd —
  // `status` exits 0. Usage text lives on stderr+stdout for the catch-all.
  const text = `${r.stdout}\n${r.stderr}`;
  assert.match(text, /clone/);
  assert.match(text, /verify/);
  assert.match(text, /run/);
  assert.match(text, /chrome-devtools-mcp/);
});


test("mcp-cli.mjs drives chrome via chrome-devtools-mcp.sh, not a hard-coded pw path", () => {
  const src = fs.readFileSync(MCP_CLI, "utf8");
  assert.match(src, /chrome-devtools-mcp\.sh/);
  assert.doesNotMatch(src, /\/opt\/pw-browsers\/chromium/);
  assert.ok(fs.existsSync(CD_SH));
});

test("Chrome MCP network fallback is pinned to the audited release", () => {
  const src = fs.readFileSync(CD_SH, "utf8");
  assert.match(src, /MCP_NPM_PACKAGE="chrome-devtools-mcp@1\.11\.0"/);
  assert.doesNotMatch(src, /chrome-devtools-mcp@latest/);
});


test("Playwright MCP network fallback is pinned to the audited release", () => {
  const src = fs.readFileSync(path.join(ROOT, "tools/mcp/playwright-mcp.sh"), "utf8");
  assert.match(src, /MCP_NPM_PACKAGE="@playwright\/mcp@0\.0\.79"/);
  // The bare package cannot launch here (its default `chrome` channel, and
  // `--browser chromium` wants the build ITS Playwright pins, not the one
  // installed): the wrapper's `run` resolves the discovered Chromium and is the
  // attached server again (measured 2026-10-05).
  assert.match(src, /MCP-ATTACHED AGAIN/, "the wrapper's run IS playwright-official");
  assert.match(src, /chromium-path\.mjs" --path/, "run resolves the installed Chromium for --executable-path");
  assert.doesNotMatch(src, /^\s*--user-data-dir/m, "--isolated and a --user-data-dir flag do not combine (the 2026-09 connect failure)");
  const cfg = nativeMcpConfig(JSON.parse(fs.readFileSync(MCP_JSON, "utf8")));
  assert.deepEqual(cfg.mcpServers["playwright-official"], { type: "stdio", command: "bash", args: ["tools/mcp/playwright-mcp.sh", "run"] });
  assert.doesNotMatch(src, /@playwright\/mcp@latest/);
  assert.match(src, /never --port \/ 0\.0\.0\.0/);
  assert.doesNotMatch(src, /npx[\s\S]*--port/);
});

test("browser MCP launches prefer cached exact pins while retaining cold-cache downloads and Chrome runtime gate", () => {
  const dir = mkTmpDir("apex-browser-launch-");
  try {
    const mcp = path.join(dir, "tools/mcp"), bin = path.join(dir, "bin");
    const packageBin = path.join(dir, "cached/build/src/bin/chrome-devtools-mcp.js");
    fs.mkdirSync(mcp, { recursive: true });
    fs.mkdirSync(bin);
    const record = "tests/data/phone-windows.json";
    fs.mkdirSync(path.join(dir, "tests/data"), { recursive: true });
    fs.copyFileSync(path.join(ROOT, record), path.join(dir, record));
    fs.mkdirSync(path.dirname(packageBin), { recursive: true });
    for (const name of ["playwright-mcp.sh", "chrome-devtools-mcp.sh", "npx-pin.sh"]) fs.copyFileSync(path.join(ROOT, "tools/mcp", name), path.join(mcp, name));
    fs.writeFileSync(path.join(mcp, "mcp-preflight.sh"), "mcp_preflight() { :; }\n");
    const stub = (name, source) => fs.writeFileSync(path.join(bin, name), "#!/bin/bash\n" + source, { mode: 0o755 });
    stub("npx", 'printf "%s\\n" "$@" > "$LAUNCH_LOG"\n');
    stub("npm", 'printf "%s\\n" "$@" > "$LAUNCH_LOG"\nprintf "%s\\n" "$PACKAGE_BIN"\n');
    stub("node", `case "$1" in
      -p) exec "$REAL_NODE" "$@";;
      */chromium-path.mjs) printf '/bin/true\\n';;
      -e) printf '%s\\n' "$3";;
      */webgpu-chrome-args.cjs) :;;
      */chrome-devtools-runtime.mjs) printf '%s\\n' "$@" > "$GATE_LOG"; printf '/fixture/gated-runtime.js\\n';;
      *) printf '%s\\n' "$@" > "$RUNTIME_LOG";;
    esac\n`);
    const log = path.join(dir, "launch"), gate = path.join(dir, "gate"), runtime = path.join(dir, "runtime");
    const env = { ...cleanEnv(), PATH: bin + path.delimiter + process.env.PATH, LAUNCH_LOG: log,
      GATE_LOG: gate, RUNTIME_LOG: runtime, PACKAGE_BIN: packageBin, REAL_NODE: process.execPath, APEX_PW_DEVICE: "iPhone 15", APEX_PW_CDP: "", APEX_CDT_BROWSER_URL: "",
      // An empty npx cache: these launches take the cold path (npx / npm exec), whatever the host's ~/.npm holds.
      npm_config_cache: path.join(dir, "npm-cache"), APEX_MCP_NPX_TIMEOUT_S: "0" };
    for (const cdp of ["", "http://127.0.0.1:9222"]) {
      const r = spawnSync("bash", [path.join(mcp, "playwright-mcp.sh"), "run"], { env: { ...env, APEX_PW_CDP: cdp }, encoding: "utf8", timeout: 5000 });
      assert.equal(r.status, 0, r.stderr);
      const args = fs.readFileSync(log, "utf8").trim().split("\n");
      assert.deepEqual(args.slice(0, 3), ["--yes", "--prefer-offline", "@playwright/mcp@0.0.79"]);
      assert.equal(args.includes("--offline"), false, "cold cache can still fetch");
      assert.equal(args.includes(cdp ? "--cdp-endpoint" : "--isolated"), true);
      assert.equal(args.includes("iPhone 15"), true);
    }
    const r = spawnSync("bash", [path.join(mcp, "chrome-devtools-mcp.sh"), "run"], { env, encoding: "utf8", timeout: 5000 });
    assert.equal(r.status, 0, r.stderr);
    const args = fs.readFileSync(log, "utf8").trim().split("\n");
    assert.deepEqual(args.slice(0, 4), ["exec", "--yes", "--prefer-offline", "--package=chrome-devtools-mcp@1.11.0"]);
    assert.equal(args.includes("--offline"), false);
    assert.ok(fs.readFileSync(gate, "utf8").includes(path.join(dir, "cached")), "resolved package still passes through version gate");
    const runtimeArgs = fs.readFileSync(runtime, "utf8").split("\n");
    assert.equal(runtimeArgs[0], "/fixture/gated-runtime.js");
    assert.equal(runtimeArgs[runtimeArgs.indexOf("--viewport") + 1], "852x393");
    // #13910: a warm cache holding exactly the pin skips npx: node runs the package's bin with the same args.
    const pw = path.join(dir, "npm-cache/_npx/abc/node_modules/@playwright/mcp");
    fs.mkdirSync(pw, { recursive: true });
    fs.writeFileSync(path.join(pw, "package.json"), JSON.stringify({ version: "0.0.79", bin: { "playwright-mcp": "cli.js" } }, null, 2));
    fs.writeFileSync(path.join(pw, "cli.js"), "");
    fs.rmSync(log, { force: true });
    const warm = spawnSync("bash", [path.join(mcp, "playwright-mcp.sh"), "run"], { env, encoding: "utf8", timeout: 5000 });
    assert.equal(warm.status, 0, warm.stderr);
    assert.equal(fs.existsSync(log), false, "npx must not run on a warm exact pin");
    const warmArgs = fs.readFileSync(runtime, "utf8").trim().split("\n");
    assert.equal(warmArgs[0], path.join(pw, "cli.js"));
    assert.equal(warmArgs.includes("--isolated") && warmArgs.includes("iPhone 15"), true, warmArgs.join(" "));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ── mcp-cli probe mode + the Chrome flags it depends on ─────────────────────
const CLI = MCP_CLI;
const dryRun = (...args) => {
  const r = spawnSync("node", [CLI, "probe", "--dry-run", ...args], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

test("probe --backend sets the pick BEFORE reloading (order is the whole point)", () => {
  const calls = dryRun("--backend", "webgpu", "--wait", "9000");
  const names = calls.map((c) => c.name);
  assert.deepEqual(names, ["new_page", "evaluate_script", "navigate_page", "evaluate_script"]);
  // Each invocation gets a fresh profile, so the pick must be written and then
  // reloaded within ONE batch; splitting it across runs probes the default.
  assert.match(calls[1].arguments.function, /apex26\.gfxBackend", "webgpu"/);
  assert.match(calls[3].arguments.function, /setTimeout\(r, 9000\)/);
  const noBackend = dryRun();
  assert.deepEqual(noBackend.map((c) => c.name), ["new_page", "evaluate_script"]);
  assert.equal(noBackend[0].arguments.url, "http://127.0.0.1:3456/",
    "the documented `npx serve` redirects /index.html, so probes must use the root URL");
});

test("gfx-probe --tlx-webgpu unpins TLX ForceGL and --lavapipe uses the Lavapipe ICD", () => {
  const src = fs.readFileSync(path.join(ROOT, "tools/gfx/gfx-probe.mjs"), "utf8");
  assert.match(src, /--tlx-webgpu/);
  assert.match(src, /--lavapipe/);
  assert.match(src, /tlxForceGL", wantTlxGpu \? "0" : "1"/);
  assert.match(src, /WEBGPU_LAVAPE_CHROMIUM_ARGS/);
  assert.match(src, /WEBGPU_LAVAPE_ENV/);
  assert.match(src, /opts\.backend === "webgpu" \|\| opts\.tlxWebgpu/,
    "--tlx-webgpu must wait on GLX.awaitSoftPresent like the WGX path");
  assert.doesNotMatch(src, /no TLX soft-present/,
    "do not excuse a black TLX WebGPU #game — soft-present is the gate");
  assert.doesNotMatch(src, /page\.locator\("#game"\)\.screenshot/,
    "GLX HeadlessChrome canvas.png must not screenshot opacity-0 #game");
  assert.match(src, /getElementById\("game-soft"\) \|\| document\.getElementById\("game"\)/,
    "both present paths dump the overlay when it exists");
  const probe = fs.readFileSync(path.join(ROOT, "tools/shot/probe-page.mjs"), "utf8");
  assert.match(probe, /export async function presentedCanvasClip/);
  assert.match(probe, /getElementById\("game-soft"\)/,
    "probe-page clip prefers the overlay the compositor shows");
});

test("mcp-cli exits non-zero when an MCP tool returns isError", () => {
  const dir = mkTmpDir("apex-mcp-cli-");
  const wrapper = path.join(dir, "mock-mcp.mjs");
  fs.writeFileSync(wrapper, `#!/usr/bin/env node
process.stdin.setEncoding("utf8");
let buf = "";
process.stdin.on("data", chunk => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.id == null) continue;
    let result = {};
    if (msg.method === "initialize") result = { serverInfo: { name: "mock", version: "1" } };
    else if (msg.method === "tools/list") result = { tools: [{ name: "fail" }] };
    else if (msg.method === "tools/call") result = { isError: true, content: [{ type: "text", text: "mock failure" }] };
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\\n");
  }
});
`);
  fs.chmodSync(wrapper, 0o755);
  try {
    const r = spawnSync("node", [CLI, '[{"name":"fail","arguments":{}}]'], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...cleanEnv(), APEX_MCP_WRAPPER: wrapper },
      timeout: 15000,
    });
    assert.notEqual(r.status, 0, `tool error must propagate to the shell:\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /mock failure/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("probe --backend three pins three to WebGL2 unless --tlx-webgpu / --tlx-auto", () => {
  // Default pin matches tests/specs/tlx-probes.spec.js (CI WebGL2).
  // --tlx-webgpu forces three's WebGPU path; --tlx-auto leaves the pin unset.
  // --tlx-auto-gl is AUTO after the stay-GL latch (three WebGL2, still TLX).
  assert.match(dryRun("--backend", "three")[1].arguments.function,
    /apex26\.tlxForceGL", "1"/);
  assert.match(dryRun("--backend", "three", "--tlx-webgpu")[1].arguments.function,
    /apex26\.tlxForceGL", "0"/);
  assert.match(dryRun("--backend", "three", "--tlx-auto")[1].arguments.function,
    /removeItem\("apex26\.tlxForceGL"\)/);
  assert.match(dryRun("--backend", "three", "--tlx-auto-gl")[1].arguments.function,
    /apex26\.tlxAutoGL", "1"/);
  assert.match(dryRun("--backend", "three", "--tlx-auto-gl")[1].arguments.function,
    /removeItem\("apex26\.tlxForceGL"\)/);
  // The pin is three-only: it must not appear for the other backends.
  for (const b of ["webgl2", "webgpu"]) {
    assert.doesNotMatch(dryRun("--backend", b)[1].arguments.function, /tlxForceGL/);
  }
});

test("probe --console appends the console dump; --eval carries the body", () => {
  const calls = dryRun("--console", "WGX", "--eval", "return JSON.stringify({a:1});");
  assert.equal(calls[calls.length - 1].name, "list_console_messages");
  assert.match(calls[calls.length - 2].arguments.function, /JSON\.stringify\(\{a:1\}\)/);
  assert.equal(dryRun("--eval", "return \"x\";").at(-1).name, "evaluate_script");
});

test("probe rejects an unknown flag instead of silently probing the default", () => {
  const r = spawnSync("node", [CLI, "probe", "--backendd", "webgpu"], { encoding: "utf8" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /unknown flag/);
});

test("the Chrome wrapper passes the flags WebGPU and software WebGL need", () => {
  // Flags live in tools/lib/webgpu-chrome-args.cjs — chrome-devtools-mcp.sh and
  // harness.mjs must stay in sync or MCP reads "no adapter" while wgx-shot passes.
  const src = fs.readFileSync(path.join(ROOT, "tools/mcp/chrome-devtools-mcp.sh"), "utf8");
  assert.match(src, /webgpu-chrome-args\.cjs/);
  assert.match(src, /APEX_CHROME_ARGS/);
  assert.match(src, /SECURE CONTEXT/);
  const argsMod = fs.readFileSync(path.join(ROOT, "tools/lib/webgpu-chrome-args.cjs"), "utf8");
  assert.match(argsMod, /--enable-unsafe-webgpu/);
  assert.match(argsMod, /--use-webgpu-adapter=swiftshader/);
  assert.match(argsMod, /--enable-unsafe-swiftshader/);
});

test("probe retains oversized JSON exactly while compact and full calls preserve errors", () => {
  const script = `
import argparse, contextlib, importlib.util, io, json, os, pathlib, stat, tempfile
spec=importlib.util.spec_from_file_location("probe", "tools/mcp/probe-mcp.py")
m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
with tempfile.TemporaryDirectory() as directory:
    m.ROOT=pathlib.Path(directory)
    original={"isError":True,"content":[{"type":"text","text":"é\\\""*20000}],"tail":"retained"}
    class Bridge:
        def call(self,*args): return original
        def close(self): pass
    m.Bridge=Bridge
    args=argparse.Namespace(name="chrome_evaluate_script",args_json="{}")
    os.environ.pop("PROBE_MCP_FULL",None)
    compact=io.StringIO()
    with contextlib.redirect_stdout(compact): code=m.cmd_call(args)
    preview=json.loads(compact.getvalue())
    artifact=pathlib.Path(preview["artifact"])
    assert code==1 and preview["isError"] and preview["truncated"]
    assert len(compact.getvalue())<12000
    assert json.loads(artifact.read_text())==original
    assert stat.S_IMODE(artifact.stat().st_mode)==0o600
    assert stat.S_IMODE(artifact.parent.stat().st_mode)==0o700
    os.environ["PROBE_MCP_FULL"]="1"
    full=io.StringIO()
    with contextlib.redirect_stdout(full): code=m.cmd_call(args)
    assert code==1 and json.loads(full.getvalue())==original
print("ok")
`;
  const r = spawnSync("python3", ["-c", script], { cwd: ROOT, encoding: "utf8", timeout: 5000 });
  assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout.trim(), "ok");
});

// chrome-devtools-mcp 1.11 routes by page: a page tool without `pageId` is an
// input-validation error, so `probe` failed right after a good new_page. The
// fake server REQUIRES the id; the batch must carry the one new_page reported (#5712).
test("mcp-cli probe fills pageId from new_page for page-routed tools", () => {
  const dir = mkTmpDir("mcp-page-");
  const log = path.join(dir, "calls.jsonl");
  const r = spawnSync("node", [MCP_CLI, "probe", "--backend", "webgl2", "--wait", "0", "--console"], {
    encoding: "utf8", timeout: 20000,
    env: { ...cleanEnv(), MCP_FAKE_LOG: log, APEX_MCP_WRAPPER: path.join(ROOT, "tests/fixtures/mcp-page-routed-server.mjs") } });
  const calls = fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(calls.map((c) => [c.name, c.pageId]), [["new_page", null], ["evaluate_script", 7],
    ["navigate_page", 7], ["evaluate_script", 7], ["list_console_messages", 7]]);
});

test("probe-mcp serve answers bad JSON with -32700 and an explicit id:null request (#10978 row 4)", () => {
  const input = [
    "not-json",
    JSON.stringify({ jsonrpc: "2.0", id: null, method: "ping" }),
    JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
  ].join("\n") + "\n";
  const r = spawnSync("python3", [path.join(ROOT, "tools/mcp/probe-mcp.py"), "serve"], {
    cwd: ROOT, input, encoding: "utf8", timeout: 30_000, env: { ...cleanEnv(), PROBE_MCP_MOCK: "1" },
  });
  assert.equal(r.status, 0, r.stderr);
  const replies = r.stdout.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(replies.length, 3, r.stdout);
  assert.deepEqual(replies.map((m) => m.id), [null, null, 1]);
  assert.equal(replies[0].error.code, -32700);
  assert.deepEqual(replies[1].result, {});
  assert.deepEqual(replies[2].result, {});
});

// #11504 m1: a server that never answers must not outlive mcp-cli, and a server that dies mid-call must fail the call
// at once instead of after the full per-call ceiling.
function mcpFixture(dir, mode) {
  const file = path.join(dir, `fixture-${mode}.mjs`);
  fs.writeFileSync(file, `#!${process.execPath}
import fs from "node:fs";
import { spawn } from "node:child_process";
const kid = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
fs.writeFileSync(${JSON.stringify(path.join(dir, `${mode}.pids`))}, JSON.stringify([process.pid, kid.pid]));
let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const msg = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (${JSON.stringify(mode)} === "hang") continue;
    if (msg.method === "initialize") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { serverInfo: { name: "fixture", version: "0" } } }) + "\\n");
    else if (msg.method === "tools/list") { kid.kill(); process.exit(3); }
  }
});
`);
  fs.chmodSync(file, 0o755);
  return file;
}
async function gone(pid, ms = 3000) {
  const deadline = Date.now() + ms;
  for (;;) {
    let live = true;
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      live = stat.slice(stat.lastIndexOf(")") + 2)[0] !== "Z";
    } catch { try { process.kill(pid, 0); } catch { live = false; } }
    if (!live) return true;
    if (Date.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, 50));
  }
}

test("mcp-cli kills a server that never answers when a call times out", async () => {
  const dir = mkTmpDir("apex-mcp-cli-hang-");
  try {
    const t0 = Date.now();
    const r = spawnSync(process.execPath, [MCP_CLI, "[]"], { encoding: "utf8", timeout: 30000,
      env: { ...cleanEnv(), APEX_MCP_WRAPPER: mcpFixture(dir, "hang"), MCP_CLI_TIMEOUT_MS: "1000" } });
    assert.notEqual(r.status, 0, `exits non-zero: ${r.status} ${r.stderr}`);
    assert.equal(r.signal, null, "exits on its own, not by the test's kill");
    assert.match(r.stderr, /timeout on initialize/);
    assert.ok(Date.now() - t0 < 15000, "bounded by the short ceiling");
    const [srv, kid] = JSON.parse(fs.readFileSync(path.join(dir, "hang.pids"), "utf8"));
    assert.ok(await gone(srv), `fixture server ${srv} is gone`);
    assert.ok(await gone(kid), `fixture server's child ${kid} is gone`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("mcp-cli fails fast when the server exits mid-call", () => {
  const dir = mkTmpDir("apex-mcp-cli-die-");
  try {
    const t0 = Date.now();
    const r = spawnSync(process.execPath, [MCP_CLI, "[]"], { encoding: "utf8", timeout: 30000,
      env: { ...cleanEnv(), APEX_MCP_WRAPPER: mcpFixture(dir, "die"), MCP_CLI_TIMEOUT_MS: "60000" } });
    assert.notEqual(r.status, 0, `exits non-zero: ${r.status} ${r.stderr}`);
    assert.match(r.stdout, /SERVER: fixture/);
    assert.match(r.stderr, /server exited \(code 3\)/);
    assert.ok(Date.now() - t0 < 15000, `fails fast, not after the 60 s ceiling (${Date.now() - t0} ms)`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
