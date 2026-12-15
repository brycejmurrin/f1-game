// track-build-vm.cjs — run the REAL Apex 26 track build headless, in a Node VM.
// @doc The shared "run the REAL track build headless in a Node VM" harness the audits and VM tests load the engine through.
// @skill agent-view
//
// Extracted from float-audit.cjs to be the shared build harness; clip-audit.cjs,
// coplanar-audit.cjs and float-audit.cjs all build through it. The sandbox,
// console stub and runFile are shared with verify-track.cjs (vm-sandbox.cjs).
// It reuses the verify-track.cjs trick — load
// every engine source into a sandbox with GLX stubbed — but KEEPS the vertex
// buffers, and wraps every TrackGeom emitter so each primitive is recorded with
// its bounds, material, emission order and vertex range.
//
// No browser, no GPU, ~2 s per circuit.

"use strict";

const path = require("path");
const vm = require("vm");
const { consoleStub, trackSandbox, makeRunFile, ASSETS_DEFAULT, installAssets, trackLoadPlan } = require("./vm-sandbox.cjs");

const ROOT = path.resolve(__dirname, "../..");

// Engine load order comes from tools/manifest.cjs (TRACK_VM) — the same source
// of truth the load-order test asserts index.html against, so a file added to
// the engine cannot silently go missing here. "@circuits" expands to every
// circuit definition. LAZY_TRACK_BUILD (models/themes/kits/nature/…/build-props)
// stays on TRACK_VM even though the page loads it via ensureScenery — a harness
// that built from FULL alone would miss the toolkit (hunt-2 T5). `build-props.js`
// and `tracks.js` run AFTER the emitter wrappers below: both destructure
// TrackGeom at load time, and the wrappers must already be installed (otherwise
// RAW / guarded add* bind the unwrapped originals and audits see ~0 prop
// primitives).
// The list itself is vm-sandbox.cjs trackLoadPlan(…, { order: "wrapped" }): engine files up to `split`, then
// the circuits, their scenery, build-props.js and tracks.js.
const MANIFEST = require("../manifest.cjs");
const LOAD = trackLoadPlan(MANIFEST, { order: "wrapped" });

// Emitters that name a primitive but never the model that wanted one. The
// reporters walk outward past these to the first frame that names a real
// builder. `seat.*` and the LandmarkKit box/prism/cylinder adapters are here
// for the same reason the raw emitters are: they are generic plumbing, so a
// stack that stops at one of them attributes a defect to nothing.
const RAW_FRAME =
  /^(addBox|addCyl|addCone|addFrustum|addPrism|addPyramid|addMountain|addTube|addSphere|emit|box|prism|cylinder|seat\.[a-z]+)\b/;

// Options beyond the audits' own (stackFor, assets, compact) let tools/track/verify-track.cjs build through this
// same function (#7935 m5 row 14 PR 3) with ITS choices passed explicitly; every default below is this harness's
// own and unchanged: `root`/`manifest` (another checkout and its load list), `order` ("wrapped"), `glx` (a GLX stub
// in place of the capturing one; liveBufs then stays empty), `keep` (console.warn/error sink), `absFilename`
// (false) and `instrument` (true: wrap the TrackGeom emitters and record `prims`).
function buildContext(opts) {
  opts = opts || {};
  const stackFor = opts.stackFor || null;
  const root = opts.root || ROOT;
  const load = opts.manifest || opts.order
    ? trackLoadPlan(opts.manifest || MANIFEST, { order: opts.order || "wrapped" }) : LOAD;
  const instrument = opts.instrument !== false;
  // Buffers that actually reached a GPU mesh. TrackModels.modelGroup stages an
  // emission into a scratch buffer and can REJECT it afterwards (vertex budget,
  // invalid geometry), but the emitter wrappers below have already recorded its
  // primitives. Without reconciling against this set an audit can report defects
  // in geometry that never ships.
  const liveBufs = new Set();
  const capture = (buf) => {
    const verts = buf && buf.pos ? buf.pos.length / 3 : 0;
    const rec = { verts, pos: buf && buf.pos ? buf.pos : [],
                  nrm: buf && buf.nrm ? buf.nrm : null,
                  idx: buf && buf.idx ? buf.idx : null };
    if (buf) liveBufs.add(buf);
    return { verts, idxCount: buf && buf.idx ? buf.idx.length : 0, __cap: rec };
  };
  const GLX = opts.glx || {
    createMesh: capture,
    createChunkedMesh: (buf) => capture(buf),
  };

  const sandbox = trackSandbox(GLX, consoleStub(opts.keep));
  // The baked asset pack, as a browser build has it. Without `Assets`,
  // bakedModel() returns false at its first line and every audit on this
  // harness was blind to all 36 models; `assets: false` restores that.
  installAssets(sandbox, opts.assets === undefined ? ASSETS_DEFAULT.trackBuildVm : opts.assets !== false);
  // The CLI spends much of a sweep reading globals through the context proxy.
  // A native global avoids those interceptors and still sees later stub swaps.
  // Keep the original wrapper for library callers and older Node versions.
  const native = opts.nativeGlobal && vm.constants?.DONT_CONTEXTIFY;
  const ctx = vm.createContext(native || sandbox);
  if (native) {
    Object.assign(ctx, sandbox);
    ctx.window = ctx;
  }

  const runFile = makeRunFile(ctx, root, { absFilename: !!opts.absFilename });

  for (const f of load.files.slice(0, load.split)) runFile(f);

  // Instrument the geometry emitters. Emitters called from INSIDE
  // js/track/core/geom.js (addCyl -> emit) use module-scope references and are
  // untouched, so nothing is double-counted.
  const prims = [];
  let q = 0;                      // monotonic emission sequence
  const TG = instrument ? ctx.TrackGeom : {};
  for (const name of Object.keys(TG)) {
    if (typeof TG[name] !== "function") continue;
    const orig = TG[name];
    TG[name] = function (out) {
      if (!out || !out.pos || typeof out.pos.length !== "number")
        return orig.apply(this, arguments);
      const start = out.pos.length;
      const r = orig.apply(this, arguments);
      const end = out.pos.length;
      if (end > start) {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity,
            minZ = Infinity, maxZ = -Infinity;
        const pos = out.pos._data || out.pos;
        for (let i = start; i < end; i += 3) {
          const x = pos[i], y = pos[i + 1], z = pos[i + 2];
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
          if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
        }
        // `q` is the model-identity proxy: primitives emitted back-to-back are
        // one assembly (a bush's lobes, a tree's canopy tiers, a building's
        // sections, one along() step's members). Cheaper and more reliable than
        // call-site tagging, which cannot tell two adjacent treelines apart.
        // `buf` + [s,e) let a narrowphase read the primitive's REAL vertices
        // rather than re-deriving a shape from constructor arguments.
        const rec = { name, minX, maxX, minY, maxY, minZ, maxZ,
                      mat: out._mat || 0, q: q++, s: start, e: end, buf: out };
        if (stackFor) {
          const key = `${minX.toFixed(1)}|${minY.toFixed(1)}|${minZ.toFixed(1)}`;
          if (stackFor.has(key)) {
            // Keep a DEEP slice — tracks.js wraps every emitter in a culling
            // shim, so the innermost frames are always that shim.
            const st = new Error().stack.split("\n").slice(2, 14)
              .map((l) => l.trim().replace(/^at\s+/, ""))
              .filter((l) => !/track\/geom\.js/.test(l));
            rec.stack = st.slice(0, 6).join("  <-  ");
          }
        }
        prims.push(rec);
      }
      return r;
    };
  }
  if (instrument) ctx.__prims = prims;
  // The tail of the "wrapped" plan (vm-sandbox trackLoadPlan): circuits in
  // CIRCUITS order (not readdir: GENERATED meta.js would push picker stubs
  // alongside the full authored defs), then LAZY_SCENERY (without it every
  // circuit builds bare and every baseline quietly drops its props; order is
  // free, tracks.js reads window.TrackScenery at BUILD time), build-props.js,
  // tracks.js.
  for (const f of load.files.slice(load.split)) runFile(f);

  if (!ctx.Tracks || !ctx.Tracks.LIST) throw new Error("Tracks.LIST missing");
  // EVERY `prims` record's [s,e) indexes the RAW props emission buffer, and the
  // build's vertex compaction (TrackHiddenFaces.compact, after the hidden-face
  // strip) would shift those ranges under the audits. So this harness builds
  // UNCOMPACTED unless a caller asks (`compact: true`); the triangles drawn are
  // identical either way — only unreferenced vertices differ.
  ctx.Tracks.setCompactProps(opts.compact === true);
  return {
    Tracks: ctx.Tracks, TrackSurface: ctx.TrackSurface, TrackGeom: ctx.TrackGeom,
    TrackPit: ctx.TrackPit, GarageScene: ctx.GarageScene,
    TrackMesh: ctx.TrackMesh,
    // The VM's global object, for a test that must define what the engine
    // reads at CALL time (TrackPit.row reads `Teams`, absent here by default).
    sandbox: ctx,
    prims, liveBufs,
    // Emission-order marker, so a caller reusing one context across circuits can
    // slice out just the primitives a given build produced.
    mark: () => prims.length,
    // Release everything from index `from` onward — call once a circuit's own
    // primitives have been sliced out and consumed (shipped(), analyse(), …),
    // before moving on to the next.
    //
    // Every `prims` record carries `buf: out`, a reference to the FULL mesh
    // buffer that primitive's emitter wrote into (see the TG wrapper below) —
    // not a copy of its own slice. So as long as ANY primitive record from a
    // circuit survives in this array, its entire road/terrain/props/glass/
    // water buffer stays reachable, in full, forever. A caller that shares one
    // context across all 40 circuits (deliberately — a fresh context per
    // circuit made --all 24x more expensive) was accumulating every circuit's
    // full geometry simultaneously with nothing left to reclaim it.
    //
    // Measured (tools/*, all 40 circuits, forced GC between builds): 4157 MB
    // retained without this call, 97 MB with it. `captures` — a second,
    // write-only accumulator doing the same thing at the MESH level instead of
    // the primitive level — was removed above for the same reason; it never
    // added distinct bytes (same buffer objects, reached a second way) but
    // masked this one, because deleting either alone left the other holding
    // every buffer alive on its own.
    trim: (from) => { prims.length = from; liveBufs.clear(); },
    // RELEASE A FINISHED BUILD'S RENDER GEOMETRY. The companion to trim():
    // trim() drops the primitive records, this drops the finished GEOMETRY —
    // which trim() cannot reach, because it hangs off the returned track, not
    // off this context.
    //
    // A track carries its own upload buffers (`propsGeo`, `roadGeo`,
    // `terrainGeo`, `glassGeo`, `waterGeo`) plus, in this harness, a `__cap`
    // record per mesh holding the emitter's full pos/nrm/idx (capture(),
    // above). Monza's propsGeo alone is 7.82 M slots, and a track measures
    // ~96 MB all told, so a suite that keeps one build per circuit to avoid
    // rebuilding keeps every circuit's whole geometry with it: 52 cached
    // builds peaked at 6173 MB in tests/unit/pit-complex.test.mjs, half again
    // over the 4088 MB that has already OOM-killed an audit child on CI.
    // Dropped instead, the same 52 builds peak at 611 MB.
    //
    // Drop the render-only light occluder index and empty ARRAY-valued own
    // properties in the geometry and mesh captures, so `track.propsGeo.uv
    // === undefined`, `track.meshes.pitSigns === null` and a mesh's `verts`
    // still read true, and `track.graph`, `track.pit`, `track.surface` and the
    // centreline are untouched. So call it once nothing will read that build's
    // BUFFERS or query light occlusion.
    release: (track) => {
      const empty = (obj) => {
        if (!obj || typeof obj !== "object") return;
        for (const k of Object.keys(obj)) {
          const v = obj[k];
          if (Array.isArray(v)) obj[k] = [];
          else if (v && ArrayBuffer.isView(v)) obj[k] = new v.constructor(0);
        }
      };
      if (!track || typeof track !== "object") return track;
      for (const k of Object.keys(track)) if (/Geo$/.test(k)) empty(track[k]);
      const meshes = track.meshes || {};
      for (const k of Object.keys(meshes)) if (meshes[k] && meshes[k].__cap) empty(meshes[k].__cap);
      delete track._lightOccluders;
      return track;
    },
  };
}

// Drop primitives whose buffer never reached a captured mesh — see liveBufs.
//
// modelGroup stages an emission into a scratch buffer and copies it into the
// real one, so its primitives are recorded against the STAGE, which is never a
// live mesh. Filtering on liveBufs alone therefore threw away every
// modelGroup-built model — on Zandvoort that hid the start/finish gantry from
// the audit entirely. TrackModels.appendBuffer now records each copy on
// `target.__blocks`, so a staged prim can be remapped onto the buffer that
// actually shipped and keeps its real vertex range.
function shipped(prims, liveBufs) {
  if (!liveBufs || !liveBufs.size) return prims;
  const remap = new Map();               // stage buffer -> {buf, base}
  for (const buf of liveBufs) {
    if (!buf || !buf.__blocks) continue;
    for (const b of buf.__blocks) remap.set(b.from, { buf, base: b.base * 3 });
  }
  const out = [];
  for (const p of prims) {
    if (liveBufs.has(p.buf)) { out.push(p); continue; }
    const r = remap.get(p.buf);
    if (r) out.push(Object.assign({}, p, { buf: r.buf, s: p.s + r.base, e: p.e + r.base }));
  }
  return out;
}

// Resolve a captured stack to the call sites that actually name a builder.
// Two frames, not one: the species helper (tree/pine/…) is never the useful
// answer alone — what matters is who ASKED for a tree there.
function siteOf(stack) {
  const fr = (stack || "?").split("  <-  ").filter((f) => !RAW_FRAME.test(f));
  return (fr.length ? fr.slice(0, 2) : ["?"]).join(" < ")
    .replace(/Object\./g, "").replace(/ \(.*?\)/g, "");
}

// Position key used to match a primitive across the two deterministic passes.
const primKey = (p) =>
  `${p.minX.toFixed(1)}|${p.minY.toFixed(1)}|${p.minZ.toFixed(1)}`;

module.exports = { buildContext, shipped, siteOf, primKey, ROOT, RAW_FRAME };
