// @doc Shape-error maths (per-circuit `shapeBound`, global fallback, `signedArea`, …) for the circuit-accuracy tests.
// @skill new-track
import geoTrace from "../lib/geo-trace.cjs";

// The fallback bound, for a circuit with no SHAPE_ERROR row. On its own it was too loose to tell circuits apart:
// 105 of 2652 ordered pairs passed each other's reference at 0.31 (#10407 T2, measured 2026-12-10 on 13b8d5fa).
export const MAX_SHAPE_ERROR = 0.31;

// Headroom over a circuit's measured error: a re-survey may wobble the shape this much before it fails.
// At 0.05 no circuit's authored path passes another circuit's reference (track-accuracy-circuits.test.mjs).
export const SHAPE_MARGIN = 0.05;

// Measured shape error per circuit, rounded UP to 0.01: the worse of the authored path.pts and the built centreline
// (track-accuracy-circuits.test.mjs measures both), 2026-12-10 on 13b8d5fa. A re-survey that improves a circuit may
// lower its row; a row is never raised to make a regression pass. Keyed by game circuit id.
export const SHAPE_ERROR = Object.freeze({
  abudhabi: 0.06, albert_park: 0.07, anderstorp: 0.18, bahrain: 0.07, baku: 0.06, brands_hatch: 0.18, buddh: 0.07,
  buenos_aires: 0.11, catalunya: 0.10, cota: 0.06, dijon: 0.11, donington: 0.15, estoril: 0.11, fuji: 0.06,
  hockenheim: 0.17, hungaroring: 0.21, imola: 0.09, indianapolis: 0.10, interlagos: 0.05, istanbul: 0.09,
  jacarepagua: 0.07, jeddah: 0.02, jerez: 0.12, korea: 0.10, kyalami: 0.04, madrid: 0.09, magny_cours: 0.26,
  mexico: 0.04, miami: 0.05, monaco: 0.07, mont_tremblant: 0.20, montreal: 0.11, monza: 0.10, mosport: 0.15,
  mugello: 0.10, nurburgring: 0.13, okayama: 0.07, paul_ricard: 0.05, portimao: 0.10, qatar: 0.07, redbull: 0.15,
  sepang: 0.05, shanghai: 0.10, silverstone: 0.22, singapore: 0.02, sochi: 0.08, spa: 0.21, suzuka: 0.05,
  vegas: 0.10, watkins_glen: 0.13, zandvoort: 0.26, zolder: 0.11,
});

/** The shape-error bound for one game circuit: its measured row plus SHAPE_MARGIN, never above MAX_SHAPE_ERROR. */
export function shapeBound(gameId) {
  const row = Object.prototype.hasOwnProperty.call(SHAPE_ERROR, gameId) ? SHAPE_ERROR[gameId] : null;
  return row == null ? MAX_SHAPE_ERROR : Math.min(MAX_SHAPE_ERROR, Math.round((row + SHAPE_MARGIN) * 100) / 100);
}

export function signedArea(points) {
  return geoTrace.shoelaceSum(points) / 2;
}

function resampleClosed(points, count = 128) {
  const pts = points.slice();
  if (pts.length > 1 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) pts.pop();
  const lengths = [];
  let total = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    lengths.push(length);
    total += length;
  }
  const out = [];
  let edge = 0, edgeStart = 0;
  for (let n = 0; n < count; n++) {
    const target = total * n / count;
    while (edge < lengths.length - 1 && edgeStart + lengths[edge] < target) {
      edgeStart += lengths[edge++];
    }
    const a = pts[edge], b = pts[(edge + 1) % pts.length];
    const t = lengths[edge] ? (target - edgeStart) / lengths[edge] : 0;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

function centreAndScale(points) {
  const cx = points.reduce((sum, p) => sum + p[0], 0) / points.length;
  const cy = points.reduce((sum, p) => sum + p[1], 0) / points.length;
  const centred = points.map(([x, y]) => [x - cx, y - cy]);
  const scale = Math.sqrt(centred.reduce((sum, [x, y]) => sum + x * x + y * y, 0) / points.length) || 1;
  return centred.map(([x, y]) => [x / scale, y / scale]);
}

function alignedError(a, b, shift) {
  let dot = 0, cross = 0;
  for (let i = 0; i < a.length; i++) {
    const p = a[i], q = b[(i + shift) % b.length];
    dot += p[0] * q[0] + p[1] * q[1];
    cross += p[0] * q[1] - p[1] * q[0];
  }
  const angle = Math.atan2(cross, dot);
  const c = Math.cos(angle), s = Math.sin(angle);
  let squared = 0;
  for (let i = 0; i < a.length; i++) {
    const p = a[i], q = b[(i + shift) % b.length];
    const x = q[0] * c + q[1] * s;
    const y = -q[0] * s + q[1] * c;
    squared += (p[0] - x) ** 2 + (p[1] - y) ** 2;
  }
  return Math.sqrt(squared / a.length);
}

export function compareCircuit(referencePoints, gamePoints) {
  const reference = centreAndScale(resampleClosed(referencePoints));
  const game = centreAndScale(resampleClosed(gamePoints));
  let shapeError = Infinity;
  for (let shift = 0; shift < game.length; shift++) {
    shapeError = Math.min(shapeError, alignedError(reference, game, shift));
  }
  const referenceDirection = signedArea(referencePoints) < 0 ? "CW" : "CCW";
  const gameDirection = signedArea(gamePoints) < 0 ? "CW" : "CCW";
  return {
    referenceDirection,
    gameDirection,
    directionMatch: referenceDirection === gameDirection,
    shapeError,
  };
}

export function validateMappings(mapping, gameCircuits, referencesById) {
  const issues = [];
  for (const [gameId, referenceId] of Object.entries(mapping)) {
    if (!referencesById.has(referenceId)) {
      issues.push(`missing reference "${referenceId}" for game circuit "${gameId}"`);
    }
    if (!gameCircuits[gameId]) {
      issues.push(`missing game circuit "${gameId}" for reference "${referenceId}"`);
    }
  }
  return issues;
}
