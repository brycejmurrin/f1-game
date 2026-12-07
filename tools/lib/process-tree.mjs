// @doc Process-tree shutdown shared by Apex jobs and bounded diagnostic supervisors.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { isZombie, readProcStat } from "./proc-stat-reader.mjs";

/** A process and every descendant, read BEFORE anything is killed: Playwright
 *  starts Chromium in its own process group, so killing the CLI's group left
 *  the browser running ~7 s after the lock read free (2026-10-03 re-test), and
 *  once its parent exits a browser is re-parented to init and unreachable. */
export function processTree(rootPid, { strict = false } = {}) {
  if (!rootPid) return [];
  let rows;
  try { rows = execFileSync("ps", ["-eo", "pid=,ppid="], { encoding: "utf8", timeout: 5000 }); }
  catch (error) { if (strict) throw error; return [rootPid]; }
  const kids = new Map();
  for (const line of rows.split("\n")) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (pid && ppid) { if (!kids.has(ppid)) kids.set(ppid, []); kids.get(ppid).push(pid); }
  }
  const out = [rootPid];
  for (let i = 0; i < out.length; i++) for (const k of kids.get(out[i]) || []) out.push(k);
  return out;
}
export const alive = (pid) => {
  try { return !isZombie(readProcStat(pid)); }   // a zombie is gone
  catch {
    if (!Number.isSafeInteger(pid) || pid <= 0) return false;
    try { process.kill(pid, 0); return true; } catch (e) { return e.code !== "ESRCH"; }
  }
};

// ── Process birth: /proc starttime + boot id (or a UTC ps lstart), so a recorded PID can be told from a reused one.
/** A string naming the process's start, or null when it cannot be read (gone, or no procfs and no ps). */
export function processBirth(pid) {
  if (!Number.isInteger(Number(pid)) || Number(pid) <= 0) return null;
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const start = stat.slice(stat.lastIndexOf(")") + 2).split(/\s+/)[19];
    const boot = fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
    if (start && boot) return `proc:${boot}:${start}`;
  } catch { /* portable fallback below */ }
  try {
    const start = execFileSync("ps", ["-p", String(pid), "-o", "lstart="], {
      encoding: "utf8", timeout: 5000, env: { ...process.env, TZ: "UTC0", LC_ALL: "C", LANG: "C" },
    }).trim();
    // Version the canonical format: old ps records inherited TZ/locale, so a
    // mismatch with them cannot prove that the original process has exited.
    return start ? `ps-utc-v1:${start}` : null;
  } catch { return null; }
}

const scheme = (birth) => String(birth).split(":", 1)[0];

/** "same": recorded identity is this live process; "different": same scheme, other start (PID reused);
 *  "unknown": either side missing or the schemes differ, so nothing is proven. */
export function compareBirth(recorded, current) {
  if (!recorded || !current || scheme(recorded) !== scheme(current)) return "unknown";
  return recorded === current ? "same" : "different";
}

export function cleanupSnapshot(cleanup) {
  if (!Array.isArray(cleanup?.pids) || !cleanup.pids.every(validPid)) return null;
  if (cleanup.identities != null && !Array.isArray(cleanup.identities)) return null;
  const pids = new Set(cleanup.pids), births = new Map();
  for (const identity of cleanup.identities || []) {
    if (!pids.has(identity?.pid) || births.has(identity.pid)) return null;
    births.set(identity.pid, identity.birth);
  }
  return { pids, births };
}

export const validPid = (pid) => Number.isSafeInteger(pid) && pid > 0;
export const validBirth = (birth) => typeof birth === "string" && (
  /^proc:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}:[0-9]+$/i.test(birth) ||
  /^ps-utc-v1:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [ 0-3][0-9] (?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-6][0-9] [0-9]{4}$/.test(birth)
);

/** A malformed durable identity cannot authorize either process reuse or a signal. */
export function compareJobBirth(recorded, current) {
  return validBirth(recorded) && validBirth(current) ? compareBirth(recorded, current) : "unknown";
}

export function inspectCleanup({ pids, births }, { isAlive = alive, birthOf = processBirth } = {}) {
  const owned = [], unknown = [];
  for (const pid of pids) {
    if (!isAlive(pid)) continue;
    const recorded = births.get(pid), current = birthOf(pid);
    const comparison = compareJobBirth(recorded, current);
    if (comparison === "same") owned.push(pid);
    if (comparison === "unknown") unknown.push(pid);
  }
  return { owned, unknown };
}

export function jobCleanupProcesses(cleanup) {
  const snapshot = cleanupSnapshot(cleanup);
  return snapshot ? inspectCleanup(snapshot) : null;
}

/** Record an owned root before it can disappear and reparent descendants. */
export function snapshotJobProcessTree(pid, birth) {
  const deadline = performance.now() + 5000;
  const sameRoot = () => alive(pid) && compareJobBirth(birth, processBirth(pid)) === "same";
  if (!sameRoot()) return null;
  try {
    const pids = processTree(pid, { strict: true });
    const identities = [];
    for (const member of pids) {
      if (performance.now() >= deadline) return null;
      identities.push({ pid: member, birth: processBirth(member) });
    }
    return sameRoot() ? { pids, identities } : null;
  } catch { return null; }
}

/** SIGTERM every pid (and the root's group), SIGKILL survivors after graceMs,
 *  resolve once all are gone or maxMs passes. Release a lock only after this. */
export async function killTreeAndWait(pids, { graceMs = 3000, maxMs = 15000 } = {}) {
  const sig = (s) => { for (const p of pids) { try { process.kill(p, s); } catch { /* gone */ } } try { process.kill(-pids[0], s); } catch { /* not a leader */ } };
  sig("SIGTERM");
  const t0 = Date.now();
  let killed = false;
  while (pids.some(alive) && Date.now() - t0 < maxMs) {
    if (!killed && Date.now() - t0 > graceMs) { sig("SIGKILL"); killed = true; }
    await new Promise((r) => setTimeout(r, 150));
  }
  return { pids: pids.length, survivors: pids.filter(alive) };
}
