// environment-json.test.mjs — repo Cloud Agent bootstrap contract.
import "../helpers/git-fixture-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { ROOT } from "../helpers/root.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

const ENV_JSON = path.join(ROOT, ".cursor/environment.json");
const MCP_JSON = path.join(ROOT, ".mcp.json");

// Exercise the shipped shell scripts with real, offline npm dependency parsing.
// Only installation, browser discovery and apt are stubbed; no network/browser.
function installFixture(t) {
  const scratch = path.join(ROOT, "scratch");
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, "install-deps-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (rel, text, executable = false) => {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    if (executable) fs.chmodSync(file, 0o755);
    return file;
  };
  for (const name of ["install-browsers.sh", "cloud-agent-install.sh"]) {
    put(`tools/env/${name}`, fs.readFileSync(path.join(ROOT, "tools/env", name), "utf8"));
  }
  const deps = { playwright: "1.0.0", sharp: "1.0.0", "@playwright/test": "1.0.0", espree: "1.0.0" };
  put("package.json", JSON.stringify({ name: "bootstrap-fixture", version: "1.0.0", devDependencies: deps }));
  for (const name of Object.keys(deps)) {
    put(`node_modules/${name}/package.json`, JSON.stringify({ name, version: "1.0.0" }));
    put(`node_modules/${name}/index.js`, "module.exports = {};\n");
  }
  const browser = put("browser", "#!/bin/sh\nexit 99\n", true);
  put("tools/lib/chromium-path.mjs", `const browser = ${JSON.stringify(browser)};
const cache = ${JSON.stringify(path.join(dir, "cache"))};
export function fullChromiumPath() { return browser; }
export function browserCachePath() { return cache; }
if (import.meta.url === \`file://\${process.argv[1]}\`) {
  const flag = process.argv[2];
  if (flag === "--cache-path") console.log(cache);
  else if (flag === "--path") console.log(browser);
  process.exit(flag === "--cache-path" || flag === "--path" ? 0 : 2);
}
`);
  const npm = spawnSync("which", ["npm"], { encoding: "utf8" });
  assert.equal(npm.status, 0, "npm is required to validate bootstrap fixtures");
  put("bin/npm", `#!/bin/sh
case "$1" in
  install)
    printf 'install\\n' >> "$APEX_TEST_CALLS"
    case " $* " in *' --include=dev '*) ;; *) exit 98 ;; esac
    if [ "$APEX_TEST_REPAIR" = 1 ]; then
      mkdir -p node_modules/espree
      printf '{"name":"espree","version":"1.0.0"}' > node_modules/espree/package.json
      printf 'module.exports = {};' > node_modules/espree/index.js
    fi
    exit "$APEX_TEST_INSTALL_EXIT" ;;
  *) exec "$APEX_TEST_REAL_NPM" "$@" ;;
esac
`, true);
  put("bin/sleep", "#!/bin/sh\nexit 0\n", true);
  put("bin/dpkg", "#!/bin/sh\nexit 0\n", true);
  // The install logs out stored gh users when GH_TOKEN is set. This stub is
  // the only gh on PATH, so the fixture never touches the host's hosts.yml.
  put("bin/gh", `#!/bin/sh
if [ "$1" = auth ] && [ "$2" = status ]; then
  printf '%s\\n' '{"hosts":{"github.com":[{"login":"brycejmurrin","active":true,"tokenSource":"GH_TOKEN"}]}}'
fi
exit 0
`, true);
  const calls = path.join(dir, "calls");
  const env = { ...cleanEnv(), PATH: path.join(dir, "bin") + path.delimiter + process.env.PATH,
    // Snapshots must include dev tooling even on hosts configured for production.
    NODE_ENV: "production", npm_config_cache: path.join(dir, "npm-cache"),
    APEX_TEST_REAL_NPM: npm.stdout.trim(), APEX_TEST_CALLS: calls,
    APEX_TEST_REPAIR: "0", APEX_TEST_INSTALL_EXIT: "1",
    APEX_SKIP_CHROME_MCP_CLONE: "1", APEX_SKIP_TINYFISH_SETUP: "1" };
  return { dir, put, run: (name = "install-browsers.sh", extra = {}, args = []) => spawnSync("bash", [path.join(dir, "tools/env", name), ...args],
    { cwd: dir, encoding: "utf8", timeout: 15000, env: { ...env, ...extra } }),
    installs: () => fs.existsSync(calls) ? fs.readFileSync(calls, "utf8").trim().split("\n").length : 0 };
}

test("browser bootstrap reuses a complete dependency tree without installing or launching Chromium", (t) => {
  const f = installFixture(t);
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(r.stdout.includes("skipping npm install"), r.stdout);
  assert.equal(f.installs(), 0);
});

for (const defect of ["missing", "hollow", "incompatible"]) {
  test(`browser bootstrap rejects ${defect} tooling outside the three browser sentinels`, (t) => {
    const f = installFixture(t);
    const pkg = path.join(f.dir, "node_modules/espree");
    fs.rmSync(pkg, { recursive: true });
    if (defect === "hollow") fs.mkdirSync(pkg);
    if (defect === "incompatible") f.put("node_modules/espree/package.json", '{"name":"espree","version":"2.0.0"}');
    const r = f.run();
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.ok(r.stderr.includes("node_modules is incomplete"), r.stderr);
    assert.ok(r.stderr.includes("espree"), "retain the rejected dependency in failure diagnostics:\n" + r.stderr);
    assert.equal(f.installs(), 4, "preserve bounded retry policy");
    assert.doesNotMatch(r.stdout, /Chromium ready/);
  });
}

test("browser bootstrap validates recovery, including npm reporting failure after repairing packages", (t) => {
  for (const exit of ["0", "1"]) {
    const f = installFixture(t);
    fs.rmSync(path.join(f.dir, "node_modules/espree"), { recursive: true });
    const r = f.run("install-browsers.sh", { APEX_TEST_REPAIR: "1", APEX_TEST_INSTALL_EXIT: exit });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(f.installs() > 0);
    assert.ok(r.stdout.includes("Chromium ready"), r.stdout);
    if (exit === "1") assert.ok(r.stdout.includes("npm reported failure"), r.stdout);
  }
});

test("cloud bootstrap cannot accept partial dependencies through its browser fallback", (t) => {
  const f = installFixture(t);
  f.put("tools/env/install-browsers.sh", "#!/bin/sh\nexit 1\n");
  fs.rmSync(path.join(f.dir, "node_modules/espree"), { recursive: true });
  let r = f.run("cloud-agent-install.sh");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /install complete/);
  f.put("node_modules/espree/package.json", '{"name":"espree","version":"1.0.0"}');
  r = f.run("cloud-agent-install.sh");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(r.stdout.includes("npm ready, browsers deferred"), r.stdout);
});

/** D·W14a: Cursor Cloud PATH puts /exec-daemon before nvm; npm's env-node shebang
 *  then defaults prefix to /. Guard the cure lives in cloud-agent-install.sh. */
test("cloud-agent-install cures npm prefix=/ before any npm use (D·W14a)", () => {
  const src = fs.readFileSync(path.join(ROOT, "tools/env/cloud-agent-install.sh"), "utf8");
  // Behaviour pins via .test / includes — not assert.match (#1682 ratchet).
  for (const needle of [
    "ensure_npm_prefix", "nvm.sh", "nvm use", "/usr/local/cargo/bin",
    "npm config get prefix", "--check-npm-prefix",
  ]) {
    assert.ok(src.includes(needle), `cloud-agent-install.sh must contain ${needle}`);
  }
  assert.ok(src.includes("prefix is '${prefix"), "loud fail must print the bad prefix");
  // Never pin prefix= into ~/.npmrc — nvm rejects it.
  assert.ok(!src.includes("printf 'prefix="), "must not write prefix= via printf");
  assert.ok(!/echo ["']prefix=/.test(src), "must not echo prefix= into an npmrc");
  // Cure must run on the install path before the install-browsers invocation.
  const installCall = src.search(/\nif ! bash "\$ROOT\/tools\/env\/install-browsers\.sh"/);
  const ensureCall = src.lastIndexOf("\nensure_npm_prefix\n", installCall);
  assert.ok(installCall > 0 && ensureCall > 0 && ensureCall < installCall,
    "ensure_npm_prefix must run on the install path before install-browsers.sh");
});

test("cloud-agent-install --check-npm-prefix leaves npm prefix off /", (t) => {
  // The script hard-codes /usr/local/cargo/bin (and /etc/npmrc, /usr/local/etc/npmrc) with no
  // env or argument override, and this test used to unlink the REAL /usr/local/cargo/bin/node to
  // reproduce the bug. Run a copy instead, with those machine paths pointed into a temp fixture,
  // so the test never touches the host. The substitutions are asserted to hit, so a drift in the
  // shipped script fails here rather than silently testing the real paths again.
  const scratch = path.join(ROOT, "scratch");
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, "npm-prefix-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cargoBin = path.join(dir, "cargo-bin");
  fs.mkdirSync(cargoBin);
  fs.mkdirSync(path.join(dir, "tools/env"), { recursive: true });
  const REAL_CARGO = '"/usr/local/cargo/bin"';
  const REAL_NPMRCS = '"$HOME/.npmrc" /etc/npmrc /usr/local/etc/npmrc';
  const shipped = fs.readFileSync(path.join(ROOT, "tools/env/cloud-agent-install.sh"), "utf8");
  assert.ok(shipped.includes(`local cargo_bin=${REAL_CARGO}`), "fixture: cargo_bin assignment moved; update this test");
  assert.ok(shipped.includes(`for npmrc in ${REAL_NPMRCS}; do`), "fixture: npmrc loop moved; update this test");
  const script = path.join(dir, "tools/env/cloud-agent-install.sh");
  fs.writeFileSync(script, shipped
    .replace(`local cargo_bin=${REAL_CARGO}`, `local cargo_bin=${JSON.stringify(cargoBin)}`)
    .replace(`for npmrc in ${REAL_NPMRCS}; do`,
      `for npmrc in ${JSON.stringify(path.join(dir, "home.npmrc"))} ${JSON.stringify(path.join(dir, "etc.npmrc"))}; do`));
  const cargoNode = path.join(cargoBin, "node");
  const rest = (process.env.PATH || "").split(path.delimiter)
    .filter((p) => p && p !== "/usr/local/cargo/bin" && p !== cargoBin && p !== "/exec-daemon");
  // Pre-cure Cloud bug: /exec-daemon before nvm, no cargo node link on PATH.
  const brokenPath = ["/exec-daemon", ...rest].join(path.delimiter);
  // Post-cure Cloud PATH: cargo bin stays first (where the install links nvm's node).
  const cloudPath = [cargoBin, "/exec-daemon", ...rest].join(path.delimiter);
  const scrub = { npm_config_prefix: undefined, npm_config_global_prefix: undefined };
  const before = spawnSync("npm", ["config", "get", "prefix"], {
    encoding: "utf8", env: { ...cleanEnv(), PATH: brokenPath, ...scrub },
  });
  const r = spawnSync("bash", [script, "--check-npm-prefix"], {
    cwd: dir, encoding: "utf8", timeout: 30000,
    env: { ...cleanEnv(), PATH: brokenPath, ...scrub },
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const okLine = r.stdout.split("\n").find((line) => line.startsWith("npm prefix ok:"));
  assert.ok(okLine, r.stdout + r.stderr);
  const reported = okLine.replace(/^npm prefix ok:\s*/, "").split(/\s/)[0];
  assert.notEqual(reported, "/", `cure reported prefix=/:\n${r.stdout}`);
  assert.ok(reported.length > 1 && reported.startsWith("/"), `expected an absolute nvm prefix, got ${reported}`);
  // Durable check: with Cloud's PATH (cargo bin first) the linked node keeps prefix off /.
  const after = spawnSync("npm", ["config", "get", "prefix"], {
    encoding: "utf8", env: { ...cleanEnv(), PATH: cloudPath, ...scrub },
  });
  assert.equal(after.status, 0, after.stderr);
  assert.notEqual(after.stdout.trim(), "/",
    `prefix still / after cure (before=${before.stdout.trim()})`);
  if (fs.existsSync("/exec-daemon/node")) {
    assert.equal(before.stdout.trim(), "/", "precondition: exec-daemon shadow yields prefix=/");
    assert.ok(fs.existsSync(cargoNode), "cure must leave the cargo-bin node link");
  }
});

test("browser bootstrap plan does not install even with missing dependencies", (t) => {
  const f = installFixture(t);
  fs.rmSync(path.join(f.dir, "node_modules"), { recursive: true });
  const r = f.run("install-browsers.sh", {}, ["--plan"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(r.stdout.includes("cache:"), r.stdout);
  assert.equal(f.installs(), 0);
});

/** Full launch string Cursor allowlists match (command + args joined). */
function mcpLaunch(row) {
  return [row.command, ...(row.args || [])].join(" ");
}

/** Glob `*` → `.*` for a single allowlist pattern (Cursor MCP allowlist). */
function patternMatches(pattern, text) {
  const re = new RegExp(
    `^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`,
  );
  return re.test(text);
}

test(".cursor/environment.json exists and bootstraps chrome MCP", () => {
  const env = JSON.parse(fs.readFileSync(ENV_JSON, "utf8"));
  assert.equal(env.name, "Apex 26");
  assert.match(env.install, /cloud-agent-install\.sh/);
  // Cursor ignores terminals when start is absent — keep serve.mjs as the boot server.
  assert.match(String(env.start || ""), /tools\/serve\.mjs/,
    "start must run node tools/serve.mjs so :3456 is up on every Cloud agent boot");
  assert.equal(Object.hasOwn(env, "chromeExecutablePath"), false,
    "do not override the host with a machine-specific /opt path; repository launchers discover Chromium at runtime");
  const names = (env.mcpServerAllowlist || []).map((row) => row.name).sort();
  // Allowlist = committed catalog servers only; removed aliases stay absent.
  assert.deepEqual(names, [
    "apex-lsp",
    "apex-tools",
    "chrome-devtools",
    "js-debugger",
    "playwright-official",
  ]);
});

test("SessionStart reuses a discovered browser and routes missing-browser installs through shared bootstrap", (t) => {
  const scratch = path.join(ROOT, "scratch");
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, "session-bootstrap-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (rel, text, executable = false) => {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    if (executable) fs.chmodSync(file, 0o755);
    return file;
  };
  put("package.json", "{}");
  put("node_modules/.package-lock.json", "{}");
  const calls = path.join(dir, "calls");
  // Stub discovery and installs so this contract needs no browser, npm or network.
  put("bin/node", '#!/bin/sh\ncase "$*" in *chromium-path.mjs*) [ -z "$APEX_TEST_BROWSER" ] || printf "%s\\n" "$APEX_TEST_BROWSER" ;; esac\n', true);
  put("bin/npm", '#!/bin/sh\nprintf "npm\\n" >>"$APEX_TEST_CALLS"\nexit 99\n', true);
  put("bin/git", "#!/bin/sh\nexit 1\n", true);
  const browser = put("browser", '#!/bin/sh\nprintf "browser launched\\n" >>"$APEX_TEST_CALLS"\nexit 99\n', true);
  put("tools/env/install-browsers.sh", '#!/bin/sh\nprintf "browser install\\n" >>"$APEX_TEST_CALLS"\nexit 0\n', true);
  const hook = path.join(ROOT, ".claude/hooks/session-start.sh");
  const env = { ...cleanEnv(), CLAUDE_PROJECT_DIR: dir, PATH: path.join(dir, "bin") + path.delimiter + process.env.PATH,
    APEX_SKIP_SESSION_INSTALL: "", APEX_SKIP_BROWSER_INSTALL: "", APEX_TEST_CALLS: calls, APEX_TEST_BROWSER: browser };
  let result = spawnSync("bash", [hook], { encoding: "utf8", env, timeout: 10000 });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Chromium: present/);
  assert.equal(fs.existsSync(calls), false, "usable browser must not launch, download or invoke npm");
  result = spawnSync("bash", [hook], { encoding: "utf8", env: { ...env, APEX_TEST_BROWSER: "" }, timeout: 10000 });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Chromium: installed/);
  assert.equal(fs.readFileSync(calls, "utf8"), "browser install\n");
  fs.unlinkSync(calls);
  result = spawnSync("bash", [hook], { encoding: "utf8", env: { ...env, APEX_TEST_BROWSER: "", APEX_SKIP_BROWSER_INSTALL: "1" }, timeout: 10000 });
  assert.match(result.stdout, /MISSING \(install skipped\)/);
  assert.equal(fs.existsSync(calls), false);
});

test(".cursor/environment.json allowlist covers every stdio MCP command in .mcp.json", () => {
  const env = JSON.parse(fs.readFileSync(ENV_JSON, "utf8"));
  const cfg = JSON.parse(fs.readFileSync(MCP_JSON, "utf8"));
  const allowByName = new Map((env.mcpServerAllowlist || []).map((row) => [row.name, row.command]));
  // Cursor matches allowlist `command` against the full launch string
  // (command + args joined) with `*` wildcards — not bare "bash".
  // https://cursor.com/docs/enterprise/model-and-integration-management
  const patterns = [];
  for (const row of env.mcpServerAllowlist || []) {
    assert.equal(typeof row.name, "string", "each mcpServerAllowlist row needs a name (dashboard sync drops attach)");
    assert.ok(row.name.length > 0, "mcpServerAllowlist name must be non-empty");
    assert.equal(typeof row.command, "string", `${row.name} allowlist command must be a string pattern`);
    assert.ok(row.command.includes("*"), `${row.name} allowlist command should use a leading * for resolved bash paths`);
    assert.notEqual(row.command, "bash", `${row.name} must not use bare bash (collides across wrappers)`);
    patterns.push(row.command);
  }
  assert.equal(new Set(patterns).size, patterns.length, "each allowlist command pattern must be unique");
  for (const [name, row] of Object.entries(cfg.mcpServers)) {
    assert.ok(allowByName.has(name), `${name} must appear in mcpServerAllowlist by name`);
    assert.equal(row.command, "bash", `${name} catalog command must be bash (script wrappers)`);
    const launch = mcpLaunch(row);
    const pattern = allowByName.get(name);
    assert.ok(
      patternMatches(pattern, launch) || patternMatches(pattern, `/usr/bin/${launch}`) || patternMatches(pattern, `/bin/${launch}`),
      `${name} allowlist pattern ${JSON.stringify(pattern)} must match launch ${JSON.stringify(launch)}`,
    );
    // Guard the old npx playwright slot: pattern must mention the bash wrapper script.
    assert.match(pattern, /tools\/mcp\/.*-mcp\.sh/, `${name} pattern must pin the repo wrapper script`);
  }
  // No orphans: every allowlist name is a catalog server (dashboard aliases
  // belong in Cursor Integrations & MCP, not this file).
  for (const name of allowByName.keys()) {
    assert.ok(cfg.mcpServers[name], `allowlist name ${name} is not in .mcp.json`);
  }
  assert.deepEqual(
    [...allowByName.keys()].sort(),
    ["apex-lsp", "apex-tools", "chrome-devtools", "js-debugger", "playwright-official"],
  );
});

test(".cursor/environment.json plugin allowlist admits browser-use debugging MCP", () => {
  const env = JSON.parse(fs.readFileSync(ENV_JSON, "utf8"));
  const plugins = env.mcpPluginServerAllowlist || [];
  assert.equal(plugins.length, 1, "one optional Cursor plugin MCP (browser-use)");
  const bu = plugins.find((r) => r.name === "browser-use");
  assert.ok(bu, "browser-use row");
  assert.ok(
    patternMatches(bu.command, "uvx --python 3.12 browser-use@latest --cli-mcp"),
    "pattern must admit the plugin mcp.json launch line",
  );
  for (const row of plugins) {
    assert.equal(typeof row.name, "string");
    assert.ok(row.name.length > 0);
    assert.match(row.command, /\*/, `${row.name} plugin pattern uses wildcards`);
  }
});

// GH_TOKEN stays the only gh identity. The sentinel is a fake value; the
// assertion is the whole log, so a leak fails by mismatch and the real token
// is never placed in the child.
test("cloud-agent-install logs out stored gh host logins when GH_TOKEN is set", (t) => {
  const scratch = path.join(ROOT, "scratch");
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, "gh-identity-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const log = path.join(dir, "gh.log");
  const sentinel = "sentinel-token-value-zz";
  const script = path.join(ROOT, "tools/env/cloud-agent-install.sh");
  const writeGh = (body) => {
    fs.writeFileSync(path.join(dir, "gh"), body, { mode: 0o755 });
  };
  writeGh(`#!/bin/sh
printf '%s\\n' "$*" >> ${JSON.stringify(log)}
if [ "$1" = auth ] && [ "$2" = status ]; then
  printf '%s\\n' "$GH_STATUS_JSON"
  exit 0
fi
if [ "$1" = auth ] && [ "$2" = logout ]; then
  if [ -n "\${GH_TOKEN:-}" ] || [ -n "\${GITHUB_TOKEN:-}" ]; then
    printf '%s\\n' env-token-visible >> ${JSON.stringify(log)}
  else
    printf '%s\\n' env-token-hidden >> ${JSON.stringify(log)}
  fi
  exit "\${GH_LOGOUT_RC:-0}"
fi
exit 3
`);
  const run = (statusJson, extra = {}) => {
    fs.rmSync(log, { force: true });
    const env = { ...cleanEnv(), PATH: `${dir}${path.delimiter}${process.env.PATH}`, GH_STATUS_JSON: statusJson, ...extra };
    if (!Object.hasOwn(extra, "GH_TOKEN")) env.GH_TOKEN = sentinel;
    env.GITHUB_TOKEN = extra.GITHUB_TOKEN === undefined ? sentinel : extra.GITHUB_TOKEN;
    return spawnSync("bash", [script, "--check-gh-identity"], { encoding: "utf8", env, timeout: 15000 });
  };
  const readLog = () => fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "";
  const both = '{"hosts":{"github.com":[{"login":"brycejmurrin","active":true,"tokenSource":"GH_TOKEN"},{"login":"cursor","active":false,"tokenSource":"/tmp/hosts.yml"},{"login":"other","active":false,"tokenSource":"keyring"}],"ghe.example":[{"login":"cursor","active":false,"tokenSource":"keyring"}]}}';
  const loggedOut = run(both);
  assert.equal(loggedOut.status, 0, loggedOut.stdout + loggedOut.stderr);
  assert.equal(loggedOut.stdout, [
    "logged out stored gh host login cursor@github.com; GH_TOKEN stays the active identity",
    "logged out stored gh host login other@github.com; GH_TOKEN stays the active identity",
    "logged out stored gh host login cursor@ghe.example; GH_TOKEN stays the active identity",
    "",
  ].join("\n"));
  assert.equal(loggedOut.stderr, "");
  assert.equal(readLog(), [
    "auth status --json hosts",
    "auth logout --hostname github.com --user cursor",
    "env-token-hidden",
    "auth logout --hostname github.com --user other",
    "env-token-hidden",
    "auth logout --hostname ghe.example --user cursor",
    "env-token-hidden",
    "",
  ].join("\n"));
  const onlyToken = run('{"hosts":{"github.com":[{"login":"brycejmurrin","active":true,"tokenSource":"GH_TOKEN"}]}}');
  assert.equal(onlyToken.status, 0, onlyToken.stdout + onlyToken.stderr);
  assert.equal(onlyToken.stdout, "");
  assert.equal(onlyToken.stderr, "");
  assert.equal(readLog(), "auth status --json hosts\n");
  const unset = run("{}", { GH_TOKEN: "", GITHUB_TOKEN: "" });
  assert.equal(unset.status, 0, unset.stdout + unset.stderr);
  assert.equal(unset.stdout, "");
  assert.equal(readLog(), "");
  const failed = run(both, { GH_LOGOUT_RC: "1" });
  assert.equal(failed.status, 0, failed.stdout + failed.stderr);
  assert.equal(failed.stdout, "");
  assert.equal(failed.stderr, [
    "WARN: could not log out stored gh host login cursor@github.com",
    "WARN: could not log out stored gh host login other@github.com",
    "WARN: could not log out stored gh host login cursor@ghe.example",
    "",
  ].join("\n"));
});

const DEPLOY_BRANCH = "claude/f1-game-project-26h3ng";

// A local origin, so the fetch is the real `git fetch origin <deploy>` with no network.
// Each case gets its own repo: work is on the deploy branch at an older commit, origin is at the tip.
function setupDeployRepo(t) {
  const scratch = path.join(ROOT, "scratch");
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, "deploy-tip-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bare = path.join(dir, "origin.git");
  const work = path.join(dir, "work");
  const env = {
    ...cleanEnv(),
    GIT_AUTHOR_NAME: "Tip Test", GIT_AUTHOR_EMAIL: "tip@example.com",
    GIT_COMMITTER_NAME: "Tip Test", GIT_COMMITTER_EMAIL: "tip@example.com",
  };
  const git = (args, cwd = work) => {
    const r = spawnSync("git", args, { cwd, encoding: "utf8", env });
    assert.equal(r.status, 0, `git ${args.join(" ")}\n${r.stdout}\n${r.stderr}`);
    return r.stdout.trim();
  };
  git(["init", "--bare", "-b", DEPLOY_BRANCH, bare], dir);
  git(["init", "-b", DEPLOY_BRANCH, work], dir);
  fs.writeFileSync(path.join(work, "marker"), "old\n");
  git(["add", "marker"]);
  git(["commit", "-m", "old"]);
  const old = git(["rev-parse", "HEAD"]);
  git(["remote", "add", "origin", bare]);
  git(["push", "-u", "origin", DEPLOY_BRANCH]);
  fs.writeFileSync(path.join(work, "marker"), "new\n");
  git(["commit", "-am", "new"]);
  const tip = git(["rev-parse", "HEAD"]);
  git(["push", "origin", DEPLOY_BRANCH]);
  git(["reset", "--hard", old]);
  fs.mkdirSync(path.join(work, "tools/env"), { recursive: true });
  fs.copyFileSync(path.join(ROOT, "tools/env/cloud-agent-install.sh"), path.join(work, "tools/env/cloud-agent-install.sh"));
  const run = (scriptDir = work) => spawnSync("bash", [path.join(scriptDir, "tools/env/cloud-agent-install.sh"), "--check-deploy-tip"],
    { cwd: scriptDir, encoding: "utf8", env, timeout: 15000 });
  return { work, old, tip, git, run, head: () => git(["rev-parse", "HEAD"]) };
}

test("cloud-agent-install fast-forwards a stale deploy checkout and leaves every other HEAD", (t) => {
  const onBranch = setupDeployRepo(t);
  const forwarded = onBranch.run();
  assert.equal(forwarded.status, 0, forwarded.stdout + forwarded.stderr);
  assert.equal(forwarded.stdout, `fast-forwarded deploy checkout to ${onBranch.tip}\n`);
  assert.equal(onBranch.head(), onBranch.tip);
  assert.equal(fs.readFileSync(path.join(onBranch.work, "marker"), "utf8"), "new\n");

  const detached = setupDeployRepo(t);
  detached.git(["checkout", "--detach", detached.old]);
  const moved = detached.run();
  assert.equal(moved.status, 0, moved.stdout + moved.stderr);
  assert.equal(moved.stdout, `fast-forwarded deploy checkout to ${detached.tip}\n`);
  assert.equal(detached.head(), detached.tip);
  assert.equal(spawnSync("git", ["symbolic-ref", "-q", "HEAD"], { cwd: detached.work, encoding: "utf8" }).status, 1);

  const topic = setupDeployRepo(t);
  topic.git(["checkout", "-b", "cursor/topic", topic.old]);
  const left = topic.run();
  assert.equal(left.status, 0, left.stdout + left.stderr);
  assert.equal(left.stdout, "deploy tip fetched; leaving topic branch cursor/topic in place\n");
  assert.equal(topic.head(), topic.old);

  const local = setupDeployRepo(t);
  fs.writeFileSync(path.join(local.work, "local"), "keep\n");
  local.git(["add", "local"]);
  local.git(["commit", "-m", "local only"]);
  const localSha = local.head();
  const kept = local.run();
  assert.equal(kept.status, 0, kept.stdout + kept.stderr);
  assert.equal(kept.stdout, "");
  assert.equal(kept.stderr.trim().split("\n").pop(), `WARN: deploy checkout could not fast-forward (local commits kept); still at ${localSha}`);
  assert.equal(local.head(), localSha);
  assert.equal(fs.readFileSync(path.join(local.work, "local"), "utf8"), "keep\n");

  const side = setupDeployRepo(t);
  fs.writeFileSync(path.join(side.work, "side"), "x\n");
  side.git(["add", "side"]);
  side.git(["commit", "-m", "side"]);
  const sideSha = side.head();
  side.git(["checkout", "--detach", sideSha]);
  const stayed = side.run();
  assert.equal(stayed.status, 0, stayed.stdout + stayed.stderr);
  assert.equal(stayed.stdout, "detached HEAD is not an older deploy commit; not moving it\n");
  assert.equal(side.head(), sideSha);

  const current = setupDeployRepo(t);
  current.git(["merge", "--ff-only", current.tip]);
  const same = current.run();
  assert.equal(same.status, 0, same.stdout + same.stderr);
  assert.equal(same.stdout, `deploy checkout already at ${current.tip}\n`);
  assert.equal(current.head(), current.tip);

  const nestedRepo = setupDeployRepo(t);
  const nested = path.join(nestedRepo.work, "nested");
  fs.mkdirSync(path.join(nested, "tools/env"), { recursive: true });
  fs.copyFileSync(path.join(ROOT, "tools/env/cloud-agent-install.sh"), path.join(nested, "tools/env/cloud-agent-install.sh"));
  const before = nestedRepo.head();
  const skipped = nestedRepo.run(nested);
  assert.equal(skipped.status, 0, skipped.stdout + skipped.stderr);
  assert.equal(skipped.stderr, `WARN: ${nested} is not a git checkout; deploy tip not updated\n`);
  assert.equal(nestedRepo.head(), before);
});

test(".agents/environment.json bootstraps Antigravity Remote Agents via session-start and serves :3456", () => {
  const agyEnv = JSON.parse(fs.readFileSync(path.join(ROOT, ".agents/environment.json"), "utf8"));
  assert.deepEqual(agyEnv.install.split(" && "), [
    "bash .claude/hooks/session-start.sh </dev/null",
    "test -f node_modules/.package-lock.json",
    "node tools/gen/ensure-built.mjs --quiet",
    "bash tools/env/ensure-mcp-ready.sh",
  ]);
  assert.deepEqual(agyEnv.terminals, [
    { name: "serve", command: "node tools/serve.mjs --host 127.0.0.1 --port 3456" },
  ]);
});
