/* Apex 26 — atomic and intentional scenery model helpers.
   Pure IIFE global; loaded before tracks.js. */
const TrackModels = (function () {
  "use strict";

  const __M = Math, __isFinite = Number.isFinite, __isInteger = Number.isInteger;

  // The geometry-buffer toolkit lives in scenery/geo-buffers.js. These names stay
  // so the catalogue below and TrackModels' export list are unchanged (#7927 m3a).
  function scratch(verts) { return TrackGeoBuffers.scratch(verts); }
  function lightRecords(est) { return TrackGeoBuffers.lightRecords(est); }
  function lightMesh(records, mesh, transform) { return TrackGeoBuffers.lightMesh(records, mesh, transform); }
  function lightPrimitive(records, out, kind, args, from) { return TrackGeoBuffers.lightPrimitive(records, out, kind, args, from); }
  function sealGeometry(geo) { return TrackGeoBuffers.sealGeometry(geo); }
  function validateGeometry(geo) { return TrackGeoBuffers.validateGeometry(geo); }
  function emptyBuffer() { return TrackGeoBuffers.emptyBuffer(); }
  function finiteArray(v, length) { return TrackGeoBuffers.finiteArray(v, length); }
  function validSize(v) { return TrackGeoBuffers.validSize(v); }
  function boundsEscape(stage, bounds) { return TrackGeoBuffers.boundsEscape(stage, bounds); }
  function emittedBox(stage, bounds) { return TrackGeoBuffers.emittedBox(stage, bounds); }
  function appendBuffer(target, source, id) { return TrackGeoBuffers.appendBuffer(target, source, id); }

  // A missing ctx.inPit means the chord is clear of the pit. Named so the
  // silent `() => false` default is a predicate, not an accident (#7668 row 8).
  function pitClear() { return false; }

  // One decoder for an overhead clearance. Callers keep their own defaults
  // (#7668 row 11; 5 vs 5.5 is recorded, not unified):
  //   "number" (overheadSpan): Number(spec.clearance), no fill-in. Unset is NaN
  //     and fails. minimum is spec.minimumClearance, else opts.minimum, else
  //     4.8 (TrackSceneryData.CLEARANCE_MIN). The floor is spelled here: models.js
  //     loads in harnesses that never load the data table.
  //   "undefined" (circuit-kit pedestrianBridge): only `clearance === undefined`
  //     takes opts.fallback (CLEARANCE_DEFAULT, 5.5). 0 and null do not.
  //   "falsy" (build-props leg height and region box): spec.clearance || fallback
  //     (CLEARANCE_BOX, 5). A falsy clearance never emits: overheadSpan rejects it.
  function normaliseOverhead(spec, opts) {
    spec = spec || {};
    const o = opts || {};
    const mode = o.mode || "number";
    const floor = 4.8;
    let clearance, minimum;
    if (mode === "undefined") {
      clearance = spec.clearance === undefined ? o.fallback : spec.clearance;
      minimum = o.minimum != null ? o.minimum : floor;
    } else if (mode === "falsy") {
      clearance = spec.clearance || o.fallback;
      minimum = o.minimum != null ? o.minimum : floor;
    } else {
      clearance = Number(spec.clearance);
      minimum = spec.minimumClearance != null ? Number(spec.minimumClearance)
        : (o.minimum != null ? Number(o.minimum) : floor);
    }
    return { clearance, minimum, ok: Number.isFinite(clearance) && clearance >= minimum };
  }

  function create(ctx) {
    Log.info("track", "models create");
    ctx = ctx || {};
    const out = ctx.out || emptyBuffer();
    const water = ctx.water || emptyBuffer();
    const diagnostics = ctx.diagnostics || {
      emitted: [], suppressed: [], invalid: [], unsafe: [],
    };
    const emitBox = ctx.emitBox || (() => false);
    const preflight = ctx.preflight || (() => true);

    const box = (buffer, center, size, color, basis) => {
      if (!finiteArray(center, 3) || !validSize(size)) return false;
      emitBox(buffer, center, size, color || [1, 1, 1], basis);
      return true;
    };

    function modelGroup(id, bounds, emit, options) {
      const required = !!(options && options.required);
      const kind = options && options.kind || "model";
      // trial: caller is probing sites (SceneryVenue search). A reject must not
      // pin a suppressed id — foundation specs list every suppressed model.
      const trial = !!(options && options.trial);
      if (!id || !bounds || !finiteArray(bounds.center, 3) || !validSize(bounds.size)) {
        diagnostics.invalid.push({ id: id || "(unnamed)", required, reason: "invalid bounds" });
        return false;
      }
      // preflight answers true (clear), false (on the road) or "pit": inside
      // the pit complex the engine now builds. A model the complex supersedes
      // is recorded as such and never counts as a required failure — the
      // circuit's hand-placed pit block is exactly what the complex replaces.
      const verdict = preflight(Object.assign({ id }, bounds));
      if (verdict !== true) {
        if (!trial) {
          const pit = verdict === "pit";
          diagnostics.suppressed.push({ id, required: pit ? false : required, reason: pit ? "superseded by the pit complex" : "footprint rejected" });
        }
        return false;
      }
      const stage = emptyBuffer();
      try {
        const result = emit(stage);
        if (result === false || !stage.pos.length || stage.pos.some((v) => !__isFinite(v)) ||
            stage.nrm.some((v) => !__isFinite(v)) ||
            stage.idx.some((v) => !__isInteger(v) || v < 0 || v >= stage.pos.length / 3)) {
          diagnostics.invalid.push({ id, required, reason: "invalid or empty emission" });
          return false;
        }
      } catch (error) {
        diagnostics.invalid.push({ id, required, reason: error && error.message || String(error) });
        return false;
      }
      const vertices = stage.pos.length / 3;
      if (options && Object.prototype.hasOwnProperty.call(options, "maxVertices")) {
        const maximum = options.maxVertices;
        if (typeof maximum !== "number" || !Number.isFinite(maximum) || maximum < 0) {
          diagnostics.invalid.push({
            id, required, reason: "invalid vertex budget", maximum, kind,
          });
          return false;
        }
        if (vertices > maximum) {
          diagnostics.invalid.push({
            id, required, reason: "vertex budget exceeded", vertices, maximum, kind,
          });
          return false;
        }
      }
      // THE DECLARED BOUNDS ARE A PROMISE, AND NOTHING CHECKED IT.
      // preflight() above tested `bounds` — the box the author DECLARED — and
      // never looked again, so a group may pass the footprint guard and then
      // emit its primitives somewhere else entirely. Measured on
      // `cota-amphitheater`: it declares its centre 8 m off the anchor
      // (`vadd(vadd(a.c, a.r, 8), a.u, 13)`) and emits its stage deck AT the
      // anchor, so ~55 x 28 m of geometry lands where the tested box never was
      // — 4.79 m over the racing line, with the guard reporting success. That
      // is what tests/specs/props-over-road.spec.js has been failing on for
      // COTA and Indianapolis.
      //
      // Declared-box mismatch is still reported (vertical apron slack is
      // common and harmless). The ROAD test now runs on the emitted box:
      // COTA's amphitheater declared 8 m further out than it built, passed
      // preflight, and put 4.79 m of stage over the racing line. Lateral-only
      // — rejBox is an XZ footprint, so a taller-than-declared apron does not
      // fail 40 circuits.
      const escaped = boundsEscape(stage, bounds);
      if (escaped) {
        (diagnostics.escaped || (diagnostics.escaped = []))
          .push(Object.assign({ id, required, kind, vertices }, escaped));
      }
      const actual = emittedBox(stage, bounds);
      const emitted = actual ? preflight(Object.assign({ id }, actual)) : true;
      if (emitted !== true) {
        if (!trial) {
          const pit = emitted === "pit";
          diagnostics.suppressed.push({ id, required: pit ? false : required, reason: pit ? "emitted footprint superseded by the pit complex" : "emitted footprint rejected" });
        }
        return false;
      }
      appendBuffer(out, stage, id);
      diagnostics.emitted.push({ id, required, vertices, kind });
      // The emitted box, for a later placer that must yield to it (the
      // pit-straight crowd, build-props.js): modelGroup claims no mass.
      if (actual && ctx.onEmitted) ctx.onEmitted(id, actual);
      return true;
    }

    function overheadSpan(spec) {
      spec = spec || {};
      const id = spec.id || "overhead";
      const norm = normaliseOverhead(spec);
      const clearance = norm.clearance, minimum = norm.minimum;
      if (!norm.ok) {
        diagnostics.unsafe.push({ id, required: !!spec.required, clearance, minimum });
        return false;
      }
      const frame = ctx.frameAt ? ctx.frameAt(spec.frac || 0) : null;
      if (!frame || !finiteArray(frame.c, 3) || !finiteArray(frame.r, 3) ||
          !finiteArray(frame.u, 3) || !finiteArray(frame.t, 3) || !Number.isFinite(frame.hw)) {
        diagnostics.invalid.push({ id, required: !!spec.required, reason: "invalid frame" });
        return false;
      }
      if (ctx.supportClear && !ctx.supportClear(frame, spec)) {
        diagnostics.unsafe.push({ id, required: !!spec.required, reason: "support footprint rejected" });
        return false;
      }
      const thickness = spec.thickness != null ? spec.thickness : 0.9;
      const depth = spec.depth != null ? spec.depth : 1.4;
      const supportGap = spec.supportGap != null ? spec.supportGap : 1.5;
      const span = spec.span != null ? spec.span : frame.hw * 2 + supportGap * 2 + 2;
      const offset = Number.isFinite(spec.offset) ? spec.offset : 0;
      // soffit: a dark plate under the deck (tunnel shade). `clearance` stays
      // truthful: the PLATE's bottom sits at it, the deck is raised by `inset`,
      // and the plate is thicker than the inset so its top is buried in the
      // deck. Span/depth are scaled < 1 so the plate's end faces never meet
      // the deck's (two spans at one frac would share planes).
      const soffitSpec = spec.soffit || (spec.soffitColor ? { color: spec.soffitColor } : null);
      let soffit = null;
      if (soffitSpec) {
        const o = typeof soffitSpec === "object" ? soffitSpec : {};
        let inset = o.inset != null ? Number(o.inset) : 0.05;
        let plate = o.thickness != null ? Number(o.thickness) : 0.2;
        const spanScale = o.spanScale != null ? Number(o.spanScale) : 0.97;
        const depthScale = o.depthScale != null ? Number(o.depthScale) : 0.94;
        // Clamp (never refuse a required bridge) and record why, as `escaped`.
        const clampLog = () => diagnostics.clamped || (diagnostics.clamped = []);
        if (!(inset > 0 && inset < thickness)) {
          const clamped = Math.min(0.05, thickness / 4);
          clampLog().push({ id, required: !!spec.required, reason: "soffit inset must be > 0 and < deck thickness", inset, clampedTo: clamped });
          inset = clamped;
        }
        if (!Number.isFinite(plate)) plate = 0.2;
        if (!(plate > inset && plate < thickness)) {
          const clamped = Math.min(Math.max(plate, inset * 2), (inset + thickness) / 2);
          clampLog().push({ id, required: !!spec.required, reason: "soffit thickness must be > inset and < deck thickness", thickness: plate, clampedTo: clamped });
          plate = clamped;
        }
        soffit = {
          color: o.color || spec.soffitColor || [0.08, 0.08, 0.10],
          inset, thickness: plate,
          spanScale: spanScale > 0 && spanScale < 1 ? spanScale : 0.97,
          depthScale: depthScale > 0 && depthScale < 1 ? depthScale : 0.94,
        };
      }
      const deckUnder = clearance + (soffit ? soffit.inset : 0);
      const lift = deckUnder + thickness / 2;
      const at = (h) => [
        frame.c[0] + frame.r[0] * offset + frame.u[0] * h,
        frame.c[1] + frame.r[1] * offset + frame.u[1] * h,
        frame.c[2] + frame.r[2] * offset + frame.u[2] * h,
      ];
      const stage = emptyBuffer();
      if (!box(stage, at(lift), [span, thickness, depth], spec.color, [frame.r, frame.u, frame.t])) {
        diagnostics.invalid.push({ id, required: !!spec.required, reason: "invalid deck box" });
        return false;
      }
      if (soffit && !box(stage, at(clearance + soffit.thickness / 2),
          [span * soffit.spanScale, soffit.thickness, depth * soffit.depthScale],
          soffit.color, [frame.r, frame.u, frame.t])) {
        diagnostics.invalid.push({ id, required: !!spec.required, reason: "invalid soffit box" });
        return false;
      }
      if (spec.supports !== false && ctx.groundHeight && ctx.groundPoint) {
        const sw = (spec.supportWidth != null ? spec.supportWidth : 0.8) * 0.9;
        const lat = supportGap + sw / 2 + 0.12;
        const under = deckUnder;           // deck underside above the road datum
        for (const side of [-1, 1]) {
          // `side` reaches the surface profile's pit flattening and berm lift
          // (heightAt(k, dist, side)); without it a leg on the pit side was
          // seated 0.05-0.10 m under the surface it stands on (measured across
          // the roster 2026-11-10: never above it, so never floating).
          const foot = ctx.groundPoint(frame.k, side, lat, ctx.groundHeight(frame.k, lat, side));
          if (!finiteArray(foot, 3)) continue;
          // Base-anchored box would be wrong here: box() centres its `c`. Span
          // foot -> deck underside, with 0.3 m of embed at the bottom and a
          // 0.2 m overlap into the deck so the support chain never sees a seam.
          const top = frame.c[1] + under;
          const h = top - foot[1] + 0.5;
          if (!(h > 0.5)) continue;
          box(stage, [foot[0], foot[1] - 0.3 + h / 2, foot[2]],
              [sw, h, spec.depth != null ? spec.depth : 1.4],
              spec.supportColor || spec.color, [frame.r, frame.u, frame.t]);
        }
      }
      // EXTREME props detail: a gantry-sized span (no soffit, a slim deck) shows its truss —
      // top and bottom chords, verticals and alternating diagonals on both faces, a hair
      // proud of the deck — and bolted base plates under its legs. Bridges keep their slab.
      if (propsHi(ctx.track) && !soffit && thickness <= 1.2 && depth <= 2.5 && span <= 60) {
        const bs = [frame.r, frame.u, frame.t], tc = spec.supportColor || spec.color;
        const steel = Array.isArray(tc) ? [tc[0] * 0.85, tc[1] * 0.85, tc[2] * 0.88] : [0.2, 0.2, 0.22];
        const nb = Math.max(4, Math.round(span / 1.8)), bay = span / nb;
        const P = (x, y, f) => {
          const c = at(lift + y);
          return [c[0] + frame.r[0] * x + frame.t[0] * f, c[1] + frame.r[1] * x + frame.t[1] * f, c[2] + frame.r[2] * x + frame.t[2] * f];
        };
        const ht = thickness / 2 - 0.06;
        for (const fs of [-1, 1]) {
          const f = fs * (depth / 2 + 0.05);
          for (const y of [ht, -ht]) box(stage, P(0, y, f), [span, 0.12, 0.10], steel, bs);   // chords
          for (let i = 0; i <= nb; i++) box(stage, P(-span / 2 + i * bay, 0, f), [0.08, thickness - 0.1, 0.08], steel, bs);
          for (let i = 0; i < nb; i++) {
            const x0 = -span / 2 + i * bay, g = (i & 1) ? 1 : -1;
            const a = P(x0, -g * ht, f), b2 = P(x0 + bay, g * ht, f);
            const d = [b2[0] - a[0], b2[1] - a[1], b2[2] - a[2]], L = __M.hypot(d[0], d[1], d[2]);
            if (!(L > 0.05)) continue;
            const ax = [d[0] / L, d[1] / L, d[2] / L], t = frame.t;
            const s1 = [ax[1] * t[2] - ax[2] * t[1], ax[2] * t[0] - ax[0] * t[2], ax[0] * t[1] - ax[1] * t[0]];
            box(stage, [(a[0] + b2[0]) / 2, (a[1] + b2[1]) / 2, (a[2] + b2[2]) / 2], [0.07, L, 0.07], steel, [s1, ax, t]);
          }
        }
        if (spec.supports !== false && ctx.groundHeight && ctx.groundPoint) {
          const sw = (spec.supportWidth != null ? spec.supportWidth : 0.8) * 0.9;
          for (const side of [-1, 1]) {
            const lat = supportGap + sw / 2 + 0.12;
            const foot = ctx.groundPoint(frame.k, side, lat, ctx.groundHeight(frame.k, lat, side));
            if (finiteArray(foot, 3)) box(stage, [foot[0], foot[1] + 0.03, foot[2]], [sw + 0.5, 0.06, depth + 0.5], steel, bs);
          }
        }
      }
      appendBuffer(out, stage, id);
      diagnostics.emitted.push(Object.assign({ id, required: !!spec.required, vertices: stage.pos.length / 3, overhead: true, clearance, frac: spec.frac },
        soffit ? { soffit: true } : null));
      // A start/finish span (`startLights`) is the gantry js/race/start-lights.js
      // hangs the countdown lamps on: registered as one, naming its lamp row —
      // the deck's centre, on the face that looks back down the grid — and
      // preferred over a plain gantry() at the same node.
      if (spec.startLights && ctx.note) {
        ctx.note("gantry", at(lift), [span, thickness, depth],
                 { k: frame.k, side: 0, lamp: at(lift), face: depth / 2 + 0.05, startLights: true });
      }
      return true;
    }

    function waterSurface(spec) {
      spec = spec || {};
      const id = spec.id || "water";
      if (!finiteArray(spec.center, 3) || !validSize(spec.size)) {
        diagnostics.invalid.push({ id, required: !!spec.required, reason: "invalid water dimensions" });
        return false;
      }
      const stage = emptyBuffer();
      if (!box(stage, spec.center, spec.size, spec.color || [0.12, 0.34, 0.48], spec.basis)) return false;
      appendBuffer(water, stage, id);
      diagnostics.emitted.push({ id, required: !!spec.required, vertices: stage.pos.length / 3, water: true });
      return true;
    }

    // T3 drape: sand/apron/car-park grid over the drawn terrain (SCENERY-QA-PLAN
    // §2b). Columns break at ribbon rails; rows ~4 m; sz[1] skirt on the rim.
    // Per-cell footprint guard — one box round a climbing drape suppressed every
    // lower road in the footprint. Falls back to N closed-form boxes when the
    // build has no track frame (unit harness).
    let patchSeq = 0;
    function groundPatch(spec) {
      spec = spec || {};
      if (!validSize(spec.size)) {
        diagnostics.invalid.push({ id: spec.id || "ground-patch", reason: "invalid ground-patch dimensions", size: spec.size });
        return false;
      }
      const track = ctx.track, px = ctx.px, pz = ctx.pz, hw = ctx.hw;
      const material = typeof TrackGeom !== "undefined" &&
        Object.values(TrackGeom.MAT).includes(spec.material) ? spec.material : null;
      if (!track || !px || !pz || !hw || !ctx.groundHeight) {
        // Box path: sample groundHeight along the gap (no world frame).
        const samples = Math.max(2, Math.round(spec.samples || 4));
        const depth = spec.size[0] / samples;
        const posBefore = out.pos.length;
        const mat0 = out._mat;
        if (material !== null) out._mat = material;
        let emitted = 0;
        try { for (let i = 0; i < samples; i++) {
          const dist = (spec.gap || 0) + depth * (i + 0.5);
          const y = ctx.groundHeight(spec.k || 0, dist, spec.side);
          if (!Number.isFinite(y)) continue;
          const center = [dist * (spec.side || 1), y - spec.size[1] / 2, 0];
          if (box(out, center, [depth, spec.size[1], spec.size[2]], spec.color, spec.basis)) emitted++;
        } } finally { out._mat = mat0; }
        if (!emitted) {
          diagnostics.invalid.push({ id: spec.id || "ground-patch", reason: "no finite ground samples" });
          return false;
        }
        diagnostics.emitted.push({ id: spec.id || "ground-patch", vertices: (out.pos.length - posBefore) / 3, groundPatch: true });
        return true;
      }
      const n = ctx.n || track.n || px.length;
      const k = M4.wrapIndex(spec.k || 0, n);
      const side = spec.side || 1, gap = spec.gap || 0, sz = spec.size;
      const col = spec.color || [0.5, 0.5, 0.5];
      const pieces = Math.max(2, Math.round(spec.samples || 4));
      const id = spec.id || ("ground-patch-" + k), required = !!spec.required;
      const emitFace = ctx.emitFace || (typeof TrackGeom !== "undefined" && TrackGeom.emit);
      const normFn = (typeof TrackGeom !== "undefined" && TrackGeom.norm) || ((v) => {
        const L = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / L, v[1] / L, v[2] / L];
      });
      const minSep = (typeof TrackGeom !== "undefined" && TrackGeom.MIN_SEP) || 0.02;
      const UPV = [0, 1, 0];
      const r = [track.rx[k], track.ry[k], track.rz[k]];
      const t = [track.tx[k], track.ty[k], track.tz[k]];
      const u = ctx.upOf ? ctx.upOf(track, k) : UPV;
      // Per-call lift slot so overlapping patches never share a plane.
      const lift = (1 + patchSeq++ % 5) * minSep;
      const midDist = gap + sz[0] / 2;
      const mid = [px[k] + r[0] * side * (hw[k] + midDist),
        ctx.groundHeight(k, midDist, side), pz[k] + r[2] * side * (hw[k] + midDist)];
      const suppress = (em, pit) => (diagnostics.suppressed.push({
        id, required: pit ? false : required,
        reason: (pit ? (em ? "emitted footprint " : "") + "superseded by the pit complex"
          : (em ? "emitted " : "") + "footprint rejected"),
      }), false);
      const reject = (center, size, basis) => {
        const v = preflight({ center, size, basis });
        return v === true ? null : v;
      };
      // Only the pit complex drops a patch whole. A ROAD hit falls through to
      // the per-cell guard below, which keeps the clear cells: the whole-box
      // test (the capsule widened by the patch) dropped 53 of qatar's 620
      // verges, 45 of which never touch the tarmac (#5080).
      const hit = reject(mid, sz, [r, u, t]);
      if (hit === "pit") return suppress(false, true);
      // …but rejBox skips a box whose top is >0.3 m under the road, so a
      // drape cell UNDER an embanked road passed it (montreal-park-lawn-r-10:
      // 30 cells 1.6 m under the hairpin). In a patch the road hit, a cell
      // must also clear the road's footprint height-blind, centre and corners.
      // A patch the road missed keeps the old per-cell test exactly.
      const onRoad = hit === false && ctx.onTrack
        ? (q, c) => ctx.onTrack(c[0], c[2], 0) || q.some((p) => ctx.onTrack(p[0], p[2], 0))
        : () => false;
      const cuts = [gap];
      const rails = ctx.rails || [];
      for (const d of rails) if (d > gap + 0.25 && d < gap + sz[0] - 0.25) cuts.push(d);
      cuts.push(gap + sz[0]);
      while (cuts.length - 1 < pieces) {
        let w = 0;
        for (let i = 1; i < cuts.length; i++) if (cuts[i] - cuts[i - 1] > cuts[w + 1] - cuts[w]) w = i - 1;
        cuts.splice(w + 1, 0, (cuts[w] + cuts[w + 1]) / 2);
      }
      const cols = cuts.length - 1, rows = Math.min(16, Math.max(1, Math.ceil(sz[2] / 4)));
      const top = [], bot = [], at = (i, j) => j * (cols + 1) + i;
      const terrainAt = ctx.terrainY || (() => null);
      for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
        const o = side * (hw[k] + cuts[i]), f = (j / rows - 0.5) * sz[2];
        const x = px[k] + r[0] * o + t[0] * f, z = pz[k] + r[2] * o + t[2] * f;
        const g = terrainAt(x, z), y = (g != null ? g : ctx.groundHeight(k, cuts[i], side)) + lift;
        top.push([x, y, z]); bot.push([x, y - sz[1], z]);
      }
      const cellB = [normFn([r[0], 0, r[2]]), UPV, normFn([t[0], 0, t[2]])];
      const keep = new Uint8Array(cols * rows);
      const quad = (i, j) => [top[at(i, j)], top[at(i + 1, j)], top[at(i + 1, j + 1)], top[at(i, j + 1)]];
      let kept = 0;
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const q = quad(i, j), hi = Math.max(q[0][1], q[1][1], q[2][1], q[3][1]);
        const lo = Math.min(q[0][1], q[1][1], q[2][1], q[3][1]) - sz[1];
        const c = [(q[0][0] + q[2][0]) / 2, (lo + hi) / 2, (q[0][2] + q[2][2]) / 2];
        if (reject(c, [cuts[i + 1] - cuts[i], hi - lo, sz[2] / rows], cellB) === null && !onRoad(q, c)) {
          keep[j * cols + i] = 1; kept++;
        }
      }
      if (!kept) return suppress(true, false);
      if (typeof emitFace !== "function") {
        diagnostics.invalid.push({ id, required, reason: "no emitFace for draped groundPatch" });
        return false;
      }
      const v0 = out.pos.length / 3, mat0 = out._mat, below = [mid[0], mid[1] - 1e4, mid[2]];
      // Existing patches stay colour-only. A supplied known material enables
      // textured terrain overlays without changing the frozen scenery API.
      out._mat = material === null ? 0 : material;
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++)
        if (keep[j * cols + i]) emitFace(out, quad(i, j), col, below);
      const skirt = (a, b, cell) => { if (keep[cell]) emitFace(out, [top[a], top[b], bot[b], bot[a]], col, mid); };
      for (let i = 0; i < cols; i++) skirt(at(i, 0), at(i + 1, 0), i);
      for (let j = 0; j < rows; j++) skirt(at(cols, j), at(cols, j + 1), j * cols + cols - 1);
      for (let i = cols; i > 0; i--) skirt(at(i, rows), at(i - 1, rows), (rows - 1) * cols + i - 1);
      for (let j = rows; j > 0; j--) skirt(at(0, j), at(0, j - 1), (j - 1) * cols);
      out._mat = mat0;
      diagnostics.emitted.push({ id, required, vertices: out.pos.length / 3 - v0, kind: spec.kind || "model", groundPatch: true });
      if (spec.collision && typeof ctx.recordBarrier === "function") {
        const halfFrac = (sz[2] / 2) / (track.total || 1);
        ctx.recordBarrier(k / n - halfFrac, k / n + halfFrac, side, gap);
      }
      return true;
    }

    function groundedSegments(spec) {
      spec = spec || {};
      if (!Array.isArray(spec.points) || spec.points.length < 2 || !ctx.groundHeight) {
        diagnostics.invalid.push({ id: spec.id || "grounded-segments", required: !!spec.required,
          reason: !ctx.groundHeight ? "no groundHeight" : "points missing or fewer than 2" });
        return false;
      }
      const posBefore = out.pos.length;
      const height = spec.height || 1;
      const width = spec.width || 0.25;
      const ground = (k, side, dist) => {
        const y = ctx.groundHeight(k, dist || 0, side);
        if (!Number.isFinite(y)) return null;
        return ctx.groundPoint ? ctx.groundPoint(k, side || 1, dist || 0, y) : [(dist || 0), y, k];
      };
      // One box between two grounded points, extruded up from grade. Densified
      // per pair below, never as one global polyline — see the note there.
      const emitBox = (pa, pb) => {
        const dx = pb[0] - pa[0], dy = pb[1] - pa[1], dz = pb[2] - pa[2];
        const length = Math.hypot(dx, dy, dz) || 0.1;
        const forward = [dx / length, dy / length, dz / length];
        let right = [forward[2], 0, -forward[0]];
        const rl = Math.hypot(right[0], right[2]) || 1;
        right = [right[0] / rl, 0, right[2] / rl];
        const up = [
          forward[1] * right[2] - forward[2] * right[1],
          forward[2] * right[0] - forward[0] * right[2],
          forward[0] * right[1] - forward[1] * right[0],
        ];
        const center = [
          (pa[0] + pb[0]) / 2 + up[0] * height / 2,
          (pa[1] + pb[1]) / 2 + up[1] * height / 2,
          (pa[2] + pb[2]) / 2 + up[2] * height / 2,
        ];
        return box(out, center, [width, height, length], spec.color,
          spec.basis || [right, up, forward]);
      };
      // Densify and extrude EACH caller pair independently — never a single
      // global polyline. The caller's points can be 50-100 m apart in s, and a
      // straight box between two of them chords across the track's curvature,
      // so the terrain-tilted slab bows OVER the racing line (monza banking,
      // catalunya La Caixa, istanbul T8 revetment all read 1.9-4.4 m over the
      // tarmac from exactly this). k is a node index groundPoint() rounds, so
      // interpolating k between a pair's endpoints and re-grounding at each
      // intermediate node walks the real arc; ~10 m sub-chords keep the bow
      // under the 0.2 m props-over-road tolerance on a typical corner radius.
      // Per-PAIR is load-bearing on top of that: a global polyline bridged
      // across any pair that grounded to null — e.g. a wall that wraps the
      // start line — drew one box the full width of the circuit (hungaroring's
      // pit trim read 5 m over the racing line 1 km away).
      const TARGET = 10, MAXSUB = 16;
      // The pit complex owns its footprint. These boxes are RAW (no footprint
      // guard), so a cutting or a wall that runs through the complex yields
      // there chord by chord — Portimão's pit-straight earthwork stood inside
      // the garages — and the drop is recorded as superseded, not as a guard
      // suppression.
      const inPit = ctx.inPit || pitClear;
      let emitted = 0, superseded = 0;
      for (let i = 0; i < spec.points.length - 1; i++) {
        const a = spec.points[i], b = spec.points[i + 1];
        const pa = ground(a.k, a.side, a.dist), pb = ground(b.k, b.side, b.dist);
        if (!pa || !pb) continue;
        const chord = Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]) || 0.1;
        const sub = Math.max(1, Math.min(MAXSUB, Math.ceil(chord / TARGET)));
        let dk = b.k - a.k;
        if (ctx.n && Math.abs(dk) > ctx.n / 2) dk -= Math.sign(dk) * ctx.n;
        let prev = pa;
        let prevIn = inPit(a.k, a.side || 1, a.dist || 0, width / 2);
        for (let j = 1; j <= sub; j++) {
          const t = j / sub;
          const kk = a.k + dk * t, sd = t < 0.5 ? (a.side || 1) : (b.side || 1);
          const dd = (a.dist || 0) + ((b.dist || 0) - (a.dist || 0)) * t;
          const p = j === sub ? pb : (ground(kk, sd, dd) || pb);
          const pIn = inPit(kk, sd, dd, width / 2);
          if (prevIn || pIn) superseded++;
          else if (emitBox(prev, p)) emitted++;
          prev = p; prevIn = pIn;
        }
      }
      if (superseded && spec.id)
        diagnostics.suppressed.push({ id: spec.id, required: false,
          reason: superseded + " chord(s) superseded by the pit complex" });
      if (!emitted) {
        // All chords pit-superseded is already logged as `suppressed` above.
        if (!superseded) diagnostics.invalid.push({ id: spec.id || "grounded-segments", required: !!spec.required,
          reason: "no grounded chord emitted" });
        return false;
      }
      // Real vertex count (buffer delta) — see groundPatch above.
      diagnostics.emitted.push({ id: spec.id || "grounded-segments", vertices: (out.pos.length - posBefore) / 3, groundedSegments: true });
      return true;
    }

    return {
      diagnostics, box, modelGroup, overheadSpan, waterSurface,
      groundPatch, groundedSegments,
    };
  }

  // DRAPE — a flat decal laid ON the rendered terrain, for what runoffApron /
  // place() / groundPatch cannot do: each takes ONE height per box (place()
  // also sinks it 0.8 m), so a 30 m band on relief went wholly under grade.
  // Promoted from four identical circuit-local copies (paul_ricard, dijon,
  // okayama, miami) — vertex-identical to them.
  //
  // Built from the FINAL scenery api (after transformSceneryApi), so it calls
  // the wrapped anchor/K/along exactly as circuit code does: `k` is the
  // authored-frame node and it must NOT be wrapped again.
  //
  // drape(k, side, gap, [depth, thick, len], col, opts?) — the footprint
  // (depth across x len along, `gap` beyond the edge at node k) is tiled into
  // <= opts.cell (24) m cells; each samples terrainYAt on a 3x3 grid, is tilted
  // to the best-fit plane, and spans from `thick` under its lowest sample to
  // `opts.h` (default 1 cm) over its highest — never buried, never floating.
  //  * Arc length scales by (1 - kappa*d): the cell length follows it, and a
  //    cell folded inside a tight corner (scale < 0.25) is dropped.
  //  * A cell any corner of which lies closer to ANOTHER part of the lap than
  //    to its own centreline is dropped (two straights' 90 m bands met in the
  //    infield and lay one over the other).
  //  * The normal is quantised (0.02 in x/z). A cell steeper than 45°
  //    (ux²+uz² > 0.5) is then scaled to unit length: the y floor at sqrt(0.5)
  //    would leave |u| > 1. A shallower cell keeps that quantised vector bit
  //    for bit (its y is already the unit y). Tops and bottoms snap to a
  //    0.24 m lattice at a per-class residue (`opts.res` in 0.03 steps, +0.12
  //    on alternate cells along the run unless `opts.line`), so no two
  //    overlapping faces share a plane: >= 3 cm apart by construction.
  //  * `opts.phase` seeds that alternation (default: a per-build call count).
  //  * `opts.widen`: alternate cells run that much wider (split both sides)
  //    and the parity also alternates across the depth — a crop field's
  //    stations overlap 4 % end to end, and on a near-straight their side
  //    faces were 0-2 cm apart; the sliver a wide cell lays over its
  //    neighbour's top is then 0.12 m off it.
  //
  // drapeRun(s, side, gap, sz, col, res, span?, extra?) — a patch sz[2] m long
  // centred on lap fraction `s`, draped one ~20 m along() station at a time so
  // it follows the corner instead of running straight off its tangent.
  // `span` (default sz[2]) is the run the stations are laid over: bands of one
  // corner share it so their cells abut station for station. `extra` merges
  // into each station's drape opts.
  // Quantised horizontal pair → the cell normal the lattice shares. y is the
  // unit-sphere value, floored at sqrt(0.5) so a pair past 45° (or past unit
  // length after the 0.02 snap) stays finite. That floor makes |u| > 1, so
  // those cells are divided back to unit length. At or under 45° the y is
  // already the unit y; dividing would not be bit-identical, so they are left.
  /** @type {((cell: { ux: number, uz: number, x: number, y: number, z: number, k: number, side: number, i: number, j: number, cx: number, cz: number }) => void) | null} */
  let drapeCellTap = null;
  function setDrapeCellTap(fn) { drapeCellTap = typeof fn === "function" ? fn : null; }
  function drapeQuantNormal(ux, uz) {
    const u = [ux, __M.sqrt(__M.max(0.5, 1 - ux * ux - uz * uz)), uz];
    if (ux * ux + uz * uz > 0.5) {
      const m = __M.hypot(u[0], u[1], u[2]) || 1;
      u[0] /= m; u[1] /= m; u[2] /= m;
    }
    return u;
  }
  // drapeNearestNode(n, px, pz) → nearestNode(x, z, R): the distance from
  // (x, z) to the nearest of the n centreline nodes within R, else R. The
  // nodes are bucketed on a 24 m grid, built on the first query. The grid is
  // keyed by ONE integer (cell x and z offset to non-negative, x * 65536 + z),
  // and an empty cell reads a shared frozen array: drape asks 4 times per
  // cell over (2m+1)^2 grid cells, and a string key plus a fresh [] per probe
  // was garbage on every one of them (#12403). Same cells, same visit order,
  // same nodes: the result is bit-identical to the string-keyed grid.
  const DRAPE_EMPTY = Object.freeze([]);
  function drapeNearestNode(n, px, pz) {
    const DG = 24, OFF = 32768, key = (ix, iz) => (ix + OFF) * 65536 + (iz + OFF);
    let grid = null;
    return (x, z, R) => {
      if (!grid) {
        grid = new Map();
        for (let i = 0; i < n; i++) {
          const k = key(__M.floor(px[i] / DG), __M.floor(pz[i] / DG));
          let a = grid.get(k);
          if (!a) grid.set(k, (a = []));
          a.push(i);
        }
      }
      const ix = __M.floor(x / DG), iz = __M.floor(z / DG), m = __M.ceil(R / DG);
      let best = R * R;
      for (let a = -m; a <= m; a++) for (let b = -m; b <= m; b++) {
        const cell = grid.get(key(ix + a, iz + b)) || DRAPE_EMPTY;
        for (let c = 0; c < cell.length; c++) {
          const i = cell[c], d = (px[i] - x) ** 2 + (pz[i] - z) ** 2;
          if (d < best) best = d;
        }
      }
      return __M.sqrt(best);
    };
  }
  function drapeKit(api) {
    const { n, px, pz, K, along, anchor, terrainYAt, addBox, out, vadd } = api;
    const nearestNode = drapeNearestNode(n, px, pz);
    const cr = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    const nrm = (p) => { const m = __M.hypot(p[0], p[1], p[2]) || 1; return [p[0] / m, p[1] / m, p[2] / m]; };
    let seq = 0;
    const drape = (k, side, gap, sz, col, opts) => {
      opts = opts || {};
      const depth = sz[0], thick = sz[1], len = sz[2], cell = opts.cell || 24;
      const res = opts.res || 0, widen = opts.widen || 0;
      const phase = opts.phase != null ? opts.phase : seq++;
      const na = __M.max(1, __M.ceil(depth / cell)), nl = __M.max(1, __M.ceil(len / cell));
      const a0 = anchor(k, side, gap + depth / 2);
      const hand = dot(cr(a0.r, a0.u), a0.t) < 0 ? -1 : 1;
      const tl = __M.hypot(a0.t[0], a0.t[2]) || 1, th = [a0.t[0] / tl, a0.t[2] / tl];
      const eL = anchor(k, side, 0).c, eR = anchor(k, -side, 0).c;
      const mid = [(eL[0] + eR[0]) / 2, (eL[2] + eR[2]) / 2];
      const spanAt = (d) => {
        const a = anchor(k - 1, side, d).c, b = anchor(k + 1, side, d).c;
        return __M.hypot(b[0] - a[0], b[2] - a[2]);
      };
      const span0 = spanAt(0) || 1;
      const dw = depth / na;
      for (let i = 0; i < na; i++) {
        const f = spanAt(gap + (i + 0.5) * dw) / span0;
        if (!(f > 0.25)) continue;
        const dl = __M.min(3, f) * len / nl;
        const p0 = anchor(k, side, gap + i * dw).c, p1 = anchor(k, side, gap + (i + 1) * dw).c;
        const rl = __M.hypot(p1[0] - p0[0], p1[2] - p0[2]) || 1;
        const rh = [(p1[0] - p0[0]) / rl, (p1[2] - p0[2]) / rl];
        const fb = anchor(k, side, gap + (i + 0.5) * dw).c[1] + 0.3;
        for (let j = 0; j < nl; j++) {
          const lc = (j + 0.5 - nl / 2) * dl;
          const cx = (p0[0] + p1[0]) / 2 + th[0] * lc, cz = (p0[2] + p1[2]) / 2 + th[1] * lc;
          let foreign = false;
          for (const fa of [-0.5, 0.5]) for (const fl of [-0.5, 0.5]) {
            const x = cx + rh[0] * fa * rl + th[0] * fl * dl, z = cz + rh[1] * fa * rl + th[1] * fl * dl;
            const own = __M.abs((x - mid[0]) * rh[0] + (z - mid[1]) * rh[1]);
            if (nearestNode(x, z, own) < own - 1.5) foreign = true;
          }
          if (foreign) continue;
          const S = [];
          let my = 0;
          for (const fa of [-0.5, 0, 0.5]) for (const fl of [-0.5, 0, 0.5]) {
            const aa = fa * rl, ll = fl * dl;
            const x = cx + rh[0] * aa + th[0] * ll, z = cz + rh[1] * aa + th[1] * ll;
            const ty = terrainYAt(x, z);
            const y = ty !== null && __isFinite(ty) ? ty : fb;
            S.push([aa, ll, x, y, z]); my += y / 9;
          }
          let ga = 0, gl = 0;
          for (const s of S) { ga += s[0] * (s[3] - my); gl += s[1] * (s[3] - my); }
          ga /= 6 * (0.5 * rl) * (0.5 * rl); gl /= 6 * (0.5 * dl) * (0.5 * dl);
          // Normal quantised to a 0.02 grid in world x/z: overlapping cells
          // then share it EXACTLY, so the lattice below separates their planes
          // (two near-equal tilts put the same face 0-2 cm apart at random).
          const un = nrm(cr([th[0], gl, th[1]], [rh[0], ga, rh[1]]));
          if (un[1] < 0) { un[0] = -un[0]; un[2] = -un[2]; }
          const ux = __M.round(un[0] * 50) / 50, uz = __M.round(un[2] * 50) / 50;
          const u = drapeQuantNormal(ux, uz);
          if (drapeCellTap) drapeCellTap({ ux, uz, x: u[0], y: u[1], z: u[2], k, side, i, j, cx, cz });
          const rd = rh[0] * u[0] + rh[1] * u[2];
          const r = nrm([rh[0] - rd * u[0], -rd * u[1], rh[1] - rd * u[2]]);
          const t0 = cr(r, u), t = [t0[0] * hand, t0[1] * hand, t0[2] * hand];
          const C = [cx, my, cz], dC = dot(C, u);
          let hi = -1e9, lo = 1e9;
          for (const s of S) {
            const h = dot([s[2] - C[0], s[3] - C[1], s[4] - C[2]], u);
            if (h > hi) hi = h;
            if (h < lo) lo = h;
          }
          const odd = (phase * nl + j + (widen ? i : 0)) & 1;
          const r0 = res + (opts.line ? 0 : 0.12 * odd);
          const top = __M.ceil((dC + hi + (opts.h || 0.01) - r0) / 0.24) * 0.24 + r0 - dC;
          const bot = __M.floor((dC + lo - thick - r0) / 0.24) * 0.24 + r0 - dC;
          const rw = rl + widen * odd;
          addBox(out, vadd(C, u, (top + bot) / 2),
            [rw / (__M.hypot(r[0], r[2]) || 1), top - bot, dl / (__M.hypot(t[0], t[2]) || 1)], col, [r, u, t]);
        }
      }
    };
    let lapLen = 0;
    for (let i = 0; i < n; i++) lapLen += __M.hypot(px[(i + 1) % n] - px[i], pz[(i + 1) % n] - pz[i]);
    const drapeRun = (s, side, gap, sz, col, res, span, extra) => {
      span = span || sz[2];
      const k0 = K(s);
      let st = 0;
      along(s - span / 2 / lapLen, s + span / 2 / lapLen, 20, (k, sp) => {
        const dk = __M.abs(((k - k0) % n + n + n / 2) % n - n / 2);
        if (dk * lapLen / n <= sz[2] / 2 + sp / 2)
          drape(k, side, gap, [sz[0], sz[1], sp * 1.04], col,
            extra ? Object.assign({ res, phase: st }, extra) : { res, phase: st });
        st++;
      });
    };
    return { drape, drapeRun };
  }

  // PROPS DETAIL — the EXTREME desktop tier's `propsHi` feature (js/perf/quality-preset.js FEATURES).
  // GfxQuality does not exist inside the build worker, so the flag rides the BUILD CONFIG: the
  // built track carries it as track._detailFeatures (the scenery ctx's detailFeatures). Absent
  // (HIGH and below, every phone, every VM harness that does not ask) = false, and every emitter
  // keeps today's exact bytes. Every owner (structures, city, pits, overheadSpan) asks HERE, so the
  // wiring is this one line. HI_NEAR (m beyond the road edge) is the distance cut: a prop placed
  // farther out keeps today's mesh at any detail.
  //
  // Sources for the hi-detail shapes (structures.js, city.js, pits.js, models.js):
  //   W-beam rail on steel posts at 1.905 m with ~0.2 m blockouts — FHWA standard drawings M617-10/-11
  //     (highways.dot.gov/federal-lands/std-drawings/Std617-11.pdf); MwRSF 203 mm blockout note.
  //   TecPro block ~1.5 m long x 1.2 m high x 0.6 m deep, strapped in a chain —
  //     en.wikipedia.org/wiki/Tecpro_barrier; TecPro F1 booklet (kartcom.com BookletTecproF12013.pdf).
  //   Catch-fence: steel posts, mesh with longitudinal cables (can.ltd.uk geotechnical catch fences);
  //     a cranked top leaning toward the hazard (ibstock.co.uk chainlink cranked top post).
  //   Low-poly architecture reads real by silhouette and shadow-catching depth: bevel/chamfer the
  //     corners, recess the windows and give frames real depth, keep detail where it is seen
  //     (creativebloq.com how-make-low-poly-buildings-games; 80.lv tips-on-creating-stylized-3d-content).
  let HI_NEAR = 45;   // worker / Node VM fallback; pinned to LodLadder.nearM[2] by quality-preset-phone.test.mjs
  try { const n = GfxQuality.LodLadder.nearM; if (n) HI_NEAR = n[2]; } catch (_) {}
  function propsHi(track) {
    const f = track && track._detailFeatures;
    return !!(f && f.propsHi);
  }

  // The hi rail profiles every propsHi owner shares (structures.js guardrail, build-props.js street panels).
  // W-beam (canonical, unit length along t), `d` = the track-facing sign: two crests proud, the valley set
  // back, rolled lips top and bottom (FHWA M617, ~0.31 m deep section); x0 shifts the whole section along d.
  function wBeam(rec, d, yc, k, col, x0) {
    const dk = [col[0] * 0.82, col[1] * 0.82, col[2] * 0.84], o = x0 || 0;
    rec.box([o + d * 0.05, yc + 0.125 * k, 0], [0.09, 0.15 * k, 1], col);   // upper crest
    rec.box([o + d * 0.05, yc - 0.125 * k, 0], [0.09, 0.15 * k, 1], col);   // lower crest
    rec.box([o, yc, 0], [0.07, 0.11 * k, 1], dk);                           // valley, set back
    for (const sg of [-1, 1])
      rec.box([o + d * -0.01, yc + sg * 0.215 * k, 0], [0.06, 0.03 * k, 1], dk);   // rolled lips
  }
  // Steel C-post set behind the rail (the track face is `d`).
  function cPost(rec, d, h, yb, col) {
    rec.box([-d * 0.17, yb + h / 2, 0], [0.15, h, 0.06], col);              // web
    for (const sg of [-1, 1])
      rec.box([-d * 0.10, yb + h / 2, sg * 0.055], [0.06, h, 0.02], col);  // flanges
  }

  return { create, validateGeometry, scratch, sealGeometry, lightRecords, lightPrimitive, lightMesh, drapeKit, drapeNearestNode, drapeQuantNormal, setDrapeCellTap, propsHi, HI_NEAR, wBeam, cPost, normaliseOverhead, pitClear };
})();
Object.freeze(TrackModels);
