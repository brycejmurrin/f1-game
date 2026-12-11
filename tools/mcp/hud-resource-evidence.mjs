// @doc Register bounded synchronous HUD evidence and verify its bytes at MCP read time.
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pngBytesProblem } from "../lib/track-shot-survey.mjs";

/** Filesystem-safe id from `cellId()` in tools/lib/hud-survey-matrix.mjs (a name, or device + cam + knobs). */
export const HUD_MOCK_CELL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
export const validHudMockCellId = (id) => typeof id === "string" && HUD_MOCK_CELL_ID.exec(id)?.[0] === id;

const TYPES = new Map([
  ["image/png", { ext: ".png", limit: 1536 * 1024, binary: true }],
  ["image/jpeg", { ext: ".jpg", limit: 1536 * 1024, binary: true }],
  ["application/json", { ext: ".json", limit: 512 * 1024 }],
  ["text/markdown", { ext: ".md", limit: 512 * 1024 }],
  ["text/html", { ext: ".html", limit: 512 * 1024 }],
]);
const PREFIX = "apex://hud-evidence/";
const KEEP_MS = 15 * 60 * 1000;
const MAX_RUNS = 32;
const MAX_FILES = 27; // HUD mock publishes at most 24 cells plus sheet, index and report.
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

function within(dir, file) {
  const rel = path.relative(dir, file);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function readRegular(file, limit) {
  let fd;
  try {
    // Resolve again after reading and compare the open file with the named
    // file before publishing bytes. Refuse symlinks in any path component.
    if (fs.realpathSync(file) !== file) return null;
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const before = fs.fstatSync(fd);
    if (!before.isFile() || before.size < 1 || before.size > limit) return null;
    const bytes = Buffer.allocUnsafe(before.size + 1);
    const size = fs.readSync(fd, bytes);
    const after = fs.lstatSync(file);
    if (size !== before.size || fs.realpathSync(file) !== file ||
        after.dev !== before.dev || after.ino !== before.ino || after.size !== before.size ||
        after.ctimeMs !== before.ctimeMs || after.mtimeMs !== before.mtimeMs) return null;
    return bytes.subarray(0, size);
  } catch { return null; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

function content(bytes, mimeType, binary) {
  if (mimeType === "image/png" && pngBytesProblem(bytes)) return null;
  if (mimeType === "image/jpeg" &&
      (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9)) return null;
  if (binary) return { blob: bytes.toString("base64") };
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    if (!text.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) return null;
    if (mimeType === "application/json") {
      const body = JSON.parse(text);
      if (!body || typeof body !== "object") return null;
    }
    return { text };
  } catch { return null; }
}

/** One bounded registry per Apex process. Only exact registered run URIs are readable. */
export function createHudResourceRegistry(root, { now = Date.now } = {}) {
  const runs = new Map();

  function register(out, artifacts) {
    if (typeof out !== "string" || !out || !Array.isArray(artifacts)) return [];
    const workspace = fs.realpathSync(root);
    const dir = path.resolve(workspace, out);
    if (!["artifacts", "scratch"].some((name) => within(path.join(workspace, name), dir))) return [];
    const run = randomUUID();
    const files = new Map();
    const links = [];
    for (const [rel, mimeType, description] of artifacts.slice(0, MAX_FILES)) {
      const type = TYPES.get(mimeType);
      if (typeof rel !== "string" || !rel || !type) continue;
      const file = path.resolve(workspace, rel);
      if (!within(dir, file) || path.extname(file).toLowerCase() !== type.ext) continue;
      const bytes = readRegular(file, type.limit);
      if (!bytes || !content(bytes, mimeType, type.binary)) continue;
      const uri = `${PREFIX}${run}/${files.size}`;
      files.set(uri, { file, mimeType, type, digest: digest(bytes) });
      links.push({ type: "resource_link", uri, name: path.basename(file), mimeType, description });
    }
    if (files.size) {
      const time = now();
      for (const [id, entry] of runs) if (entry.expires <= time) runs.delete(id);
      if (runs.size >= MAX_RUNS) runs.delete(runs.keys().next().value);
      runs.set(run, { files, expires: time + KEEP_MS });
    }
    return links;
  }

  function read(uri) {
    const match = /^apex:\/\/hud-evidence\/([a-f0-9-]{36})\/[0-9]{1,2}$/.exec(uri);
    if (!match || match[0] !== uri) return null;
    const entry = runs.get(match[1]);
    if (!entry || entry.expires <= now()) return null;
    const row = entry.files.get(uri);
    if (!row) return null;
    const bytes = readRegular(row.file, row.type.limit);
    if (!bytes || digest(bytes) !== row.digest) return null;
    const value = content(bytes, row.mimeType, row.type.binary);
    return value ? { uri, mimeType: row.mimeType, ...value } : null;
  }

  return { register, read };
}
