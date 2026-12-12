// @doc Assemble saved job evidence links, exact read arguments and an optional contact sheet.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isMain } from "../lib/is-main.mjs";
import { CAPTURE_CELL_ID_SCHEMA, validCaptureCellId } from "./capture-set-evidence.mjs";
import { HUD_MOCK_CELL_ID, validHudMockCellId } from "./hud-resource-evidence.mjs";

const MAX_SOURCES = 12;
const MAX_EVIDENCE_BYTES = 6 * 1024 * 1024;
const MAX_BUNDLE_BYTES = 24 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 64 * 1024;
const BUNDLE_DIR = "artifacts/evidence-bundles";
const BUNDLE_MANIFEST = "manifest.json";
const MAX_PREVIEW_PIXELS = 8_500_000;
const MAX_PREVIEW_DIMENSION = 8192;
const MAX_SHEET_BYTES = 512 * 1024;
const TILE_WIDTH = 240;
const TILE_HEIGHT = 135;
const GUTTER = 4;
const SHEET_COLUMNS = 3;
const SHEET_BACKGROUND = "#262a30";
const TILE_BACKGROUND = "#121418";
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const JOB_ID = /^[a-z][a-z0-9_]{0,39}-[0-9a-z]{1,12}-[1-9][0-9]{0,9}-[0-9a-f]{12}$/;
const VERSION = /^sha256:[0-9a-f]{64}$/;
const EVIDENCE_TYPES = {
  capture: { mimeType: "image/png", extension: "png" },
  shot: { mimeType: "image/png", extension: "png" },
  report: { mimeType: "application/json", extension: "json" },
  findings: { mimeType: "text/markdown", extension: "md" },
  index: { mimeType: "text/markdown", extension: "md" },
};

export const EVIDENCE_PACK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["sources"],
  properties: {
    sources: {
      type: "array", minItems: 1, maxItems: MAX_SOURCES,
      description: "Completed job evidence in the order it should appear in the pack.",
      items: {
        type: "object", additionalProperties: false, required: ["jobId", "role"],
        properties: {
          jobId: { type: "string", pattern: JOB_ID.source, description: "Job ID returned by apex_job_start." },
          role: { type: "string", enum: Object.keys(EVIDENCE_TYPES), description: "Role shown in the job's evidence link." },
          cellId: { ...CAPTURE_CELL_ID_SCHEMA, maxLength: 120, pattern: HUD_MOCK_CELL_ID.source,
            description: "Capture-set cell id when role is capture (lowercase, hyphen, at most 32 characters), or the hud_mock cell id when role is shot." },
          version: { type: "string", pattern: VERSION.source, minLength: 71, maxLength: 71,
            description: "Optional exact SHA-256 version from an earlier evidence pack or page." },
        },
      },
    },
    contactSheet: { type: "boolean", default: true, description: "Include a JPEG preview of the eligible screenshots." },
    exportBundle: { type: "boolean", default: false,
      description: "Export all pinned originals and a digest manifest after every source verifies. Requires a version for each source." },
  },
};

function hasOnlyKeys(value, keys) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).every(key => keys.includes(key));
}

function validEvidenceCellId(role, cellId) {
  if (role === "capture") return validCaptureCellId(cellId);
  if (role === "shot") return validHudMockCellId(cellId);
  return false;
}

function validSource(source) {
  return hasOnlyKeys(source, ["jobId", "role", "version", "cellId"])
    && Object.hasOwn(source, "jobId") && typeof source.jobId === "string" && JOB_ID.exec(source.jobId)?.[0] === source.jobId
    && Object.hasOwn(source, "role") && typeof source.role === "string" && Object.hasOwn(EVIDENCE_TYPES, source.role)
    && (!Object.hasOwn(source, "cellId") || validEvidenceCellId(source.role, source.cellId))
    && (!Object.hasOwn(source, "version") || (typeof source.version === "string" && source.version.length === 71 && VERSION.test(source.version)));
}

function evidenceName(name, role, extension) {
  const safeName = typeof name === "string" && /^[a-z0-9][a-z0-9_.-]{0,119}$/i.exec(name)?.[0] === name;
  return safeName && name.toLowerCase().endsWith(`.${extension}`) ? name : `${role}.${extension}`;
}

export const evidenceVersion = bytes => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
export const pinnedEvidenceUri = (uri, version) => `${uri}?version=${version}`;

function bundleFile(role, version) {
  return `files/${version.slice("sha256:".length)}.${EVIDENCE_TYPES[role].extension}`;
}

function readBundleFile(file, maxBytes) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size < 1 || stat.size > maxBytes) throw new Error("Invalid bundle file size or type.");
    const buffer = Buffer.allocUnsafe(stat.size + 1);
    // readSync may return fewer bytes than asked: read to the one-past-size probe or EOF.
    let size = 0;
    for (let n; size < buffer.length && (n = fs.readSync(fd, buffer, size, buffer.length - size, null)) > 0;) size += n;
    if (size !== stat.size) throw new Error("Bundle file size changed during verification.");
    return buffer.subarray(0, size);
  } finally { fs.closeSync(fd); }
}

/** Verify exact bytes using only the portable directory and an optional manifest pin. */
export function verifyEvidenceBundle(directory, expectedVersion) {
  if (!fs.lstatSync(directory).isDirectory() || !fs.lstatSync(path.join(directory, "files")).isDirectory()) {
    throw new Error("The bundle and its files directory must be regular directories.");
  }
  const manifestBytes = readBundleFile(path.join(directory, BUNDLE_MANIFEST), MAX_MANIFEST_BYTES);
  const version = evidenceVersion(manifestBytes);
  if (expectedVersion !== undefined && version !== expectedVersion) throw new Error("Bundle manifest digest does not match.");
  const manifest = JSON.parse(manifestBytes.toString("utf8"));
  const { entries } = manifest ?? {};
  if (manifest?.format !== "apex-evidence-bundle-v1" || !Array.isArray(entries) || !entries.length || entries.length > MAX_SOURCES)
    throw new Error("Invalid evidence bundle manifest.");
  const checked = new Map();
  let totalBytes = 0;
  for (const entry of entries) {
    const { jobId, role, cellId, version: fileVersion, name, mimeType, file, totalBytes: length } = entry ?? {};
    const source = { jobId, role, ...(cellId === undefined ? {} : { cellId }), version: fileVersion };
    if (!validSource(source) || file !== bundleFile(role, fileVersion) || mimeType !== EVIDENCE_TYPES[role].mimeType ||
        name !== evidenceName(name, role, EVIDENCE_TYPES[role].extension) ||
        !Number.isInteger(length) || length < 1 || length > MAX_EVIDENCE_BYTES)
      throw new Error("An evidence bundle entry is invalid.");
    if (!checked.has(file)) {
      totalBytes += length;
      if (totalBytes > MAX_BUNDLE_BYTES) throw new Error("The evidence bundle exceeds its byte budget.");
      const bytes = readBundleFile(path.join(directory, file), length);
      if (bytes.length !== length || evidenceVersion(bytes) !== fileVersion) throw new Error("An evidence bundle file digest does not match.");
      checked.set(file, length);
    }
    if (checked.get(file) !== length) throw new Error("Evidence bundle entries disagree on file size.");
  }
  return { ok: true, version, entries: entries.length, files: checked.size, totalBytes };
}

function ensureBundleDirectory(directory) {
  try { fs.mkdirSync(directory, { mode: 0o700 }); }
  catch (error) { if (error.code !== "EEXIST") throw error; }
  if (!fs.lstatSync(directory).isDirectory()) throw new Error("Bundle output must be a regular directory.");
}

function writeBundle(root, entries, files, totalBytes) {
  const data = Buffer.from(JSON.stringify({ format: "apex-evidence-bundle-v1", entries }) + "\n");
  if (data.length > MAX_MANIFEST_BYTES) throw new Error("The evidence bundle manifest exceeds its byte budget.");
  const version = evidenceVersion(data);
  const relative = `${BUNDLE_DIR}/${version.slice("sha256:".length)}`;
  const bundle = { path: relative, manifest: `${relative}/${BUNDLE_MANIFEST}`, version, entries: entries.length, files: files.size, totalBytes };
  const workspace = fs.realpathSync(root);
  ensureBundleDirectory(path.join(workspace, "artifacts"));
  const output = path.join(workspace, BUNDLE_DIR);
  ensureBundleDirectory(output);
  const destination = path.join(workspace, relative);
  if (fs.lstatSync(destination, { throwIfNoEntry: false })) {
    verifyEvidenceBundle(destination, version);
    return bundle;
  }
  const stage = fs.mkdtempSync(path.join(output, ".bundle-"));
  try {
    fs.mkdirSync(path.join(stage, "files"), { mode: 0o700 });
    for (const [file, bytes] of files) fs.writeFileSync(path.join(stage, file), bytes, { flag: "wx", mode: 0o600 });
    fs.writeFileSync(path.join(stage, BUNDLE_MANIFEST), data, { flag: "wx", mode: 0o600 });
    try { fs.renameSync(stage, destination); }
    catch (error) {
      if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) throw error;
      verifyEvidenceBundle(destination, version);
    }
    return bundle;
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}

export function pngDimensions(bytes) {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)
    || bytes.readUInt32BE(8) !== 13 || bytes.toString("ascii", 12, 16) !== "IHDR") return null;
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  return width > 0 && height > 0 && Math.max(width, height) <= 0x7fffffff ? { width, height } : null;
}

async function previewTile(sharp, bytes) {
  try {
    return await sharp(bytes, { limitInputPixels: MAX_PREVIEW_PIXELS, pages: 1, failOn: "warning", sequentialRead: true })
      .flatten({ background: TILE_BACKGROUND }).toColourspace("srgb")
      .resize(TILE_WIDTH, TILE_HEIGHT, { fit: "contain", background: TILE_BACKGROUND }).raw().toBuffer();
  } catch {
    return null;
  }
}

async function makeContactSheet(sharp, tiles) {
  const cols = Math.min(SHEET_COLUMNS, tiles.length);
  const rows = Math.ceil(tiles.length / cols);
  const width = GUTTER + cols * (TILE_WIDTH + GUTTER);
  const height = GUTTER + rows * (TILE_HEIGHT + GUTTER);
  const positions = tiles.map(({ sourceIndex }, index) => ({
    sourceIndex,
    left: GUTTER + (index % cols) * (TILE_WIDTH + GUTTER),
    top: GUTTER + Math.floor(index / cols) * (TILE_HEIGHT + GUTTER),
    width: TILE_WIDTH,
    height: TILE_HEIGHT,
  }));
  const composite = tiles.map(({ pixels }, index) => ({
    input: pixels,
    raw: { width: TILE_WIDTH, height: TILE_HEIGHT, channels: 3 },
    left: positions[index].left,
    top: positions[index].top,
  }));
  try {
    const jpeg = await sharp({ create: { width, height, channels: 3, background: SHEET_BACKGROUND } })
      .composite(composite).jpeg({ quality: 76 }).toBuffer();
    if (jpeg.length > MAX_SHEET_BYTES) return null;
    return { metadata: { mimeType: "image/jpeg", width, height, tiles: positions },
      image: { type: "image", mimeType: "image/jpeg", data: jpeg.toString("base64") } };
  } catch {
    return null;
  }
}

/** Build an ordered manifest using the existing resolved evidence and byte-page APIs. */
export function createEvidencePack({ root, resolveEvidence, toolResult, refuse }) {
  return async (args, { signal } = {}) => {
    if (!hasOnlyKeys(args, ["sources", "contactSheet", "exportBundle"]) || !Object.hasOwn(args, "sources") || !Array.isArray(args.sources)
      || args.sources.length < 1 || args.sources.length > MAX_SOURCES || !Array.from(args.sources).every(validSource)
      || (Object.hasOwn(args, "contactSheet") && typeof args.contactSheet !== "boolean")
      || (Object.hasOwn(args, "exportBundle") && typeof args.exportBundle !== "boolean")) {
      return refuse("bad_args", "Invalid evidence pack arguments.", "Pass one to twelve sources with jobId, role and an optional version.");
    }
    const exporting = args.exportBundle === true;
    if (exporting && !args.sources.every(source => Object.hasOwn(source, "version"))) {
      return refuse("bad_args", "Evidence bundle export requires every source to be pinned.", "First get the exact versions with apex_evidence_pack.");
    }
    const bundleEntries = [];
    const bundleFiles = new Map();
    let bundleBytes = 0;
    const entries = [];
    const links = [];
    const tiles = [];
    const previewOmitted = [];
    let sharp;
    const cancelled = () => refuse("cancelled", "Evidence pack generation was cancelled.", "Retry the request.");
    for (const [sourceIndex, source] of args.sources.entries()) {
      if (signal?.aborted) return cancelled();
      const { jobId, role, cellId } = source;
      const reference = { jobId, role, ...(cellId && { cellId }) };
      const requestedVersion = Object.hasOwn(source, "version") ? source.version : undefined;
      let evidence;
      try {
        evidence = await resolveEvidence(jobId, role, cellId);
      } catch {
        if (signal?.aborted) return cancelled();
        return refuse("evidence_pack_failed", "The job evidence resolver could not complete the request.", "Retry the request or check apex_job_status for the job.");
      }
      if (signal?.aborted) return cancelled();
      const { mimeType, extension } = EVIDENCE_TYPES[role];
      if (!Buffer.isBuffer(evidence?.bytes) || evidence.bytes.length === 0
        || evidence.bytes.length > MAX_EVIDENCE_BYTES || evidence.mimeType !== mimeType) {
        entries.push({ ...reference, status: "missing", ...(requestedVersion && { expectedVersion: requestedVersion }) });
        continue;
      }
      const currentVersion = evidenceVersion(evidence.bytes);
      if (requestedVersion !== undefined && requestedVersion !== currentVersion) {
        entries.push({ ...reference, status: "changed", expectedVersion: requestedVersion, currentVersion });
        continue;
      }
      const uri = `apex://job-evidence/${jobId}/${role}${cellId ? `/${cellId}` : ""}`;
      const name = evidenceName(evidence.name, role, extension);
      const totalBytes = evidence.bytes.length;
      const isPng = mimeType === "image/png";
      const dimensions = isPng ? pngDimensions(evidence.bytes) : null;
      entries.push({ ...reference, status: "ready", name, mimeType, totalBytes, ...dimensions, uri, version: currentVersion,
        pinnedUri: pinnedEvidenceUri(uri, currentVersion),
        read: { tool: "apex_job_status", arguments: { jobId, evidence: { role, ...(cellId && { cellId }), version: currentVersion } } } });
      if (exporting) {
        const file = bundleFile(role, currentVersion);
        if (!bundleFiles.has(file)) {
          bundleBytes += totalBytes;
          if (bundleBytes > MAX_BUNDLE_BYTES) {
            return refuse("evidence_bundle_limit", "The evidence bundle exceeds 24 MiB.", "Export smaller groups of originals.");
          }
          bundleFiles.set(file, evidence.bytes);
        }
        const { requested, observed } = evidence;
        bundleEntries.push({ ...reference, name, mimeType, totalBytes, ...dimensions, file, version: currentVersion,
          ...(requested && { requested }), ...(observed && { observed }) });
      }
      links.push({ type: "resource_link", uri, name, mimeType, size: totalBytes,
        description: "Current job evidence. Use the versioned read in the pack to retrieve the exact original bytes." });
      if (args.contactSheet === false || !isPng) continue;
      if (!dimensions || Math.max(dimensions.width, dimensions.height) > MAX_PREVIEW_DIMENSION
        || dimensions.width * dimensions.height > MAX_PREVIEW_PIXELS) {
        previewOmitted.push(sourceIndex);
        continue;
      }
      // Load only on demand so a missing native dependency never prevents exact evidence reads.
      if (sharp === undefined) sharp = await import("sharp").then(module => module.default, () => null);
      const pixels = sharp ? await previewTile(sharp, evidence.bytes) : null;
      if (pixels) tiles.push({ sourceIndex, pixels });
      else previewOmitted.push(sourceIndex);
    }
    if (signal?.aborted) return cancelled();
    if (exporting && bundleEntries.length !== entries.length) {
      return toolResult({ ok: false, error: "evidence_bundle_incomplete", message: "At least one pinned source could not be verified.", entries }, { isError: true });
    }
    const sheet = tiles.length > 0 ? await makeContactSheet(sharp, tiles) : null;
    if (signal?.aborted) return cancelled();
    if (!sheet) previewOmitted.push(...tiles.map(({ sourceIndex }) => sourceIndex));
    let bundle;
    if (exporting) {
      try { bundle = writeBundle(root, bundleEntries, bundleFiles, bundleBytes); }
      catch { return refuse("evidence_bundle_failed", "The evidence bundle could not be published.", "Check the bundle directory and available disk space."); }
    }
    const result = toolResult({ ok: true, entries, contactSheet: sheet?.metadata ?? null, ...(bundle && { bundle }),
      ...(previewOmitted.length > 0 && { previewOmitted: previewOmitted.sort((a, b) => a - b) }) });
    result.content.push(...links);
    if (sheet) result.content.push(sheet.image);
    return result;
  };
}

if (isMain(import.meta.url)) {
  const usage = "Usage: node tools/mcp/apex-evidence-pack.mjs --verify <bundle-directory> [expected-manifest-version]";
  const [, , command, directory, version, ...extra] = process.argv;
  if (command === "--help" || command === "-h") console.log(usage);
  else if (command !== "--verify" || !directory || extra.length) {
    console.error(usage);
    process.exitCode = 2;
  } else {
    try { console.log(JSON.stringify(verifyEvidenceBundle(directory, version))); }
    catch (error) { console.error(`Evidence bundle verification failed: ${error.message}`); process.exitCode = 1; }
  }
}
