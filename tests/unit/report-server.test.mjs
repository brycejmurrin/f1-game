// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { request } from "node:http";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import { startReportServer } from "../../tools/mcp/report-server.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

function fixture() {
  mkdirSync(join(ROOT, "scratch"), { recursive: true });
  const root = mkdtempSync(join(ROOT, "scratch", "report-server-test-"));
  for (const dir of ["js", "locales", "learn/braking", "tools/mcp", ".git", "artifacts/reports"])
    mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, "index.html"), "<!doctype html><body>game</body>");
  writeFileSync(join(root, "js/game.js"), "window.game = true;");
  writeFileSync(join(root, "locales/en.json"), '{"hello":"Hello"}');
  writeFileSync(join(root, "learn/braking/index.html"), "<!doctype html><body>lesson</body>");
  writeFileSync(join(root, "tools/mcp/apex-report.js"), "window.apexReport = true;");
  writeFileSync(join(root, ".git/config"), "private repository metadata");
  writeFileSync(join(root, "artifacts/reports/old.json"), '{"secret":true}');
  return root;
}

test("LAN report server requires its run token and serves only runtime files", async () => {
  const root = fixture();
  const token = "test-token-with-enough-entropy";
  const srv = await startReportServer({ root, host: "127.0.0.1", port: 0, token });
  try {
    assert.equal((await fetch(srv.url + "index.html")).status, 403);

    const shell = await fetch(srv.url + `?report=1&token=${encodeURIComponent(token)}`);
    assert.equal(shell.status, 200);
    const cookie = shell.headers.get("set-cookie").split(";", 1)[0];
    assert.match(cookie, /^apex26_report_token=/);

    assert.equal((await fetch(srv.url + "js/game.js", { headers: { cookie } })).status, 200);
    assert.equal((await fetch(srv.url + "locales/en.json", { headers: { cookie } })).status, 200);
    assert.equal((await fetch(srv.url + "learn/braking/index.html", { headers: { cookie } })).status, 200);
    assert.equal((await fetch(srv.url + ".git/config", { headers: { cookie } })).status, 404);
    assert.equal((await fetch(srv.url + "artifacts/reports/old.json", { headers: { cookie } })).status, 404);
  } finally {
    await srv.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("report POSTs require auth, valid JSON, quota, and never overwrite", async () => {
  const root = fixture();
  const token = "second-test-token-with-entropy";
  const srv = await startReportServer({
    root, host: "127.0.0.1", port: 0, token, maxTotalBytes: 128,
  });
  const endpoint = srv.url + "apex-report?file=proof.json";
  const headers = {
    cookie: `apex26_report_token=${encodeURIComponent(token)}`,
    "content-type": "application/json",
  };
  try {
    assert.equal((await fetch(endpoint, {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    })).status, 403);
    assert.equal((await fetch(endpoint, {
      method: "POST", headers, body: "not json",
    })).status, 400);

    const first = '{"build":1,"verdict":[]}';
    assert.equal((await fetch(endpoint, { method: "POST", headers, body: first })).status, 200);
    assert.equal(readFileSync(join(root, "artifacts/reports/proof.json"), "utf8"), first);

    assert.equal((await fetch(endpoint, {
      method: "POST", headers, body: '{"build":2,"verdict":[]}',
    })).status, 409, "a duplicate name must not erase the first report");
    assert.equal(readFileSync(join(root, "artifacts/reports/proof.json"), "utf8"), first);

    assert.equal((await fetch(srv.url + "apex-report?file=large.json", {
      method: "POST", headers, body: JSON.stringify({ data: "x".repeat(200) }),
    })).status, 413);
  } finally {
    await srv.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("concurrent report streams reserve quota before either one commits", async () => {
  const root = fixture();
  const token = "concurrent-test-token-with-entropy";
  const srv = await startReportServer({
    root, host: "127.0.0.1", port: 0, token, maxTotalBytes: 128,
  });
  const body = JSON.stringify({ data: "x".repeat(64) });
  const openPost = (name) => {
    let resolve;
    let reject;
    const response = new Promise((res, rej) => { resolve = res; reject = rej; });
    const req = request(new URL(`apex-report?file=${name}`, srv.url), {
      method: "POST",
      headers: {
        cookie: `apex26_report_token=${encodeURIComponent(token)}`,
        "content-type": "application/json",
      },
    }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
    req.on("error", reject);
    // Reserve bytes, deliberately do not end yet; `flushed` settles once the
    // chunk has left this socket.
    const flushed = new Promise((res) => req.write(body, res));
    return { req, response, flushed };
  };

  try {
    const first = openPost("first.json");
    // The first chunk must be on the wire, and the server must have turned its
    // event loop once (an ordinary GET round trip), before the second opens.
    await first.flushed;
    await fetch(srv.url);
    const second = openPost("second.json");
    assert.equal(await second.response, 413,
      "an in-flight report must count against the total quota");
    first.req.end();
    assert.equal(await first.response, 200);
  } finally {
    await srv.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("report-server --help exits 0 without binding a port", () => {
  // Regression 2026-10-01: --help started the LAN server and hung forever.
  const r = spawnSync(process.execPath, ["tools/mcp/report-server.mjs", "--help"], {
    cwd: ROOT, encoding: "utf8", timeout: 5000,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /--port/);
  assert.match(r.stdout, /phone/i);
  assert.doesNotMatch(r.stdout, /serving /);
});

// tools/mcp/apex-report.js is a browser paste, not a module, so these cases run it in a
// node:vm context with a fake `window`: a hand-pumped requestAnimationFrame, fake timers
// and a fake fetch that records the POST body (#11519).
const SRC = readFileSync(absSrc("tools/mcp/apex-report.js"), "utf8");

function page({ apex } = {}) {
  const rafQueue = [];
  const timers = [];
  const posts = [];
  const nativeRaf = function (cb) { rafQueue.push(cb); return rafQueue.length; };
  const ctx = vm.createContext({
    console: { log() {} },
    navigator: { userAgent: "test", platform: "test" },
    location: { origin: "http://test", pathname: "/" },
    document: { querySelector: () => null, createElement: () => ({}), body: { appendChild() {} } },
    localStorage: { getItem: () => null },
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    fetch: (url, init) => {
      if (init && init.method === "POST") {
        posts.push({ url, body: init.body });
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ saved: "x.json" }) });
      }
      return Promise.resolve({ json: () => Promise.resolve({ build: "t" }) });
    },
    requestAnimationFrame: nativeRaf,
  });
  ctx.window = ctx;
  if (apex) ctx.__apex = apex;
  // The game's loop: it re-requests through whatever window.requestAnimationFrame is NOW.
  const loop = () => { ctx.window.requestAnimationFrame(loop); };
  ctx.window.requestAnimationFrame(loop);
  const boot = vm.runInContext(SRC, ctx, { filename: absSrc("tools/mcp/apex-report.js") });
  return {
    ctx, nativeRaf, posts, boot,
    pump(n) {
      for (let i = 0; i < n; i++) {
        const q = rafQueue.splice(0);
        q.forEach((cb) => cb(i * 16));
      }
    },
    flushTimers() { timers.splice(0).forEach((fn) => fn()); },
  };
}

const tick = () => new Promise((r) => setImmediate(r));

test("overlapping samples restore the page's original requestAnimationFrame", async () => {
  const p = page();
  // The paste's own run (12 frames) is in flight; start two more that overlap it, the
  // first finishing before the second, which is the ordering that used to leak a wrapper.
  const a = p.ctx.apexReport({ frames: 1, post: false, download: false });
  const b = p.ctx.apexReport({ frames: 30, post: false, download: false });
  assert.notEqual(p.ctx.requestAnimationFrame, p.nativeRaf, "sampling borrows rAF");
  p.pump(2);   // the loop's first callback was queued before the paste, so it is unwrapped
  await a;
  p.pump(15);
  p.flushTimers();
  await Promise.all([p.boot, b]);
  await tick();
  assert.equal(p.ctx.requestAnimationFrame, p.nativeRaf);
});

test("a circular diag still produces a report body", async () => {
  const diag = { build: "b1", env: { backend: "tlx" } };
  diag.self = diag;
  diag.env.owner = diag;
  const p = page({ apex: {
    diag: () => diag, info: () => ({ state: "race" }), logs: () => [],
  } });
  p.pump(13);
  const summary = await p.boot;
  assert.equal(summary.posted, "x.json");
  assert.equal(p.posts.length, 1);
  const body = JSON.parse(p.posts[0].body);
  assert.equal(body.diag.build, "b1");
  assert.equal(body.diag.self, "[Circular]");
  assert.equal(body.diag.env.owner, "[Circular]");
  assert.equal(body.backend, "tlx");
});

test("postDeaths counts real post-chain failures, not every 'post'", async () => {
  const msgs = [
    "placed 40 lamp posts along the pit wall",
    "TLX post: bloom radius 0.4",
    "PostCommon ready",
    "TLX: present failed — TypeError: x",
    "TLX: post factory failed, direct to canvas — Error",
    "WGX post chain failed — tonemap blit fallback",
    "WGX post construction failed: bad",
    "WGX post validation failed: bad",
  ];
  const p = page({ apex: {
    diag: () => ({}), info: () => ({ state: "race" }),
    logs: () => msgs.map((msg) => ({ msg })),
  } });
  p.pump(13);
  await p.boot;
  assert.equal(p.ctx.__apexReport.postDeaths, 5);
});
