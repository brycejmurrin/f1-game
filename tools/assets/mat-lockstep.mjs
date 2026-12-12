#!/usr/bin/env node
// @doc MAT-id lockstep: TrackGeom.MAT vs bake CLI MAT/MAT_LAYERS/SCALES vs runtime MAT_LAYERS vs manifest.
// @skill asset-pack
//
// The asset-pack trace re-derives this table every session: a layer whose scale sits on the wrong index, or reads 0
// where the manifest has a layer, is MAT-id drift between the tables, not a texture problem. Read-only.
//
//   node tools/assets/mat-lockstep.mjs [--json] [--live scales.json]
//   --live  a JSON file holding `__apex.assets()` (or just its `scales` array), saved from a live page; its
//           per-index scales are compared with the manifest's.
// Exit 0 = in lockstep, 1 = drift (each row names the two tables that disagree).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { strictFlags } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const SOURCES = {
  geom: "js/track/core/geom.js",
  gen: "tools/gen/assets.mjs",
  runtime: "js/render/shared/assets.js",
  manifest: "assets/pack/manifest.json",
};
/** Never baked: FLAT is the no-material id, GLASS needs the mirror read, FLAG is vertex-displaced. */
export const NEVER_BAKED = ["FLAT", "GLASS", "FLAG"];

const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

/** `const MAT = { A: 0, B: 1 }` → { A: 0, B: 1 } (comments inside the literal allowed). */
export function parseMatTable(src) {
  const m = /const MAT\s*=\s*\{([\s\S]*?)\}/.exec(src);
  if (!m) return null;
  const out = {};
  for (const [, k, v] of stripComments(m[1]).matchAll(/([A-Z_][A-Z0-9_]*)\s*:\s*(\d+)/g)) out[k] = +v;
  return out;
}

export function parseMatLayers(src) {
  const m = /const MAT_LAYERS\s*=\s*(\d+)/.exec(src);
  return m ? +m[1] : null;
}

/** `const SCALES = { [MAT.X]: 5.5, ... }` → { X: 5.5 }. */
export function parseScales(src) {
  const m = /const SCALES\s*=\s*\{([\s\S]*?)\};/.exec(src);
  if (!m) return null;
  const out = {};
  for (const [, k, v] of stripComments(m[1]).matchAll(/\[MAT\.([A-Z_][A-Z0-9_]*)\]\s*:\s*([\d.]+)/g)) out[k] = +v;
  return out;
}

/** The live `scales` array from `__apex.assets()` or the bare array; null when absent. */
export function liveScales(json) {
  const arr = Array.isArray(json) ? json : json && json.scales;
  if (!arr) return null;
  return Array.isArray(arr) ? arr.map(Number) : Object.keys(arr).sort((a, b) => a - b).map((k) => Number(arr[k]));
}

/** Compare every table; returns { rows: [{mat, id, geom, gen, scale, manifest, live}], drift: [string] }. */
export function lockstep({ geomMat, genMat, genLayers, runtimeLayers, scales, layers, live = null }) {
  const drift = [];
  if (!geomMat) drift.push(`${SOURCES.geom}: no MAT table found`);
  if (!genMat) drift.push(`${SOURCES.gen}: no MAT table found`);
  // A missing SCALES table skipped every scale check below and still printed OK (#11494).
  if (!scales) drift.push(`${SOURCES.gen}: no SCALES table found`);
  const geom = geomMat || {}, gen = genMat || {};
  const names = [...new Set([...Object.keys(geom), ...Object.keys(gen)])];
  for (const n of names) {
    if (geom[n] !== gen[n]) drift.push(`MAT.${n}: geom.js=${geom[n] ?? "missing"} gen/assets.mjs=${gen[n] ?? "missing"}`);
  }
  const ids = Object.values(geom);
  const want = ids.length ? Math.max(...ids) + 1 : null;
  if (want !== null && genLayers !== want) drift.push(`MAT_LAYERS: gen/assets.mjs=${genLayers} but TrackGeom.MAT needs ${want}`);
  if (want !== null && runtimeLayers !== want) drift.push(`MAT_LAYERS: shared/assets.js=${runtimeLayers} but TrackGeom.MAT needs ${want}`);
  const byId = Object.fromEntries(Object.entries(geom).map(([k, v]) => [v, k]));
  const seen = new Map();
  for (const L of layers || []) {
    const name = byId[L.mat];
    if (!name) { drift.push(`manifest layer ${L.id}: mat ${L.mat} is not a TrackGeom.MAT id`); continue; }
    if (seen.has(L.mat)) drift.push(`manifest: mat ${L.mat} (${name}) listed twice (${seen.get(L.mat)}, ${L.id})`);
    seen.set(L.mat, L.id);
    if (L.id !== name.toLowerCase()) drift.push(`manifest layer mat ${L.mat}: id "${L.id}" but TrackGeom.MAT names it ${name}`);
    if (NEVER_BAKED.includes(name)) drift.push(`manifest bakes ${name} (mat ${L.mat}), which is never baked`);
    if (scales && scales[name] !== undefined && scales[name] !== L.scale) drift.push(`scale ${name}: manifest=${L.scale} gen SCALES=${scales[name]}`);
  }
  for (const n of Object.keys(scales || {})) {
    if (!(n in geom)) drift.push(`gen SCALES names ${n}, which is not a TrackGeom.MAT key`);
    else if (!seen.has(geom[n])) drift.push(`gen SCALES has ${n} but the manifest has no layer for mat ${geom[n]} (rebake?)`);
  }
  const lv = live ? liveScales(live) : null;
  if (live && !lv) drift.push("--live: no scales array in the file");
  const rows = Object.entries(geom).sort((a, b) => a[1] - b[1]).map(([name, mat]) => {
    const layer = (layers || []).find((L) => L.mat === mat);
    const row = { mat, name, gen: gen[name] ?? null, scale: scales?.[name] ?? null, manifest: layer ? layer.scale : null, live: lv ? (lv[mat] ?? null) : undefined };
    if (lv) {
      const expect = layer && mat > 0 && mat < (runtimeLayers || 0) && layer.scale > 0 ? layer.scale : 0;
      const got = lv[mat] ?? 0;
      if (Math.abs(got - expect) > 1e-4) drift.push(`live scales[${mat}] (${name}) = ${got}, manifest says ${expect}`);
    }
    return row;
  });
  if (lv && runtimeLayers && lv.length !== runtimeLayers) drift.push(`live scales length ${lv.length} != MAT_LAYERS ${runtimeLayers}`);
  return { rows, drift };
}

export function readTables(root = ROOT) {
  const rd = (p) => fs.readFileSync(path.join(root, p), "utf8");
  const gen = rd(SOURCES.gen);
  const manifestPath = path.join(root, SOURCES.manifest);
  const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : null;
  return {
    geomMat: parseMatTable(rd(SOURCES.geom)),
    genMat: parseMatTable(gen),
    genLayers: parseMatLayers(gen),
    runtimeLayers: parseMatLayers(rd(SOURCES.runtime)),
    scales: parseScales(gen),
    layers: manifest?.materials?.layers || [],
  };
}

export function format({ rows, drift }) {
  const cell = (v) => (v === null || v === undefined ? "-" : String(v));
  const hasLive = rows.some((r) => r.live !== undefined);
  const lines = [`mat name      gen  SCALES manifest${hasLive ? " live" : ""}`];
  for (const r of rows) {
    lines.push(`${String(r.mat).padStart(3)} ${r.name.padEnd(9)} ${cell(r.gen).padStart(4)} ${cell(r.scale).padStart(6)} ${cell(r.manifest).padStart(8)}${hasLive ? " " + cell(r.live).padStart(4) : ""}`);
  }
  lines.push(drift.length ? `DRIFT (${drift.length}):\n  ${drift.join("\n  ")}` : "lockstep: OK");
  return lines.join("\n");
}

const USAGE = `usage: node tools/assets/mat-lockstep.mjs [--json] [--live scales.json]
  Compares TrackGeom.MAT, tools/gen/assets.mjs MAT/MAT_LAYERS/SCALES, js/render/shared/assets.js MAT_LAYERS and
  assets/pack/manifest.json materials.layers. --live: a saved __apex.assets() JSON (or its scales array).
  Exit 0 lockstep, 1 drift.`;

if (isMain(import.meta.url)) {
  const f = strictFlags(process.argv.slice(2), ["--json", "--live"], USAGE);
  const livePath = f.flag("--live");
  const live = livePath ? JSON.parse(fs.readFileSync(livePath, "utf8")) : null;
  const res = lockstep({ ...readTables(), live });
  console.log(f.has("--json") ? JSON.stringify(res, null, 2) : format(res));
  process.exitCode = res.drift.length ? 1 : 0;
}
