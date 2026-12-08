/* Apex 26 — reusable, atomically staged circuit infrastructure.
   Pure IIFE global; complete facilities emit only through TrackModels. */
const CircuitKit = (function () {
  "use strict";

  const DEFAULT_SIZE = {
    pitBuilding: [18, 10, 72],
    hospitality: [16, 9, 36],
    raceControl: [12, 24, 14],
    cameraCrane: [6, 16, 6],
    marshalShelter: [6, 3, 5],
    recoveryBay: [12, 5, 18],
    serviceCompound: [24, 6, 36],
    trackSigns: [3, 3, 48],
  };
  const BUDGET_KIND = {
    pitBuilding: "facility",
    hospitality: "facility",
    raceControl: "hero",
    cameraCrane: "repeated",
    marshalShelter: "repeated",
    recoveryBay: "repeated",
    serviceCompound: "facility",
    trackSigns: "repeated",
  };

  function validSize(value) {
    return LandmarkKit.finiteVector(value, 3) && value.every((part) => part > 0);
  }

  function validIdAndFraction(spec) {
    return !!spec && typeof spec === "object" &&
      typeof spec.id === "string" && spec.id.trim().length > 0 &&
      Number.isFinite(spec.frac) && spec.frac >= 0 && spec.frac <= 1;
  }

  function validFrame(frame) {
    return !!frame && LandmarkKit.finiteVector(frame.c, 3) &&
      LandmarkKit.finiteVector(frame.r, 3) && LandmarkKit.finiteVector(frame.u, 3) &&
      LandmarkKit.finiteVector(frame.t, 3) && Number.isFinite(frame.hw) && frame.hw >= 0;
  }

  function addScaled(base, a, aScale, b, bScale) {
    return [
      base[0] + a[0] * aScale + b[0] * bScale,
      base[1] + a[1] * aScale + b[1] * bScale,
      base[2] + a[2] * aScale + b[2] * bScale,
    ];
  }

  function create(dependencies) {
    Log.info("track", "circuit-kit create");
    const deps = dependencies || {};
    const models = deps.models || {};
    const landmarks = deps.landmarks || {};
    const theme = deps.theme || {};
    const palette = theme.palette || {};
    const budgets = theme.budgets || {};

    function color(name, fallback) {
      const value = palette[name] || palette[fallback];
      return LandmarkKit.finiteVector(value, 3) ? value : null;
    }

    function placement(spec, method) {
      if (!validIdAndFraction(spec) ||
          (spec.side !== -1 && spec.side !== 1) ||
          !Number.isFinite(spec.gap) || spec.gap < 0) return null;
      const size = spec.size === undefined ? DEFAULT_SIZE[method] : spec.size;
      if (!validSize(size) || typeof deps.frameAt !== "function" ||
          typeof deps.groundHeight !== "function") return null;
      let frame;
      let ground;
      try {
        frame = deps.frameAt(spec.frac);
        if (!validFrame(frame)) return null;
        if (frame.k === undefined) return null;
        ground = deps.groundHeight(frame.k, spec.gap + size[0] / 2, spec.side);
      } catch (_error) {
        return null;
      }
      if (!Number.isFinite(ground)) return null;
      const lateral = spec.side * (frame.hw + spec.gap + size[0] / 2);
      const base = [frame.c[0], ground, frame.c[2]];
      const center = addScaled(base, frame.r, lateral, frame.u, size[1] / 2);
      if (!LandmarkKit.finiteVector(center, 3)) return null;
      return {
        frame,
        size: size.slice(),
        center,
        bounds: {
          center,
          size: size.slice(),
          basis: [frame.r.slice(), frame.u.slice(), frame.t.slice()],
        },
      };
    }

    function call(callback, args) {
      if (typeof callback !== "function") return false;
      try {
        return callback(...args) !== false;
      } catch (_error) {
        return false;
      }
    }

    function localCenter(place, x, y, z) {
      return addScaled(
        addScaled(place.center, place.frame.r, x, place.frame.u, y),
        place.frame.t, z, place.frame.u, 0,
      );
    }

    function box(stage, place, offset, size, shade) {
      const tint = color(shade, "shell");
      return !!tint && call(models.box, [
        stage,
        localCenter(place, offset[0], offset[1], offset[2]),
        size,
        tint,
        place.bounds.basis,
      ]);
    }

    function boxRgb(stage, place, offset, size, tint) {
      return LandmarkKit.finiteVector(tint, 3) && call(models.box, [
        stage,
        localCenter(place, offset[0], offset[1], offset[2]),
        size,
        tint,
        place.bounds.basis,
      ]);
    }

    function landmark(method, stage, place, spec) {
      const tint = color(spec.colorName || "shell", "shell");
      if (!tint) return false;
      return call(landmarks[method], [stage, {
        ...spec,
        center: localCenter(place, spec.offset[0], spec.offset[1], spec.offset[2]),
        color: tint,
        basis: place.bounds.basis,
        offset: undefined,
        colorName: undefined,
      }]);
    }

    function route(method, spec, emit) {
      const place = placement(spec, method);
      const budgetKind = BUDGET_KIND[method];
      const maximum = budgets[budgetKind];
      if (!place || typeof models.modelGroup !== "function" ||
          !Number.isFinite(maximum) || maximum < 0) return false;
      try {
        return models.modelGroup(
          spec.id,
          place.bounds,
          (stage) => emit(stage, place),
          {
            required: !!spec.required,
            maxVertices: maximum,
            kind: method,
          },
        ) === true;
      } catch (_error) {
        return false;
      }
    }

    // THE ENGINE BUILDS THE GARAGES NOW — js/track/scenery/pits.js places the
    // setup screen's own bay once per team on the row track.pit laid out, so a
    // circuit's pitBuilding() is honoured as a no-op wherever that complex
    // exists (deps.pitBuilt). What is left below is the generic hall for a
    // harness or a circuit that opted its bays out (def.pit.bays === false):
    // one hall + roller doors + a glazed hospitality floor, emitted INSIDE one
    // modelGroup so clip-audit adjacency treats it as one assembly. No team
    // colours here: the grid's colours live in js/data/teams.js and only there.
    const PIT_DOOR = [0.10, 0.11, 0.13];
    const PIT_LINTEL = [0.62, 0.64, 0.68];
    const PIT_GLASS = [0.20, 0.30, 0.40];
    function pitBuilding(spec) {
      if (deps.pitBuilt) {
        // RECORD IT. A bare `return true` here was a lie the diagnostics could
        // not see through: six circuits (bahrain, miami, montreal, silverstone,
        // spa, suzuka) declare `required: true` on this call, and since the
        // complex shipped not one of them appeared in `emitted`, `suppressed`,
        // `invalid` OR `unsafe` — the model simply ceased to exist while
        // verify-track went on printing OK. Bahrain's own foundation spec
        // caught it only because it pins the required list EXACTLY, and it
        // took bisecting three days of history to learn the cause was this
        // line rather than the circuit.
        //
        // The no-op itself is right — the engine lays the garages out from
        // track.pit and a second hall would land on top of them. Saying so out
        // loud is the fix. Same wording and the same required:false downgrade
        // that js/track/scenery/models.js already uses for a pit verdict, so
        // the two paths read identically in a diagnostics dump.
        if (models.diagnostics && models.diagnostics.suppressed && spec && spec.id) {
          models.diagnostics.suppressed.push({
            id: spec.id, required: false, reason: "superseded by the pit complex",
          });
        }
        return true;
      }
      const garages = LandmarkKit.boundedCount(spec && spec.garages, 12, 24);
      if (!garages) return false;
      return route("pitBuilding", spec, (stage, place) => {
        const W = place.size[0], H = place.size[1], L = place.size[2];
        const bay = L / garages;
        const inner = -spec.side * (W * 0.48);
        // One hall so the kit reads as a pit building, not N separate boxes.
        if (!box(stage, place, [0, -H * 0.10, 0], [W, H * 0.68, L * 0.995], "shell")) {
          return false;
        }
        if (!boxRgb(stage, place, [0, H * 0.26, 0],
          [W * 0.90, H * 0.26, L * 0.97], PIT_GLASS)) return false;
        // Thin canopy hanging over the inner lane (the TV shot).
        if (!box(stage, place, [inner * 0.55, H * 0.10, 0],
          [W * 0.28, 0.16, L * 0.98], "roof")) return false;
        for (let i = 0; i < garages; i++) {
          const z = -L / 2 + bay * (i + 0.5);
          if (!boxRgb(stage, place, [inner, -H * 0.20, z],
            [0.22, H * 0.40, Math.max(2.4, bay * 0.58)], PIT_DOOR)) return false;
          if (!boxRgb(stage, place, [inner, H * 0.06, z],
            [0.26, 0.20, Math.max(2.8, bay * 0.70)], PIT_LINTEL)) return false;
          if (i > 0) {
            const zP = -L / 2 + bay * i;
            if (!box(stage, place, [inner, -H * 0.14, zP],
              [0.28, H * 0.46, Math.max(0.32, Math.min(0.55, bay * 0.08))],
              "service")) return false;
          }
        }
        return landmark("roof", stage, place, {
          offset: [0, H * 0.46, 0],
          size: [W * 1.06, H * 0.08, L],
          kind: spec.style || "flat",
          colorName: "roof",
        });
      });
    }

    function hospitality(spec) {
      const modules = LandmarkKit.boundedCount(spec && spec.modules, 4, 12);
      if (!modules) return false;
      return route("hospitality", spec, (stage, place) => {
        const moduleDepth = place.size[2] / modules;
        for (let i = 0; i < modules; i++) {
          const z = -place.size[2] / 2 + moduleDepth * (i + 0.5);
          if (!box(stage, place, [0, -place.size[1] * 0.08, z],
            [place.size[0], place.size[1] * 0.84, moduleDepth * 0.86],
            i % 2 ? "service" : "shell")) return false;
        }
        return landmark("canopy", stage, place, {
          offset: [0, place.size[1] * 0.38, 0],
          size: [place.size[0] * 1.05, place.size[1] * 0.24, place.size[2]],
          colorName: "roof",
        });
      });
    }

    function raceControl(spec) {
      return route("raceControl", spec, (stage, place) =>
        landmark("tower", stage, place, {
          offset: [0, 0, 0],
          size: place.size,
          levels: spec.levels || 6,
          kind: spec.style || "lattice",
          colorName: "shell",
        }));
    }

    function cameraCrane(spec) {
      return route("cameraCrane", spec, (stage, place) => {
        if (!box(stage, place, [0, 0, 0],
          [place.size[0] * 0.16, place.size[1], place.size[2] * 0.16],
          "service")) return false;
        return box(stage, place,
          [0, place.size[1] * 0.42, place.size[2] * 0.32],
          [place.size[0] * 0.2, place.size[1] * 0.08, place.size[2] * 0.8],
          "accent");
      });
    }

    function marshalShelter(spec) {
      return route("marshalShelter", spec, (stage, place) => {
        if (spec.detail === "structure") {
          const [W, H, L] = place.size;
          const materials = typeof TrackGeom !== "undefined" ? TrackGeom.MAT : {};
          const previous = stage._mat;
          // The full size is the envelope, including the overhang and posts.
          // Dark solid panels are recessed behind the posts, not glass-pass
          // geometry. All parts stay in this facility's atomic staging buffer.
          try {
            stage._mat = materials.CONCRETE || 0;
            if (!box(stage, place, [0, -H * 0.14, 0], [W * 0.82, H * 0.72, L * 0.82], "shell")) return false;
            stage._mat = materials.METAL || 0;
            for (const x of [-0.43, 0.43]) for (const z of [-0.43, 0.43]) {
              if (!box(stage, place, [W * x, -H * 0.04, L * z],
                [W * 0.08, H * 0.92, L * 0.08], "service")) return false;
            }
            if (!box(stage, place, [0, H * 0.46, 0], [W * 0.98, H * 0.08, L * 0.98], "roof")) return false;
            stage._mat = materials.FLAT || 0;
            const shade = color("glass", "service");
            if (!shade) return false;
            const dark = shade.map((value) => value * 0.35);
            return boxRgb(stage, place, [-spec.side * W * 0.416, -H * 0.01, 0],
              [W * 0.014, H * 0.26, L * 0.58], dark) &&
              boxRgb(stage, place, [0, -H * 0.01, L * 0.416],
                [W * 0.58, H * 0.26, L * 0.014], dark);
          } finally {
            stage._mat = previous;
          }
        }
        if (!box(stage, place, [0, -place.size[1] * 0.08, 0],
          [place.size[0], place.size[1] * 0.84, place.size[2]], "shell")) return false;
        // Seated on the shell (top 0.34 H), lapping it by 0.01 H so the two
        // faces never share a plane; at 0.46 H it floated 0.08 H clear.
        return landmark("roof", stage, place, {
          offset: [0, place.size[1] * 0.37, 0],
          size: [place.size[0] * 1.12, place.size[1] * 0.08, place.size[2] * 1.12],
          kind: spec.style || "flat",
          colorName: "roof",
        });
      });
    }

    function recoveryBay(spec) {
      return route("recoveryBay", spec, (stage, place) => {
        if (!box(stage, place, [0, -place.size[1] * 0.35, 0],
          [place.size[0], place.size[1] * 0.3, place.size[2]], "service")) return false;
        return landmark("canopy", stage, place, {
          offset: [0, place.size[1] * 0.05, 0],
          size: [place.size[0], place.size[1] * 0.9, place.size[2]],
          colorName: "roof",
        });
      });
    }

    function serviceCompound(spec) {
      const vehicles = LandmarkKit.boundedCount(spec && spec.vehicles, 6, 16);
      if (!vehicles) return false;
      return route("serviceCompound", spec, (stage, place) => {
        const columns = 4;
        const rows = Math.ceil(vehicles / columns);
        const cellX = place.size[0] / columns;
        const cellZ = place.size[2] / rows;
        for (let i = 0; i < vehicles; i++) {
          const column = i % columns;
          const row = Math.floor(i / columns);
          const x = -place.size[0] / 2 + cellX * (column + 0.5);
          const z = -place.size[2] / 2 + cellZ * (row + 0.5);
          if (!box(stage, place, [x, -place.size[1] * 0.28, z],
            [cellX * 0.7, place.size[1] * 0.44, cellZ * 0.62],
            i % 2 ? "service" : "accent")) return false;
        }
        return true;
      });
    }

    function trackSigns(spec) {
      const signs = LandmarkKit.boundedCount(spec && spec.count, 8, 64);
      if (!signs) return false;
      return route("trackSigns", spec, (stage, place) => {
        const spacing = place.size[2] / signs;
        for (let i = 0; i < signs; i++) {
          const z = -place.size[2] / 2 + spacing * (i + 0.5);
          if (!box(stage, place, [0, 0, z],
            [place.size[0], place.size[1], Math.min(0.35, spacing * 0.4)],
            i % 2 ? "shell" : "accent")) return false;
        }
        return true;
      });
    }

    function pedestrianBridge(spec) {
      if (!validIdAndFraction(spec) || typeof models.overheadSpan !== "function")
        return false;
      // undefined → CLEARANCE_DEFAULT (5.5), not build-props' CLEARANCE_BOX (5).
      const norm = TrackModels.normaliseOverhead(spec, {
        mode: "undefined",
        fallback: TrackSceneryData.CLEARANCE_DEFAULT,
        minimum: TrackSceneryData.CLEARANCE_MIN,
      });
      const clearance = norm.clearance;
      const span = spec.span;
      const thickness = spec.thickness === undefined ? 0.9 : spec.thickness;
      const depth = spec.depth === undefined ? 2 : spec.depth;
      if (!norm.ok ||
          (span !== undefined && (!Number.isFinite(span) || span <= 0)) ||
          !Number.isFinite(thickness) || thickness <= 0 ||
          !Number.isFinite(depth) || depth <= 0) return false;
      const shell = color("shell", "shell");
      if (!shell) return false;
      const bridge = {
        id: spec.id,
        frac: spec.frac,
        clearance,
        minimumClearance: norm.minimum,
        span,
        thickness,
        depth,
        color: shell,
        required: !!spec.required,
      };
      if (span === undefined) delete bridge.span;
      return call(models.overheadSpan, [bridge]);
    }

    return {
      pitBuilding,
      hospitality,
      raceControl,
      pedestrianBridge,
      cameraCrane,
      marshalShelter,
      recoveryBay,
      serviceCompound,
      trackSigns,
    };
  }

  // Far-horizon mountain shared by the circuits that spell the same closure.
  // The caller keeps rough, the forest tint and the ground rule (groundAt, or
  // raw terrainYAt with a null fallback to the anchor height). Snowline stays
  // 2: these backdrops are woodland and pasture, not alpine. An optional rock
  // tint (mosport) is passed only when given, copied fresh like forest.
  // Not a key of create(): that list is the nine facilities, and the scenery
  // wrap shifts a facility spec's frac. This uses the caller's anchor and K,
  // which are already wrapped.
  function farHill(tune) {
    const forest = tune.forest, rock = tune.rock;
    return function (frac, side, dist, w, h, dy) {
      const a = tune.anchor(tune.K(frac), side, dist).c;
      const y = tune.ground(a);
      const opts = { rough: tune.rough, snowline: 2, forest: [forest[0], forest[1], forest[2]] };
      if (rock) opts.rock = [rock[0], rock[1], rock[2]];
      tune.mountain(a[0], a[2], y + dy, w, h, opts);
    };
  }

  // Heading a few nodes ahead, for ridge() angles: an angle measured from +x
  // toward +z, ridge()'s convention (its long axis is [cos a, 0, sin a]).
  // It returned atan2(dx, dz), the angle from +z, until #9486: every ridge it
  // fed ran mirrored across x = z, right only at 45 degrees. All three circuits
  // look ahead 4 nodes. Donington and Mosport call (k) and sample side 1,
  // dist 0. Okayama calls (k, side, dist) and samples there. Not a key of
  // create(): same reason as farHill.
  function headingAt(tune) {
    const anchor = tune.anchor, n = tune.n;
    return function (k, side, dist) {
      const s = side === undefined ? 1 : side;
      const d = dist === undefined ? 0 : dist;
      const a = anchor(k, s, d).c;
      const b = anchor((k + 4) % n, s, d).c;
      return Math.atan2(b[2] - a[2], b[0] - a[0]);
    };
  }

  // Parallel ridge. Donington and Mosport are the same spelling: skip when
  // onTrack within 10 m, seat with groundAt's anchor fallback, sink 0.35*h,
  // heading from headingAt(k) (the centreline), not the ridge's side.
  // Okayama has no slopeRidge. Not a key of create().
  function slopeRidge(tune) {
    return function (k, side, dist, len, w, h, col) {
      const a = tune.anchor(k, side, dist);
      const x = a.c[0], z = a.c[2];
      if (tune.onTrack(x, z, 10)) return;
      const gy = tune.groundAt(x, z, { fallback: a.c[1] }); // a.c[1] off the ribbon (#7292)
      tune.ridge(x, z, gy - h * 0.35, tune.headingAt(k), len, w, h, col);
    };
  }

  // The authored frac that lands on the start line: 1 - def._sceneryShift at the
  // 4 dp the fourteen sl()/SL circuits placed their props against (the
  // unrounded value flips a few K() nodes). A plain value, not a key of create().
  function startFrac(def) {
    return Math.round((1 - TrackSpace.sceneryOriginDelta(def)) * 1e4) / 1e4;
  }

  return { create, farHill, headingAt, slopeRidge, startFrac };
})();
Object.freeze(CircuitKit);
