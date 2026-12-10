/**
 * Dead DISPLAY must not poison headless SwiftShader WebGL.
 * Measured 2026-09-10 on Cloud: DISPLAY=:1 with no /tmp/.X11-unix/X1 made
 * canvas.getContext("webgl2") return null, so game.js never finished and
 * garage-angles timed out waiting for __apex. Unsetting the var restored GL.
 */
import "../helpers/git-fixture-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { EventEmitter, once } from "node:events";
import { execFileSync, spawn } from "node:child_process";
import vm from "node:vm";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "../helpers/root.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

const harnessPath = join(ROOT, "tools/lib/harness.mjs");

test("static server builds missing and stale metadata from an alternate source checkout, but leaves staged roots alone", async () => {
  const { startStaticServer } = await import(pathToFileURL(harnessPath).href);
  const dir = mkdtempSync(join(ROOT, "scratch", "server-source-"));
  const target = join(dir, "js/track/circuit-meta.js");
  let server;
  try {
    mkdirSync(join(dir, "tools"));
    mkdirSync(join(dir, "js/circuits"), { recursive: true });
    mkdirSync(join(dir, "js/track"));
    writeFileSync(join(dir, "tools/manifest.cjs"), 'throw new Error("a staged manifest must not execute");\n');
    writeFileSync(target, "staged bytes");
    server = await startStaticServer(dir);
    assert.equal(await (await fetch(server.url + "js/track/circuit-meta.js")).text(), "staged bytes");
    await server.close(); server = null;

    execFileSync("git", ["init", "-q"], { cwd: dir });
    writeFileSync(join(dir, "tools/manifest.cjs"), 'module.exports = { CIRCUITS: ["other"], circuitPath: id => "js/circuits/" + id + ".js" };\n');
    writeFileSync(join(dir, "js/circuits", "other.js"), 'window.TrackDefs.push({ id: "other", name: "Alternate source", country: "ZZ", lengthKm: 5, path: [[0, 0], [1, 1]] });\n');
    for (const before of ["missing", "stale"]) {
      if (before === "missing") rmSync(target);
      else writeFileSync(target, "stale bytes");
      server = await startStaticServer(dir);
      const bytes = await (await fetch(server.url + "js/track/circuit-meta.js")).text();
      const sandbox = { window: { TrackDefs: [] } };
      vm.runInNewContext(bytes, sandbox, { filename: join(dir, "js/track/circuit-meta.js") });
      assert.deepEqual(Array.from(sandbox.window.TrackDefs, (entry) => ({ ...entry })), [
        { id: "other", name: "Alternate source", country: "ZZ", lengthKm: 5, _metaOnly: true },
      ], `${before}: only metadata from the selected source is served`);
      assert.equal(readFileSync(target, "utf8"), bytes);
      await server.close(); server = null;
    }
    writeFileSync(join(dir, "js/circuits", "other.js"), 'throw new Error("bad alternate source");');
    await assert.rejects(startStaticServer(dir), /bad alternate source/, "build failure prevents a listener from starting");
  } finally {
    if (server) await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("harness exports display helpers and clears a dead DISPLAY for headless", async () => {
  const src = readFileSync(harnessPath, "utf8");
  assert.match(src, /export function displaySocketAlive/, "probe X11 socket before launch");
  assert.match(src, /export function clearDeadDisplay/, "shared clear for shot tools");
  assert.match(src, /clearDeadDisplay\(\{ headed/, "launchChromium must call it (not just declare it)");
  assert.match(src, /\/tmp\/\.X11-unix\/X/, "local :N displays use the unix socket");

  const { displaySocketAlive, clearDeadDisplay, x11SocketPath } =
    await import(pathToFileURL(harnessPath).href);

  assert.equal(x11SocketPath(":1"), "/tmp/.X11-unix/X1");
  assert.equal(x11SocketPath("localhost:0.0"), null, "remote DISPLAY left alone");
  assert.equal(displaySocketAlive(""), false);
  assert.equal(displaySocketAlive(undefined), displaySocketAlive(process.env.DISPLAY),
    "an omitted display probes the process environment");

  const env = { DISPLAY: ":1" };
  const logs = [];
  const cleared = clearDeadDisplay({
    headed: false,
    env,
    socketAlive: () => false,
    log: (m) => logs.push(m),
  });
  assert.equal(cleared, true);
  assert.equal(env.DISPLAY, undefined);
  assert.match(logs.join("\n"), /DISPLAY=:1/);

  const kept = { DISPLAY: ":1" };
  assert.equal(clearDeadDisplay({
    headed: true,
    env: kept,
    socketAlive: () => false,
  }), false, "headed launches need a real X — do not clear");
  assert.equal(kept.DISPLAY, ":1");

  const alive = { DISPLAY: ":0" };
  assert.equal(clearDeadDisplay({
    headed: false,
    env: alive,
    socketAlive: () => true,
  }), false);
  assert.equal(alive.DISPLAY, ":0");

  const forced = { DISPLAY: ":1", APEX_KEEP_DISPLAY: "1" };
  assert.equal(clearDeadDisplay({
    headed: false,
    env: forced,
    socketAlive: () => false,
  }), false, "APEX_KEEP_DISPLAY opts out");
  assert.equal(forced.DISPLAY, ":1");
});

test("chromiumArgsForBackend pins unsafe SwiftShader for GLX/TLX", async () => {
  const src = readFileSync(join(ROOT, "tools/shot/probe-page.mjs"), "utf8");
  // The flag set lives in tools/lib/webgpu-chrome-args.cjs (#7408 row 15): assert what the probe launches.
  const { chromiumArgsForBackend } = await import("../../tools/shot/probe-page.mjs");
  for (const backend of ["three", "webgl2"]) {
    assert.ok(chromiumArgsForBackend(backend).includes("--enable-unsafe-swiftshader"),
      `${backend}: Chromium 1xx blocks SwiftShader WebGL without this flag`);
  }
  assert.match(src, /gotoGameBootDiag|__apex never appeared/,
    "boot timeout must name WebGL / DISPLAY, not a bare waitForFunction");
});

test("hardware WebGPU launch explicitly selects full Chromium and rejects software or unknown adapters", async () => {
  const { chromiumLaunchOptionsForBackend, classifyWebGpuAdapter, requireHardwareWebGpu } =
    await import(pathToFileURL(join(ROOT, "tools/shot/probe-page.mjs")).href);
  const launch = chromiumLaunchOptionsForBackend("three", { gpu: "hardware" });
  assert.equal(launch.browserFlavor, "full", "headless-shell builds can lack navigator.gpu");
  assert.ok(launch.args.includes("--enable-gpu"), "headless Chromium must not force software rendering");
  assert.ok(launch.args.includes("--enable-unsafe-webgpu"));
  assert.ok(!launch.args.some((arg) => /swiftshader|lavapipe|use-vulkan=|use-webgpu-adapter=/i.test(arg)),
    "hardware mode must not pin a software adapter");
  if (process.platform === "linux") {
    assert.ok(launch.args.includes("--use-angle=vulkan"), "headless Linux uses Chromium's documented Vulkan setup");
  } else {
    assert.ok(!launch.args.some((arg) => /^--use-angle=/.test(arg)), "macOS uses Metal; do not force ANGLE onto Vulkan");
  }
  assert.deepEqual(chromiumLaunchOptionsForBackend("three").args,
    ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-sandbox"],
    "existing software default remains unchanged");

  assert.equal(classifyWebGpuAdapter({ info: { vendor: "Apple", architecture: "apple", device: "M4", description: "Apple GPU" }, isFallbackAdapter: false }), "hardware");
  assert.equal(classifyWebGpuAdapter({ info: { description: "SwiftShader Device (Subzero)" }, isFallbackAdapter: false }), "software");
  assert.equal(classifyWebGpuAdapter({ info: {}, isFallbackAdapter: false }), "unknown");
  assert.equal(classifyWebGpuAdapter({ info: { vendor: "NVIDIA", device: "RTX" }, isFallbackAdapter: true }), "software");
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  try {
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { gpu: { requestAdapter: async () => ({
      info: { vendor: "Apple", architecture: "apple", device: "M4", description: "Apple GPU" }, isFallbackAdapter: false,
    }) } } });
    const page = { evaluate: (fn) => fn() };
    assert.equal((await requireHardwareWebGpu(page)).verdict, "hardware");
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { gpu: { requestAdapter: async () => ({
      info: { description: "SwiftShader Device (Subzero)" }, isFallbackAdapter: false,
    }) } } });
    await assert.rejects(async () => requireHardwareWebGpu(page), /hardware WebGPU required; adapter verdict=software/);
  } finally {
    if (navigatorDescriptor) Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
    else delete globalThis.navigator;
  }
  await assert.rejects(async () => chromiumLaunchOptionsForBackend("three", { gpu: "turbo" }), /gpu must be software or hardware/);
});

test("Three.js hardware screenshot init selects TLX WebGPU, native presentation and Ultra preset", async () => {
  const { installProbeInit } = await import(pathToFileURL(join(ROOT, "tools/shot/probe-page.mjs")).href);
  let init;
  await installProbeInit({ addInitScript: (fn, args) => { init = { fn, args }; } },
    { backend: "three", tlxWebgpu: true, hardware: true, ultra: true, motion: true });
  const local = new Map(), session = new Map();
  const storage = (map) => ({ setItem: (key, value) => map.set(key, value), removeItem: (key) => map.delete(key), getItem: (key) => map.get(key) ?? null });
  const window = { addEventListener() {} };
  const vm = await import("node:vm");
  vm.runInNewContext(`(${init.fn.toString()})(args)`, { args: init.args, window,
    localStorage: storage(local), sessionStorage: storage(session) });
  assert.equal(local.get("apex26.gfxBackend"), "three");
  assert.equal(local.get("apex26.tlxForceGL"), "0");
  assert.equal(local.get("apex26.gfxPreset"), '"ultra"');
  assert.equal(local.get("apex26.gfxWgxLevel"), "0");
  assert.equal(session.get("apex26.wgxCapture"), "0");
});

function fakeChromium({ hang = false, connectFails = false } = {}) {
  const calls = [], browser = new EventEmitter();
  const child = { pid: 12345, exitCode: null, signalCode: null,
    kill: (signal) => { calls.push(["child.kill", signal]); child.signalCode = signal; } };
  browser.close = async (...args) => { calls.push(["browser.close", ...args]); if (hang) await new Promise(() => {}); browser.emit("disconnected"); };
  const owner = { process: () => child, wsEndpoint: () => "ws://127.0.0.1/fixture",
    close: async () => { calls.push(["owner.close"]); child.exitCode = 0; },
    kill: async () => { calls.push(["owner.kill"]); child.signalCode = "SIGKILL"; } };
  return { browser, child, calls, chromium: {
    launchServer: async (opts) => { calls.push(["launchServer", opts]); return owner; },
    connect: async (url, opts) => { calls.push(["connect", url, opts]); if (connectFails) throw new Error("connection failed"); return browser; },
  }, kill: (...args) => { calls.push(["process.kill", ...args]); child.signalCode = args[1]; } };
}

test("owned BrowserServer returns Browser API, preserves close options and reports selection", async () => {
  const { launchChromium, chromiumLaunchInfo } = await import(pathToFileURL(harnessPath).href);
  const f = fakeChromium();
  const browser = await launchChromium({ executablePath: "/fixture/chrome", browserFlavor: "full" }, f);
  assert.equal(browser, f.browser);
  const launch = f.calls.find(([name]) => name === "launchServer")[1];
  assert.equal(launch.executablePath, "/fixture/chrome"); assert.equal(launch.host, "127.0.0.1");
  assert.equal(launch.browserFlavor, undefined); assert.equal(launch.handleSIGTERM, false);
  assert.equal(chromiumLaunchInfo(browser).source, "option:executablePath");
  assert.equal(chromiumLaunchInfo(browser).requestedFlavor, "chromium");
  await browser.close({ reason: "unit test finished" });
  assert.deepEqual(f.calls.find(([name]) => name === "browser.close"), ["browser.close", { reason: "unit test finished" }]);
  assert.equal(f.calls.filter(([name]) => name === "owner.close").length, 1);
  assert.equal(f.calls.filter(([name]) => name === "process.kill").length, 0);
});

test("managed capture-cell proof rejects a detached survivor even after clean BrowserServer shutdown", async (t) => {
  const { alive } = await import("../../tools/lib/process-tree.mjs");
  const childSource = `
import { spawn } from "node:child_process";
if (process.argv[1] === "leak") {
  const survivor = spawn(process.execPath, ["-e", "setTimeout(() => {}, 15000)"], { detached: true, stdio: "ignore" });
  survivor.unref();
  process.send(survivor.pid);
} else process.send(null);
setTimeout(() => {}, 15000);
`;
  const captureSource = `
import { EventEmitter, once } from "node:events";
import { spawn } from "node:child_process";
import { launchChromium, captureSetBrowserCleanupVerified } from ${JSON.stringify(pathToFileURL(harnessPath).href)};
const ownerProcess = spawn(process.execPath, ["--input-type=module", "-e", ${JSON.stringify(childSource)}, process.argv[1]],
  { detached: true, stdio: ["ignore", "ignore", "inherit", "ipc"] });
const exited = once(ownerProcess, "exit");
const [survivor] = await once(ownerProcess, "message");
process.send({ survivor });
const browser = new EventEmitter();
browser.close = async () => {};
const owner = { process: () => ownerProcess, wsEndpoint: () => "ws://127.0.0.1/fixture",
  async close() { ownerProcess.kill("SIGTERM"); await exited; }, async kill() {} };
await launchChromium({ executablePath: "/fixture/chrome" }, {
  chromium: { launchServer: async () => owner, connect: async () => browser }, kill() {},
});
await browser.close();
if (process.env.APEX_CAPTURE_SET_CELL_PROOF === "warm") {
  process.send({ captureSetCleanupVerified: await captureSetBrowserCleanupVerified() });
}
`;
  for (const mode of ["cold", "warm"]) for (const leak of [false, true]) {
    await t.test(`${mode}: ${leak ? "detached survivor" : "all identities exited"}`, async (t) => {
      const proc = spawn(process.execPath, ["--input-type=module", "-e", captureSource, leak ? "leak" : "clean"], {
        cwd: ROOT, stdio: ["ignore", "ignore", "pipe", "ipc"], env: cleanEnv({ APEX_CAPTURE_SET_CELL_PROOF: mode }),
      });
      const messages = [];
      let errors = "";
      proc.stderr.on("data", (chunk) => { errors += chunk; });
      proc.on("message", (value) => { messages.push(value); });
      t.after(() => {
        const child = messages.find((m) => m.survivor)?.survivor;
        if (child && alive(child)) process.kill(child, "SIGTERM");
      });
      assert.equal((await once(proc, "close"))[0], 0, errors);
      assert.equal(messages.find((m) => "captureSetCleanupVerified" in m)?.captureSetCleanupVerified, !leak);
      if (leak) assert.ok(alive(messages.find((m) => m.survivor).survivor));
    });
  }
});

test("hung direct Browser.close and shutdown retain the owned group until bounded force", async () => {
  const { launchChromium, shutdown } = await import(pathToFileURL(harnessPath).href);
  const f = fakeChromium({ hang: true });
  const browser = await launchChromium({ executablePath: "/fixture/chrome" }, { ...f, closeTimeoutMs: 10 });
  const close = browser.close();
  await Promise.all([close, shutdown()]);
  assert.equal(f.calls.filter(([name]) => name === "browser.close").length, 1);
  assert.deepEqual(f.calls.find(([name]) => name === "process.kill"), ["process.kill", -12345, "SIGKILL"]);
  assert.ok(f.calls.some(([name]) => name === "owner.kill"));
});

test("failed connect and unexpected disconnect close BrowserServer ownership", async () => {
  const { launchChromium, shutdown } = await import(pathToFileURL(harnessPath).href);
  const failed = fakeChromium({ connectFails: true });
  const phases = [];
  await assert.rejects(launchChromium({ executablePath: "/fixture/chrome" }, { ...failed, onPhase: (...args) => phases.push(args) }), /connection failed/);
  assert.deepEqual(phases, [["browser-launch", "started"], ["browser-launch", "completed"], ["browser-connect", "started"]]);
  assert.equal(failed.calls.filter(([name]) => name === "owner.close").length, 1);
  const f = fakeChromium();
  const browser = await launchChromium({ executablePath: "/fixture/chrome" }, f);
  browser.emit("disconnected");
  await shutdown();
  assert.equal(f.calls.filter(([name]) => name === "owner.close").length, 1);
});

test("shutdown during server launch reaps a late owner instead of returning an orphan", async () => {
  const { launchChromium, shutdown } = await import(pathToFileURL(harnessPath).href);
  const f = fakeChromium();
  const original = f.chromium.launchServer;
  let resume;
  f.chromium.launchServer = async (opts) => { await new Promise((resolve) => { resume = resolve; }); return original(opts); };
  const launching = launchChromium({ executablePath: "/fixture/chrome" }, f);
  await shutdown(); resume();
  await assert.rejects(launching, /acquisition interrupted/);
  assert.equal(f.calls.filter(([name]) => name === "owner.close").length, 1);
  assert.equal(f.calls.filter(([name]) => name === "connect").length, 0);
});

test("snapshot cache pins immutable bytes, keeps absolute requests consistent and rejects unread edits", async () => {
  const { startStaticServer } = await import(pathToFileURL(harnessPath).href);
  const dir = mkdtempSync(join(ROOT, "scratch", "server-snapshot-"));
  mkdirSync(join(dir, "assets"));
  const assetA = ["assets", "a.js"].join("/"), assetB = ["assets", "b.js"].join("/");
  writeFileSync(join(dir, "index.html"), "<script src='" + assetA + "?v=dev'></script>");
  writeFileSync(join(dir, "assets", "a.js"), "old bytes");
  writeFileSync(join(dir, "assets", "b.js"), "unread bytes");
  let server;
  try {
    server = await startStaticServer(dir, { immutableAssets: { namespace: "fixture-v1" } });
    assert.match(server.snapshotUrl, /\/__apex_snapshot\/fixture-v1\/$/);
    const response = await fetch(server.snapshotUrl + assetA + "?v=dev");
    assert.equal(await response.text(), "old bytes");
    assert.equal(response.headers.get("content-type"), "application/javascript; charset=utf-8");
    assert.match(response.headers.get("cache-control"), /immutable/);
    const etag = response.headers.get("etag"); assert.ok(etag);
    writeFileSync(join(dir, "assets", "a.js"), "edited bytes");
    writeFileSync(join(dir, "assets", "b.js"), "edited unread bytes");
    const absolute = await fetch(server.url + assetA + "?v=dev");
    assert.equal(await absolute.text(), "old bytes"); assert.equal(absolute.headers.get("cache-control"), "no-store");
    const edited = await fetch(server.snapshotUrl + assetB);
    assert.equal(edited.status, 409); assert.equal(edited.headers.get("cache-control"), "no-store");
    assert.equal((await fetch(server.snapshotUrl + assetA, { headers: { "If-None-Match": etag } })).status, 304);
    assert.equal((await fetch(server.snapshotUrl + assetA, { method: "HEAD" })).headers.get("content-length"), "9");
    assert.equal((await fetch(server.url + "__apex_snapshot/wrong/" + assetA)).status, 404);
    await server.close();
    server = await startStaticServer(dir);
    const live = await fetch(server.url + assetA);
    assert.equal(await live.text(), "edited bytes"); assert.equal(live.headers.get("cache-control"), "no-store");
    assert.equal(server.snapshotUrl, null);
  } finally { await server?.close(); rmSync(dir, { recursive: true, force: true }); }
});


test("explicit launch environments clear dead local DISPLAY without mutating caller state", async () => {
  const { launchChromium } = await import(pathToFileURL(harnessPath).href);
  const f = fakeChromium(), env = { DISPLAY: ":9999999", APEX_KEEP_DISPLAY: "0", PATH: "/fixture/bin" };
  const browser = await launchChromium({ executablePath: "/fixture/chrome", env }, f);
  const launch = f.calls.find(([name]) => name === "launchServer")[1];
  assert.equal(launch.env.DISPLAY, undefined);
  assert.equal(launch.env.PATH, env.PATH); assert.equal(env.DISPLAY, ":9999999");
  await browser.close();
  const kept = fakeChromium();
  const headed = await launchChromium({ executablePath: "/fixture/chrome", headless: false, env }, kept);
  assert.equal(kept.calls.find(([name]) => name === "launchServer")[1].env.DISPLAY, env.DISPLAY);
  await headed.close();
});

test("a hanging Browser close remains owned and shutdown kills its process group", async () => {
  const { spawn } = await import("node:child_process");
  const { once } = await import("node:events");
  const { trackBrowserOwner, shutdown } = await import(pathToFileURL(harnessPath).href);
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore" });
  await once(child, "spawn");
  const exited = once(child, "exit");
  let ownerClosed = false;
  const browser = trackBrowserOwner({ close: () => new Promise(() => {}) }, {
    process: () => child, close: async () => { ownerClosed = true; },
  });
  browser.close();
  try {
    await shutdown();
    const [, signal] = await exited;
    assert.equal(signal, "SIGKILL");
    assert.equal(ownerClosed, false, "hung browser close never reaches graceful owner close");
  } finally { if (child.exitCode == null && child.signalCode == null) process.kill(-child.pid, "SIGKILL"); }
});

test("graceful Browser close closes the supported process owner too", async () => {
  const { trackBrowserOwner, shutdown } = await import(pathToFileURL(harnessPath).href);
  const calls = [];
  const browser = trackBrowserOwner({ close: async options => calls.push(options.reason) }, {
    close: async () => calls.push("owner"), process: () => ({ exitCode: 0 }),
  });
  await browser.close({ reason: "finished" });
  await shutdown();
  assert.deepEqual(calls, ["finished", "owner"]);
});

test("tools/serve.mjs: a following flag does not provide a missing option value", async () => {
  const { parseServeArgs } = await import("../../tools/serve.mjs");
  assert.deepEqual(parseServeArgs(["--host", "--help"]), { error: "--host needs a value" });
  assert.deepEqual(parseServeArgs(["--host", "-h"]), { error: "--host needs a value" });
  assert.deepEqual(parseServeArgs(["--host", "--port=3000"]), { error: "--host needs a value" });
  assert.deepEqual(parseServeArgs(["--port", "--host", "localhost"]), { error: "--port needs a value" });
  assert.deepEqual(parseServeArgs(["--port", "-1"]), { error: "--port must be 0-65535, got -1" });
  assert.deepEqual(parseServeArgs(["--host=::1", "--port", "0"]), { port: 0, host: "::1", help: false });
  assert.deepEqual(parseServeArgs(["--host", "localhost", "--port=3000"]), { port: 3000, host: "localhost", help: false });
  assert.throws(() => execFileSync(process.execPath, ["tools/serve.mjs", "--host", "--port=3000"], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }), {
    status: 2,
    stdout: "",
    stderr: "serve: --host needs a value\nusage: node tools/serve.mjs [--port 3456] [--host 127.0.0.1]\n",
  });
});

// tools/serve.mjs replaces `npx serve -l 3456 .`, which leaked one open file per 304 and died
// with EMFILE after ~20k conditional requests in a long browser session (2026-11 live-play audit).
test("tools/serve.mjs: 500 conditional GETs leave the open-file count flat; argv is strict", async () => {
  const { serve, parseServeArgs } = await import("../../tools/serve.mjs");
  assert.deepEqual(parseServeArgs([]), { port: 3456, host: "127.0.0.1", help: false });
  assert.equal(parseServeArgs(["--port", "0"]).port, 0);
  assert.equal(parseServeArgs(["-l", "3456"]).error, "unknown argument -l");
  assert.equal(parseServeArgs(["--port", "x"]).error, "--port must be 0-65535, got x");
  const help = execFileSync(process.execPath, ["tools/serve.mjs", "--help"], { encoding: "utf8" });
  assert.equal(help.trim(), "usage: node tools/serve.mjs [--port 3456] [--host 127.0.0.1]");
  const fds = () => readdirSync("/proc/self/fd").length;
  const srv = await serve({ port: 0 });
  try {
    const first = await fetch(srv.url + "index.html");
    assert.equal(first.status, 200);
    assert.equal(first.headers.get("content-type"), "text/html; charset=utf-8");
    await first.arrayBuffer();
    const js = await fetch(srv.url + "js/core/log.js");
    assert.equal(js.headers.get("content-type"), "application/javascript; charset=utf-8");
    await js.arrayBuffer();
    const before = fds();
    for (let i = 0; i < 500; i++) {
      const r = await fetch(srv.url + (i % 2 ? "index.html" : "js/core/log.js"), {
        headers: { "If-None-Match": '"x"', "If-Modified-Since": new Date().toUTCString() } });
      await r.arrayBuffer();
    }
    const after = fds();
    assert.ok(after - before < 20, `open files grew ${before} -> ${after} over 500 conditional requests`);
  } finally { await srv.close(); }
});
