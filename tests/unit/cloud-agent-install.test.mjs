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

const SHIPPED = path.join(ROOT, "tools/env/cloud-agent-install.sh");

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

test("ensure-static-server defaults to python3 http.server on 127.0.0.1:3456", () => {
  const src = fs.readFileSync(SHIPPED, "utf8");
  const host = 'local host="127.0.0.1"';
  const port = 'local port="${APEX_STATIC_PORT:-3456}"';
  const cmd = '["python3", "-m", "http.server", "-b", host, port]';
  const hostAt = src.indexOf(host);
  const portAt = src.indexOf(port);
  const cmdAt = src.indexOf(cmd);
  assert.equal(src.slice(hostAt, hostAt + host.length), host);
  assert.equal(src.slice(portAt, portAt + port.length), port);
  assert.equal(src.slice(cmdAt, cmdAt + cmd.length), cmd);
  assert.ok(cmdAt > hostAt && cmdAt > portAt);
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
  assert.deepEqual(cmdline(pid), ["python3", "-m", "http.server", "-b", "127.0.0.1", String(port)]);

  const third = run();
  assert.equal(third.status, 0, third.stdout + third.stderr);
  assert.ok(lineStarting(third.stdout, `static server already listening on 127.0.0.1:${port}`));
  assert.equal(startedPid(third.stdout), null);
  assert.equal(await body(port), "REPO\n");
  assert.deepEqual(cmdline(pid), ["python3", "-m", "http.server", "-b", "127.0.0.1", String(port)]);
});
