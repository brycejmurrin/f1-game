// cloud-agent-install --ensure-static-server: one listener on the port, never a second.
import "../helpers/git-fixture-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { ROOT } from "../helpers/root.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { parseServeArgs } from "../../tools/serve.mjs";

const SHIPPED = path.join(ROOT, "tools/env/cloud-agent-install.sh");
const serveArgs = (port) => ["--host", "127.0.0.1", "--port", String(port)];
// The fixture tree holds no sources to build, so its tools/serve.mjs is a stand-in: same flags, serves index.html.
const SERVE_STUB = `import fs from "node:fs";
import http from "node:http";
const arg = (f) => process.argv[process.argv.indexOf(f) + 1];
const page = new URL("../index.html", import.meta.url);
http.createServer((_req, res) => res.end(fs.readFileSync(page))).listen(Number(arg("--port")), arg("--host"));
`;

function portOpen(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: "127.0.0.1", port });
    const done = (open) => { s.destroy(); resolve(open); };
    s.once("connect", () => done(true));
    s.once("error", () => done(false));
  });
}

async function waitPort(port, want) {
  for (let i = 0; i < 50; i++) {
    if (await portOpen(port) === want) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`port ${port} open=${await portOpen(port)} want ${want}`);
}

function freePort() {
  const s = net.createServer();
  return new Promise((resolve, reject) => {
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function body(port) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/" }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    });
    req.on("error", reject);
  });
}

function lineStarting(text, prefix) {
  return text.split("\n").find((l) => l.startsWith(prefix)) || "";
}

function startedPid(text) {
  const line = lineStarting(text, "static server started on ");
  if (!line) return null;
  const pid = Number(line.trim().split(" ").pop());
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

function cmdline(pid) {
  return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").filter(Boolean);
}

test("ensure-static-server defaults to node tools/serve.mjs on 127.0.0.1:3456", () => {
  const src = fs.readFileSync(SHIPPED, "utf8");
  const host = 'local host="127.0.0.1"';
  const port = 'local port="${APEX_STATIC_PORT:-3456}"';
  const cmd = '["node", serve, "--host", host, "--port", port]';
  const hostAt = src.indexOf(host);
  const portAt = src.indexOf(port);
  const cmdAt = src.indexOf(cmd);
  assert.equal(src.slice(hostAt, hostAt + host.length), host);
  assert.equal(src.slice(portAt, portAt + port.length), port);
  assert.equal(src.slice(cmdAt, cmdAt + cmd.length), cmd);
  assert.ok(cmdAt > hostAt && cmdAt > portAt);
  assert.equal(src.includes("http.server"), false, "AGENTS.md: tools/serve.mjs, never python http.server");
  assert.deepEqual(parseServeArgs(serveArgs(3456)), { port: 3456, host: "127.0.0.1", help: false });
  let oks = 0;
  let from = 0;
  while (from < src.length) {
    const ok = src.indexOf('echo "OK: cloud-agent install complete', from);
    if (ok < 0) break;
    const prev = src.lastIndexOf("ensure_static_server", ok);
    assert.ok(prev > 0 && ok - prev < 180);
    oks += 1;
    from = ok + 1;
  }
  assert.equal(oks, 2);
});

test("--help names --ensure-static-server and does not start a server", () => {
  const r = spawnSync("bash", [SHIPPED, "--help"], { encoding: "utf8", cwd: ROOT, timeout: 10000 });
  assert.equal(r.status, 0, r.stderr);
  const usage = lineStarting(r.stdout, "usage:");
  assert.equal(usage.endsWith("--ensure-static-server]"), true, usage);
  assert.equal(lineStarting(r.stdout, "static server started on "), "");
});

test("a checkout with no index.html does not bind the port", async () => {
  const scratch = path.join(ROOT, "scratch");
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, "static-skip-"));
  const port = await freePort();
  try {
    fs.mkdirSync(path.join(dir, "tools/env"), { recursive: true });
    fs.copyFileSync(SHIPPED, path.join(dir, "tools/env/cloud-agent-install.sh"));
    const r = spawnSync("bash", [path.join(dir, "tools/env/cloud-agent-install.sh"), "--ensure-static-server"], {
      encoding: "utf8", timeout: 15000, env: { ...cleanEnv(), APEX_STATIC_PORT: String(port) },
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(lineStarting(r.stdout, "static server skipped:"));
    assert.equal(startedPid(r.stdout), null);
    assert.equal(await portOpen(port), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("ensure-static-server starts one server and leaves an existing listener alone", async (t) => {
  const scratch = path.join(ROOT, "scratch");
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, "static-one-"));
  const kill = [];
  let dummy = null;
  t.after(() => {
    for (const pid of kill) {
      try { process.kill(pid, "SIGTERM"); } catch { /* already exited */ }
    }
    if (dummy && dummy.listening) dummy.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.mkdirSync(path.join(dir, "tools/env"), { recursive: true });
  fs.copyFileSync(SHIPPED, path.join(dir, "tools/env/cloud-agent-install.sh"));
  fs.writeFileSync(path.join(dir, "index.html"), "REPO\n");
  const serve = path.join(dir, "tools/serve.mjs");
  fs.writeFileSync(serve, SERVE_STUB);
  dummy = await new Promise((resolve, reject) => {
    const server = http.createServer((_req, res) => { res.end("OTHER\n"); });
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
  const port = dummy.address().port;

  const run = () => spawnSync("bash", [path.join(dir, "tools/env/cloud-agent-install.sh"), "--ensure-static-server"], {
    encoding: "utf8", timeout: 15000, env: { ...cleanEnv(), APEX_STATIC_PORT: String(port) },
  });

  const first = run();
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.ok(lineStarting(first.stdout, `static server already listening on 127.0.0.1:${port}`));
  assert.equal(startedPid(first.stdout), null);
  assert.equal(await body(port), "OTHER\n");
  assert.equal(dummy.listening, true);

  await new Promise((resolve) => dummy.close(resolve));
  await waitPort(port, false);

  const second = run();
  assert.equal(second.status, 0, second.stdout + second.stderr);
  const pid = startedPid(second.stdout);
  assert.ok(pid);
  kill.push(pid);
  await waitPort(port, true);
  assert.equal(await body(port), "REPO\n");
  assert.deepEqual(cmdline(pid), ["node", serve, ...serveArgs(port)]);

  const third = run();
  assert.equal(third.status, 0, third.stdout + third.stderr);
  assert.ok(lineStarting(third.stdout, `static server already listening on 127.0.0.1:${port}`));
  assert.equal(startedPid(third.stdout), null);
  assert.equal(await body(port), "REPO\n");
  assert.deepEqual(cmdline(pid), ["node", serve, ...serveArgs(port)]);
});

// #11540 m1: the helpers ensure_npm_prefix calls, run alone (never the installer against this system).
function shellFn(name) {
  const src = fs.readFileSync(SHIPPED, "utf8");
  const m = src.match(new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?^\\}\\n`, "m"));
  assert.ok(m, `${name}() not found in ${SHIPPED}`);
  return m[0];
}

function fixtureDir(prefix) {
  const scratch = path.join(ROOT, "scratch");
  fs.mkdirSync(scratch, { recursive: true });
  return fs.mkdtempSync(path.join(scratch, prefix));
}

test("ensure_npm_prefix source installs and uses ROOT/.nvmrc before default node", () => {
  const src = fs.readFileSync(SHIPPED, "utf8");
  const fn = src.match(/^ensure_npm_prefix\(\) \{[\s\S]*?^ensure_static_server/m)?.[0] ?? "";
  const need = [
    'repo_node="$(tr -d \'[:space:]\' <"$ROOT/.nvmrc")"',
    'nvm install "$repo_node"',
    'nvm use "$repo_node"',
    'for candidate in "v${repo_node}" "${repo_node}"',
  ];
  assert.equal(need.every((s) => fn.includes(s)), true);
});

test("ensure_npm_prefix node dir prefers .nvmrc over newest_nvm_version", (t) => {
  const dir = fixtureDir("nvm-repo-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, ".nvmrc"), "22.23.5\n");
  const versions = path.join(dir, "versions", "node");
  for (const v of ["v22.23.5", "v24.0.0"]) {
    const bin = path.join(versions, v, "bin");
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, "node"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  }
  const bash = `
ROOT="${dir}"
repo_node="$(tr -d '[:space:]' <"$ROOT/.nvmrc")"
nvm_dir="${dir}"
${shellFn("newest_nvm_version")}
ver=""
if [[ -n "$repo_node" ]]; then
  for candidate in "v\${repo_node}" "\${repo_node}"; do
    if [[ -x "$nvm_dir/versions/node/$candidate/bin/node" ]]; then ver="$candidate"; break; fi
  done
fi
if [[ -z "$ver" ]]; then
  ver="$(newest_nvm_version "$nvm_dir/versions/node")"
fi
printf '%s' "$ver"
`;
  const r = spawnSync("bash", ["-c", bash], { encoding: "utf8", env: cleanEnv() });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "v22.23.5");
});

test("newest_nvm_version picks v22.1.0 over v9.11.2 (version order, not lexical)", (t) => {
  const dir = fixtureDir("nvm-ver-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const v of ["v9.11.2", "v22.1.0", "v18.20.4"]) fs.mkdirSync(path.join(dir, v, "bin"), { recursive: true });
  const r = spawnSync("bash", ["-c", `${shellFn("newest_nvm_version")}newest_nvm_version "$1"`, "_", dir], { encoding: "utf8", env: cleanEnv() });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "v22.1.0");
});

test("cloud install warm-path helpers keep apt, npm, and lint fast paths", () => {
  const src = fs.readFileSync(SHIPPED, "utf8");
  const aptFn = src.match(/^ensure_apt_pkgs\(\) \{[\s\S]*?^\}/m)?.[0] ?? "";
  const early = aptFn.indexOf('echo "apt packages already present');
  const update = aptFn.indexOf("apt-get update");
  assert.equal(early > 0 && update > early, true);
  assert.equal(/\bnode_ok=0\b/.test(src), true);
  assert.equal(/install-lint-bins\.sh" actionlint shellcheck/.test(src), true);
});

test("strip_npmrc_prefix drops prefix=/ and keeps a 0644 npmrc at 0644 and a symlink a symlink", (t) => {
  const dir = fixtureDir("npmrc-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const rc = path.join(dir, "npmrc");
  const link = path.join(dir, "npmrc-link");
  fs.writeFileSync(rc, "prefix=/\nfund=false\nglobalconfig=/etc/npmrc\n");
  fs.chmodSync(rc, 0o644);
  fs.symlinkSync(rc, link);
  const r = spawnSync("bash", ["-c", `${shellFn("strip_npmrc_prefix")}strip_npmrc_prefix "$1"`, "_", link], { encoding: "utf8", env: cleanEnv() });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `stripped stray npm prefix=/ or globalconfig=/etc/npmrc from ${link}\n`);
  assert.equal(fs.readFileSync(rc, "utf8"), "fund=false\n");
  assert.equal(fs.statSync(rc).mode & 0o777, 0o644);
  assert.ok(fs.lstatSync(link).isSymbolicLink(), "the symlinked npmrc must stay a symlink");
});
