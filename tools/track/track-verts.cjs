#!/usr/bin/env node
/* Apex 26 — per-circuit vertex + diagnostics dump, for before/after diffing.
 * @doc Per-circuit vertex + model-diagnostics dump for exact before/after diffing (`--diff before.json`).
 * @skill agent-view
 *
 * The check that a start-line move did NOT disturb the dressed world: nothing
 * physical changes, so every prop/road/terrain count must come back IDENTICAL.
 * A vertex delta is frequently the ONLY signal that scenery moved — modelGroup
 * fails closed and verify-track still prints OK — so this is deliberately an
 * exact-equality instrument, not a tolerance.
 *
 *   node tools/track/track-verts.cjs > before.json
 *   node tools/track/track-verts.cjs --diff before.json
 */
"use strict";
const fs = require("fs");
const { buildContext } = require("./verify-track.cjs");

function dump() {
  const Tracks = buildContext();
  const out = {};
  for (const def of Tracks.LIST) {
    const t = Tracks.build(def);
    const md = t.modelDiagnostics || {};
    out[def.id] = {
      props: t.meshes.props ? t.meshes.props.verts : 0,
      road: t.meshes.road ? t.meshes.road.verts : 0,
      terrain: t.meshes.terrain ? t.meshes.terrain.verts : 0,
      suppressed: (md.suppressed || []).length,
      invalid: (md.invalid || []).length,
      unsafe: (md.unsafe || []).length,
      total: Math.round(t.total),
    };
  }
  return out;
}

/** Compare two dumps: NEW (head only), GONE (baseline only), DIFF (a count moved).
 * Pure, so a test can feed it a baseline holding an extra id (#11442). */
function diffDumps(before, after) {
  const keys = ["props", "road", "terrain", "suppressed", "invalid", "unsafe", "total"];
  const lines = [];
  let moved = 0;
  for (const id of Object.keys(after)) {
    const a = before[id], b = after[id];
    if (!a) { lines.push(`NEW  ${id}`); moved++; continue; }
    const d = keys.filter((k) => a[k] !== b[k]).map((k) => `${k} ${a[k]}->${b[k]}`);
    if (d.length) { lines.push(`DIFF ${id.padEnd(13)} ${d.join("  ")}`); moved++; }
  }
  // A circuit removed since the baseline is a change too, never a silent pass.
  for (const id of Object.keys(before)) {
    if (!(id in after)) { lines.push(`GONE ${id}`); moved++; }
  }
  const total = new Set([...Object.keys(before), ...Object.keys(after)]).size;
  lines.push(`\n${moved}/${total} circuit(s) changed`);
  return { lines, moved, code: moved ? 1 : 0 };
}

function main() {
  // --help and a typo'd flag answer before the 40-circuit build (#1708).
  // Node >= 22.12 loads the shared ESM parser through require().
  const { exitIfHelp, parseFlags } = require("../lib/cli-args.mjs");
  const argv = process.argv.slice(2);
  exitIfHelp(argv, `usage: node tools/track/track-verts.cjs [--diff before.json]
  Dumps per-circuit props/road/terrain vertex counts and model diagnostics as JSON;
  --diff compares against an earlier dump and exits 1 when any circuit changed, appeared or is gone.`);
  const F = parseFlags(argv, ["--diff"]);
  const stray = argv.filter((a) => !a.startsWith("-") && a !== F.flag("--diff"));
  if (stray.length || (F.has("--diff") && !F.flag("--diff"))) {
    console.error(F.has("--diff") && !F.flag("--diff") ? "track-verts: --diff needs a file (--diff before.json)"
      : `track-verts: takes no positional arguments (got ${stray.join(" ")})`);
    process.exit(1);
  }
  const diffFile = F.flag("--diff");
  if (diffFile) {
    const before = JSON.parse(fs.readFileSync(diffFile, "utf8"));
    const r = diffDumps(before, dump());
    for (const l of r.lines) console.log(l);
    process.exit(r.code);
  } else {
    console.log(JSON.stringify(dump(), null, 1));
  }
}

if (require.main === module) main();
module.exports = { diffDumps };
