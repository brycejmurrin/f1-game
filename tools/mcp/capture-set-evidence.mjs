// @doc Validate terminal capture-set receipts and project bounded capture provenance for MCP readers.
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { CAPTURE_SET_BACKEND, CAPTURE_SET_GPU, CAPTURE_SET_SCHEMA, CAPTURE_SET_VIEWPORT,
  captureSetRecipe, validCaptureSetSeed } from "./capture-set-plan.mjs";

const cellSchema = CAPTURE_SET_SCHEMA.properties.cells;
const idPattern = new RegExp(cellSchema.items.properties.id.pattern);
const observedKeys = [
  "screen", "team", "requestedFrame", "frameIdentityVerified", "track", "fraction", "raceCamera",
  "visor", "visorPortDisplayed", "visorEvidence", "rendering", "backend", "gpu", "baySpread",
];
const poseKeys = ["active", "az", "el", "configuredDistance", "effectiveDistance"];

export const CAPTURE_CELL_ID_SCHEMA = {
  ...cellSchema.items.properties.id,
  description: "For a capture-set PNG, the cell id from its evidence link. Requires role capture.",
};
export const validCaptureCellId = (id) => typeof id === "string" && idPattern.exec(id)?.[0] === id;

export function captureSetEvidenceCells(result, report, { includeUnverified = false } = {}) {
  if (!result || result.version !== 1 || report?.version !== 1 ||
      result.state !== report.state || result.ok !== report.ok ||
      result.report !== report.report || result.out !== report.out ||
      result.requested !== report.requested || result.verified !== report.verified ||
      result.cleanupComplete !== report.cleanupComplete || !isDeepStrictEqual(result.recipe, report.recipe)) return [];
  const { cells } = result;
  if (!Array.isArray(cells) || cells.length < 1 || cells.length > cellSchema.maxItems ||
      cells.length !== result.requested || !Array.isArray(report.cells) || report.cells.length !== cells.length ||
      JSON.stringify(cells) !== JSON.stringify(report.cells)) return [];
  if (!cells.every((cell) => validCaptureCellId(cell?.id) && ["verified", "failed", "skipped"].includes(cell.status)) ||
      new Set(cells.map((cell) => cell.id)).size !== cells.length) return [];
  const verified = cells.filter((cell) => cell.status === "verified");
  if (verified.length !== result.verified) return [];
  if (result.state === "verified") {
    if (verified.length !== cells.length || result.cleanupComplete === false) return [];
  } else if (result.state === "partial") {
    if (!verified.length || (verified.length === cells.length && result.cleanupComplete !== false)) return [];
  } else if (result.state !== "failed" || verified.length) return [];
  return includeUnverified ? cells : verified;
}

export function captureSetCheckpointCells(report, reportPath, plan, imageLimit) {
  if (report?.version !== 1 || report.report !== reportPath || report.out !== path.posix.dirname(reportPath) ||
      !isDeepStrictEqual(report.recipe, captureSetRecipe(plan)) || !Array.isArray(report.cells) ||
      report.cells.length !== plan.cells.length) return [];
  if (report.state !== "running" && !captureSetEvidenceCells(report, report, { includeUnverified: true }).length) return [];

  // A single writer processes cells in recipe order. A pending or active
  // cell cannot be followed by a completed cell in a saved checkpoint.
  let reachedUnfinished = false;
  for (const [index, cell] of report.cells.entries()) {
    if (!cell || Object.entries(plan.cells[index]).some(([key, value]) => cell[key] !== value)) return [];
    if (cell.status === "capturing" || cell.status === "pending") {
      if (cell.status === "capturing" && reachedUnfinished) return [];
      reachedUnfinished = true;
    } else {
      if (reachedUnfinished || !["verified", "failed", "skipped"].includes(cell.status)) return [];
      if (cell.status === "verified" && !captureSetCellPath(report.out, cell, imageLimit)) return [];
    }
  }
  return report.cells;
}

/** Only generated descendants of one cell's own directory can name its evidence. */
export function captureSetCellPath(out, cell, limit) {
  const e = cell.evidence;
  const { width, height } = CAPTURE_SET_VIEWPORT;
  if (!e || e.width !== width || e.height !== height || !Number.isSafeInteger(e.bytes) ||
      e.bytes < 1 || e.bytes > limit || typeof e.sha256 !== "string" ||
      e.sha256.length !== 64 || !/^[0-9a-f]{64}$/.test(e.sha256) ||
      typeof e.path !== "string" || e.path.length > 4096 ||
      !e.path.endsWith(".png") || /[\\\u0000-\u001f]/.test(e.path) || path.posix.normalize(e.path) !== e.path) return null;
  const dir = path.posix.join(out, cell.id) + "/";
  return e.path.startsWith(dir) ? e.path : null;
}

function boundedObserved(source, keys) {
  const fields = {};
  for (const key of keys) {
    const value = source?.[key];
    if (value === null || typeof value === "boolean" || Number.isFinite(value) ||
        (typeof value === "string" && value.length <= 256 && value.length > 0 && !/[^ -~]/.test(value))) fields[key] = value;
  }
  return fields;
}

export function captureSetCellProvenance(cell) {
  const requested = { viewport: CAPTURE_SET_VIEWPORT, dpr: 1 };
  for (const field of ["surface", "screen", "team", "frame", "track", "fraction", "raceCamera", "visor"]) {
    const value = cell[field], spec = cellSchema.items.properties[field];
    if (spec.enum?.includes(value) || (spec.type === "number" && Number.isFinite(value) && value >= spec.minimum && value <= spec.maximum) ||
        (!spec.enum && typeof value === "string" && /^[a-z0-9_]{1,40}$/.exec(value)?.[0] === value)) requested[field] = value;
  }
  if (requested.surface === "garage" || requested.surface === "race") {
    requested.backend = CAPTURE_SET_BACKEND;
    requested.gpu = CAPTURE_SET_GPU;
  }
  const source = cell.evidence.observed;
  const observed = boundedObserved(source, observedKeys);
  if (requested.surface === "race" && validCaptureSetSeed(source?.seed)) observed.seed = source.seed;
  if (source?.cameraPose && typeof source.cameraPose === "object") {
    observed.cameraPose = boundedObserved(source.cameraPose, poseKeys);
    const pan = source.cameraPose.pan;
    if (pan === null || (Array.isArray(pan) && pan.length <= 3 && pan.every(Number.isFinite))) observed.cameraPose.pan = pan;
  }
  return { requested, ...(Object.keys(observed).length ? { observed } : {}) };
}
