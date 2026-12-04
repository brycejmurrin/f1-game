#!/usr/bin/env node
// @doc Browser-free track VM report of packed model lookups, recorded placements, and declared asset metadata.
// @skill scenery-dress
"use strict";

const { execFileSync } = require("node:child_process");
const { parseArgs } = require("node:util");
const { exitIfHelp } = require("../lib/cli-args.mjs");
const { CIRCUITS } = require("../manifest.cjs");
const { buildContext, ROOT } = require("../lib/track-build-vm.cjs");
const { manifest } = require("../lib/pack-assets.cjs");

const USAGE = "Usage: node tools/track/track-model-usage.cjs --track ID [--limit 1..100] [--offset 0..100000] [--include-unused]\n" +
  "Report packed model lookups, recorded placements, and manifest metadata from one browser-free track build.\n" +
  "Default page: 25 observed model IDs, sorted by ID. --include-unused also lists unrequested pack entries.";

function workingTreeSource() {
  const git = args => execFileSync("git", args, {
    cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 3000,
  }).trim();
  try {
    return {
      kind: "working_tree",
      commit: git(["rev-parse", "--verify", "HEAD^{commit}"]),
      dirty: Boolean(git(["status", "--porcelain=v1", "--untracked-files=normal"])),
    };
  } catch {
    return { kind: "working_tree", commit: null, dirty: null };
  }
}

function trackModelUsage({ track, limit = 25, offset = 0, includeUnused = false },
  { createContext = buildContext, readManifest = manifest } = {}) {
  const source = workingTreeSource();
  const context = createContext();
  const def = context.Tracks.LIST.find(item => item.id === track);
  if (!def) throw new Error(`circuit ${track} is missing from the track VM`);

  const packModels = readManifest().models;
  const observations = new Map();
  const rowFor = modelId => {
    let row = observations.get(modelId);
    if (!row) {
      row = { modelId, requests: 0, resolved: 0, placements: 0 };
      observations.set(modelId, row);
    }
    return row;
  };
  for (const modelId of Object.keys(packModels)) rowFor(modelId);

  const assets = context.sandbox.Assets;
  const lookup = assets.modelSync;
  const mark = context.mark();
  let built;
  assets.modelSync = function (modelId) {
    const row = rowFor(modelId);
    row.requests++;
    const model = lookup.call(this, modelId);
    if (model) row.resolved++;
    return model;
  };
  try {
    built = context.Tracks.build(def);
    for (const { id, n } of Object.values(built.modelInstances || {})) rowFor(id).placements += n;
  } finally {
    assets.modelSync = lookup;
    context.trim(mark);
    if (built) context.release(built);
  }

  const summary = {
    requestedModels: 0, resolvedModels: 0, placedModels: 0, unresolvedModels: 0, unusedModels: 0,
    requests: 0, resolved: 0, unresolved: 0, placements: 0,
  };
  const rows = [];
  for (const modelId of [...observations.keys()].sort()) {
    const row = observations.get(modelId);
    const { requests, resolved, placements } = row;
    const unresolved = requests - resolved;
    const status = placements ? "placed" : resolved ? "resolved_unplaced" : requests ? "unresolved" : "unused";
    summary.requests += requests;
    summary.resolved += resolved;
    summary.unresolved += unresolved;
    summary.placements += placements;
    if (requests) summary.requestedModels++;
    if (resolved) summary.resolvedModels++;
    if (unresolved) summary.unresolvedModels++;
    if (placements) summary.placedModels++;
    if (status === "unused") summary.unusedModels++;
    if (status === "unused" && !includeUnused) continue;
    const declared = Object.hasOwn(packModels, modelId) ? packModels[modelId] : null;
    rows.push({ ...row, unresolved, status, packedFile: declared?.file ?? null, manifestMd5: declared?.md5 ?? null });
  }
  return {
    ok: true, track, browser: false, mode: "track_vm", source, summary, fallback: "unmeasured",
    rows: rows.slice(offset, offset + limit), total: rows.length, offset, limit, includeUnused,
    nextOffset: offset + limit < rows.length ? offset + limit : null,
    limitation: "Placements are recorded by the track build. Procedural fallback is unmeasured. Checksums are declared by the pack manifest.",
  };
}

function cliInteger(name, value, fallback, min, max) {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < min || number > max) {
    throw new Error(`--${name} must be an integer from ${min} to ${max}`);
  }
  return number;
}

function main(args) {
  exitIfHelp(args, USAGE);
  let options;
  try {
    const { values } = parseArgs({ args, options: {
      track: { type: "string" }, limit: { type: "string" }, offset: { type: "string" },
      "include-unused": { type: "boolean" },
    } });
    if (!CIRCUITS.includes(values.track)) throw new Error("--track must be a canonical circuit id");
    options = {
      track: values.track,
      limit: cliInteger("limit", values.limit, 25, 1, 100),
      offset: cliInteger("offset", values.offset, 0, 0, 100000),
      includeUnused: Boolean(values["include-unused"]),
    };
  } catch (err) {
    console.log(JSON.stringify({ ok: false, error: "bad_args", message: err.message }));
    return 2;
  }
  try {
    console.log(JSON.stringify(trackModelUsage(options)));
    return 0;
  } catch (err) {
    console.log(JSON.stringify({ ok: false, error: "track_model_usage_failed", message: err.message }));
    return 1;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { trackModelUsage };
