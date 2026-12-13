// No browser: argument building, refusal rules and PID-exact stop for tools/mcp/debug-chrome.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import nodeFs from "node:fs";
import nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { announcedBrowserWs, connectCdp, chromeArgs, refusal, stop, stopDebugSession, verifiedLaunch, owns, DEVICES, headlessGamePlan, discoveryFile, browserOccupant, launch, openDebugSession, emulationTargets, selectStartTabs, viewportVerdict, settleStart } from "../../tools/mcp/debug-chrome.mjs";
import { readLock, lockPayload, reapStaleLock, CORRUPT_LOCK_STALE_MS } from "../../tools/mcp/job-admission.mjs";
import { processBirth } from "../../tools/mcp/job-admission.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
const REPO = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "../..");

test("discovery honors an absolute XDG config root without redirecting home", () => {
  assert.equal(discoveryFile({ configHome: "/workspace/runtime-config", home: "/readonly/home" }), "/workspace/runtime-config/chromium/DevToolsActivePort");
  for (const configHome of ["", "relative/config"]) {
    assert.equal(discoveryFile({ configHome, home: "/readonly/home" }), "/readonly/home/.config/chromium/DevToolsActivePort");
  }
});

test("chromeArgs carries the proven flags, the loopback-only address and optional WebGPU", () => {
  const a = chromeArgs({});
  for (const f of ["--headless=new", "--no-sandbox", "--remote-debugging-port=9222", "--remote-debugging-address=127.0.0.1",
    "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=852,393"]) assert.ok(a.includes(f), f);
  assert.ok(a.some(x => x.startsWith("--user-data-dir=") && x.endsWith("scratch/debug-chrome")));
  assert.equal(a.at(-1), "http://127.0.0.1:3456/"); assert.ok(!a.includes("--enable-unsafe-webgpu"));
  const w = chromeArgs({ port: 9333, url: "http://127.0.0.1:3456/x", webgpu: true });
  assert.ok(w.includes("--remote-debugging-port=9333") && w.includes("--enable-unsafe-webgpu")); assert.equal(w.at(-1), "http://127.0.0.1:3456/x");
});
test("start is refused while a test run is live or loadavg >= 3", () => {
  assert.match(refusal({ load: 0.5, live: "123:456 log" }), /test run is live/);
  assert.match(refusal({ load: 3.2, live: null }), /loadavg 3\.20/);
  assert.equal(refusal({ load: 2.9, live: null }), null);
});
test("stop kills exactly its recorded PIDs and skips a reused PID", async () => {
  const pids = { port: 9222, procs: [{ pid: 111, marker: "--remote-debugging-port=9222" }, { pid: 222, marker: "http.server 3456" }] };
  const alive = new Map([[111, "chrome --remote-debugging-port=9222"], [222, "someone else entirely"]]);
  const sent = [];
  const r = await stop({ pids, read: p => alive.get(p) ?? null, kill: (pid, sig) => { sent.push([pid, sig]); if (sig === "SIGTERM") alive.delete(Math.abs(pid)); }, wait: async () => {} });
  assert.deepEqual(sent, [[-111, "SIGTERM"]]); assert.equal(r.stopped.length, 1); assert.equal(r.skipped[0].pid, 222);
  assert.ok(!owns({ pid: 1, marker: "m" }, () => null));
  assert.deepEqual((await stop({ pids: null })).stopped, []);
});

test("guarded debug Chrome stop requires the original launch and process birth and fences cleanup", async () => {
  const id = "281c2077-061c-4987-9c43-92e03a5a25b3", replacement = "e2810d32-4647-4b6d-a12b-53cc40079b9c";
  const birth = n => `proc:278519a8-81f9-4155-9b6f-f24ef2a7395b:${n}`;
  const ws = "ws://127.0.0.1:9222/devtools/browser/first";
  const otherWs = "ws://127.0.0.1:9222/devtools/browser/second";
  const old = { port: 9222, launchId: id, browserWs: ws,
    procs: [{ role: "chrome", pid: 111, marker: "--remote-debugging-port=9222", birth: birth(1) }] };
  const newer = { ...old, launchId: replacement, browserWs: otherWs, procs: [{ ...old.procs[0], birth: birth(2) }] };
  const discovery = nodePath.join(mkTmpDir("debug-guard-"), "DevToolsActivePort");
  const sent = [];
  let manifest = old, active = birth(1), onWait;
  const options = {
    expectedLaunchId: id, readManifest: () => manifest, removeManifest: () => { manifest = null; }, discovery,
    birthOf: () => active, read: () => active && "chromium --remote-debugging-port=9222", alive: () => !!active,
    kill: (pid, signal) => { sent.push([pid, signal]); }, wait: async () => onWait?.(),
  };
  const announce = url => `fixture startup\nDevTools listening on ${url}\n`;
  assert.equal(announcedBrowserWs(9222, announce(ws)), ws);
  assert.equal(announcedBrowserWs(9333, announce(ws)), null);
  assert.equal(verifiedLaunch(old, ws, options), id);
  assert.equal(verifiedLaunch(old, otherWs, options), null);
  active = birth(2);
  assert.equal((await stopDebugSession(options)).error, "debug_chrome_identity_changed");
  active = null;
  assert.equal((await stopDebugSession(options)).error, "debug_chrome_identity_changed");
  active = birth(2);
  manifest = newer;
  assert.equal((await stopDebugSession(options)).error, "debug_chrome_identity_changed");
  assert.deepEqual(sent, []);

  manifest = old;
  active = birth(1);
  onWait = () => {
    manifest = newer;
    active = birth(2);
    nodeFs.writeFileSync(discovery, "9222\n/devtools/browser/second\n");
  };
  assert.equal((await stopDebugSession(options)).error, "debug_chrome_identity_changed");
  assert.deepEqual(sent, [[-111, "SIGTERM"]]);
  assert.equal(manifest, newer);
  assert.equal(nodeFs.readFileSync(discovery, "utf8"), "9222\n/devtools/browser/second\n");

  manifest = old;
  active = birth(1);
  onWait = () => { active = null; };
  const samePort = await stopDebugSession(options);
  assert.equal(samePort.discoveryRemoved, false, "replacement discovery cannot be deleted by port alone");
  assert.equal(manifest, null);
  manifest = old;
  active = birth(1);
  nodeFs.writeFileSync(discovery, "9222\n/devtools/browser/first\n");
  const matched = await stopDebugSession(options);
  assert.equal(matched.discoveryRemoved, true);
  assert.equal(manifest, null);
  assert.deepEqual(sent, [[-111, "SIGTERM"], [-111, "SIGTERM"], [-111, "SIGTERM"]]);
});
test("CLI help and unknown command do not touch processes", () => {
  assert.equal(spawnSync(process.execPath, ["tools/mcp/debug-chrome.mjs", "--help"], { encoding: "utf8" }).status, 0);
  assert.equal(spawnSync(process.execPath, ["tools/mcp/debug-chrome.mjs", "nope"], { encoding: "utf8" }).status, 1);
  const s = spawnSync(process.execPath, ["tools/mcp/debug-chrome.mjs", "status"], { encoding: "utf8" });
  assert.equal(s.status, 0);
});
test("--device picks the window and the emulated viewport (phone-landscape 852x393 at 3x + touch, desktop 1280x720)", () => {
  assert.deepEqual([DEVICES["phone-landscape"].width, DEVICES["phone-landscape"].height, DEVICES["phone-landscape"].deviceScaleFactor, DEVICES["phone-landscape"].mobile, DEVICES["phone-landscape"].touch], [852, 393, 3, true, true]);
  assert.deepEqual([DEVICES.desktop.width, DEVICES.desktop.height, DEVICES.desktop.touch], [1280, 720, false]);
  assert.ok(chromeArgs({ device: "desktop" }).includes("--window-size=1280,720"));
  const r = spawnSync(process.execPath, ["tools/mcp/debug-chrome.mjs", "start", "--device", "tablet"], { encoding: "utf8" });
  assert.equal(r.status, 1); assert.match(r.stderr, /--device must be/);
});
test("--headless-game plan: about:blank, then the game, wait for __apex, then headless(true)", () => {
  const plan = headlessGamePlan("http://127.0.0.1:3456/");
  assert.deepEqual(plan.map(x => Object.keys(x)[0]), ["navigate", "navigate", "waitFor", "evaluate"]);
  assert.equal(plan[0].navigate, "about:blank"); assert.equal(plan[1].navigate, "http://127.0.0.1:3456/"); assert.equal(plan[3].evaluate, "__apex.headless(true)");
});

test("`start --help` prints usage and exits 0 without launching Chromium", async () => {
  const { main } = await import("../../tools/mcp/debug-chrome.mjs");
  const out = [], log = console.log;
  console.log = (...a) => out.push(a.join(" "));
  try { assert.equal(await main(["start", "--help"]), 0); } finally { console.log = log; }
  assert.match(out.join("\n"), /debug-chrome — own a headless Chromium/);
  assert.ok(!out.join("\n").includes('"started"'), "no browser was started");
});

test("phone-landscape sends the iPhone UA (the mobile render tier is UA-driven); desktop sends none", async () => {
  const { IPHONE_UA } = await import("../../tools/mcp/debug-chrome.mjs");
  assert.ok(chromeArgs({}).includes(`--user-agent=${IPHONE_UA}`));
  assert.ok(!chromeArgs({ device: "desktop" }).some(a => a.startsWith("--user-agent=")));
});
test("browser-use discovery file: Chrome's port + path format, removed only while it names our port", async () => {
  const { discoveryText, removeDiscovery, runningEndpoint } = await import("../../tools/mcp/debug-chrome.mjs");
  const { writeFileSync, existsSync } = await import("node:fs");
  const path = await import("node:path");
  assert.equal(discoveryText(9222, "ws://127.0.0.1:9222/devtools/browser/abc"), "9222\n/devtools/browser/abc\n");
  const f = path.join(mkTmpDir("dc-"), "DevToolsActivePort");
  writeFileSync(f, "9333\n/devtools/browser/x\n");
  assert.equal(removeDiscovery(9222, f), false); assert.ok(existsSync(f), "another browser's file stays");
  assert.equal(removeDiscovery(9333, f), true); assert.ok(!existsSync(f));
  const pids = { port: 9222, procs: [{ role: "chrome", pid: 7, marker: "--remote-debugging-port=9222" }] };
  assert.equal(runningEndpoint({ pids, read: () => "chrome --remote-debugging-port=9222" }), "http://127.0.0.1:9222");
  assert.equal(runningEndpoint({ pids, read: () => null }), null);
  assert.equal(runningEndpoint({ pids: null }), null);
});

test("browser-use discovery lock: SingletonLock names our Chrome, never clobbers a live browser's, unlinks only ours", async () => {
  const { claimLock, releaseLock, removeDiscovery } = await import("../../tools/mcp/debug-chrome.mjs");
  const { readlinkSync, symlinkSync, existsSync, lstatSync, writeFileSync } = await import("node:fs");
  const path = await import("node:path");
  const dir = mkTmpDir("dc-lock-"), f = path.join(dir, "DevToolsActivePort"), lock = path.join(dir, "SingletonLock");
  const has = () => { try { lstatSync(lock); return true; } catch { return false; } };
  // No lock: link one in Chrome's `<host>-<pid>` form (browser-use reads the pid after the last "-").
  assert.equal(claimLock(4242, f, { host: "box-1", alive: () => true }), true);
  assert.equal(readlinkSync(lock), "box-1-4242");
  // A live browser's lock stays; a dead holder's is replaced.
  assert.equal(claimLock(5151, f, { host: "box-1", alive: () => true }), false);
  assert.equal(readlinkSync(lock), "box-1-4242");
  assert.equal(claimLock(5151, f, { host: "box-1", alive: () => false }), true);
  assert.equal(readlinkSync(lock), "box-1-5151");
  // Release only while it still names our pid; removeDiscovery releases it beside the port file.
  assert.equal(releaseLock(4242, f), false); assert.ok(has());
  writeFileSync(f, "9222\n/devtools/browser/x\n");
  assert.equal(removeDiscovery(9222, f, 5151), true);
  assert.ok(!has() && !existsSync(f));
  symlinkSync("elsewhere-77", lock);
  assert.equal(releaseLock(5151, f), false); assert.ok(has(), "another browser's lock stays");
});

// ── One browser at a time (W25): the lock carries its holder's start time, reaping is race-safe, and
// apex_debug_chrome start honours the lock and running browser jobs. Node processes only; nothing is launched.
const tmpDir = (prefix) => { nodeFs.mkdirSync(nodePath.join(REPO, "artifacts"), { recursive: true }); return nodeFs.mkdtempSync(nodePath.join(REPO, "artifacts", prefix)); };
test("browser lock: a reused PID is stale, a live stamped holder is held, a legacy lock falls back to liveness", () => {
  const dir = tmpDir("browser-lock-"), lock = nodePath.join(dir, "apex-browser.lock");
  try {
    const mine = lockPayload("t");
    assert.equal(typeof mine.birth, "string");
    nodeFs.writeFileSync(lock, JSON.stringify(mine));
    assert.equal(readLock(lock).held, true);
    nodeFs.writeFileSync(lock, JSON.stringify({ ...mine, birth: mine.birth.replace(/\d+$/, (n) => String(Number(n) + 1)) }));
    const reused = readLock(lock);
    assert.equal(reused.held, false); assert.equal(reused.stale, true, "same PID, other start time: the holder is gone");
    nodeFs.writeFileSync(lock, JSON.stringify({ pid: process.pid, tool: "legacy" }));
    assert.equal(readLock(lock).held, true, "no birth: liveness only");
    nodeFs.writeFileSync(lock, JSON.stringify({ pid: 2147483646, tool: "dead" }));
    assert.equal(readLock(lock).stale, true);
  } finally { nodeFs.rmSync(dir, { recursive: true, force: true }); }
});
test("browser lock: retained cleanup blocks reaping until every recorded descendant is proven gone", () => {
  const dir = tmpDir("browser-lock-cleanup-"), lock = nodePath.join(dir, "apex-browser.lock");
  const birth = (n) => `proc:278519a8-81f9-4155-9b6f-f24ef2a7395b:${n}`;
  const owner = { pid: 300, birth: birth(100), tool: "playwright" };
  const cleanup = [{ pid: 301, birth: birth(101) }, { pid: 302, birth: null }];
  const live = new Map([[301, birth(101)], [302, birth(102)]]);
  const checks = { alive: (pid) => live.has(pid), birthOf: (pid) => live.get(pid) };
  try {
    nodeFs.writeFileSync(lock, JSON.stringify({ ...owner, cleanup }));
    assert.equal(readLock(lock, checks).cleanupPending, true, "an exited owner can have a live descendant");
    assert.equal(reapStaleLock(lock, checks).reaped, false);

    live.set(300, birth(200));
    live.set(301, birth(201));
    const retained = readLock(lock, checks);
    assert.equal(retained.held, true, "an unknown live descendant still keeps the lease held");
    assert.equal(retained.cleanupPending, true);
    assert.ok(browserOccupant({ lockPath: lock, jobDir: dir, ppid: owner.pid, ...checks }),
      "a reused owner PID does not let its new process bypass the retained lease");

    live.delete(302);
    nodeFs.writeFileSync(lock, JSON.stringify({ ...owner, cleanup: [{ pid: "301", birth: birth(101) }] }));
    assert.equal(readLock(lock, checks).cleanupPending, true, "a malformed snapshot cannot prove cleanup finished");
    assert.equal(reapStaleLock(lock, checks).reaped, false);

    nodeFs.writeFileSync(lock, JSON.stringify({ ...owner, cleanup }));
    assert.equal(reapStaleLock(lock, checks).reaped, true, "one descendant is gone and the other PID was reused");
    assert.equal(nodeFs.existsSync(lock), false);
  } finally { nodeFs.rmSync(dir, { recursive: true, force: true }); }
});
test("browser lock: reaping never removes a lock a new owner wrote after the stale one was judged", () => {
  const dir = tmpDir("browser-lock-"), lock = nodePath.join(dir, "apex-browser.lock");
  try {
    const fresh = JSON.stringify({ pid: process.pid, tool: "new-owner", since: Date.now() });
    nodeFs.writeFileSync(lock, JSON.stringify({ pid: 2147483646, tool: "dead" }));
    // Between the stale read and the removal, another reaper clears it and a new owner takes the lock.
    const alive = (pid) => { if (pid === 2147483646) { nodeFs.rmSync(lock); nodeFs.writeFileSync(lock, fresh); return false; } return true; };
    const r = reapStaleLock(lock, { alive });
    assert.equal(r.reaped, false);
    assert.equal(nodeFs.readFileSync(lock, "utf8"), fresh, "the new owner's lock survives");
    assert.deepEqual(nodeFs.readdirSync(dir), ["apex-browser.lock"], "no aside file left");
    nodeFs.writeFileSync(lock, JSON.stringify({ pid: 2147483646, tool: "dead" }));
    assert.equal(reapStaleLock(lock).reaped, true);
    assert.equal(nodeFs.existsSync(lock), false);
  } finally { nodeFs.rmSync(dir, { recursive: true, force: true }); }
});
test("an old corrupt or unreadable lock is reaped; a fresh one stays held and names its path (#8561)", () => {
  const dir = tmpDir("browser-lock-corrupt-"), lock = nodePath.join(dir, "apex-browser.lock");
  const age = (file) => {
    const seconds = (Date.now() - CORRUPT_LOCK_STALE_MS - 5000) / 1000;
    nodeFs.utimesSync(file, seconds, seconds);
  };
  try {
    nodeFs.writeFileSync(lock, "garbage");
    age(lock);
    assert.equal(readLock(lock).stale, true, "old non-JSON is stale");
    assert.equal(readLock(lock).error, "unreadable");
    assert.equal(reapStaleLock(lock).reaped, true, "reapStaleLock removes an old corrupt lock");
    assert.equal(nodeFs.existsSync(lock), false);

    nodeFs.writeFileSync(lock, JSON.stringify({ tool: "chrome-devtools" }));
    age(lock);
    assert.equal(readLock(lock).error, "invalid owner");
    assert.equal(reapStaleLock(lock).reaped, true, "an old lock with no pid is stale too");

    nodeFs.writeFileSync(lock, "still-garbage");
    age(lock);
    nodeFs.chmodSync(lock, 0);
    const unread = readLock(lock);
    assert.equal(unread.error, "unreadable");
    assert.equal(unread.stale, true, "an old file we cannot read is stale");
    assert.equal(unread.path, lock);
    assert.equal(reapStaleLock(lock).reaped, true, "reap removes an old unreadable lock");
    assert.equal(nodeFs.existsSync(lock), false);

    nodeFs.writeFileSync(lock, "garbage");
    const fresh = readLock(lock);
    assert.equal(fresh.held, true);
    assert.equal(fresh.stale, false, "a corrupt lock younger than the window stays held");
    assert.equal(fresh.path, lock, "the refusal can name the path");
    assert.equal(reapStaleLock(lock).reaped, false);
    assert.equal(nodeFs.readFileSync(lock, "utf8"), "garbage");

    const loop = nodePath.join(dir, "loop.lock");
    nodeFs.symlinkSync("loop.lock", loop);
    const undated = readLock(loop);
    assert.equal(undated.held, true);
    assert.equal(undated.stale, false);
    assert.equal(undated.error, "unreadable");
    assert.equal(undated.path, loop, "a lock we cannot date still names its path");
    assert.equal(reapStaleLock(loop).reaped, false);
  } finally { nodeFs.rmSync(dir, { recursive: true, force: true }); }
});
test("debug-chrome start refuses while another holder has the lock or a browser job runs", () => {
  const dir = tmpDir("debug-chrome-occ-");
  const lockPath = nodePath.join(dir, "apex-browser.lock"), jobDir = nodePath.join(dir, "jobs");
  nodeFs.mkdirSync(jobDir);
  try {
    assert.equal(browserOccupant({ lockPath, jobDir, ppid: 1 }), null);
    nodeFs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, birth: processBirth(process.pid), tool: "apex_shot" }));
    assert.equal(browserOccupant({ lockPath, jobDir, ppid: 1 }), `the browser lock (scratch/apex-browser.lock) is held by pid ${process.pid} (apex_shot)`);
    assert.equal(browserOccupant({ lockPath, jobDir, ppid: process.pid }), null, "the apex_debug_chrome call that spawned this CLI holds it");
    nodeFs.rmSync(lockPath);
    const id = "hud_shot-t1-1-000000000001";
    const job = { id, kind: "hud_shot", state: "running", browser: true, pid: process.pid, birth: processBirth(process.pid) };
    nodeFs.writeFileSync(nodePath.join(jobDir, `${id}.json`), JSON.stringify(job));
    assert.equal(browserOccupant({ lockPath, jobDir, ppid: 1 }), `browser job hud_shot-t1-1-000000000001 is running (pid ${process.pid}); apex_job_status / apex_job_cancel it first`);
    nodeFs.writeFileSync(nodePath.join(jobDir, `${id}.json`), JSON.stringify({ ...job, birth: job.birth.replace(/\d+$/, (n) => String(Number(n) + 1)) }));
    assert.equal(browserOccupant({ lockPath, jobDir, ppid: 1 }), null, "a reused PID is not a running job");
    nodeFs.writeFileSync(nodePath.join(jobDir, `${id}.json`), JSON.stringify(job));
    nodeFs.writeFileSync(nodePath.join(jobDir, `${id}.exit`), "");
    assert.ok(browserOccupant({ lockPath, jobDir, ppid: 1 }), "an empty receipt is not an exit");
    nodeFs.writeFileSync(nodePath.join(jobDir, `${id}.exit`), "0");
    assert.equal(browserOccupant({ lockPath, jobDir, ppid: 1 }), null, "a recorded exit frees it");

    const marker = nodePath.join(jobDir, `${id}.cancelled`);
    const jobFile = nodePath.join(jobDir, `${id}.json`);
    nodeFs.writeFileSync(jobFile, JSON.stringify({ ...job, state: "cancelled" }));
    assert.ok(browserOccupant({ lockPath, jobDir, ppid: 1 }), "a missing snapshot cannot free a cancelled job");
    nodeFs.writeFileSync(marker, '{');
    assert.ok(browserOccupant({ lockPath, jobDir, ppid: 1 }), "an unreadable marker is conservative");
    const pending = { state: "cancelled", cleanup: { pids: [process.pid], identities: [], complete: false } };
    nodeFs.writeFileSync(marker, JSON.stringify(pending));
    assert.ok(browserOccupant({ lockPath, jobDir, ppid: 1 }), "an unresolved live process overrides the valid exit receipt");
    assert.equal(browserOccupant({ lockPath, jobDir, ppid: 1, alive: () => false }), null, "all targets disappeared");
    assert.equal(JSON.parse(nodeFs.readFileSync(marker)).cleanup.complete, true, "the occupancy reader records durable completion");
  } finally { nodeFs.rmSync(dir, { recursive: true, force: true }); }
});

// Rows 4 and 5 (#8554): no real browser. A scripted spawn emits spawn or error on a later turn,
// the same timing as node:child_process, so a missing error listener is an uncaught exception.
function scriptedSpawn(failOn) {
  const calls = [];
  const spawnFn = (cmd, args, opts) => {
    const child = new EventEmitter();
    const rec = { cmd, args, opts, listened: false };
    child.pid = 5000 + calls.length;
    child.unref = () => { rec.unrefed = true; };
    calls.push(rec);
    process.nextTick(() => {
      rec.listened = child.listenerCount("error") > 0;
      if (cmd === failOn) child.emit("error", Object.assign(new Error(`spawn ${cmd} ENOENT`), { code: "ENOENT" }));
      else child.emit("spawn");
    });
    return child;
  };
  return { calls, spawnFn };
}
const launched = (spawnFn) => (cmd, args, marker, log) => launch(cmd, args, marker, log, { spawnFn, open: () => 1, close: () => {} });
async function settled(promise) {
  let timer;
  const hung = new Promise((resolve) => { timer = setTimeout(resolve, 1000, "hung"); });
  try { return await Promise.race([promise.then(() => null, (e) => e), hung]); }
  finally { clearTimeout(timer); }
}

test("with no Chromium found, start spawns no :3456 server", async () => {
  const { calls, spawnFn } = scriptedSpawn("");
  const err = await settled(openDebugSession({
    env: {}, usable: () => false, fallback: () => undefined, serverUp: false, launchFn: launched(spawnFn),
  }));
  assert.equal(err && err.message, "no Chromium found; set CHROMIUM_PATH or run: npx playwright install chromium");
  assert.deepEqual(calls, []);
});

test("a missing CHROMIUM_PATH refuses and does not spawn", async () => {
  const { calls, spawnFn } = scriptedSpawn("/no/such/chromium");
  const err = await settled(openDebugSession({
    env: { CHROMIUM_PATH: "/no/such/chromium" },
    usable: () => false,
    fallback: () => { throw Error("lookup must not continue past a bad CHROMIUM_PATH"); },
    serverUp: false,
    launchFn: launched(spawnFn),
  }));
  assert.equal(err && err.message, "refusing to start: /no/such/chromium is not a Chromium binary");
  assert.deepEqual(calls, []);
});

test("a Chromium spawn error refuses, handles the error event, and stops the server it started", async () => {
  const bin = "/opt/chrome/chrome";
  const { calls, spawnFn } = scriptedSpawn(bin);
  const stopped = [];
  let unhandled = null;
  const trap = (e) => { unhandled = e; };
  process.on("uncaughtException", trap);
  let err;
  try {
    err = await settled(openDebugSession({
      env: { CHROMIUM_PATH: bin },
      usable: () => true,
      fallback: () => undefined,
      serverUp: false,
      port: 9222,
      launchFn: launched(spawnFn),
      stopFn: async ({ pids }) => { stopped.push(pids.procs.map((p) => ({ role: p.role, pid: p.pid }))); },
    }));
    await new Promise((r) => setImmediate(r));
  } finally { process.off("uncaughtException", trap); }
  assert.equal(unhandled, null);
  assert.equal(err && err.message, `refusing to start: spawn ${bin} ENOENT`);
  assert.deepEqual(calls.map((c) => c.cmd), ["python3", bin]);
  assert.equal(calls[0].args.join(" "), "-m http.server 3456 --bind 127.0.0.1");
  assert.equal(calls[0].opts.detached, true);
  assert.equal(calls[1].listened, true);
  assert.equal(calls[0].unrefed, true);
  assert.deepEqual(stopped, [[{ role: "server", pid: 5000 }]]);
});

test("a spawn error with the static server already up does not invent a server to stop", async () => {
  const bin = "/opt/chrome/chrome";
  const { calls, spawnFn } = scriptedSpawn(bin);
  const stopped = [];
  const err = await settled(openDebugSession({
    env: { CHROMIUM_PATH: bin },
    usable: () => true,
    fallback: () => undefined,
    serverUp: true,
    launchFn: launched(spawnFn),
    stopFn: async () => { stopped.push("stopped"); },
  }));
  assert.equal(err && err.message, `refusing to start: spawn ${bin} ENOENT`);
  assert.deepEqual(calls.map((c) => c.cmd), [bin]);
  assert.deepEqual(stopped, []);
});

test("a repeated start reuses the earlier game tab and does not add a second", () => {
  const gameUrl = "http://127.0.0.1:3456/";
  const game = (id, href = gameUrl) => ({ type: "page", id, url: href, title: "Apex" });
  const first = selectStartTabs([game("game-1")], { gameUrl });
  assert.equal(first.keep.id, "game-1");
  assert.deepEqual(first.close, []);
  // The next start restored game-1 and Chrome opened game-2 for the same launch URL.
  const again = selectStartTabs([
    { type: "browser", id: "br" },
    game("game-1"),
    game("game-2", "http://127.0.0.1:3456"),
    { type: "iframe", id: "frame" },
    { type: "page", id: "blank", url: "about:blank" },
    { type: "page", id: "bu", url: "http://127.0.0.1:3456/other", title: "other" },
  ], { gameUrl });
  assert.equal(again.keep.id, "game-1");
  assert.deepEqual(again.close.map(t => t.id), ["game-2", "blank"]);
  const left = emulationTargets([
    game("game-1"), game("game-2"), { type: "page", id: "bu", url: "http://127.0.0.1:3456/other" }, { type: "page", id: "blank", url: "about:blank" },
  ]).filter(t => !again.close.some(c => c.id === t.id));
  assert.deepEqual(left.map(t => t.id), ["game-1", "bu"]);
  const third = selectStartTabs([...left, game("game-3")], { gameUrl });
  assert.equal(third.keep.id, "game-1");
  assert.deepEqual(third.close.map(t => t.id), ["game-3"]);
  assert.equal(emulationTargets([{ type: "page", targetId: "from-cdp", url: gameUrl }])[0].id, "from-cdp");
});

test("viewportOk is false when any page misses the preset, and names it", () => {
  const phone = DEVICES["phone-landscape"];
  const gameUrl = "http://127.0.0.1:3456/";
  const missed = viewportVerdict([
    { id: "game-1", url: gameUrl, width: 852, height: 393, dpr: 3 },
    { id: "bu", url: "http://127.0.0.1:3456/other", width: 852, height: 306, dpr: 1 },
  ], phone);
  assert.equal(missed.viewportOk, false);
  assert.deepEqual(missed.unemulated, ["bu"]);
  assert.equal(missed.targets.find(t => t.id === "bu").geometry, "852x306x1");
  assert.equal(missed.targets.find(t => t.id === "game-1").ok, true);
  assert.equal(missed.viewport, "852x393x3,852x306x1");
  const dprOnly = viewportVerdict([{ id: "only", url: gameUrl, width: 852, height: 393, dpr: 1 }], phone);
  assert.equal(dprOnly.viewportOk, false);
  assert.deepEqual(dprOnly.unemulated, ["only"]);
  const both = viewportVerdict([
    { id: "game-1", url: gameUrl, width: 852, height: 393, dpr: 3 },
    { id: "bu", url: "http://127.0.0.1:3456/other", width: 852, height: 393, dpr: 3 },
  ], phone);
  assert.equal(both.viewportOk, true);
  assert.deepEqual(both.unemulated, []);
  assert.equal(viewportVerdict([], phone).viewportOk, false);
  const matched = (id) => ({ id, url: gameUrl, width: 852, height: 393, dpr: 3 });
  const late = settleStart([
    { type: "page", id: "game-1", url: gameUrl },
    { type: "page", id: "game-2", url: gameUrl },
  ], [matched("game-1"), matched("game-2")], { gameUrl, preset: phone });
  assert.equal(late.viewportOk, true);
  assert.equal(late.settled, false);
  assert.deepEqual(late.close.map(t => t.id), ["game-2"]);
  const held = settleStart([{ type: "page", id: "game-1", url: gameUrl }], [matched("game-1")], { gameUrl, preset: phone });
  assert.equal(held.settled, true);
  assert.deepEqual(held.close, []);
});

test("apex_debug_chrome start takes the browser lock; status and stop stay tree", () => {
  const lock = nodePath.join(REPO, "scratch", "apex-browser.lock");
  nodeFs.mkdirSync(nodePath.dirname(lock), { recursive: true });
  nodeFs.writeFileSync(lock, JSON.stringify({ pid: process.pid, tool: "test", since: Date.now() }));
  try {
    const call = (args) => JSON.parse(spawnSync(process.execPath, [nodePath.join(REPO, "tools/mcp/apex-tools-mcp.mjs"), "call", "apex_debug_chrome", JSON.stringify(args)],
      { cwd: REPO, encoding: "utf8", env: { ...cleanEnv(), APEX_MCP_MOCK: "0", APEX_MCP_PS: "" }, timeout: 15000 }).stdout);
    assert.equal(call({ action: "start", dryRun: true }).error, "lock_held");
    for (const action of ["status", "stop"]) assert.equal(call({ action, dryRun: true }).ok, true, action);
  } finally { nodeFs.rmSync(lock, { force: true }); }
});

// #11517 m1: a socket that never opens must not hang the caller, and must be closed.
test("connectCdp: a never-opening socket rejects within the deadline and is closed", async () => {
  const made = [];
  class SilentWs { constructor(url) { this.url = url; this.closed = 0; made.push(this); } close() { this.closed++; } send() {} }
  const t0 = Date.now();
  const conn = connectCdp("ws://127.0.0.1:1/never", { timeoutMs: 50, WebSocketImpl: SilentWs });
  await assert.rejects(conn.ready, /did not open within 50 ms/);
  assert.ok(Date.now() - t0 < 1000, "rejected near the deadline");
  assert.equal(made.length, 1);
  assert.equal(made[0].closed, 1, "the half-open socket was closed");
});

test("connectCdp: an error before open rejects at once and closes the socket; open resolves", async () => {
  class ErrWs { constructor() { this.closed = 0; setImmediate(() => this.onerror?.({})); } close() { this.closed++; } }
  const bad = connectCdp("ws://x", { timeoutMs: 5000, WebSocketImpl: ErrWs });
  await assert.rejects(bad.ready, /CDP socket error/);
  assert.equal(bad.ws.closed, 1);
  class OkWs { constructor() { this.closed = 0; setImmediate(() => this.onopen?.({})); } close() { this.closed++; } }
  const ok = connectCdp("ws://x", { timeoutMs: 5000, WebSocketImpl: OkWs });
  await ok.ready;
  assert.equal(ok.ws.closed, 0, "an opened socket stays open for its caller");
});

test("launch closes the parent's log fd once the child is spawned, and on a spawn throw", async () => {
  const dir = mkTmpDir("debug-chrome-fd-");
  const opened = [], closed = [];
  const open = (p, flag) => { const fd = nodeFs.openSync(p, flag); opened.push(fd); return fd; };
  const close = (fd) => { closed.push(fd); nodeFs.closeSync(fd); };
  const spawnFn = () => { const c = new EventEmitter(); c.pid = 4242; c.unref = () => {}; setImmediate(() => c.emit("spawn")); return c; };
  const row = await launch("/bin/true", [], "m", "x.log", { spawnFn, open, close, dir, cwd: dir });
  assert.equal(row.pid, 4242);
  assert.deepEqual(closed, opened, "the one fd opened was closed");
  const opened2 = opened.length;
  await assert.rejects(launch("/bin/true", [], "m", "y.log", { spawnFn: () => { throw Error("boom"); }, open, close, dir, cwd: dir }), /boom/);
  assert.equal(opened.length, opened2 + 1);
  assert.deepEqual(closed, opened, "closed after a spawn throw too");
  nodeFs.rmSync(dir, { recursive: true, force: true });
});
