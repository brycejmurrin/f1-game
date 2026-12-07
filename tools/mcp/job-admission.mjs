// @doc Atomic cross-owner admission and complete manifests for durable Apex jobs.
// Also: process birth identity (processBirth / compareBirth) and the one-browser lock file (readLock / reapStaleLock).
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { alive, processTree } from "../lib/process-tree.mjs";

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

export const JOB_ID_RE = /^([a-z][a-z0-9_]{0,39})-([0-9a-z]{1,12})-([1-9][0-9]{0,9})-([0-9a-f]{12})$/;
const LOCK_TOKEN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const CAPTURE_SOURCES = ["launch", "worker", "cancel"];
const SMALL_JSON_MAX_BYTES = 64 * 1024;

function readSmallJsonRecord(file) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size < 1 || stat.size > SMALL_JSON_MAX_BYTES) return null;
    const bytes = Buffer.allocUnsafe(stat.size + 1);
    if (fs.readSync(fd, bytes) !== stat.size) return null;
    return JSON.parse(bytes.toString("utf8", 0, stat.size));
  } catch (error) { return error.code === "ENOENT" && fd === undefined ? undefined : null; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

const CAPTURE_REQUEST_ID = /^[A-Za-z0-9_-]{16,96}$/;
const CAPTURE_REVISION = /^[a-f0-9]{40}$/;
export const CAPTURE_REQUEST_ID_SCHEMA = {
  type: "string", minLength: 16, maxLength: 96, pattern: CAPTURE_REQUEST_ID.source,
  description: "Opaque capture request ID. Use a fresh random ID for each intended capture.",
};
export const validCaptureRequestId = (id) => typeof id === "string" && CAPTURE_REQUEST_ID.exec(id)?.[0] === id;

export function captureRequestRevision(root) {
  try {
    const revision = execFileSync("git", ["rev-parse", "--verify", "HEAD"], {
      cwd: root, encoding: "utf8", timeout: 2000, maxBuffer: 256, stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return CAPTURE_REVISION.test(revision) ? revision : null;
  } catch { return null; }
}

export function captureRequestFiles(jobDir, id) {
  const hash = createHash("sha256").update(id).digest("hex");
  const dir = path.join(jobDir, ".requests", hash.slice(0, 2));
  return { dir, reservation: path.join(dir, `${hash}.json`), outcome: path.join(dir, `${hash}.outcome`) };
}

export function readCaptureRequestReservation(file) {
  const record = readSmallJsonRecord(file);
  if (record === undefined) return undefined;
  return record?.version === 1 && typeof record.jobId === "string" &&
    typeof record.revision === "string" && CAPTURE_REVISION.test(record.revision) &&
    typeof record.inputDigest === "string" && /^[a-f0-9]{64}$/.test(record.inputDigest) ? record : null;
}

export function readCaptureRequestOutcome(file, jobId) {
  const record = readSmallJsonRecord(file);
  if (record?.jobId === jobId && ["launch_committed", "not_started"].includes(record.state)) return record.state;
  return "pending";
}

const captureReceiptPath = (lease, source) => `${lease.file}.${lease.token}.capture-${source}.json`;
const captureKind = (id) => {
  const match = typeof id === "string" && JOB_ID_RE.exec(id);
  return match && match[0] === id && ["capture_shot", "capture_set"].includes(match[1]) ? match[1] : null;
};
const validCaptureLease = (lease) => typeof lease?.file === "string" && path.isAbsolute(lease.file) &&
  captureKind(lease.id) !== null && typeof lease.token === "string" && LOCK_TOKEN.exec(lease.token)?.[0] === lease.token;
const matchesCaptureLease = (record, lease) => record?.tool === `apex_job:${captureKind(lease.id)}` &&
  record.captureId === lease.id && record.token === lease.token;

export function prepareCaptureBrowserLease(file, id) {
  const record = readSmallJsonRecord(file);
  const lease = { file: path.resolve(file), id, token: record?.token };
  if (!validCaptureLease(lease) || record.tool !== `apex_job:${captureKind(id)}` || record.pid !== process.pid ||
      compareJobBirth(record.birth, processBirth(process.pid)) !== "same" || record.captureId !== undefined) return null;
  return lease;
}

/** Transfer only an owned lock, before the gated shell receives GO. The old
 * owner is still alive and other providers therefore cannot reap this lock. */
export function bindCaptureBrowserLease(lease, pid, birth) {
  if (!validCaptureLease(lease) || !validPid(pid) || !alive(pid) ||
      compareJobBirth(birth, processBirth(pid)) !== "same") return false;
  const own = prepareCaptureBrowserLease(lease.file, lease.id);
  if (!own || own.token !== lease.token) return false;
  const record = readSmallJsonRecord(lease.file);
  publishJobManifest(lease.file, { ...record, pid, birth, captureId: lease.id });
  return true;
}

export function captureBrowserLeaseFromEnv(env = process.env, kind = "capture_shot") {
  const lease = { file: env.APEX_CAPTURE_LEASE_FILE, id: env.APEX_CAPTURE_LEASE_ID, token: env.APEX_CAPTURE_LEASE_TOKEN };
  if (!validCaptureLease(lease) || captureKind(lease.id) !== kind) return null;
  const raw = readSmallJsonRecord(lease.file);
  return matchesCaptureLease(raw, lease) && raw.pid === process.ppid &&
    compareJobBirth(raw.birth, processBirth(process.ppid)) === "same" ? lease : null;
}

const capturesIdentity = (identities, supervisor) => supervisor && identities?.some(({ pid, birth }) =>
  pid === supervisor.pid && compareJobBirth(supervisor.birth, birth) === "same");

function captureSnapshot(identities) {
  if (!Array.isArray(identities) || identities.length === 0 || identities.length > 512 ||
      !identities.every((identity) => validPid(identity?.pid) && validBirth(identity.birth))) return null;
  return cleanupSnapshot({ pids: identities.map(({ pid }) => pid), identities });
}

/** Worker and canceller have disjoint receipt names. The first committed
 * snapshot from each source is immutable and remains tied to the lock token. */
export function recordCaptureBrowserCleanup(lease, source, receipt) {
  if (!validCaptureLease(lease) || captureKind(lease.id) !== "capture_shot" || !CAPTURE_SOURCES.includes(source) ||
      !matchesCaptureLease(readSmallJsonRecord(lease.file), lease)) return false;
  const state = receipt.state;
  if (source === "launch" && (receipt.identities?.length !== 1 || readCaptureReceipt(lease, "cancel") !== undefined)) return false;
  if (state === "tracked" ? !captureSnapshot(receipt.identities)
    : source !== "worker" || !["preboot", "unknown"].includes(state)) return false;
  const prior = readCaptureReceipt(lease, source);
  if (prior !== undefined) return prior !== null;
  if (source === "cancel") {
    const launch = readCaptureReceipt(lease, "launch");
    if (launch === null) return false;
    if (launch) {
      const supervisor = launch.identities[0];
      // Being listed in ps is insufficient: an exited zombie can still
      // have a readable birth value but no longer own detached children.
      if (!capturesIdentity(receipt.identities, supervisor) || !alive(supervisor.pid) ||
          compareJobBirth(supervisor.birth, processBirth(supervisor.pid)) !== "same") return false;
    }
  }
  const file = captureReceiptPath(lease, source);
  const value = { version: 1, token: lease.token, id: lease.id, state,
    ...(state === "tracked" && { identities: receipt.identities }) };
  return publishJobFileOnce(file, value) || Boolean(readCaptureReceipt(lease, source));
}

function readCaptureReceipt(lease, source) {
  const receipt = readSmallJsonRecord(captureReceiptPath(lease, source));
  if (receipt === undefined) return undefined;
  if (receipt?.version !== 1 || receipt.token !== lease.token || receipt.id !== lease.id) return null;
  if (receipt.state === "tracked") return captureSnapshot(receipt.identities) ? receipt : null;
  return source === "worker" && ["preboot", "unknown"].includes(receipt.state) ? receipt : null;
}

const sameIdentity = (left, right) => Boolean(left && right && left.pid === right.pid &&
  compareJobBirth(left.birth, right.birth) === "same");

function readCaptureSetReceipt(lease, source, states) {
  const record = readSmallJsonRecord(captureReceiptPath(lease, source));
  if (record === undefined) return undefined;
  if (record?.version !== 2 || record.token !== lease.token || record.id !== lease.id || !states.includes(record.state) ||
      !captureSnapshot([record.supervisor, record.coordinator])) return null;
  return record;
}

/** A capture-set coordinator can attest for its own run only, while the bound
 * shell is still its verified parent. The shell starts the separate gate
 * reporter only when the workload never received its launch command. */
export function recordCaptureSetBrowserCleanup(lease, state) {
  if (!validCaptureLease(lease) || captureKind(lease.id) !== "capture_set") return false;
  const raw = readSmallJsonRecord(lease.file);
  const supervisor = { pid: process.ppid, birth: processBirth(process.ppid) };
  const coordinator = { pid: process.pid, birth: processBirth(process.pid) };
  if (!matchesCaptureLease(raw, lease) || !sameIdentity(raw, supervisor) ||
      !alive(supervisor.pid) || !validBirth(coordinator.birth)) return false;
  const launch = readCaptureSetReceipt(lease, "launch", ["started"]);
  const gate = readCaptureSetReceipt(lease, "gate", ["aborted"]);
  let source;
  if (state === "aborted" && launch === undefined && gate === undefined) source = "gate";
  if (state === "started" && launch === undefined && gate === undefined) source = "launch";
  if (["complete", "unknown"].includes(state) && gate === undefined &&
      sameIdentity(launch?.supervisor, supervisor) && sameIdentity(launch?.coordinator, coordinator)) source = "worker";
  if (!source) return false;
  return publishJobFileOnce(captureReceiptPath(lease, source), {
    version: 2, id: lease.id, token: lease.token, state, supervisor, coordinator,
  });
}

function captureSetCleanupInfo(lease, checks, owner) {
  const launch = readCaptureSetReceipt(lease, "launch", ["started"]);
  const gate = readCaptureSetReceipt(lease, "gate", ["aborted"]);
  const worker = readCaptureSetReceipt(lease, "worker", ["complete", "unknown"]);
  if (launch === null || gate === null || worker === null) return "unverified";
  const terminal = gate && !launch && !worker ? gate : !gate && worker?.state === "complete" &&
    sameIdentity(launch?.supervisor, worker.supervisor) && sameIdentity(launch?.coordinator, worker.coordinator) ? worker : null;
  if (!terminal || (owner && !sameIdentity(terminal.supervisor, owner))) return "unverified";
  const { owned, unknown } = inspectCleanup(captureSnapshot([terminal.supervisor, terminal.coordinator]), checks);
  if (unknown.length) return "unverified";
  return owned.length ? "pending" : "clear";
}

function captureCleanupInfo(lease, checks, owner) {
  if (!validCaptureLease(lease)) return "unverified";
  if (captureKind(lease.id) === "capture_set") return captureSetCleanupInfo(lease, checks, owner);
  const launch = readCaptureReceipt(lease, "launch");
  const worker = readCaptureReceipt(lease, "worker");
  const cancel = readCaptureReceipt(lease, "cancel");
  if (launch === null || worker === null || cancel === null || (!worker && !cancel)) return "unverified";
  if (worker?.state === "unknown") return "unverified";
  // A snapshot taken after the shot supervisor disappeared cannot rule out
  // renderer children that were already reparented.
  const supervisor = launch?.identities[0];
  if ((worker?.state === "tracked" && !capturesIdentity(worker.identities, supervisor)) ||
      (launch && !worker && !capturesIdentity(cancel.identities, supervisor))) return "unverified";
  let pending = false;
  for (const receipt of [worker, cancel]) {
    if (receipt?.state !== "tracked") continue;
    const { owned, unknown } = inspectCleanup(captureSnapshot(receipt.identities), checks);
    if (unknown.length) return "unverified";
    pending ||= owned.length > 0;
  }
  return pending ? "pending" : "clear";
}

export function captureBrowserLeaseStatus(file, id, token) {
  const lease = { file: path.resolve(file), id, token };
  if (!validCaptureLease(lease)) return "unverified";
  const raw = readSmallJsonRecord(lease.file);
  if (!matchesCaptureLease(raw, lease)) return captureCleanupInfo(lease);
  const info = readLock(lease.file);
  if (info.captureId === id && info.cleanupPending) return info.cleanup;
  return info.captureLease?.token === token && info.stale ? "clear" : null;
}

export function forgetCaptureBrowserCleanup(file, id, token) {
  const lease = { file: path.resolve(file), id, token };
  if (!validCaptureLease(lease) || matchesCaptureLease(readSmallJsonRecord(lease.file), lease)) return;
  const sources = captureKind(id) === "capture_set" ? ["gate", "launch", "worker"] : CAPTURE_SOURCES;
  for (const source of sources) fs.rmSync(captureReceiptPath(lease, source), { force: true });
}

/** Only reap this job's matching shared lease, never another provider's. */
export function reapCaptureBrowserLease(file, id, token) {
  return reapStaleLock(path.resolve(file), { captureId: id, captureToken: token });
}

function durableJobReceiptDir(job, tool, token) {
  const match = typeof job?.id === "string" && JOB_ID_RE.exec(job.id);
  if (!match || match[0] !== job.id || match[1] !== job.kind || captureKind(job.id) ||
      tool !== `apex_job:${job.kind}` || typeof token !== "string" || LOCK_TOKEN.exec(token)?.[0] !== token) return null;
  const { id, exitFile, cancelFile } = job;
  if (typeof exitFile !== "string" || !path.isAbsolute(exitFile)) return null;
  const dir = path.dirname(exitFile);
  return path.resolve(dir, `${id}.exit`) === exitFile && path.resolve(dir, `${id}.cancelled`) === cancelFile ? dir : null;
}

/** Transfer the original owner's lock before the durable supervisor can run the job. */
export function bindDurableBrowserJobLock(file, { id, kind, pid, birth, exitFile, cancelFile }) {
  const record = readSmallJsonRecord(file);
  if (record?.pid !== process.pid || compareJobBirth(record.birth, processBirth(process.pid)) !== "same" ||
      record.captureId !== undefined || record.durableJob !== undefined) return false;
  const dir = durableJobReceiptDir({ id, kind, exitFile, cancelFile }, record.tool, record.token);
  if (!dir || Number(JOB_ID_RE.exec(id)[3]) !== record.pid || pid === record.pid || !validPid(pid) ||
      !alive(pid) || compareJobBirth(birth, processBirth(pid)) !== "same") return false;
  let realDir;
  try { realDir = fs.realpathSync(dir); } catch { return false; }
  const durableJob = { id, kind, exitFile: path.join(realDir, path.basename(exitFile)),
    cancelFile: path.join(realDir, path.basename(cancelFile)) };
  publishJobManifest(file, { ...record, pid, birth, durableJob });
  return true;
}

function durableBrowserJobCleanup(raw, checks) {
  const { durableJob: job } = raw;
  const dir = durableJobReceiptDir(job, raw.tool, raw.token);
  if (!dir || !validBirth(raw.birth)) return "unverified";
  try { if (fs.realpathSync(dir) !== dir) return "unverified"; }
  catch { return "unverified"; }

  const marker = readJobCancellation(job.cancelFile);
  if (marker === null) {
    const exit = readJobExitReceipt(job.exitFile);
    return typeof exit === "number" && exit < 128 ? "clear" : "unverified";
  }

  // A cancellation takes precedence over the shell receipt. Even a complete
  // marker must account for the launched supervisor and all tracked children.
  const cleanup = marker?.cleanup;
  const snapshot = cleanupSnapshot(cleanup);
  if (!snapshot || snapshot.pids.size !== cleanup.pids.length || snapshot.births.size !== snapshot.pids.size ||
      compareJobBirth(snapshot.births.get(raw.pid), raw.birth) !== "same" ||
      !cleanup.identities.every(({ birth }) => birth === null || validBirth(birth))) return "unverified";
  const { owned, unknown } = inspectCleanup(snapshot, checks);
  if (unknown.length) return "unverified";
  return owned.length ? "pending" : "clear";
}

/** A torn `writeLock` creates the name before its bytes. Two minutes is far outside that window and
 *  still short enough that the next reserve clears a lock that has sat corrupt. */
export const CORRUPT_LOCK_STALE_MS = 2 * 60 * 1000;

/** Corrupt, unreadable, or ownerless. Old enough, and a real file: stale, so reapStaleLock can remove it.
 *  Younger, or not a file we can date: held, and the path is on the result so a refusal can name it. */
function judgedCorrupt(lockPath, error, text) {
  let stat;
  try { stat = fs.statSync(lockPath); }
  catch { return { held: true, stale: false, error, path: lockPath }; }
  if (!stat.isFile()) return { held: true, stale: false, error, path: lockPath };
  const stale = Date.now() - stat.mtimeMs >= CORRUPT_LOCK_STALE_MS;
  if (!stale) return { held: true, stale: false, error, path: lockPath };
  return { held: false, stale: true, error, path: lockPath, ...(text !== undefined ? { text } : {}) };
}

/** Stale only when the owner and every recorded cleanup process are proven gone or reused,
 *  with terminal evidence for transferred durable jobs,
 *  or the file is a corrupt or unreadable lock older than CORRUPT_LOCK_STALE_MS.
 *  A legacy lock with no birth falls back to liveness alone. */
export function readLock(lockPath, { alive: isAlive = alive, birthOf = processBirth } = {}) {
  let text;
  try { text = fs.readFileSync(lockPath, "utf8"); }
  catch (e) { return e.code === "ENOENT" ? { held: false } : judgedCorrupt(lockPath, "unreadable"); }
  let raw;
  try { raw = JSON.parse(text); } catch { return judgedCorrupt(lockPath, "unreadable", text); }
  if (!isObject(raw) || !validPid(Number(raw.pid))) return judgedCorrupt(lockPath, "invalid owner", text);
  const pid = Number(raw.pid);
  const held = { held: true, pid, since: raw.since || null, tool: raw.tool || null, birth: raw.birth || null,
    ...(raw.captureId !== undefined && { captureId: raw.captureId }),
    ...(typeof raw.durableJob?.id === "string" && { jobId: raw.durableJob.id }) };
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
  if (raw.captureId !== undefined) {
    const lease = { file: path.resolve(lockPath), id: raw.captureId, token: raw.token };
    const cleanup = captureCleanupInfo(lease, { isAlive, birthOf }, raw);
    if (cleanup !== "clear") return { ...held, cleanupPending: true, cleanup };
    return { held: false, stale: true, pid, text, captureLease: lease, ...(reused ? { reused: true } : {}) };
  }
  if (raw.durableJob !== undefined) {
    const cleanup = durableBrowserJobCleanup(raw, { isAlive, birthOf });
    if (cleanup !== "clear") return { ...held, cleanupPending: true, cleanup };
    return { held: false, stale: true, pid, text, jobId: held.jobId, ...(reused ? { reused: true } : {}) };
  }
  return { held: false, stale: true, pid, text, ...(reused ? { reused: true } : {}) };
}

/** Remove a stale lock without ever removing a fresh one: move it aside atomically, then confirm the moved bytes are
 *  the stale ones judged; if a new owner's lock was moved instead, put it back (link fails if yet another exists). */
export function reapStaleLock(lockPath, opts = {}) {
  const info = readLock(lockPath, opts);
  if (!info.stale || (opts.captureId !== undefined &&
      (info.captureLease?.id !== opts.captureId || info.captureLease?.token !== opts.captureToken)) ||
      (opts.jobId !== undefined && info.jobId !== opts.jobId)) {
    return { reaped: false, info };
  }
  const aside = `${lockPath}.${randomUUID()}.reap`;
  try { fs.renameSync(lockPath, aside); }
  catch (e) { return { reaped: false, info, error: e.code }; }   // gone already: another reaper won
  try {
    let moved;
    try { moved = fs.readFileSync(aside, "utf8"); }
    catch (e) {
      // An old unreadable lock has no bytes to compare. A file we still cannot read is the one we judged.
      if (info.text === undefined && e.code !== "ENOENT") return { reaped: true, info };
      throw e;
    }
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
