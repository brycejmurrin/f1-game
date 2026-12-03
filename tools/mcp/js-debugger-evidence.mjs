// @doc Capability-scoped restart receipts for oversized destructive debugger reads.
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ARTIFACT_TTL_MS, readOutputArtifact } from "../agent/output.mjs";

export const DEBUGGER_EVIDENCE_ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const RECENT_EVIDENCE_LIMIT = 8;
const STORE_LIMIT = 128;
const MAX_RECORD_BYTES = 4096;
const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const RECEIPT_NAME = new RegExp(`^(\\d{13})-([a-f0-9]{64})-(${UUID})\\.json$`, "u");
const TEMP_NAME = new RegExp(`^\\.(\\d{13})-[a-f0-9]{64}-${UUID}\\.json\\.${UUID}\\.tmp$`, "u");
const ARTIFACT_PATH = new RegExp(`^artifacts/agent-output/debugger-logpoint-clear-\\d{13}-${UUID}\\.json$`, "u");
const STATUSES = new Set(["pending", "cleared", "snapshot-changed", "unconfirmed", "not-dispatched"]);

export function recoveryDigest(key) {
  if (typeof key !== "string" || !/^[a-f0-9]{64}$/u.test(key)) throw Error("recoveryKey must be 64 lowercase hexadecimal characters");
  return createHash("sha256").update(key, "hex").digest("hex");
}

const ownedPrivate = stat => process.getuid === undefined || (stat.uid === process.getuid() && (stat.mode & 0o077) === 0);
function receiptDirectory(root, create) {
  const parent = path.join(fs.realpathSync(root), "artifacts");
  const parentStat = fs.lstatSync(parent);
  if (!parentStat.isDirectory()) throw Error("Debugger receipt artifacts must use a real directory");
  const dir = path.join(parent, "debugger-receipts");
  if (create) {
    try { fs.mkdirSync(dir, { mode: 0o700 }); }
    catch (e) { if (e.code !== "EEXIST") throw e; }
  }
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || !ownedPrivate(stat)) throw Error("Debugger receipts require an owner-only directory");
  return dir;
}

function writeRecord(dir, name, receipt, replace = false) {
  const target = path.join(dir, name), temporary = path.join(dir, `.${name}.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, JSON.stringify(receipt), { flag: "wx", mode: 0o600 });
    if (replace) {
      if (fs.lstatSync(target).isFile()) fs.renameSync(temporary, target);
    } else {
      fs.linkSync(temporary, target);
    }
  } finally { fs.rmSync(temporary, { force: true }); }
}

function receiptNames(files, now) {
  return files.map(name => ({ name, match: RECEIPT_NAME.exec(name) }))
    .filter(({ match }) => match && Number(match[1]) + ARTIFACT_TTL_MS > now)
    .sort((a, b) => b.name.localeCompare(a.name));
}

export function storeClearReceipt(root, digest, receipt) {
  const dir = receiptDirectory(root, true);
  const name = `${String(receipt.savedAt).padStart(13, "0")}-${digest}-${receipt.receiptId}.json`;
  writeRecord(dir, name, receipt);
  const now = Date.now(), files = fs.readdirSync(dir);
  const retained = new Set(receiptNames(files, now).filter(row => row.name !== name).slice(0, STORE_LIMIT - 1).map(row => row.name));
  for (const file of files) {
    const temporary = TEMP_NAME.exec(file);
    if ((RECEIPT_NAME.test(file) && file !== name && !retained.has(file)) ||
        (temporary && Number(temporary[1]) + ARTIFACT_TTL_MS <= now)) {
      try { fs.unlinkSync(path.join(dir, file)); } catch { /* another process may be sweeping */ }
    }
  }
  return status => writeRecord(receiptDirectory(root, false), name, { ...receipt, status }, true);
}

function readRecord(dir, name) {
  const fd = fs.openSync(path.join(dir, name), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || !ownedPrivate(stat) || stat.size > MAX_RECORD_BYTES) return null;
    const body = Buffer.alloc(stat.size);
    return JSON.parse(body.toString("utf8", 0, fs.readSync(fd, body)));
  } finally { fs.closeSync(fd); }
}

export function recoverClearReceipts(root, digest) {
  let dir;
  try { dir = receiptDirectory(root, false); }
  catch (e) { if (e.code === "ENOENT") return []; throw e; }
  const now = Date.now(), receipts = [];
  for (const { name, match } of receiptNames(fs.readdirSync(dir), now)) {
    if (match[2] !== digest) continue;
    try {
      const row = readRecord(dir, name);
      if (!row || row.receiptId !== match[3] || row.kind !== "logpoint-clear" || !STATUSES.has(row.status) ||
          row.savedAt !== Number(match[1]) || row.expiresAt !== row.savedAt + ARTIFACT_TTL_MS ||
          typeof row.artifact?.path !== "string" || !ARTIFACT_PATH.test(row.artifact.path) ||
          !Number.isSafeInteger(row.attachmentGeneration) || row.attachmentGeneration < 1 ||
          !Number.isSafeInteger(row.logpointCount) || row.logpointCount < 1 ||
          typeof row.target?.id !== "string" || row.target.id.length > 120 || typeof row.target?.type !== "string" || row.target.type.length > 40 ||
          (row.logpointId !== undefined && (typeof row.logpointId !== "string" || !/^lp\d+$/u.test(row.logpointId)))) continue;
      const artifact = readOutputArtifact({ root, artifact: row.artifact.path, limit: 1 });
      if (artifact.totalBytes !== row.artifact.bytes || artifact.totalBytes === 0) continue;
      receipts.push({ receiptId: row.receiptId, kind: row.kind, status: row.status === "pending" ? "unconfirmed" : row.status,
        artifact: { path: artifact.artifact, bytes: artifact.totalBytes, kind: "json", tool: "debugger-logpoint-clear" },
        savedAt: row.savedAt, expiresAt: row.expiresAt, attachmentGeneration: row.attachmentGeneration,
        target: { id: row.target.id, type: row.target.type }, logpointCount: row.logpointCount,
        ...(row.logpointId ? { logpointId: row.logpointId } : {}) });
      if (receipts.length === RECENT_EVIDENCE_LIMIT) break;
    } catch { /* skip unavailable or invalid receipts */ }
  }
  return receipts;
}
