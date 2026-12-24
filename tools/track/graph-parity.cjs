#!/usr/bin/env node
// @doc Scene-graph migration gate: builds every circuit twice (baseline ref vs tree) and diffs prop geometry vertex for vertex.
// @skill scenery-dress
/* graph-parity.cjs — the gate for the scene-graph migration.
 *
 * Migrating an emitter from "emit primitives inline" to "record a model + place
 * a node" must not change what ships. This builds each track TWICE — once from
 * a baseline git ref, once from the working tree — and compares the prop
 * geometry vertex for vertex. It also reports the graph's model/node accounting,
 * which is the number the migration exists to move.
 *
 * Usage:
 *   node tools/track/graph-parity.cjs <trackId> [...]     # named tracks
 *   node tools/track/graph-parity.cjs --all
 *   BASE=<ref> node tools/track/graph-parity.cjs --all    # baseline ref (REQUIRED: HEAD vs itself passes vacuously)
 *   BASE=<ref> node tools/track/graph-parity.cjs <trackId> --json
 *
 * Exit 1 on any parity failure. Tolerance is on POSITION only, and tight
 * (1e-6 m): replaying a model through a composed basis reassociates the same
 * floating-point sum, so a leaning pine's cone centre can differ in the last
 * ulp. Counts, indices, normals and colours must match exactly.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "../..");
const { buildContext } = require("./verify-track.cjs");

const POS_TOL = 1e-6;

function validateBaselineRef(ref) {
  if (typeof ref !== "string" || !ref || ref.startsWith("-") || /[\x00-\x1f]/.test(ref)) throw new Error("baseline must be a git ref, not a CLI flag");
}

function materialiseBaseline(ref, { scratchRoot = path.join(ROOT, "scratch"), run = execFileSync } = {}) {
  validateBaselineRef(ref);
  fs.mkdirSync(scratchRoot, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratchRoot, "apex-graph-parity-"));
  // Archive without touching the working tree or index. Keep generated data
  // under scratch, and remove partial archives on extraction/ref failures.
  try {
    const tar = run("git", ["archive", "--format=tar", ref], { cwd: ROOT, maxBuffer: 1 << 30 });
    run("tar", ["-x", "-C", dir], { input: tar, maxBuffer: 1 << 30 });
    return dir;
  } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; }
}

function buildTrack(Tracks, id) {
  const def = Tracks.LIST.find((d) => d.id === id);
  if (!def) throw new Error(`no such track: ${id}`);
  // Compare authored source values, not the release-mode float32 copy held
  // only so an unchunked road/terrain can acquire chunks later in a race.
  Tracks.setKeepGeometry(true);
  return Tracks.build(def, {});
}

function compareGeo(name, a, b) {
  // baysGeo is null on a circuit with no rooms (and on the audit harness's unsplit build).
  a = a || {};
  b = b || {};
  const problems = [];
  const la = a.pos ? a.pos.length : 0;
  const lb = b.pos ? b.pos.length : 0;
  const baselineVertices = la / 3;
  const currentVertices = lb / 3;
  const changes = [];
  const metrics = { name, baselineVertices, currentVertices, deltaVertices: currentVertices - baselineVertices,
    maxPositionDelta: null, changes };
  if (la !== lb) {
    problems.push(`${name}: vertex count ${currentVertices} vs baseline ${baselineVertices}`);
    changes.push({ field: "pos", metric: "vertex_count", baseline: baselineVertices, current: currentVertices,
      delta: metrics.deltaVertices });
    return { problems, maxPos: Infinity, metrics };
  }
  // `!(d <= x)` rather than `d > x`: a NaN on either side makes every compare
  // false, so the plain form would count a NaN vertex as exact parity.
  let maxPos = 0;
  for (let i = 0; i < la; i++) {
    const d = Math.abs(a.pos[i] - b.pos[i]);
    if (!(d <= maxPos)) maxPos = Number.isNaN(d) ? Infinity : d;
  }
  metrics.maxPositionDelta = maxPos;
  if (!(maxPos <= POS_TOL)) {
    problems.push(`${name}: max |Δpos| ${maxPos.toExponential(2)} m > ${POS_TOL}`);
    changes.push({ field: "pos", metric: "max_delta", value: maxPos, tolerance: POS_TOL });
  }

  for (const field of ["nrm", "col", "mat", "idx"]) {
    const fa = a[field], fb = b[field];
    if (!fa && !fb) continue;
    if (!fa || !fb || fa.length !== fb.length) {
      problems.push(`${name}: ${field} length ${fb ? fb.length : "none"} vs baseline ${fa ? fa.length : "none"}`);
      changes.push({ field, metric: "length", baseline: fa ? fa.length : null, current: fb ? fb.length : null });
      continue;
    }
    // Normals and colours tolerate floating-point drift. Integer attributes
    // (indices and material ids) must match exactly.
    const tol = field === "idx" || field === "mat" ? 0 : 1e-6;
    let bad = 0, worst = 0;
    for (let i = 0; i < fa.length; i++) {
      const d = Math.abs(fa[i] - fb[i]);
      if (!(d <= tol)) { bad++; if (!(d <= worst)) worst = Number.isNaN(d) ? Infinity : d; }
    }
    if (bad) {
      problems.push(`${name}: ${field} differs at ${bad} slot(s), worst ${worst.toExponential(2)}`);
      changes.push({ field, metric: "slot_delta", differingSlots: bad, maxDelta: worst, tolerance: tol });
    }
  }
  return { problems, maxPos, metrics };
}

function main({ args = process.argv.slice(2), baseRef = process.env.BASE || "HEAD",
                explicitBase = !!process.env.BASE, materialise = materialiseBaseline,
                loadContext = buildContext, runGit = execFileSync } = {}) {
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write("usage: BASE=<git-ref> node tools/track/graph-parity.cjs <id>|--all\n  TrackGraph vertex parity of the working tree against BASE (required: HEAD vs itself passes vacuously). No browser.\n");
    process.stdout.write("  Add --json for a structured comparison and source identity. A measured difference still exits 1.\n");
    return 0;
  }
  const json = args.includes("--json");
  args = args.filter(arg => arg !== "--json");
  const log = json ? () => {} : console.log;
  const git = argv => runGit("git", argv, { cwd: ROOT, encoding: "utf8" }).trim();
  const report = { kind: "graph_parity", schemaVersion: 1 };
  let payload;
  const finish = (exit, result) => {
    payload = result;
    return exit;
  };
  const failure = (exit, error, stage, message) => finish(exit, { ok: false, error, stage, message });
  // The default baseline is HEAD vs the WORKING TREE — meaningful only while
  // there are uncommitted engine/circuit edits. On a clean tree it diffs HEAD
  // against itself and "passes" vacuously, which has been mistaken for a real
  // parity result. Refuse that run instead of blessing it.
  let baseDir;
  let stage = "check_baseline";
  try {
    if (!explicitBase && !git(["status", "--porcelain", "--", "js/track", "js/circuits"])) {
      const message = "graph-parity: nothing to compare — the working tree matches HEAD under " +
        "js/track/ and js/circuits/, so the default BASE=HEAD would diff a tree " +
        "against itself and always pass.\n" +
        "Pass the baseline explicitly: BASE=<ref> node tools/track/graph-parity.cjs --all";
      console.error(message);
      return failure(2, "no_comparison", stage, message);
    }
    let archiveRef = baseRef;
    if (json) {
      stage = "resolve_baseline";
      validateBaselineRef(baseRef);
      archiveRef = git(["rev-parse", "--verify", "--end-of-options", `${baseRef}^{commit}`]);
      report.base = { ref: baseRef, commit: archiveRef };
      stage = "inspect_head";
      // Build directly from the working tree, not an archive of HEAD. The
      // commit names the checkout and the status captures dirtiness at start.
      report.head = { kind: "working_tree", commit: git(["rev-parse", "--verify", "HEAD^{commit}"]),
        dirty: Boolean(git(["status", "--porcelain=v1", "--untracked-files=normal"])) };
    }
    stage = "archive_baseline";
    baseDir = materialise(archiveRef);

    let baseTracks, headTracks;
    stage = "load_baseline";
    try {
      baseTracks = loadContext(baseDir, { instancing: false });
    } catch (e) {
      console.error(`FAIL: baseline ${baseRef} did not load: ${e.message}`);
      return failure(1, "graph_comparison_failed", stage, e.message);
    }
    stage = "load_head";
    headTracks = loadContext(ROOT, { instancing: false });

    const ids = args.includes("--all") || !args.length
      ? headTracks.LIST.map((d) => d.id)
      : args;

    let failures = 0, buildFailures = 0;
    const tracks = [];
    let totUnique = 0, totFused = 0, totNodes = 0, totModels = 0;
    // Per-emitter roll-up across tracks. Models are per-BUILD, so the same emitter
    // on two circuits mints two model sets — summing them is the honest total
    // (each track uploads its own library).
    const kindTotals = {};
    let totInst = 0, totBake = 0, totBatch = 0, totModelVerts = 0, totInstBytes = 0;

    // Added circuits are listed apart from `tracks`: `tracks` holds comparisons
    // only, so summary.total = tracks.length (tools/mcp/graph-parity-receipt.mjs).
    const addedRows = [];
    let added = 0;
    for (const id of ids) {
      // A circuit this tree adds has no baseline to diff against: report it,
      // never count it as a build failure (a PR adding a circuit stays green).
      if (!baseTracks.LIST.some((d) => d.id === id) && headTracks.LIST.some((d) => d.id === id)) {
        added++;
        log(`ADD  ${id}: new in the working tree, no baseline at ${baseRef} — skipped`);
        if (json) addedRows.push({ id, verdict: "added" });
        continue;
      }
      let base, head;
      let arm = "baseline";
      try {
        base = buildTrack(baseTracks, id);
        arm = "head";
        head = buildTrack(headTracks, id);
      } catch (e) {
        console.error(`FAIL ${id}: build threw — ${e.message}`);
        failures++;
        buildFailures++;
        if (json) tracks.push({ id, error: { stage: "build_track", arm, message: e.message } });
        continue;
      }

      stage = "compare_track";
      const problems = [];
      const buffers = [];
      let maxPos = 0;
      for (const buf of ["propsGeo", "baysGeo", "glassGeo", "waterGeo", "roadGeo", "terrainGeo"]) {
        const r = compareGeo(buf, base[buf], head[buf]);
        problems.push(...r.problems);
        if (json) buffers.push(r.metrics);
        if (r.maxPos > maxPos) maxPos = r.maxPos;
      }
      // The semantic registry must not drift either — it is what the agent view reads.
      if (base.props && head.props && base.props.count !== head.props.count)
        problems.push(`props.count ${head.props.count} vs baseline ${base.props.count}`);

      const g = head.graph ? head.graph.stats() : null;
      // Material parity between the two draw paths: an op recorded without
      // rec.mat() inherits out._mat inline but draws mat 0 instanced. Any node
      // that inherited a non-zero register is a browser/headless mismatch.
      if (g && g.matInherit && g.matInherit.nodes) {
        const top = Object.entries(g.matInherit.byModel).sort((a, b) => b[1] - a[1]).slice(0, 3)
          .map(([k, n]) => `${k} x${n}`).join(", ");
        problems.push(`material: ${g.matInherit.nodes} node(s) inherit out._mat the instanced model drops (${top})`);
      }
      // Exercise the instanced-draw handoff on every real track: it must cover the
      // nodes, and the un-instanceable remainder is the number worth watching.
      if (head.graph) {
        const b = head.graph.batches();
        let inst = 0, mverts = 0, bytes = 0;
        for (const batch of b.batches) {
          inst += batch.count; mverts += batch.verts;
          bytes += batch.matrices.byteLength + (batch.colors ? batch.colors.byteLength : 0);
        }
        totInst += inst; totBake += b.bakeOnly.length; totBatch += b.batches.length;
        totModelVerts += mverts; totInstBytes += bytes;
      }
      if (g) {
        totUnique += g.uniqueVerts; totFused += g.fusedVerts;
        totNodes += g.nodes; totModels += g.models;
        for (const kind in g.byKind) {
          const src = g.byKind[kind];
          const dst = kindTotals[kind] || (kindTotals[kind] = { nodes: 0, models: 0, fusedVerts: 0, uniqueVerts: 0, reuse: 0 });
          dst.nodes += src.nodes; dst.models += src.models;
          dst.fusedVerts += src.fusedVerts; dst.uniqueVerts += src.uniqueVerts;
          dst.reuse = dst.uniqueVerts ? dst.fusedVerts / dst.uniqueVerts : 0;
        }
      }
      const gTxt = g
        ? `graph ${g.nodes} nodes / ${g.models} models, ${g.fusedVerts} fused -> ${g.uniqueVerts} unique verts (reuse ${g.reuse.toFixed(2)}x)`
        : "graph absent";

      if (json) tracks.push({ id, verdict: problems.length ? "different" : "equal", buffers, problems });
      if (problems.length) {
        failures++;
        console.error(`FAIL ${id}: ${problems.join("; ")}`);
      } else {
        log(`OK   ${id}: parity exact (max |Δpos| ${maxPos.toExponential(1)} m) — ${gTxt}`);
      }
    }

    log(`\n${ids.length - added - failures}/${ids.length - added} tracks at parity with ${baseRef}` +
      (added ? ` (+${added} added, no baseline)` : ""));
    if (totModels) {
      log(`graph totals: ${totNodes} nodes across ${totModels} models — ` +
        `${totFused} fused verts would be ${totUnique} instanced (reuse ${(totFused / totUnique).toFixed(2)}x)`);
      if (totInst || totBake) {
        const VB = 40;   // interleaved bytes/vertex in the shipped VBO (pos+nrm+col+mat)
        log(`instanced handoff: ${totBatch} batches, ${totInst} instances ` +
          `(+${totBake} un-instanceable -> bake), ` +
          `${(totModelVerts * VB / 1048576).toFixed(2)} MB of models + ` +
          `${(totInstBytes / 1048576).toFixed(2)} MB of transforms`);
      }
      const kinds = Object.keys(kindTotals).sort((a, b) => kindTotals[b].fusedVerts - kindTotals[a].fusedVerts);
      if (kinds.length) {
        log("\nby emitter (reuse 1.00x = continuous parameters, needs re-parameterising before it instances):");
        for (const kind of kinds) {
          const e = kindTotals[kind];
          log(`  ${kind.padEnd(14)} ${String(e.nodes).padStart(6)} nodes  ${String(e.models).padStart(6)} models  ` +
            `${String(e.fusedVerts).padStart(9)} -> ${String(e.uniqueVerts).padStart(9)} verts  reuse ${e.reuse.toFixed(2)}x`);
        }
      }
    }
    report.tracks = tracks;
    if (added) report.added = addedRows;
    report.summary = { total: ids.length - added, equal: ids.length - added - failures, different: failures - buildFailures,
      failed: buildFailures, ...(added ? { added } : {}) };
    if (buildFailures) return failure(1, "graph_comparison_failed", "build_track", `${buildFailures} track build(s) failed`);
    return finish(failures ? 1 : 0, { ok: true, verdict: failures ? "different" : "equal" });
  } catch (e) {
    console.error(`FAIL: graph-parity could not complete: ${e.message}`);
    return failure(1, "graph_comparison_failed", stage, e.message);
  } finally {
    if (baseDir) fs.rmSync(baseDir, { recursive: true, force: true });
    if (json) console.log(JSON.stringify({ ...report, ...payload }));
  }
}

if (require.main === module) process.exitCode = main();
module.exports = { compareGeo, materialiseBaseline, main };
