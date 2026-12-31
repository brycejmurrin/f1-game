/* Apex 26 — SceneryStructures: the linear track furniture + race-infrastructure band of the buildProps composite-model toolkit — the along() node walker, the barr… */
const SceneryStructures = (function () {
  "use strict";

  // THE full-lap test for a lap-fraction span s0→s1 on an n-node lap: endpoints
  // ~a whole lap apart that round to one node. along(), fence(), and build-props'
  // scanBarrier/indexSolid all read it (#12627 A1): a second form there,
  // |s1-s0| >= 1-1e-9, called s0=0, s1=0.9996 (n=1000) one node, so a lap of
  // wall stood with ONE node of driving limit and prop clearance.
  function fullLap(s0, s1, n) {
    return M4.wrapIndex(s0 * n, n) === M4.wrapIndex(s1 * n, n) && Math.abs(s1 - s0) > 0.5;
  }

  /** @param {SceneryCtx} ctx */
  function create(ctx) {
    const { out, track, def, n, ds, hw, px, py, pz, NIGHT, MAT,
            indexBarrier,
            addBox, addCyl, addFrustum, RAW, blockAt, post, recordBarrier,
            groundYAt, terrainYAt, overheadSpan, cross, norm, vadd,
            anchor, rejBox } = ctx;
    Log.info("scenery", "scenery-structures dress " + (def && def.id));
    const { SIGN_SEG, SIGN_DIGIT } = TrackSceneryData;
    // EXTREME props detail (TrackModels.propsHi; sources in models.js): every hi shape below is a
    // SEPARATE model key or an extra emission behind this one flag, so detail 0 builds today's exact
    // bytes. Visual only: no recordBarrier / blockAt / post / indexBarrier call reads it.
    const HI = typeof TrackModels !== "undefined" && TrackModels.propsHi(track);   // VM harnesses may omit models.js
    // A member box from a to b (world points), square section `th`: a truss diagonal or a brace.
    const strutBox = (a, b2, th, col, hint) => {
      const d = [b2[0] - a[0], b2[1] - a[1], b2[2] - a[2]];
      const L = Math.hypot(d[0], d[1], d[2]);
      if (!(L > 1e-3)) return;
      const ax = [d[0] / L, d[1] / L, d[2] / L];
      let s1 = cross(ax, hint);
      if (!(Math.hypot(s1[0], s1[1], s1[2]) > 1e-3)) s1 = cross(ax, [0.3, 0.1, 0.9]);
      s1 = norm(s1);
      const s2 = norm(cross(s1, ax));
      addBox(out, [(a[0] + b2[0]) / 2, (a[1] + b2[1]) / 2, (a[2] + b2[2]) / 2], [th, L, th], col, [s1, ax, s2]);
    };
    // The W-beam and C-post profiles live with the propsHi gate (TrackModels.wBeam / cPost): the street
    // panels (build-props.js) wear the same section. Read only under HI, which implies TrackModels.
    const wBeam = (...a) => TrackModels.wBeam(...a), cPost = (...a) => TrackModels.cPost(...a);
    const RAIL_STYLES = new Set(["doubleArmco", "wArmco", "jersey", "cable", "safer"]);

    // Walk nodes from lap-fraction s0 to s1 (wrapping), ~stepM apart. Passes the
    // ACTUAL along-track spacing used (stepM rounds to a whole number of nodes,
    // so the real gap between consecutive k's is `step*ds`, not the requested
    // stepM) — callers that emit a full solid box per node MUST size its
    // tangent-axis length to this, not a padded constant. A fixed constant
    // larger than the true spacing (e.g. box length > stepM "to avoid gaps on
    // curves") makes adjacent full-solid boxes share real 3D
    // volume — on straights that's near-coincident z-fighting, on curves
    // (worst on tight hairpins) the boxes are rotated relative to each other so
    // the shared volume shows as visible interpenetration/clipping.
    // A linear run already laid at the same side, gap and style does not need
    // laying again: every node the second call visits emits a BYTE-IDENTICAL
    // post and rail on top of the first one — coincident geometry, the purest
    // z-fight there is, and twice the vertices for it. Measured on okayama
    // (2026-09-22): a full-lap `guardrail(0, 1, side, 4)` followed by four
    // sub-span armco calls at the same gap 4 produced 759 duplicated
    // primitives and 504 coplanar pairs, the worst count in the fleet.
    //
    // CONTAINMENT, not equality: the redundant calls are sub-spans of a run
    // that already covers them, so an equality test catches none of them. The
    // key carries the style/colour, so a DIFFERENT rail over the same span is
    // still emitted — only a genuine re-cover is dropped, and it says so once
    // per circuit rather than silently.
    const laid = new Map();   // key -> [[a, b], …] lap-fraction runs already emitted
    let reLaidWarned = false;
    const alreadyLaid = (kind, s0, s1, side, gap, style) => {
      const key = `${kind}|${side}|${Math.round(gap * 10)}|${style || ""}`;
      const runs = laid.get(key) || [];
      // Compare on the unwrapped lap fraction; a full-lap run covers everything.
      // A run that ENDS on the lap boundary (s1 = 1.0) ends at 1, not 0: read as
      // `1 % 1`, montreal's [0.59, 1.0] wall looks contained in its [0.0, 0.05]
      // run and is skipped along with its barrier.
      // A span that WRAPS the line ([0.98, 0.06]) is the run 0.98..1.06, and a
      // stored run may itself extend past 1, so containment is tested at a lap
      // offset of 0 and ±1. Compared raw, a >= ra && b <= rb read madrid's
      // [0.98, 0.06] guardrail as contained in its [0.48, 0.88] run and dropped
      // it, barrier and all.
      const a = s0 % 1, full = Math.abs(s1 - s0) >= 0.999;
      let b = s1 > s0 && s1 % 1 === 0 ? 1 : s1 % 1;
      if (!full && b < a) b += 1;
      const within = (ra, rb) => [0, 1, -1].some((o) => a + o >= ra - 1e-6 && b + o <= rb + 1e-6);
      for (const [ra, rb] of runs) {
        const rFull = Math.abs(rb - ra) >= 0.999;
        if (rFull || (!full && within(ra, rb))) {
          if (!reLaidWarned) {
            reLaidWarned = true;
            Log.warn("scenery", `${def && def.id}: ${kind} re-laid over ${ra.toFixed(3)}..${rb.toFixed(3)} ` +
              `at side=${side} gap=${gap} — the second run would be coincident geometry, skipped`);
          }
          return true;
        }
      }
      runs.push([a, full ? a + 1 : b]);
      laid.set(key, runs);
      return false;
    };
    // ABUTTING SPANS SHARE THEIR SEAM NODE. `along` is closed at BOTH ends —
    // it must be, or an isolated run would visibly stop one panel short — so a
    // circuit that paints a continuous wall as a chain of coloured blocks
    // ([0,.16],[.16,.31],…) emits the seam node TWICE, and the two panels are
    // byte-identical: same anchor, same size, same basis. Jeddah's six-block
    // Saudi canyon alone measured 73 same-facing coplanar pairs that way
    // (2026-09-22, coplanar-audit --why: twelve duplicate slabs, six faces
    // each). `tag` is the emitter's geometric identity — everything that would
    // make two panels at one node differ. Same tag, same node, already drawn:
    // skip. A different colour, height, gap or side is a different tag and
    // still emits, because there the second panel is not a duplicate.
    const walked = new Map();
    // fence() run-end sheets per fence line: node -> { back, fwd } metres.
    const fenceEnds = new Map();
    const along = (s0, s1, stepM, fn, tag) => {
      const k0 = M4.wrapIndex(s0 * n, n), k1 = M4.wrapIndex(s1 * n, n);
      // Full lap (fullLap above): walk n-1, not n: i===n lands back on k0 and
      // emits a second byte-identical panel there — two coincident boxes, the
      // purest z-fight (see the qatar tyre-pair note in tracks.js) — and
      // promotes a genuinely sub-node authored span to a surprise full lap of geometry.
      const span = fullLap(s0, s1, n) ? n - 1 : ((k1 - k0) + n) % n;
      const nodesOf = (m) => Math.max(1, Math.round(m / (ctx.sceneryStepM || ds)));
      // stepM may be a function k -> metres (a variable stride): fn then also gets
      // `shift`, the along-track offset that centres a span between its neighbours
      // (it reaches half-way to each), so the spans still abut.
      if (typeof stepM === "function") {
        const seen = tag ? (walked.get(tag) || walked.set(tag, new Set()).get(tag)) : null;
        const at = [];
        for (let i = 0; i <= span; i += nodesOf(stepM((k0 + i) % n))) at.push(i);
        for (let j = 0; j < at.length; j++) {
          const k = (k0 + at[j]) % n;
          if (seen) { if (seen.has(k)) continue; seen.add(k); }
          const nx = j + 1 < at.length ? at[j + 1] - at[j] : (j > 0 ? at[j] - at[j - 1] : 1);
          const pv = j > 0 ? at[j] - at[j - 1] : nx;
          fn(k, (pv + nx) * ds / 2, (nx - pv) * ds / 4);
        }
        return;
      }
      const step = nodesOf(stepM);
      let seen = null, i0 = 0;
      if (tag) {
        seen = walked.get(tag);
        if (!seen) walked.set(tag, seen = new Set());
        // CONTINUE THE LATTICE. A fixed-step walk stops at the last multiple of
        // `step` inside its span, so the next run under the same tag can start
        // 1..step-1 nodes after the previous run's last panel — and panels are
        // step*ds long and centred on their node, so the two overlap along most
        // of their length with every outward face on one plane. Fuji's
        // unit-by-unit terrace bank measured 36 same-facing pairs that way
        // (2026-09-22, coplanar-audit --why --raw: one row, adjacent units,
        // 4 m apart on 8 m treads). Picking up the earlier walk's phase makes
        // the panels abut exactly; an isolated run has nothing behind it and
        // walks exactly as before.
        for (let d = 1; d < step; d++) {
          if (seen.has((k0 - d + n) % n)) { i0 = step - d; break; }
        }
      }
      for (let i = i0; i <= span; i += step) {
        const k = (k0 + i) % n;
        if (seen) {
          if (seen.has(k)) continue;
          seen.add(k);
        }
        fn(k, step * ds);
      }
    };
    // PANELS MEET THEIR NEIGHBOURS (#15322). A run stands `gap` outside the road, so
    // on the outside of a bend its stations are further apart than the centreline
    // stride, and panels cut to the stride left openings (10.6 m at Korea). panelRun
    // returns span(k, p, pv, nx, margin): how far the panel at node k reaches
    // back and forward along its own tangent to meet the panels pv and nx nodes away
    // (their tangents cross half-way). Longer panels, never more of them. Half the
    // stride stays where the longer panel would end on a road, and on the inside of a
    // bend (the line folds over itself) unless that length is what puts it on one.
    // Backdrop runs (past PANEL_FAR) keep it too: out there a longer panel ends in a hill.
    const PANEL_FAR = 60;   // metres beyond the road edge
    const panelRun = (side, gap) => {
      const at = new Map();
      const plan = (k) => at.get(k) || at.set(k, anchor(k, side, gap).c).get(k);
      const reach = (p, j, dir, nominal, margin) => {
        if (gap > PANEL_FAR) return nominal;
        const b = plan((j % n + n) % n), tl = Math.hypot(p.t[0], p.t[2]);
        const dx = (b[0] - p.c[0]) / 2, dz = (b[2] - p.c[2]) / 2, d = Math.hypot(dx, dz);
        const ahead = tl > 1e-3 ? dir * (dx * p.t[0] + dz * p.t[2]) / tl : 0;
        if (!(ahead > d * 0.5) || d < 1e-3) return nominal;
        const h = d * d / ahead / tl;
        const onRoad = (m) => ctx.onTrack(p.c[0] + dir * p.t[0] * m, p.c[2] + dir * p.t[2] * m, margin);
        return (h > nominal) === onRoad(Math.max(h, nominal)) ? nominal : h;
      };
      return (k, p, pv, nx, margin) => {
        at.set(k, p.c);
        return { back: reach(p, k - pv, -1, pv * ds / 2, margin), fwd: reach(p, k + nx, 1, nx * ds / 2, margin) };
      };
    };
    // Continuous solid wall (concrete / pit wall) at clearance `gap` beyond the edge.
    // opts.wraps (#7704): per-slab sponsor colour (TrackSceneryData.wrapColour).
    const WALL_STEP = 6;   // metres between a wall's slabs (along's stride)
    // TWO WALLS IN ONE PLACE (#15322). Every slab's foot sits 0.4 m down, so where two
    // runs overlap sideways (Monaco's armco at gap 1.2 inside its scenery wall at 1.0)
    // the feet share a plane, and so do equal tops. wallDrop returns how far run `run`
    // sinks its slab at node k to stand clear of earlier runs: MIN_SEP a step (as
    // tyreWall's TecPro blocks), 0 where the wall stands alone.
    const wallLaid = new Map();
    const wallDrop = (run, k, side, gap, t, hop) => {
      const taken = new Set();
      for (let d = 1 - hop; d < hop; d++) {
        for (const w of wallLaid.get(`${side}|${(k + d + n) % n}`) || []) {
          if (w.run !== run && Math.abs(w.gap - gap) < (w.t + t) * 0.55) taken.add(w.step);
        }
      }
      let step = 0;
      while (taken.has(step)) step++;
      const key = `${side}|${k}`;
      (wallLaid.get(key) || wallLaid.set(key, []).get(key)).push({ run, gap, t, step });
      return step * TrackGeom.MIN_SEP;
    };
    const wall = (s0, s1, side, gap, h, col, thick, alt, opts) => {
      const a = thick || 0.5;
      // `alt` is part of the wall's identity: two runs that differ only in it
      // are two walls, not a repeat (#7243 3d).
      const altQ = alt || 0;
      // opts.wallHeights: [{ turn, before, after, side, h }] — metres either
      // side of a def.turns apex (racing frame, as barrier.fenceGaps) where the
      // wall on ENGINE side `side` (after a reversed def's flip, as the fence
      // loop's) stands `h` tall instead. A run that holds the stretch whole is
      // laid in three pieces whose seams sit on the run's own slab lattice (a
      // slab every `st` nodes, `st` long), so the pieces abut exactly as one
      // run's slabs do: no overlap of two heights in one plane.
      const hRows = opts && Array.isArray(opts.wallHeights) && def && def.turns ? opts.wallHeights : null;
      if (hRows && hRows.length) {
        const rest = Object.assign({}, opts, { wallHeights: hRows.slice(1) });
        const r = hRows[0], tf = r.turn >= 1 && r.turn <= def.turns.length ? def.turns[r.turn - 1] : null;
        if (tf != null && r.side === side && r.h > 0) {
          // A run past the start line (s1 < s0) is unrolled to s0..s1 + 1, and
          // the stretch with it; the pieces wrap back through along()'s index.
          const e1 = s1 > s0 ? s1 : s1 + 1, lift = tf < s0 ? 1 : 0;
          const st = Math.max(1, Math.round(WALL_STEP / (ctx.sceneryStepM || ds))), K0 = Math.round(s0 * n), K1 = Math.round(e1 * n);
          const aEnd = K0 + Math.floor((Math.round((tf + lift) * n - (r.before || 0) / ds) - K0) / st) * st;
          const bEnd = K0 + Math.ceil((Math.round((tf + lift) * n + (r.after || 0) / ds) - K0) / st) * st;
          if (aEnd > K0 && bEnd + st < K1) {
            const u = (k) => (k % n) / n;
            wall(s0, u(aEnd), side, gap, h, col, thick, alt, rest);
            wall(u(aEnd + st), u(bEnd), side, gap, r.h, col, thick, alt, rest);
            wall(u(bEnd + st), s1, side, gap, h, col, thick, alt, rest);
            return;
          }
          Log.warn("scenery", `${def.id}: wallHeights turn ${r.turn} side ${side} is not inside one wall run (${s0.toFixed(3)}..${s1.toFixed(3)}); not applied`);
        }
        return wall(s0, s1, side, gap, h, col, thick, alt, rest);
      }
      const wrapSpec = opts && Array.isArray(opts.wraps) && opts.wraps.length ? opts : null;
      const wrapSig = wrapSpec ? `|w:${JSON.stringify([wrapSpec.wraps, wrapSpec.base || 0, wrapSpec.wrapM || 0, wrapSpec.bare || 0])}` : "";
      if (alreadyLaid("wall", s0, s1, side, gap, `${a}|${h}|${(col || []).join(",")}|${altQ}${wrapSig}`)) return;
      ctx.noteSpan("wall", s0, s1, side, gap, { h });
      recordBarrier(s0, s1, side, gap);
      const spanAt = panelRun(side, gap);
      const run = {};   // this run's identity, for wallDrop
      let slab = 0;   // not `n`: that is the node count in this scope
      along(s0, s1, WALL_STEP, (k, spacing) => {
        const p = anchor(k, side, gap);
        if (SceneryGuards.refuseOnRoad(ctx, "wall", p.c[0], p.c[2], a / 2, () => `wall SUPPRESSED at k=${k} side=${side}: gap=${gap}`)) {
          return;
        }
        const baseCol = col || [0.78, 0.78, 0.80];
        const wallCol = (wrapSpec && TrackSceneryData.wrapColour(wrapSpec, k * ds)) || baseCol;
        const capCol = [baseCol[0] * 0.72, baseCol[1] * 0.72, baseCol[2] * 0.74];
        // `alt` (opt-in, metres): every other slab stands `alt` thicker, so slope-overlapped
        // neighbours never share a side plane (z-fight, coplanar-audit; TrackGeom.MIN_SEP).
        const t = alt && (slab++ & 1) ? a + alt : a;
        const hop = Math.round(spacing / ds), { back, fwd } = spanAt(k, p, hop, hop, a / 2);
        const mid = vadd(vadd(p.c, p.t, (fwd - back) / 2), p.u, -wallDrop(run, k, side, gap, t, hop));   // the slab's foot
        const laid = ctx.instance(`wall|${t}|${h}|${wallCol.join(",")}${wrapSpec ? `|cap:${capCol.join(",")}` : ""}`,
          { o: mid, r: p.r, u: p.u, t: p.t, s: [1, 1, back + fwd] },
          (rec) => {
            rec.box([0, (h - 0.4) / 2, 0], [t, h + 0.4, 1], wallCol);   // slab
            rec.box([0, h, 0], [t * 1.1, 0.16, 1], capCol);            // coping rail on top
          },
          { kind: "wall", k, side });
        // A sponsor's wordmark on a wrapped slab's track face, between the ground and the coping (#15313).
        const wrap = wrapSpec && wallCol !== baseCol && wallCol !== wrapSpec.base ? wallCol : null;
        if (laid && wrap && ctx.adMark)
          ctx.adMark({ c: vadd(vadd(mid, p.r, -side * t / 2), p.u, 0.3 + (h - 0.38) / 2), n: p.r.map((v) => -side * v), u: p.u, t: p.t,
            w: back + fwd, h: h - 0.38, bg: wallCol, k, side, wrap, wraps: wrapSpec.wraps });
      }, `wall|${side}|${gap}|${a}|${h}|${(col || []).join(",")}|${altQ}${wrapSig}`);
    };
    const kitOf = ctx.kitOf;

    const fence = (s0, s1, side, gap, h, col, opts) => {
      // Geometry-only registration: a catch fence is solid to scenery but must
      // not move the driving limit (it stands behind the runoff by design).
      // Until this existed, fences were the ONLY barrier class no guard could
      // see — and they are the obstacle in most surviving canopy intersections.
      const st = (opts && opts.style) || kitOf("fence", "mesh");
      if (alreadyLaid("fence", s0, s1, side, gap, `${st}|${h}|${(col || []).join(",")}`)) return;
      ctx.noteSpan("fence", s0, s1, side, gap, { h });
      indexBarrier(s0, s1, side, gap);
      // MODEL KEYS ARE LOOP-INVARIANT — build them once, above the run. Every
      // input (h, st, both tints) is a parameter of this call, so the template
      // literal and its join() rebuilt the SAME string for every post: measured
      // in a title-screen heap snapshot, `fence-post|3.2|panelled|...` and its
      // mesh twin were the two largest duplicate-string families in the JS heap
      // at 569 copies each. The tint arrays hoist for the same reason — the
      // model builder runs once per key, so sharing one array is what the
      // define-once contract already assumes.
      const postCol = (opts && opts.postCol) || [0.28, 0.28, 0.30];
      const meshCol = col || [0.72, 0.74, 0.78];
      // A strided (detail 0) run also turns its 0.13 m post with 3 facets, not 5.
      const postSeg = opts && typeof opts.strideAt === "function" ? 3 : 5;
      const postKey = `fence-post|unit|${st}|${postCol.join(",")}` + (postSeg === 5 ? "" : `|${postSeg}`);
      // SIDE JOINS THE KEY, BUT ONLY WHERE THE MESH ACTUALLY USES IT. The
      // "leaning" top rail is offset by `-side * h * 0.09`, so its geometry
      // differs per side while the key did not — the first caller's side was
      // baked into the shared instance and the other side's catch-fence leaned
      // AWAY from the track (Monza, Imola, Catalunya). The other styles are
      // side-independent, and the duplicate-string note above is why they keep
      // sharing one key instead of paying for a second family.
      // Hi catch fence (mesh / chainlink / leaning, >= 2 m): a base plate and a cranked top
      // leaning at the track on each post, longitudinal cables on the mesh's track face.
      const hiF = HI && h >= 2 && (st === "mesh" || st === "chainlink" || st === "leaning");
      const meshKey = `fence-mesh|${h}|${st}|${meshCol.join(",")}`
        + (st === "leaning" || hiF ? `|${side}` : "") + (hiF ? "|hi" : "");
      const crankKey = `fence-crank|${h}|${st}|${postCol.join(",")}|${side}`;
      const plateKey = `fence-plate|${postCol.join(",")}`;
      // opts.strideAt(k) -> metres (#7704 street debris fence, detail 0): along()'s
      // variable stride, long on straights and 5 m in corners.
      const strideAt = opts && typeof opts.strideAt === "function" ? opts.strideAt : null;
      // opts.mountY(k, side) (#8104 street debris fence): the top of the wall the fence
      // is MOUNTED on, world Y at node k on `side`. Posts and mesh start there, not on the
      // ground (anchor() sinks 0.3 m for grounded props): no footing, no base
      // plate. The on-road guard's margin shrinks to the wall's own line.
      const mountY = opts && typeof opts.mountY === "function" ? opts.mountY : null;
      const base = mountY ? 1 : 0;
      const roadMargin = base ? Math.min(0.5, Math.max(0, gap - 0.2)) : 0.5;
      // The run's node range as along() walks it (a full lap closes on k0), and
      // this fence line's run ends laid so far (see the mesh sheet below).
      const fk0 = M4.wrapIndex(s0 * n, n), fk1 = M4.wrapIndex(s1 * n, n);
      const fFull = fullLap(s0, s1, n);
      const fEnd = fFull ? n : ((fk1 - fk0) + n) % n;
      const fTag = `fence|${side}|${gap}|${postKey}|${meshKey}`;
      const ends = fenceEnds.get(fTag) || fenceEnds.set(fTag, new Map()).get(fTag);
      const spanAt = panelRun(side, gap);
      let firstSheet = true;
      // A strided WALL-TOP fence (detail 0, every phone; #8189): its plain mesh
      // sheets fuse into the props soup (the same spans, so the same seams) and
      // its posts stand at least POST_M apart, not one per sheet: Jeddah's
      // lap-long fence was 2,560 instances (+77 % of the circuit's phone census).
      const bake = !!(strideAt && mountY) && st === "mesh" && !hiF;
      const POST_M = 20;
      let sinceP = Infinity;
      along(s0, s1, strideAt || 5, (k, spacing, shift) => {
        // #12422 D3: "first" is the run's first NODE, cleared before the on-road
        // guard; a refused first node left the next interior node recording a
        // run-start `back` end the neighbouring run then trimmed against.
        const first = firstSheet;
        firstSheet = false;
        const p0 = anchor(k, side, gap);
        if (SceneryGuards.refuseOnRoad(ctx, "fence", p0.c[0], p0.c[2], roadMargin, () => `fence SUPPRESSED at k=${k} side=${side}: gap=${gap}`)) {
          return;
        }
        const p = mountY ? Object.assign({}, p0, { c: [p0.c[0], mountY(k, side), p0.c[2]] }) : p0;
        const place = { o: p.c, r: p.r, u: p.u, t: p.t };
        // Keep the rail/panel on its authored line, but carry a raised verge
        // down to the rendered ground. anchor's fast lookup intentionally
        // omits the wide floor slab: extrapolating the road there left six
        // Singapore posts (and their attached mesh) above the shoreline.
        const terrain = base ? NaN : terrainYAt(p.c[0], p.c[2]);
        const ground = Number.isFinite(terrain) ? terrain
          : track.surface && track.surface.floorY;
        const uy = p.u[1];
        const extra = !base && Number.isFinite(ground) && Number.isFinite(uy) && uy > 0.1
          ? Math.max(0, (p.c[1] - ground) / uy - 0.4) : 0;
        const foot = base ? 0.05 : 0.4;   // a wall-top post seats 5 cm into the cap
        const postPlace = { o: vadd(p.c, p.u, -foot - extra),
                            r: p.r, u: p.u, t: p.t, s: [1, h + foot + extra, 1] };
        const i = (k - fk0 + n) % n;
        const isLast = fFull ? i + Math.round((spacing + 2 * (shift || 0)) / ds) >= n : i + Math.round((spacing + 2 * (shift || 0)) / ds) > fEnd;
        sinceP += spacing;
        if (!bake || first || isLast || sinceP >= POST_M) { sinceP = 0; ctx.instance(postKey, postPlace,                                       // grounded footing; top unchanged
          (rec) => {
            rec.cyl([0, 0, 0], 0.13, 1, postCol, postSeg);
          },
          { kind: "fence", k, side }); }
        if (hiF) ctx.instance(crankKey, { o: vadd(p.c, p.u, h), r: p.r, u: p.u, t: p.t },
          (rec) => {
            const d = -side;
            rec.box([d * 0.05, 0.22, 0], [0.12, 0.48, 0.12], postCol);
            rec.box([d * 0.20, 0.50, 0], [0.30, 0.10, 0.10], postCol);
            rec.box([d * 0.42, 0.62, 0], [0.24, 0.08, 0.09], postCol);
          },
          { kind: "fence", k, side });
        // Base plate + anchor bolts: their own instance, on the ground the post foot reaches (-0.4 - extra when it was lowered)
        // (the crank model is shared across posts, so the per-post drop cannot live in it).
        if (hiF && !base) ctx.instance(plateKey, { o: vadd(p.c, p.u, extra > 0 ? -0.4 - extra : 0), r: p.r, u: p.u, t: p.t },
          (rec) => {
            rec.box([0, 0.02, 0], [0.46, 0.04, 0.46], postCol);   // base plate on the ground
            for (const [bx, bz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]])
              rec.cyl([bx * 0.16, 0.03, bz * 0.16], 0.025, 0.05, postCol, 4);   // anchor bolts
          },
          { kind: "fence", k, side });
        // RUN ENDS MEET ONCE (#8183). along() mirrors the stride past both ends of
        // a run, so each end sheet reaches half-way to the node one stride beyond it. Where that
        // reach runs into a sheet already laid on this fence line, the two
        // overlapped nearly coplanar: Jeddah's [0, 0.99935] wall-top fence met
        // itself at the lap seam (8.6 m2 at 1.7 mm), Singapore's [0.71, 0.999] and
        // [0, 0.18] runs met there too (25.9 m2 at 0.1 mm; coplanar-audit --why).
        // A run's end sheet now stops where the neighbouring run's end sheet
        // starts. Everywhere else it keeps the mirrored half stride: a seam that
        // does not overlap is not shortened into a gap (pr-reviewer, #8189).
        const pvM = spacing - 2 * (shift || 0), nxM = spacing + 2 * (shift || 0);
        const proj = (a, b) => (b[0] - a[0]) * p.t[0] + (b[1] - a[1]) * p.t[1] + (b[2] - a[2]) * p.t[2];
        let { back, fwd } = spanAt(k, p0, Math.round(pvM / ds), Math.round(nxM / ds), roadMargin);
        if (first) {
          for (let d = 1, D = Math.round(pvM / ds); d <= D; d++) {
            const e = ends.get((k - d + n) % n);
            if (e && e.fwd !== undefined) { back = Math.min(back, proj(anchor((k - d + n) % n, side, gap).c, p0.c) - e.fwd); break; }
          }
        }
        if (isLast) {
          for (let d = 1, D = Math.round(nxM / ds); d <= D; d++) {
            const e = ends.get((k + d) % n);
            if (e && e.back !== undefined) { fwd = Math.min(fwd, proj(p0.c, anchor((k + d) % n, side, gap).c) - e.back); break; }
          }
        }
        if (back + fwd < 0.05) fwd = 0.05 - back;   // a neighbour covers this post: a sliver, never a negative box
        const span = Object.assign({ s: [1, 1, back + fwd] }, place, { o: vadd(p.c, p.t, (fwd - back) / 2) });
        if (first) ends.set(k, Object.assign(ends.get(k) || {}, { back }));
        if (isLast) ends.set(k, Object.assign(ends.get(k) || {}, { fwd }));
        // A baked sheet stands on the cap (seated 5 cm, as the posts): with a post
        // only every POST_M it is its own support, so it runs cap to top.
        if (bake) {
          ctx.instance(`${meshKey}|cap`, span,
            (rec) => { rec.box([0, (h - foot) / 2, 0], [0.05, h + foot, 1], meshCol); },
            { kind: "fence", k, side }, { soup: true });
          return;
        }
        ctx.instance(meshKey, span,
          (rec) => {
            if (hiF) {
              const d = -side;
              rec.box([0, h * 0.55, 0], [0.05, h * 0.9, 1], meshCol);
              for (const f of [0.12, 0.42, 0.72, 0.97])
                rec.box([d * 0.045, h * f, 0], [0.035, 0.035, 1], postCol);   // cables
              rec.box([d * 0.20, h + 0.40, 0], [0.04, 0.16, 1], meshCol);     // overhang mesh
              rec.box([d * 0.42, h + 0.56, 0], [0.04, 0.12, 1], meshCol);
              if (st === "leaning") rec.box([d * h * 0.09, h * 0.95, 0], [h * 0.20, 0.05, 1], meshCol);
            } else if (st === "chainlink") {
              rec.box([0, h * 0.95, 0], [0.07, 0.07, 1], meshCol);
            } else if (st === "panelled") {
              for (const f of [0.30, 0.90])
                rec.box([0, h * f, 0], [0.09, 0.14, 1], meshCol);
            } else if (st === "hoarding") {
              // Solid printed sheet — street circuits screen the public road.
              rec.box([0, h * 0.52, 0], [0.09, h * 0.95, 1], meshCol);
              rec.box([0, h * 1.00, 0], [0.14, 0.10, 1], postCol);
            } else if (st === "palisade") {
              for (let i = 0; i < 3; i++)
                rec.box([0, h * 0.55, (i - 1) * 0.30], [0.06, h * 0.9, 0.09], meshCol);
              rec.box([0, h * 0.95, 0], [0.08, 0.07, 1], postCol);
            } else if (st === "leaning") {
              rec.box([0, h * 0.50, 0], [0.05, h * 0.80, 1], meshCol);
              rec.box([-side * h * 0.09, h * 0.95, 0], [h * 0.20, 0.05, 1], meshCol);
            } else {
              rec.box([0, h * 0.55, 0], [0.05, h * 0.9, 1], meshCol);           // mesh (default)
            }
          },
          { kind: "fence", k, side });
      }, `fence|${side}|${gap}|${postKey}|${meshKey}`);
    };
    // Spectator catch fence (#7910 member 3, build-props.js spectatorFence): ONE
    // instanced model per bay, a post at the bay's start and the mesh sheet across
    // it, length-scaled like the wall slab (s = the bay's reach), so a bay costs two
    // boxes where fence() lays a post and a sheet instance (+ crank and plate at
    // EXTREME). The post's t extent is 0.12 m at the nominal stride. Index-only,
    // like fence(): trees and props keep off its line, the driving limit never moves.
    const CATCH_POST_T = 0.12, CATCH_STRIDE = 12;
    const catchFence = (s0, s1, side, gap, h) => {
      if (alreadyLaid("catchFence", s0, s1, side, gap, `${h}`)) return;
      ctx.noteSpan("fence", s0, s1, side, gap, { h, catch: true });
      indexBarrier(s0, s1, side, gap);
      const key = `catch-fence|${h}`;
      const spanAt = panelRun(side, gap);
      const k0 = M4.wrapIndex(s0 * n, n), full = fullLap(s0, s1, n), len = (M4.wrapIndex(s1 * n, n) - k0 + n) % n;
      let start = !full;
      along(s0, s1, CATCH_STRIDE, (k, spacing) => {
        const first = start;
        start = false;
        const p = anchor(k, side, gap);
        if (SceneryGuards.refuseOnRoad(ctx, "fence", p.c[0], p.c[2], 0.5, () => `catchFence SUPPRESSED at k=${k} side=${side}: gap=${gap}`)) {
          return;
        }
        // A bay reaches its neighbours (#15499); a run's two outer ends have none and stay where they stood.
        const hop = Math.round(spacing / ds), reach = spanAt(k, p, hop, hop, 0.5);
        const back = first ? spacing / 2 : reach.back;
        const fwd = !full && (k - k0 + n) % n + hop > len ? spacing / 2 : reach.fwd;
        ctx.instance(key, { o: vadd(p.c, p.t, (fwd - back) / 2), r: p.r, u: p.u, t: p.t, s: [1, 1, back + fwd] },
          (rec) => {
            // y 0 is anchor()'s 0.3 m sink. The post (-0.4..h) straddles the bay joint, so
            // neither of its t faces lies in a sheet's end plane; the sheet (0..h-0.2)
            // stops under the post top.
            rec.box([0, (h - 0.4) / 2, -0.5], [0.12, h + 0.4, CATCH_POST_T / CATCH_STRIDE], [0.28, 0.28, 0.30]);
            rec.box([0, (h - 0.2) / 2, 0], [0.04, h - 0.2, 1], [0.62, 0.64, 0.68]);
          },
          { kind: "fence", k, side });
      }, `catchFence|${side}|${gap}|${key}`);
    };
    const inPitComplex = (k, side, gap) => {
      const pit = track.pit;
      return !!pit && !!pit.keep && pit.side === side && pit.keep[k] > 0 && gap + 0.1 > pit.bands.verge && gap < pit.keep[k];
    };
    const guardrail = (s0, s1, side, gap, col, opts) => {
      const st = (opts && opts.style) || kitOf("rail", "armco");
      if (alreadyLaid("guardrail", s0, s1, side, gap, st + "|" + (col || []).join(","))) return;
      ctx.noteSpan("guardrail", s0, s1, side, gap);
      recordBarrier(s0, s1, side, gap);
      // Keys and tints hoisted for the reason written out over `fence` above.
      const postCol = (opts && opts.postCol) || [0.5, 0.5, 0.52];
      const railCol = col || [0.82, 0.82, 0.85];
      // Hi keys name the side: the W-beam and the C-post face the road, so they are handed.
      const hiK = HI ? `|hi|${side}` : "";
      const postKey = `guardrail-post|${st}|${postCol.join(",")}` + hiK;
      // A rail drawn in railCol alone takes its tint from the node (NODE_COLOR), so every colour
      // shares one model; a profile that mixes postCol or a shade of railCol keeps it in the key.
      const railSolid = HI ? st === "cable" : st !== "safer";
      const rc = railSolid ? TrackGraph.NODE_COLOR : railCol;
      const railKey = `guardrail-rail|${st}` + (railSolid ? "" : `|${railCol.join(",")}`) + hiK;
      const d = -side;
      // The on-track margin must stay BELOW the gap: a post anchored at hw+gap
      // sits (hw+gap)·cos(θ/2) from the neighbouring chord, so a fixed 0.5
      // against gap 0.5 failed for ANY curvature and dropped every post of
      // every Monaco armco (220 of them) while recordBarrier still tightened
      // the driving limit to a rail that was not there.
      const railMargin = Math.min(0.5, gap * 0.5);
      const spanAt = panelRun(side, gap);
      along(s0, s1, 4, (k, spacing) => {
        const p = anchor(k, side, gap);
        if (SceneryGuards.refuseOnRoad(ctx, "guardrail", p.c[0], p.c[2], railMargin, () => `guardrail SUPPRESSED at k=${k} side=${side}: gap=${gap}`)) {
          return;
        }
        // THE PIT COMPLEX HAS ITS OWN BARRIERS (pits.js): the platform wall, the 65 cm
        // lane barrier and the outer wall. A rail running on through it doubled the lane
        // barrier (gap 4.0) or stood on the platform (3.2-3.5) on 17 circuits. The road
        // guard above leaves the platform placeable, so the rail asks here; what the car
        // may drive on is recordBarrier's, above, and does not change.
        if (inPitComplex(k, side, gap)) {
          const by = track.modelDiagnostics && track.modelDiagnostics.supersededByPit;
          if (by) by.guardrail = (by.guardrail || 0) + 1;
          return;
        }
        const hop = Math.round(spacing / ds), { back, fwd } = spanAt(k, p, hop, hop, railMargin);
        const place = { o: p.c, r: p.r, u: p.u, t: p.t };
        // A jersey barrier has no posts at all — it is a poured profile.
        if (st !== "jersey")
          ctx.instance(postKey, place,                                          // post, base sunk
            // Tall enough to carry its top rail: the cable's upper rope runs at
            // 0.95 m, and a 0.70 m post left it hanging 0.2 m clear of every
            // post (978 floating rails, buenos_aires/jacarepagua/kyalami).
            (rec) => {
              const ph = st === "doubleArmco" ? 1.45 : st === "cable" ? 1.35 : 1.05;
              if (!HI) return rec.cyl([0, -0.35, 0], 0.09, ph, postCol, 4);
              cPost(rec, d, ph, -0.35, postCol);
              // the blockout spacer between post and rail at each beam's height (~0.2 m)
              const bl = [postCol[0] * 0.7, postCol[1] * 0.7, postCol[2] * 0.7];
              for (const y of st === "doubleArmco" ? [0.62, 1.16] : st === "cable" || st === "jersey" ? [] : [0.72])
                rec.box([-d * 0.07, y, 0], [0.08, 0.24, 0.14], bl);
              if (st === "cable") for (const y of [0.58, 0.95])
                rec.box([-d * 0.07, y, 0], [0.06, 0.05, 0.12], bl);          // rope hooks
              rec.box([-d * 0.15, -0.35 + ph + 0.015, 0], [0.19, 0.03, 0.16], postCol);   // cap plate
            },
            { kind: "guardrail", k, side });
        ctx.instance(railKey,
          Object.assign({}, place, { o: vadd(p.c, p.t, (fwd - back) / 2), s: [1, 1, back + fwd] }, railSolid ? { col: railCol } : null),
          (rec) => {
            if (HI && (st === "doubleArmco" || st === "wArmco" || !RAIL_STYLES.has(st))) {
              if (st === "doubleArmco") { wBeam(rec, d, 0.62, 0.84, railCol); wBeam(rec, d, 1.16, 0.84, railCol); }
              else wBeam(rec, d, st === "wArmco" ? 0.72 : 0.70, 1, railCol);
            } else if (HI && st === "jersey") {           // F-shape: stepped faces read as the slope
              const dk = [railCol[0] * 0.9, railCol[1] * 0.9, railCol[2] * 0.9];
              rec.box([0, 0.04, 0], [0.62, 0.08, 1], dk);
              rec.box([0, 0.18, 0], [0.56, 0.20, 1], railCol);
              rec.box([0, 0.39, 0], [0.46, 0.22, 1], railCol);
              rec.box([0, 0.72, 0], [0.32, 0.46, 1], railCol);
              rec.box([0, 0.965, 0], [0.34, 0.03, 1], dk);
            } else if (HI && st === "cable") {
              for (const y of [0.58, 0.76, 0.95])
                rec.box([0, y, 0], [0.045, 0.045, 1], rc);
            } else if (HI && st === "safer") {             // steel tubes over the foam block
              rec.box([-d * 0.04, 0.66, 0], [0.26, 0.56, 1], postCol);
              for (const y of [0.46, 0.66, 0.86])
                rec.box([d * 0.10, y, 0], [0.14, 0.16, 1], railCol);
              rec.box([0, 1.04, 0], [0.38, 0.10, 1], postCol);
            } else if (st === "doubleArmco") {                    // old European two-rail
              rec.box([0, 0.62, 0], [0.18, 0.38, 1], rc);
              rec.box([0, 1.16, 0], [0.18, 0.38, 1], rc);
            } else if (st === "wArmco") {                  // the W cross-section
              rec.box([0, 0.72, 0], [0.20, 0.44, 1], rc);
              rec.box([-0.085, 0.72, 0], [0.09, 0.16, 1], rc);   // MIN_SEP proud: 1.5 cm flickered on long panels
            } else if (st === "jersey") {                  // poured concrete profile
              rec.box([0, 0.26, 0], [0.60, 0.52, 1], rc);
              rec.box([0, 0.72, 0], [0.30, 0.46, 1], rc);
            } else if (st === "cable") {                   // 1970s wire rope
              for (const y of [0.58, 0.95])
                rec.box([0, y, 0], [0.07, 0.07, 1], rc);
            } else if (st === "safer") {                   // smooth tube over foam
              rec.box([0, 0.70, 0], [0.34, 0.62, 1], rc);
              rec.box([0, 1.04, 0], [0.38, 0.10, 1], postCol);
            } else {
              rec.box([0, 0.7, 0], [0.24, 0.45, 1], rc);                   // armco (default): 4 cm proud of a hoarding (0.16) on its line
            }
          },
          { kind: "guardrail", k, side });
      }, `guardrail|${side}|${gap}|${postKey}|${railKey}|${railCol.join(",")}`);
    };
    // Stacked-tyre barrier with a coloured conveyor-belt cap.
    //   opts: { style: "stack"(default) | "tecpro" | "airfence", tyreCol }
    const tyreWall = (s0, s1, side, gap, capCol, opts) => {
      const st = (opts && opts.style) || kitOf("tyre", "stack");
      if (alreadyLaid("tyreWall", s0, s1, side, gap, st + "|" + (capCol || []).join(","))) return;
      ctx.noteSpan("tyreWall", s0, s1, side, gap);
      recordBarrier(s0, s1, side, gap);
      // Keys and tints hoisted for the reason written out over `fence` above.
      const tyre = (opts && opts.tyreCol) || [0.10, 0.10, 0.11];
      const cap = capCol || [0.9, 0.9, 0.92];
      // The key names every colour the model draws: tecpro/airfence paint the BODY
      // `cap` and the top strip `tyre`, the plain stack the reverse. A key that
      // omitted one let the circuit's first wall colour every later one.
      const slab = st === "tecpro" || st === "airfence";
      const stackKey = `tyre-stack|${st}|${tyre.join(",")}` + (slab ? `|${cap.join(",")}` : "") + (HI ? "|hi" : "");
      // The belt is one box in one colour: the node carries it, so every cap colour shares a model.
      const beltCol = slab ? tyre : cap;
      const capKey = `tyre-cap|${st}`;
      const capHeight = st === "tecpro" ? 0.98 : st === "airfence" ? 1.14 : 0.95;
      // A belt runs along the offset row of stacks. On an inside bend those
      // centres can be metres closer together than the centreline stations.
      // Put each end at the shared midpoint between neighbouring stack tops.
      const tops = new Map();
      const stackTop = (k) => {
        k = (k + n) % n;
        if (!tops.has(k)) {
          const a = anchor(k, side, gap);
          tops.set(k, vadd(a.c, a.u, capHeight));
        }
        return tops.get(k);
      };
      // TecPro blocks are flat-topped: on an inside bend neighbours overlap and their
      // tops lay coplanar (Shanghai, 0.7 mm). Every other block sits MIN_SEP lower (#7910).
      let blk = 0;
      along(s0, s1, 3.4, (k, spacing) => {
        const p = anchor(k, side, gap);
        if (SceneryGuards.refuseOnRoad(ctx, "tyreWall", p.c[0], p.c[2], 1.0, () => `tyreWall SUPPRESSED at k=${k} side=${side}: gap=${gap}`)) {
          return;
        }
        // Same split as guardrail: fixed tyre stack, length-scaled conveyor cap.
        const drop = st === "tecpro" && (blk++ & 1) ? TrackGeom.MIN_SEP : 0;
        const place = { o: drop ? vadd(p.c, p.u, -drop) : p.c, r: p.r, u: p.u, t: p.t };
        ctx.instance(stackKey, place,                                           // base sunk
          (rec) => {
            if (HI && st === "tecpro") {
              // TecPro block: chamfered vertical edges (two crossed boxes), the moulded
              // strap bands and the steel pin cap (~1.5 x 1.2 x 0.6 m blocks, strapped).
              // The body runs 5 cm deeper than a flush base (y 0.175, h 1.25, top unmoved): at
              // 2 cm a sloped verge still put Monza's under a hut base 12 mm away (flatCoplanar, #7910).
              rec.box([0, 0.175, 0], [1.5, 1.25, 1.44], cap);
              rec.box([0, 0.175, 0], [1.36, 1.25, 1.6], cap);
              const band = [cap[0] * 0.72, cap[1] * 0.72, cap[2] * 0.74];
              for (const y of [0.02, 0.50]) rec.box([0, y, 0], [1.54, 0.12, 1.48], band);
              rec.box([0, 0.86, 0], [1.5, 0.14, 1.6], tyre);
              rec.cyl([0, 0.93, 0.62], 0.07, 0.06, [0.35, 0.36, 0.38], 6);
            } else if (HI && st === "airfence") {
              rec.frustum([0, -0.35, 0], 1.05, 0.72, 1.45, cap, 12);
              const seam = [cap[0] * 0.8, cap[1] * 0.8, cap[2] * 0.8];
              rec.frustum([0, 0.15, 0], 0.92, 0.88, 0.06, seam, 12);
              rec.frustum([0, 0.60, 0], 0.81, 0.78, 0.06, seam, 12);
            } else if (HI) {
              // Three columns of bolted tyres in a triangle: tread bands round a dark core,
              // each band a little off the last so the stack reads as tyres, not a drum.
              const core = [tyre[0] * 0.55, tyre[1] * 0.55, tyre[2] * 0.55];
              for (const [x, z] of [[-0.42, -0.48], [-0.42, 0.48], [0.42, 0]]) {
                rec.cyl([x, -0.35, z], 0.30, 1.25, core, 6);
                for (let i = 0; i < 4; i++)
                  rec.cyl([x + (i & 1 ? 0.02 : -0.02), -0.33 + i * 0.31, z], 0.55, 0.25, tyre, 7);
              }
            } else if (st === "tecpro") {
              rec.box([0, 0.175, 0], [1.5, 1.25, 1.6], cap);
              rec.box([0, 0.86, 0], [1.5, 0.14, 1.6], tyre);
            } else if (st === "airfence") {
              rec.frustum([0, -0.35, 0], 1.05, 0.72, 1.45, cap, 8);
            } else {
              rec.cyl([0, -0.35, 0], 1.0, 1.25, tyre, 7);                       // stack (default)
            }
          },
          { kind: "tyreWall", k, side });
        const step = Math.round(spacing / ds);
        const prev = stackTop(k - step), next = stackTop(k + step);
        const top = stackTop(k);
        const chord = next.map((v, i) => (v - prev[i]) / 2);
        const length = Math.hypot(...chord);
        if (length < 1e-6) return;
        const t = norm(chord), r = norm(cross(t, p.u)), u = norm(cross(r, t));
        const o = top.map((v, i) => v / 2 + (prev[i] + next[i]) / 4);
        ctx.instance(capKey, { o, r, u, t, s: [1, 1, length], col: beltCol },
          (rec) => {
            const NC = TrackGraph.NODE_COLOR;
            if (st === "tecpro") rec.box([0, 0, 0], [1.7, 0.16, 1], NC);
            else if (st === "airfence") rec.box([0, 0, 0], [1.5, 0.14, 1], NC);
            else rec.box([0, 0, 0], [2.0, 0.3, 1], NC);
          },
          { kind: "tyreWall", k, side });
      }, `tyreWall|${side}|${gap}|${stackKey}|${capKey}|${beltCol.join(",")}`);
    };
    const gantry = (s, h, col, opts) => {
      const st = (opts && opts.style) || kitOf("gantry", "box");
      const k = M4.wrapIndex(s * n, n), c = col || [0.16, 0.16, 0.19];
      const aL = anchor(k, -1, 1.5), aR = anchor(k, 1, 1.5), u = aL.u;
      const beam = [px[k] + u[0] * h, py[k] + u[1] * h, pz[k] + u[2] * h];
      const housing = vadd(beam, u, -0.62);   // the lamp housing's centre (below)
      // `lamp`/`face` name the start lamps' row exactly: the measured bounds
      // the registry swaps in (rounded to 0.1 m, the AABB of whatever was
      // emitted near it) sank the row inside the housing on five circuits and
      // put Jeddah's 7.5 m off the road's centre, inside a portal leg.
      ctx.note("gantry", [(aL.c[0] + aR.c[0]) / 2, aL.c[1] + h / 2,
                          (aL.c[2] + aR.c[2]) / 2],
               [Math.hypot(aR.c[0] - aL.c[0], aR.c[2] - aL.c[2]), h, 1],
               { k, side: 0, lamp: housing, face: 0.30 });   // side 0 = straddles the road
      const b = [aL.r, u, aL.t];
      const uy = Math.max(0.5, u[1]);
      const legH = (aC) => (h - 0.45) + (py[k] - aC[1]) / uy + 0.3;   // +0.3 into the beam
      const mast = (aC, basis) => {
        const L = legH(aC);
        if (st === "truss") {
          // Four slim uprights on a square, X-braced — a real lattice mast.
          for (const [dr, dt] of [[-1, -1], [-1, 1], [1, -1], [1, 1]])
            addCyl(out, vadd(vadd(aC, basis[0], dr * 0.55), basis[2], dt * 0.55),
              0.11, L, c, 4, basis);
          for (let i = 0; i < Math.max(2, Math.floor(L / 3)); i++)
            addBox(out, vadd(aC, basis[1], (i + 0.5) * (L / Math.max(2, Math.floor(L / 3)))),
              [1.3, 0.10, 1.3], c, basis);
        } else if (st === "portal") {
          addBox(out, vadd(aC, basis[1], L / 2), [1.5, L, 1.1], c, basis);      // solid leg
          addBox(out, vadd(aC, basis[1], L - 1.2), [2.2, 1.0, 1.5], c, basis);  // haunch
        } else if (st === "scaffold") {
          for (const dt of [-0.5, 0.5])
            addCyl(out, vadd(aC, basis[2], dt), 0.09, L, c, 4, basis);
          for (let i = 0; i < Math.max(2, Math.floor(L / 2.2)); i++)
            addBox(out, vadd(aC, basis[1], (i + 0.5) * (L / Math.max(2, Math.floor(L / 2.2)))),
              [0.16, 0.10, 1.3], c, basis);
        } else if (st === "cantilever") {
          addCyl(out, aC, 0.42, L, c, 8, basis);                                 // single fat mast
          addBox(out, vadd(vadd(aC, basis[1], L * 0.72), basis[0], 0),
            [1.0, 0.5, 0.9], c, basis);                                          // boom root
        } else {
          addCyl(out, aC, 0.3, L, c, 6, basis);                                  // box (default)
        }
        if (!HI) return;
        // Hi: the truss's faces get their diagonals (real-section members, alternating
        // so each bay reads as a Warren panel) and every leg stands on a bolted base plate.
        const plate = [c[0] * 0.8, c[1] * 0.8, c[2] * 0.85];
        if (st === "truss" || st === "scaffold") {
          const e = st === "truss" ? 0.55 : 0.5;
          const nb = Math.max(2, Math.floor(L / (st === "truss" ? 3 : 2.2)));
          const P = (dr, dt, y) => vadd(vadd(vadd(aC, basis[0], dr * e), basis[2], dt * e), basis[1], y);
          for (let i = 0; i < nb; i++) {
            const y0 = i * L / nb, y1 = (i + 1) * L / nb, f = (i & 1) ? 1 : -1;
            if (st === "scaffold") { strutBox(P(0, -f, y0), P(0, f, y1), 0.08, c, basis[0]); continue; }
            for (const g of [-1, 1]) {
              strutBox(P(g, -f, y0), P(g, f, y1), 0.08, c, basis[0]);   // the two r faces
              strutBox(P(-f, g, y0), P(f, g, y1), 0.08, c, basis[2]);   // the two t faces
            }
          }
          addBox(out, vadd(aC, basis[1], 0.03), [2 * e + 0.5, 0.06, 2 * e + 0.5], plate, basis);
        } else {
          addBox(out, vadd(aC, basis[1], 0.03), [1.6, 0.06, 1.6], plate, basis);   // base plate
          for (const [dr, dt] of [[-1, -1], [-1, 1], [1, -1], [1, 1]])
            addCyl(out, vadd(vadd(aC, basis[0], dr * 0.62), basis[2], dt * 0.62), 0.05, 0.12, plate, 6, basis);
          if (st !== "portal") addCyl(out, vadd(aC, basis[1], L * 0.5), (st === "cantilever" ? 0.42 : 0.3) + 0.05, 0.18, plate, 8, basis);
        }
      };
      // A cantilever gantry hangs from ONE side — that is its whole silhouette.
      mast(aL.c, b);
      if (st !== "cantilever") mast(aR.c, [aR.r, u, aR.t]);
      // Each leg is solid at hw+1.5: a POST (buildProps), so a car stops at its
      // face from whichever side it arrives — never a blockAt, which walled off
      // the run-off behind it (e39c2c2e5). Half-widths at wheel height.
      if (post) {
        const legX = { truss: 0.66, portal: 0.75, scaffold: 0.09, cantilever: 0.42, box: 0.3 }[st] || 0.3;
        const legZ = { truss: 0.66, portal: 0.55, scaffold: 0.65, cantilever: 0.42, box: 0.3 }[st] || 0.3;
        post(k, -1, 1.5, legX, legZ);
        if (st !== "cantilever") post(k, 1, 1.5, legX, legZ);
      }
      // Span legs: half-width + 1.5 m clearance each side + 1 m past each mast.
      overheadSpan({
        id: `gantry-${k}`, frac: s, clearance: h - 0.45,
        thickness: 0.9, depth: 1.4, span: hw[k] * 2 + 5,
        color: c,
        // A cantilever plants its own single mast above; the span's default
        // pair of legs would double it and grow one on the open side (#3280).
        supports: st !== "cantilever" && opts?.spanSupports !== false,
      });
      // One dark housing bar under the beam's centre: the five lamps
      // js/race/start-lights.js lights during the countdown sit proud of its
      // grid-facing face (5 × 0.9 m pitch, 0.62 m below the beam's centre —
      // the record's `lamp`/`face` above). Before 2026-10-01 these were three
      // spread grey boxes with nothing driving them.
      const gl = NIGHT ? [0.30, 0.31, 0.34] : [0.16, 0.16, 0.19];
      RAW.addBox(out, housing, [4.9, 0.45, 0.5], gl, b);
    };
    // A double-sided quad off a pole: cloth that waves (MAT.FLAG), or `still`
    // — a rigid board, flat material, no wave.
    const flagQuad = (c, t, u, w, h, col, still) => {
      const nv = norm(cross(t, u));   // face normal (shared by both sides)
      const push = (reverse) => {
        const base = out.pos.length / 3;
        for (const [ft, fu] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
          out.pos.push(c[0] + t[0] * ft * w + u[0] * fu * h,
                       c[1] + t[1] * ft * w + u[1] * fu * h,
                       c[2] + t[2] * ft * w + u[2] * fu * h);
          out.nrm.push(nv[0], nv[1], nv[2]);
          out.col.push(col[0], col[1], col[2]);
          out.mat.push(still ? 0 : MAT.FLAG + ft * 0.4);   // per-vertex wave weight in the fraction
        }
        if (reverse) out.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
        else out.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      };
      push(false); push(true);   // both windings → visible from either side
    };
    const MARSHAL_PANEL = [0.06, 0.06, 0.07];   // an unlit LED light panel
    // Each style's trackward half-width at car height (walls, poles, door,
    // board; eaves overhang above a car). `gap` is the hut's CENTRE (anchor),
    // so the car must stop this much short of it: blocked at `gap` itself, a
    // car drove 1.0-1.5 m into every post (#5998).
    const MARSHAL_HALF = { cabin: 1.1, container: 1.25, kiosk: 1.02, bunker: 1.5, tent: 1.16, tower: 1.09, watchtower: 1.05, hut: 1.18 };
    const marshalPost = (k, side, gap, opts) => {
      const st = (opts && opts.style) || kitOf("marshal", "hut");
      const p = anchor(k, side, gap), b = [p.r, p.u, p.t];
      if (SceneryGuards.refuseOnRoad(ctx, "marshalPost", p.c[0], p.c[2], 3, () => `marshalPost SUPPRESSED at k=${k} side=${side}: gap=${gap}`)) {
        return;
      }
      // The post's signal panel hangs off the pole at the back of the hut: an
      // FIA light panel, DARK — it shows nothing under green running, and
      // js/race/marshal-panels.js lights it (the record's `panel` point, just
      // proud of its track-facing side) when race control shows a flag. Until
      // 2026-10-04 this was a waving cloth flag coloured by hash(k) — yellow on
      // ~72 % of posts, blue on the rest — standing yellows all race long.
      //
      // POLE_LAT 1.12 (was 1.4): the hut's back face is at |r|=1.1, so the
      // 8 cm pole overlaps the wall AABB. At 1.4 m the pole + panel were a
      // separate unsupported cluster (monaco 6, spa 2, brands_hatch — ground-
      // audit 2026-10-07): hillside terrain under the offset foot sat
      // 0.28-0.40 m below the sink, and the roof styles below left a
      // > GAP (0.15 m) air gap over the wall so support never reached them.
      const POLE_LAT = 1.12;
      const polePos = vadd(p.c, p.r, side * POLE_LAT), panelAt = vadd(polePos, p.u, 3.3);
      const panel = vadd(vadd(vadd(panelAt, p.t, 0.525), p.u, 0.31), p.r, -side * 0.12);
      const postRec = ctx.note("marshalPost", [p.c[0], p.c[1] + 1.2, p.c[2]], [1.2, 2.4, 1.2], { k, side, panel });
      const roof = (opts && opts.roofCol) || [0.95, 0.55, 0.08];
      const landed = ctx.instance(`marshalPost|${st}|${side}|${roof.join(",")}`,
        { o: p.c, r: p.r, u: p.u, t: p.t }, (rec) => {
        // Explicit mat 0: an unstamped op inherited whatever a circuit closure
        // left in out._mat (zandvoort's stage: METAL/FABRIC) inline, while the
        // instanced canonical mesh drew 0 (graph-parity matInherit).
        rec.mat(0);
        if (st === "cabin") {                          // timber lean-to, open front
          rec.box([0, 1.0, 0], [2.0, 2.8, 2.6], [0.52, 0.40, 0.28]); // top 2.4
          // Seat on the wall (was 2.7 → 0.30 m air gap). Eaves 2.2×2.4 (was
          // 2.6×2.8): the larger prism at the seated height clipped a fold-
          // nearby spectatorHill tread on anderstorp (severe 1.00 m @0.831).
          rec.prism([0, 2.30, 0], [2.2, 1.0, 2.4], roof);
          // Open-front board: sunk and thickened into the wall. At [1.0, 0.9]
          // × 0.12 m it hung 0.45 m off the ground and lost the wall AABB on
          // Spa's banked cabin posts (gap 0.15–0.16 m, ground-audit 2026-10-07).
          rec.box([-side * 0.95, 0.55, 0], [0.22, 1.8, 2.6], [0.40, 0.31, 0.22]);
        } else if (st === "container") {               // shipping container
          rec.box([0, 1.0, 0], [2.4, 2.6, 5.4], [0.28, 0.44, 0.40]);
          rec.box([0, 1.0, 0], [2.5, 1.0, 5.5], [0.22, 0.37, 0.34]);   // rib band
          rec.box([-side * 1.2, 1.0, 1.4], [0.10, 2.0, 1.8], roof);
        } else if (st === "kiosk") {                   // glazed booth, thin canopy
          for (const [dr, dt] of [[-1, -1], [-1, 1], [1, -1], [1, 1]])
            rec.cyl([dr * 0.95, -0.35, dt * 0.95], 0.07, 2.9, [0.55, 0.56, 0.60], 4);
          rec.box([0, 1.5, 0], [1.9, 1.5, 1.9], [0.32, 0.44, 0.52]); // top 2.25
          // Seat into the wall (≥ GAP) but keep the canopy TOP clear of the
          // wall's top plane by MIN_SEP — a flush 2.25/2.25 pair was 7 flat
          // coplanar spots on Suzuka's kiosk posts (ground-audit 2026-10-07).
          rec.box([0, 2.20, 0], [2.6, 0.20, 2.6], roof);             // 2.10..2.30; was 2.6 float / 2.17 flush
        } else if (st === "bunker") {                  // half-buried concrete cell
          rec.box([0, 0.55, 0], [3.0, 1.9, 3.0], [0.70, 0.70, 0.67]);
          rec.box([-side * 1.5, 0.95, 0], [0.14, 0.5, 2.2], [0.12, 0.13, 0.15]);
          rec.box([0, 1.6, 0], [3.4, 0.3, 3.4], roof);
          rec.box([side * 1.9, 0.25, 0], [1.6, 1.0, 3.4], [0.44, 0.40, 0.28]);
        } else if (st === "tent") {                    // fabric awning on poles
          for (const [dr, dt] of [[-1, -1], [-1, 1], [1, -1], [1, 1]])
            rec.cyl([dr * 1.1, -0.35, dt * 1.1], 0.06, 2.7, [0.60, 0.61, 0.64], 4);
          rec.mat(MAT.FABRIC);
          rec.prism([0, 2.25, 0], [2.8, 0.8, 2.8], roof);            // was 2.6: fabric sat above the pole tops
          rec.mat(0);
        } else if (st === "tower") {                   // raised platform + ladder
          for (const [dr, dt] of [[-1, -1], [-1, 1], [1, -1], [1, 1]])
            rec.cyl([dr * 1.0, -0.35, dt * 1.0], 0.09, 3.6, [0.46, 0.47, 0.50], 4);
          rec.box([0, 3.3, 0], [2.6, 0.2, 2.6], [0.62, 0.63, 0.66]); // deck top 3.4
          rec.box([0, 3.35, 0], [2.6, 0.9, 0.10], roof);             // was 3.9: rail floated 5 cm over the deck
          rec.box([side * 1.3, 1.6, 0], [0.10, 3.4, 0.6], [0.46, 0.47, 0.50]);
        } else if (st === "watchtower") {              // white cabin raised on legs (Zandvoort, Red Bull Ring)
          // Roof top 3.16 stays under the signal panel's 3.3 m foot, so the
          // panel behind the cabin still shows over it (#7760 B6).
          const white = [0.93, 0.94, 0.95];
          // Legs carry the cabin floor directly: no deck or ladder boxes, which
          // cost +0.56 % instanced tris on zandvoort's phone census (#7995).
          for (const [dr, dt] of [[-1, -1], [-1, 1], [1, -1], [1, 1]])
            rec.cyl([dr * 0.85, -0.35, dt * 0.85], 0.08, 1.85, white, 4);   // top 1.50, into the cabin
          rec.box([0, 2.2, 0], [2.0, 1.7, 2.0], white);                     // cabin 1.35..3.05
          rec.box([-side * 1.02, 2.45, 0], [0.06, 0.6, 1.6], [0.20, 0.27, 0.34]); // trackward window band
          rec.box([0, 3.08, 0], [2.4, 0.16, 2.4], roof);                     // flat roof 3.00..3.16
        } else {                                       // hut (default): pitched roof + door + window
          rec.box([0, 1.1, 0], [2.2, 3.0, 2.2], [0.85, 0.86, 0.88]);   // wall block, base sunk 0.4, top at 2.6
          // Seat the prism ≥ 15 cm into the wall so banked world AABBs still
          // touch (ground-audit TOUCH=0.05 / GAP=0.15); 2.55 left only 5 cm.
          rec.prism([0, 2.40, 0], [2.6, 1.0, 2.6], roof);
          rec.box([-side * 1.12, 0.55, 0], [0.12, 1.3, 0.9], [0.20, 0.21, 0.24]); // trackward doorway, proud of the face
          rec.box([-side * 1.12, 1.8, 0.6], [0.08, 0.6, 0.6], [0.34, 0.46, 0.55]); // window pane
        }
        // Pole against the back face; foot sunk 1.0 m so a lateral grade drop
        // of up to ~0.65 m still grounds it (was -0.35 / 4.35 → top still 4.0).
        rec.cyl([side * POLE_LAT, -1.0, 0], 0.08, 5.0, [0.4, 0.4, 0.42], 4);
        // Short arm so every style's wall half-width (cabin 1.0 … bunker 1.5)
        // still chains support to the pole under the AABB touch test.
        rec.box([side * (POLE_LAT * 0.5), 1.55, 0], [POLE_LAT, 0.14, 0.14], [0.4, 0.4, 0.42]);
      }, { kind: "marshalPost", k, side });
      // A hut the graph dropped whole ships nothing: no record, no panel, no
      // lamp and no blockAt for a car to stop at in empty air (#7243 3a),
      // and no HI plinth/jambs/rungs either (#12422 D2).
      if (!landed) { if (ctx.unnote) ctx.unnote(postRec); return; }
      // Hi: framed door and window with a sill, eaves fascia, a concrete plinth; the tower
      // gets a guard rail round its deck and ladder rungs. One extra model per style + side.
      if (HI) ctx.instance(`marshalPost-hi|${st}|${side}|${roof.join(",")}`,
        { o: p.c, r: p.r, u: p.u, t: p.t }, (rec) => {
        rec.mat(0);
        const d = -side, trim = [0.30, 0.31, 0.34], conc = [0.62, 0.62, 0.60];
        if (st === "hut") {
          rec.box([0, 0, 0], [2.5, 0.2, 2.5], conc);
          for (const z of [-0.5, 0.5]) rec.box([d * 1.15, 0.6, z], [0.16, 1.4, 0.08], trim);   // door jambs
          rec.box([d * 1.15, 1.25, 0], [0.16, 0.10, 1.08], trim);                              // door head
          for (const y of [1.47, 2.13]) rec.box([d * 1.15, y, 0.6], [0.06, 0.06, 0.72], trim);
          for (const z of [0.27, 0.93]) rec.box([d * 1.15, 1.8, z], [0.06, 0.6, 0.06], trim);
          rec.box([d * 1.17, 1.44, 0.6], [0.16, 0.05, 0.80], conc);                           // sill
          for (const x of [-1.32, 1.32]) rec.box([x, 2.42, 0], [0.06, 0.16, 2.7], roof);      // fascia
        } else if (st === "tower") {
          const rail = [0.62, 0.63, 0.66];
          for (const z of [-1.27, 1.27]) rec.box([0, 4.30, z], [2.6, 0.05, 0.05], rail);
          for (const x of [-1.27, 1.27]) rec.box([x, 4.30, 0], [0.05, 0.05, 2.6], rail);
          for (const [x, z] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) rec.box([x * 1.27, 3.85, z * 1.27], [0.05, 0.9, 0.05], rail);
          for (let y = 0.3; y < 3.35; y += 0.3) rec.box([side * 1.38, y, 0], [0.06, 0.04, 0.5], rail);   // rungs
        } else {
          rec.box([0, 0, 0], st === "container" ? [2.7, 0.2, 5.7] : [3.0, 0.2, 3.0], conc);
        }
      }, { kind: "marshalPost", k, side });
      flagQuad(panelAt, p.t, p.u, 1.05, 0.62, MARSHAL_PANEL, true);
      if (NIGHT) addBox(out, vadd(polePos, p.u, 4.12), [0.24, 0.24, 0.24], [1.32, 0.72, 0.28], b);
      // Solid hut, stopped at its INNER FACE, over at least one node either
      // side: blockAt is node-granular and a hut 8-10 m out on a curve
      // projects onto the NEIGHBOURING node, whose limit stayed the 9 m
      // default, so a car drove into it from there (#5998). The hut does not
      // move: set back by its half-width it clipped circuit bushes and
      // spectator-hill treads on six circuits.
      blockAt(k, side, gap - (MARSHAL_HALF[st] || MARSHAL_HALF.hut), Math.max(1.3, ds));
    };
    const cameraTower = (k, side, gap, opts) => {
      opts = opts || {};
      const h = Math.max(5, Math.min(40, opts.h != null ? opts.h : 14));
      const col = opts.col || [0.40, 0.42, 0.46];
      const p = anchor(k, side, gap), b = [p.r, p.u, p.t];
      const legR = 1.1;
      // Full-footprint guard: the tower is a ~2.6 m square mass rising the whole
      // height, so test the box, never a single point.
      if (rejBox(vadd(p.c, p.u, h / 2), [legR * 2 + 0.6, h, legR * 2 + 0.6], b)) {
        ctx.noteSuppressed("cameraTower", `cameraTower SUPPRESSED at k=${k} side=${side}: gap=${gap}`);
        return;
      }
      const cst = opts.style || kitOf("camera", "lattice");
      if (cst === "monopole") {
        // One tapered shaft — the modern broadcast mast. Cheapest form here.
        addFrustum(out, vadd(p.c, p.u, -0.4), 0.46, 0.24, h + 0.8, col, 8, b);
      } else if (cst === "scaffold") {
        for (const sr of [-1, 1]) for (const st of [-1, 1])
          addCyl(out, vadd(vadd(vadd(p.c, p.r, sr * legR * 0.7), p.t, st * legR * 0.7),
            p.u, -0.4), 0.09, h + 0.8, col, 4, b);
        for (let i = 1; i < Math.max(2, Math.round(h / 2.2)); i++)
          addBox(out, vadd(p.c, p.u, (i / Math.max(2, Math.round(h / 2.2))) * h),
            [legR * 1.5, 0.09, legR * 1.5], col, b);
      } else {
        for (const sr of [-1, 1]) for (const st of [-1, 1]) {
          const foot = vadd(vadd(p.c, p.r, sr * legR), p.t, st * legR);
          addCyl(out, vadd(foot, p.u, -0.4), 0.13, h + 0.8, col, 4, b);   // base-anchored: -0.4 → h+0.4
        }
        // X-bracing every ~3 m — what makes a lattice read as a lattice.
        const bays = Math.max(1, Math.round(h / 3));
        for (let i = 1; i < bays; i++) {
          const y = (i / bays) * h;
          for (const sr of [-1, 1])
            addBox(out, vadd(vadd(p.c, p.r, sr * legR), p.u, y), [0.1, 0.12, legR * 2], col, b);
          for (const st of [-1, 1])
            addBox(out, vadd(vadd(p.c, p.t, st * legR), p.u, y), [legR * 2, 0.12, 0.1], col, b);
        }
        if (HI) {
          // Hi: a K-free Warren lattice — one diagonal per bay per face, alternating —
          // and a bolted base plate under every leg.
          const P = (dr, dt, y) => vadd(vadd(vadd(p.c, p.r, dr * legR), p.t, dt * legR), p.u, y);
          for (let i = 0; i < bays; i++) {
            const y0 = i / bays * h, y1 = (i + 1) / bays * h, f = (i & 1) ? 1 : -1;
            for (const g of [-1, 1]) {
              strutBox(P(g, -f, y0), P(g, f, y1), 0.08, col, p.r);
              strutBox(P(-f, g, y0), P(f, g, y1), 0.08, col, p.t);
            }
          }
          for (const sr of [-1, 1]) for (const st of [-1, 1])
            addBox(out, vadd(P(sr, st, 0), p.u, 0.03), [0.5, 0.06, 0.5], [col[0] * 0.8, col[1] * 0.8, col[2] * 0.8], b);
        }
      }
      // Platform + seated track-facing guard panel supporting the camera head.
      addBox(out, vadd(p.c, p.u, h), [3.0, 0.2, 3.0], [0.52, 0.54, 0.58], b);
      addBox(out, vadd(vadd(p.c, p.r, -side * 1.4), p.u, h + 0.55), [0.09, 0.90, 3.0], opts.railCol || [0.70, 0.72, 0.76], b);
      // Camera head on a short boom, pointing back over the track.
      const head = vadd(vadd(p.c, p.u, h + 0.85), p.r, -side * (opts.boom != null ? opts.boom : 1.1));
      addBox(out, head, [0.75, 0.45, 0.5], [0.12, 0.12, 0.14], b);
      addCyl(out, vadd(head, p.r, -side * 0.42), 0.16, 0.3, [0.06, 0.06, 0.08], 6,
             [p.u, p.r, p.t]);
      blockAt(k, side, gap, legR + 0.4);
    };

    const sponsorHoarding = (s0, s1, side, gap, opts) => {
      opts = opts || {};
      const h = opts.h != null ? opts.h : 1.15;
      const step = opts.step || 9;
      const postCol = opts.postCol || [0.24, 0.25, 0.28];
      const hst = opts.style || kitOf("hoarding", "panel");
      const pal = (opts.palette && opts.palette.length) ? opts.palette : [
        [0.86, 0.16, 0.14], [0.94, 0.92, 0.90], [0.10, 0.34, 0.72],
        [0.96, 0.76, 0.06], [0.12, 0.52, 0.30], [0.16, 0.17, 0.20],
      ];
      // `stripe`: a band across the board face, the two-tone wordmark band of a
      // real board as flat colour (no logos, no names; #7760 B6). `true` picks
      // a contrasting palette colour (the lightest on a dark board, else the
      // darkest); an [r,g,b] sets it.
      const lum = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
      const byLum = pal.slice().sort((a, b) => lum(a) - lum(b));
      const stripeOf = (col) => Array.isArray(opts.stripe) ? opts.stripe
        : lum(col) > 0.6 ? byLum[0] : (lum(byLum[byLum.length - 1]) > 0.6 ? byLum[byLum.length - 1] : [0.94, 0.93, 0.90]);
      // One band over the face: 3 cm proud of each face (TrackGeom MIN_SEP; 1.5 cm
      // z-fought from 275 m, coplanar-audit on zandvoort, #7995) so it reads on
      // both faces, and shorter than the panel so no end face is coplanar.
      const band = (b, bc, depth, bh, len, col) =>
        addBox(out, vadd(bc, b[1], bh * 0.06), [depth + 0.06, bh * 0.32, len * 0.97], stripeOf(col), b);
      // The sponsor's wordmark on the track face (#15313): inside the stripe where the board has one.
      const mark = (p, k, bc, depth, bh, len, col) => {
        if (!ctx.adMark) return;
        const s = opts.stripe && hst !== "led";
        ctx.adMark({ c: vadd(vadd(bc, p.r, -side * (depth / 2 + (s ? 0.03 : 0))), p.u, s ? bh * 0.06 : 0), n: p.r.map((v) => -side * v),
          u: p.u, t: p.t, w: len, h: s ? bh * 0.32 : bh, bg: s ? stripeOf(col) : col, k, side });
      };
      let idx = 0;
      along(s0, s1, step, (k, spacing) => {
        const p = anchor(k, side, gap), b = [p.r, p.u, p.t];
        const panel = spacing * 0.92;
        const c = vadd(p.c, p.u, 0.45 + h / 2);
        if (rejBox(c, [0.16, h, panel], b)) return;
        const col = pal[idx % pal.length];
        if (hst === "banner") {                       // fabric slung between masts
          out._mat = MAT.FABRIC;
          addBox(out, vadd(c, p.u, 0.35), [0.08, h * 1.15, panel * 0.94], col, b);
          if (opts.stripe) band(b, vadd(c, p.u, 0.35), 0.08, h * 1.15, panel * 0.94, col);
          mark(p, k, vadd(c, p.u, 0.35), 0.08, h * 1.15, panel * 0.94, col);
          out._mat = 0;
          // Masts footed in the ground (sunk 0.3 m) up to the same h + 1.9 m
          // top: they started 0.5 m up, so every banner floated (jacarepagua).
          for (const st of [-1, 1])
            addCyl(out, vadd(vadd(p.c, p.t, st * panel * 0.47), p.u, -0.3), 0.07, h + 2.2, postCol, 4, b);
        } else if (hst === "barrierTop") {            // bolted to the armco, no posts
          addBox(out, vadd(c, p.u, 0.35), [0.14, h * 0.9, panel], col, b);
          if (opts.stripe) band(b, vadd(c, p.u, 0.35), 0.14, h * 0.9, panel, col);
          mark(p, k, vadd(c, p.u, 0.35), 0.14, h * 0.9, panel, col);
        } else if (hst === "double") {                // two-tier board
          addBox(out, c, [0.16, h, panel], col, b);
          if (opts.stripe) band(b, c, 0.16, h, panel, col);
          mark(p, k, c, 0.16, h, panel, col);
          addBox(out, vadd(c, p.u, h * 0.92), [0.16, h * 0.8, panel], pal[(idx + 1) % pal.length], b);
          for (const st of [-1, 1])
            addBox(out, vadd(vadd(p.c, p.t, st * panel * 0.36), p.u, 0.22),
                   [0.13, 0.9, 0.14], postCol, b);
        } else if (hst === "led") {                   // continuous emissive ribbon
          const lit = NIGHT ? [Math.min(1.4, col[0] * 1.35 + 0.1), Math.min(1.4, col[1] * 1.35 + 0.1),
                               Math.min(1.4, col[2] * 1.35 + 0.1)] : col;
          addBox(out, c, [0.12, h, panel], lit, b);
          mark(p, k, c, 0.12, h, panel, lit);
          addBox(out, vadd(c, p.u, h * 0.56), [0.2, 0.12, panel], postCol, b);
          // Two slim legs inside the ribbon's depth: it had none and floated
          // 0.45 m up wherever it runs (sochi).
          for (const st of [-1, 1])
            addBox(out, vadd(vadd(p.c, p.t, st * panel * 0.36), p.u, 0.22),
                   [0.07, 0.9, 0.10], postCol, b);
        } else {
          addBox(out, c, [0.16, h, panel], col, b);
          if (opts.stripe) band(b, c, 0.16, h, panel, col);
          mark(p, k, c, 0.16, h, panel, col);
          // Two stubby posts holding the board clear of the ground.
          for (const st of [-1, 1])
            addBox(out, vadd(vadd(p.c, p.t, st * panel * 0.36), p.u, 0.22),
                   [0.13, 0.9, 0.14], postCol, b);
        }
        if (HI && (hst === "panel" || hst === "double")) {
          // Hi: the board's steel frame (rails and stiles proud of the print) and a raking
          // back strut behind each post, footed on the ground.
          const top = hst === "double" ? h * 0.92 + h * 0.4 : h / 2;
          for (const y of [-h / 2, top])
            addBox(out, vadd(c, p.u, y), [0.21, 0.07, panel + 0.05], postCol, b);
          for (const st of [-1, 1]) {
            addBox(out, vadd(vadd(c, p.t, st * (panel / 2 + 0.01)), p.u, (top - h / 2) / 2), [0.21, top + h / 2, 0.05], postCol, b);
            const at = vadd(p.c, p.t, st * panel * 0.36);
            strutBox(vadd(vadd(at, p.r, side * 0.12), p.u, 0.45 + h * 0.6), vadd(at, p.r, side * 0.9), 0.07, postCol, p.t);
          }
        }
        idx++;
      }, `hoarding|${side}|${gap}|${h}|${hst}|${step}${opts.stripe ? "|stripe" : ""}`);
    };

    // Grandstand spans and their crowd band: js/track/scenery/stands.js.
    const { bleacher, scaffoldStand, terrace, tieredBowl } = SceneryStands.create(ctx, along);

    const signDigit = (c, r, u, t, w, h, proud, col, digit) => {
      const segs = SIGN_DIGIT[digit] ?? SIGN_DIGIT[0];
      const base = vadd(c, r, proud);
      for (const name of segs) {
        const [x0, x1, y0, y1] = SIGN_SEG[name];
        const cc = vadd(vadd(base, t, (x0 + x1) / 2 * w - w / 2), u, (y0 + y1) / 2 * h - h / 2);
        addBox(out, cc, [0.03, (y1 - y0) * h, (x1 - x0) * w], col, [r, u, t]);
      }
    };
    const signBoard = (k, side, gap, kind, value) => {
      // The face looks back down the road at the car coming at it (#15322): its normal
      // is -t and it reads left to right along +r, whichever side it stands on. It used
      // to face across the track, where the driver saw its 5 cm edge (and, on the right,
      // mirrored digits). b is the anchor's basis turned a quarter about u.
      const p = anchor(k, side, gap), face = [-p.t[0], -p.t[1], -p.t[2]], b = [face, p.u, p.r];
      if (SceneryGuards.refuseOnRoad(ctx, "signBoard", p.c[0], p.c[2], 1.5, () => `signBoard SUPPRESSED at k=${k} side=${side}: gap=${gap}`)) {
        return;
      }
      const signRec = ctx.note("signBoard", [p.c[0], p.c[1] + 1, p.c[2]], [2.5, 2, 0.3], { k, side, board: kind, value });
      const postH = 1.35;
      const proud = 0.05;   // segment relief toward the viewer
      // The post goes up only under a face that stands: a refused face hands
      // the record back and leaves no bare post (#10152 m3, as billboard()).
      // The face is tested with the guard its addBox/addCyl applies, so the post
      // keeps its place in the stream, ahead of the face it carries.
      const post = (refused) => {
        if (refused) { if (ctx.unnote) ctx.unnote(signRec); return false; }
        addCyl(out, vadd(p.c, p.u, -0.3), 0.06, postH + 0.3, [0.55, 0.55, 0.58], 4, b);   // base sunk
        return true;
      };
      if (kind === "speed") {
        const R = 0.52, cc = vadd(p.c, p.u, postH + R);
        const db = [p.r, face, p.u];
        // The digits hang on the face: where the road guard culls the disc
        // (a pit or road footprint under it), they are skipped with it — 26
        // digits floated 1.1-1.8 m up on a bare post (indianapolis, qatar).
        if (!post(ctx.rejRad(cc, R, 0.05, db))) return;   // the rim stands: so do its post and record, whatever the face does
        if (addCyl(out, cc, R, 0.05, [0.85, 0.16, 0.14], 12, db) === false) return;       // red rim disc
        if (addCyl(out, vadd(cc, face, 0.02), R * 0.80, 0.05, [0.95, 0.95, 0.93], 12, db) === false) return;   // white face
        const digs = String(Math.max(10, Math.min(99, value || 80))).split("").map(Number);
        digs.forEach((d, i) => {
          const dc = vadd(cc, p.r, (i - (digs.length - 1) / 2) * 0.36);
          signDigit(dc, face, p.u, p.r, 0.34, 0.62, 0.06, [0.10, 0.10, 0.12], d);
        });
      } else if (kind === "braking") {
        const w2 = 1.3, h2 = 0.9, cc = vadd(p.c, p.u, postH + h2 / 2);
        if (!post(rejBox(cc, [0.05, h2, w2], b))) return;
        if (addBox(out, cc, [0.05, h2, w2], [0.92, 0.92, 0.90], b) === false) return;   // white panel face
        const nStripes = Math.max(1, Math.min(3, value || 2));
        const diagU = norm([p.u[0] + p.r[0], p.u[1] + p.r[1], p.u[2] + p.r[2]]);
        for (let i = 0; i < nStripes; i++) {
          const sx = (i - (nStripes - 1) / 2) * (w2 / (nStripes + 0.4));
          const sc = vadd(vadd(cc, p.r, sx), face, proud);
          addBox(out, sc, [0.02, h2 * 1.15, 0.16], [0.85, 0.15, 0.13], [face, diagU, p.r]);
        }
      } else {   // "corner" number board
        const w2 = 1.0, h2 = 0.85, cc = vadd(p.c, p.u, postH + h2 / 2);
        if (!post(rejBox(cc, [0.05, h2, w2], b))) return;
        if (addBox(out, cc, [0.05, h2, w2], [0.92, 0.92, 0.90], b) === false) return;
        const digs = String(Math.max(1, Math.min(99, value || 1))).split("").map(Number);
        digs.forEach((d, i) => {
          const dc = vadd(cc, p.r, (i - (digs.length - 1) / 2) * 0.38);
          signDigit(dc, face, p.u, p.r, 0.36, 0.58, proud, [0.10, 0.10, 0.12], d);
        });
      }
    };
    function ferrisWheel(k, side, dist, radius) {
      const r = [track.rx[k], track.ry[k], track.rz[k]];
      const tl = Math.hypot(track.tx[k], track.tz[k]) || 1;
      const tn = [track.tx[k] / tl, 0, track.tz[k] / tl];   // horizontal tangent
      const o = side * (hw[k] + dist);
      const cx = px[k] + r[0] * o, cz = pz[k] + r[2] * o;
      // Prefer the rendered terrain ribbon: closed-form groundYAt on Suzuka's
      // Motopia drop left the Circuit Wheel legs ~2.2 m clear of terrain while
      // the 38 m silhouette stayed correct. Silhouette unchanged — only the foot.
      const ty = typeof terrainYAt === "function" ? terrainYAt(cx, cz) : null;
      const gy = ty != null ? ty : groundYAt(k, dist, side);
      const hubY = gy + radius + 5;
      const hub = [cx, hubY, cz];
      for (const lo of [-3, 3]) {                            // support legs
        addBox(out, [cx + tn[0] * lo, gy + (hubY - gy) / 2 - 0.5, cz + tn[2] * lo],
               [1.6, hubY - gy + 0.4, 1.6], [0.32, 0.33, 0.38]);
      }
      addBox(out, hub, [3, 3, 3], [0.3, 0.3, 0.34]);         // hub
      const seg = 16;
      // NIGHT, not def.night — the same distinction already written up on
      // buildProps' bankZones note in tracks.js. `def.night` is the circuit's AUTHORED default; NIGHT is
      // this BUILD's value, which game.js overrides from raceTimeOfDay. Reading
      // the def gave abudhabi/baku/singapore/vegas a dark rim with neon cabins
      // in a forced-day session, and suzuka/montreal/zandvoort a bright daytime
      // wheel in a forced-night one. These were the last two def.night reads
      // outside the two sanctioned sites in tracks.js.
      const wheelCol = NIGHT ? [0.30, 0.31, 0.4] : [0.62, 0.63, 0.68];
      const rim = [];
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        rim.push([hub[0] + tn[0] * ca * radius, hub[1] + sa * radius, hub[2] + tn[2] * ca * radius]);
      }
      // `ax` shifts the member along the wheel AXIS. Every spoke and every rim
      // chord of a flat wheel otherwise sits on one plane, so all 32 members
      // share two face planes: adjacent chords meet at the rim and fight along
      // the joint, and the spokes fight wherever they cross near the hub
      // (5 circuits, 60 coplanar pairs, 2026-09-22). Alternating the members
      // ±6 cm is how a real wheel is built anyway — paired rims with the
      // bracing between them — and puts any remaining pair past 700 m.
      const strut = (p0, p1, thick, col, ax) => {
        const d = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
        const L = Math.hypot(d[0], d[1], d[2]) || 1;
        const up = [d[0] / L, d[1] / L, d[2] / L];
        let rr = norm(cross(up, tn)); if (!isFinite(rr[0])) rr = [1, 0, 0];
        const ff = norm(cross(up, rr));
        const o = ax || 0;
        addBox(out, [(p0[0] + p1[0]) / 2 + tn[0] * o, (p0[1] + p1[1]) / 2 + tn[1] * o, (p0[2] + p1[2]) / 2 + tn[2] * o],
               [thick, L, thick], col, [rr, up, ff]);
      };
      const HUB_R = 1.7;
      for (let i = 0; i < seg; i++) {
        const d = [rim[i][0] - hub[0], rim[i][1] - hub[1], rim[i][2] - hub[2]];
        const L = Math.hypot(d[0], d[1], d[2]) || 1;
        const root = [hub[0] + d[0] / L * HUB_R, hub[1] + d[1] / L * HUB_R,
                      hub[2] + d[2] / L * HUB_R];
        strut(root, rim[i], 0.28, wheelCol, i % 2 ? 0.06 : -0.06);                // spoke
        strut(rim[i], rim[(i + 1) % seg], 0.34, wheelCol, i % 2 ? -0.06 : 0.06);  // rim segment
      }
      for (let i = 0; i < seg; i++) {                        // cabins hung off the rim
        const cab = NIGHT
          ? [[0.95, 0.2, 0.5], [0.2, 0.85, 0.95], [0.95, 0.8, 0.2]][i % 3]
          : (i % 2 ? [0.9, 0.25, 0.25] : [0.95, 0.95, 0.98]);
        addBox(out, [rim[i][0], rim[i][1] - 1.5, rim[i][2]], [2.4, 2.2, 2.4], cab);
      }
      // solid base (legs + hub footprint) → stop the car before it on open tracks
      blockAt(k, side, dist - 0.8, 4);
    }

    return { along, wall, fence, catchFence, guardrail, tyreWall, gantry,
             marshalPost, cameraTower, sponsorHoarding, signDigit, signBoard,
             ferrisWheel,
             bleacher, scaffoldStand, terrace, tieredBowl };
  }

  return { create, fullLap };
})();
Object.freeze(SceneryStructures);
