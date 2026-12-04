// @doc Browser-free, typed plan for a bounded menu, garage and race capture job.
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { CAM_ALIAS, STATIONS } from "../shot/lib/garage-camera-catalog.mjs";
import { validateCarFilters } from "./catalog-discovery.mjs";

const { CIRCUITS } = createRequire(import.meta.url)("../manifest.cjs");
export const CAPTURE_SET_VIEWPORT = Object.freeze({ width: 1280, height: 720 });
export const CAPTURE_SET_GPU = "swiftshader";
export const CAPTURE_SET_BACKEND = "webgl2";
export const CAPTURE_SET_SEED = 1;
const MAX_SEED = 0xffffffff;
export const validCaptureSetSeed = (seed) => Number.isInteger(seed) && seed >= 1 && seed <= MAX_SEED;
const MAX_CELLS = 8;
const MAX_TIMEOUT = 900;
const MIN_TIMEOUT = 30;
const CELL_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const SCREENS = ["title", "settings"];
const FRAMES = [...Object.keys(STATIONS), ...Object.keys(CAM_ALIAS)];
const VISORS = ["clear", "smoke", "off"];
const DEFAULT_TIMEOUT = 600;
const CELL_FIELDS = {
  menu: ["screen"],
  garage: ["team", "frame"],
  race: ["track", "fraction", "raceCamera", "visor"],
};
const CELL_TIMEOUT = { menu: 90, garage: 150, race: 360 };

export const CAPTURE_SET_SCHEMA = {
  type: "object", additionalProperties: false, required: ["cells"],
  properties: {
    cells: {
      type: "array", minItems: 1, maxItems: MAX_CELLS, items: {
        type: "object", additionalProperties: false, required: ["id", "surface"],
        properties: {
          id: { type: "string", minLength: 1, maxLength: 32, pattern: CELL_ID.source },
          surface: { type: "string", enum: Object.keys(CELL_FIELDS) },
          screen: { type: "string", enum: SCREENS, description: "Menu only, required." },
          team: { type: "string", maxLength: 32, description: "Garage only, canonical team id, default ferrari." },
          frame: { type: "string", enum: FRAMES, description: "Garage only, named camera station or alias, default bay." },
          track: { type: "string", maxLength: 40, description: "Race only, catalog circuit, default bahrain." },
          fraction: { type: "number", minimum: 0, maximum: 1, description: "Race only, lap fraction, default 0.2." },
          raceCamera: { type: "string", enum: ["helmet"], description: "Race only, helmet mode, pinned after placement." },
          visor: { type: "string", enum: VISORS, description: "Race only, visor setting, default clear." },
        },
      },
    },
    viewport: {
      type: "object", additionalProperties: false, required: ["width", "height"],
      properties: { width: { type: "integer", enum: [1280] }, height: { type: "integer", enum: [720] } },
    },
    backend: { type: "string", enum: [CAPTURE_SET_BACKEND], description: "WebGL backend for garage and race. Menu evidence is DOM only." },
    gpu: { type: "string", enum: [CAPTURE_SET_GPU], description: "Requested Chromium GPU profile." },
    seed: { type: "integer", minimum: 1, maximum: MAX_SEED, default: CAPTURE_SET_SEED,
      description: "Simulation seed shared by all race cells. Menu and garage cells ignore it." },
    timeoutS: { type: "integer", minimum: MIN_TIMEOUT, maximum: MAX_TIMEOUT, description: "Whole job capture budget, default 600 seconds, plus bounded process cleanup." },
    dryRun: { type: "boolean", description: "Return the validated plan without launching Chromium or writing artifacts." },
  },
};

function normalizeCell(cell) {
  if (!cell || !CELL_ID.test(cell.id) || typeof cell.id !== "string" || !Object.hasOwn(CELL_FIELDS, cell.surface)) {
    throw new Error("Each capture cell needs a safe id and a menu, garage or race surface.");
  }
  for (const key of Object.keys(cell)) {
    if (key !== "id" && key !== "surface" && !CELL_FIELDS[cell.surface].includes(key)) {
      throw new Error(`Capture cell "${cell.id}" does not accept ${key} for surface ${cell.surface}.`);
    }
  }
  const { id, surface } = cell;
  const common = { id, surface, timeoutS: CELL_TIMEOUT[surface] };
  if (surface === "menu") {
    if (!SCREENS.includes(cell.screen)) throw new Error(`Menu cell "${id}" needs title or settings.`);
    return { ...common, screen: cell.screen };
  }
  if (surface === "garage") {
    const { team } = validateCarFilters({ team: cell.team ?? "ferrari" });
    const frame = cell.frame ?? "bay";
    if (!FRAMES.includes(frame)) throw new Error(`Unknown garage camera frame "${frame}".`);
    return { ...common, team, frame };
  }
  const track = cell.track ?? "bahrain";
  const fraction = cell.fraction ?? 0.2;
  const raceCamera = cell.raceCamera ?? "helmet";
  const visor = cell.visor ?? "clear";
  if (!CIRCUITS.includes(track) || !Number.isFinite(fraction) || fraction < 0 || fraction > 1 ||
      raceCamera !== "helmet" || !VISORS.includes(visor)) {
    throw new Error(`Race cell "${id}" needs a catalog track, fraction 0..1, helmet camera and a valid visor mode.`);
  }
  return { ...common, track, fraction, raceCamera, visor };
}

/** Consecutive menu cells share a viewport. A warm race must keep the same
 * track, and a warm garage must keep the same team. */
export function groupCaptureSetCells(cells) {
  const groups = [];
  for (const cell of cells) {
    const previous = groups.at(-1)?.[0];
    const compatible = previous?.surface === cell.surface && (
      cell.surface === "menu" || cell.surface === "race" && cell.track === previous.track ||
      cell.surface === "garage" && cell.team === previous.team
    );
    if (compatible) groups.at(-1).push(cell);
    else groups.push([cell]);
  }
  return groups;
}

export function planCaptureSet({ cells, viewport = CAPTURE_SET_VIEWPORT, backend = CAPTURE_SET_BACKEND,
  gpu = CAPTURE_SET_GPU, timeoutS = DEFAULT_TIMEOUT, seed = CAPTURE_SET_SEED } = {}) {
  if (!Array.isArray(cells) || cells.length === 0 || cells.length > MAX_CELLS) {
    throw new Error(`Capture sets require 1..${MAX_CELLS} cells.`);
  }
  if (viewport?.width !== CAPTURE_SET_VIEWPORT.width || viewport?.height !== CAPTURE_SET_VIEWPORT.height ||
      backend !== CAPTURE_SET_BACKEND || gpu !== CAPTURE_SET_GPU) {
    throw new Error("Capture sets use 1280x720, WebGL2 and SwiftShader.");
  }
  if (!Number.isInteger(timeoutS) || timeoutS < MIN_TIMEOUT || timeoutS > MAX_TIMEOUT) {
    throw new Error(`Capture set timeout must be ${MIN_TIMEOUT}..${MAX_TIMEOUT} seconds.`);
  }
  if (!validCaptureSetSeed(seed)) throw new Error(`Capture set seed must be an integer from 1 to ${MAX_SEED}.`);
  const planned = cells.map(normalizeCell);
  if (new Set(planned.map(({ id }) => id)).size !== planned.length) throw new Error("Capture cell ids must be unique.");
  return { cells: planned, viewport: CAPTURE_SET_VIEWPORT, dpr: 1, backend, gpu, timeoutS, seed,
    browserBoots: groupCaptureSetCells(planned).length };
}

export function captureSetRecipeArgs({ cells, viewport, backend, gpu, timeoutS, seed }) {
  return { cells: cells.map(({ timeoutS: _cellTimeout, ...cell }) => cell),
    viewport: viewport && { ...viewport }, backend, gpu, timeoutS, seed };
}

/** The input plan has already canonicalized property order and expanded defaults. */
export function captureSetRecipe(plan) {
  const version = 1;
  const args = captureSetRecipeArgs(plan);
  const sha = createHash("sha256").update(JSON.stringify({ version, args })).digest("hex");
  return { version, digest: `sha256:${sha}`, args };
}

export function captureSetReportPath(id) {
  if (typeof id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) {
    throw new Error("Capture set id must be a UUID.");
  }
  return `artifacts/capture-sets/${id}/capture-set.json`;
}
