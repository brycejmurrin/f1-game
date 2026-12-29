/* Apex 26 — SceneryLamps: TrackBuildProps' lamp registries and density mast fill. create(env) holds the
   three registries (custom / mast / pit, one record shape that js/lighting/track-lights.js reads off
   track.lampPosts) and the priority-aware custom-lamp cap; fillMasts(env) is the fz.lamp-keyed
   floodlight-mast pass that resets track.lampPosts and emits the poles. Carved out of build-props.js
   buildSteps (#9285 m3, #6640 C12). create(env).fixtures(fillEnv) is the whole fixtures step: the lens
   table, fillMasts and the custom + mast lampPosts concat (#9573 m2, #7151 C15). LAZY_TRACK_BUILD and
   TRACK_VM, before build-props.js. */
const SceneryLamps = (function () {
  "use strict";

  // Painted lens albedo per lamp kind (js/lighting/track-lights.js LAMP_KINDS):
  // over-white at night so the head glows in the props draw, plain by day.
  // Moved here from build-props.js with the fixtures step (#9573 m2).
  const LENS_NIGHT = {
    flood_bank: [1.30, 1.33, 1.40], halide: [1.10, 1.20, 1.18],
    sodium:     [1.32, 0.86, 0.42], halogen: [1.26, 1.06, 0.62],
    led:        [1.16, 1.24, 1.36], globe:   [1.28, 1.00, 0.58],
    work:       [1.12, 0.78, 0.40], fluor:   [1.06, 1.22, 1.02],
    signal:     [1.55, 0.22, 0.18],
  };
  const LENS_DAY = {
    flood_bank: [1.00, 1.01, 1.04], halide: [0.94, 0.99, 0.98],
    sodium:     [1.04, 0.88, 0.62], halogen: [1.02, 0.94, 0.72],
    led:        [0.96, 1.00, 1.05], globe:   [1.04, 0.94, 0.70],
    work:       [0.98, 0.82, 0.58], fluor:   [0.92, 1.00, 0.90],
    signal:     [1.15, 0.24, 0.20],
  };

  // THE CIRCUIT'S MAIN LAMP, resolved here only: { kind, lc }. `kind` is the fixture type (beam,
  // glare, head shape), `lc` its colour. The ordinary masts paint their lens from it and
  // js/lighting/track-lights.js reads it off track.lampMain for their light and every fill's.
  // Colour: furniture.lc, else the theme row's.
  const isStreet = (theme) => theme === "street_night" || theme === "street_day" || theme === "modern";
  const okLc = (c) => Array.isArray(c) && c.length === 3 && c.every((v) => Number.isFinite(v) && v >= 0) && Math.max(...c) > 0;
  function lampMain(fz, theme) {
    const F = TrackSceneryData.FURN_DEF, row = F[theme] || F.green;
    const st = isStreet(theme);
    return { kind: st ? (fz.lamp === "globe" ? "globe" : "led") : "halide", lc: okLc(fz.lc) ? fz.lc : row.lc };
  }
  // A lap lit by its OWN fixtures (Jeddah's LED tunnel, Hungaroring's posts) has no ordinary mast
  // outside the start straight; its fills then match those fixtures: `lc: null` = the kind's own
  // colour. A few masts at one corner do not speak for the lap, hence the station share.
  const OWN_LAMP_SHARE = 0.1;
  function ownLampMain(track, own) {
    if (track.lampPosts.some((p) => p.kind !== "flood_bank")) return null;
    const count = {};
    for (const l of own) if (!l.always && !l.aim && !l.aimAt) count[l.kind] = (count[l.kind] || 0) + 1;
    const kind = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
    return kind && count[kind] >= OWN_LAMP_SHARE * track.total / 22 ? { kind, lc: null } : null;
  }
  // The main lamp's lens: LENS_NIGHT / LENS_DAY levels in the `lc` hue.
  function mainLens(lc, night) {
    const m = Math.max(...lc), sum = lc[0] + lc[1] + lc[2];
    return night ? lc.map((v) => v * Math.max(3.3 / sum, 1.1 / m)) : lc.map((v) => 1.04 * (0.4 + 0.6 * v / m));
  }

  function create(env) {
    const { track, n, ds, def, finiteVec, diagnostics, curvature } = env;
    // Three lamp registries, one record shape (js/lighting/track-lights.js
    // reads them all off track.lampPosts): a circuit's own fixtures (`custom`),
    // the shared masts (`mast`: radius is a FLOOR there) and the pit complex's
    // canopy luminaires (`pit`, registered by SceneryPits after the build).
    const customLamps = [], mastLamps = [], pitLamps = [];
    // `customLamps` is a CANDIDATE list (a runaway loop bounds at CUSTOM_LAMP_MAX);
    // selectCustomLamps() trims it to CUSTOM_LAMP_CAP once the scenery has run.
    // The cap was 96 and admitted first-come-first-served: Hungaroring registers
    // 127 (its 80 m roadside posts first, then three braking-zone clusters), so
    // the last 31 - every cluster lamp but one - were refused and left drawn with
    // no light. 160 is under what circuits already ship (Monaco bakes 162 posts;
    // MAST_LAMP_CAP is 512, the density fill's cap 800) and costs no shader slots:
    // the per-frame cull uploads only the nearest <= 48 whatever the count.
    const CUSTOM_LAMP_CAP = 160, CUSTOM_LAMP_MAX = 512, MAST_LAMP_CAP = 512, PIT_LAMP_CAP = 32;
    const lampRec = (spec, defKind, tag) => {
      const p = spec.pos;
      const k = Number.isFinite(spec.k) ? M4.wrapIndex(spec.k, n) : 0;
      const rec = { k, side: spec.side === -1 ? -1 : 1, x: p[0], y: p[1], z: p[2],
                    kind: typeof spec.kind === "string" ? spec.kind : defKind, custom: true };
      if (tag) rec[tag] = true;
      if (spec.entry) rec.entry = true;   // the pit ENTRANCE lamps (SceneryPits), told apart from the canopy's
      if (spec.always) rec.always = true;
      if (finiteVec(spec.aim, 3, false)) rec.aim = [spec.aim[0], spec.aim[1], spec.aim[2]];
      if (finiteVec(spec.aimAt, 3, false)) rec.aimAt = [spec.aimAt[0], spec.aimAt[1], spec.aimAt[2]];
      if (Number.isFinite(spec.energy)) rec.energy = Math.max(0, spec.energy);
      if (Number.isFinite(spec.radius)) rec.radius = Math.max(1, spec.radius);
      return rec;
    };
    const lampPost = (spec) => {
      spec = spec || {};
      if (!finiteVec(spec.pos, 3, false)) {
        diagnostics.invalid.push({ id: spec.id || "lamp-post", reason: "non-finite lamp position" });
        return false;
      }
      if (customLamps.length >= CUSTOM_LAMP_MAX) return false;
      customLamps.push(lampRec(spec, "led", null));
      return true;
    };
    // The cap, priority-aware. A circuit within CUSTOM_LAMP_CAP is returned
    // untouched (same records, same order). Over it, lamps that matter keep their
    // place - hand-aimed / always-on fixtures, and any lamp from LAMP_BRAKE_BEHIND
    // m behind to LAMP_BRAKE_AHEAD m ahead of a stretch with curvature >=
    // LAMP_CORNER_K (a braking zone or corner) - and the rest thin first, always
    // the one with the nearest neighbour, so the survivors stay spread. The
    // lamp's `k` is NOT trusted (circuit frame, not racing space): the position
    // is projected onto the lap. Priority is geometric, so on a twisty lap most
    // lamps are "near a corner" and the spacing rule does the thinning.
    const LAMP_CORNER_K = 1 / 200, LAMP_BRAKE_AHEAD = 250, LAMP_BRAKE_BEHIND = 60;
    const selectCustomLamps = () => {
      const m = customLamps.length;
      if (m <= CUSTOM_LAMP_CAP) return customLamps;
      const L = track.total;
      const near = (s) => {
        for (let d = -LAMP_BRAKE_BEHIND; d <= LAMP_BRAKE_AHEAD; d += ds)
          if (Math.abs(curvature(track, s + d)) >= LAMP_CORNER_K) return true;
        return false;
      };
      const items = customLamps.map((rec, i) => {
        const s = TrackSpline.project(track, rec.x, rec.z).s;
        return { rec, i, s, hot: !!(rec.always || rec.aim || rec.aimAt) || near(s) };
      });
      const gap = (a, b) => { const d = Math.abs(a.s - b.s); return Math.min(d, L - d); };
      let kept = items.slice().sort((a, b) => a.s - b.s || a.i - b.i);
      while (kept.length > CUSTOM_LAMP_CAP) {
        const pool = kept.some((it) => !it.hot) ? (it) => !it.hot : () => true;
        let worst = -1, wg = Infinity;
        for (let j = 0; j < kept.length; j++) {
          if (!pool(kept[j])) continue;
          const g = Math.min(gap(kept[j], kept[(j + 1) % kept.length]), gap(kept[j], kept[(j + kept.length - 1) % kept.length]));
          if (g < wg || (g === wg && kept[j].i > kept[worst].i)) { wg = g; worst = j; }
        }
        kept.splice(worst, 1);
      }
      const dropped = m - kept.length, hot = items.filter((it) => it.hot).length;
      Log.warn("scenery", def.id + ": " + m + " lamp posts registered, cap " + CUSTOM_LAMP_CAP + " - dropped " + dropped +
        " (" + hot + " corner/braking/always lamps, " + kept.filter((it) => it.hot).length + " kept)");
      return kept.sort((a, b) => a.i - b.i).map((it) => it.rec);
    };
    const registerMastLamp = (spec) => {
      spec = spec || {};
      if (!finiteVec(spec.pos, 3, false) || mastLamps.length >= MAST_LAMP_CAP) return false;
      mastLamps.push(lampRec(spec, "flood_bank", "mast"));
      return true;
    };
    const registerPitLamp = (spec) => {
      spec = spec || {};
      if (!finiteVec(spec.pos, 3, false) || pitLamps.length >= PIT_LAMP_CAP) return false;
      pitLamps.push(lampRec(spec, "led", "pit"));
      return true;
    };
    // THE FIXTURES STEP (#9573 m2, carved out of build-props.js buildSteps): the
    // painted LENS of a fixture, per lamp kind: over-white at night (the props
    // draw glows any over-white vertex colour, js/game.js floodEmit) so the head
    // reads as lit, plain by day. The masts and the pit canopy luminaires
    // (SceneryPits) both paint from this one table, so the lens always matches
    // the light track-lights.js emits for the kind. Then the density
    // floodlight-mast fill (fz.lamp-keyed; resets track.lampPosts) and the kept
    // custom lamps and masts onto track.lampPosts. `fillEnv` is fillMasts' env
    // plus `night`; returns lensAlbedo for the pit complex.
    const fixtures = (fillEnv) => {
      const night = fillEnv.night;
      const lensAlbedo = (kind) => (night ? LENS_NIGHT : LENS_DAY)[kind] || LENS_DAY.led;
      const main = lampMain(fillEnv.fz, fillEnv.theme);
      fillMasts(Object.assign({}, fillEnv, { lensAlbedo, main }));
      const keptLamps = selectCustomLamps();
      track.lampMain = ownLampMain(track, keptLamps.concat(mastLamps)) || main;
      for (const lamp of keptLamps) track.lampPosts.push(lamp);
      for (const lamp of mastLamps) track.lampPosts.push(lamp);
      track.hasAlwaysLamps = keptLamps.some((lamp) => lamp.always);
      return lensAlbedo;
    };
    return { lampPost, registerMastLamp, registerPitLamp, pitLamps, fixtures };
  }

  function fillMasts(env) {
    const { ctx, track, theme, sceneryStepM, fz, n, hw, px, pz, hash, barrierClear, onTrack, massBlocked,
            WALL_CLEAR, dressingExcluded, noteSuppressed, anchor, post, addCyl, addBox, vadd, out, lensAlbedo, main, night } = env;
    const stTheme = isStreet(theme);
    const mastH = stTheme ? 9 : 13;
    const poleCol = [0.16, 0.16, 0.19];
    const dens = (typeof LightTune !== "undefined" && LightTune.LT &&
      typeof LightTune.LT.lampDensity === "number" && LightTune.LT.lampDensity > 0)
      ? LightTune.LT.lampDensity : 1;
    const mstride = Math.max(1, Math.round((22 / dens) / sceneryStepM));  // matches buildTrackLights + LAMP DENSITY
    let mi = 0;
    // Broadcast flood banks on the start straight, the circuit's one main lamp elsewhere (#15282).
    // A globe street keeps its two head shapes, globes and arms, in that one colour.
    const pickKind = (k, roll) => (k / n < 0.045 || k / n > 0.985 ? "flood_bank"
      : main.kind === "globe" && roll >= 0.55 ? "led" : main.kind);
    const mainLensCol = mainLens(main.lc, night);
    // `lamp: "none"` MEANS NONE. This pass ran unconditionally and read
    // fz.lamp only to pick a STYLE, so the 31 circuits that declare no
    // lighting got a 13 m floodlight mast every 22 m anyway — measured, Spa
    // 345 of them and Watkins Glen 266, both daylight circuits whose whole
    // character is trees at arm's length and no run-off. Singapore, a night
    // race that actually wants lamps, carries 245. docs/SCENERY-API.md has
    // always said this pass is "keyed off `fz.lamp`"; it was not, and this is
    // the line that makes the document true.
    //
    // The START-LINE FLOOD BANKS survive the gate: every circuit lights its
    // own pit lane, and that is what pickKind returns for the first and last
    // 1.5% of the lap. No night race declares "none" (checked across all 52),
    // so nothing here can put a circuit in the dark.
    const noMasts = fz.lamp === "none";
    track.lampPosts = [];
    // A POLE IS A SOLID, so it stands where the car cannot reach and where
    // nothing else already stands (#7636). At a flat 6 m it sat 3 m inside
    // the default hw + RUNOFF_DEFAULT driving limit with no physics reader
    // (Silverstone 183 of 254 masts), and through the roof of the 4.5-13.5 m
    // retail block on street circuits (Baku 7). The pass runs after every
    // barrier, block and mass, so it asks them, in order of preference:
    //   1. behind the limit (`lim + WALL_CLEAR` is the barrier face when a
    //      barrier set it), walking out like clearTreeDist;
    //   2. in the wall's clearance, just past the limit, as a post(): `lim`
    //      bounds the car's centre, so its body still reaches the pole;
    //   3. the old 6 m spot, registered as a post() so the car stops at it —
    //      a scenery reservation can extend inside the driving limit, and
    //      the start-line flood banks light the grid (lamp-fixture-anchor's
    //      unlit-stretch guard);
    // and drops the mast when none is clear.
    const MAST_R = 0.26, MAST_CLEAR = 0.6;
    let mast0 = false;   // the wrap skip below only yields to a mast 0 that stands
    const mastClear = (k, side, d, r) => {
      const o = side * (hw[k] + d);
      const c = [px[k] + track.rx[k] * o, 0, pz[k] + track.rz[k] * o];
      const b = [[track.rx[k], 0, track.rz[k]], 0, [track.tx[k], 0, track.tz[k]]];
      return barrierClear(c[0], c[2], r) && !onTrack(c[0], c[2], 1.2) && !massBlocked(c, 2 * r, 2 * r, b);
    };
    const mastDist = (k, side) => {
      const lim = (side > 0 ? track.barR : track.barL)[k] - hw[k];
      const d0 = Math.max(6, lim + WALL_CLEAR + MAST_R + 0.5);
      for (let extra = 0; extra <= 12; extra += 1.5)
        if (mastClear(k, side, d0 + extra, MAST_CLEAR)) return { d: d0 + extra, post: false };
      const dw = lim + MAST_R + 0.3;
      if (mastClear(k, side, dw, MAST_R)) return { d: dw, post: true };
      if (mastClear(k, side, 6, MAST_R)) return { d: 6, post: 6 - MAST_R < lim };
      return null;
    };
    for (let k = 0; k < n; k += mstride, mi++) {
      const side = (mi % 2 === 0) ? 1 : -1;
      // Parity wraps at the line: a last station closer than half a stride
      // to mast 0 and on its side stood beside it (Interlagos: two flood
      // banks 4 m apart).
      if (k > 0 && side === 1 && n - k < mstride / 2 && mast0) continue;
      // The pit window on the pit side becomes pit lane (openBoundary runs
      // after props, as post() knows); the pit complex lights its own lane.
      if (track.pit && !track.pit.painted && side === track.pit.side && track.pit.keep[k] > 0) continue;
      if (dressingExcluded("lamps", k, side)) continue;
      const kind = pickKind(k, hash(mi * 13.7 + 3.1));
      if (noMasts && kind !== "flood_bank") continue;
      const spot = mastDist(k, side);
      if (spot === null) { noteSuppressed("lampMast", `lampMast SUPPRESSED at k=${k} side=${side}: no clear ground`); continue; }
      const dist = spot.d;
      const a = anchor(k, side, dist);
      if (SceneryGuards.refuseOnRoad(ctx, "lampMast", a.c[0], a.c[2], 1.2, () => `lampMast SUPPRESSED at k=${k} side=${side}`)) continue;
      if (spot.post) post(k, side, dist, MAST_R, MAST_R);
      const lensCol = kind === "flood_bank" ? lensAlbedo(kind) : mainLensCol;
      const b = [a.r, a.u, a.t];
      addCyl(out, a.c, 0.26, mastH, poleCol, 6, b);
      const top = vadd(a.c, a.u, mastH);
      let lens;
      if (kind === "globe") {
        // Heritage twin-globe head: two glowing spheres on a short crossbar.
        addBox(out, top, [1.6, 0.16, 0.3], poleCol, b);
        for (const e of [-1, 1])
          addBox(out, vadd(vadd(top, a.r, -side * 0.2 + e * 0.55), a.u, 0.28), [0.55, 0.6, 0.55], lensCol, b);
        lens = vadd(vadd(top, a.r, -side * 0.2), a.u, 0.28);
      } else if (stTheme) {
        const arm = vadd(top, a.r, -side * 1.0);
        addBox(out, arm, [2.0, 0.26, 0.45], poleCol, b);
        lens = vadd(arm, a.r, -side * 0.85);
        addBox(out, lens, [0.9, 0.42, 0.66], lensCol, b);
      } else {
        addBox(out, top, [2.6, 1.0, 1.2], [0.70, 0.70, 0.74], b);
        lens = vadd(top, a.r, -side * 0.7);
        addBox(out, lens, [2.2, 0.8, 0.4], lensCol, b);
      }
      track.lampPosts.push({ k, side, x: lens[0], y: lens[1], z: lens[2], kind, dist });
      if (k === 0) mast0 = true;
    }
  }

  return { create, fillMasts };
})();
Object.freeze(SceneryLamps);
