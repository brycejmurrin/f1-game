// Offline bootstrap regressions: no browser, npm, real Git writes or external calls.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { ROOT } from "../helpers/root.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { diagnose } from "../../tools/check/doctor.mjs";
import { browserCachePath, browsersJsonRevision, resolveChromium } from "../../tools/lib/chromium-path.mjs";
import { pickChromium } from "../../tools/lib/harness.mjs";

const scratch = path.join(ROOT, "scratch");
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: "utf8", timeout: 10000, ...opts });
function fixture(t) {
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, "bootstrap-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function put(dir, rel, text, executable = false) {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  if (executable) fs.chmodSync(file, 0o755);
  return file;
}
function skillTree(dir, fm = 'name: demo\ndescription: "Use when debugging: demo."') {
  put(dir, "package.json", '{"dependencies":{}}');
  put(dir, ".claude/skills/demo/SKILL.md", `---\n${fm}\n---\n[Reference](references/guide.md)\n`);
  put(dir, ".claude/skills/demo/references/guide.md", "Guide\n");
  fs.mkdirSync(path.join(dir, ".agents/skills"), { recursive: true });
  fs.symlinkSync("../../.claude/skills/demo", path.join(dir, ".agents/skills/demo"));
}

test("doctor checks the inspected package Node engine rather than a stale minimum", (t) => {
  const dir = fixture(t);
  skillTree(dir);
  const check = (nodeVersion) => diagnose({ root: dir, nodeVersion }).checks.find((c) => c.id === "runtime.node");
  put(dir, "package.json", JSON.stringify({ engines: { node: ">=22" } }));
  assert.equal(check("20.19.0").status, "fail");
  assert.equal(check("21.7.3").status, "fail");
  assert.equal(check("22.0.0").status, "pass");
  assert.equal(check("22.0.0").message, "Node 22.0.0; package requires >=22");
  put(dir, "package.json", JSON.stringify({ engines: { node: ">=22.3.1" } }));
  assert.equal(check("22.3.0").status, "fail");
  assert.equal(check("22.3.1").status, "pass");
  assert.equal(check("23.0.0").status, "pass");
  put(dir, "package.json", JSON.stringify({ engines: { node: ">=22 <24" } }));
  assert.equal(check("25.0.0").status, "warn", "unsupported ranges must remain unverified");
});

test("doctor checks the MCP SDK entry used by the project", (t) => {
  const dir = fixture(t);
  skillTree(dir);
  put(dir, "package.json", JSON.stringify({ devDependencies: { "@modelcontextprotocol/sdk": "1.32.2" } }));
  put(dir, "node_modules/@modelcontextprotocol/sdk/package.json", JSON.stringify({ exports: { ".": "./missing.js", "./server/index.js": "./server.js" } }));
  const check = () => diagnose({ root: dir }).checks.find((c) => c.id === "runtime.dependencies");
  assert.equal(check().status, "fail");
  put(dir, "node_modules/@modelcontextprotocol/sdk/server.js", "");
  assert.equal(check().status, "pass");
});

test("doctor parses real YAML and rejects colon descriptions and duplicate keys", (t) => {
  const dir = fixture(t);
  skillTree(dir);
  assert.equal(diagnose({ root: dir }).ok, true);
  put(dir, ".claude/skills/demo/SKILL.md", "---\nname: demo\ndescription: Use when debugging: demo.\n---\n");
  let result = diagnose({ root: dir });
  assert.equal(result.ok, false);
  assert.equal(result.checks.find((c) => c.id === "skills.demo.yaml").status, "fail");
  put(dir, ".claude/skills/demo/SKILL.md", "---\nname: demo\nname: other\ndescription: Use when testing\n---\n");
  result = diagnose({ root: dir });
  assert.ok(result.checks.find((c) => c.id === "skills.demo.yaml").details.codes.includes("DUPLICATE_KEY"));
});

test("doctor detects missing resources and wrong symlinks without repairing them", (t) => {
  const dir = fixture(t);
  skillTree(dir);
  const link = path.join(dir, ".agents/skills/demo");
  fs.unlinkSync(link);
  fs.symlinkSync("../../.claude/skills/absent", link);
  fs.unlinkSync(path.join(dir, ".claude/skills/demo/references/guide.md"));
  const result = diagnose({ root: dir });
  assert.equal(result.ok, false);
  assert.equal(result.checks.find((c) => c.id === "skills.demo.mirror").status, "fail");
  assert.equal(result.checks.find((c) => c.id === "skills.demo.refs.SKILL.md").status, "fail");
  assert.equal(fs.readlinkSync(link), "../../.claude/skills/absent");
});

test("doctor ignores inline and fenced Markdown examples while checking real destinations", (t) => {
  const dir = fixture(t);
  skillTree(dir);
  const guide = ".claude/skills/demo/references/guide.md";
  put(dir, ".claude/skills/demo/references/example image.svg", "");
  const examples = [
    "Example: `- [<what>](<link>) — <the exact decision>`.",
    "Example: `` `[link](nested-example.md)` and",
    "![image](multiline-example.svg) ``.",
    "",
    "   ````md",
    "[link](fenced-example.md)",
    "   ```",
    "![image](still-fenced.svg)",
    "   ````",
    "~~~ markdown",
    "[link](tilde-example.md)",
    "~~~~",
    "[Valid `guide`](guide.md 'Guide title') and ![Image](<example image.svg> \"`Image title`\")",
    "",
  ];
  const check = () => diagnose({ root: dir }).checks.find((c) => c.id === "skills.demo.refs.references/guide.md");
  put(dir, guide, examples.join("\n"));
  assert.equal(check().status, "pass");

  put(dir, guide, [...examples,
    "`[Example](same-line-example.md)` [Missing](<missing guide.md> 'Link title').",
    "Unmatched ` and ![Missing](missing.svg \"Image title\").",
    "",
    "\\` [Escaped opener](missing-after-escape.md) `",
    "",
    "[Backtick in a destination](<missing`file`.md>)",
  ].join("\n"));
  const result = check();
  assert.equal(result.status, "fail");
  assert.deepEqual(result.details.missing, ["missing guide.md", "missing.svg", "missing-after-escape.md", "(unnamed)"]);
});

test("doctor diagnoses supplied host capabilities and conflicting connector metadata without leaking credentials", (t) => {
  const dir = fixture(t);
  skillTree(dir);
  const catalog = { tools: [{ name: "browser_use_run" }], skills: [{ name: "work-pets:create-pet", available: false }], connectors: [{
    dependenciesResult: { source_plugin_id: "drive", source_plugin_installed: true, source_plugin_user_enabled: true },
    permissionsResults: [{ app_id: "drive", status: "not_installed" }],
    token: "SECRET_SHOULD_NOT_APPEAR",
  }] };
  const result = diagnose({ root: dir, catalog });
  assert.ok(result.checks.some((c) => c.id === "session.BROWSER_PRIMITIVES_ABSENT"));
  assert.equal(result.checks.find((c) => c.id === "session.skill.0.resources").status, "warn");
  assert.equal(result.checks.find((c) => c.id === "session.connector.0").details.state, "conflict");
  assert.doesNotMatch(JSON.stringify(result), /SECRET_SHOULD_NOT_APPEAR/);
});

test("doctor keeps remote skill locators unverified and resolves local resources relative to inspected root", (t) => {
  const dir = fixture(t);
  skillTree(dir);
  const local = ".claude/skills/demo/SKILL.md";
  const result = diagnose({ root: dir, catalog: { tools: [], skills: [
    { name: "remote", path: "skill://demo/SKILL.md", resources: [{ path: "skill://demo/references.md" }] },
    { name: "local", path: local, resources: [{ path: ".claude/skills/demo/references/guide.md" }] },
    { name: "file-url", path: pathToFileURL(path.join(dir, local)).href },
    { name: "explicit-missing", path: "skill://demo/SKILL.md", resources: [{ uri: "skill://demo/guide.md", exists: false }] },
    { name: "explicit-failed", path: "skill://demo/SKILL.md", resources: [{ uri: "skill://demo/guide.md", status: "failed" }] },
    { name: "missing-local", path: ".claude/skills/demo/absent.md" },
    { name: "failed-read", path: "skill://demo/SKILL.md", resources: [{ uri: "skill://demo/guide.md", ok: false }] },
  ] } });
  const checks = result.checks.filter((c) => /^session\.skill\.\d+\.resources$/.test(c.id));
  assert.equal(checks[0].details.state, "unverified");
  assert.equal(checks[0].details.remoteResources, 2);
  assert.equal(checks[0].message, "Remote skill resource locators remain unverified; no filesystem lookup or remote request was made");
  assert.equal(checks[1].details.state, "local-present");
  assert.equal(checks[1].status, "pass");
  assert.equal(checks[2].details.state, "local-present");
  for (const check of checks.slice(3)) {
    assert.equal(check.details.state, "missing");
    assert.equal(check.status, "warn");
  }
});

test("doctor help and tree JSON CLI stay read-only and reject unknown flags", (t) => {
  const dir = fixture(t);
  skillTree(dir);
  const script = path.join(ROOT, "tools/check/doctor.mjs");
  assert.equal(run("node", [script, "--help"]).status, 0);
  assert.equal(run("node", [script, "--boot"]).status, 2);
  const before = fs.readdirSync(dir).sort();
  const result = run("node", [script, "--tree", "--json", "--root", dir]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).mode, "tree");
  assert.deepEqual(fs.readdirSync(dir).sort(), before);
});

test("guard blocks edits enclosing generated spans and new generated-script insertions; large stdin stays usable", (t) => {
  const dir = fixture(t);
  const fakeBin = path.join(dir, "bin");
  put(dir, "bin/git", '#!/bin/sh\ncase "$*" in *--show-toplevel*) printf "%s\\n" "$APEX_TEST_ROOT" ;; esac\n', true);
  const env = { ...cleanEnv(), PATH: fakeBin + path.delimiter + process.env.PATH, APEX_TEST_ROOT: dir };
  const hook = path.join(ROOT, ".claude/hooks/protect-files.sh");
  const guard = (tool_name, tool_input) => run("bash", [hook], { input: JSON.stringify({ tool_name, tool_input }), env });
  const shell = "before\n<!-- @gen-shell:test -->\nGENERATED\n<!-- @gen-shell:end -->\nafter\n";
  const file = put(dir, "index.html", shell);
  assert.equal(guard("Edit", { file_path: file, old_string: shell, new_string: "replaced" }).status, 2);
  assert.equal(guard("MultiEdit", { file_path: file, edits: [{ old_string: shell, new_string: "replaced" }] }).status, 2);
  const pkg = put(dir, "package.json", '{"scripts": {"test:guards":"node old"}}');
  assert.equal(guard("Edit", { file_path: pkg, old_string: '"scripts": {', new_string: '"scripts": {"test:new.group":"node new",' }).status, 2);
  assert.equal(guard("Edit", { file_path: pkg, old_string: "node old", new_string: "node changed" }).status, 2, "value-only edits must compare generated maps");
  assert.equal(guard("Edit", { file_path: pkg, old_string: '"scripts": {', new_string: '"scripts": {"test\\u003anew":"node new",' }).status, 2, "escaped JSON key must not bypass guard");
  assert.equal(guard("Edit", { file_path: pkg, old_string: '"scripts": {', new_string: '"scripts": {"serve":"node server",' }).status, 0);
  assert.equal(guard("Write", { file_path: file, content: shell + "x".repeat(400000) }).status, 0, "unchanged generated blocks with a large Write must not hit exec env limits");
  assert.equal(guard("Write", { file_path: file, content: shell.replace("GENERATED", "CHANGED") + "x".repeat(400000) }).status, 2);
});

test("mirror check detects broken/wrong existing links, repair replaces them, copies are checked for drift", (t) => {
  const dir = fixture(t);
  skillTree(dir);
  const script = put(dir, "tools/env/mirror-skills.sh", fs.readFileSync(path.join(ROOT, "tools/env/mirror-skills.sh")));
  const link = path.join(dir, ".agents/skills/demo");
  fs.unlinkSync(link);
  fs.symlinkSync("../../.claude/skills/absent", link);
  assert.equal(run("bash", [script, "--check"]).status, 1);
  assert.equal(run("bash", [script]).status, 0);
  assert.equal(fs.readlinkSync(link), "../../.claude/skills/demo");
  assert.equal(run("bash", [script, "--check"]).status, 0);
  assert.equal(run("bash", [script, "--copy"]).status, 0);
  assert.equal(run("bash", [script, "--check"]).status, 0);
  put(dir, ".agents/skills/demo/references/guide.md", "stale");
  assert.equal(run("bash", [script, "--check"]).status, 1);
});

test("Chromium PATH discovery and harness agree, ignore nonexecutables, and retain explicit precedence", (t) => {
  const dir = fixture(t);
  put(dir, "bin/chromium", "unused", false);
  const found = put(dir, "bin/google-chrome-stable", "#!/bin/sh\nexit 99\n", true);
  const opts = { env: { PATH: path.join(dir, "bin"), HOME: dir }, roots: [], systemPaths: [] };
  assert.deepEqual(resolveChromium(opts), { path: found, source: "PATH:google-chrome-stable" });
  assert.equal(pickChromium(opts), found);
  assert.equal(resolveChromium({ ...opts, env: { ...opts.env, PW_CHROMIUM: "/explicit" } }).path, "/explicit");
  const native = put(dir, "usr/lib/chromium/chromium", "\x7fELF", true);
  const nativeOpts = { ...opts, systemPaths: [found, native], nativeOnly: true };
  assert.deepEqual(resolveChromium(nativeOpts), { path: native, source: "system" });
  assert.equal(resolveChromium({ ...nativeOpts, env: { ...opts.env, PW_CHROMIUM: found } }).path, found);
});

test("browser cache selection falls back from nonwritable preferred and shared directories", () => {
  const env = { HOME: "/home/example", PLAYWRIGHT_BROWSERS_PATH: "/unwritable", XDG_CACHE_HOME: "/writable/user-cache" };
  assert.equal(browserCachePath({ env, writable: (p) => p.startsWith("/writable/") }), "/writable/user-cache/ms-playwright");
  assert.equal(browserCachePath({ env, writable: () => false }), undefined);
});

test("doctor reports unusable configured browser cache and the selected fallback", (t) => {
  const dir = fixture(t);
  skillTree(dir);
  const result = diagnose({ root: dir, env: { ...cleanEnv(), HOME: dir, PLAYWRIGHT_BROWSERS_PATH: "/dev/null/not-a-directory" } });
  const cache = result.checks.find((c) => c.id === "runtime.browser-cache");
  assert.equal(cache.status, "warn");
  assert.equal(cache.details.configuredWritable, false);
  assert.equal(cache.details.configured, "/dev/null/not-a-directory");
  assert.equal(cache.details.fallback, true);
  assert.notEqual(cache.details.selected, cache.details.configured);
});

test("doctor preflight requires the pinned full Chromium executable in the configured cache", (t) => {
  const root = fixture(t);
  skillTree(root);
  const revision = browsersJsonRevision();
  const configuredCache = path.join(root, "cache");
  const fallback = put(root, "bin/chromium", "system", true);
  const env = cleanEnv({ HOME: root, CHROME: fallback, PLAYWRIGHT_BROWSERS_PATH: configuredCache });
  const inspect = (browserPreflight) => diagnose({ root, env, browserPreflight }).checks
    .find(({ id }) => id === "runtime.browser-preflight");
  assert.equal(inspect(), undefined);
  const read = () => {
    const { status, details } = inspect(true);
    return { status, ...details };
  };

  const missingCache = read();
  const cacheCreated = fs.existsSync(configuredCache);
  put(configuredCache, "chromium-0/chrome-linux64/chrome", "old full build", true);
  put(configuredCache, `chromium_headless_shell-${revision}/chrome-headless-shell-linux64/chrome-headless-shell`, "shell", true);
  const fallbackOnly = read();
  const executable = put(configuredCache, `chromium-${revision}/chrome-linux64/chrome`, "full build");
  const nonExecutable = read();
  fs.chmodSync(executable, 0o755);
  const pinned = read();
  fs.unlinkSync(executable);
  fs.symlinkSync(fallback, executable);
  const linkedFallback = read();

  const unavailable = { status: "warn", configuredExists: true, revision, pinnedExecutable: false, liveGraphicsVerified: false };
  assert.deepEqual({ missingCache, cacheCreated, fallbackOnly, nonExecutable, pinned, linkedFallback }, {
    missingCache: { ...unavailable, configuredExists: false },
    cacheCreated: false,
    fallbackOnly: unavailable,
    nonExecutable: unavailable,
    pinned: { ...unavailable, status: "pass", pinnedExecutable: true },
    linkedFallback: unavailable,
  });
});

test("doctor CLI reports browser preflight in JSON and text", (t) => {
  const root = fixture(t);
  skillTree(root);
  const revision = browsersJsonRevision();
  put(root, `chromium-${revision}/chrome-linux64/chrome`, "full build", true);
  const args = [path.join(ROOT, "tools/check/doctor.mjs"), "--root", root, "--browser-preflight"];
  const options = { env: cleanEnv({ PLAYWRIGHT_BROWSERS_PATH: root }) };
  const json = run(process.execPath, [...args, "--json"], options);
  const plain = run(process.execPath, args, options);
  const report = JSON.parse(json.stdout);
  const check = report.checks.find(({ id }) => id === "runtime.browser-preflight");
  assert.deepEqual(check.details, { configuredExists: true, revision, pinnedExecutable: true, liveGraphicsVerified: false });
  assert.deepEqual([json.status, plain.status, plain.stdout.includes(`PASS ${check.id}: ${check.message}`)], [0, 0, true]);
});

test("daemon health requires service/root identity, missing tmux is actionable, failed stop retains state", (t) => {
  const dir = fixture(t);
  const code = `import importlib.util, json, os, subprocess\nfrom pathlib import Path\nfrom argparse import Namespace\nspec=importlib.util.spec_from_file_location("probe", ${JSON.stringify(path.join(ROOT, "tools/mcp/probe-mcp.py"))})\np=importlib.util.module_from_spec(spec); spec.loader.exec_module(p)\np.CHROME_DAEMON_STATE=Path(os.environ["APEX_TEST_ROOT"])/"state"\np.CHROME_DAEMON_STATE.write_text("1234")\nclass Response:\n status=200\n def __enter__(self): return self\n def __exit__(self,*a): pass\n def read(self,*a): return json.dumps(health).encode()\nhealth={"ok":True}\np.urllib.request.urlopen=lambda *a,**kw: Response()\nassert p.daemon_port() is None\nhealth={"ok":True,"service":"apex-probe-chrome","rootId":"other-root"}\nassert p.daemon_port() is None\nhealth["rootId"]=p.CHROME_DAEMON_ID\nassert p.daemon_port()==1234\np.daemon_port=lambda:None\np.shutil.which=lambda name:None\nassert p.cmd_chrome_start(Namespace(port=1234))==1\nassert p.cmd_chrome_stop(Namespace())==1\nassert p.CHROME_DAEMON_STATE.exists()\np.daemon_port=lambda:1234\np._tmux=lambda *a:subprocess.CompletedProcess(a,1,"","denied")\nimport time\ntime.sleep=lambda n:None\nassert p.cmd_chrome_stop(Namespace())==1\nassert p.CHROME_DAEMON_STATE.exists()\np.daemon_port=lambda:None\nassert p.cmd_chrome_stop(Namespace())==1\nassert p.CHROME_DAEMON_STATE.exists()\np._tmux=lambda *a:subprocess.CompletedProcess(a,1,"","can\'t find session: absent")\nassert p.cmd_chrome_stop(Namespace())==0\nassert not p.CHROME_DAEMON_STATE.exists()\nprint("daemon safety passed")\n`;
  const result = run("python3", ["-c", code], { env: { ...cleanEnv(), APEX_TEST_ROOT: dir, PYTHONDONTWRITEBYTECODE: "1" } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "stopped (if it was running)\ndaemon safety passed\n");
  assert.match(result.stderr, /tmux is required/);
});

test("daemon invalid port is rejected before a browser can start", () => {
  const result = run("python3", [path.join(ROOT, "tools/mcp/probe-mcp.py"), "chrome-daemon", "--port", "-1"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /port must be between/);
});

test("Lightsail preflight pins both offered keys before authentication and removes its identity", (t) => {
  const directory = fixture(t);
  const trace = path.join(directory, "trace");
  const script = path.join(ROOT, "tools/env/apex-lightsail-preflight.py");
  const gatewaySha = "a".repeat(40);
  const captureSha = "b".repeat(40);
  const gatewayPin = `SHA256:${"a".repeat(43)}`;
  const capturePin = `SHA256:${"b".repeat(43)}`;
  const body = `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
if (process.env.APEX_SSH_PRIVATE_KEY) process.exit(98);
if (path.basename(process.argv[1]).startsWith("ssh-keygen")) {
  const file = args[args.indexOf("-f") + 1];
  if (args.includes("-y")) {
    const key = fs.readFileSync(file, "utf8");
    if ((fs.statSync(file).mode & 0o777) !== 0o600 || !key.includes("\\nfixture\\n")) process.exit(99);
  } else {
    const host = fs.readFileSync(file, "utf8");
    const pin = host.endsWith(".2") ? ${JSON.stringify(capturePin)} : ${JSON.stringify(gatewayPin)};
    console.log("256 " + pin + " " + host + " (ED25519)");
  }
} else {
  const host = args.find((arg) => arg.startsWith("ubuntu@")).split("@")[1];
  const file = args.find((arg) => arg.startsWith("UserKnownHostsFile=")).split("=")[1];
  if (args.includes("StrictHostKeyChecking=accept-new")) {
    if (args.includes("-i") || !args.includes("PubkeyAuthentication=no")) process.exit(97);
    fs.writeFileSync(file, host);
    fs.appendFileSync(process.env.FIXTURE_TRACE, "offer " + host + "\\n");
    process.exit(255);
  }
  const identity = args[args.indexOf("-i") + 1];
  if (!args.includes("StrictHostKeyChecking=yes") || !fs.existsSync(identity)) process.exit(96);
  fs.appendFileSync(process.env.FIXTURE_TRACE, "auth " + host + " " + identity + "\\n");
  const capture = host.endsWith(".2");
  console.log(["worker.test", host, "/srv/apex", capture ? ${JSON.stringify(captureSha)} : ${JSON.stringify(gatewaySha)},
    "clean", capture ? "held" : "clear", capture ? "1" : "0"].join("\\n"));
}
`;
  for (const binary of ["ssh", "ssh-keygen"]) {
    const fixture = path.join(directory, `${binary}.cjs`);
    fs.writeFileSync(fixture, body, { mode: 0o700 });
    fs.symlinkSync(fixture, path.join(directory, binary));
  }
  const invoke = (overrides = {}) => {
    fs.writeFileSync(trace, "");
    const env = { ...cleanEnv(), PATH: `${directory}${path.delimiter}${process.env.PATH}`, FIXTURE_TRACE: trace,
      APEX_SSH_PRIVATE_KEY: "-----BEGIN OPENSSH PRIVATE KEY----- fixture -----END OPENSSH PRIVATE KEY-----",
      APEX_SSH_USER: "ubuntu", APEX_GATEWAY_HOST: "100.64.0.1", APEX_CAPTURE_HOST: "100.64.0.2",
      APEX_GATEWAY_ED25519_SHA256: gatewayPin, APEX_CAPTURE_ED25519_SHA256: capturePin, ...overrides };
    const run = spawnSync("python3", [script, "--gateway-sha", gatewaySha, "--capture-sha", captureSha],
      { env, encoding: "utf8", timeout: 10_000 });
    assert.ifError(run.error);
    assert.equal(run.stderr, "");
    return { status: run.status, receipt: JSON.parse(run.stdout), trace: fs.readFileSync(trace, "utf8").trim().split("\n") };
  };

  const ready = invoke();
  assert.equal(ready.status, 0, JSON.stringify(ready.receipt));
  assert.deepEqual(ready.receipt.workers.map(({ state, checkoutBrowserLockPresent, browserProcesses }) =>
    [state, checkoutBrowserLockPresent, browserProcesses]), [["ready", false, 0], ["ready", true, 1]]);
  for (const recorded of ready.trace.filter((line) => line.startsWith("auth "))) {
    assert.equal(fs.existsSync(recorded.split(" ")[2]), false);
  }

  const mismatch = invoke({ APEX_GATEWAY_ED25519_SHA256: capturePin });
  assert.equal(mismatch.status, 1);
  assert.deepEqual(mismatch.receipt.workers.map(({ state }) => state), ["host_key_mismatch", "ready"]);
  assert.equal(mismatch.trace.some((line) => line.startsWith("auth 100.64.0.1 ")), false);
  assert.ok(mismatch.trace.some((line) => line.startsWith("auth 100.64.0.2 ")));
});
