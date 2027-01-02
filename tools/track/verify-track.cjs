#!/usr/bin/env node
// verify-track.cjs — headless build check for Apex 26 track definitions.
// @doc Headless build guard: runs `buildRoad/Terrain/Props/Gate` for one circuit (or `--all`) in a VM; any THROW fails.
// @skill agent-view
// Loads the full TRACK_VM manifest list (the track engine — geom, mesh,
// surface, graph, the scenery-* files — plus every circuit and tracks.js) in a
// Node.js VM, stubs GLX so that
// buildRoad / buildTerrain / buildProps / buildGate actually run and their
// vertex counts are captured.  Any THROW during the build is a hard failure —
// the game would strand on the menu with the same error.
//
// Usage:
//   node tools/track/verify-track.cjs <trackId>     # verify one track
//   node tools/track/verify-track.cjs --all         # verify every circuit in Tracks.LIST (js/circuits/)
//   node tools/track/verify-track.cjs <id> --quiet  # OK line only (no diagnostics report)
//
// Success: prints "OK <id>: props N verts (road Y, terrain Z)" and, unless
// --quiet, a diagnostics report: modelDiagnostics counts (suppressed / invalid /
// unsafe), the per-kind guard drops, and every UNIQUE console.warn/error line
// the build logged. The VM used to stub console to silence, so a build that
// warned "suppressed backdrop=295" reported plain OK.
// Failure: prints the error and exits 1. The report never changes the exit code.
// A shipped circuit also fails on its DATA (defChecks): `turns` unique, in lap
// order and in [0,1]; positive finite `lengthKm` within 4 % of the built centreline; and no RED
// from the designer's road rules (TrackValidate.judge: crossing at grade,
// overlap, fold, …) beyond verify-track-baseline.json's shrink-only exceptions.
// The guard builds with the baked asset pack, as tools/lib/track-build-vm.cjs does.

"use strict";

const fs   = require("fs");
const path = require("path");
const vm   = require("vm");
const { ASSETS_DEFAULT } = require("../lib/vm-sandbox.cjs");
const trackBuildVm = require("../lib/track-build-vm.cjs");

const ROOT = path.resolve(__dirname, "../..");
const MANIFEST = require("../manifest.cjs");
const { kinkNodes } = require("../lib/centreline-kinks.cjs");
const { checkRoadPositions } = require("../lib/road-position-checks.cjs");

// --all mode: run verification for every track id found in Tracks.LIST
if (require.main === module) main();

function main() {
if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log("usage: node tools/track/verify-track.cjs <trackId> [--quiet]   # build one circuit in a VM; any THROW fails\n       node tools/track/verify-track.cjs --all [--quiet]       # every circuit (APEX_CIRCUITS narrows it)");
  process.exit(0);
}
const quiet = process.argv.includes("--quiet");
const args = process.argv.slice(2).filter((a) => a !== "--quiet");
// A second circuit was dropped and the gate passed on the first alone (#16744).
// --custom takes its code or file as its value, so it leaves no operand.
const { operands, refuseExtra } = require("../lib/one-circuit.cjs");
if (args[0] === "--custom") {
  const extra = operands(args, ["--custom"]);
  if (extra.length) { console.error(`verify-track: --custom takes one design; extra: ${extra.map((a) => JSON.stringify(a)).join(" ")}`); process.exit(2); }
} else refuseExtra("verify-track", args);
if (args[0] === "--all") {
  // Extract ids by loading the script once and reading LIST
  let uniqueIds;
  try {
    // APEX_CIRCUITS narrows --all to a circuit-only pull request's circuits
    // (tools/lib/circuit-scope.cjs); unset = every track in Tracks.LIST.
    uniqueIds = require("../lib/circuit-scope.cjs").scopeAll(loadTrackIds(), "verify-track --all");
  } catch (e) {
    console.error("FAIL: could not load track ids:", e.message);
    process.exit(1);
  }

  let failures = 0;
  for (const id of uniqueIds) {
    try {
      verifyTrack(id, { quiet });
    } catch (e) {
      failures++;
      console.error(`FAIL ${id}: ${e.message}`);
    }
  }
  if (failures) {
    console.error(`\n${failures} track(s) failed`);
    process.exit(1);
  } else {
    console.log(`\nAll ${uniqueIds.length} tracks OK`);
    process.exit(0);
  }
} else if (args[0] === "--custom") {
  // A CUSTOM circuit: an APXT1 share code, or an apex26.track JSON file (the
  // designer's export), built by the same guard the 52 shipped circuits pass.
  const arg = args[1];
  if (!arg) { console.error("Usage: node tools/track/verify-track.cjs --custom <APXT1 code | design.apextrack.json> [--quiet]"); process.exit(1); }
  let rawCode = null;
  let parsedObj = null;
  let hasParsed = false;
  if (/^APXT\d+\./.test(arg)) {
    rawCode = arg;
  } else {
    let rawText;
    try { rawText = fs.readFileSync(arg, "utf8").trim(); }
    catch (e) { console.error(`FAIL --custom: cannot read ${arg} (${e.message})`); process.exit(1); }
    if (/^APXT\d+\./.test(rawText)) rawCode = rawText;
    else {
      try { parsedObj = JSON.parse(rawText); hasParsed = true; }
      catch (e) { console.error(`FAIL --custom: invalid JSON in ${arg} (${e.message})`); process.exit(1); }
    }
  }
  const Tracks = buildContext(null, { quiet, assets: true });
  const ctx = customContext(Tracks);
  const fromFile = hasParsed ? ctx.TrackCodec.fromFile(parsedObj) : null;
  if (hasParsed && !fromFile) {
    console.error("FAIL --custom: unrecognized track file format");
    process.exit(1);
  }
  const decode = fromFile && fromFile.design ? Promise.resolve({ ok: true, design: fromFile.design })
    : ctx.TrackCodec.decode(fromFile ? fromFile.code : rawCode);
  decode.then((r) => {
    if (!r || !r.ok) { console.error(`FAIL --custom: share code rejected (${r && r.reason})`); process.exit(1); }
    try { verifyDef(Tracks, customDef(Tracks, r.design), { quiet }); process.exit(0); }
    catch (e) { console.error(`FAIL --custom: ${e.message}`); if (process.env.VERBOSE) console.error(e.stack); process.exit(1); }
  }).catch((e) => {
    console.error(`FAIL --custom: ${(e && e.message) || e}`);
    if (process.env.VERBOSE && e && e.stack) console.error(e.stack);
    process.exit(1);
  });
} else {
  const id = args[0];
  if (!id) {
    console.error("Usage: node tools/track/verify-track.cjs <trackId>  |  --all  |  --custom <code|file>   [--quiet]");
    process.exit(1);
  }
  try {
    verifyTrack(id, { quiet });
  } catch (e) {
    console.error(`FAIL ${id}: ${e.message}`);
    if (process.env.VERBOSE) console.error(e.stack);
    process.exit(1);
  }
}
}

// ---------------------------------------------------------------------------

// Build a fresh VM context with GLX stubbed, load circuits + tracks, return Tracks
// `rootOverride` loads the same manifest file list from a DIFFERENT checkout —
// tools/track/graph-parity.cjs points it at a baseline worktree so two builds can be
// compared vertex-for-vertex in one process.
function buildContext(rootOverride, opts) {
  opts = opts || {};
  const useInstancing = opts.instancing !== false;
  // Locals, NOT a reassignment of the module-level consts, and NOT read back off
  // module.exports: this file calls main() at load time when run directly, which
  // is before the export assignment at the bottom has executed.
  const root = rootOverride || ROOT;
  // A baseline checkout carries its OWN load order — reading the working tree's
  // manifest against an older tree asks it for files that do not exist there.
  const manifest = rootOverride
    ? require(path.join(rootOverride, "tools/manifest.cjs"))
    : MANIFEST;
  const GLX = {
    createMesh: function (buf) {
      const verts    = buf && buf.pos ? buf.pos.length / 3 : 0;
      const idxCount = buf && buf.idx ? buf.idx.length     : 0;
      if (!buf || !buf.pos || buf.pos.length % 3) throw new Error("mesh has invalid position layout");
      if (buf.nrm && (buf.nrm.length !== buf.pos.length || buf.nrm.some(v => !Number.isFinite(v))))
        throw new Error("mesh has invalid/non-finite normals");
      if (buf.pos.some(v => !Number.isFinite(v))) throw new Error("mesh has non-finite positions");
      if (buf.idx && buf.idx.some(i => !Number.isInteger(i) || i < 0 || i >= verts))
        throw new Error("mesh has invalid indices");
      return { verts, idxCount };
    },
  };
  if (useInstancing) {
    Object.assign(GLX, {
      createInstancedBatch: function (geo, matrices) {
        const n = matrices && matrices.length ? matrices.length / 16 : 0;
        const verts = geo && geo.pos ? geo.pos.length / 3 : 0;
        return { verts, instances: n, idxCount: 0 };
      },
      freeInstancedBatch: function () {},
    });
  }

  // console never prints from the VM — a track's scenery() may log — but
  // warn/error are CAPTURED (opts.quiet: false, the default) so verifyTrack can
  // report them after its OK line. Every other method is a no-op stub.
  const captured = [];
  const keep = opts.quiet ? () => {} : (...a) => { captured.push(a.map(String).join(" ")); };
  // The build itself is tools/lib/track-build-vm.cjs (#7935 m5 row 14 PR 3), with
  // THIS guard's choices passed explicitly — none of that harness's defaults:
  // - the validating GLX stub above (and the instancing pair unless instancing: false);
  // - assets: the baked pack off by default (ASSETS_DEFAULT.verifyTrack) because
  //   ~50 suites reuse this context for numbers measured without the pack; the CLI
  //   guard itself (verifyTrack, --all, --custom) asks;
  // - order "manifest": TRACK_VM as written (trackLoadPlan), "@circuits" expanded
  //   to every circuit def plus the split-out scenery closures (miss those and a
  //   circuit still builds, just bare — the failure this tool exists to see);
  // - no emitter instrumentation, the engine's own compaction (compact: true), and
  //   absolute filenames so V8 coverage attributes each run to its source file.
  const built = trackBuildVm.buildContext({
    root, manifest, order: "manifest", glx: GLX, keep, absFilename: true,
    assets: opts.assets === undefined ? ASSETS_DEFAULT.verifyTrack : !!opts.assets,
    instrument: false, compact: true,
    nativeGlobal: require.main === module || opts.nativeGlobal === true,
  });
  const ctx = built.sandbox;

  const Tracks = ctx.Tracks;
  if (!Tracks || !Tracks.LIST) {
    throw new Error("js/track/tracks.js did not define global Tracks.LIST");
  }
  // The whole context, not just Tracks: the built LIST is a field-by-field COPY
  // of the authored defs, so anything checking the copy for completeness needs
  // both sides. Stashed on the returned object rather than changing what
  // buildContext returns, which every existing caller treats as Tracks itself.
  //
  // The circuits load in manifest CIRCUITS order (trackLoadPlan), never readdir.
  try {
    Object.defineProperty(Tracks, "_vmContext", { value: ctx, enumerable: false });
    // The console.warn/error lines the VM swallowed, in order (empty under quiet).
    Object.defineProperty(Tracks, "_vmConsole", { value: captured, enumerable: false });
  } catch (_) {}
  return Tracks;
}

function loadTrackIds() {
  const Tracks = buildContext();
  return Tracks.LIST.map(d => d.id);
}

function verifyTrack(id, opts) {
  opts = opts || {};
  const Tracks = buildContext(null, { quiet: !!opts.quiet, assets: opts.assets !== false });

  const def = Tracks.LIST.find(d => d.id === id);
  if (!def) {
    throw new Error(`track id "${id}" not found — available: ${Tracks.LIST.map(d => d.id).join(", ")}`);
  }
  return verifyDef(Tracks, def, opts);
}

// THE EDITOR MODULES, into an existing VM context: the registry's boot half
// (hash32, TrackThemes, CustomTracks over a stub store) and the LAZY_EDITOR
// bundle (TrackCodec for a share code), so a custom circuit — a design that was
// never a script tag — can be built by this same guard. `--custom` below and
// tests/unit/track-themes-build.test.mjs share it.
function customContext(Tracks) {
  const ctx = Tracks._vmContext;
  if (ctx.CustomTracks) return ctx;
  const data = {};
  ctx.GameStore = { store: {
    get: (k, d) => (k in data ? JSON.parse(JSON.stringify(data[k])) : d), set: (k, v) => { data[k] = v; },
    write: (k, v) => { data[k] = v; return { ok: true, durable: true }; }, rawDel: (k) => { delete data[k]; },
  } };
  for (const g of ["TextEncoder", "TextDecoder", "CompressionStream", "DecompressionStream", "Response", "Uint8Array", "Map", "Set"])
    if (typeof globalThis[g] !== "undefined") ctx[g] = globalThis[g];
  // The editor's PURE core only: the screen pair (canvas.js, designer.js) binds
  // Dom at eval and needs a page; this is the headless gate, so it stays out.
  const files = ["js/core/hash32.js", "js/editor/track-themes.js", "js/editor/props.js", "js/editor/custom-tracks.js"]
    .concat((MANIFEST.LAZY_EDITOR || []).filter((f) => !/\/(canvas|designer)\.js$/.test(f)));
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var");
    vm.runInContext(src, ctx, { filename: path.join(ROOT, f) });
  }
  return ctx;
}

/** A design (the stored record, or a decoded share code) → the LIST-shaped def. */
function customDef(Tracks, design) {
  const ctx = customContext(Tracks);
  const it = ctx.CustomTracks.sanitize(design);
  if (!it) throw new Error("custom design rejected by CustomTracks.sanitize (geometry)");
  return ctx.TrackDef.fromRaw(ctx.CustomTracks.toRaw(it));
}

/** The guard proper, on a LIST-shaped def (shipped or custom). Throws on any failure. */
function verifyDef(Tracks, def, opts) {
  opts = opts || {};
  const id = def.id;

  // Run the full build — exercises buildRoad, buildTerrain, buildProps, buildGate
  // via the GLX stub.  Any throw here means the game strands on the menu.
  const track = Tracks.build(def);
  const diagnostics = track.modelDiagnostics;
  if (diagnostics) {
    const hard = diagnostics.invalid.filter(d => d.required)
      .concat(diagnostics.unsafe.filter(d => d.required))
      .concat(diagnostics.suppressed.filter(d => d.required));
    if (hard.length) throw new Error(`required model diagnostics: ${JSON.stringify(hard)}`);
  }

  // A mesh that fails validateGeometry is not an exception — Tracks.build's
  // safe() logs a console.warn (which this harness swallows) and substitutes an
  // EMPTY buffer, so the build "succeeds" while the circuit ships with nothing
  // in it. Silverstone shipped that way for three days across five commits,
  // reported OK by this very tool, because one NaN vertex from a tree at node
  // -1 poisoned all 783 066 of its prop vertices. Read the diagnostics.
  const geo = track.geometryDiagnostics || [];
  const rejected = geo.filter((g) => !g.ok);
  if (rejected.length)
    throw new Error(`mesh rejected by validateGeometry — SHIPS EMPTY: ` +
      rejected.map((g) => `${g.name} (${g.reason})`).join(", "));

  const road    = track.meshes.road    ? track.meshes.road.verts    : 0;
  const terrain = track.meshes.terrain ? track.meshes.terrain.verts : 0;
  const propMesh = track.meshes.props  ? track.meshes.props.verts   : 0;
  const bayMesh  = track.meshes.bays   ? track.meshes.bays.verts    : 0;
  const props   = propMesh + bayMesh;
  let inst = 0;
  if (track.meshes.propBatches) {
    for (let i = 0; i < track.meshes.propBatches.length; i++) {
      inst += track.meshes.propBatches[i].instances || 0;
    }
  }
  const total   = road + terrain + props;

  // Belt and braces: every circuit dresses itself, so zero props means the
  // scenery pass produced nothing even if validation passed.
  if (propMesh === 0) throw new Error("props mesh is EMPTY — the circuit has no scenery");

  // Fleet prop-vert budget. iOS starts jetting the page near ~100 MB of
  // interleaved GPU buffer (~44 B/vert at the real interleave, so ~2.2 M
  // verts); the old tripwire capped only Vegas at 1.85 M, and instancing has
  // since taken Vegas to ~370 k while the real hogs went uncapped. Measured
  // 2026-09-01 (props verts, instancing on): mexico 991 k, miami 794 k,
  // jacarepagua 775 k, albert_park 570 k, catalunya 542 k, watkins_glen 496 k;
  // the fleet median is ~340 k. The cap is one number, ~10 % over the largest,
  // so a circuit that balloons toward the jetsam line fails here in 2 s rather
  // than on a phone. Raise it in a commit that says which circuit and why.
  const PROP_VERT_CAP = 1100000;
  if (props > PROP_VERT_CAP) {
    throw new Error(`${id} props ${props} verts exceed the fleet cap ${PROP_VERT_CAP}`);
  }

  const folds = roadGeoChecks(id, track);

  // Single-node centreline kinks (node radius < half-width): pinned per shipped circuit, lower-only
  // (tests/data/centreline-kinks.json, tools/track/centreline-kinks.cjs). Custom designs are not pinned.
  if (Tracks.LIST.some((t) => t.id === id)) {
    const kinks = kinkNodes(track).length;
    const pinned = (JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/centreline-kinks.json"), "utf8")).counts || {})[id] || 0;
    if (kinks > pinned) throw new Error(`centreline has ${kinks} node(s) tighter than the half-width (pinned ${pinned}): ` +
      "`node tools/track/centreline-kinks.cjs " + id + "` lists them; add a control point at the corner entry (#2209)");
  }

  // Circuit DATA checks the build itself never trips on (2026-11-10: a
  // centreline crossing itself at grade, duplicated / out-of-order turns, an
  // apex at frac 1.7 and a lengthKm 20 % off the built lap all reported OK).
  if (Tracks.LIST.some((t) => t.id === id) && !def.custom) defChecks(Tracks, def);

  console.log(`OK ${id}: props ${props} verts (road ${road}, terrain ${terrain})` +
    (inst ? ` — ${inst} instanced` : "") + ` — ${total} total`);
  if (folds) console.log(folds);
  // The centreline itself (TrackSpline.surfaceFolds), independent of buildRoad's fold
  // clamp: a tight min radius or fold nodes here is circuit DATA (add control points)
  // even when the clamped mesh looks fine. Informational — never changes the exit code.
  const cl = geo.find((g) => g.name === "centreline");
  if (cl) console.log(`  centreline: min node radius ${cl.minNodeRadius} m at node ${cl.minNodeRadiusNode} (hw ${cl.minNodeRadiusHw} m), ` +
    `surface folds ${cl.foldCount}` + (cl.foldCount ? ` (nodes ${cl.foldNodes.join(",")}${cl.foldCount > cl.foldNodes.length ? ",…" : ""})` : ""));
  if (!opts.quiet) reportDiagnostics(diagnostics, Tracks._vmConsole || []);
  return { id, road, terrain, props, inst, total, folds, centreline: cl || null, diagnostics, track };
}

// lengthKm is the HUD / picker figure; it must describe the lap the engine
// builds. Measured 2026-11-10 over all 52 circuits: the built centreline runs
// -2.83 % (indianapolis) to +0.51 % (mugello) of lengthKm, median ~-0.6 %. 4 %
// passes the whole fleet honestly and still catches a mistyped length.
function lengthTol() { return 0.04; }   // a function, not a const: main() runs above this line
function verifyBaseline() {
  return JSON.parse(fs.readFileSync(path.join(__dirname, "verify-track-baseline.json"), "utf8"));
}

/** Throws on the first failing data check for a shipped def: `turns` (unique,
 *  strictly increasing, every fraction in [0,1]), `lengthKm` against the built
 *  centreline, and the editor's road rules (TrackValidate.judge — a crossing at
 *  grade, an overlap, a fold, …) with verify-track-baseline.json's shrink-only
 *  per-circuit exceptions. */
function defChecks(Tracks, def, baseline) {
  const id = def.id;
  const turns = def.turns;
  if (turns != null) {
    if (!Array.isArray(turns)) throw new Error(`turns must be an array of lap fractions, got ${typeof turns}`);
    turns.forEach((f, i) => {
      if (typeof f !== "number" || !(f >= 0 && f <= 1)) throw new Error(`turns[${i}] = ${f} is not a lap fraction in [0,1]`);
      if (i && f === turns[i - 1]) throw new Error(`turns[${i}] = ${f} duplicates turns[${i - 1}]`);
      if (i && f < turns[i - 1]) throw new Error(`turns[${i}] = ${f} is before turns[${i - 1}] = ${turns[i - 1]} — turns run in lap order`);
    });
  }
  const lengthKm = def.lengthKm;
  if (!Number.isFinite(lengthKm) || lengthKm <= 0) {
    throw new Error(`${id}: lengthKm must be a positive finite number`);
  }
  const tr = Tracks.buildCenterline(def);
  const builtKm = tr.total / 1000, off = builtKm / lengthKm - 1;
  if (!(Math.abs(off) <= lengthTol()))
    throw new Error(`lengthKm ${lengthKm} is ${(off * 100).toFixed(1)} % off the built centreline ${builtKm.toFixed(3)} km (tolerance ${lengthTol() * 100} %)`);
  const V = customContext(Tracks).TrackValidate;
  const reds = V.judge(tr, def).issues.filter((i) => i.level === "red");
  const allowed = new Set(((baseline || verifyBaseline()).judgeReds || {})[id] || []);
  const bad = reds.filter((i) => !allowed.has(i.code));
  if (bad.length) throw new Error(`road rules (TrackValidate.judge) read RED: ` +
    bad.map((i) => `${i.code} — ${i.msg}` + (i.s != null ? ` at ${Math.round(i.s)} m` : "")).join("; "));
  const stale = [...allowed].filter((c) => !reds.some((i) => i.code === c));
  if (stale.length) throw new Error(`verify-track-baseline.json lists ${id}: ${stale.join(", ")} but it no longer reads RED — drop it (shrink-only)`);
}

// Circuits whose CENTRELINE kinks tighter than the half-width somewhere (turn
// radius R < hw), so a racing-surface rail runs backwards and the tarmac folds
// over itself. That is circuit data, not mesh.js (docs/notes/SCENERY-QA-PLAN.md
// §R3): these WARN; any other circuit that grows a fold FAILS. Remove an id once
// its data is fixed — the check says so.
// Measured 2026-09-24 (19 of 52; SCENERY-QA-PLAN named only the first four);
// 16 fixed the same day by moving path.pts points (start + every turns apex
// held within 2 m, lap within 0.1 %). bahrain's fix (points 2-4 by the pit
// exit) moved the pit-exit merge cue (tests/unit/pit-lane-vm.test.mjs) and was
// reverted. buddh and korea need more than a point
// move: a hairpin of 5-10 m point spacing at the end of a 0.7-1.2 km
// one-segment straight, where the Catmull-Rom tangent overshoots, and every fix
// found shifts a turns apex or the start line past 2 m. One colinear sample
// on the chord into the kink does clear the ones that sit at the END of a
// long straight when the apex budget holds: fuji's only fold (40 m before
// 300R; apexes within 0.3 m, lap within 0.02 %, float-audit still clean),
// buddh's at 0.119 and 0.792 (40 m; the 0.869 fold, opening a 742 m straight,
// does not), and korea's at 0.428 (40 m; the other four do not).
// 2026-10-10 (TE-1): buildRoad's fold clamp now covers the running surface, so
// bahrain/buddh/korea no longer fold in the MESH and the set is empty: any circuit
// that grows a mesh fold FAILS. Their centreline kinks remain circuit DATA — the
// "centreline:" row (min node radius, surface-fold nodes) is what to drive to
// >= 4 m / 0 by adding control points.
function knownTarmacFolds() {   // a function, not a const: main() runs above this line
  return new Set([]);
}

// Road-ribbon geometry checks on track.roadGeo (the 14-column main ribbon, then
// skirts, kerbs and pit hatch). Throws on a hard failure; returns a warning
// string (or "") for the known tarmac-fold circuits.
//  1. DUPLICATE TRIANGLES past the main ribbon (same rounded vertices, same
//     winding — the skirts' back faces are the opposite winding): every local curvature peak used
//     to lay its own kerb ribbon, stacking up to 9 bit-identical copies (55 % of
//     all kerb triangles). buildKerbs now lays each covered quad once.
//  2. TARMAC FOLDS: a rail in columns 2..11 whose step P(k+1)-P(k) has a
//     non-positive component along the tangent t_k runs backwards.
function roadGeoChecks(id, track) {
  const KNOWN_TARMAC_FOLDS = knownTarmacFolds();
  const g = track.roadGeo;
  if (!g || !g.pos || !g.idx) return "";
  const P = g.pos._data || g.pos, I = g.idx._data || g.idx, n = track.n, V = 14;
  const key = (v) => Math.round(P[v * 3] * 200) + "," + Math.round(P[v * 3 + 1] * 200) + "," + Math.round(P[v * 3 + 2] * 200);
  const seen = new Set();
  let dups = 0, firstDup = -1;
  for (let ti = n * (V - 1) * 2; ti < I.length / 3; ti++) {
    const a = key(I[ti * 3]), b = key(I[ti * 3 + 1]), c = key(I[ti * 3 + 2]);
    if (a === b || b === c || a === c) continue;                  // zero-area: harmless
    // cyclic order kept: the skirts are deliberately two-sided (a,b,c + a,c,b)
    const ks = a < b && a < c ? a + "|" + b + "|" + c : b < c ? b + "|" + c + "|" + a : c + "|" + a + "|" + b;
    if (seen.has(ks)) { if (!dups++) firstDup = ti; } else seen.add(ks);
  }
  if (dups) throw new Error(`roadGeo has ${dups} duplicate kerb/skirt/hatch triangles (first at tri ${firstDup}) — ` +
    "a kerb quad laid twice (see buildKerbs in js/track/core/mesh.js)");

  // Position-based ribbon checks the index checks cannot make (width, skirt depth, continuity; #1943).
  const posFail = checkRoadPositions(track);
  if (posFail.length) throw new Error(`roadGeo position check: ${posFail.join("; ")}`);

  const { px, pz, tx, tz } = track;
  const runs = [];
  for (let k = 0; k < n; k++) {
    const k1 = (k + 1) % n;
    let bad = false;
    for (let v = 2; v <= 11 && !bad; v++) {
      const i0 = (k * V + v) * 3, i1 = (k1 * V + v) * 3;
      if ((P[i1] - P[i0]) * tx[k] + (P[i1 + 2] - P[i0 + 2]) * tz[k] <= 0) bad = true;
    }
    if (!bad) continue;
    const last = runs[runs.length - 1];
    if (last && last.k1 === k - 1) { last.k1 = k; continue; }
    runs.push({ k0: k, k1: k });
  }
  if (!runs.length) {
    return KNOWN_TARMAC_FOLDS.has(id) ? `  note: ${id} has no tarmac fold any more — drop it from KNOWN_TARMAC_FOLDS` : "";
  }
  const turnDeg = (k) => {   // heading change across node k, from the centreline chords either side
    const a = (k - 1 + n) % n, b = (k + 1) % n;
    const h0 = Math.atan2(pz[k] - pz[a], px[k] - px[a]), h1 = Math.atan2(pz[b] - pz[k], px[b] - px[k]);
    let d = Math.abs(h1 - h0); if (d > Math.PI) d = 2 * Math.PI - d;
    return d * 180 / Math.PI;
  };
  const desc = runs.map((r) => {
    let worst = r.k0;
    for (let k = r.k0; k <= r.k1 + 1; k++) if (turnDeg(k % n) > turnDeg(worst % n)) worst = k % n;
    return `frac ${(r.k0 / n).toFixed(3)} (nodes ${r.k0}-${r.k1 + 1}, turn ${turnDeg(worst).toFixed(0)} deg at node ${worst})`;
  }).join("; ");
  const msg = `tarmac fold (centreline kink R < hw, rail in columns 2..11 runs backwards): ${desc}`;
  if (!KNOWN_TARMAC_FOLDS.has(id)) throw new Error(`${msg} — fix the circuit data (SCENERY-QA-PLAN §R3)`);
  return `  WARNING known ${msg}`;
}

// The report behind the OK line. Informational only: a required-model failure
// already threw above, and everything here is what the build logged and moved
// on from — the guard drops are the number that says a circuit is asking for
// props the engine refuses every build (redbull once asked for 295 backdrops it
// never got, invisible under the old console stub).
function reportDiagnostics(diagnostics, consoleLines) {
  if (diagnostics) {
    const d = diagnostics;
    console.log(`  diagnostics: suppressed ${d.suppressed.length}, invalid ${d.invalid.length}, unsafe ${d.unsafe.length}`);
    const drops = d.suppressedCounts || {};
    const kinds = Object.keys(drops).sort();
    if (kinds.length)
      console.log(`  guard drops: ${kinds.map((k) => `${k}=${drops[k]}`).join(" ")}`);
  }
  const uniq = [...new Set(consoleLines)];
  if (uniq.length) {
    console.log(`  warnings (${consoleLines.length}, ${uniq.length} unique):`);
    for (const line of uniq) console.log(`    ${line}`);
  }
}

// Reusable VM harness — consumed by tests (scenery-api-contract, foundation).
module.exports = { buildContext, loadTrackIds, verifyTrack, verifyDef, defChecks, customContext, customDef, LENGTH_TOL: lengthTol() };
