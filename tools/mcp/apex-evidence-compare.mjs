// @doc Compare two saved, version-pinned job PNGs without opening a browser.
import { createHash } from "node:crypto";
import { EVIDENCE_PACK_SCHEMA, pngDimensions } from "./apex-evidence-pack.mjs";
import { validCaptureCellId } from "./capture-set-evidence.mjs";
import { validHudMockCellId } from "./hud-resource-evidence.mjs";
import { validCaptureSetSeed } from "./capture-set-plan.mjs";

const MAX_BYTES = 6 * 1024 * 1024;
const MAX_PIXELS = 4_194_304;
const MAX_DIMENSION = 8192;
const HEATMAP_MAX_DIMENSION = 640;
const HEATMAP_MAX_BYTES = 512 * 1024;
const CAMERA_POSE_TOLERANCE = 0.000001;
const JOB_ID = /^[a-z][a-z0-9_]{0,39}-[0-9a-z]{1,12}-[1-9][0-9]{0,9}-[0-9a-f]{12}$/;
const VERSION = /^sha256:[0-9a-f]{64}$/;
const ROLES = ["capture", "shot"];
const CAPTURE_CONDITIONS = {
  dom: ["screen"],
  garage: ["team", "backend", "gpu", "cameraPose.az", "cameraPose.el", "cameraPose.effectiveDistance", "cameraPose.pan"],
  race: ["track", "fraction", "raceCamera", "visor", "visorPortDisplayed", "backend", "gpu", "seed"],
};

const REF_SCHEMA = {
  type: "object", additionalProperties: false, required: ["jobId", "role", "version"],
  properties: {
    jobId: { type: "string", pattern: JOB_ID.source, description: "Completed job that owns the evidence." },
    role: { type: "string", enum: ROLES, description: "PNG role from the job's evidence link." },
    version: { type: "string", minLength: 71, maxLength: 71, pattern: VERSION.source,
      description: "Exact SHA-256 version from the job evidence page." },
    cellId: EVIDENCE_PACK_SCHEMA.properties.sources.items.properties.cellId,
  },
};

export const EVIDENCE_COMPARE_SCHEMA = {
  type: "object", additionalProperties: false, required: ["before", "after"],
  description: "Compare decoded 8-bit sRGB RGBA pixels in two equally sized, version-pinned PNGs.",
  properties: {
    before: { ...REF_SCHEMA, description: "Baseline PNG evidence." },
    after: { ...REF_SCHEMA, description: "Candidate PNG evidence." },
    heatmap: { type: "boolean", default: false, description: "Include a bounded black-and-white change mask preview." },
  },
};

function validObject(value, schema) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && schema.required.every(key => Object.hasOwn(value, key))
    && Object.keys(value).every(key => Object.hasOwn(schema.properties, key));
}

const exactMatch = (value, pattern) => typeof value === "string" && pattern.exec(value)?.[0] === value;

function validRef(value) {
  return validObject(value, REF_SCHEMA) && exactMatch(value.jobId, JOB_ID) && ROLES.includes(value.role)
    && exactMatch(value.version, VERSION)
    && (!Object.hasOwn(value, "cellId") || (value.role === "capture" && validCaptureCellId(value.cellId))
      || (value.role === "shot" && value.jobId.startsWith("hud_mock-") && validHudMockCellId(value.cellId)));
}

function observedValue(observed, field) {
  if (field.startsWith("cameraPose.")) {
    const pose = observed?.cameraPose;
    if (pose?.active !== true) return undefined;
    const value = pose[field.slice("cameraPose.".length)];
    if (field === "cameraPose.pan") {
      return Array.isArray(value) && (value.length === 2 || value.length === 3) && Array.from(value).every(Number.isFinite)
        ? value : undefined;
    }
    return Number.isFinite(value) ? value : undefined;
  }
  const value = observed?.[field];
  if (field === "rendering") return typeof value === "string" && Object.hasOwn(CAPTURE_CONDITIONS, value) ? value : undefined;
  if (field === "fraction") return Number.isFinite(value) && value >= 0 && value <= 1 ? value : undefined;
  if (field === "seed") return validCaptureSetSeed(value) ? value : undefined;
  if (field === "visorPortDisplayed") return typeof value === "boolean" ? value : undefined;
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function conditionsMatch(field, before, after) {
  if (field === "fraction") {
    const distance = Math.abs(before - after);
    return Math.min(distance, 1 - distance) <= 0.001;
  }
  if (field === "cameraPose.pan") {
    return before.every((value, index) => Math.abs(value - after[index]) <= CAMERA_POSE_TOLERANCE);
  }
  if (field.startsWith("cameraPose.")) return Math.abs(before - after) <= CAMERA_POSE_TOLERANCE;
  return before === after;
}

function compareProvenance(before, after) {
  const beforeRendering = observedValue(before, "rendering");
  const afterRendering = observedValue(after, "rendering");
  if (beforeRendering && afterRendering && beforeRendering !== afterRendering) {
    return { status: "incompatible", mismatches: ["rendering"] };
  }
  const conditions = CAPTURE_CONDITIONS[beforeRendering ?? afterRendering] ?? ["backend", "gpu"];
  const compared = [];
  const unverified = [];
  const mismatches = [];
  for (const field of ["rendering", ...conditions]) {
    const left = observedValue(before, field);
    const right = observedValue(after, field);
    // A two-axis pan and the live three-axis world offset have different coordinate bases.
    if (left === undefined || right === undefined || (field === "cameraPose.pan" && left.length !== right.length)) {
      unverified.push(field);
    } else if (!conditionsMatch(field, left, right)) mismatches.push(field);
    else compared.push(field);
  }
  if (mismatches.length) return { status: "incompatible", mismatches };
  return { status: unverified.length ? "unknown" : "compatible", compared, unverified };
}

async function decodePng(sharp, bytes, dimensions) {
  const { data, info } = await sharp(bytes, { limitInputPixels: MAX_PIXELS, pages: 1, failOn: "warning", sequentialRead: true })
    .toColourspace("srgb").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.width !== dimensions.width || info.height !== dimensions.height || info.channels !== 4) {
    throw new Error("PNG decoded with unexpected dimensions or channels.");
  }
  return data;
}

function comparePixels(before, after, { width, height }, heatmap) {
  const scale = Math.min(1, HEATMAP_MAX_DIMENSION / Math.max(width, height));
  const mapWidth = Math.max(1, Math.floor(width * scale));
  const mapHeight = Math.max(1, Math.floor(height * scale));
  const mask = heatmap ? Buffer.alloc(mapWidth * mapHeight) : null;
  let changed = 0;
  for (let y = 0, offset = 0; y < height; y++) {
    const mapRow = Math.floor(y * mapHeight / height) * mapWidth;
    for (let x = 0; x < width; x++, offset += 4) {
      if (before[offset] === after[offset] && before[offset + 1] === after[offset + 1]
        && before[offset + 2] === after[offset + 2] && before[offset + 3] === after[offset + 3]) continue;
      changed++;
      if (mask) mask[mapRow + Math.floor(x * mapWidth / width)] = 255;
    }
  }
  return { changed, ...(mask && { heatmap: { mask, width: mapWidth, height: mapHeight } }) };
}

async function makeHeatmap(sharp, { mask, width, height }) {
  try {
    const png = await sharp(mask, { raw: { width, height, channels: 1 } }).toColourspace("b-w").png().toBuffer();
    if (png.length > HEATMAP_MAX_BYTES) return { metadata: { status: "unavailable" } };
    const mimeType = "image/png";
    return {
      metadata: { status: "ready", mimeType, width, height, white: "changed", black: "unchanged" },
      image: { type: "image", mimeType, data: png.toString("base64") },
    };
  } catch {
    return { metadata: { status: "unavailable" } };
  }
}

export function createEvidenceCompare({ resolveEvidence, toolResult, refuse }) {
  return async (args, { signal } = {}) => {
    if (!validObject(args, EVIDENCE_COMPARE_SCHEMA) || !validRef(args.before) || !validRef(args.after)
      || (Object.hasOwn(args, "heatmap") && typeof args.heatmap !== "boolean")) {
      return refuse("bad_args", "Invalid evidence comparison arguments.", "Pass before and after PNG job evidence with exact versions.");
    }
    const fail = (error, message, details = {}) => toolResult({ ok: false, error, message, ...details }, { isError: true });
    const cancelled = () => refuse("cancelled", "Evidence comparison was cancelled.", "Retry the request.");
    const sources = {};
    for (const side of ["before", "after"]) {
      if (signal?.aborted) return cancelled();
      const { jobId, role, version, cellId } = args[side];
      let evidence;
      try {
        evidence = await resolveEvidence(jobId, role, cellId);
      } catch {
        if (signal?.aborted) return cancelled();
        return fail("evidence_compare_failed", "The job evidence resolver could not complete the comparison.", { side });
      }
      if (signal?.aborted) return cancelled();
      if (!Buffer.isBuffer(evidence?.bytes) || evidence.bytes.length === 0 || evidence.mimeType !== "image/png") {
        return fail("job_evidence_unavailable", "No verified PNG evidence is available for this reference.", { side });
      }
      if (evidence.bytes.length > MAX_BYTES) {
        return fail("evidence_compare_limit", "Comparison requires PNGs within 6 MiB per image.", { side });
      }
      if (`sha256:${createHash("sha256").update(evidence.bytes).digest("hex")}` !== version) {
        return fail("job_evidence_changed", "The comparison version no longer matches the original PNG.", { side });
      }
      const dimensions = pngDimensions(evidence.bytes);
      if (!dimensions) return fail("job_evidence_unavailable", "No verified PNG dimensions are available.", { side });
      if (Math.max(dimensions.width, dimensions.height) > MAX_DIMENSION || dimensions.width * dimensions.height > MAX_PIXELS) {
        return fail("evidence_compare_limit", "The PNG exceeds the comparison's pixel or dimension limit.", { side });
      }
      sources[side] = { evidence, dimensions };
    }
    const { before, after } = sources;
    const { width, height } = before.dimensions;
    if (width !== after.dimensions.width || height !== after.dimensions.height) {
      return fail("evidence_compare_incompatible", "PNG dimensions differ.",
        { reason: "dimensions", dimensions: { before: before.dimensions, after: after.dimensions } });
    }
    const provenance = compareProvenance(before.evidence.observed, after.evidence.observed);
    if (provenance.status === "incompatible") {
      return fail("evidence_compare_incompatible", "Verified capture conditions differ.", { reason: "provenance", provenance });
    }
    let sharp, baseline, candidate;
    try {
      ({ default: sharp } = await import("sharp"));
      if (signal?.aborted) return cancelled();
      baseline = await decodePng(sharp, before.evidence.bytes, before.dimensions);
      if (signal?.aborted) return cancelled();
      candidate = await decodePng(sharp, after.evidence.bytes, after.dimensions);
    } catch {
      if (signal?.aborted) return cancelled();
      return fail("evidence_compare_decode_failed", "The pinned PNGs could not be decoded within the comparison limits.");
    }
    if (signal?.aborted) return cancelled();
    const compared = comparePixels(baseline, candidate, before.dimensions, args.heatmap === true);
    const heatmap = compared.heatmap ? await makeHeatmap(sharp, compared.heatmap) : null;
    if (signal?.aborted) return cancelled();
    const total = width * height;
    const result = toolResult({ ok: true, width, height, provenance,
      pixels: { changed: compared.changed, total, fraction: compared.changed / total, format: "rgba8-srgb" },
      heatmap: heatmap?.metadata ?? null });
    if (heatmap?.image) result.content.push(heatmap.image);
    return result;
  };
}
