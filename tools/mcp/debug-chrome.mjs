#!/usr/bin/env node
// @doc CLI + apex_debug_chrome: start/status/stop the shared headless Chromium (CDP 9222) that debug MCPs attach to.
// Usage: node tools/mcp/debug-chrome.mjs start [--port 9222] [--url <page>] [--webgpu] | status | stop
// The debugger MCP never launches Chrome; the parent runs this, attaches, and stops it. Kills only its own PIDs.
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromiumPath, executableFile } from "../lib/chromium-path.mjs";
import { BRYCE_DPR, BRYCE_WINDOWS } from "../lib/bryce-phone.mjs";
import { liveSpecRun } from "../ci/test-bg.mjs";
import { readLock, reapStaleLock, processBirth, compareJobBirth, readJobExitReceipt, jobCleanupStatus, publishJobManifest, takeJobAdmission } from "./job-admission.mjs";
import { alive as processAlive, validPid } from "../lib/process-tree.mjs";
import { isMain } from "../lib/is-main.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DIR = path.join(ROOT, "artifacts/debug-chrome");
const PID_FILE = path.join(DIR, "pids.json");
const PROFILE = path.join(ROOT, "scratch/debug-chrome");
const SERVER_PORT = 3456;
const LOCK_PATH = path.join(ROOT, "scratch", "apex-browser.lock");
const JOB_DIR = path.join(ROOT, "artifacts", "logs", "apex-jobs");
const JOB_ID_RE = /^[a-z][a-z0-9_]{0,39}-[0-9a-z]{1,12}-[1-9][0-9]{0,9}-[0-9a-f]{12}$/;
export const DEBUG_LAUNCH_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

// headless=new --window-size is the OUTER window: 844x390 gave an 844x198 viewport. The viewport is
// therefore set by a small holder process (Emulation.setDeviceMetricsOverride lives only as long as
// the CDP session that set it) and verified through innerWidth x innerHeight.
// phone-landscape carries an iPhone UA: GLX.isMobile and the mobile render tier are UA-driven, so
// viewport + touch alone stayed on the desktop tier (measured 2026-10-19: tier 0 vs 2,
// docs/notes/BROWSER-MCP-DEEP-DIVE-2026-10-19.md). --user-agent is process-wide, so new tabs get it too.
export const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const phone = BRYCE_WINDOWS.standalone;
export const DEVICES = {
  "phone-landscape": { width: phone.width, height: phone.height, deviceScaleFactor: BRYCE_DPR, insets: phone.insets, mobile: true, touch: true, ua: IPHONE_UA },
  desktop: { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false, touch: false },
};
// The proven cloud-container flags (issue #2534). --webgpu only adds the WebGPU switch.
export function chromeArgs({ port = 9222, url, webgpu = false, device = "phone-landscape" } = {}) {
  const d = DEVICES[device] || DEVICES["phone-landscape"];
  return ["--headless=new", "--no-sandbox", `--remote-debugging-port=${port}`, "--remote-debugging-address=127.0.0.1",
    `--user-data-dir=${PROFILE}`, "--use-angle=swiftshader", "--enable-unsafe-swiftshader", `--window-size=${d.width},${d.height}`,
    ...(d.ua ? [`--user-agent=${d.ua}`] : []), ...(webgpu ? ["--enable-unsafe-webgpu"] : []), url || `http://127.0.0.1:${SERVER_PORT}/`];
}
// Refuse beside a Playwright/test-bg run (one browser at a time) or a busy box.
export function refusal({ load = os.loadavg()[0], live = liveRun() } = {}) {
  if (live) return `a browser test run is live (${live}); one browser at a time — wait for it or use node tools/ci/test-bg.mjs --status`;
  if (load >= 3) return `loadavg ${load.toFixed(2)} >= 3; the machine is busy — reap what is running first`;
  return null;
}
// One browser at a time, the apex-tools way: the browser lock (unless the apex_debug_chrome call that spawned this
// CLI holds it: lock pid === our parent) and any running browser job from artifacts/logs/apex-jobs/.
export function browserOccupant({ lockPath = LOCK_PATH, jobDir = JOB_DIR, ppid = process.ppid, alive = processAlive, birthOf = processBirth } = {}) {
  reapStaleLock(lockPath, { alive, birthOf });
  const lock = readLock(lockPath, { alive, birthOf });
  if (lock.cleanupPending) return `the browser lock (scratch/apex-browser.lock) is held for cleanup from pid ${lock.pid}`;
  if (lock.held && lock.pid !== ppid) return `the browser lock (scratch/apex-browser.lock) is held by pid ${lock.pid ?? "?"}${lock.tool ? ` (${lock.tool})` : ""}`;
  let files = [];
  try { files = readdirSync(jobDir).filter(f => f.endsWith(".json") && JOB_ID_RE.test(f.slice(0, -5))); } catch { return null; }
  for (const f of files) {
    let m;
    try { m = JSON.parse(readFileSync(path.join(jobDir, f), "utf8")); } catch { continue; }
    if (!m || m.id !== f.slice(0, -5) || m.browser !== true) continue;
    const cleanup = jobCleanupStatus(path.join(jobDir, `${m.id}.cancelled`), { isAlive: alive, birthOf });
    if (cleanup === "pending" || (cleanup === null && m.state === "cancelled")) {
      return `browser job ${m.id} cleanup is pending; apex_job_status / apex_job_cancel it first`;
    }
    if (cleanup === "complete" || !["running", "starting"].includes(m.state)) continue;
    if (m.state === "running" && readJobExitReceipt(path.join(jobDir, `${m.id}.exit`)) != null) continue;
    const pid = Number(m.state === "starting" ? m.owner?.pid : m.pid);
    if (!Number.isInteger(pid) || pid <= 0 || !alive(pid)) continue;
    const birth = m.state === "starting" ? m.owner?.birth : m.birth;
    if (compareJobBirth(birth, birthOf(pid)) === "different") continue;
    return `browser job ${m.id} is running (pid ${pid}); apex_job_status / apex_job_cancel it first`;
  }
  return null;
}
function liveRun() {
  try { return liveSpecRun(); } catch (_) { return null; }
}
// browser-use (plugin MCP) finds a local browser only through DevToolsActivePort in a standard profile
// dir; headless Chromium never writes one, so start writes it (Chrome's format: port, then the browser
// target path) and stop removes it when it still names our port. browser-use also reads the dir's
// SingletonLock: with none it calls the file left over and launches its own Chromium beside ours (a second
// browser, measured 2026-12-07), so start first links one naming our Chrome (`<host>-<pid>`, Chrome's form)
// unless a live browser already holds it, and stop unlinks it only while it still names our pid.
export function discoveryFile({ configHome = process.env.XDG_CONFIG_HOME, home = os.homedir() } = {}) {
  // XDG paths must be absolute. Respect a writable runtime config directory
  // instead of trying to create files in a sandbox's read-only home.
  const base = configHome && path.isAbsolute(configHome) ? configHome : path.join(home, ".config");
  return path.join(base, "chromium", "DevToolsActivePort");
}
const BU_DISCOVERY = discoveryFile();
export const discoveryText = (port, wsUrl) => `${port}\n${new URL(wsUrl).pathname}\n`;
const lockOf = file => path.join(path.dirname(file), "SingletonLock");
const lockPid = target => Number(String(target).slice(String(target).lastIndexOf("-") + 1));
// Link SingletonLock → `<host>-<pid>` before DevToolsActivePort is written (browser-use wants the file no older
// than the lock). A lock naming a live process other than ours is a real browser's: left alone. → linked?
export function claimLock(pid, file = BU_DISCOVERY, { host = os.hostname(), alive = processAlive } = {}) {
  const lock = lockOf(file);
  try {
    const held = lockPid(readlinkSync(lock));
    if (held !== pid && alive(held)) return false;
    rmSync(lock, { force: true });
  } catch (e) { if (e.code !== "ENOENT") return false; }
  try { mkdirSync(path.dirname(lock), { recursive: true }); symlinkSync(`${host}-${pid}`, lock); return true; } catch { return false; }
}
export function releaseLock(pid, file = BU_DISCOVERY) {
  try { if (lockPid(readlinkSync(lockOf(file))) === pid) { rmSync(lockOf(file), { force: true }); return true; } } catch {}
  return false;
}
function writeDiscovery(port, chromePid, ws, file = BU_DISCOVERY) {
  if (chromePid && !claimLock(chromePid, file)) throw Error("another browser owns the discovery lock");
  mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, discoveryText(port, ws));
  return file;
}
export function removeDiscovery(port, file = BU_DISCOVERY, chromePid = null, ws = null) {
  if (!ws && chromePid) releaseLock(chromePid, file); // Legacy records only know the port and PID.
  try {
    const contents = readFileSync(file, "utf8");
    if (ws ? contents === discoveryText(port, ws) : contents.split("\n")[0] === String(port)) {
      if (ws && chromePid) releaseLock(chromePid, file);
      rmSync(file, { force: true });
      return true;
    }
  } catch {}
  return false;
}
const readPids = () => { try { return JSON.parse(readFileSync(PID_FILE, "utf8")); } catch { return null; } };
const cmdline = pid => { try { return readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " "); } catch { return null; } };
// A recorded PID is ours only while its command line still carries the marker we launched it with.
export const owns = (p, read = cmdline) => validPid(p?.pid) && !!p.marker && (read(p.pid) || "").includes(p.marker);
const chromeProcess = manifest => manifest?.procs?.find(p => p.role === "chrome");
const matchesProcess = (p, read, birthOf) => owns(p, read) && compareJobBirth(p.birth, birthOf(p.pid)) === "same";
const matchesManifestProcess = (manifest, p, read, birthOf) => manifest.launchId ? matchesProcess(p, read, birthOf) : owns(p, read);
// The endpoint other tools attach to by default (js-debugger, apex_status), or null when not running.
export function runningEndpoint({ pids = readPids(), read = cmdline, birthOf = processBirth } = {}) {
  const chrome = chromeProcess(pids);
  return chrome && matchesManifestProcess(pids, chrome, read, birthOf) ? `http://127.0.0.1:${pids.port}` : null;
}
export async function stop({ kill = (pid, sig) => process.kill(pid, sig), read = cmdline, birthOf = processBirth,
  pids = readPids(), wait = ms => new Promise(r => setTimeout(r, ms)), current = () => true } = {}) {
  if (!pids) return { stopped: [], skipped: [], note: "no pid file; nothing to stop" };
  const stopped = [], skipped = [];
  const canSignal = p => current() && matchesManifestProcess(pids, p, read, birthOf);
  for (const p of pids.procs) {
    if (!canSignal(p)) { skipped.push({ ...p, reason: "process or launch identity changed or is unavailable" }); continue; }
    // Detached children lead their own process groups.
    try { kill(-p.pid, "SIGTERM"); }
    catch {
      if (canSignal(p)) { try { kill(p.pid, "SIGTERM"); } catch {} }
    }
    stopped.push(p);
  }
  await wait(1500);
  for (const p of stopped) if (canSignal(p)) { try { kill(-p.pid, "SIGKILL"); } catch {} }
  return { stopped, skipped };
}

export async function stopDebugSession({ expectedLaunchId, readManifest = readPids,
  removeManifest = () => rmSync(PID_FILE, { force: true }), discovery = BU_DISCOVERY,
  read = cmdline, birthOf = processBirth, alive = processAlive, ...options } = {}) {
  const pids = readManifest(), chrome = chromeProcess(pids);
  if (expectedLaunchId !== undefined && (typeof expectedLaunchId !== "string" || !DEBUG_LAUNCH_ID.test(expectedLaunchId) ||
      pids?.launchId !== expectedLaunchId || !matchesProcess(chrome, read, birthOf))) {
    return { ok: false, error: "debug_chrome_identity_changed", stopped: [], skipped: [] };
  }
  if (!pids) return stop({ pids });
  const current = () => {
    const observed = readManifest();
    return pids.launchId ? observed?.launchId === pids.launchId : JSON.stringify(observed) === JSON.stringify(pids);
  };
  const result = await stop({ ...options, pids, read, birthOf, current });
  if (!current()) return { ...result, ok: false, error: "debug_chrome_identity_changed" };
  // A surviving original PID keeps the record for an operator to observe and clean up.
  if (pids.launchId && pids.procs.some(p => validPid(p.pid) && alive(p.pid) && compareJobBirth(p.birth, birthOf(p.pid)) !== "different")) {
    return { ...result, ok: false, error: "debug_chrome_cleanup_unverified" };
  }
  if (pids.browserWs && chrome && !alive(chrome.pid)) {
    result.discoveryRemoved = removeDiscovery(pids.port, discovery, chrome?.pid, pids.browserWs);
  } else if (!pids.launchId && pids.port) {
    result.discoveryRemoved = removeDiscovery(pids.port, discovery, chrome?.pid);
  }
  removeManifest();
  return result;
}
// One-shot CDP call on the first page target (read-only use: status/verification).
async function pageSocket(port) {
  const rows = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) })).json();
  const page = rows.find(t => t.type === "page");
  if (!page) throw Error("no page target");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(Error("CDP socket error")); });
  let id = 0; const pending = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); const p = pending.get(m.id); if (p) { pending.delete(m.id); m.error ? p.rej(Error(m.error.message)) : p.res(m.result); } };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id;
    const t = setTimeout(() => { pending.delete(i); rej(Error(method + " timed out")); }, 8000);
    pending.set(i, { res: v => { clearTimeout(t); res(v); }, rej: e => { clearTimeout(t); rej(e); } });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  return { send, ws };
}
async function viewport(port) {
  const { send, ws } = await pageSocket(port);
  try { return (await send("Runtime.evaluate", { expression: 'innerWidth + "x" + innerHeight', returnByValue: true })).result.value; } finally { ws.close(); }
}
// --headless-game (field note, incidents lane): loading or reloading the game with drawing on pegs the
// SwiftShader GPU process. Launch on about:blank, then navigate to the game, then __apex.headless(true)
// the moment it is up (the game URL never renders with drawing on for long).
export const headlessGamePlan = url => [{ navigate: "about:blank" }, { navigate: url },
  { waitFor: 'document.readyState === "complete" && typeof window.__apex === "object"' }, { evaluate: "__apex.headless(true)" }];
async function runPlan(port, plan) {
  const { send, ws } = await pageSocket(port);
  try {
    for (const step of plan) {
      if (step.navigate) { await send("Page.navigate", { url: step.navigate }); await new Promise(r => setTimeout(r, 700)); }
      else if (step.waitFor) {
        let ok = false;
        for (let i = 0; i < 120 && !ok; i++) { ok = (await send("Runtime.evaluate", { expression: step.waitFor, returnByValue: true }).catch(() => ({}))).result?.value === true; if (!ok) await new Promise(r => setTimeout(r, 500)); }
        if (!ok) throw Error("game did not finish loading within 60 s");
      } else await send("Runtime.evaluate", { expression: step.evaluate, returnByValue: true });
    }
  } finally { ws.close(); }
}
// The holder keeps its CDP session open so the override outlives this CLI.
async function hold(port, device) {
  const d = DEVICES[device]; const { send, ws } = await pageSocket(port);
  await send("Emulation.setDeviceMetricsOverride", { width: d.width, height: d.height, deviceScaleFactor: d.deviceScaleFactor, mobile: d.mobile,
    ...(d.mobile ? { screenWidth: d.width, screenHeight: d.height, screenOrientation: { type: "landscapePrimary", angle: 90 } } : {}) });
  if (d.insets) await send("Emulation.setSafeAreaInsetsOverride", { insets: d.insets });
  // A hidden/background tab gets no frames, so race() would wait forever: keep the page focused.
  await send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
  await send("Emulation.setTouchEmulationEnabled", { enabled: d.touch, maxTouchPoints: d.touch ? 5 : 0 });
  await new Promise(res => { ws.onclose = res; });
}
async function endpointTargets(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) });
    return (await r.json()).filter(t => t.type === "page").map(t => ({ id: t.id, url: t.url, title: t.title }));
  } catch (e) { return { error: e.cause?.code || e.name }; }
}
async function endpointBrowserWs(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/version`, { redirect: "error", signal: AbortSignal.timeout(3000) });
    return response.ok ? (await response.json()).webSocketDebuggerUrl : null;
  } catch { return null; }
}

export function announcedBrowserWs(port, log) {
  const ws = /(?:^|\n)DevTools listening on (ws:\/\/[^\s]+)(?:\r?\n|$)/.exec(log)?.[1];
  const url = ws && URL.parse(ws);
  return url?.origin === `ws://127.0.0.1:${port}` && ws.startsWith(`ws://127.0.0.1:${port}/devtools/browser/`) &&
    !url.search && !url.hash ? ws : null;
}

function launchLogHead(log) {
  let fd;
  try {
    fd = openSync(path.join(DIR, log), "r");
    const bytes = Buffer.alloc(64 * 1024);
    return bytes.toString("utf8", 0, readSync(fd, bytes, 0, bytes.length, 0));
  } finally { if (fd !== undefined) closeSync(fd); }
}

export function verifiedLaunch(manifest, browserWs, { read = cmdline, birthOf = processBirth } = {}) {
  return typeof manifest?.launchId === "string" && DEBUG_LAUNCH_ID.test(manifest.launchId) &&
    !!manifest.browserWs && manifest.browserWs === browserWs && matchesProcess(chromeProcess(manifest), read, birthOf)
    ? manifest.launchId : null;
}

const argOf = (args, flag, d) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : d; };
// Real binaries, not PATH shell wrappers (Cloud's /usr/local/bin/google-chrome forces a shared
// profile and a fixed debugging port). Same preference as playwright-mcp.sh / chrome-devtools-mcp.sh.
const CHROME_CANDIDATES = ["/opt/google/chrome/chrome", "/usr/bin/google-chrome-stable"];
const NO_CHROMIUM = "no Chromium found; set CHROMIUM_PATH or run: npx playwright install chromium";
// Explicit CHROMIUM_PATH / CHROME / PW_CHROMIUM that is not executable is a refusal.
// Nothing discovered is the existing "no Chromium" error. Both are decided before any child exists.
export function resolveChrome({ env = process.env, usable = executableFile, fallback = chromiumPath } = {}) {
  const explicit = env.CHROMIUM_PATH || env.CHROME || env.PW_CHROMIUM;
  if (explicit) {
    if (!usable(explicit)) return { chrome: null, error: `refusing to start: ${explicit} is not a Chromium binary` };
    return { chrome: explicit, error: null };
  }
  const chrome = CHROME_CANDIDATES.find((p) => usable(p)) || fallback();
  if (!chrome) return { chrome: null, error: NO_CHROMIUM };
  return { chrome, error: null };
}
// Detached spawn. The error listener is on before the next turn, so a bad binary rejects
// this promise instead of crashing the process on an unhandled 'error'.
export function launch(cmd, args, marker, log, { spawnFn = spawn, open = openSync, dir = DIR, cwd = ROOT } = {}) {
  const logPath = path.join(dir, log);
  const fd = open(logPath, "a");
  return new Promise((resolve, reject) => {
    let child;
    try { child = spawnFn(cmd, args, { cwd, detached: true, stdio: ["ignore", fd, fd] }); }
    catch (e) { reject(e); return; }
    if (!child || typeof child.on !== "function") { reject(Error(`spawn ${cmd} returned no process`)); return; }
    let settled = false;
    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : Error(String(err)));
    });
    const opened = () => {
      if (settled) return;
      settled = true;
      if (typeof child.unref === "function") child.unref();
      resolve({ pid: child.pid, marker, cmd: path.basename(cmd), log: path.relative(ROOT, logPath) });
    };
    if (typeof child.once === "function") child.once("spawn", opened);
    else child.on("spawn", opened);
  });
}
function refusalFrom(err) {
  const msg = err?.message || String(err);
  return Error(msg.startsWith("refusing to start:") ? msg : `refusing to start: ${msg}`);
}
// Chromium lookup first, then the :3456 server, then Chrome. A miss throws with nothing spawned.
// A spawn error stops whatever this call already launched and returns a refusal.
export async function openDebugSession({
  env = process.env, usable = executableFile, fallback = chromiumPath,
  serverUp = false, port = 9222, url, webgpu = false, headlessGame = false, device = "phone-landscape",
  serverPort = SERVER_PORT, launchFn = launch, stopFn = stop, birthOf = processBirth, launchId,
} = {}) {
  const resolved = resolveChrome({ env, usable, fallback });
  if (!resolved.chrome) throw Error(resolved.error || NO_CHROMIUM);
  const procs = [];
  const track = async (role, cmd, args, marker, logName) => {
    let row;
    try { row = await launchFn(cmd, args, marker, logName); }
    catch (e) {
      if (procs.length) await stopFn({ pids: { ...(launchId && { launchId }), procs } });
      throw refusalFrom(e);
    }
    procs.push({ role, ...row, ...(launchId && { birth: birthOf(row.pid) }) });
  };
  if (!serverUp) await track("server", "python3", ["-m", "http.server", String(serverPort), "--bind", "127.0.0.1"], `http.server ${serverPort}`, "server.log");
  await track("chrome", resolved.chrome, chromeArgs({ port, url: headlessGame ? "about:blank" : url, webgpu, device }),
    `--remote-debugging-port=${port}`, launchId ? `chrome-${launchId}.log` : "chrome.log");
  return procs;
}
export async function main(args = process.argv.slice(2)) {
  const cmd = args.includes("--help") || args.includes("-h") ? "help" : args[0] || "help";
  if (cmd === "status") {
    const p = readPids();
    if (!p) { console.log(JSON.stringify({ running: false })); return 0; }
    const live = p.procs.map(x => ({ ...x, alive: matchesManifestProcess(p, x, cmdline, processBirth) }));
    const chrome = live.find(x => x.role === "chrome");
    const launchId = p.launchId ? verifiedLaunch(p, await endpointBrowserWs(p.port)) : null;
    const targets = await endpointTargets(p.port);
    const vp = (!p.launchId || launchId) && Array.isArray(targets) && targets.length
      ? await viewport(p.port).catch(e => `unavailable: ${e.message}`) : null;
    console.log(JSON.stringify({ running: live.some(x => x.alive), chromeAlive: !!chrome?.alive, cdpResponding: Array.isArray(targets), device: p.device,
      viewport: vp, endpoint: `http://127.0.0.1:${p.port}`, launchId, procs: live, targets }, null, 2));
    return 0;
  }
  // mcp-browser-guard asks this before a browser-use call: who holds the box's one browser (lock or browser job),
  // judged with no lock-holder exemption. Prints the reason, exit 3 when occupied, 0 when free.
  if (cmd === "occupant") { const why = browserOccupant({ ppid: -1 }); if (why) console.log(why); return why ? 3 : 0; }
  if (cmd === "_hold") { await hold(Number(args[1]), args[2]); return 0; }
  if (cmd === "start" || cmd === "stop") {
    const release = takeJobAdmission(path.join(DIR, ".admission"), { pid: process.pid, birth: processBirth(process.pid) }, processBirth);
    if (!release) {
      const starting = cmd === "start";
      console.log(JSON.stringify({ ok: false, ...(starting && { started: false }),
        error: starting ? "debug_chrome_start_refused" : "debug_chrome_busy", message: "Another debug Chrome start or stop is in progress" }));
      return 1;
    }
    try {
      if (cmd === "start") return await start(args);
      const expectedLaunchId = args.includes("--if-launch") ? argOf(args, "--if-launch") ?? null : undefined;
      const result = await stopDebugSession({ expectedLaunchId });
      console.log(JSON.stringify(result, null, 2));
      return result.ok === false ? 1 : 0;
    } finally { release(); }
  }
  return usage(cmd);
}

async function start(args) {
  const port = Number(argOf(args, "--port", 9222)), url = argOf(args, "--url"), webgpu = args.includes("--webgpu"), headlessGame = args.includes("--headless-game"), device = argOf(args, "--device", "phone-landscape");
  if (!DEVICES[device]) throw Error(`--device must be ${Object.keys(DEVICES).join(" or ")}`);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("--port must be 1024-65535");
  if (url) { const u = new URL(url); if (!["127.0.0.1", "localhost"].includes(u.hostname)) throw Error("--url must be a local page"); }
  const existing = readPids();
  if (existing?.procs.some(p => owns(p))) throw Error("already running; use status or stop first");
  const why = browserOccupant() || refusal();
  if (why) {
    console.log(JSON.stringify({ started: false, error: "debug_chrome_start_refused", message: `refusing to start: ${why}` }));
    return 1;
  }
  if (!existsSync(".git") && !existsSync(path.join(ROOT, "index.html"))) throw Error("run from the repo checkout");
  mkdirSync(DIR, { recursive: true }); mkdirSync(PROFILE, { recursive: true });
  const serverUp = await fetch(`http://127.0.0.1:${SERVER_PORT}/`, { signal: AbortSignal.timeout(1500) }).then(() => true, () => false);
  // The checkout's gitignored generated files (docs/notes/DEPLOY-TIME-GEN-2026-10-28.md): built before Chrome loads the title.
  const { ensureBuilt } = await import("../gen/ensure-built.mjs"); ensureBuilt();
  // openDebugSession resolves Chromium before it spawns the :3456 server.
  // Bare `process` in this block is the local `procs` to the checker (TS2552); the global is unambiguous.
  const nodeBin = globalThis.process.execPath;
  const launchId = randomUUID(), startedAt = new Date().toISOString();
  const procs = await openDebugSession({ serverUp, port, url, webgpu, headlessGame, device, launchId });
  const manifest = { launchId, port, device, startedAt, procs };
  const chrome = chromeProcess(manifest);
  publishJobManifest(PID_FILE, manifest);
  for (let i = 0; i < 60; i++) {
    // Chrome itself announces its browser websocket. A preexisting listener may answer the same port.
    const ws = announcedBrowserWs(port, launchLogHead(path.basename(chrome.log)));
    const t = ws && ws === await endpointBrowserWs(port) && matchesProcess(chrome, cmdline, processBirth)
      ? await endpointTargets(port) : null;
    if (Array.isArray(t) && t.length) {
      manifest.browserWs = ws;
      publishJobManifest(PID_FILE, manifest);
      let holder;
      try { holder = await launch(nodeBin, [fileURLToPath(import.meta.url), "_hold", String(port), device], "debug-chrome.mjs _hold", "holder.log"); }
      catch (e) { await stopDebugSession(); throw refusalFrom(e); }
      procs.push({ role: "holder", ...holder, birth: processBirth(holder.pid) });
      publishJobManifest(PID_FILE, manifest);
      let discovery;
      try { discovery = writeDiscovery(port, chrome.pid, ws); }
      catch (e) { discovery = `failed: ${e.message}`; }
      let headless = null;
      if (headlessGame) { try { await runPlan(port, headlessGamePlan(url || `http://127.0.0.1:${SERVER_PORT}/`)); headless = true; } catch (e) { headless = `failed: ${e.message}`; } }
      const want = `${DEVICES[device].width}x${DEVICES[device].height}`; let vp = null;
      for (let j = 0; j < 20 && vp !== want; j++) { await new Promise(r => setTimeout(r, 500)); vp = await viewport(port).catch(() => null); }
      const verified = verifiedLaunch(manifest, await endpointBrowserWs(port));
      console.log(JSON.stringify({ started: true, launchId: verified, ...(headlessGame ? { headlessGame: headless } : {}),
        endpoint: `http://127.0.0.1:${port}`, device, viewport: vp, viewportOk: vp === want,
        browserUseDiscovery: discovery, serverReused: serverUp, targets: t, pidFile: path.relative(ROOT, PID_FILE) }, null, 2));
      return verified && vp === want ? 0 : 1;
    }
    await new Promise(r => setTimeout(r, 500));
  }
  await stopDebugSession();
  throw Error(`Chrome did not expose its own CDP on ${port} (see ${chrome.log})`);
}

function usage(cmd) {
  console.log(`debug-chrome — own a headless Chromium for the js-debugger (a CLI, not an MCP tool; the debugger never launches Chrome)
  start [--port 9222] [--url http://127.0.0.1:3456/] [--webgpu] [--device phone-landscape|desktop] [--headless-game]   static server (3456) + Chromium; refuses beside a test run or at loadavg >= 3
        phone-landscape = standard iPhone 15 full screen (${phone.width}x${phone.height} CSS px at ${BRYCE_DPR}x), touch + iPhone UA (mobile render tier); writes ~/.config/chromium/DevToolsActivePort (and links its SingletonLock) so browser-use attaches;
        js-debugger and apex_status pick the endpoint up from the pid file; playwright/devtools attach with APEX_PW_CDP / APEX_CDT_BROWSER_URL
  status                                                           chromeAlive, viewport (innerWidth x innerHeight), PIDs, page targets
  stop [--if-launch <id>]                                          stops the recorded processes, optionally only for the expected launch
  occupant                                                         prints who holds the browser lock or runs a browser job; exit 3 when one does, 0 when free`);
  return cmd === "help" ? 0 : 1;
}
if (isMain(import.meta.url)) {
  main().then(c => { process.exitCode = c; }).catch(e => { console.error(JSON.stringify({ ok: false, error: e.message })); process.exitCode = 1; });
}
