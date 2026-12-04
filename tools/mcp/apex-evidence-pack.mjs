// @doc Assemble saved job evidence links, exact read arguments and an optional contact sheet.
import { createHash } from "node:crypto";
import { CAPTURE_CELL_ID_SCHEMA, validCaptureCellId } from "./capture-set-evidence.mjs";

const MAX_SOURCES = 12;
const MAX_EVIDENCE_BYTES = 6 * 1024 * 1024;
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
          cellId: CAPTURE_CELL_ID_SCHEMA,
          version: { type: "string", pattern: VERSION.source, minLength: 71, maxLength: 71,
            description: "Optional exact SHA-256 version from an earlier evidence pack or page." },
        },
      },
    },
    contactSheet: { type: "boolean", default: true, description: "Include a JPEG preview of the eligible screenshots." },
  },
};

function hasOnlyKeys(value, keys) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).every(key => keys.includes(key));
}

function validSource(source) {
  return hasOnlyKeys(source, ["jobId", "role", "version", "cellId"])
    && Object.hasOwn(source, "jobId") && typeof source.jobId === "string" && JOB_ID.exec(source.jobId)?.[0] === source.jobId
    && Object.hasOwn(source, "role") && typeof source.role === "string" && Object.hasOwn(EVIDENCE_TYPES, source.role)
    && (!Object.hasOwn(source, "cellId") || (source.role === "capture" && validCaptureCellId(source.cellId)))
    && (!Object.hasOwn(source, "version") || (typeof source.version === "string" && source.version.length === 71 && VERSION.test(source.version)));
}

function evidenceName(name, role, extension) {
  const safeName = typeof name === "string" && /^[a-z0-9][a-z0-9_.-]{0,119}$/i.exec(name)?.[0] === name;
  return safeName && name.toLowerCase().endsWith(`.${extension}`) ? name : `${role}.${extension}`;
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
export function createEvidencePack({ resolveEvidence, toolResult, refuse }) {
  return async (args, { signal } = {}) => {
    if (!hasOnlyKeys(args, ["sources", "contactSheet"]) || !Object.hasOwn(args, "sources") || !Array.isArray(args.sources)
      || args.sources.length < 1 || args.sources.length > MAX_SOURCES || !Array.from(args.sources).every(validSource)
      || (Object.hasOwn(args, "contactSheet") && typeof args.contactSheet !== "boolean")) {
      return refuse("bad_args", "Invalid evidence pack arguments.", "Pass one to twelve sources with jobId, role and an optional version.");
    }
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
      const currentVersion = `sha256:${createHash("sha256").update(evidence.bytes).digest("hex")}`;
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
        read: { tool: "apex_job_status", arguments: { jobId, evidence: { role, ...(cellId && { cellId }), version: currentVersion } } } });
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
    const sheet = tiles.length > 0 ? await makeContactSheet(sharp, tiles) : null;
    if (signal?.aborted) return cancelled();
    if (!sheet) previewOmitted.push(...tiles.map(({ sourceIndex }) => sourceIndex));
    const result = toolResult({ ok: true, entries, contactSheet: sheet?.metadata ?? null,
      ...(previewOmitted.length > 0 && { previewOmitted: previewOmitted.sort((a, b) => a - b) }) });
    result.content.push(...links);
    if (sheet) result.content.push(sheet.image);
    return result;
  };
}
