// @doc Atomic cross-owner admission and complete manifests for durable Apex jobs.
// Also: process birth identity (processBirth / compareBirth) and the one-browser lock file (readLock / reapStaleLock).
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { alive } from "../lib/process-tree.mjs";

export function publishJobManifest(file, meta) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try { fs.writeFileSync(temporary, JSON.stringify(meta, null, 2) + "\n", { flag: "wx" }); fs.renameSync(temporary, file); }
  finally { fs.rmSync(temporary, { force: true }); }
}

/** Create `file` once, complete or not at all: the bytes land in a sibling temp
 * file first and link(2) publishes it, so a reader never sees a partial body
 * (writeFileSync wx creates the name before its bytes). False when it exists. */
export function publishJobFileOnce(file, meta) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(meta) + "\n", { flag: "wx" });
    fs.linkSync(temporary, file);
    return true;
  } catch (e) { if (e.code === "EEXIST") return false; throw e; }
  finally { fs.rmSync(temporary, { force: true }); }
}

/** A shell exit code, undefined when absent, or null when incomplete or unreadable. */
export function readJobExitReceipt(file) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    if (!fs.fstatSync(fd).isFile()) return null;
    // Three digits plus optional CRLF, and one byte to detect oversized input.
    const bytes = Buffer.alloc(6);
    const n = fs.readSync(fd, bytes);
    const match = /^(0|[1-9][0-9]{0,2})(?:\r?\n)?$/.exec(bytes.toString("utf8", 0, n));
    return match && Number(match[1]) <= 255 ? Number(match[1]) : null;
  } catch (e) { return e.code === "ENOENT" && fd === undefined ? undefined : null; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

/** Null means no cancellation marker. Undefined is unreadable, so cleanup remains unproven. */
export function readJobCancellation(file) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    if (!fs.fstatSync(fd).isFile()) return undefined;
    const marker = JSON.parse(fs.readFileSync(fd, "utf8"));
    return marker?.state === "cancelled" ? marker : undefined;
  } catch (e) { return e.code === "ENOENT" && fd === undefined ? null : undefined; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

function cleanupSnapshot(cleanup) {
  if (!Array.isArray(cleanup?.pids) || !cleanup.pids.every(validPid)) return null;
  if (cleanup.identities != null && !Array.isArray(cleanup.identities)) return null;
  const pids = new Set(cleanup.pids), births = new Map();
  for (const identity of cleanup.identities || []) {
    if (!pids.has(identity?.pid) || births.has(identity.pid)) return null;
    births.set(identity.pid, identity.birth);
  }
  return { pids, births };
}

const validPid = (pid) => Number.isSafeInteger(pid) && pid > 0;
const validBirth = (birth) => typeof birth === "string" && (
  /^proc:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}:[0-9]+$/i.test(birth) ||
  /^ps-utc-v1:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [ 0-3][0-9] (?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-6][0-9] [0-9]{4}$/.test(birth)
);

/** A malformed durable identity cannot authorize either process reuse or a signal. */
export function compareJobBirth(recorded, current) {
  return validBirth(recorded) && validBirth(current) ? compareBirth(recorded, current) : "unknown";
}

function inspectCleanup({ pids, births }, { isAlive = alive, birthOf = processBirth } = {}) {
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

/** Observe a pending cancellation without sending signals. Completion is monotonic: after the
 *  initial marker, both this observer and the explicit canceller only publish complete snapshots. */
export function jobCleanupStatus(file, checks) {
  const marker = readJobCancellation(file);
  if (marker === null) return null;
  const snapshot = cleanupSnapshot(marker?.cleanup);
  if (!snapshot) return "pending";
  if (marker.cleanup.complete === true) return "complete";
  const { owned, unknown } = inspectCleanup(snapshot, checks);
  if (owned.length || unknown.length) return "pending";
  try {
    publishJobManifest(file, { ...marker, cleanup: { ...marker.cleanup, complete: true, survivors: [] } });
    return "complete";
  } catch { return "pending"; }
}

export function jobOwnerGone(owner, processBirth) {
  if (!owner || !Number.isInteger(owner.pid) || owner.pid <= 0) return false;
  if (!alive(owner.pid)) return true;
  return compareJobBirth(owner.birth, processBirth(owner.pid)) === "different";
}

// Immutable epochs avoid stale-lock unlink races: only the latest live owner
// can admit, and competing successors atomically link the same next epoch.
export function takeJobAdmission(dir, owner, processBirth) {
  fs.mkdirSync(dir, { recursive: true });
  const epochs = () => fs.readdirSync(dir).filter(f => /^\d+\.json$/.test(f)).map(f => Number(f.slice(0, -5))).sort((a, b) => b - a);
  for (let attempt = 0; attempt < 4; attempt++) {
    const latest = epochs()[0] || 0;
    if (!Number.isSafeInteger(latest) || latest >= Number.MAX_SAFE_INTEGER) return null;
    let previous;
    try { if (latest) previous = JSON.parse(fs.readFileSync(path.join(dir, `${latest}.json`), "utf8")); }
    catch (e) { if (e.code === "ENOENT") continue; return null; }
    if (latest && previous?.state !== "released" && !jobOwnerGone(previous?.owner, processBirth)) return null;
    const epoch = latest + 1, file = path.join(dir, `${epoch}.json`), temporary = path.join(dir, `${randomUUID()}.tmp`);
    const claim = { state: "held", owner, token: randomUUID() };
    try {
      fs.writeFileSync(temporary, JSON.stringify(claim), { flag: "wx" });
      fs.linkSync(temporary, file); // publish complete owner identity, never an empty lock
    } catch (e) { if (e.code === "EEXIST") continue; throw e; }
    finally { fs.rmSync(temporary, { force: true }); }
    // A delayed stale contender must observe any newer epoch before entry.
    const release = () => {
      let current;
      try { current = JSON.parse(fs.readFileSync(file, "utf8")); }
      catch (e) { if (e.code === "ENOENT" && epochs().some(n => n > epoch)) return; throw e; }
      if (current?.token !== claim.token) throw Error("job admission ownership changed before release");
      if (current.state !== "released") publishJobManifest(file, { ...claim, state: "released" });
    };
    if (epochs()[0] !== epoch) { release(); continue; }
    // While this live latest claim is held no peer may become its successor.
    // Retain the previous epoch, and only prune provably retired older claims.
    for (const old of epochs().filter(n => n < epoch - 1)) {
      const oldFile = path.join(dir, `${old}.json`);
      try {
        const retired = JSON.parse(fs.readFileSync(oldFile, "utf8"));
        if (retired.state === "released" || jobOwnerGone(retired.owner, processBirth)) fs.rmSync(oldFile, { force: true });
      } catch { /* uncertain history stays intact */ }
    }
    return release;
  }
  return null;
}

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

// ── The one-browser lock (scratch/apex-browser.lock): owner stamp with start time, staleness, race-safe reaping.
const isObject = (v) => v != null && typeof v === "object" && !Array.isArray(v);

/** The payload acquire writes: pid + its birth, so a reused PID never reads as the holder. */
export const lockPayload = (tool, pid = process.pid) => ({ pid, birth: processBirth(pid), since: Date.now(), tool, token: randomUUID() });

/** Stale only when the owner and every recorded cleanup process are proven gone or reused.
 *  A legacy lock with no birth falls back to liveness alone. */
export function readLock(lockPath, { alive: isAlive = alive, birthOf = processBirth } = {}) {
  let text;
  try { text = fs.readFileSync(lockPath, "utf8"); }
  catch (e) { return e.code === "ENOENT" ? { held: false } : { held: true, stale: false, error: "unreadable" }; }
  let raw;
  try { raw = JSON.parse(text); } catch { return { held: true, stale: false, error: "unreadable" }; }
  if (!isObject(raw) || !validPid(Number(raw.pid))) return { held: true, stale: false, error: "invalid owner" };
  const pid = Number(raw.pid);
  const held = { held: true, pid, since: raw.since || null, tool: raw.tool || null, birth: raw.birth || null };
  const ownerAlive = isAlive(pid);
  const reused = ownerAlive && compareJobBirth(raw.birth, birthOf(pid)) === "different";
  if (ownerAlive && !reused) return held;
  if (raw.cleanup !== undefined) {
    const snapshot = Array.isArray(raw.cleanup)
      ? cleanupSnapshot({ pids: raw.cleanup.map((identity) => identity?.pid), identities: raw.cleanup }) : null;
    if (!snapshot) return { ...held, cleanupPending: true, error: "invalid cleanup snapshot" };
    const { owned, unknown } = inspectCleanup(snapshot, { isAlive, birthOf });
    if (owned.length || unknown.length) return { ...held, cleanupPending: true };
  }
  return { held: false, stale: true, pid, text, ...(reused ? { reused: true } : {}) };
}

/** Remove a stale lock without ever removing a fresh one: move it aside atomically, then confirm the moved bytes are
 *  the stale ones judged; if a new owner's lock was moved instead, put it back (link fails if yet another exists). */
export function reapStaleLock(lockPath, opts = {}) {
  const info = readLock(lockPath, opts);
  if (!info.stale) return { reaped: false, info };
  const aside = `${lockPath}.${randomUUID()}.reap`;
  try { fs.renameSync(lockPath, aside); }
  catch (e) { return { reaped: false, info, error: e.code }; }   // gone already: another reaper won
  try {
    const moved = fs.readFileSync(aside, "utf8");
    if (moved === info.text) return { reaped: true, info };
    try { fs.linkSync(aside, lockPath); } catch { /* a newer owner already holds it */ }
    return { reaped: false, info, restored: true };
  } finally { fs.rmSync(aside, { force: true }); }
}

/** Write a fresh lock exclusively; null on success, "held" when another owner has it. */
export function writeLock(lockPath, payload) {
  try { fs.writeFileSync(lockPath, JSON.stringify(payload), { flag: "wx" }); return null; }
  catch (e) { if (e.code === "EEXIST") return "held"; throw e; }
}
