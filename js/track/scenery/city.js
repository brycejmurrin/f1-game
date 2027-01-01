/* Apex 26 — SceneryCity: the city/building band of the buildProps composite-model toolkit — the shared neonFacade curtain wall, the building()/neonTower() massing… */
const SceneryCity = (function () {
  "use strict";

  const UNIT_BOX = "unit-box";
  const unitBox = (rec) => rec.box([0, 0, 0], [1, 1, 1], TrackGraph.NODE_COLOR);
  // A wall mass carries its facade material INTO the shared model: the canonical
  // mesh an instanced batch uploads has no `out._mat` register to inherit, so a
  // bare unit-box drew every city mass untextured in a browser (mat 0) while the
  // same mass replayed inline got its brick/stone/concrete layer (H27). One model
  // per material id keeps the batch count at the 3-4 facadeMat can return.
  const massBox = (mat) => (rec) => { rec.mat(mat); unitBox(rec); };
  // Every facade DETAIL (rail, mullion, pane, neon trim) has the same need: it
  // inherited out._mat / glassBuf._mat inline but drew mat 0 instanced (45,344
  // nodes fleet-wide, 2026-11-10). matBox(m) keys one model per material — the
  // register the target buffer holds at the call — so both paths agree.
  // tools/track/graph-parity.cjs asserts zero inherited-material nodes.
  const matKey = (m) => m ? UNIT_BOX + ":" + m : UNIT_BOX;
  const matBox = (m) => m ? massBox(m) : unitBox;
  // billboard-face styles whose model never reads `side` (the panel default does: its strut).
  const FACE_STYLES = new Set(["trivision", "arched", "led", "fascia", "banner", "monopole", "tower"]);
  // Each style's flat advert face, for the wordmark (#15313): [centre height over the face's foot,
  // height, half depth], as the boxes in billboard() below are drawn. trivision: the middle slat.
  const FACE_AD = { trivision: [1.65, 0.95, 0.21], arched: [1.6, 3.2, 0.15], led: [2.0, 3.4, 0.11], fascia: [1.35, 1.5, 0.12],
    banner: [2.2, 4.4, 0.05], monopole: [2.1, 4.2, 0.16], tower: [2.1, 4.2, 0.16], panel: [1.6, 2.9, 0.15] };
  // The facade surface's id fraction (create() FACADE_HD): exact in the half-float `mat` stream at every wall
  // id (1.25, 2.25, 13.25), under the 0.5 every fragment rounds at. tsl-lit.js FACADE_FRAC reads the same value.
  const FACADE_FRAC = 0.25;

  /** @param {SceneryCtx} ctx */
  function create(ctx) {
    const { out, glassBuf, def, theme, NIGHT, MAT, lod,
            seat,
            addBox, addCyl, addCone, addFrustum, addPrism, addPyramid,
            rejBox, blockAt, onTrack, hash, vadd, kitOf,
            anchor, along, massBlocked, massAdd, terrainYAt, treeInFootprint, norm } = ctx;
    Log.info("scenery", "scenery-city dress " + (def && def.id));
    const { WINTINTS, HOUSE_WALLS, HOUSE_ROOFS, MOTORHOME_BODY } = TrackSceneryData;

    // A unit-box facade detail, skipped when SceneryGuards.sunk says it is inside the hill.
    const detail = (spec, meta, opt) => {
      if (SceneryGuards.sunk(spec.o, [spec.r, spec.u, spec.t], spec.s, terrainYAt)) return 0;
      const m = ((opt && opt.buf) || out)._mat || 0;
      return ctx.instance(matKey(m), spec, matBox(m), meta, opt);
    };

    const facadeMat = (rgb) => {
      const r = rgb[0], g = rgb[1], b = rgb[2];
      const luma = (r + g + b) / 3;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const warm = r - b;
      if (r > g + 0.16 && warm > 0.12 && chroma > 0.14 && luma < 0.70) return MAT.BRICK;
      if (luma > 0.55 && chroma < 0.28 && warm > -0.04) return MAT.STONE;
      return MAT.CONCRETE;
    };

    // EXTREME props detail (TrackModels.propsHi; sources in models.js). The day facade grid gains
    // real depth: window jambs splitting each bay in the reveal between pane and spandrel rail,
    // a two-step cornice under the roofline, chamfered corner piers, and balconies on a hash.
    // Every piece is a detail() unit box (instanced, sunk-checked) or a guarded primitive.
    const HI = typeof TrackModels !== "undefined" && TrackModels.propsHi(ctx.track);   // VM harnesses may omit models.js
    // FACADE SURFACE (#7875 m4, #6515): a day wall MASS (not its rails, panes or mullions) carries its own surface
    // id, the wall material plus FACADE_FRAC in the id's fraction, the way FOLIAGE carries its sway weight. Every
    // fragment stage rounds the id, so GLX, WGX and a TLX program without the facade branch shade the wall as
    // its CONCRETE / BRICK / STONE layer exactly as before (pack layer included); TLX's desktop detail program
    // (tsl-lit.js FACADE_HD) reads the fraction and lays a storey/bay window grid on the faces no pane covers.
    // Built only at EXTREME props detail (propsHi, never a phone) on a circuit whose def opts in with
    // cityStyle.facadeHd (Monaco, Bryce's pilot pick M11); everywhere else facadeSurf(m) === m, byte for byte.
    const FACADE_HD = HI && !NIGHT && !!(def && def.cityStyle && def.cityStyle.facadeHd === true);
    const facadeSurf = (m) => (FACADE_HD && (m === MAT.CONCRETE || m === MAT.BRICK || m === MAT.STONE) ? m + FACADE_FRAC : m);
    const hiFacade = (p, k, side, yBase, sw, sh, sd, rows, fh, railH, winH, nm, mull) => {
      const jBase = vadd(p.c, p.r, -side * (sw / 2 + 0.20));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c <= nm; c++) {
          const off = -sd / 2 + ((c + 0.5) / (nm + 1)) * sd;
          detail({ o: vadd(vadd(jBase, p.u, yBase + (r + 0.5) * fh), p.t, off), r: p.r, u: p.u, t: p.t,
              s: [0.26, winH, 0.16], col: mull }, { kind: "facadeMullion", k, side });
        }
      }
      const top = yBase + sh;
      detail({ o: vadd(p.c, p.u, top - 0.30), r: p.r, u: p.u, t: p.t,
          s: [sw + 1.24, 0.42, sd * 1.02 + 0.6], col: mull }, { kind: "facadeRail", k, side });
      detail({ o: vadd(p.c, p.u, top - 0.62), r: p.r, u: p.u, t: p.t,
          s: [sw + 1.12, 0.12, sd * 1.02 + 0.48], col: mull }, { kind: "facadeRail", k, side });
      const rr = norm([p.r[0] + p.t[0], p.r[1] + p.t[1], p.r[2] + p.t[2]]);
      const tt = norm([p.t[0] - p.r[0], p.t[1] - p.r[1], p.t[2] - p.r[2]]);
      for (const sr of [-1, 1]) for (const st of [-1, 1])
        detail({ o: vadd(vadd(vadd(p.c, p.r, sr * sw / 2), p.t, st * sd / 2), p.u, yBase + (sh - 0.9) / 2 + 0.02),
            r: rr, u: p.u, t: tt, s: [0.86, sh - 0.94, 0.86], col: mull }, { kind: "facadeMullion", k, side });
      if (rows < 3 || hash(k * 2.3 + side * 5.1 + yBase * 0.37) > 0.45) return;
      const bw = sd / (nm + 1) * 0.8, slabX = -side * (sw / 2 + 1.13), railX = -side * (sw / 2 + 1.69);
      for (let r = 1; r < rows; r++) {
        for (const c of [0, nm]) {
          const off = -sd / 2 + ((c + 0.5) / (nm + 1)) * sd, y = yBase + r * fh + railH / 2 + 0.07;
          const at = (x, dy) => vadd(vadd(vadd(p.c, p.r, x), p.t, off), p.u, y + dy);
          detail({ o: at(slabX, 0), r: p.r, u: p.u, t: p.t, s: [1.2, 0.14, bw], col: mull }, { kind: "facadeRail", k, side });
          detail({ o: at(railX, 0.52), r: p.r, u: p.u, t: p.t, s: [0.08, 0.92, bw], col: mull }, { kind: "facadeRail", k, side });
        }
      }
    };
    // Curtain wall: js/track/scenery/facade.js. detail() stays here for the day grid.
    const neonFacade = SceneryFacade.create(ctx, detail);
    const building = (k, side, gap, w, h, d, opts) => {
      opts = opts || {};
      // Swapped-argument heuristic for HAND-PLACED calls only: cityFront's
      // facade units are wide and shallow by design (14–30 m wide on a
      // jittered depth), and fired this 14 times per Baku boot on its own
      // output. It marks its calls with `opts._kit`.
      if (w > d * 2.5 && !opts._kit)
        Log.warn("scenery", `building: w=${w} >> d=${d} at k=${k} — dimensions likely swapped`);
      const dist = gap + w / 2;
      const p = anchor(k, side, dist), b = [p.r, p.u, p.t];
      // Keep the whole footprint clear of the track — not just the inner-face
      // centre point. A w×d building at a curve (esp. a long cityFront row) sweeps
      // its body over a NEARBY doubling-back stretch of tarmac even when the single
      // inner-face point clears; that single-point test was the dominant residual
      // "building over the racing line" bug (Baku/Montreal/Zandvoort). rejBox runs
      // the full oriented-footprint Minkowski test over every node within reach.
      // clearMargin pads the street-circuit barrier allowance into the box.
      const clearMargin = def.street ? 3.0 : 1.2;
      // Yield to a building mass that is already standing here. The 0.82 shrink
      // is the tolerance for "touching is fine, interpenetrating is not": a
      // terrace of abutting facades is what a street SHOULD look like, so only
      // a footprint well inside its neighbour counts as blocked.
      //
      // Dropping the GEOMETRY drops its DRIVING BOUNDARY too (#16383): the mass that
      // got here first booked its own limit at its own face. A limit for the building
      // that was never drawn stopped the car in clear air in front of that face.
      if (massBlocked(p.c, w, d, b, 0.82)) return;
      if (rejBox(p.c, [w + clearMargin * 2, h, d + clearMargin * 2], b)) {
        ctx.noteSuppressed("building", `building SUPPRESSED at k=${k} side=${side}: gap=${gap} w=${w} (footprint over track)`);
        return;
      }
      const bldRec = ctx.note("building", [p.c[0], p.c[1] + h / 2, p.c[2]], [w, h, d], { k, side });
      if (opts.kind) {
        const wl = opts.wall ? (opts.wall[0] + opts.wall[1] + opts.wall[2]) / 3 : 1;
        const tone = {
          n: opts.wall || [0.14, 0.14, 0.17],
          d: (opts.wall && wl > 0.45) ? opts.wall : [0.46, 0.46, 0.45],
        };
        const stood = neonTower(k, side, dist, w, h, d,
                  opts.windowCol || opts.window || [1.0, 0.88, 0.55],
                  opts.kind, tone,
                  opts.neon != null ? opts.neon
                                    : (theme === "street_night" ? 0.85 : 0.32));
        if (!stood && ctx.unnote) ctx.unnote(bldRec);   // every section refused: nothing stands
        return;
      }
      const nightLit = NIGHT && opts.lit !== false;
      let body = opts.wall || [0.62, 0.64, 0.68];
      if (nightLit) body = [Math.max(body[0], 0.26), Math.max(body[1], 0.24), Math.max(body[2], 0.30)];
      const winBase = opts.windowCol || opts.window || [1.0, 0.88, 0.55];
      const HDR = 1.55;
      const litGlass = [winBase[0] * HDR, winBase[1] * HDR, winBase[2] * HDR];
      const dayGlass = opts.window
        ? [Math.min(0.9, opts.window[0] * 0.25 + 0.30), Math.min(0.9, opts.window[1] * 0.25 + 0.33), Math.min(0.9, opts.window[2] * 0.25 + 0.38)]
        : [0.34, 0.40, 0.50];
      const glass = nightLit ? litGlass : dayGlass;
      const floorH = opts.floor || 4.0;
      // EXTREME props detail, near the road only (TrackModels.HI_NEAR): farther blocks keep today's mesh.
      const hiNear = HI && !nightLit && gap < TrackModels.HI_NEAR;
      const section = (yBase, sw, sh, sd) => {
        if (nightLit) {
          // NIGHT = a dark neutral-grey concrete mass (NOT tinted by the neon, so
          // the floodlights render it grey, never a glowing colour) with shared
          // thin-pinstripe detailing on top. Mostly dark; the neon is a few lines.
          const lum = (body[0] + body[1] + body[2]) / 3;
          const bv = lum > 0.4 ? 0.22 : 0.15;
          const bodyTint = [bv, bv, bv * 1.12];
          const nm0 = out._mat || 0;
          const ok = ctx.instance(matKey(nm0),
            { o: vadd(p.c, p.u, yBase + sh / 2), r: p.r, u: p.u, t: p.t, s: [sw, sh, sd], col: bodyTint },
            matBox(nm0), { kind: "buildingMass", k, side }) > 0;
          if (ok === false) return false;
          neonFacade(vadd(p.c, p.u, yBase + sh / 2), b, side, sw, sh, sd, winBase, k * 7.1 + side * 3.3, theme === "street_night" ? 0.85 : 0.32);
          return ok;
        }
        const wallLuma = (body[0] + body[1] + body[2]) / 3;
        const cv = hash(k * 1.7 + side * 2.9);
        const dayWall = wallLuma > 0.45
          ? [body[0] * 0.78, body[1] * 0.78, body[2] * 0.78]
          : [0.42 + cv * 0.12, 0.42 + cv * 0.11, 0.41 + cv * 0.10];
        const wmat = facadeMat(dayWall);
        out._mat = wmat; glassBuf._mat = MAT.GLASS;
        const wsurf = facadeSurf(wmat);   // the mass only: its details below keep wmat
        const ok = ctx.instance(UNIT_BOX + ":" + wsurf,                                     // solid wall mass
          { o: vadd(p.c, p.u, yBase + sh / 2), r: p.r, u: p.u, t: p.t, s: [sw, sh, sd], col: dayWall },
          massBox(wsurf), { kind: "buildingMass", k, side }) > 0;
        // DAY must match NIGHT: a rejected wall mass must not leave orphan
        // facade rails / panes / mullions (the open-face / skeletal-slab look
        // on Vegas/Baku/Sochi/Imola — W4-AUDIT 2026-08, survey 2026-10-05).
        // Fleet census 2026-10-06: fires once (anderstorp k=203, −22 tris).
        // interlagos/shanghai/jeddah/vegas/baku/imola: zero buildingMass rejects.
        if (ok === false) { out._mat = 0; glassBuf._mat = 0; return false; }
        const rows = Math.max(2, Math.min(8, Math.round(sh / floorH)));
        const fh = sh / rows;
        const dayMull = [dayWall[0] * 0.82, dayWall[1] * 0.82, dayWall[2] * 0.82];
        const frameOut = 0.38;
        const glassOut = 0.05;
        const frameT   = 0.30;
        const glassT   = 0.08;
        const fR = -side * (sw / 2 + frameOut);
        const gR = -side * (sw / 2 + glassOut);
        const fBase = vadd(p.c, p.r, fR);
        const mBase = vadd(p.c, p.r, -side * (sw / 2 + frameOut - 0.05));
        const gBase = vadd(p.c, p.r, gR);
        const railH = Math.max(0.45, fh * 0.28);
        for (let r = 0; r <= rows; r++) {
          detail({ o: vadd(fBase, p.u, yBase + r * fh), r: p.r, u: p.u, t: p.t, s: [frameT, railH, sd], col: dayMull },
            { kind: "facadeRail", k, side });
        }
        const winH = Math.max(0.6, fh - railH);
        const dMed = dayWall[0] > 0.6 && dayWall[0] > dayWall[2] + 0.08;
        for (let r = 0; r < rows; r++) {
          const ry01 = (r + 0.5) / rows;
          if (dMed) {
            out._mat = MAT.GLASS;
            detail({ o: vadd(gBase, p.u, yBase + (r + 0.5) * fh), r: p.r, u: p.u, t: p.t,
                s: [glassT, winH, sd * 0.94],
                col: [dayWall[0] * 0.34, dayWall[1] * 0.30, dayWall[2] * 0.26] },
              { kind: "windowPane", k, side });
            out._mat = wmat;
          } else {
            const t01 = 0.42 + ry01 * 0.16;
            detail({ o: vadd(gBase, p.u, yBase + (r + 0.5) * fh), r: p.r, u: p.u, t: p.t,
                s: [glassT, winH, sd * 0.94], col: [t01 * 0.40, t01 * 0.47, t01 * 0.62] },
              { kind: "windowPane", k, side }, { buf: glassBuf });
          }
        }
        const nm = Math.max(2, Math.min(6, Math.round(sd / 5)));
        for (let c = 1; c <= nm; c++) {
          const off = -sd / 2 + (c / (nm + 1)) * sd;
          // Mullions stop 4 cm under the roof line AND 4 cm over the base: at
          // full height their tops shared the wall mass's top plane (19
          // circuits, up-facing, 0 mm), and their bottoms still share the
          // mass's and the ground-floor plinth's underside (down-facing, 0 mm:
          // 703 flat-coplanar pairs on 20 circuits, 2026-09-24).
          detail({ o: vadd(vadd(mBase, p.u, yBase + sh / 2), p.t, off), r: p.r, u: p.u, t: p.t,
              s: [frameT, sh - 0.08, 0.5], col: dayMull },
            { kind: "facadeMullion", k, side });
        }
        const nmR = sw > 14 ? (sw > 22 ? 3 : 2) : 1;
        for (let c = 1; c <= nmR; c++) {
          const off = -sw / 2 + (c / (nmR + 1)) * sw;
          detail({ o: vadd(vadd(p.c, p.u, yBase + sh / 2), p.r, off), r: p.r, u: p.u, t: p.t,
              s: [0.5, sh - 0.08, sd * 1.02], col: dayMull },
            { kind: "facadeMullion", k, side });
        }
        if (hiNear) hiFacade(p, k, side, yBase, sw, sh, sd, rows, fh, railH, winH, nm, dayMull);
        out._mat = 0; glassBuf._mat = 0;
        return ok;
      };
      // Ground-floor plinth, grounded but never near-black (day) / glows (night).
      const plH = Math.min(3.2, h * 0.14);
      const plinth = nightLit ? [body[0] * 0.8, body[1] * 0.8, body[2] * 0.9]
                              : [Math.max(body[0] * 1.2, 0.40), Math.max(body[1] * 1.2, 0.40), Math.max(body[2] * 1.2, 0.44)];
      // The plinth's overhang was a flat 1 % of the building, which on a ~13 m
      // block lands exactly on the facade panes' outer plane — a coincidence tie
      // that any FIXED pane standoff can walk into, since one offset is
      // proportional and the other is not. Floor it at a clearance the panes can
      // never reach (their outer face is 0.13 m proud) while leaving wide
      // buildings, where 1 % is already larger, looking exactly as before.
      const plOut = Math.max(0.22, w * 0.01), pdOut = Math.max(0.22, d * 0.01);
      // The plinth's bottom sits PL_SINK under the base: at y = 0 it shared the
      // wall mass's underside plane (down-facing, 0 mm — the bulk of the
      // flat-coplanar spots on fuji/interlagos/cota/shanghai/mosport). Its top
      // (the visible ledge) stays at plH. 0.08, not 0.05: a stepped stand's tread
      // is grounded to drop + 0.05 (stands.js), so at 0.05 a plinth beside one
      // shared its underside plane (brands_hatch Paddock Hill bar, 18.7 mm,
      // fought from 170 m at near 0.09, #12815). 0.08 clears both by MIN_SEP.
      const PL_SINK = 0.08;
      const plinthOk = addBox(out, vadd(p.c, p.u, (plH - PL_SINK) / 2), [w + 2 * plOut, plH + PL_SINK, d + 2 * pdOut], plinth, b) !== false;
      // What stands is solid ground: stop the car and claim the footprint. A
      // rejected section returns early, but the plinth (and a lower storey)
      // it leaves still ship, so they still block and claim (#7243 3c); with
      // no plinth and no first storey nothing stands and the note goes back.
      const claim = () => {
        blockAt(k, side, gap, d / 2);   // solid: stop the car before the façade
        massAdd(p.c, w, d, b);          // claim the ground so later masses yield
      };
      const refuseBase = () => { if (plinthOk) claim(); else if (ctx.unnote) ctx.unnote(bldRec); };
      // Ground-floor entrance on the trackside face — a recessed door + short
      // canopy so a blank plinth reads as a building people enter, not a crate.
      // Skipped at night (neon facade owns the read) and for very narrow units.
      if (!nightLit && d >= 6 && w >= 5) {
        const doorCol = [plinth[0] * 0.45, plinth[1] * 0.42, plinth[2] * 0.48];
        const doorH = Math.min(2.6, plH * 0.92 + 1.4);
        const doorW = Math.min(1.8, d * 0.22);
        const faceR = -side * (w / 2 + 0.06);
        const doorC = vadd(vadd(p.c, p.r, faceR), p.u, doorH / 2);
        addBox(out, doorC, [0.18, doorH, doorW], doorCol, b);
        // Awning / canopy proud of the facade above the door.
        const awnCol = [plinth[0] * 0.72, plinth[1] * 0.72, plinth[2] * 0.74];
        addBox(out,
          vadd(vadd(p.c, p.r, -side * (w / 2 + 0.55)), p.u, doorH + 0.15),
          [1.1, 0.14, doorW + 1.2], awnCol, b);
      }
      // Archetype: favour slender TAPERED + individually-crowned forms over
      // stacked rectangular prisms. Short blocks stay simple; mid/tall ones taper
      // and always get a sculpted crown (never a bare cut-off box top). The crown
      // colour follows the lit glass at night so the whole tower reads as one form.
      // Day crowns/caps take the SAME lifted concrete tone as the day walls — not
      // the dark night body — so from above (and at the roofline) the tops aren't
      // dark navy caps on an otherwise light tower.
      const crownCol = nightLit ? [glass[0] * 0.30, glass[1] * 0.30, glass[2] * 0.32]
                                : [Math.max(body[0] * 1.1, 0.42), Math.max(body[1] * 1.1, 0.42), Math.max(body[2] * 1.1, 0.44)];
      const t = hash(k * 4.1 + side * 2.7);
      const arch = opts.arch || (h < 20 ? "flat"
                                : h < 40 ? (t < 0.5 ? "flat" : "taper")
                                : (t < 0.30 ? "setback" : t < 0.64 ? "taper" : "spire"));
      let topY = h, topW = w, topD = d;
      const diag = Math.max(w, d);
      if (arch === "flat") {
        if (section(0, w, h, d) === false) { refuseBase(); return; }
      } else if (arch === "setback") {
        const h1 = h * 0.55, collar = h * 0.05;
        if (section(0, w, h1, d) === false) { refuseBase(); return; }
        addFrustum(out, vadd(p.c, p.u, h1), diag * 0.5, diag * 0.40, collar, crownCol, 8, b);
        // Upper storey rejected → drop crown/cap dependents (same atomic rule).
        if (section(h1 + collar, w * 0.72, h - h1 - collar, d * 0.72) === false) { claim(); return; }
        topW = w * 0.72; topD = d * 0.72;
      } else if (arch === "taper") {
        const bh = h * 0.90;
        if (section(0, w, bh, d) === false) { refuseBase(); return; }
        addFrustum(out, vadd(p.c, p.u, bh), diag * 0.5, diag * 0.33, h - bh, crownCol, 8, b);
        addCyl(out, vadd(p.c, p.u, bh + (h - bh) * 0.4), diag * 0.40, (h - bh) * 0.16, glass, 8, b);
        topW = w * 0.5; topD = d * 0.5; topY = h;
      } else { // spire: windowed shaft → a short tapered cap → a tall lit spire
        const bh = h * 0.86, crownH = h * 0.10;
        if (section(0, w, bh, d) === false) { refuseBase(); return; }
        addFrustum(out, vadd(p.c, p.u, bh), diag * 0.5, diag * 0.30, crownH, crownCol, 8, b);
        topY = bh + crownH; topW = w * 0.36; topD = d * 0.36;
      }
      {
        const capR = Math.max(topW, topD) * 0.5, capH = Math.min(3.5, h * 0.07 + 1);
        addFrustum(out, vadd(p.c, p.u, topY), capR, capR * 0.45, capH, crownCol, 6, b);
        topY += capH;
        // Low parapet lip around flat/short crowns — from above (orbit shots)
        // a bare cut-off roof is the #1 "crate" tell; a 0.45 m rim fixes it.
        if (!nightLit && arch === "flat" && h < 28) {
          const rim = [crownCol[0] * 0.88, crownCol[1] * 0.88, crownCol[2] * 0.90];
          addBox(out, vadd(p.c, p.u, topY - capH + 0.2),
                 [topW * 1.02, 0.45, topD * 1.02], rim, b);
        }
        const rt = hash(k * 3.3 + side * 1.9);
        if (h > 30 && rt < 0.58) {
          // slim spire/mast — taller on taller towers; lit tip beacon at night
          const spH = 4 + hash(k * 5.1 + side) * Math.min(20, h * 0.26);
          addCyl(out, vadd(p.c, p.u, topY), 0.22, spH, [0.5, 0.5, 0.56], 4, b);
          if (nightLit) addBox(out, vadd(p.c, p.u, topY + spH), [0.9, 0.9, 0.9], [3.2, 0.4, 0.3], b);
        } else if (rt < 0.82) {
          addBox(out, vadd(p.c, p.u, topY + 1.3), [topW * 0.32, 2.6, topD * 0.32], [0.30, 0.30, 0.34], b);  // plant housing
          // Twin HVAC / duct boxes next to plant housing on mid paddock blocks.
          if (!nightLit && h >= 10 && h < 40 && rt > 0.55) {
            const hx = (hash(k * 7.1 + side) - 0.5) * topW * 0.35;
            const hz = (hash(k * 9.3 + side) - 0.5) * topD * 0.35;
            // Bottom 5 cm under the plant housing's (both stood on topY:
            // a shared underside plane); the top stays at topY + 1.4.
            addBox(out,
              vadd(vadd(vadd(p.c, p.u, topY + 0.675), p.r, hx), p.t, hz),
              [topW * 0.18, 1.45, topD * 0.22], [0.38, 0.38, 0.40], b);
          }
        }
        // else: clean chamfered cap, no finial
        if (hiNear && h < 40) {
          // Hi roof plant: a water tank on legs with its conical lid, and two vent stacks,
          // all inside the cap's top disc (radius capR * 0.45).
          const rr = capR * 0.45, tr = Math.min(1.2, rr * 0.35);
          if (rr > 1.2) {
            const ang = hash(k * 8.7 + side * 4.4) * 6.2832;
            const tc = vadd(vadd(vadd(p.c, p.u, topY), p.r, Math.cos(ang) * rr * 0.45), p.t, Math.sin(ang) * rr * 0.45);
            const steel = [0.42, 0.42, 0.45];
            for (const [dr, dt] of [[-1, -1], [-1, 1], [1, -1], [1, 1]])
              addCyl(out, vadd(vadd(vadd(tc, p.r, dr * tr * 0.6), p.t, dt * tr * 0.6), p.u, -0.1), 0.06, 1.3, steel, 4, b);
            addCyl(out, vadd(tc, p.u, 1.1), tr, tr * 1.6, [0.48, 0.40, 0.32], 8, b);
            addCone(out, vadd(tc, p.u, 1.1 + tr * 1.6), tr * 1.05, tr * 0.5, [0.36, 0.30, 0.25], 8, b);
            for (const sg of [-1, 1])
              addCyl(out, vadd(vadd(vadd(p.c, p.u, topY - 0.1), p.r, -Math.cos(ang) * rr * 0.5), p.t, sg * rr * 0.3), 0.18, 1.6, steel, 6, b);
          }
        }
      }
      // Night signage: a bright HDR neon band wrapping the crown of lit buildings
      // — the casino / strip glow. Hue varies per building (warm gold, ice cyan,
      // hot magenta, electric green). Plus a red aircraft-warning beacon on tall
      // towers. Both are HDR so they bloom; gated to night-lit buildings only.
      if (nightLit) {
        const NEON = [[2.6, 1.5, 0.5], [0.5, 1.9, 2.6], [2.6, 0.6, 1.7], [0.9, 2.4, 0.9], [2.2, 0.9, 2.4]];
        if (hash(k * 6.7 + side * 1.3) < 0.62) {
          const neon = NEON[Math.floor(hash(k * 8.9 + side * 2.1) * NEON.length) % NEON.length];
          const by = topY * (0.5 + hash(k * 2.3 + side) * 0.32);
          addBox(out, vadd(p.c, p.u, by), [topW * 1.05, 0.7, topD * 1.05], neon, b);
        }
        if (h > 38) {
          addCyl(out, vadd(p.c, p.u, topY), 0.14, 2.4, [0.30, 0.30, 0.34], 4, b);          // beacon mast
          addBox(out, vadd(p.c, p.u, topY + 2.4), [1.1, 1.1, 1.1], [3.2, 0.4, 0.3], b);    // red beacon
        }
      }
      claim();
    };
    // neonTowerBody returns early from a dozen refused sections with out._mat still
    // METAL; the wrapper is the one exit path: it resets _mat on every path so the next
    // emitter is untextured, and blocks the driving boundary whenever anything stood
    // (a refused later section used to skip blockAt: Monaco k=579 tiered, #9486).
    // Returns whether any geometry shipped, so a refused tower un-notes its building record.
    // The limit is the DRAWN face (#16383): the vertices this tower shipped near the ground, read
    // back in its own frame. max(w, d) for both axes stood up to 5 m proud of a tower's real side.
    // Windows and neon bands (`trim`) are not the face: they stand 0.1 m further out by night than
    // by day, and the light posts are placed from the limit, so six of Miami's moved with the time of day.
    const CAR_BAND = 3;   // metres above the anchor: what a car can hit (a lintel or an upper storey is not)
    const trim = [];      // [from, to) position ranges of the last tower's windows and neon bands
    const neonTower = (k, side, dist, w, h, d, ...rest) => {
      trim.length = 0;
      const n0 = out.idx.length, p0 = out.pos.length;
      neonTowerBody(k, side, dist, w, h, d, ...rest);
      out._mat = 0;
      const stood = out.idx.length > n0;
      if (stood) {
        const a = anchor(k, side, dist), P = out.pos._data || out.pos, p1 = out.pos.length;   // the fuse accumulator has no index access
        let near = Infinity, along = 0, j = 0;
        for (let i = p0; i < p1; i += 3) {
          if (j < trim.length && i >= trim[j][0]) { i = trim[j++][1] - 3; continue; }
          const x = P[i] - a.c[0], y = P[i + 1] - a.c[1], z = P[i + 2] - a.c[2];
          if (x * a.u[0] + y * a.u[1] + z * a.u[2] > CAR_BAND) continue;
          near = Math.min(near, side * (x * a.r[0] + y * a.r[1] + z * a.r[2]));
          along = Math.max(along, Math.abs(x * a.t[0] + y * a.t[1] + z * a.t[2]));
        }
        if (near < Infinity) blockAt(k, side, dist + near, along);
      }
      return stood;
    };
    const neonTowerBody = (k, side, dist, w, h, d, neon, kind, tone, neonAmt) => {
      const a = anchor(k, side, dist), b = [a.r, a.u, a.t];
      const reach = Math.max(w, d);   // used below for cylinder/dome/drum radii
      // Footprint guard: test the tower's FULL oriented w×d footprint against the
      // tarmac, not just its inner-face centre point. A single-point test
      // misses a tower that, on a CURVING street where the track doubles back,
      // sweeps its body over a NEARBY stretch of road the point never sampled —
      // the dominant "building over the racing line" bug on Baku/Miami/Jeddah/etc.
      // rejBox runs the same Minkowski (footprint ⊕ road half-width) test the
      // guarded addBox wrapper uses, over every node within reach, so it catches
      // the doubling-back case exactly. Some kinds widen the base (podium ×1.35,
      // tiered), so pad the tested extents to the widest section.
      const gw = reach * 1.4;
      if (rejBox(a.c, [gw, h, gw], b)) return;
      // Yield to a mass already standing here — the front/back tower rows and
      // cityFront's row are independent producers stepping by arc length, so on
      // a corner they place units on top of one another. A yielded tower sets no
      // driving limit either (see building()): the mass that stands booked its own.
      // Claim the WIDEST section's footprint, not the nominal w x d: a podium's
      // base is 1.35x, a jenga stack's offset boxes reach 0.61 d either side.
      // Registered at w x d, a neighbour saw a smaller mass than was built and
      // stood inside it (cota frac 0.049: two towers' sections, 6.65 m deep).
      // The ROUND kinds build off `reach` = max(w, d), not w x d: a cylinder's
      // radius is 0.5 reach (a spire's base disc too, #12426), a pyramid's 0.62, a drum's 0.6. Registered at
      // w x d they claimed less ground than they stood on, and the street
      // retail block yielding to masses walked into them (sochi 0.590).
      const fw = kind === "podium" ? 1.35 : 1, fd = kind === "podium" ? 1.35 : kind === "jenga" ? 1.22 : 1;
      const roundR = kind === "cylinder" || kind === "spire" ? 0.5 : kind === "pyramid" ? 0.62 : kind === "drum" ? 0.6 : 0;
      const footW = roundR ? 2 * roundR * reach : w * fw, footD = roundR ? 2 * roundR * reach : d * fd;
      if (massBlocked(a.c, footW, footD, b, 0.82)) return;
      // …and yield to a TREE already standing here. The circuit closure's trees
      // are planted before the city pass, and massBlocked never saw them, so a
      // tower went up through a crown (sochi 0.497, mexico 0.429).
      if (treeInFootprint(vadd(a.c, a.u, h / 2), footW, h, footD, b)) return;
      // Claim the ground only once something stands: a refused first section
      // returns early, and a claim made up front had no way back, so later
      // masses yielded to empty ground (#10152 m1). sec() claims on its first
      // success; the kinds with no sec() body never refuse, so claim up front.
      let claimed = false;
      const claim = () => { if (!claimed) { claimed = true; massAdd(a.c, footW, footD, b); } };
      if (kind === "cylinder" || kind === "spire" || kind === "pyramid" || kind === "drum") claim();
      const bodyCol = NIGHT ? (tone && tone.n || [0.14, 0.14, 0.17]) : (tone && tone.d || [0.40, 0.41, 0.44]);
      const cap = NIGHT ? [0.09, 0.09, 0.12] : [0.31, 0.32, 0.35];
      const na = neonAmt == null ? (theme === "street_night" ? 1 : 0) : neonAmt;  // 0=general … 1=neon
      const neonOn = NIGHT && na > 0.3;                                           // bright neon trim?
      const warm = [1.0, 0.80, 0.46];                                            // general office light
      const med = bodyCol[0] > 0.6 && bodyCol[0] > bodyCol[2] + 0.08;   // warm light wall
      const medWin = [bodyCol[0] * 0.34, bodyCol[1] * 0.30, bodyCol[2] * 0.26];   // dark window reveal
      const dayGridAt = (cen, sw, sh, sd) => {
        const rows = lod(Math.max(4, Math.min(10, Math.round(sh / 4.4))), 3);   // perf: cap + coarser (was uncapped / 3.4); mobile LOD via lod()
        const dface = (nAxis, nSign, nHalf, wAxis, faceW, simple) => {
          // perf: fewer panes per face (was simple 4/4.0, full 7/2.4; rowN 9/5.0)
          const cols = simple ? 2 : lod(Math.max(2, Math.min(6, Math.round(faceW / 3.1))), 2);
          const rowN = simple ? lod(Math.max(2, Math.min(6, Math.round(sh / 6.4))), 2) : rows;
          const PANE_STANDOFF = 0.05;
          const gBase = (thick) => vadd(cen, b[nAxis], nSign * (nHalf + PANE_STANDOFF + thick / 2));
          const dim = (thin, hgt, wid) => { const a = [0, 0, 0]; a[nAxis] = thin; a[1] = hgt; a[wAxis] = wid; return a; };
          for (let c = 0; c < cols; c++) {
            const cx = (-0.5 + (c + 0.5) / cols) * faceW;
            for (let r = 0; r < rowN; r++) {
              const ry01 = (r + 0.5) / rowN;
              const at = (thick) => vadd(vadd(gBase(thick), b[wAxis], cx), b[1], (-0.5 + ry01) * sh);
              const thick = med ? 0.06 : 0.08;
              const sz = med ? dim(0.06, (sh / rowN) * 0.42, (faceW / cols) * 0.42) : dim(0.08, (sh / rowN) * 0.62, (faceW / cols) * 0.6);
              const pc = at(thick);
              if (SceneryGuards.sunk(pc, b, sz, terrainYAt)) continue;   // inside the hillside: invisible
              if (med) { const pm = out._mat; out._mat = MAT.GLASS; addBox(out, pc, sz, medWin, b); out._mat = pm; }   // restore the tower's METAL, not 0 (#12421 C1)
              else { const t01 = 0.42 + ry01 * 0.16; glassBuf._mat = MAT.GLASS; addBox(glassBuf, pc, sz, [t01 * 0.40, t01 * 0.47, t01 * 0.62], b); glassBuf._mat = 0; }
            }
          }
        };
        dface(0, -side, sw / 2, 2, sd, false);   // track-facing: full
        dface(2, 1, sd / 2, 0, sw, true);        // +t side: simple
        dface(2, -1, sd / 2, 0, sw, true);       // -t side: simple
        // Back face undressed on purpose (matches neonFacade): the solid
        // addBox body already closes all four walls; a 4th window grid is
        // tris growth, not an open-face fix.
      };
      const bmat = NIGHT ? MAT.CONCRETE : facadeMat(bodyCol);
      const trimmed = (draw) => { const from = out.pos.length; draw(); trim.push([from, out.pos.length]); };
      const neonBand = (up, sz) => trimmed(() => addBox(out, vadd(a.c, a.u, up), sz, neon, b));   // night only
      const sec = (yb, sw, sh, sd, seed, to, ro) => {
        const cen = vadd(vadd(vadd(a.c, a.u, yb + sh / 2), b[2], to || 0), b[0], ro || 0);
        const prevMat = out._mat;
        out._mat = facadeSurf(bmat);
        const okB = addBox(out, cen, [sw, sh, sd], bodyCol, b);
        out._mat = prevMat;
        if (okB === false) return false;
        claim();
        trimmed(() => {
          if (NIGHT) neonFacade(cen, b, side, sw, sh, sd, neon, seed, na);
          else dayGridAt(cen, sw, sh, sd);
        });
        return okB;
      };
      out._mat = MAT.METAL;
      if (kind === "tiered") {
        let yb = 0, tw = w, td = d;
        const frac = [0.46, 0.32, 0.22];
        for (let i = 0; i < 3; i++) {
          const th = h * frac[i];
          if (sec(yb, tw, th, td, k * 3.7 + side * 1.9 + i * 11) === false) return;
          yb += th; tw *= 0.66; td *= 0.66;
        }
        addBox(out, vadd(a.c, a.u, h + 0.5), [tw, 1.0, td], cap, b);
      } else if (kind === "podium") {
        const podH = h * 0.28;
        if (sec(0, w * 1.35, podH, d * 1.35, k * 3.1 + side) === false) return;          // wide retail podium
        if (sec(podH, w * 0.7, h - podH, d * 0.7, k * 5.1 + side * 2) === false) return;  // slender tower
        addBox(out, vadd(a.c, a.u, h + 0.5), [w * 0.45, 1.0, d * 0.45], cap, b);
      } else if (kind === "slab") {
        if (sec(0, w, h, d, k * 3.7 + side * 1.9) === false) return;   // body rejected -> drop its dependents // clean tall slab
        addBox(out, vadd(a.c, a.u, h + 0.5), [w * 0.92, 1.0, d * 0.92], cap, b);
      } else if (kind === "twin") {
        const td = d * 0.4, off = d * 0.28;
        for (let i = 0; i < 2; i++) {
          const o = i === 0 ? -off : off, th = h * (i === 0 ? 1 : 0.82);
          if (sec(0, w * 0.9, th, td, k * 3.1 + side + i * 7, o) === false) continue;
          addBox(out, vadd(vadd(a.c, a.u, th + 0.4), b[2], o), [w * 0.6, 0.8, td * 0.8], cap, b);
        }
      } else if (kind === "jenga") {                              // offset stacked boxes
        const n2 = 4, bh = h / n2;
        for (let i = 0; i < n2; i++) {
          if (sec(i * bh, w * 0.86, bh, d * 0.72, k + i * 9.1, (hash(k + i * 5.5) - 0.5) * d * 0.5) === false)
            return;
        }
        addBox(out, vadd(a.c, a.u, h + 0.5), [w * 0.5, 1.0, d * 0.5], cap, b);
      } else if (kind === "cylinder") {                           // round glass tower
        const R = reach * 0.5, segs = 14;
        addCyl(out, a.c, R, h, bodyCol, segs, b);
        const rings = Math.max(3, Math.min(14, Math.round(h / 6)));
        for (let r = 1; r < rings; r++) {
          const isLit = NIGHT && hash(k + r * 3.3 + side) < (0.26 + na * 0.18);
          const col = isLit ? (neonOn ? neon : warm) : [0.06, 0.06, 0.09];
          addCyl(out, vadd(a.c, a.u, r * (h / rings)), R * 1.01, (h / rings) * (isLit ? 0.22 : 0.1), col, segs, b);
        }
        addCyl(out, vadd(a.c, a.u, h), R * 0.6, 1.4, cap, segs, b);
      } else if (kind === "spire") {                              // tapered shaft + antenna
        const bh = h * 0.74, R = reach * 0.5;
        addFrustum(out, a.c, R, R * 0.42, bh, bodyCol, 8, b);
        const rings = Math.max(3, Math.round(bh / 7));
        for (let r = 1; r < rings; r++) {
          const isLit = NIGHT && hash(k + r * 2.1 + side) < (0.26 + na * 0.16);
          const col = isLit ? (neonOn ? neon : warm) : [0.06, 0.06, 0.09];
          addCyl(out, vadd(a.c, a.u, r * (bh / rings)), R * (1 - 0.55 * r / rings) * 1.02, (bh / rings) * (isLit ? 0.2 : 0.09), col, 8, b);
        }
        addCyl(out, vadd(a.c, a.u, bh), 0.35, h - bh, neonOn ? neon : [0.4, 0.4, 0.45], 4, b);
        if (NIGHT) addBox(out, vadd(a.c, a.u, h), [0.9, 0.9, 0.9], [3.0, 0.6, 0.4], b);  // beacon
      } else if (kind === "pyramid") {                            // Luxor-style taper
        const R = reach * 0.62;
        addFrustum(out, a.c, R, R * 0.08, h, bodyCol, 4, b);
        if (neonOn) {
          for (const e of [-1, 1]) addBox(out, vadd(vadd(a.c, a.u, h * 0.5), b[2], e * R * 0.5), [R, h * 0.96, 0.3], [neon[0] * 0.7, neon[1] * 0.7, neon[2] * 0.7], b);
        }
        // Seated ON the apex (centre h + half its 1.4 m): at h + 1.2 it hung
        // 0.5 m clear of the frustum tip, 56 m up (jeddah, ground-audit).
        if (NIGHT) addBox(out, vadd(a.c, a.u, h + 0.7), [1.4, 1.4, 1.4], neonOn ? [3.0, 1.6, 0.6] : [3.0, 0.6, 0.4], b);  // apex beacon
      } else if (kind === "screen") {                             // giant neon screen building (BRIGHT)
        if (sec(0, w, h, d, k * 3.7 + side * 1.9) === false) return;   // body rejected -> drop its dependents
        const sc = neonOn ? [neon[0] * 1.25, neon[1] * 1.25, neon[2] * 1.25] : (NIGHT ? [warm[0] * 0.9, warm[1] * 0.9, warm[2] * 0.9] : [0.30, 0.33, 0.40]);
        addBox(out, vadd(vadd(a.c, a.u, h * 0.56), b[0], -side * (w / 2 + 0.25)), [0.3, h * 0.66, d * 0.82], sc, b);
        if (neonOn) addBox(out, vadd(vadd(a.c, a.u, h * 0.56), b[0], -side * (w / 2 + 0.28)), [0.1, h * 0.6, d * 0.74], [neon[0] * 0.4, neon[1] * 0.4, neon[2] * 0.4], b);
      } else if (kind === "clad") {                               // neon-banded tower (BRIGHT)
        if (sec(0, w, h, d, k * 3.7 + side * 1.9) === false) return;   // body rejected -> drop its dependents
        if (neonOn) { const bands = Math.max(4, Math.round(h / 5)); for (let i = 1; i < bands; i++) neonBand(i * (h / bands), [w * 1.04, (h / bands) * 0.22, d * 1.04]); }
        addBox(out, vadd(a.c, a.u, h + 0.5), [w * 0.6, 1.0, d * 0.6], cap, b);
      } else if (kind === "dome") {                              // body + drum + dome cap (civic landmark)
        const bh = h * 0.78, R = reach * 0.34;
        if (sec(0, w, bh, d, k * 3.7 + side * 1.9) === false) return;   // body rejected -> drop its dependents
        addCyl(out, vadd(a.c, a.u, bh), R, h * 0.10, cap, 14, b);                                            // drum
        addCone(out, vadd(a.c, a.u, bh + h * 0.10), R * 1.1, h * 0.16, neonOn ? neon : (NIGHT ? warm : cap), 14, b);  // dome
        if (NIGHT) addBox(out, vadd(a.c, a.u, h + 0.6), [0.7, 0.7, 0.7], neonOn ? [3.0, 2.0, 0.8] : [3.0, 0.6, 0.4], b);
      } else if (kind === "chevron") {                           // pitched / gabled roof block
        const bh = h * 0.82;
        if (sec(0, w, bh, d, k * 3.7 + side * 1.9) === false) return;   // body rejected -> drop its dependents // addPrism takes its `c` as the BASE, not the centre (unlike addBox), so
        seat.prism(out, vadd(a.c, a.u, bh), [w, h * 0.18, d], cap, b);                                       // gable roof, seated on the body
        if (neonOn) neonBand(bh + h * 0.18, [w * 1.02, 0.5, d * 1.02]);          // eave neon
      } else if (kind === "notch") {                             // twin slabs split by a vertical slot
        // Split ALONG THE STREET (b[2], extent d), the axis sec()'s `to` offsets
        // on: the towers were sized across w but offset along d with the full
        // d each, so on cota (w 16, d 22) they stood 9.6 m apart while 22 m
        // long, one through the other (clip-audit 6.65 m, frac 0.049).
        const podH = h * 0.22, off = d * 0.30;
        if (sec(0, w, podH, d, k * 3.1 + side) === false) return;   // body rejected -> drop its dependents // shared podium base
        for (const o2 of [-off, off]) {
          if (sec(podH, w, h - podH, d * 0.42, k * 4.3 + side + o2, o2, o2 > 0 ? side * 0.07 : 0) === false)
            return;             // two towers
        }
        addBox(out, vadd(a.c, a.u, h + 0.5), [w * 0.92, 1.0, d * 0.9], cap, b);
      } else if (kind === "fin") {                               // slab with proud vertical fins on the face
        if (sec(0, w, h, d, k * 3.7 + side * 1.9) === false) return;   // body rejected -> drop its dependents
        // The track face spans d along b[2] (body is [w, h, d]; dface above): spread
        // the fins along d and stand them off the face at w / 2 on b[0].
        const fins = Math.max(3, Math.round(d / 4));
        for (let i = 0; i < fins; i++) {
          const fx = (-0.5 + (i + 0.5) / fins) * d, lit = neonOn && hash(k + i * 5.1 + side) < 0.5;
          // Stood on the anchor (centre 0.47 h, height 0.94 h): centred at
          // 0.5 h the fin's foot hung 0.03 h in the air, up to 1 m on a tall
          // slab, and where d > w it is clear of the body, so nothing held it.
          // On a slope the fin's own ground can fall below the anchor, so its
          // foot reaches down to the terrain under IT (0.3 m embed, as anchor).
          // Off the face: inner face 0.08 m inside the body, outer 0.62 m out, both
          // clear of every curtain-wall plane (SceneryFacade: panes 0.05-0.13,
          // mullions 0.14-0.44, rails 0.19-0.49, neon 0.24-0.57). At 0.5 m deep the
          // outer face sat 1 cm off the mullions' (#7873 coplanar sweep).
          const fc = vadd(vadd(vadd(a.c, a.u, h * 0.47), b[2], fx), b[0], -side * (w / 2 + 0.27));
          const fg = terrainYAt(fc[0], fc[2]);
          const drop = fg != null ? Math.max(0, a.c[1] - (fg - 0.3)) : 0;
          addBox(out, vadd(fc, a.u, -drop / 2), [0.7, h * 0.94 + drop, 0.5], lit ? neon : cap, b);
        }
        addBox(out, vadd(a.c, a.u, h + 0.5), [w * 0.92, 1.0, d * 0.92], cap, b);
      } else if (kind === "antenna") {                           // flat-top tower + mast cluster + beacons
        if (sec(0, w, h, d, k * 3.7 + side * 1.9) === false) return;   // body rejected -> drop its dependents
        addBox(out, vadd(a.c, a.u, h + 0.4), [w * 0.9, 0.8, d * 0.9], cap, b);
        const masts = 3;
        for (let i = 0; i < masts; i++) {
          const mx = (-0.5 + (i + 0.5) / masts) * w * 0.6, mh = h * (0.14 + hash(k + i * 7.3) * 0.16);
          addCyl(out, vadd(vadd(a.c, a.u, h), b[2], mx), 0.22, mh, [0.4, 0.4, 0.45], 4, b);
          if (NIGHT) addBox(out, vadd(vadd(a.c, a.u, h + mh), b[2], mx), [0.5, 0.5, 0.5], [3.0, 0.5, 0.35], b);  // beacon
        }
      } else if (kind === "cross") {                             // two perpendicular slabs (+ footprint)
        if (sec(0, w, h, d * 0.5, k * 3.7 + side * 1.9) === false) return;   // body rejected -> drop its dependents // arm along tangent
        // Lift the crossing arm by MIN_SEP so its top/bottom faces are not the
        // same horizontal planes as sec()'s body (sochi flatCoplanar: ~45 spots
        // from the cross arm × sec body pair). Cap rides with the arm.
        const SEP = (typeof TrackGeom !== "undefined" && TrackGeom.MIN_SEP) || 0.03;
        const cen2 = vadd(a.c, a.u, h * 0.5 + SEP);
        if (addBox(out, cen2, [w * 0.5, h, d], bodyCol, b) !== false)   // arm along width; refused arm -> no facade (#12421 C2)
          trimmed(() => {
            if (NIGHT) neonFacade(cen2, b, side, w * 0.5, h, d, neon, k * 6.1 + side, na);
            else dayGridAt(cen2, w * 0.5, h, d);
          });
        addBox(out, vadd(a.c, a.u, h + 0.5 + SEP), [w * 0.6, 1.0, d * 0.6], cap, b);
      } else if (kind === "arch") {                              // portal / gateway — two legs + spanning lintel
        // Legs split along the street (d), as notch's towers: sized across w and
        // offset along d with the full d each, they overlapped whenever d > 0.72 w.
        const legW = d * 0.26, gp = d * 0.46, legH = h * 0.78, off = gp / 2 + legW / 2;
        for (const o3 of [-off, off]) {
          if (sec(0, w, legH, legW, k * 3.3 + side + o3 * 7, o3, o3 > 0 ? side * 0.07 : 0) === false)
            return;   // legs
        }
        if (sec(legH, w, h - legH, d, k * 5.9 + side) === false) return;                                          // lintel
        addBox(out, vadd(a.c, a.u, h + 0.5), [w * 0.96, 1.0, d * 0.9], cap, b);
      } else if (kind === "ziggurat") {                          // stepped terrace (many small steps)
        const steps = 6; let yb = 0, tw = w, td = d;
        for (let i = 0; i < steps; i++) {
          const th = h / steps;
          if (sec(yb, tw, th, td, k * 2.9 + side + i * 8) === false) return;
          yb += th; tw *= 0.82; td *= 0.82;
        }
        addBox(out, vadd(a.c, a.u, h + 0.4), [tw, 0.8, td], cap, b);
      } else if (kind === "drum") {                              // squat arena / stadium drum
        const R = reach * 0.6, dh = h * 0.5;
        addCyl(out, a.c, R, dh, bodyCol, 18, b);
        const ring = NIGHT ? (neonOn ? neon : warm) : [0.30, 0.34, 0.42];
        addCyl(out, vadd(a.c, a.u, dh * 0.5), R * 1.02, dh * 0.16, ring, 18, b);            // mid neon ring
        addCyl(out, vadd(a.c, a.u, dh), R * 0.96, 1.2, cap, 18, b);                         // roof rim
        addCyl(out, vadd(a.c, a.u, dh + 1.0), R * 0.7, 0.8, cap, 18, b);                    // shallow dome hint
      } else if (kind === "hall") {                              // low wide gabled hall (market / depot)
        const hh = h * 0.5;
        if (sec(0, w, hh * 0.7, d, k * 3.3 + side) === false) return;   // body rejected -> drop its dependents // low body
        seat.prism(out, vadd(a.c, a.u, hh * 0.7), [w, hh * 0.3, d], cap, b);               // gable roof, seated on the body
        if (neonOn) neonBand(hh * 0.7, [w * 1.02, 0.4, d * 1.02]);  // eave neon
      } else { // setback
        const setH = h * 0.84;
        if (sec(0, w, setH, d, k * 3.7 + side * 1.9) === false) return;   // body rejected -> drop its dependents
        out._mat = facadeSurf(bmat);
        addBox(out, vadd(a.c, a.u, setH + (h - setH) / 2), [w * 0.72, h - setH, d * 0.72], bodyCol, b);
        out._mat = MAT.METAL;
        addBox(out, vadd(a.c, a.u, h + 0.5), [w * 0.5, 1.0, d * 0.5], cap, b);
      }
    };
    const neonSign = (k, side, dist, h, neon) => {
      const a = anchor(k, side, dist), b = [a.r, a.u, a.t];
      if (SceneryGuards.refuseOnRoad(ctx, "neonSign", a.c[0], a.c[2], 2, () => `neonSign SUPPRESSED at k=${k} side=${side}: dist=${dist}`)) return;
      addBox(out, vadd(a.c, a.u, h * 0.5), [0.6, h, 0.6], [0.10, 0.10, 0.12], b);          // mast
      const col = NIGHT ? neon : [neon[0] * 0.4 + 0.3, neon[1] * 0.4 + 0.3, neon[2] * 0.4 + 0.3];
      addBox(out, vadd(a.c, a.u, h * 0.62), [0.9, h * 0.6, 0.35], col, b);                  // vertical blade
      blockAt(k, side, dist - 0.6, 0.6);
    };
    const streetLamp = (k, side, dist, head, h, lstyle) => {
      const a = anchor(k, side, dist), b = [a.r, a.u, a.t];
      if (SceneryGuards.refuseOnRoad(ctx, "streetLamp", a.c[0], a.c[2], 2, () => `streetLamp SUPPRESSED at k=${k} side=${side}: dist=${dist}`)) return;
      const pole = [0.13, 0.13, 0.15];
      const lit = NIGHT ? [head[0] * 1.4, head[1] * 1.4, head[2] * 1.4]
                        : [head[0] * 0.72, head[1] * 0.72, head[2] * 0.70];
      ctx.instance(
        `lamp|${lstyle || "arm"}|${h}|${side}|${lit.join(",")}`,
        { o: a.c, r: a.r, u: a.u, t: a.t },
        (rec) => {
          rec.cyl([0, -0.4, 0], 0.18, h + 0.4, pole, 6);                              // column, sunk base
          if (lstyle === "globe") {                                                   // heritage twin-globe
            for (const e of [-1, 1]) {
              rec.box([0, h, e * 0.55], [0.16, 0.16, 1.1], pole);                     // bracket
              rec.box([0, h - 0.1, e * 1.1], [0.7, 0.8, 0.7], lit);                   // glowing globe
            }
          } else if (lstyle === "post") {                                             // simple modern cap
            rec.box([0, h, 0], [0.5, 0.5, 0.5], lit);
          } else {                                                                    // cantilever arm
            // arm + head as one cantilever: the member is never optional
            rec.box([-side * 1.7 / 2, h - 0.2, 0], [1.7 + 0.5, 0.18, 0.22], pole);    // arm
            rec.box([-side * 1.7, h - 0.2, 0], [0.85, 0.35, 0.55], lit);              // head
          }
        },
        { kind: "streetLamp", k, side });
    };
    const cityFront = (s0, s1, side, gap, opts) => {
      opts = opts || {};
      const minH = opts.minH != null ? opts.minH : 16;
      const maxH = opts.maxH != null ? opts.maxH : 46;
      const depth = opts.depth != null ? opts.depth : 22;
      const lit = opts.lit === false ? false : NIGHT;
      const palette = (opts.palette && opts.palette.length) ? opts.palette
        : (lit ? [[0.17, 0.19, 0.27], [0.20, 0.21, 0.28], [0.15, 0.17, 0.24], [0.22, 0.20, 0.26]]
               : [[0.60, 0.62, 0.66], [0.66, 0.64, 0.60], [0.56, 0.58, 0.62], [0.70, 0.68, 0.64]]);
      const step = opts.step || 22;
      let idx = 0;
      along(s0, s1, step, (k) => {
        const s = hash(k * 5.3 + side * 0.9);
        const w = 14 + s * 16;                    // 14–30 m wide facade unit
        const hLocal = hash(k * 9.1 + side * 1.7);
        const hCluster = hash(Math.floor(k / 3) * 2.7 + side * 1.3);
        let h = minH + (0.6 * hLocal + 0.4 * hCluster) * (maxH - minH);
        if (hash(k * 1.7 + side * 3.1) < 0.10) h = Math.min(maxH * 1.5, h * 1.5);  // landmark tower
        const col = palette[((idx % palette.length) + palette.length) % palette.length];
        const wcol = lit ? WINTINTS[Math.floor(hash(k * 2.1 + side) * WINTINTS.length) % WINTINTS.length] : undefined;
        building(k, side, gap, w, h, depth + (s - 0.5) * depth * 0.3, {
          _kit: true,   // kit-internal: skip building()'s swapped-dimensions heuristic
          wall: col, floor: opts.floor || (4 + s * 3),
          lit: lit, windowCol: opts.windowCol || wcol,
          // NO `setback:` KEY HERE: building() never reads it (its massing knob
          // is `arch`), so every city circuit is tuned with the hash-picked
          // archetypes you see now. Honouring it (arch: "setback" for the tall
          // third) is a CHANGE OF LOOK on every street circuit and, measured,
          // one more severe interpenetration on Baku (clip-audit 31 -> 32).
          // Five circuit call sites (suzuka, monaco x3, bahrain) still pass a
          // dead `setback: true`; if the setback look is wanted, do it
          // deliberately across all six sites with the clip baselines
          // re-measured — see docs/archive/research/CAMPAIGN-2026-08.md.
        });
        idx++;
      });
    };
    const house = (k, side, gap, w, h, d, opts) => {
      opts = opts || {};
      const dist = gap + w / 2;
      const p = anchor(k, side, dist), b = [p.r, p.u, p.t];
      const ifx = p.c[0] - p.r[0] * side * w / 2, ifz = p.c[2] - p.r[2] * side * w / 2;
      if (onTrack(ifx, ifz, 2)) {
        ctx.noteSuppressed("house", `house SUPPRESSED at k=${k} side=${side}: gap=${gap} w=${w}`);
        return;
      }
      const houseRec = ctx.note("house", [p.c[0], p.c[1] + h / 2, p.c[2]], [w, h, d], { k, side });
      const hh = hash(k * 6.7 + side * 3.9 + gap);
      const wall = opts.wall || HOUSE_WALLS[Math.floor(hh * HOUSE_WALLS.length) % HOUSE_WALLS.length];
      const roofCol = opts.roof || HOUSE_ROOFS[Math.floor(hash(k * 9.1 + side) * HOUSE_ROOFS.length) % HOUSE_ROOFS.length];
      const roofType = opts.roofType || (hh > 0.5 ? "hip" : "gable");
      const nightLit = NIGHT && opts.lit !== false;
      // Main box mass: refused, nothing stands, so no roof, chimney or windows
      // and the record goes back (as building() and motorhome(), #10152 m2).
      if (addBox(out, vadd(p.c, p.u, h / 2), [w, h, d], wall, b) === false) { if (ctx.unnote) ctx.unnote(houseRec); return; }
      const roofH = h * (0.42 + hash(k * 13.3 + side) * 0.20);
      const roofSz = [w * 1.10, roofH, d * 1.10];
      if (roofType === "hip") addPyramid(out, vadd(p.c, p.u, h), roofSz, roofCol, b);
      else addPrism(out, vadd(p.c, p.u, h), roofSz, roofCol, b);
      // Chimney on most houses (skip on some for variety).
      if (hash(k * 17 + side) > 0.3) {
        const cc = vadd(vadd(vadd(p.c, p.r, w * 0.22 * side), p.t, d * 0.12), p.u, h * 0.65);
        addCyl(out, cc, 0.32, roofH * 0.95, [0.40, 0.36, 0.34], 4, b);
      }
      const faceOff = -side * (w / 2 + 0.02);
      const winCol = opts.window || (nightLit ? [1.55, 1.10, 0.55] : [0.72, 0.80, 0.84]);
      addBox(out, vadd(vadd(p.c, p.r, faceOff), p.u, 1.0), [0.06, 2.0, 1.1], [0.26, 0.18, 0.13], b);
      for (const wx of [-d * 0.26, d * 0.26]) {
        addBox(out, vadd(vadd(vadd(p.c, p.r, faceOff), p.t, wx), p.u, h * 0.58), [0.06, 1.1, 1.0], winCol, b);
      }
    };
    const motorhome = (k, side, gap, w, h, d, opts) => {
      opts = opts || {};
      const dist = gap + w / 2;
      const p = anchor(k, side, dist), b = [p.r, p.u, p.t];
      const ifx = p.c[0] - p.r[0] * side * w / 2, ifz = p.c[2] - p.r[2] * side * w / 2;
      if (onTrack(ifx, ifz, 2)) {
        ctx.noteSuppressed("motorhome", `motorhome SUPPRESSED at k=${k} side=${side}: gap=${gap} w=${w}`);
        return;
      }
      const mhRec = ctx.note("motorhome", [p.c[0], p.c[1] + h / 2, p.c[2]], [w, h, d], { k, side });
      const hh = hash(k * 7.3 + side * 4.1 + gap);
      const body = opts.wall || MOTORHOME_BODY[Math.floor(hh * MOTORHOME_BODY.length) % MOTORHOME_BODY.length];
      const accent = opts.accent || [0.75, 0.10, 0.10];
      const nightLit = NIGHT && opts.lit !== false;
      const winCol = opts.window || (nightLit ? [1.5, 1.3, 0.85] : [0.30, 0.36, 0.42]);
      const loH = h * 0.56;
      const start = out.pos.length;
      if (addBox(out, vadd(p.c, p.u, loH / 2), [w, loH, d], body, b) === false) {
        if (ctx.unnote) ctx.unnote(mhRec);   // first box refused: nothing stands (#9486)
        return;
      }
      addBox(out, vadd(p.c, p.u, loH + (h - loH) / 2), [w * 0.86, h - loH, d * 0.90], body, b);
      // Window ribbon along the lower deck's road-facing wall.
      const faceOff = -side * (w / 2 + 0.02);
      addBox(out, vadd(vadd(p.c, p.r, faceOff), p.u, loH * 0.62), [0.05, loH * 0.30, d * 0.82], winCol, b);
      // Livery accent stripe along the base.
      addBox(out, vadd(vadd(p.c, p.r, faceOff * 1.001), p.u, loH * 0.12), [0.06, loH * 0.14, d * 0.94], accent, b);
      const awnDist = w * 0.42;
      const awnC = vadd(vadd(p.c, p.r, faceOff - side * awnDist), p.u, loH * 0.92);
      const awning = addBox(out, awnC, [0.05, 0.10, d * 0.9], opts.awning || [0.20, 0.22, 0.26], b);
      // Each post stands on the ground under it, not the road frame: cota's
      // 60 m body runs onto rising ground and its end posts were 2.1 and
      // 6.2 m under the terrain (#5088). A post whose ground is above the
      // awning has nothing to hold up there and is left out.
      if (awning !== false) for (const e of [-1, 1]) {
        const topC = vadd(vadd(vadd(p.c, p.r, faceOff - side * awnDist), p.t, e * d * 0.42), p.u, loH * 0.92 - 0.05);
        const gy = terrainYAt(topC[0], topC[2]);
        const base = Number.isFinite(gy) ? gy - 0.2 : topC[1] - (loH * 0.92 + 0.25) * p.u[1];
        const len = (topC[1] - base) / Math.max(0.5, p.u[1]);
        if (len > 0.3) addCyl(out, vadd(topC, p.u, -len), 0.05, len, [0.35, 0.35, 0.38], 4, b);
      }
      // Roof AC / satellite unit.
      if (hh > 0.25) addBox(out, vadd(p.c, p.u, h + 0.3), [w * 0.28, 0.5, d * 0.20], [0.55, 0.56, 0.58], b);
      ctx.reserveEmittedSolid(out, start, b);
    };
    // Tapered tower (control tower, spire) + optional antenna mast.
    const tower = (k, side, dist, baseW, h, opts) => {
      opts = opts || {};
      const p = anchor(k, side, dist), b = [p.r, p.u, p.t];
      const ifx = p.c[0] - p.r[0] * side * baseW / 2;
      const ifz = p.c[2] - p.r[2] * side * baseW / 2;
      if (onTrack(ifx, ifz, 0)) {
        ctx.noteSuppressed("tower", `tower SUPPRESSED at k=${k} side=${side}: dist=${dist} baseW=${baseW}`);
        return;
      }
      ctx.note("tower", [p.c[0], p.c[1] + h / 2, p.c[2]], [baseW, h, baseW], { k, side });
      addFrustum(out, vadd(p.c, p.u, -0.6), baseW * 0.5, baseW * 0.335, h + 0.6, opts.col || [0.70, 0.72, 0.75], opts.seg || 8, b);   // base sunk 0.6
      const glass = opts.glassCol || [0.40, 0.52, 0.64];
      const rAt = (f) => baseW * (0.5 - 0.165 * f) * 1.03;
      addCyl(out, vadd(p.c, p.u, h * 0.40), rAt(0.40), h * 0.05, glass, opts.seg || 8, b);
      addCyl(out, vadd(p.c, p.u, h * 0.66), rAt(0.66), h * 0.05, glass, opts.seg || 8, b);
      addBox(out, vadd(p.c, p.u, h * 0.84), [baseW * 0.62, baseW * 0.05, baseW * 0.62], opts.deckCol || [0.26, 0.28, 0.32], b);   // observation deck
      if (opts.cap) addBox(out, vadd(p.c, p.u, h), [baseW * 0.7, baseW * 0.18, baseW * 0.7], opts.capCol || [0.2, 0.2, 0.24], b);
      const mastH = opts.mast === true ? Math.max(4, h * 0.12) : opts.mast;
      if (mastH) addCyl(out, vadd(p.c, p.u, h + (opts.cap ? baseW * 0.09 : 0)), 0.18, mastH, [0.3, 0.3, 0.32], 4, b);
      blockAt(k, side, dist - baseW * 0.5, baseW * 0.5);   // solid base
    };
    const billboard = (k, side, gap, w, h, col, opts) => {
      const st = (opts && opts.style) || kitOf("board", "panel");
      const p = anchor(k, side, gap), b = [p.r, p.u, p.t];
      // The face is s:[1,1,w] ALONG the tangent, so `w` is the panel's length
      // down the road, not its reach toward it. Using it as a radial margin
      // needed gap > w/2+1 and killed every board with a normal gap (all 44
      // at Qatar, all 7 at Monaco). Guard the two panel ends instead.
      const e0 = vadd(p.c, p.t, w / 2), e1 = vadd(p.c, p.t, -w / 2);
      if (onTrack(e0[0], e0[2], 1.0) || onTrack(e1[0], e1[2], 1.0)) {
        ctx.noteSuppressed("billboard", `billboard SUPPRESSED at k=${k} side=${side}: gap=${gap} w=${w} (a panel end is on the road)`);
        return;
      }
      const boardRec = ctx.note("billboard", vadd(p.c, p.u, h + 1.6), [0.3, 3.2, w], { k, side });
      let landed = 0;
      const place = { o: p.c, r: p.r, u: p.u, t: p.t };
      const postCol = (opts && opts.postCol) || [0.2, 0.2, 0.22];
      const posts = st === "fascia" ? []
        : st === "monopole" || st === "tower" ? [0]
        : [-w * 0.4, w * 0.4];
      for (const o of posts)
        landed += ctx.instance(`billboard-post|${h}|${st}|${postCol.join(",")}`,
          { o: vadd(p.c, p.t, o), r: p.r, u: p.u, t: p.t },
          (rec) => {
            rec.mat(0);   // never inherit a leaked out._mat (graph-parity matInherit)
            if (st === "monopole" || st === "tower") {
              rec.cyl([0, -0.4, 0], 0.42, h + 0.4, postCol, 8);                 // one fat column
              rec.box([0, h + 0.1, 0], [0.9, 0.5, 1.6], postCol);               // panel bracket
            } else if (st === "banner") {
              rec.cyl([0, -0.4, 0], 0.09, h + 3.6, postCol, 5);                 // slim mast
            } else if (st === "led") {
              rec.cyl([0, -0.4, 0], 0.16, h + 0.4, postCol, 5);
              rec.box([0, h + 3.4, 0], [0.5, 0.3, 0.5], postCol);               // service walkway
            } else {
              rec.cyl([0, -0.4, 0], 0.12, h + 0.4, postCol, 4);                 // posts, base sunk
            }
          },
          { kind: "billboard", k, side });
      let face = col || [0.9, 0.85, 0.2];
      if (NIGHT) face = [Math.min(1.45, face[0] * 1.30 + 0.10),
                         Math.min(1.45, face[1] * 1.30 + 0.10),
                         Math.min(1.45, face[2] * 1.30 + 0.10)];
      // postCol belongs in the key: four branches paint with it, which two
      // callers with different post colours were silently sharing. `side` does
      // only for the panel, whose rear support strut sits at `side * 0.5` (a
      // shared template put the strut on the TRACK-facing front of every
      // mixed-side board — Silverstone, Montreal). The height `h` is only a
      // lift of the whole face, so it rides in the place origin (u has scale 1)
      // and every height shares one model; fascia sits on the barrier at any h.
      const fascia = st === "fascia";
      const panel = !FACE_STYLES.has(st);
      const faceLanded = ctx.instance(`billboard-face|${st}` + (panel ? `|${side}` : "") + `|${postCol.join(",")}`,
        Object.assign({ s: [1, 1, w], col: face }, place, fascia ? null : { o: vadd(p.c, p.u, h) }),
        (rec) => {
          const NC = TrackGraph.NODE_COLOR, h = 0;   // canonical: the face's foot, lifted by the origin
          if (st === "trivision") {
            for (let i = 0; i < 3; i++)
              rec.box([(i - 1) * 0.16, h + 0.6 + i * 1.05, 0], [0.42, 0.95, 1], NC);
          } else if (st === "arched") {
            rec.box([0, h + 1.6, 0], [0.3, 3.2, 1], NC);
            rec.prism([0, h + 3.5, 0], [0.3, 0.9, 1], NC);
          } else if (st === "led") {
            rec.box([0, h + 2.0, 0], [0.22, 3.9, 1], NC);                       // thin screen
            rec.box([0, h + 0.0, 0], [0.42, 0.30, 1], postCol);                 // bezel
            rec.box([0, h + 4.0, 0], [0.42, 0.26, 1], postCol);
          } else if (st === "fascia") {
            rec.box([0, 1.35, 0], [0.24, 1.5, 1], NC);                          // low, on the barrier
          } else if (st === "banner") {
            rec.mat(MAT.FABRIC);
            rec.box([0, h + 2.2, 0], [0.10, 4.4, 1], NC);
            rec.mat(0);
          } else if (st === "monopole" || st === "tower") {
            rec.box([0, h + 2.1, 0], [0.32, 4.2, 1], NC);
            rec.box([0, h - 0.2, 0], [0.5, 0.34, 1], postCol);                  // return wing
          } else {                                                             // panel (default): framed hoarding
            rec.box([0, h + 1.6, 0], [0.30, 3.2, 1], NC);                       // advert face
            rec.box([0, h + 3.3, 0], [0.36, 0.22, 1], postCol);                 // top frame rail
            rec.box([0, h - 0.1, 0], [0.36, 0.22, 1], postCol);                 // bottom frame rail
            rec.box([side * 0.5, h + 1.6, 0], [0.6, 0.4, 0.5], postCol);        // rear support strut
          }
        },
        { kind: "billboard", k, side });
      landed += faceLanded;
      if (faceLanded && ctx.adMark) {
        const [y, fh, x] = FACE_AD[st] || FACE_AD.panel, mid = vadd(p.c, p.u, y + (fascia ? 0 : h));
        // The face's own box, asked again: a frame rail can land where the road guard took the face.
        if (!rejBox(mid, [x * 2, fh, w], b)) ctx.adMark({ c: vadd(mid, p.r, -side * x), n: p.r.map((v) => -side * v), u: p.u, t: p.t,
          w, h: fh, bg: face, k, side });
      }
      // Nothing landed (the graph dropped posts and face whole): no record and
      // no blockAt in front of empty ground (#7243 3a).
      if (!landed) { if (ctx.unnote) ctx.unnote(boardRec); return; }
      blockAt(k, side, gap, w * 0.4);   // posts + panel face → stop before it
    };

    return { neonFacade, building, neonTower, neonSign, streetLamp,
             cityFront, house, motorhome, tower, billboard };
  }

  return { create, FACADE_FRAC };
})();
Object.freeze(SceneryCity);
