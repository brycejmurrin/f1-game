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
import { BRYCE_DPR, BRYCE_WINDOWS, ISLAND_ORIENTATION, OWNER_ISLAND } from "../lib/bryce-phone.mjs";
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
// the CDP session that set it) and verified through innerWidth x innerHeight x devicePixelRatio.
// The holder keeps one browser CDP session and applies that override on every page target, including
// a tab that appears later. viewportOk is true only when every page measures the preset.
// phone-landscape carries an iPhone UA: GLX.isMobile and the mobile render tier are UA-driven, so
// viewport + touch alone stayed on the desktop tier (measured 2026-10-19: tier 0 vs 2,
// docs/notes/BROWSER-MCP-DEEP-DIVE-2026-10-19.md). --user-agent is process-wide, so new tabs get it too.
export const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const phone = BRYCE_WINDOWS.standalone;
export const DEVICES = {
  // Held island-RIGHT like the owner's phone: landscape-secondary/270 (tools/lib/bryce-phone.mjs ISLAND_ORIENTATION).
  "phone-landscape": { width: phone.width, height: phone.height, deviceScaleFactor: BRYCE_DPR, insets: phone.insets, mobile: true, touch: true, ua: IPHONE_UA, orientation: ISLAND_ORIENTATION[OWNER_ISLAND] },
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
/** Live shared debug Chromium, or null when down. */
export function runningDebugChrome(options) {
  const pids = readPids();
  const endpoint = runningEndpoint({ pids, ...options });
  if (!endpoint) return null;
  return { endpoint, launchId: typeof pids?.launchId === "string" ? pids.launchId : null, running: true };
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
// Page targets only. json/list uses `id`; Target.getTargets uses `targetId`. A browser, iframe or
// worker row is not a page the holder emulates or the viewport check measures.
export function emulationTargets(rows) {
  const out = [];
  for (const t of Array.isArray(rows) ? rows : []) {
    if (!t || t.type !== "page") continue;
    out.push({ type: "page", id: t.id || t.targetId, url: t.url, title: t.title, webSocketDebuggerUrl: t.webSocketDebuggerUrl });
  }
  return out;
}
function sameGameUrl(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  let ua, ub;
  try { ua = new URL(a); ub = new URL(b); } catch { return a === b; }
  const pathOf = (p) => (p.length > 1 && p.endsWith("/") ? p.slice(0, -1) : p);
  return ua.origin === ub.origin && pathOf(ua.pathname) === pathOf(ub.pathname) && ua.search === ub.search;
}
// A start's tab plan for one port. List order is treated as earlier-first: keep the earliest game
// tab and close the later ones, so a repeated start (restored tab plus the URL Chrome just opened)
// does not leave a second game tab. A page that is not that game URL stays (the tab another client opens).
export function selectStartTabs(rows, { gameUrl } = {}) {
  const pages = emulationTargets(rows);
  const game = gameUrl ? pages.filter(t => sameGameUrl(t.url, gameUrl)) : [];
  const blanks = pages.filter(t => t.url === "about:blank");
  if (!game.length) {
    if (blanks.length > 1) return { keep: blanks[0], close: blanks.slice(1) };
    return { keep: pages[0] ?? null, close: [] };
  }
  const close = game.slice(1);
  for (const b of blanks) if (b.id !== game[0].id) close.push(b);
  return { keep: game[0], close };
}
// A start is settled only when there is nothing left to close and every page matches the preset.
// viewportOk alone is not enough: a restored game tab can appear after the first cleanup and still measure.
export function settleStart(rows, measurements, { gameUrl, preset } = {}) {
  const plan = selectStartTabs(rows, { gameUrl });
  const verdict = viewportVerdict(measurements, preset);
  return { ...plan, ...verdict, settled: plan.close.length === 0 && verdict.viewportOk };
}
// viewportOk is true only when every measured page is width x height x DPR. `unemulated` names the misses.
export function viewportVerdict(measurements, preset) {
  const width = preset?.width, height = preset?.height, dpr = preset?.deviceScaleFactor;
  const targets = (Array.isArray(measurements) ? measurements : []).map(m => {
    const geometry = m?.width == null || m?.height == null || m?.dpr == null ? null : `${m.width}x${m.height}x${m.dpr}`;
    const ok = m?.error == null && m?.width === width && m?.height === height && Number(m?.dpr) === dpr;
    return { id: m?.id, url: m?.url, title: m?.title, width: m?.width, height: m?.height, dpr: m?.dpr, geometry, ok, ...(m?.error ? { error: m.error } : {}) };
  });
  const unemulated = targets.filter(t => !t.ok).map(t => t.id || t.url || "unknown");
  return { viewportOk: targets.length > 0 && unemulated.length === 0, viewport: targets.length ? targets.map(t => t.geometry ?? "unavailable").join(",") : null, targets, unemulated };
}
// `ready` is bounded: a socket that never opens (or errors) rejects within timeoutMs and is closed, so no
// caller awaits forever and no half-open socket outlives the CLI.
export const CDP_CONNECT_MS = 5000;
export function connectCdp(wsUrl, { timeoutMs = CDP_CONNECT_MS, WebSocketImpl = WebSocket } = {}) {
  const ws = new WebSocketImpl(wsUrl);
  let id = 0; const pending = new Map(); const listeners = new Map();
  const ready = new Promise((res, rej) => {
    let done = false;
    const fail = (msg) => { if (done) return; done = true; clearTimeout(t); try { ws.close(); } catch {} rej(Error(msg)); };
    const t = setTimeout(() => fail(`CDP socket did not open within ${timeoutMs} ms`), timeoutMs);
    ws.onopen = (e) => { if (done) return; done = true; clearTimeout(t); res(e); };
    ws.onerror = () => fail("CDP socket error");
  });
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    const p = m.id != null ? pending.get(m.id) : undefined;
    if (p) { pending.delete(m.id); m.error ? p.rej(Error(m.error.message)) : p.res(m.result); return; }
    const fns = m.method && listeners.get(m.method);
    if (fns) for (const fn of fns) fn(m.params || {}, m.sessionId);
  };
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const i = ++id;
    const t = setTimeout(() => { pending.delete(i); rej(Error(method + " timed out")); }, 8000);
    pending.set(i, { res: v => { clearTimeout(t); res(v); }, rej: e => { clearTimeout(t); rej(e); } });
    const msg = { id: i, method, params };
    if (sessionId) msg.sessionId = sessionId;
    ws.send(JSON.stringify(msg));
  });
  const on = (method, fn) => { const list = listeners.get(method); if (list) list.push(fn); else listeners.set(method, [fn]); };
  return { ready, send, on, ws };
}
async function listRows(port) {
  const rows = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) })).json();
  if (!Array.isArray(rows)) throw Error("target list was not an array");
  return rows;
}
// One-shot CDP call on one page target (read-only use: the headless plan). `targetId` picks the reused game tab.
async function pageSocket(port, targetId) {
  const pages = emulationTargets(await listRows(port));
  const page = (targetId && pages.find(t => t.id === targetId)) || pages[0];
  if (!page?.webSocketDebuggerUrl) throw Error("no page target");
  const conn = connectCdp(page.webSocketDebuggerUrl);
  await conn.ready;
  return conn;
}
async function measureTargets(port, rows) {
  const pages = emulationTargets(rows || await listRows(port));
  const out = [];
  for (const page of pages) {
    if (!page.webSocketDebuggerUrl) { out.push({ id: page.id, url: page.url, title: page.title, error: "no page socket" }); continue; }
    let conn;
    try {
      conn = connectCdp(page.webSocketDebuggerUrl);
      await conn.ready;
      const ev = await conn.send("Runtime.evaluate", { expression: "({width:innerWidth,height:innerHeight,dpr:devicePixelRatio})", returnByValue: true });
      if (ev.exceptionDetails) throw Error("viewport evaluate failed");
      const value = ev.result?.value || {};
      out.push({ id: page.id, url: page.url, title: page.title, width: value.width, height: value.height, dpr: value.dpr });
    } catch (e) { out.push({ id: page.id, url: page.url, title: page.title, error: e.message }); }
    finally { try { conn?.ws.close(); } catch {} }
  }
  return out;
}
async function closeOwnedTabs(browserWs, ids) {
  if (!ids.length) return;
  const conn = connectCdp(browserWs);
  await conn.ready;
  try { for (const id of ids) await conn.send("Target.closeTarget", { targetId: id }); }
  finally { try { conn.ws.close(); } catch {} }
}
async function reuseGameTab(port, browserWs, gameUrl) {
  let rows = [];
  try { rows = await listRows(port); } catch { return { keep: null, close: [] }; }
  const plan = selectStartTabs(rows, { gameUrl });
  if (plan.close.length && browserWs) {
    try { await closeOwnedTabs(browserWs, plan.close.map(t => t.id).filter(Boolean)); }
    catch { /* measured targets still name a tab that refused to close */ }
  }
  return plan;
}
// --headless-game (field note, incidents lane): loading or reloading the game with drawing on pegs the
// SwiftShader GPU process. Launch on about:blank, then navigate to the game, then __apex.headless(true)
// the moment it is up (the game URL never renders with drawing on for long).
export const headlessGamePlan = url => [{ navigate: "about:blank" }, { navigate: url },
  { waitFor: 'document.readyState === "complete" && typeof window.__apex === "object"' }, { evaluate: "__apex.headless(true)" }];
async function runPlan(port, plan, targetId) {
  const { send, ws } = await pageSocket(port, targetId);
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
// The holder keeps one browser CDP session open so the override outlives this CLI, on every page
// target it owns and on a page that appears later (auto-attach). One session per page: the override
// dies with the session that set it.
async function applyEmulation(send, sessionId, device) {
  const d = DEVICES[device];
  if (!d) throw Error(`unknown device ${device}`);
  const call = (method, params) => send(method, params, sessionId);
  await call("Emulation.setDeviceMetricsOverride", { width: d.width, height: d.height, deviceScaleFactor: d.deviceScaleFactor, mobile: d.mobile,
    ...(d.mobile ? { screenWidth: d.width, screenHeight: d.height, screenOrientation: { ...(d.orientation || ISLAND_ORIENTATION.left) } } : {}) });
  if (d.insets) await call("Emulation.setSafeAreaInsetsOverride", { insets: d.insets });
  // A hidden/background tab gets no frames, so race() would wait forever: keep the page focused.
  await call("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
  await call("Emulation.setTouchEmulationEnabled", { enabled: d.touch, maxTouchPoints: d.touch ? 5 : 0 });
}
async function hold(port, device) {
  if (!DEVICES[device]) throw Error(`unknown device ${device}`);
  const browserWs = await endpointBrowserWs(port);
  if (!browserWs) throw Error("no browser target");
  const { ready, send, on, ws } = connectCdp(browserWs);
  const closed = new Promise(res => { ws.onclose = res; });
  await ready;
  const applied = new Set();
  const apply = (sessionId, targetId) => {
    if (!sessionId || !targetId || applied.has(targetId)) return;
    applied.add(targetId);
    applyEmulation(send, sessionId, device).catch(() => { applied.delete(targetId); });
  };
  on("Target.attachedToTarget", (params) => {
    const info = params?.targetInfo;
    if (info?.type === "page") apply(params.sessionId, info.targetId);
  });
  try {
    await send("Target.setDiscoverTargets", { discover: true });
    await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    const got = await send("Target.getTargets");
    for (const t of emulationTargets(got?.targetInfos)) {
      if (applied.has(t.id)) continue;
      try {
        const attached = await send("Target.attachToTarget", { targetId: t.id, flatten: true });
        apply(attached?.sessionId, t.id);
      } catch { /* auto-attach already owns it; attachedToTarget applies */ }
    }
  } catch { /* the socket stays open for a target that attaches later */ }
  await closed;
}
async function endpointTargets(port) {
  try {
    return emulationTargets(await listRows(port)).map(({ id, url, title }) => ({ id, url, title }));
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
// The child gets its own copy of the log fd at spawn, so the parent closes its copy right after the spawn call
// (or its failure): a long-lived parent (apex-tools) never accumulates one fd per launch.
export function launch(cmd, args, marker, log, { spawnFn = spawn, open = openSync, close = closeSync, dir = DIR, cwd = ROOT } = {}) {
  const logPath = path.join(dir, log);
  const fd = open(logPath, "a");
  return new Promise((resolve, reject) => {
    let child;
    try { child = spawnFn(cmd, args, { cwd, detached: true, stdio: ["ignore", fd, fd] }); }
    catch (e) { reject(e); return; }
    finally { try { close(fd); } catch {} }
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
    let vp = null, listed = targets, viewportOk = false, unemulated = [];
    if ((!p.launchId || launchId) && Array.isArray(targets) && targets.length) {
      try {
        const verdict = viewportVerdict(await measureTargets(p.port), DEVICES[p.device] || null);
        vp = verdict.viewport; listed = verdict.targets; viewportOk = verdict.viewportOk; unemulated = verdict.unemulated;
      } catch (e) { vp = `unavailable: ${e.message}`; }
    }
    console.log(JSON.stringify({ running: live.some(x => x.alive), chromeAlive: !!chrome?.alive, cdpResponding: Array.isArray(targets), device: p.device,
      viewport: vp, viewportOk, endpoint: `http://127.0.0.1:${p.port}`, launchId, procs: live, targets: listed, unemulated }, null, 2));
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
  const gameUrl = url || `http://127.0.0.1:${SERVER_PORT}/`;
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
      // Close a restored duplicate before the holder. DevToolsActivePort is written only after
      // the page list has stayed at one game tab, so a client that attaches afterwards is not removed.
      // A page that appears later still receives the override from the holder.
      let keepId = null;
      try { keepId = (await reuseGameTab(port, ws, gameUrl)).keep?.id ?? null; } catch { keepId = null; }
      let holder;
      try { holder = await launch(nodeBin, [fileURLToPath(import.meta.url), "_hold", String(port), device], "debug-chrome.mjs _hold", "holder.log"); }
      catch (e) { await stopDebugSession(); throw refusalFrom(e); }
      procs.push({ role: "holder", ...holder, birth: processBirth(holder.pid) });
      publishJobManifest(PID_FILE, manifest);
      let headless = null;
      if (headlessGame) { try { await runPlan(port, headlessGamePlan(gameUrl), keepId); headless = true; } catch (e) { headless = `failed: ${e.message}`; } }
      const preset = DEVICES[device];
      let verdict = { viewport: null, viewportOk: false, targets: t, unemulated: [] };
      let streak = 0;
      for (let j = 0; j < 20 && streak < 2; j++) {
        await new Promise(r => setTimeout(r, 500));
        let rows;
        try { rows = await listRows(port); }
        catch { streak = 0; continue; }
        let measurements;
        try { measurements = await measureTargets(port, rows); }
        catch (e) {
          verdict = { viewport: `unavailable: ${e.message}`, viewportOk: false, targets: t, unemulated: [] };
          streak = 0;
          continue;
        }
        const step = settleStart(rows, measurements, { gameUrl, preset });
        verdict = step;
        if (step.close.length) {
          try { await closeOwnedTabs(ws, step.close.map(c => c.id).filter(Boolean)); } catch { /* the next pass lists whatever remains */ }
          if (step.keep?.id) keepId = step.keep.id;
          streak = 0;
          continue;
        }
        streak = step.settled ? streak + 1 : 0;
      }
      let discovery;
      try { discovery = writeDiscovery(port, chrome.pid, ws); }
      catch (e) { discovery = `failed: ${e.message}`; }
      const verified = verifiedLaunch(manifest, await endpointBrowserWs(port));
      console.log(JSON.stringify({ started: true, launchId: verified, ...(headlessGame ? { headlessGame: headless } : {}),
        endpoint: `http://127.0.0.1:${port}`, device, viewport: verdict.viewport, viewportOk: verdict.viewportOk,
        browserUseDiscovery: discovery, serverReused: serverUp, targets: verdict.targets, unemulated: verdict.unemulated,
        pidFile: path.relative(ROOT, PID_FILE) }, null, 2));
      return verified && streak >= 2 ? 0 : 1;
    }
    await new Promise(r => setTimeout(r, 500));
  }
  await stopDebugSession();
  throw Error(`Chrome did not expose its own CDP on ${port} (see ${chrome.log})`);
}

function usage(cmd) {
  console.log(`debug-chrome — own a headless Chromium for the js-debugger (a CLI, not an MCP tool; the debugger never launches Chrome)
  start [--port 9222] [--url http://127.0.0.1:3456/] [--webgpu] [--device phone-landscape|desktop] [--headless-game]   static server (3456) + Chromium; refuses beside a test run or at loadavg >= 3
        phone-landscape = standard iPhone 15 full screen (${phone.width}x${phone.height} CSS px at ${BRYCE_DPR}x), touch + iPhone UA (mobile render tier), Dynamic Island on the right (landscape-secondary/270); writes ~/.config/chromium/DevToolsActivePort (and links its SingletonLock) so browser-use attaches;
        js-debugger and apex_status pick the endpoint up from the pid file; playwright/devtools attach with APEX_PW_CDP / APEX_CDT_BROWSER_URL
  status                                                           chromeAlive, per-page viewport (innerWidth x innerHeight x DPR), PIDs, page targets
  stop [--if-launch <id>]                                          stops the recorded processes, optionally only for the expected launch
  occupant                                                         prints who holds the browser lock or runs a browser job; exit 3 when one does, 0 when free`);
  return cmd === "help" ? 0 : 1;
}
if (isMain(import.meta.url)) {
  main().then(c => { process.exitCode = c; }).catch(e => { console.error(JSON.stringify({ ok: false, error: e.message })); process.exitCode = 1; });
}
