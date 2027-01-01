/* Apex 26 — wheel geometry and rotating/fixed layers; create receives shared primitive builders and palette references; createRaceWheels(G, V, k) owns the race wheel caches, phases, pit crew and drawPlayerWheels for CarDraw (#9284 m3). */
"use strict";

const CarWheels = (function () {
  // Matches PhysicsConsts.WHEEL_R / Car3D.AXLES.wheelY (m; car-axles-pin.test.mjs pins all three). One home for the
  // presentation spin math so createGarage and the race phase step cannot drift.
  const WHEEL_R = 0.34;
  const TWO_PI = Math.PI * 2;
  // speed (m/s) → axle angle delta (rad) for one frame. Front axle scales by
  // (1 − lock) so a lock-up freezes the fronts while the rears keep rolling.
  // Pure: no DOM, no G, no mesh — unit-tested in wheel-phase-math.test.mjs.
  // Returns ONE reused scratch (#5057 row 3: was a fresh {rear, front} per car per frame,
  // 1,320 objects/s on a 22-car grid); read both fields before the next call.
  const _step = { rear: 0, front: 0 };
  function phaseStep(speed, dt, wheelR, lock) {
    const r = wheelR > 0 ? wheelR : WHEEL_R;
    const spin = (speed || 0) / r * (dt || 0);
    const L = lock == null ? 0 : lock;
    _step.rear = spin; _step.front = spin * (1 - L);
    return _step;
  }
  // Brake cue by REFERENCE-LENS distance² (FieldLod.m2's units, #11368): "ring", "flare" or null.
  function brakeCue(lensD2, ringM2, flareM2) {
    return lensD2 < ringM2 ? "ring" : lensD2 < flareM2 ? "flare" : null;
  }
  // Brake-ring draw gate and ramp (queued rings in drawPlayerWheels): one home so
  // __apex.carEffects() and CARVIEW.effects report what the draw uses.
  const BRAKE_RING_HEAT_MIN = 0.05;
  function brakeRingOk(heat, cue) {
    return (heat || 0) > BRAKE_RING_HEAT_MIN && cue === "ring";
  }
  function brakeRingEmissive(heat) {
    return 0.30 + 0.70 * (heat || 0);
  }
  function brakeRingAlpha(heat) {
    return Math.min(1, 0.25 + (heat || 0) * 0.9);
  }
  // A POSED car's arc, k (1/m, +k = LEFT), from its heading change per metre travelled (#12751): a
  // WATCH & DRIVE puppet skips updateCar, so nothing else measures the bend it drives. memo {s, h} is the
  // last anchor (per car); a step under 0.5 m keeps the last k, and a seek (back, or over 40 m: no one-frame
  // chord average), lap wrap or reverse re-anchors and keeps it too.
  // Pure; feeds only the visible steer (steerFrac) and the field's body lean, never a driven car.
  function poseArc(memo, s, head, kPrev) {
    const ds = s - (memo.s ?? s);
    if (ds >= 0 && ds <= 0.5 && memo.s != null) return kPrev || 0;
    let dh = head - (memo.h ?? head);
    dh -= TWO_PI * Math.round(dh / TWO_PI);
    memo.s = s; memo.h = head;
    return ds > 0.5 && ds < 40 ? dh / ds : (kPrev || 0);   // heading = atan2(tx, tz) grows turning LEFT (the road's right is (-tz, tx))
  }
  function wrapPhase(rad) {
    const x = (rad || 0) % TWO_PI;
    return x < 0 ? x + TWO_PI : x;
  }
  // LIVERY WHEEL TINTS (livery rimTint / caliperTint / sidewallInk): paint-only overrides of the brakes catalog
  // colours for ALL four wheels. A field is a [r,g,b] 0..1 array (resolved livery) or "#rrggbb".
  // Unset = NO_TINTS = today's catalog colour. `key` joins every wheel mesh cache key so a livery
  // change rebuilds the wheels; "" when nothing is set (keys stay byte-identical).
  const _tintMemo = new WeakMap();
  const NO_TINTS = Object.freeze({ rim: null, cal: null, ink: null, surf: null, key: "" });
  // RIM FINISH (livery rimFinish): the rim lip, spokes and hub boss take that finish's surface id
  // instead of bare metal ("gloss" = paint). Unset / "inherit" = null = metal, today's wheel.
  function rimSurfOf(v) {
    const M = typeof CarMaterials !== "undefined" ? CarMaterials : null;
    if (!M || typeof v !== "string") return null;
    return v === "gloss" ? M.SURFACES.paint : Object.hasOwn(M.FINISH_SURFACE, v) ? M.FINISH_SURFACE[v] : null;
  }
  // The one livery colour parser is CarMaterials.zoneColour (#9201); it is read at call time
  // because this file evaluates before car-materials.js.
  function tintColour(v) { return v ? CarMaterials.zoneColour(v) : null; }
  const q255 = (c) => c ? c.map((x) => Math.round(x * 255)).join(",") : "";
  // The one rim order (#7719): tint, WHEELS rim, BRAKES rim.
  function rimOf(t, w, b) { return t?.rim || w?.rim || b?.rim; }
  function tints(liv) {
    if (!liv || typeof liv !== "object") return NO_TINTS;
    let t = _tintMemo.get(liv);
    if (t) return t;
    const rim = tintColour(liv.rimTint), cal = tintColour(liv.caliperTint), ink = tintColour(liv.sidewallInk), surf = rimSurfOf(liv.rimFinish);
    t = !rim && !cal && !ink && !surf ? NO_TINTS : Object.freeze({ rim, cal, ink, surf,
      key: "|w" + q255(rim) + ";" + q255(cal) + (ink ? ";" + q255(ink) : "") + (surf ? ";f" + surf : "") });
    _tintMemo.set(liv, t);
    return t;
  }
  // Available on the first garage visit, before the race-session bundle loads.
  // Fitted mesh layers are built once; all rolling and steering use transforms.
  function createGarage(gfx) {
    let key = "", meshes = null, matRef = null, ax;   // ax: Car3D.AXLES, read at prepare (this file evaluates first)
    const local = new Float32Array(16), world = new Float32Array(16);
    function release() {
      if (meshes && gfx.freeMesh) for (const mesh of meshes) gfx.freeMesh(mesh);
      meshes = null; key = ""; matRef = null;
    }
    function prepare(next, liv, tiers, worn = false) {
      if (worn) next += "|worn";
      if (meshes && key === next) return;
      release();
      const v = tiers._visual || {}, t = v.tyres, b = v.brakes, w = v.wheels, tint = tints(liv);
      const band = t && t.band || Car3D.TYRE_BAND[tiers.tyres] || Car3D.TYRE_BAND[1];
      const cal = tint.cal || (b && b.cal) || Car3D.BRAKE_CALIPER[tiers.brakes];
      const rim = rimOf(tint, w, b);
      // The garage turntable's wheels at the player's desktop level (EXTREME tyres there; 0 on every phone).
      const gd = Car3D.garageDetail ? Car3D.garageDetail().detail : 0;
      const f = Car3D.buildWheelLayers(.32, band, cal, rim, false, t, b, w, tint.ink, tint.surf, gd, worn ? 1 : 0);
      const r = Car3D.buildWheelLayers(.38, band, cal, rim, false, t, b, w, tint.ink, tint.surf, gd, worn ? 1 : 0);
      const pending = [];
      try {
        for (const data of [f.rotating, f.fixed, r.rotating, r.fixed]) pending.push(gfx.createMesh(data));
      } catch (error) {
        if (gfx.freeMesh) for (const mesh of pending) if (mesh) gfx.freeMesh(mesh);
        throw error;
      }
      // A null mesh (lost context) keeps nothing: the key stays unset, so the next prepare rebuilds (#11839 A3).
      if (pending.some((mesh) => !mesh)) {
        if (gfx.freeMesh) for (const mesh of pending) if (mesh) gfx.freeMesh(mesh);
        return;
      }
      meshes = pending; key = next; ax = Car3D.AXLES;
    }
    const opts = { doubleSided: true };
    function draw(base, distance, steer, material) {
      if (!meshes) return;
      // Same mat every turntable frame: re-link only on change (a re-link deopts V8).
      if (material !== matRef) { Object.setPrototypeOf(opts, material || null); matRef = material; }
      // angle = distance / R (same as integrating v/R·dt along the path).
      const spin = (distance || 0) / WHEEL_R, cp = Math.cos(spin), sp = Math.sin(spin);
      for (let axle = 0; axle < 2; axle++) for (let side = -1; side <= 1; side += 2) {
        const a = axle ? 0 : steer, ca = Math.cos(a), sa = Math.sin(a);
        for (let fixed = 0; fixed < 2; fixed++) {
          const c = fixed ? 1 : cp, s = fixed ? 0 : sp;
          local.fill(0); local[0] = ca; local[2] = -sa;
          local[4] = sa * s; local[5] = c; local[6] = ca * s;
          local[8] = sa * c; local[9] = -s; local[10] = ca * c;
          local[12] = side * (axle ? .76 : .79); local[13] = ax.wheelY;
          local[14] = axle ? ax.rearZ : ax.frontZ; local[15] = 1;
          M4.mulTo(world, base, local);
          gfx.draw(meshes[axle * 2 + fixed], world, opts);
        }
      }
    }
    return { prepare, draw, release };
  }
  function create(context) {
    const { SURFACES, TYRE, INTAKE, AXLES } = context;
    const { addTri, addQuad, addBox, addSpan } = context.geometry;

    // Wheel face profile. 2026 regs dropped the aero dish: the DEFAULT wheel is
    // an open rim (lip + spokes + centre-lock nut, brake disc visible through
    // the gaps). The 2022–25 three-ring COVER is opt-in only — `tyreStyle.cover`
    // or `wheelStyle.cover` (truthy). `coverVanes` alone must NOT build a cover;
    // vanes only dress a face that is already covered.
    // Value ORDER on a covered face: bright machined rim around a DARK dish —
    // the other way up reads as a road-car hubcap under a studio key.
    const LIP      = [0.40, 0.41, 0.44];     // machined rim, the brightest ring
    const COVER    = [0.24, 0.245, 0.27];    // dish wall (cover path only)
    const COVER_IN = [0.14, 0.14, 0.16];     // its floor, deepest in shadow
    const LIP_R  = 0.90;    // rim lip runs rimR*0.90 .. rimR
    const DISH_R = 0.40;    // dish wall ends here, where the hubcap starts
    const DISH_D = 0.050;   // recessed inboard — 50 mm so the bowl reads in the garage
    // Default open spoke count when recipe leaves spokes:0. Must stay well below
    // catalog 6-spoke options (spoked, sig_racingbulls_rim) so parts-sweep's
    // WEAK_MM (20 mm) Hausdorff still separates them from standard.
    const OPEN_SPOKES = 3;

    function addWheel(out, cx, cy, cz, r, w, bandColor, caliperColor, rimColor,
                      grooved, tyreStyle, fixedOut, brakeStyle, wheelStyle, inkColor, rimSurf, wear = 0) {
      // `rimColor` is the brakes recipe's `rim` key. It reached this line and then
      // DIED here: RC was computed and never read once, so the nine catalog
      // options that set a rim colour painted nothing. The clamp scan
      // (tools/car/parts-sweep.mjs --clamp-scan) measured brakes/rim at 0.0000 m2 of
      // colour over its entire range, which is what a key with no consumer looks
      // like. The rim faces below take RC now. RIM_DEF reproduces the hardcoded
      // value those faces used before, so a car with no `rim` set is byte-identical.
      const RIM_DEF = [0.31, 0.31, 0.34];
      const RC = rimColor || RIM_DEF, RS = rimSurf || SURFACES.metal;   // RS: livery RIM FINISH (tints().surf); unset = metal
      const RC_DEEP = [RC[0] * 0.39, RC[1] * 0.39, RC[2] * 0.41];   // dish floor, in shadow
      // 18 -> 24: an 18-gon tyre reads visibly polygonal in any close shot.
      // +29% wheel tris, same draw-call count; ceilings in parts-physics raised
      // with the measurement (480 per wheel).
      // meshHi (CarGeometry detail 1 / 2): 48 / 64. Every pattern below that counted segments (cover peeks)
      // counts the detail-0 segment `ib` instead, so a finer wheel keeps today's layout.
      // X2: the small fixed rings (hat, dish, tape, nut collar) double. rw: tread normals from its real shape (js/car/car-shade.js)
      const LVL = CarGeometry.level(), SEG = [24, 48, 64][LVL], X2 = LVL ? 2 : 1, rw = typeof CarShade !== "undefined" && CarShade.any();
      const x0 = cx - w/2, x1 = cx + w/2;
      const rimR = r * 0.68;
      const coverOpen = brakeStyle && brakeStyle.coverOpen || 0;
      // Explicit cover flag only — never infer from coverVanes / dish / spokes.
      const useCover = !!(tyreStyle && tyreStyle.cover) || !!(wheelStyle && wheelStyle.cover);
      // Deep dish (Full Disc): flatter closed face so it reads as a sealed
      // cover, not a ribbed bowl with caliper gaps. Its face takes the livery
      // rim finish (RS) like the rest of the rim. Hoisted out of the per-segment
      // loop (#3111 F18); hubLift is the F13 boss/nut lift onto its floor.
      const deepCover = useCover && Math.round((wheelStyle && wheelStyle.dish) || 0) >= 2;
      const dishD = deepCover ? DISH_D * 0.35 : DISH_D;
      const faceCol = deepCover ? RC : COVER, faceSurf = deepCover ? RS : SURFACES.carbon;
      const floorCol = deepCover ? RC_DEEP : COVER_IN;
      const hubLift = deepCover ? dishD + 0.011 : 0;   // nut back face 1 mm proud of the floor
      const rotorScale = brakeStyle && brakeStyle.rotorScale || 1;
      const tyreShoulder = Math.max(0, Math.min(2, Math.round((tyreStyle && tyreStyle.shoulder) || 0)));
      // The DEFAULT profile was [[0,1],[1,1]] — a perfectly cylindrical tread
      // meeting the sidewall at a hard 90 deg corner, i.e. a can, on the object
      // closest to both the chase and the cockpit camera. A real slick's shoulder
      // rounds over roughly the outer 30 mm of a 355 mm tread and gives up ~12 mm
      // of its 360 mm radius doing it: 0.966 of r over 0.075 of the width is that
      // measurement at this model's scale.
      // The `shoulder` knob's two tiers MOVED UP with it. They were 0.945 / 0.90
      // against a flat 1.0 baseline; leaving them there while the baseline gained
      // a shoulder collapses the first rung to 3.1 mm of surface displacement,
      // under the 5 mm optical floor (tools/car/parts-sweep.mjs THRESHOLDS), and
      // tyres/soft — whose only geometry key is `shoulder: 1` — measures as a
      // recolour. Re-spaced to 0.920 / 0.874 with matching wider rolls, each rung
      // is ~15 mm of radius and ~8 mm of surface, the same step the knob had
      // before. The knob's RANGE grows; nothing is widened to let a thin recipe
      // through.
      const TYRE_CROWN = 0.948, CROWN_W = 0.090;
      const SH1 = 0.920, SH1_W = 0.11, SH2 = 0.874, SH2_W = 0.15;
      const edgeRm = tyreShoulder === 2 ? SH2 : tyreShoulder === 1 ? SH1 : TYRE_CROWN;
      const grooveCount = tyreStyle && tyreStyle.grooves != null
        // `grooved` is the legacy BOOLEAN ARGUMENT, kept for callers that build a
        // wheel with no recipe at all (Car3D.buildWheel(0.34, band)). It is no
        // longer a recipe key: every tyre recipe set BOTH `grooved` and `grooves`,
        // which meant `grooved` was always shadowed here, and --clamp-scan
        // measured it flat over its whole range. Registry, merge default and all
        // 27 recipes dropped it together.
        ? tyreStyle.grooves : grooved ? 3 : 0;
      const worn = wear & 1, flat = wear & 2;
      const grooveDepth = (tyreStyle && tyreStyle.grooveDepth || 0.045) * (worn ? 0.45 : 1);
      const PROFILE = [];
      if (tyreShoulder === 1) {
        PROFILE.push([0, SH1], [SH1_W, 1]);
      } else if (tyreShoulder === 2) {
        PROFILE.push([0, SH2], [SH2_W, 1]);
      } else {
        PROFILE.push([0, TYRE_CROWN], [CROWN_W, 1]);
      }
      for (let g = 0; g < grooveCount; g++) {
        const mid = (g + 1) / (grooveCount + 1);
        PROFILE.push([mid - 0.025, 1], [mid, 1 - grooveDepth], [mid + 0.025, 1]);
      }
      if (tyreShoulder === 1) {
        PROFILE.push([1 - SH1_W, 1], [1, SH1]);
      } else if (tyreShoulder === 2) {
        PROFILE.push([1 - SH2_W, 1], [1, SH2]);
      } else {
        PROFILE.push([1 - CROWN_W, 1], [1, TYRE_CROWN]);
      }
      const i0 = out.pos.length / 3;
      for (const [xf, rm] of PROFILE) {
        const x = x0 + (x1 - x0) * xf, rr = r * rm;
        for (let i = 0; i < SEG; i++) {
          const a = (i / SEG) * Math.PI * 2;
          const c = Math.cos(a), s = Math.sin(a);
          // Buffed shoulders and rubber pickup are baked into the rotating tread.
          // The front lock scar passes the ground at phase zero, matching the suspension thump.
          const scar = flat && c < -0.86 && xf > 0 && xf < 1;
          const scuff = worn && xf > 0 && xf < 1 ? 0.035 + 0.025 * Math.sin(5 * a + 13 * xf) : 0;
          const lift = scar ? 0.12 : scuff;
          out.pos.push(x, cy + (scar ? Math.max(-0.965 * r, rr * c) : rr * c), cz + rr * s);
          out.nrm.push(0, c, s);
          out.col.push(TYRE[0] + lift, TYRE[1] + lift, TYRE[2] + lift);
          out.mat.push(SURFACES.rubber);
        }
      }
      for (let ri = 0; ri < PROFILE.length - 1; ri++) {
        for (let i = 0; i < SEG; i++) {
          const i2 = (i + 1) % SEG;
          const A = i0 + ri*SEG + i, B = i0 + ri*SEG + i2, C = i0 + (ri+1)*SEG + i2, D = i0 + (ri+1)*SEG + i;
          out.idx.push(A, B, C, A, C, D);
        }
      }
      if (rw) CarShade.vertexNormals(out, i0, out.pos.length / 3);
      const outerR = r * edgeRm;
      for (let i = 0; i < SEG; i++) {
        const a0 = (i / SEG) * Math.PI * 2, a1 = ((i+1) / SEG) * Math.PI * 2;
        const ya0 = cy + outerR*Math.cos(a0), za0 = cz + outerR*Math.sin(a0);
        const ya1 = cy + outerR*Math.cos(a1), za1 = cz + outerR*Math.sin(a1);
        const rya0 = cy + rimR*Math.cos(a0), rza0 = cz + rimR*Math.sin(a0);
        const rya1 = cy + rimR*Math.cos(a1), rza1 = cz + rimR*Math.sin(a1);
        const A0=[x0,ya0,za0], A1=[x0,ya1,za1], B0=[x1,ya0,za0], B1=[x1,ya1,za1];
        const R0=[x1,rya0,rza0], R1=[x1,rya1,rza1];
        // SINGLE face per wall (no coincident duplicate). The wheel is drawn
        // CULL-OFF (double-sided, see getPlayerWheelMeshes / the wheel draw opts), so
        // each single face shows from BOTH sides — opaque from outside, from behind,
        // and through the spoke gaps — with nothing to z-fight. That was the whole
        // "translucent tyre" bug: double-wound coincident faces flickering on real
        // mobile depth precision (SwiftShader tolerated it, so it looked solid headless).
        addQuad(out, B0, B1, R1, R0, TYRE, SURFACES.rubber);
        const L0=[x0,rya0,rza0], L1=[x0,rya1,rza1];
        addQuad(out, A0, A1, L1, L0, TYRE, SURFACES.rubber);
        // Rim face. Cover path: three rings (lip / dish / floor) with coverOpen
        // and caliper-clock peeks so brakes show through. Open path (default):
        // lip annulus only — spokes + hub nut fill the face; coverOpen is a
        // no-op when there is no cover to open.
        const aMid = (i + 0.5) / SEG * Math.PI * 2;
        const calClock = brakeStyle && brakeStyle.caliperPos || 0;
        // Peek holes only when the cover is intentionally open (coverOpen>0). A
        // closed STYLE Full Disc (cover + coverOpen 0) must stay sealed.
        const peekCal = useCover && coverOpen > 0
          && Math.abs(Math.atan2(Math.sin(aMid - calClock), Math.cos(aMid - calClock))) < 0.28;
        const ib = Math.floor(i * 24 / SEG);
        const coverSeg = useCover && (!coverOpen || ib % (coverOpen >= 2 ? 2 : 3) !== 0) && !peekCal;
        if (coverSeg || !useCover) {
          for (const sd of [[x1, 1], [x0, -1]]) {
            const xw = sd[0], dir = sd[1];
            const P = (rad, a, dx) => [xw + dir * dx,
              cy + rad * Math.cos(a), cz + rad * Math.sin(a)];
            // 1. rim lip: bright annulus at the wall plane (both paths).
            addQuad(out, P(rimR, a0, 0), P(rimR, a1, 0),
                         P(rimR * LIP_R, a1, 0), P(rimR * LIP_R, a0, 0), LIP, RS);
            if (!useCover) continue;
            // 2. dish: falls INBOARD as it goes in, so the light gradient across it
            //    reads as a bowl rather than a disc.
            addQuad(out, P(rimR * LIP_R, a0, 0), P(rimR * LIP_R, a1, 0),
                         P(rimR * DISH_R, a1, dishD), P(rimR * DISH_R, a0, dishD),
                         faceCol, faceSurf);
            // 3. floor of the dish, out to the hubcap that already sits on it.
            addTri(out, [xw + dir * dishD, cy, cz],
                         P(rimR * DISH_R, a0, dishD), P(rimR * DISH_R, a1, dishD),
                         floorCol, SURFACES.carbon);
          }
        }
      }
      // Cover-only: five raised spoke ribs across each dish. Proud of the floor
      // by a third of the dish depth so they catch the key. Open rims use real
      // extruded spokes instead (below). Deep-dish closed covers (Full Disc)
      // skip the ribs — they read as floating winglets / open spokes.
      const coverRibs = useCover && Math.round((wheelStyle && wheelStyle.dish) || 0) < 2;
      if (coverRibs) for (const sd of [[x1, 1], [x0, -1]]) {
        const xw = sd[0], dir = sd[1];
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2 + 0.31, hw = 0.13;
          const P = (rad, aa, dx) => [xw + dir * dx,
            cy + rad * Math.cos(aa), cz + rad * Math.sin(aa)];
          addQuad(out, P(rimR * DISH_R, a - hw, DISH_D * 0.22), P(rimR * DISH_R, a + hw, DISH_D * 0.22),
                       P(rimR * 0.28, a + hw * 1.8, DISH_D * 0.22), P(rimR * 0.28, a - hw * 1.8, DISH_D * 0.22),
                       LIP, RS);
        }
      }
      // Cap at 0.52 so STYLE Big Disc (rotorScale ~1.7) can grow past carbon's
      // ~0.38 — the old 0.40 ceiling collapsed every rotorScale ≥ 1.25 onto one size.
      const rotorOuter = r * Math.min(0.52, 0.32 * rotorScale);
      const rotorInner = r * 0.17;
      const rotorDetail = brakeStyle && brakeStyle.rotor || 0;
      const discFaceRotor = Math.max(0, Math.min(2, Math.round((brakeStyle && brakeStyle.discFace) || 0)));
      const nRot = Math.max(0, Math.round(rotorDetail)) * 3;
      const carbonDisc = rotorDetail >= 2 || discFaceRotor > 0;
      const rotorCol = carbonDisc ? [0.12, 0.12, 0.13] : [0.24, 0.24, 0.26];
      const rotorSurf = carbonDisc ? SURFACES.carbon : SURFACES.metal;
      // THE DISC HAD NO EDGE. It was two flat annuli at x0+8mm and x1-8mm with
      // nothing joining them — not a solid, just two floating rings. A flat
      // annulus has zero silhouette, which is why `rotorScale` measures 12.66 mm
      // WEAK on a change that moves rotorOuter by 13.1 mm: the radius grows and
      // no camera can tell. A cylindrical band between the two faces is the
      // surface that actually catches a rim light through the spokes.
      for (let i = 0; i < SEG; i++) {
        const a0 = i / SEG * Math.PI * 2, a1 = (i + 1) / SEG * Math.PI * 2;
        const E = (a, xx) => [xx, cy + rotorOuter * Math.cos(a), cz + rotorOuter * Math.sin(a)];
        addQuad(out, E(a0, x0 + 0.008), E(a1, x0 + 0.008), E(a1, x1 - 0.008), E(a0, x1 - 0.008),
          rotorCol, rotorSurf);
      }
      for (const face of [[x0 + 0.008, -1], [x1 - 0.008, 1]]) {
        for (let i = 0; i < SEG; i++) {
          const a0 = i / SEG * Math.PI * 2, a1 = (i + 1) / SEG * Math.PI * 2;
          const P = (rad, a) => [face[0], cy + rad*Math.cos(a), cz + rad*Math.sin(a)];
          addQuad(out, P(rotorOuter,a0), P(rotorOuter,a1), P(rotorInner,a1), P(rotorInner,a0),
            rotorCol, rotorSurf);
        }
        for (let i = 0; i < nRot; i++) {
          const a = i / nRot * Math.PI * 2, rr = (rotorInner + rotorOuter) * 0.5;
          addBox(out, face[0], cy + rr*Math.cos(a), cz + rr*Math.sin(a),
            0.012, 0.018, 0.018, [0.07,0.07,0.08], SURFACES.carbon);
        }
        if (rotorDetail >= 2) {
          const hatOuter = rotorInner * 1.08, hatInner = rotorInner * 0.52;
          const HAT_SEG = 8 * X2;
          for (let i = 0; i < HAT_SEG; i++) {
            const a0 = i / HAT_SEG * Math.PI * 2, a1 = (i + 1) / HAT_SEG * Math.PI * 2;
            const P = (rad, a) => [face[0], cy + rad*Math.cos(a), cz + rad*Math.sin(a)];
            addQuad(out, P(hatOuter,a0), P(hatOuter,a1), P(hatInner,a1), P(hatInner,a0),
              [0.34, 0.34, 0.37], SURFACES.metal);
          }
        }
        if (discFaceRotor > 0) {
          const marks = discFaceRotor === 1 ? 6 : 4;
          const rad = (rotorInner + rotorOuter) * 0.55;
          const sz = discFaceRotor === 1 ? 0.012 : 0.022;
          const slot = discFaceRotor === 1 ? 1 : 0.40;
          for (let k = 0; k < marks; k++) {
            const a = (k / marks) * Math.PI * 2 + 0.14;
            const my = cy + rad * Math.cos(a), mz = cz + rad * Math.sin(a);
            const hy = sz * 0.5, hz = sz * slot * 0.5;
            addQuad(out,
              [face[0], my - hy, mz - hz], [face[0], my - hy, mz + hz],
              [face[0], my + hy, mz + hz], [face[0], my + hy, mz - hz],
              INTAKE, SURFACES.carbon);
          }
        }
      }
      // The band is always the compound colour (it is how a tyre reads at a glance, the
      // player's and the AI teammate's alike); livery sidewallInk paints the raised letters and rings below.
      const BAND = bandColor || [0.85, 0.10, 0.08];
      const bandWidth = tyreStyle && tyreStyle.bandWidth != null ? tyreStyle.bandWidth : 0.09;
      // bandArcs (B·D6): 0 full ring; 2 / 4 split the band into
      // arcs with a gap between each, a modern split-band sidewall. letters: 1
      // glyph blocks (white unless inked) in each gap, 2 a big lettering ring inboard of the
      // band all the way round (the 1970s raised-letter wall).
      const bandArcs = tyreStyle && (tyreStyle.bandArcs === 2 || tyreStyle.bandArcs === 4) ? tyreStyle.bandArcs : 0;
      const letters = Math.max(0, Math.min(2, Math.round((tyreStyle && tyreStyle.letters) || 0)));
      const gapHalf = bandArcs === 2 ? 0.42 : 0.26;
      const inGap = (a) => {
        if (!bandArcs) return false;
        const step = (Math.PI * 2) / bandArcs;
        const d = ((a - Math.PI / 2) % step + step) % step;
        return d < gapHalf || d > step - gapHalf;
      };
      const outerB = 0.96 * edgeRm, innerB = Math.max(0.76 * edgeRm, outerB - bandWidth);
      const GLYPH = inkColor || [0.95, 0.95, 0.96];
      // D6 decals are CLOSED slabs (fit pass): a single-faced sheet 4 mm off the wall is an
      // open, floating piece. Front quad f → back quad b; every face winds away from the
      // slab's centroid; skipAD / skipBC drop the side shared with a welded neighbour.
      const slab = (f, b, col, skipAD, skipBC) => {
        const ref = [0, 1, 2].map((k) => (f[0][k] + f[1][k] + f[2][k] + f[3][k] + b[0][k] + b[1][k] + b[2][k] + b[3][k]) / 8);
        const face = (q) => {
          const u = [0, 1, 2].map((k) => q[1][k] - q[0][k]), v = [0, 1, 2].map((k) => q[3][k] - q[0][k]);
          const m = [0, 1, 2].map((k) => (q[0][k] + q[2][k]) / 2 - ref[k]);
          const d = (u[1] * v[2] - u[2] * v[1]) * m[0] + (u[2] * v[0] - u[0] * v[2]) * m[1] + (u[0] * v[1] - u[1] * v[0]) * m[2];
          if (d > 0) addQuad(out, q[0], q[1], q[2], q[3], col, SURFACES.rubber);
          else addQuad(out, q[3], q[2], q[1], q[0], col, SURFACES.rubber);
        };
        face(f); face(b); face([f[0], f[1], b[1], b[0]]); face([f[2], f[3], b[3], b[2]]);
        if (!skipBC) face([f[1], f[2], b[2], b[1]]);
        if (!skipAD) face([f[3], f[0], b[0], b[3]]);
      };
      // An annular sector on a sidewall: proud face at xF, rooted at xB inside the rubber.
      const sector = (xF, xB, r0, r1, a0, a1, col, skipAD, skipBC) => {
        const Q = (x) => [[x, cy + r1 * Math.cos(a0), cz + r1 * Math.sin(a0)], [x, cy + r1 * Math.cos(a1), cz + r1 * Math.sin(a1)],
          [x, cy + r0 * Math.cos(a1), cz + r0 * Math.sin(a1)], [x, cy + r0 * Math.cos(a0), cz + r0 * Math.sin(a0)]];
        slab(Q(xF), Q(xB), col, skipAD, skipBC);
      };
      // A row of glyph blocks along an arc: alternating widths read as a word.
      const glyphRow = (xF, xB, aMid, span, r0, r1, n) => {
        for (let g = 0; g < n; g++) {
          const t0 = aMid - span / 2 + (g / n) * span, w = (span / n) * (g % 3 === 1 ? 0.45 : 0.72);
          sector(xF, xB, r * r0, r * r1, t0, t0 + w, GLYPH);
        }
      };
      for (const bs of [[x0, -1], [x1, 1]]) {
        const xb = bs[0] + bs[1] * 0.004;
        // Split band: closed arc slabs 2.5 mm proud (a sheet at 4 mm floated); full ring unchanged.
        const xF = bs[0] + bs[1] * 0.0025, xB = bs[0] - bs[1] * 0.002;
        // W13d (#3414): lettering shared the band's 2.5 mm slab and a ~60 mm
        // radial glyph height — ΔHaus 18 / 8 mm vs medium / soft (under the 20 mm
        // garage-readable floor). The shoulder delta already owns ~18 mm, so
        // glyphs must stand proud past that (22–24 mm) and taller radially to
        // move the Hausdorff; same glyph count keeps the tris budget.
        const letterXF = bs[0] + bs[1] * (letters === 2 ? 0.024 : 0.022);
        const letterXB = bs[0] - bs[1] * 0.002;
        const segIn = (i) => !inGap(((i + 0.5) / SEG) * Math.PI * 2);
        for (let i = 0; i < SEG; i++) {
          const a0 = (i / SEG) * Math.PI * 2, a1 = ((i + 1) / SEG) * Math.PI * 2;
          if (bandArcs) {
            if (segIn(i)) sector(xF, xB, r * innerB, r * outerB, a0, a1, BAND, segIn((i + SEG - 1) % SEG), segIn((i + 1) % SEG));
            continue;
          }
          const P = (rad, a) => [xb, cy + rad * Math.cos(a), cz + rad * Math.sin(a)];
          const A = P(r * outerB, a0), B = P(r * outerB, a1), C = P(r * innerB, a1), D = P(r * innerB, a0);
          addQuad(out, A, B, C, D, BAND, SURFACES.rubber);   // single face (wheel drawn cull-off → shows both sides, no z-fight)
        }
        if (letters === 1 && bandArcs) {
          const mid = (outerB + innerB) / 2;
          for (let k = 0; k < bandArcs; k++) {
            glyphRow(letterXF, letterXB, Math.PI / 2 + k * (Math.PI * 2) / bandArcs, gapHalf * 1.5,
                     mid - 0.055, mid + 0.055, 5);
          }
        } else if (letters === 2) {
          for (let k = 0; k < 4; k++) {
            glyphRow(letterXF, letterXB, k * Math.PI / 2 + Math.PI / 4, 1.05, innerB - 0.130, innerB - 0.010, 7);
          }
        }
      }
      // rimGuard (D6): a proud bead ring in the band colour where the tyre
      // meets the rim, just outboard of the rim lip so the two never overlap.
      if (tyreStyle && tyreStyle.rimGuard) {
        for (const bs of [[x0, -1], [x1, 1]]) {
          for (let i = 0; i < SEG; i++) {   // a closed ring: no side faces between segments
            const a0 = (i / SEG) * Math.PI * 2, a1 = ((i + 1) / SEG) * Math.PI * 2;
            sector(bs[0] + bs[1] * 0.007, bs[0] + bs[1] * 0.002, r * 0.705, r * 0.735, a0, a1, BAND, true, true);
          }
        }
      }
      // sipes (D6): directional chevrons across the tread, a shade lighter
      // than the rubber — how a wet tyre reads from behind.
      if (tyreStyle && tyreStyle.sipes) {
        const SIPE = [0.30, 0.30, 0.32], N = 18, xm = (x0 + x1) / 2;
        for (let k = 0; k < N; k++) {
          const a = (k / N) * Math.PI * 2, rr = r * 1.004, hw = 0.022;
          const P = (x, t, R) => [x, cy + R * Math.cos(t), cz + R * Math.sin(t)];
          const Q = (xa, xb2, R) => [P(xa, a, R), P(xb2, a + 0.12, R), P(xb2, a + 0.12 + hw * 3, R), P(xa, a + hw * 3, R)];
          for (const [xa, xb2] of [[x0 + (x1 - x0) * SH2_W, xm], [x1 - (x1 - x0) * SH2_W, xm]]) {   // flat crown only: past the shoulder a sipe floats
            slab(Q(xa, xb2, rr), Q(xa, xb2, r * 0.996), SIPE);   // closed: rooted 1.4 mm into the tread
          }
        }
      }
      // Raised sidewall lettering ring(s): proud dark annulus inboard of the band
      // (0.006 out vs the band's 0.004, so the two faces never share a plane).
      // A tyre option with no lettering still gets one ring when sidewallInk is set, so the ink always shows.
      const sidewall = Math.max(0, Math.min(2, Math.round((tyreStyle && tyreStyle.sidewall) || 0))) || (inkColor ? 1 : 0);
      if (sidewall > 0) {
        const SW = inkColor || [0.16, 0.16, 0.17];
        const rings = sidewall === 2 ? [[0.700, 0.740], [0.775, 0.805]] : [[0.700, 0.740]];
        for (const bs of [[x0, -1], [x1, 1]]) {
          const xb = bs[0] + bs[1] * 0.006;
          for (const ring of rings) for (let i = 0; i < SEG; i++) {
            const a0 = (i / SEG) * Math.PI * 2, a1 = ((i + 1) / SEG) * Math.PI * 2;
            const P = (rad, a) => [xb, cy + rad * Math.cos(a), cz + rad * Math.sin(a)];
            addQuad(out, P(r * ring[1], a0), P(r * ring[1], a1),
                         P(r * ring[0], a1), P(r * ring[0], a0), SW, SURFACES.rubber);
          }
        }
      }

      // Cover vanes dress a covered face only. On an open rim they densify into
      // a fake dish (factory tyre recipes still set coverVanes:4–12); coverVanes
      // alone never opts the three-ring COVER back in — useCover does.
      // Wheel recipe wins (STYLE Full Disc sets 0). Deep-dish covers default to
      // 0 so a closed disc is not dressed with floating vane ribs.
      const VANE = [0.26, 0.26, 0.30];
      const coverVanes = useCover
        ? (wheelStyle && wheelStyle.coverVanes != null ? wheelStyle.coverVanes
          : tyreStyle && tyreStyle.coverVanes != null ? tyreStyle.coverVanes
          : (deepCover ? 0 : 6))
        : 0;
      for (const ss of [[x0, -1], [x1, 1]]) {
        const xs = ss[0] + ss[1] * 0.014;
        for (let k = 0; k < coverVanes; k++) {
          const a = (k / coverVanes) * Math.PI * 2 + 0.25;
          const uy = Math.cos(a), uz = Math.sin(a), py = -Math.sin(a), pz = Math.cos(a);
          const hw = 0.010, ri = rimR * 0.46, ro = rimR * 0.98;
          const P = (rad, s) => [xs, cy + uy * rad + py * hw * s, cz + uz * rad + pz * hw * s];
          addQuad(out, P(ri, 1), P(ro, 1), P(ro, -1), P(ri, -1), VANE, SURFACES.metal);
        }
        const discFace = Math.max(0, Math.min(2, Math.round((brakeStyle && brakeStyle.discFace) || 0)));
        if (discFace > 0) {
          const marks = discFace === 1 ? 10 : 6;
          for (let k = 0; k < marks; k++) {
            const a = (k / marks) * Math.PI * 2 + 0.14;
            const rad = rimR * 0.74;
            const my = cy + rad * Math.cos(a), mz2 = cz + rad * Math.sin(a);
            const sz = discFace === 1 ? 0.016 : 0.030;
            addBox(out, xs, my, mz2, 0.004, sz, sz * (discFace === 1 ? 1 : 0.45),
                   [0.05, 0.05, 0.06], SURFACES.carbon);
          }
        }
      }
      // B·D4 (opt-in, default off): brakes `drum` — the 2017–21 carbon
      // "cake tin" round the disc. A carbon band at 0.80 rimR the width of the
      // barrel, closed on each face between the hub and the band, with 16 vent
      // slots near its rim and a foil lip at the OD — read through the spokes.
      if (!useCover && brakeStyle && brakeStyle.drum) {
        // Round 2: a pale weave face drilled with three rings of cooling holes
        // and a wide gold heat-foil band at the OD — the carbon disc behind an
        // open rim is a dark plain ring, so the drum must read lighter and busy.
        const dR = Math.max(rimR * 0.84, rotorOuter + 0.012), dIn = rimR * (wheelStyle && wheelStyle.blownAxle ? 0.46 : 0.25);
        const DRUM = [0.34, 0.34, 0.37], FOIL = [0.80, 0.64, 0.26], SLOT = [0.02, 0.02, 0.025];
        for (let i = 0; i < SEG; i++) {
          const a0 = i / SEG * Math.PI * 2, a1 = (i + 1) / SEG * Math.PI * 2;
          const E = (rad, a, xx) => [xx, cy + rad * Math.cos(a), cz + rad * Math.sin(a)];
          addQuad(out, E(dR, a0, x0 + 0.004), E(dR, a1, x0 + 0.004), E(dR, a1, x1 - 0.004), E(dR, a0, x1 - 0.004), FOIL, SURFACES.metal);
          // Faces, foil and the bore share their edges with the band, so the
          // drum is one closed ring (fit-audit OPEN: +1.8 m when the foil sat
          // 2 mm proud and the bore was open).
          addQuad(out, E(dIn, a1, x0 + 0.004), E(dIn, a0, x0 + 0.004), E(dIn, a0, x1 - 0.004), E(dIn, a1, x1 - 0.004), DRUM, SURFACES.carbon);
          for (const xf of [x0 + 0.004, x1 - 0.004]) {
            addQuad(out, E(dIn, a0, xf), E(dIn, a1, xf), E(dR * 0.80, a1, xf), E(dR * 0.80, a0, xf), DRUM, SURFACES.carbon);
            addQuad(out, E(dR * 0.80, a0, xf), E(dR * 0.80, a1, xf), E(dR, a1, xf), E(dR, a0, xf), FOIL, SURFACES.metal);
          }
        }
        // Holes are flat dark quads just outboard of each face: only that face is
        // ever seen, and a box per hole put the drum over the triangle budget.
        const H = 0.0055;
        for (const xf of [x0 + 0.004 - 0.0035, x1 - 0.004 + 0.0035]) for (const [rf, n] of [[0.38, 12], [0.55, 18], [0.70, 24]]) for (let k = 0; k < n; k++) {
          const a = k / n * Math.PI * 2 + rf, rr = dR * rf, hy = cy + rr * Math.cos(a), hz = cz + rr * Math.sin(a);
          addQuad(out, [xf, hy - H, hz - H], [xf, hy - H, hz + H], [xf, hy + H, hz + H], [xf, hy + H, hz - H], SLOT, SURFACES.carbon);
        }
      }
      const HUBCAP = RC;                   // raised boss: lighter than the dish floor
      // The deep cover's floor sits OUTBOARD of the plane the hubcap and nut
      // were placed on, so both were buried behind it and gunNut:1 drew
      // nothing (#3111 F13): lift them onto the floor's outer face.
      const NUT = caliperColor || bandColor || [0.85, 0.72, 0.10];
      // Open hub is smaller so the rotor shows through the spoke gaps; cover
      // keeps the wide boss that sat on the old dish floor.
      const hubFrac = useCover ? 0.46 : 0.22;
      // B·D4 (opt-in, default off): blownAxle draws the 2017–21 hollow
      // axle — a wide hub ring round a dark bore, no centre nut — on an open rim.
      const blownAxle = !useCover && !!(wheelStyle && wheelStyle.blownAxle);
      const spokeSplit = !!(wheelStyle && wheelStyle.spokeSplit);
      for (const ss of [[x0, -1], [x1, 1]]) {
        const dir = ss[1], hubX = ss[0] + dir * hubLift, xc0 = hubX - dir * 0.014, hcR = rimR * (blownAxle ? 0.44 : hubFrac), ctr = [xc0, cy, cz];
        // Tyre recipes may own open-rim identity (spokes / dish / nut / gunNut)
        // when the wheel part leaves them unset — coverVanes alone never builds
        // a cover after #1190, so factory/sig tyres retarget here. Wheel wins
        // when it sets a value (factory rim signatures stay intact).
        const nutOwn = (wheelStyle && wheelStyle.nut) || (tyreStyle && tyreStyle.nut) || null;
        const nutCol = nutOwn || NUT;
        if (blownAxle) {
          // Bore radius 0.55 hcR (~43 mm) — the axle's open exit; a dark tube
          // 60 mm deep behind a machined lip, the ring carrying the spokes.
          // Round 2: wider ring (0.44 rimR), bore 0.62 of it, the lip in the nut
          // colour and six drive pegs round the ring so the hub reads at 3/4.
          const boreR = hcR * 0.62, BORE = [0.02, 0.02, 0.025];
          const lipC = nutOwn || LIP;
          for (let i = 0; i < SEG; i++) {
            const a0 = (i / SEG) * Math.PI * 2, a1 = ((i + 1) / SEG) * Math.PI * 2;
            const P = (rad, a, x) => [x, cy + rad * Math.cos(a), cz + rad * Math.sin(a)];
            addQuad(out, P(boreR, a0, xc0), P(boreR, a1, xc0), P(hcR, a1, xc0), P(hcR, a0, xc0), HUBCAP, RS);
            addQuad(out, P(boreR, a0, xc0 + dir * 0.012), P(boreR * 1.18, a0, xc0 + dir * 0.012),
                         P(boreR * 1.18, a1, xc0 + dir * 0.012), P(boreR, a1, xc0 + dir * 0.012), lipC, SURFACES.metal);
            addQuad(out, P(boreR, a0, xc0 + dir * 0.012), P(boreR, a1, xc0 + dir * 0.012),
                         P(boreR, a1, xc0 - dir * 0.06), P(boreR, a0, xc0 - dir * 0.06), BORE, SURFACES.carbon);
            addTri(out, [xc0 - dir * 0.06, cy, cz], P(boreR, a0, xc0 - dir * 0.06), P(boreR, a1, xc0 - dir * 0.06), BORE, SURFACES.carbon);
          }
          for (let k = 0; k < 6; k++) {
            const a = k / 6 * Math.PI * 2 + 0.4, pr = (boreR * 1.18 + hcR) / 2;
            addBox(out, xc0 + dir * 0.008, cy + pr * Math.cos(a), cz + pr * Math.sin(a), 0.016, 0.014, 0.014, lipC, SURFACES.metal);
          }
        } else for (let i = 0; i < SEG; i++) {
          const a0 = (i / SEG) * Math.PI * 2, a1 = ((i + 1) / SEG) * Math.PI * 2;
          addTri(out, ctr, [xc0, cy + hcR*Math.cos(a0), cz + hcR*Math.sin(a0)],
                           [xc0, cy + hcR*Math.cos(a1), cz + hcR*Math.sin(a1)], HUBCAP, RS);   // single face (cull-off → opaque both sides)
        }
        const gunNut = (wheelStyle && wheelStyle.gunNut) || (tyreStyle && tyreStyle.gunNut) ? 1 : 0;
        if (blownAxle) {
          // no centre nut: the bore IS the hub
        } else if (!gunNut) {
          const nS = Math.max(hcR * 0.55, rimR * 0.12);
          addBox(out, hubX - dir * 0.002, cy, cz, 0.026, nS, nS, nutCol, SURFACES.metal);
          if (LVL >= 2) CarHero.hub(context.geometry, SURFACES, out, hubX, dir, cy, cz, nS, nutCol);   // EXTREME hex crown
        } else {
          const nx = hubX - dir * 0.001;
          const nR = Math.max(hcR * 0.55, rimR * 0.10);
          const nDeep = 0.018;
          const HEX = 6;
          for (let h = 0; h < HEX; h++) {
            const a0 = (h / HEX) * Math.PI * 2 + Math.PI / HEX;
            const a1 = ((h + 1) / HEX) * Math.PI * 2 + Math.PI / HEX;
            const y0 = cy + nR * Math.cos(a0), z0 = cz + nR * Math.sin(a0);
            const y1 = cy + nR * Math.cos(a1), z1 = cz + nR * Math.sin(a1);
            const xOut = nx + dir * nDeep * 0.5, xIn = nx - dir * nDeep * 0.5;
            addQuad(out,
              [xOut, y0, z0], [xOut, y1, z1], [xIn, y1, z1], [xIn, y0, z0],
              nutCol, SURFACES.metal);
            addTri(out, [xOut, cy, cz], [xOut, y0, z0], [xOut, y1, z1], nutCol, SURFACES.metal);
          }
          const cR0 = nR * 1.15, cR1 = nR * 1.55, cxCol = nx - dir * nDeep * 0.55;
          for (let h = 0, H = 12 * X2; h < H; h++) {
            const a0 = (h / H) * Math.PI * 2, a1 = ((h + 1) / H) * Math.PI * 2;
            const P = (rad, a) => [cxCol, cy + rad * Math.cos(a), cz + rad * Math.sin(a)];
            addQuad(out, P(cR0, a0), P(cR0, a1), P(cR1, a1), P(cR1, a0),
                    [nutCol[0] * 0.75, nutCol[1] * 0.75, nutCol[2] * 0.75], SURFACES.metal);
          }
        }
        // Rim SPOKES: extruded blades (front + back + long edges) from hub to rim.
        // Open default fills spokes:0 with OPEN_SPOKES so factory cars are not
        // bare hoops; cover path keeps recipe spokes (often 0 — ribs dress the dish).
        // Tyre.spokes fills in only when the wheel recipe leaves spokes at 0.
        const spokeWheel = Math.round((wheelStyle && wheelStyle.spokes) || 0);
        const spokeTyre = Math.round((tyreStyle && tyreStyle.spokes) || 0);
        const spokeReq = Math.max(0, Math.min(8, spokeWheel || spokeTyre));
        const spokeN = useCover ? spokeReq : (spokeReq > 0 ? spokeReq : OPEN_SPOKES);
        for (let k = 0; k < spokeN; k++) {
          const a = (k / spokeN) * Math.PI * 2 + 0.4;
          const uy = Math.cos(a), uz = Math.sin(a), py = -Math.sin(a), pz = Math.cos(a);
          const hw = 0.014, thick = 0.008;
          const ri = hcR * 1.08, ro = rimR * 0.90;
          const xsF = ss[0] + dir * 0.026, xsB = ss[0] + dir * 0.026 - dir * thick;
          const P = (xs, rad, sgn) => [xs, cy + uy * rad + py * hw * sgn, cz + uz * rad + pz * hw * sgn];
          if (spokeSplit) {
            // Y-split (BBS 2022+ forged mag): a trunk to 55 % of the span, then
            // two thinner tines fanning ±0.19 rad to the lip — 2N tips at the rim.
            const rm = ri + (ro - ri) * 0.55;
            spokeBlade(xsF, xsB, [rm, a], [ri, a], hw);
            for (const da of [-0.19, 0.19]) spokeBlade(xsF, xsB, [rm, a], [ro, a + da], hw * 0.70);
            continue;
          }
          addQuad(out, P(xsF, ri, 1), P(xsF, ro, 1), P(xsF, ro, -1), P(xsF, ri, -1), HUBCAP, RS);
          addQuad(out, P(xsB, ri, -1), P(xsB, ro, -1), P(xsB, ro, 1), P(xsB, ri, 1), HUBCAP, RS);
          addQuad(out, P(xsF, ri, 1), P(xsF, ro, 1), P(xsB, ro, 1), P(xsB, ri, 1), HUBCAP, RS);
          addQuad(out, P(xsF, ri, -1), P(xsB, ri, -1), P(xsB, ro, -1), P(xsF, ro, -1), HUBCAP, RS);
        }
        // An extruded blade between two polar points [rad, angle] on the face.
        function spokeBlade(xsF, xsB, A, B, hw) {
          const ay = cy + A[0] * Math.cos(A[1]), az = cz + A[0] * Math.sin(A[1]);
          const by = cy + B[0] * Math.cos(B[1]), bz = cz + B[0] * Math.sin(B[1]);
          const L = Math.hypot(by - ay, bz - az) || 1, ny = -(bz - az) / L * hw, nz = (by - ay) / L * hw;
          const Q = (xs, py, pz, sg) => [xs, py + ny * sg, pz + nz * sg];
          addQuad(out, Q(xsF, ay, az, 1), Q(xsF, by, bz, 1), Q(xsF, by, bz, -1), Q(xsF, ay, az, -1), HUBCAP, RS);
          addQuad(out, Q(xsB, ay, az, -1), Q(xsB, by, bz, -1), Q(xsB, by, bz, 1), Q(xsB, ay, az, 1), HUBCAP, RS);
          addQuad(out, Q(xsF, ay, az, 1), Q(xsF, by, bz, 1), Q(xsB, by, bz, 1), Q(xsB, ay, az, 1), HUBCAP, RS);
          addQuad(out, Q(xsF, ay, az, -1), Q(xsB, ay, az, -1), Q(xsB, by, bz, -1), Q(xsF, by, bz, -1), HUBCAP, RS);
        }
        // Rim TAPE: face band + short OD bead so the set marks read from a ¾ view.
        if (wheelStyle && wheelStyle.tape) {
          const tr = rimR * 1.02, tc = nutOwn || bandColor;
          for (let k = 0, H = 20 * X2; k < H; k++) {
            const a0 = (k / H) * Math.PI * 2, a1 = ((k + 1) / H) * Math.PI * 2;
            const A = (rad, a) => [ss[0] + dir * 0.010, cy + rad * Math.cos(a), cz + rad * Math.sin(a)];
            addQuad(out, A(tr, a0), A(tr + 0.022, a0), A(tr + 0.022, a1), A(tr, a1), tc, SURFACES.metal);
          }
          const beadR = rimR * 1.01;
          const bx0 = ss[0] + dir * 0.002, bx1 = ss[0] + dir * 0.016;
          for (let k = 0, H = 16 * X2; k < H; k++) {
            const a0 = (k / H) * Math.PI * 2, a1 = ((k + 1) / H) * Math.PI * 2;
            const y0 = cy + beadR * Math.cos(a0), z0 = cz + beadR * Math.sin(a0);
            const y1 = cy + beadR * Math.cos(a1), z1 = cz + beadR * Math.sin(a1);
            addQuad(out, [bx0, y0, z0], [bx1, y0, z0], [bx1, y1, z1], [bx0, y1, z1], tc, SURFACES.metal);
          }
        }
        const dishWheel = Math.round((wheelStyle && wheelStyle.dish) || 0);
        const dishTyre = Math.round((tyreStyle && tyreStyle.dish) || 0);
        const dish = Math.max(0, Math.min(2, dishWheel || dishTyre));
        // Deep covered dish already filled the face above — a second dish pass
        // stacks HUBCAP quads that read as floating winglets on Full Disc.
        if (dish > 0 && !(useCover && dish >= 2)) {
          const dr = rimR * (dish === 2 ? 0.80 : 0.88);
          const dxOut = ss[0] + dir * 0.014;
          // Cover path keeps the old shallow bowl (cover already fills the face).
          // Open path: deeper rim recess only — NO floor fan to the hub, so
          // factory dish:1 cars (mercedes/ferrari/…) stay open-spoked with the
          // brake disc visible. 0.024*dish → 24 / 48 mm for parts-sweep WEAK_MM.
          const dishStep = useCover ? 0.012 * dish : 0.024 * dish;
          const dxIn = ss[0] + dir * (0.014 - dishStep);
          const DISH_SEG = 16 * X2;
          for (let k = 0; k < DISH_SEG; k++) {
            const a0 = (k / DISH_SEG) * Math.PI * 2, a1 = ((k + 1) / DISH_SEG) * Math.PI * 2;
            const oy0 = cy + rimR * 0.98 * Math.cos(a0), oz0 = cz + rimR * 0.98 * Math.sin(a0);
            const oy1 = cy + rimR * 0.98 * Math.cos(a1), oz1 = cz + rimR * 0.98 * Math.sin(a1);
            const iy0 = cy + dr * Math.cos(a0), iz0 = cz + dr * Math.sin(a0);
            const iy1 = cy + dr * Math.cos(a1), iz1 = cz + dr * Math.sin(a1);
            if (useCover) {
              addQuad(out,
                [dxOut, oy0, oz0], [dxOut, oy1, oz1], [dxOut, iy1, iz1], [dxOut, iy0, iz0],
                HUBCAP, RS);
              addQuad(out,
                [dxOut, iy0, iz0], [dxOut, iy1, iz1], [dxIn, iy1, iz1], [dxIn, iy0, iz0],
                RC_DEEP, RS);
              addTri(out, [dxIn, cy, cz],
                     [dxIn, iy0, iz0],
                     [dxIn, iy1, iz1], HUBCAP, RS);
            } else {
              // Open: narrow rim lip + recess wall only (inner radius stays near
              // the lip — not the old hub-reaching floor). Spokes / rotor show.
              const lipInner = rimR * (dish === 2 ? 0.86 : 0.90);
              const ly0 = cy + lipInner * Math.cos(a0), lz0 = cz + lipInner * Math.sin(a0);
              const ly1 = cy + lipInner * Math.cos(a1), lz1 = cz + lipInner * Math.sin(a1);
              addQuad(out,
                [dxOut, oy0, oz0], [dxOut, oy1, oz1], [dxOut, ly1, lz1], [dxOut, ly0, lz0],
                HUBCAP, RS);
              addQuad(out,
                [dxOut, ly0, lz0], [dxOut, ly1, lz1], [dxIn, ly1, lz1], [dxIn, ly0, lz0],
                RC_DEEP, RS);
            }
          }
        }
      }
      // SPIN CUE — a valve stem, rim balance weight and one sidewall paint dash.
      // Default medium is a 3-spoke slick with a continuous band: rotationally
      // near-symmetric, so at chase distance (and under the wagon-wheel effect)
      // the rim looks frozen even when the phase advances. These marks ride the
      // ROTATING mesh only; calipers stay on fixedOut. Cheap (a few boxes/quads).
      // Metal cues stay on the rim lip (≤ rimR·1.05): parts-physics pins the
      // outer tyre band (radius > 0.30 m) as rubber-only on an open rim.
      {
        const stemA = 0.55, stemR = rimR * 1.04, weightA = stemA + Math.PI;
        const STEM = [0.72, 0.74, 0.78], WEIGHT = [0.90, 0.86, 0.18], DASH = [0.94, 0.90, 0.55];
        for (const ss of [[x0, -1], [x1, 1]]) {
          const dir = ss[1];
          addBox(out, ss[0] + dir * 0.018, cy + stemR * Math.cos(stemA), cz + stemR * Math.sin(stemA),
                 0.014, 0.018, 0.018, STEM, SURFACES.metal);
          addBox(out, ss[0] + dir * 0.008, cy + rimR * 1.01 * Math.cos(weightA), cz + rimR * 1.01 * Math.sin(weightA),
                 0.010, 0.024, 0.016, WEIGHT, SURFACES.metal);
          const xb = ss[0] + dir * 0.007, a0 = 1.20, a1 = 1.55;
          const P = (rad, a) => [xb, cy + rad * Math.cos(a), cz + rad * Math.sin(a)];
          addQuad(out, P(r * 0.78, a0), P(r * 0.78, a1), P(r * 0.70, a1), P(r * 0.70, a0), DASH, SURFACES.rubber);
        }
      }
      const calOut = fixedOut || out;
      const cr = r * 0.78;
      const calA = brakeStyle && brakeStyle.caliperPos || 0;
      // Inboard leading-edge duct scoop — visible through the cover peek.
      const ductMul = brakeStyle && brakeStyle.duct != null ? brakeStyle.duct : 1;
      addBox(calOut, cx, cy + 0.035, cz + r * 0.38,
             w * 0.42, 0.048 * Math.max(0.65, ductMul), 0.062 * Math.max(0.65, ductMul),
             INTAKE, SURFACES.carbon);
      if (caliperColor) {
        const padCol = [caliperColor[0]*0.30, caliperColor[1]*0.30, caliperColor[2]*0.30];
        const calLvl = Math.max(0, Math.min(2, Math.round((brakeStyle && brakeStyle.caliper) || 0)));
        if (calLvl === 0) {
          for (let i = 0; i < 3; i++) {
            const a = calA + (i - 1) * 0.17;       // ~±10° arc around selected clock position
            addBox(calOut, cx, cy + Math.cos(a) * cr, cz + Math.sin(a) * cr,
                   w * 1.06, 0.052, 0.055, caliperColor, SURFACES.metal);
          }
          // Pads follow calA (#11029).
          const ca = Math.cos(calA), sa = Math.sin(calA);
          for (const sgn of [-1, 1])
            addBox(calOut, cx + sgn * (w * 0.52 + 0.006), cy + ca * cr, cz + sa * cr, 0.02, 0.05, 0.11, padCol, SURFACES.metal);
          addBox(calOut, cx, cy + ca * (cr + 0.04), cz + sa * (cr + 0.04), w * 1.0, 0.02, 0.10, caliperColor, SURFACES.metal);
        } else {
          const cY = cy + Math.cos(calA) * cr, cZ = cz + Math.sin(calA) * cr;
          const pistons = calLvl === 2 ? 6 : 4;
          const bodyW = w * (calLvl === 2 ? 1.14 : 1.08);
          const bodyH = calLvl === 2 ? 0.078 : 0.068;
          const bodyD = calLvl === 2 ? 0.118 : 0.100;
          addBox(calOut, cx, cY, cZ, bodyW, bodyH, bodyD, caliperColor, SURFACES.metal);
          addBox(calOut, cx, cY, cZ, bodyW * 0.42, bodyH * 0.45, bodyD * 0.55,
                 [0.04, 0.04, 0.05], SURFACES.metal);
          const ty = -Math.sin(calA), tz = Math.cos(calA);
          const span = bodyD * 0.62;
          for (const sgn of [-1, 1]) {
            for (let p = 0; p < pistons; p++) {
              const t = (p / (pistons - 1) - 0.5) * span;
              addBox(calOut, cx + sgn * (w * 0.50 + 0.012), cY + ty * t, cZ + tz * t,
                     0.018, 0.028, 0.028, padCol, SURFACES.metal);
            }
          }
          for (const sgn of [-1, 1])
            addBox(calOut, cx + sgn * (w * 0.52 + 0.006), cY, cZ, 0.016, 0.042, 0.090, padCol, SURFACES.metal);
          const earR = cr - 0.055;
          addBox(calOut, cx, cy + Math.cos(calA) * earR, cz + Math.sin(calA) * earR,
                 w * 0.55, 0.024, 0.040, caliperColor, SURFACES.metal);
          addBox(calOut, cx, cY + 0.048, cZ, 0.014, 0.016, 0.016, [0.55, 0.55, 0.58], SURFACES.metal);
        }
      } else {
        const peek = [0.28, 0.18, 0.12];
        addBox(calOut, cx, cy + Math.cos(calA) * cr, cz + Math.sin(calA) * cr,
               w * 0.88, 0.040, 0.050, peek, SURFACES.metal);
      }
    }

    // detail (optional, the 11th argument of buildWheel / buildWheelLayers below): the CarGeometry tessellation
    // level for this wheel; omitted = the level of the build in progress (0 outside one), so every existing caller
    // builds today's wheel.
    const mesh = () => ({ pos: [], nrm: [], col: [], mat: [], idx: [] });
    const atD = (f) => (...a) => a[10] == null ? f(...a) : CarGeometry.withDetail(a[10], () => f(...a));
    function buildWheel(w, bandColor, caliperColor, rimColor, grooved, tyreStyle, brakeStyle, wheelStyle, inkColor, rimSurf) {
      const out = mesh();
      addWheel(out, 0, 0, 0, AXLES.wheelY, w || 0.34, bandColor, caliperColor, rimColor,
        grooved, tyreStyle, null, brakeStyle, wheelStyle, inkColor, rimSurf);
      return CarGeometry.weld(out);   // exact repeat corners merged (car3d.js build)
    }
    // Distant rivals: preserve the tyre diameter, axle width and dark rim opening.
    // At the far-body threshold the entire wheel is under two pixels at 720p/60°.
    function buildFarWheel(width) {
      const out = mesh();
      const sides = 12, halfWidth = width / 2;
      const point = (x, r, a) => [x, r * Math.cos(a), r * Math.sin(a)];
      for (let i = 0; i < sides; i++) {
        const angle = TWO_PI * i / sides, next = TWO_PI * ((i + 1) % sides) / sides;
        const l0 = point(-halfWidth, WHEEL_R, angle), l1 = point(-halfWidth, WHEEL_R, next);
        const r0 = point(halfWidth, WHEEL_R, angle), r1 = point(halfWidth, WHEEL_R, next);
        addQuad(out, l0, l1, r1, r0, TYRE, SURFACES.rubber);
        for (const sign of [-1, 1]) {
          const x = sign * halfWidth, rimR = WHEEL_R * 0.68;
          const a = sign > 0 ? angle : next, b = sign > 0 ? next : angle;
          const innerA = point(x, rimR, a), innerB = point(x, rimR, b);
          addQuad(out, point(x, WHEEL_R, a), point(x, WHEEL_R, b), innerB, innerA, TYRE, SURFACES.rubber);
          addTri(out, [x, 0, 0], innerA, innerB, COVER_IN, SURFACES.metal);
        }
      }
      return CarGeometry.weld(out);
    }
    function buildWheelLayers(w, bandColor, caliperColor, rimColor, grooved, tyreStyle, brakeStyle, wheelStyle, inkColor, rimSurf, detail, wear = 0) {
      const rotating = mesh();
      const fixed = mesh();
      const width = w || 0.34;
      addWheel(rotating, 0, 0, 0, AXLES.wheelY, width, bandColor, caliperColor, rimColor,
        grooved, tyreStyle, fixed, brakeStyle, wheelStyle, inkColor, rimSurf, wear);
      // Upright and hub carrier give the wishbones/caliper a visible termination.
      // The hub carrier the wishbones and caliper terminate in. It was a cube
      // sitting inside the rim, visible through the spokes from every angle.
      addSpan(fixed, { z: 0.06, x: 0, y: 0, w: width * 0.72, h: 0.125, t: 0.60 },
                     { z: -0.06, x: 0, y: 0, w: width * 0.66, h: 0.110, t: 0.70 },
              [0.18, 0.18, 0.20], null, SURFACES.metal);
      return { rotating: CarGeometry.weld(rotating), fixed: CarGeometry.weld(fixed) };
    }

    return { addWheel, buildFarWheel, buildWheel: atD(buildWheel), buildWheelLayers: atD(buildWheelLayers) };
  }

  // THE PLANTED RACE WHEELS (#9284 m3, carved verbatim out of js/car/car-draw.js): the player and field
  // wheel-pair caches, the per-frame spin phases, the pit crew and drawPlayerWheels with its deferred
  // fixed-layer / ring queues. One createRaceWheels(G, V, k) inside CarDraw.create: V is CarDraw's
  // read-only render view (gfx, camMode, camEye, headlessMode), k the CarDraw internals it shares
  // (the bounded-mesh put, detail tier, paint stand-ins, decal state, far wheels, resolveLivery).
  function createRaceWheels(G, V, k) {
    const { putBoundedMesh, carDetail, carTeam, livOf, teamDecalState, getFarWheels, resolveLivery } = k;
    const { getBrakeRing, getSpinDisc, getCompoundRing, getCrewMesh } = CarMesh;
    // Resolved tyre/brake visual tiers for the PLAYER's wheel meshes (drawPlayerWheels
    // reads these directly — cheap per-frame variable reads, not a per-frame
    // Parts.getVisualTiers() call). Refreshed whenever parts change (below).
    let playerTyreTier = 1, playerBrakesTier = 1, playerTyreId = "medium", playerBrakeId = "standard";
    let playerTyreVisual = null, playerBrakeVisual = null;
    // WHEELS rides along with the other two wheel-facing categories.
    let playerWheelId = "standard", playerWheelVisual = null;
    const WHEEL_MESH_CACHE_MAX = 8;
    const WHEELS = [
      { x: -0.79, y: 0.34, z:  1.7, front: true,  rear: false },
      { x:  0.79, y: 0.34, z:  1.7, front: true,  rear: false },
      { x: -0.76, y: 0.34, z: -1.6, front: false, rear: true },
      { x:  0.76, y: 0.34, z: -1.6, front: false, rear: true },
    ];
    const _wheelLocal = new Float32Array(16);
    const _wheelWorld = new Float32Array(16);
    const round32 = Math.fround;
    // Scratch opts for AI brake rings — mutated in place per frame so the car loop
    // doesn't allocate a fresh literal per ring (up to ~40/frame in a braking pack).
    const _ringOpts = { emissive: 0, roughness: 0.9, specular: 0, alpha: 1, noAlphaWrite: true };
    // Deferred wheel/ring queues for drawPlayerWheels — the _shadowMats/_decalMats
    // shape (parallel arrays, Float32Array(16) pool grown on demand, counter reset
    // by the consumer). One car's wheels, drained before return; the ring queue holds the field's on TLX (flushRings).
    const _wq = [], _wqMesh = [], _rq = [], _rqEmis = [], _rqAlpha = [], _rqMesh = [];
    let _wqN = 0, _rqN = 0;
    const _ringRun = Object.assign({ coalesce: true, fade: true }, _ringOpts);   // TLX: emissive and alpha per instance
    // R1 (perf hunt 3): on a backend that coalesces (TLX: gfx.coalesce) the OPAQUE wheel layers go out
    // through a sibling of the caller's bag carrying `coalesce`, and the backend draws each wheel mesh
    // of the field as one instanced run. The sibling is refreshed per call (game.js moves emissive per
    // frame) and is never handed to GLX/WGX, whose draws stay exactly as they were. Rings and spin discs
    // (alpha < 1) go out through _ringRun instead (flushRings).
    // Refreshed BY NAME: `for (k in o) s[k] = o[k]` boxed every fractional number on every draw (#15551). The names
    // are every field TLX reads off a draw's options (tlx-hunt3.test.mjs checks them against tlx.js and tsl-lit.js).
    // Not Object.create(o): TLX's materialFor mints with Object.assign, which takes own keys only. The paint-only
    // numbers are read under carFinish and nowhere else: read by name for a wheel bag too, V8 merges "number or
    // undefined" and boxes all three. A bag with one of them and no carFinish (none today) takes the keyed copy.
    const _coSib = new WeakMap();
    // `per`: a sibling of its own for one owner (car-draw.js bodyOpt adds a pair's meshes to it).
    function coOpt(o, per) {
      if (!o || V.gfx.coalesce !== true || (o.alpha !== undefined && o.alpha < 1)) return o;
      let s = _coSib.get(per || o), v;
      if (!s) { s = Object.assign({}, o); s.coalesce = true; _coSib.set(per || o, s); return s; }
      s.roughness = o.roughness; s.metalness = o.metalness; s.specular = o.specular; s.emissive = o.emissive;
      if (o.carFinish) { s.clearcoat = o.clearcoat; s.carPaint = o.carPaint; s.sparkle = o.sparkle; }
      else if ("clearcoat" in o || "carPaint" in o || "sparkle" in o) for (const k in o) if (k !== "coalesce") s[k] = o[k];
      v = o.carFinish; if (v !== undefined) s.carFinish = v;
      v = o.doubleSided; if (v !== undefined) s.doubleSided = v;
      v = o.detail; if (v !== undefined) s.detail = v;
      v = o.alpha; if (v !== undefined) s.alpha = v;
      v = o.noAlphaWrite; if (v !== undefined) s.noAlphaWrite = v;
      v = o.noDepthTest; if (v !== undefined) s.noDepthTest = v;
      v = o.depthBias; if (v !== undefined) s.depthBias = v;
      v = o.surfaceId; if (v !== undefined) s.surfaceId = v;
      return s;
    }
    // Player wheel meshes, keyed by the resolved TYRES/BRAKES visual tier (band
    // colour + caliper accent) so a parts change rebuilds the right mesh instead
    // of drawing stale geometry. Tier "1:1" (both default) matches today's shared
    // wheelMeshF/wheelMeshR exactly — same team-independent, dark-tyre meshes.
    // Bounded to the latest WHEEL_MESH_CACHE_MAX tyre:brake pairs.
    const wheelMeshCache = {};
    const wheelMeshOrder = [];
    function freeWheelPair(m) {
      if (!m) return;
      if (V.gfx.freeMesh) for (const k of ["F", "R", "FFixed", "RFixed"]) if (m[k]) V.gfx.freeMesh(m[k]);
    }
    // A built front/rear layer set → the four GPU meshes, in the order the caches were always filled.
    // A null member (GLX createMesh on a lost context) returns null, freeing the rest: BoundedCache.put
    // caches only a truthy pair, so the next draw retries instead of keeping nulls under a stable key (#11839 A3).
    function uploadPair(front, rear) {
      const m = { F: V.gfx.createMesh(front.rotating), R: V.gfx.createMesh(rear.rotating),
        FFixed: V.gfx.createMesh(front.fixed), RFixed: V.gfx.createMesh(rear.fixed) };
      if (m.F && m.R && m.FFixed && m.RFixed) return m;
      freeWheelPair(m);
      return null;
    }
    let _pwKey = "", _pwTyre = null, _pwBrake = null, _pwWheel = null, _pwTint = null, _pwDetail = null, _pwWear = -1;
    function getPlayerWheelMeshes(car) {
      const team = car.team;
      const showWear = typeof GfxQuality !== "undefined" && GfxQuality.feature("tyreWearVisual");
      const frontWear = showWear ? Number((car.tyreWearF ?? car.tyreWear) >= .5) + (car.flatSpot >= .18 ? 2 : 0) : 0;
      const rearWear = showWear && (car.tyreWearR ?? car.tyreWear) >= .5 ? 1 : 0;
      // livery wheel tints (rimTint / caliperTint) join the key: "" when unset, so today's key is unchanged
      const wt = CarWheels.tints(team && resolveLivery(team));
      const pd = carDetail().player, wear = frontWear + 4 * rearWear;
      // Memoised on its inputs as cockpitKey is: a hit concatenates nothing (#7719).
      if (playerTyreId !== _pwTyre || playerBrakeId !== _pwBrake || playerWheelId !== _pwWheel || wt.key !== _pwTint || pd !== _pwDetail || wear !== _pwWear) {
        _pwKey = playerTyreId + ":" + playerBrakeId + ":" + playerWheelId + wt.key + (pd ? ":d" + pd : "") + (wear ? ":w" + wear : "");
        _pwTyre = playerTyreId; _pwBrake = playerBrakeId; _pwWheel = playerWheelId; _pwTint = wt.key; _pwDetail = pd; _pwWear = wear;
      }
      _pwWt = wt;
      return putBoundedMesh(wheelMeshCache, wheelMeshOrder, _pwKey, buildPendingPlayerWheels, WHEEL_MESH_CACHE_MAX, freeWheelPair);
    }
    let _pwWt = null;   // hoisted like buildPendingFieldWheels: a hit makes no closure (#11367)
    function buildPendingPlayerWheels() {
      const wt = _pwWt, pd = _pwDetail, frontWear = _pwWear & 3, rearWear = _pwWear >> 2;
      const band = playerTyreVisual && playerTyreVisual.band || Car3D.TYRE_BAND[playerTyreTier];
      const caliper = wt.cal || (playerBrakeVisual ? playerBrakeVisual.cal : Car3D.BRAKE_CALIPER[playerBrakesTier]);
      const rim = rimOf(wt, playerWheelVisual, playerBrakeVisual);   // the garage's order: tint, WHEELS rim, brake rim (#7719)
      const front = Car3D.buildWheelLayers(0.32, band, caliper, rim, false,
        playerTyreVisual, playerBrakeVisual, playerWheelVisual, wt.ink, wt.surf, pd, frontWear);
      const rear = Car3D.buildWheelLayers(0.38, band, caliper, rim, false,
        playerTyreVisual, playerBrakeVisual, playerWheelVisual, wt.ink, wt.surf, pd, rearWear);
      return uploadPair(front, rear);
    }
    // Spin each wheel about its axle ∝ speed and steer the fronts by the smoothed
    // driver input. local = translate(corner) ∘ rotY(steer) ∘ rotX(spin), composed
    // straight into a scratch matrix (no per-frame allocation), then into world.
    // Factory tyre/brake/rim per team, as a planted spinning pair, not glued
    // to the chassis. Own cache so garage swaps
    // cannot evict the field (WHEEL_MESH_CACHE_MAX is a player-parts bound).
    const fieldWheelCache = {};
    // putBoundedMesh + freeWheelPair: hit promotion so a still-drawn combo is not
    // FIFO-evicted while a new career R&D key walks in. Each entry is FOUR meshes
    // (F/R rotating + F/R fixed) = 12 GL objects and ~205 KB of buffers.
    //
    // The key is the team's FITTED tyre:brake:wheel ids, so in career/MyTeam the AI
    // teams' parts change as the season's R&D lands and fresh keys keep appearing
    // inside one page load; the catalog spans 27 x 27 x 22 combos. Ten new
    // combinations over a session is +2 MB and 120 orphaned GL objects that live as
    // long as the tab does. Slow, monotonic, and it never comes back.
    //
    // 12 rather than 8: this is the whole FIELD, and evicting a set another car is
    // still drawing costs a rebuild every frame. The grid is 22 cars but they share
    // factory parts: the eleven factory teams alone use 11 distinct combos.
    const fieldWheelOrder = [];
    const FIELD_WHEEL_CACHE_MAX = 12;
    // The ONE wheel-pair wipe (loadCarModel, invalidateFactoryMeshCaches): clearing a cache without its
    // order array leaves stale keys queued, so the next eviction could free a live mesh (BoundedCache.clear).
    function freeWheelCaches() {
      BoundedCache.clear(wheelMeshCache, wheelMeshOrder, freeWheelPair);
      BoundedCache.clear(fieldWheelCache, fieldWheelOrder, freeWheelPair);
    }
    let _fwTints = null;
    let _fwVt = null;   // the pending build for the hoisted factory below (no closure per car per frame)
    function getFieldWheelMeshes(team, car) {
      team = carTeam(team, car);
      const setup = car && car.visualSetup;
      const st = setup ? teamDecalState(team, false, setup, car.visStamp) : teamDecalState(team, false);
      const vt = st.parts;   // permanently cached factory resolve — was ~1260 resolveSetup/s across the drawn field
      // A pure function of the cached state's parts, so it is built once per state.
      const wt = CarWheels.tints(livOf(team));   // rimTint / caliperTint: part of the key ("" unset)
      const base = st.fwKey || (st.fwKey = "field:" + (vt._ids ? vt._ids.tyres + ":" + vt._ids.brakes + ":" + vt._ids.wheels : "1:1:1") + (carDetail().rival ? ":d" + carDetail().rival : ""));
      // tints() is memoised per livery, so `wt` is identity-stable: the concatenation is built once per state
      // and tint set, not per car per frame.
      let key = base;
      if (wt.key) { if (st.fwKeyWt !== wt) { st.fwKeyWt = wt; st.fwKeyFull = base + wt.key; } key = st.fwKeyFull; }
      _fwVt = vt; _fwTints = wt;
      return putBoundedMesh(fieldWheelCache, fieldWheelOrder, key, buildPendingFieldWheels, FIELD_WHEEL_CACHE_MAX, freeWheelPair);
    }
    function buildPendingFieldWheels() {
        const vt = _fwVt;
        const tyre = vt._visual && vt._visual.tyres;
        const brake = vt._visual && vt._visual.brakes;
        const wheel = vt._visual && vt._visual.wheels;
        const band = (tyre && tyre.band) || Car3D.TYRE_BAND[vt.tyres] || Car3D.TYRE_BAND[1];
        const wt = _fwTints;
        const caliper = wt.cal || (brake ? brake.cal : Car3D.BRAKE_CALIPER[vt.brakes]);
        const rim = rimOf(wt, wheel, brake);   // the garage's order (#7719)
        const rd = carDetail().rival;   // meshHi rival wheels (the level joins fwKey above)
        const front = Car3D.buildWheelLayers(0.32, band, caliper, rim, false, tyre, brake, wheel, wt.ink, wt.surf, rd);
        const rear = Car3D.buildWheelLayers(0.38, band, caliper, rim, false, tyre, brake, wheel, wt.ink, wt.surf, rd);
        // A MARKER, not behaviour (Car3D.build's `field` opt is the same idea): this
        // cache and getPlayerWheelMeshes() call buildWheelLayers identically, so a
        // mesh probe cannot otherwise tell a FIELD pair from a PLAYER one, and
        // parts-mesh-cache.spec.js was measuring the sum of two separate bounds.
        front.rotating._field = front.fixed._field = rear.rotating._field = rear.fixed._field = true;
        return uploadPair(front, rear);
    }
    const _cq = [];
    let _cqN = 0;
    // THE STOP'S CREW at a car held in its box (CarMesh.getCrewMesh): the two
    // jacks, a wheel gun at each wheel, and the six people who work them, on
    // the ground in the grounded basis (the jacks lift the car, not
    // themselves). Within 90 m of the camera; nothing for a car that is not
    // stopped. doubleSided: the car basis is a reflection (det −1), and
    // FrontSide alone culls the kit.
    const _crewOpts = { emissive: 0, doubleSided: true };
    let _crewDrawn = 0;   // frames that actually submitted the crew mesh (spec / __apex.pit)
    function drawPitCrew(c, base, opt) {
      if (!c || c.pitState !== "box") return false;
      const dx = base[12] - V.camEye[0], dy = base[13] - V.camEye[1], dz = base[14] - V.camEye[2];
      if (dx * dx + dy * dy + dz * dz > 90 * 90) return false;
      // The player's stop plays the garage crew's Blender clip (js/garage/pit-crew.js).
      if (typeof PitCrewAnim !== "undefined" && PitCrewAnim.draw(G, c, base, opt || _crewOpts)) { _crewDrawn++; return true; }
      const col = (c.team && c.team.color) || [0.30, 0.32, 0.36];
      const m = getCrewMesh(col);
      if (!m) return false;
      V.gfx.draw(m, base, opt || _crewOpts);
      _crewDrawn++;
      return true;
    }
    function pitCrewDrawn() { const n = _crewDrawn; _crewDrawn = 0; return n; }
    const VIS_WHEELBASE = WHEELS[0].z - WHEELS[2].z;   // the DRAWN axle spacing (3.3 m)
    // A car with no driver input of its own to show: an AI, or a WATCH & DRIVE puppet (js/race/real-replay.js
    // poses it, the seat included, so its steerVis stays 0), or a friend's car posed off the wire (#16477).
    // It shows the arc under it instead (kCur).
    const arcSteered = (c) => !c.human || !!(G.realRace && G.realRace.owns && G.realRace.owns(c)) || !!G.netPlay?.owns?.(c);
    /** The visible steer as a fraction of full lock, [-1, 1] (+ = right): the front wheels' angle and the
     *  cockpit wheel's roll (#12751). A driven car: its damped input. An arc-steered car adds the Ackermann
     *  angle atan(L·k) of its bend (+k is a LEFT turn) — VISUAL ONLY, never a human's driving (docs/PHYSICS.md). */
    function steerFrac(c) {
      const s = M4.clamp(c.steerVis || 0, -1, 1);
      return arcSteered(c) ? M4.clamp(s - Math.atan(VIS_WHEELBASE * (c.kCur || 0)) / PhysicsConsts.WHEEL_STEER_VIS, -1, 1) : s;
    }
    // Visual phases belong to the render frame, not a draw call: a car can be
    // drawn in the mirror, main view and cockpit, or not drawn at all. Physics
    // owns c.wheelSpin (traction), so keep this presentation state private.
    const _wheelPhases = new WeakMap();
    function advanceWheelPhases(dt) {
      // game.js calls this exactly once before MirrorPass.render, including
      // frozen/zero-dt draws. No default state/DOM reads or context allocation.
      // Math lives on CarWheels.phaseStep (angle += v/R·dt) so the unit pin and
      // the garage distance path cannot drift from this frame step.
      const R = PhysicsConsts.WHEEL_R || CarWheels.WHEEL_R;
      for (let i = 0; i < G.cars.length; i++) {
        const c = G.cars[i];
        let phase = _wheelPhases.get(c);
        if (!phase) { phase = { rear: 0, front: 0 }; _wheelPhases.set(c, phase); }
        const d = CarWheels.phaseStep(c.speed, dt, R, c.wheelLock || 0);
        phase.rear = CarWheels.wrapPhase((phase.rear || 0) + d.rear);
        phase.front = CarWheels.wrapPhase((phase.front || 0) + d.front);
      }
    }
    // `bare` (drawMirrorCar): the 4 rotating wheels at the steer they show and
    // the spin they hold, and nothing else — no fixed layers, compound stripes,
    // spin discs, brake rings or far flares (those are Particles, which a second
    // camera would emit twice). All views read the same frame's private phases;
    // dt controls spin blur only, never the phase.
    // lodDrop → LodLadder.car metres, squared once (FieldLod.m2 owns the ladder).
    // A stub Parts with no LOD rows (tests/helpers/car-draw-vm.mjs) falls back to the same keys.
    const drop = (id, key) => FieldLod.m2((Parts.LOD && Parts.LOD[id] && Parts.LOD[id].lodDrop) || key);
    const compoundM2 = drop("compound", "flame"), spinM2 = drop("spin_disc", "decal");
    const ringM2 = drop("brake_ring", "ring"), flareM2 = drop("brake_flare", "flare");
    // The wheel's world matrix slid tx along its axle, copied into the pooled slot q[n].
    function axleAt(q, n, tx) {
      const W = q[n] || (q[n] = new Float32Array(16));
      W.set(_wheelWorld);
      W[12] += W[0] * tx; W[13] += W[1] * tx; W[14] += W[2] * tx;
      return W;
    }
    // The far brake flare (Particles, this frame only) on the outer face of a front wheel.
    function farFlare(side, heatF, flareA) {
      const tx = side * 0.19, W = _wheelWorld;
      Particles.flare(W[12] + W[0] * tx, W[13] + W[1] * tx, W[14] + W[2] * tx, 0.16 + 0.10 * heatF, 2.4, 0.85, 0.22, flareA);
    }
    function drawPlayerWheels(c, base, dt, opt, frontsOnly, fwdOffset, wScale, bare) {
      _wqN = _cqN = 0;   // reset at ENTRY, not exit: a throw mid-flush never replays a stale queue (#11605)
      const run = V.gfx.coalesce === true;
      if (!run) _rqN = 0;   // the field's queue: beginRings, once a frame
      const far = !c.isPlayer && !bare && FieldLod.farWheels(c) ? getFarWheels() : null;
      const wm = far || (c.isPlayer ? getPlayerWheelMeshes(c) : getFieldWheelMeshes(c.team, c));
      if (!wm) return;   // a pair that failed to upload (lost context): nothing to draw, retried next frame
      // Fronts have their own spin so a lock-up (c.wheelLock) freezes them while
      // the car still moves; the flat spot it leaves bumps them once per rev.
      const phase = _wheelPhases.get(c);
      const spR = Math.sin(phase ? phase.rear : 0), cpR = Math.cos(phase ? phase.rear : 0);
      const spF = Math.sin(phase ? phase.front : 0), cpF = Math.cos(phase ? phase.front : 0);
      const flat = (c.flatSpot || 0) * 0.004 * (0.5 + 0.5 * cpF);
      // FRONT-WHEEL ANGLE (visual). An AI's `steer` is a lane-change command,
      // not a steering angle — its TURNING is the arc it follows — so steerVis
      // sat near 0 through every bend and the field cornered on straight
      // wheels. An AI car adds the Ackermann angle atan(L·k) of the bend under
      // it (kCur; L = the drawn wheelbase; +k is a LEFT turn, +steer is right).
      // AI-ONLY: the arc must not reach a human car (docs/PHYSICS.md). A
      // human's wheels show the driver's input, tapered with speed by the
      // driving model's OWN lock taper (updateCar's lockTaper, 1/(1 + vStd/
      // STEER_SPEED_REF)) — a twitch at 300 km/h no longer draws hairpin lock.
      const WSV = PhysicsConsts.WHEEL_STEER_VIS;
      let steerA = steerFrac(c) * WSV;
      if (!arcSteered(c) && G.STEER_SPEED_REF > 0) steerA /= 1 + Math.abs(c.speed || 0) * PhysicsConsts.VMAX / (G.vTop() * G.STEER_SPEED_REF);
      const steerSin = Math.sin(steerA), steerCos = Math.cos(steerA);
      const ws = wScale || 1;   // widen the tyre along its axle (cockpit view)
      const wo = coOpt(opt);    // the opaque layers' bag (R1)
      // The stop, seen (PitLane.stopAnim): a car held in its box is up on its
      // jacks and its wheels come off outward along their axles.
      const anim = c.pitState === "box" && G.pits && G.pits.stopAnim ? G.pits.stopAnim(c) : null;
      const lift = anim ? anim.lift : 0, off = anim ? anim.off : 0;
      // The camera distance, once per car: the brake rings draw within 40
      // reference-lens metres of a rival (the flare from 40 out to 240, brakeCue); everything else for a
      // rival is gated by the LOD tier below (wheel extras within 50 m).
      let camD2 = 0;
      if (!c.isPlayer && !bare) {
        const dx = base[12] - V.camEye[0], dy = base[13] - V.camEye[1], dz = base[14] - V.camEye[2];
        camD2 = dx * dx + dy * dy + dz * dz;
      }
      // FIELD LOD: past WHEEL_EXTRAS_M a rival drops spin discs but keeps the fixed disc and compound
      // stripe (tier 1). Past NO_DECAL_M (tier 2) / bare it is rotating wheels only.
      const lodT = c._lodTier, haveTier = FieldLod.on && (lodT === 0 || lodT === 1 || lodT === 2);
      const lite = bare || (!c.isPlayer && (haveTier ? lodT >= 1 : FieldLod.wheelsLite(camD2, G.lens && G.lens.fovY)));
      // Drop fixed + compound only for bare (mirror) or far (tier 2). Near and lite (tiers 0-1) keep
      // them: a judged tier is the gate, so the 1440p model budget (modelK2) that stretches tier 0 cannot
      // open a gap between the near gate and lite (#11839 A1). Untiered: compoundM2 in the main view's units.
      const dropFixed = bare || (!c.isPlayer && haveTier && lodT >= 2);
      const lensD2 = camD2 * FieldLod.lensK2(G.lens && G.lens.fovY);
      const tyreCol = !dropFixed && c.tyre && c.tyre.colour
        && (c.isPlayer || lite || haveTier || camD2 * FieldLod.viewK2(G.lens && G.lens.fovY) < compoundM2) ? c.tyre.colour : null;
      // SPIN BLUR (CarMesh.getSpinDisc): how far the rim turns THIS frame. Past
      // ~0.6 rad the spokes start to strobe, by 1.8 rad they alias outright, so
      // the disc fades in over that band. Per frame on purpose: a low frame
      // rate aliases sooner, and the blur has to cover what the display shows.
      // Within the spin_disc lodDrop (decal, 120 reference-lens metres); the player always. Lite (tier ≥ 1) drops it.
      let frontBlur = 0, rearBlur = 0;
      if (!lite && lensD2 < spinM2 && dt) {
        const spin = CarWheels.phaseStep(c.speed, dt, PhysicsConsts.WHEEL_R, c.wheelLock || 0);
        frontBlur = M4.clamp((Math.abs(spin.front) - 0.6) / 1.2, 0, 1);
        rearBlur = M4.clamp((Math.abs(spin.rear) - 0.6) / 1.2, 0, 1);
      }
      // PAST THE RINGS (a rival beyond 40 m): one cheap additive flare per FRONT
      // disc (Particles.flare — this frame only, outside the pool) on the same
      // brakeHeat. Mostly a night cue: `opt.emissive` is the wheels' night term
      // (game.js sets 0.12 after dark, 0 by day), so by day it is a faint fleck
      // and after dark a braking zone lights up down the straight. Out to
      // 240 m; past that a 0.4 m disc is under a pixel.
      const heatF = c.brakeHeat || 0, cue = brakeCue(lensD2, ringM2, flareM2);
      const flareA = !bare && !c.isPlayer && heatF > 0.15 && cue === "flare" && typeof Particles !== "undefined"
        ? (heatF - 0.15) / 0.85 * (opt && opt.emissive > 0 ? 0.9 : 0.3) : 0;
      for (let w = 0; w < WHEELS.length; w++) {
        const wd = WHEELS[w];
        if (frontsOnly && wd.rear) continue;   // cockpit: rears sit beside the camera and blob the corners
        const ss = wd.front ? steerSin : 0, cs = wd.front ? steerCos : 1;
        const sp = wd.front ? spF : spR, cp = wd.front ? cpF : cpR, side = wd.x < 0 ? -1 : 1;
        const L = _wheelLocal;
        // Local X is the wheel axle (tyre width); scale that column by ws to widen.
        L[0] = cs*ws;    L[1] = 0;      L[2] = -ss*ws;    L[3] = 0;
        L[4] = ss*sp;    L[5] = cp;     L[6] = cs*sp;     L[7] = 0;
        L[8] = ss*cp;    L[9] = -sp;    L[10] = cs*cp;    L[11] = 0;
        // Push the widened wheels outward so they don't intersect the tub.
        L[12] = wd.x + side * ((ws - 1) * 0.16 + off); L[13] = wd.y + (wd.front ? flat : 0) + lift; L[14] = wd.z + (fwdOffset || 0); L[15] = 1;
        M4.mulTo(_wheelWorld, base, L);
        V.gfx.draw(wd.rear ? wm.R : wm.F, _wheelWorld, wo);
        if (dropFixed) {
          // Bare (mirror) or far (tier 2): rotating wheel only. The far brake
          // flare (40-240 m, Particles, outside the pool) is exactly this
          // range's cue, so it still fires here.
          if (flareA > 0 && wd.front) farFlare(side, heatF, flareA);
          continue;   // brake rings are already off past 40 m
        }
        // DEFERRED, not drawn here. Interleaving rotating/fixed per wheel gives the
        // VAO sequence F,FFixed,F,FFixed,R,RFixed,R,RFixed — every consecutive pair
        // differs, so bindVAO's cache collapses NOTHING (the alternating-toggle
        // shape PERF-FINDINGS 1 already documents). Queued and flushed below in two
        // runs, the wheels are opaque (alpha 1 => depth write on, blend off) and
        // non-coplanar, so any order resolves identically under LEQUAL.
        // The fixed hub shares the rotating tyre's axle and centre. Its up
        // axis follows the body and only its forward axis needs the steer.
        const F = _wq[_wqN] || (_wq[_wqN] = new Float32Array(16));
        const sx = round32(ss), sz = round32(cs); // same precision as the local matrix
        for (let i = 0; i < 4; i++) {
          F[i] = _wheelWorld[i];
          F[4 + i] = base[4 + i];
          F[8 + i] = base[i] * sx + base[8 + i] * sz;
          F[12 + i] = _wheelWorld[12 + i];
        }
        _wqMesh[_wqN] = wd.rear ? wm.RFixed : wm.FFixed;
        _wqN++;
        // Hot brake discs: an emissive ring floating just off the outer wheel face,
        // ramping with the render-only brakeHeat (bright orange → blooms when hot).
        const heat = c.brakeHeat || 0;
        const ringOk = brakeRingOk(heat, cue);
        // The COMPOUND'S STRIPE on the sidewall (getCompoundRing): the record
        // the car runs on, so a fresh set reads as what it is the moment the
        // stop fits it. Opaque, queued with the fixed layers.
        if (tyreCol) axleAt(_cq, _cqN++, side * ((wd.rear ? 0.19 : 0.16) + 0.012));
        const blur = wd.front ? frontBlur : rearBlur;
        if (blur > 0.01) {
          // The disc sits just inside the brake ring's plane so the hot ring
          // still reads over it; same queue, no emissive.
          axleAt(_rq, _rqN, side * ((wd.rear ? 0.19 : 0.16) + 0.020));
          _rqEmis[_rqN] = 0; _rqAlpha[_rqN] = 0.72 * blur; _rqMesh[_rqN] = getSpinDisc();
          _rqN++;
        }
        if (ringOk) {
          axleAt(_rq, _rqN, side * ((wd.rear ? 0.19 : 0.16) + 0.025));
          // Pooled, like the AI ring path: this allocated a literal per hot wheel.
          // Rings are BLENDED with no alpha write and alpha 0.295..1.0, and they
          // were drawn interleaved with opaque car geometry. A ring writes no
          // depth, so a LATER car's opaque draw sitting behind it still passes
          // LEQUAL and paints over it — a live artifact, not just a bind cost.
          // Queued with the same emissive/alpha it would have had and flushed
          // after all the opaque wheels, which is both correct and one VAO bind
          // for the whole car instead of one per ring (getBrakeRing is a single
          // shared mesh).
          _rqEmis[_rqN] = brakeRingEmissive(heat);
          _rqAlpha[_rqN] = brakeRingAlpha(heat);
          _rqMesh[_rqN] = null;   // the brake ring
          _rqN++;
        } else if (flareA > 0 && wd.front) farFlare(side, heatF, flareA);
      }
      // Run 1: the fixed wheel layers, one bind for up to four draws, then
      // the compound stripes (one shared ring per colour).
      for (let i = 0; i < _wqN; i++) V.gfx.draw(_wqMesh[i], _wq[i], wo);
      if (_cqN) {
        const compoundRing = getCompoundRing(tyreCol);
        for (let i = 0; i < _cqN; i++) V.gfx.draw(compoundRing, _cq[i], wo);
      }
      // Run 2: the blended rings, after every opaque wheel of this car.
      if (!run) flushRings();
    }
    // THE FIELD'S SPIN DISCS AND BRAKE RINGS AS TWO RUNS (#15701): on TLX they wait for the end of the car loop
    // (game.js), discs first, because a hot ring reads over its own wheel's disc. GLX / WGX flush per car, in order.
    function beginRings() { _rqN = 0; }
    function flushRings() {
      const n = _rqN, run = V.gfx.coalesce === true, ro = run ? _ringRun : _ringOpts;
      _rqN = 0;
      for (let rings = run ? 0 : 1; rings < 2; rings++) for (let i = 0; i < n; i++) {
        if (run && !_rqMesh[i] !== !!rings) continue;
        ro.emissive = _rqEmis[i]; ro.alpha = _rqAlpha[i];
        V.gfx.draw(_rqMesh[i] || getBrakeRing(), _rq[i], ro);
      }
    }
    // recomputePlayerMods (CarDraw.setPlayerParts) hands over the player's resolved wheel spec.
    function setPlayer(vt) {
      playerTyreTier = vt.tyres; playerBrakesTier = vt.brakes;
      playerTyreId = vt._ids ? vt._ids.tyres : "medium";
      playerBrakeId = vt._ids ? vt._ids.brakes : "standard";
      playerTyreVisual = vt._visual && vt._visual.tyres || null;
      playerBrakeVisual = vt._visual && vt._visual.brakes || null;
      playerWheelId = vt._ids ? vt._ids.wheels : "standard";
      playerWheelVisual = vt._visual && vt._visual.wheels || null;
    }
    return { WHEELS, coOpt, ringOpts: _ringOpts, ringRun: _ringRun, beginRings, flushRings, setPlayer, freeWheelPair, getFieldWheelMeshes, freeWheelCaches,
      advanceWheelPhases, drawPlayerWheels, drawPitCrew, pitCrewDrawn, steerFrac };
  }

  return {
    create, tints, rimOf, createGarage, createRaceWheels, phaseStep, wrapPhase, brakeCue, poseArc, WHEEL_R,
    BRAKE_RING_HEAT_MIN, brakeRingOk, brakeRingEmissive, brakeRingAlpha,
  };
})();
Object.freeze(CarWheels);
