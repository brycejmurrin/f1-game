/* Apex 26 — bounded architectural forms for staged scenery geometry.
   Pure IIFE global; all geometry remains in the caller-owned stage. */
const LandmarkKit = (function () {
  "use strict";

  function finiteVector(value, length) {
    return Array.isArray(value) && value.length === length && value.every(Number.isFinite);
  }

  function validStage(stage) {
    return stage !== null && typeof stage === "object";
  }

  function validSpec(spec) {
    return !!spec && typeof spec === "object" &&
      finiteVector(spec.center, 3) && finiteVector(spec.size, 3) &&
      spec.size.every((value) => value > 0);
  }

  function boundedCount(value, fallback, maximum) {
    if (value === undefined) return fallback;
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return 0;
    const count = Math.round(numeric);
    return count > 0 && count <= maximum ? count : 0;
  }

  function create(primitives) {
    Log.info("track", "landmark-kit create");
    const p = primitives || {};

    function emit(callback, args) {
      return typeof callback === "function" && callback(...args) !== false;
    }

    function ready(stage, spec) {
      return validStage(stage) && validSpec(spec);
    }

    function roof(stage, spec) {
      if (!ready(stage, spec)) return false;
      const callback = spec.kind === "sawtooth" ? p.prism : p.box;
      return emit(callback, [stage, spec.center, spec.size, spec.color, spec.basis]);
    }

    function facade(stage, spec) {
      if (!ready(stage, spec)) return false;
      const bays = boundedCount(spec.bays, 6, 24);
      if (!bays) return false;
      for (let i = 0; i < bays; i++) {
        const offset = (i + 0.5) / bays - 0.5;
        const center = [
          spec.center[0],
          spec.center[1],
          spec.center[2] + offset * spec.size[2],
        ];
        const size = [spec.size[0], spec.size[1], spec.size[2] / bays * 0.82];
        if (!emit(p.box, [stage, center, size, spec.color, spec.basis])) return false;
      }
      return true;
    }

    // `kind` was accepted and then ignored — circuit-kit.js passed
    // `kind: spec.style` but only `spec.levels` was ever read, so every
    // raceControl in the game was the same stack of shrinking boxes and
    // style:"tapered" was a silent no-op. The kinds below are real.
    function tower(stage, spec) {
      if (!ready(stage, spec)) return false;
      const levels = boundedCount(spec.levels, 4, 12);
      if (!levels) return false;
      const kind = spec.kind || "lattice";
      if (kind === "tapered" && p.frustum) {
        // One tapered shaft plus a proud cap slab — a modern control tower.
        const half = spec.size[1] / 2;
        return emit(p.frustum, [stage,
          [spec.center[0], spec.center[1] - half, spec.center[2]],
          spec.size[0] * 0.5, spec.size[0] * 0.28, spec.size[1] * 0.88,
          spec.color, 8, spec.basis]) &&
          emit(p.box, [stage,
            [spec.center[0], spec.center[1] + half * 0.80, spec.center[2]],
            [spec.size[0] * 0.86, spec.size[1] * 0.08, spec.size[2] * 0.86],
            spec.color, spec.basis]);
      }
      if (kind === "drum" && p.cylinder) {
        const half = spec.size[1] / 2;
        return emit(p.cylinder, [stage,
          [spec.center[0], spec.center[1] - half, spec.center[2]],
          spec.size[0] * 0.46, spec.size[1] * 0.86, spec.color, 10, spec.basis]) &&
          emit(p.box, [stage,
            [spec.center[0], spec.center[1] + half * 0.74, spec.center[2]],
            [spec.size[0] * 1.05, spec.size[1] * 0.10, spec.size[2] * 1.05],
            spec.color, spec.basis]);
      }
      // Levels STACK: each one's base is the previous one's top, and none is
      // wider than the one below. Centred in their slot at 0.86 of its height,
      // the ground floor would stand 7 % of a slot off the ground with every
      // level above on a 14 % air gap, and a 1.0 / 0.78 "stepped" alternation
      // overhangs every even level (float-audit read miami's race control as
      // three floating cells). "stepped" sets back further on every odd level,
      // never outward.
      const slot = spec.size[1] / levels;
      for (let i = 0; i < levels; i++) {
        const scale = kind === "stepped"
          ? 1 - (i + (i % 2) * 0.5) / levels * 0.35
          : 1 - i / levels * 0.35;
        const center = [
          spec.center[0],
          spec.center[1] - spec.size[1] / 2 + (i + 0.5) * slot,
          spec.center[2],
        ];
        const size = [
          spec.size[0] * scale,
          slot,
          spec.size[2] * scale,
        ];
        if (!emit(p.box, [stage, center, size, spec.color, spec.basis])) return false;
      }
      return true;
    }

    function stadiumSection(stage, spec) {
      if (!ready(stage, spec)) return false;
      const rows = boundedCount(spec.rows, 8, 16);
      if (!rows) return false;
      for (let i = 0; i < rows; i++) {
        const offset = (i + 0.5) / rows;
        const center = [
          spec.center[0],
          spec.center[1] - spec.size[1] / 2 + offset * spec.size[1],
          spec.center[2] - spec.size[2] / 2 + offset * spec.size[2],
        ];
        const size = [spec.size[0], spec.size[1] / rows * 0.7, spec.size[2] / rows];
        if (!emit(p.box, [stage, center, size, spec.color, spec.basis])) return false;
      }
      return true;
    }

    function arch(stage, spec) {
      if (!ready(stage, spec)) return false;
      if (spec.postWidth !== undefined &&
          (!Number.isFinite(spec.postWidth) || spec.postWidth <= 0)) return false;
      const post = Math.min(
        spec.size[0] * 0.2,
        spec.size[1] * 0.5,
        spec.postWidth === undefined ? 1.2 : spec.postWidth,
      );
      const postHeight = spec.size[1] - post;
      const centers = [
        [spec.center[0] - (spec.size[0] - post) / 2,
          spec.center[1] - post / 2, spec.center[2]],
        [spec.center[0] + (spec.size[0] - post) / 2,
          spec.center[1] - post / 2, spec.center[2]],
        [spec.center[0],
          spec.center[1] + (spec.size[1] - post) / 2, spec.center[2]],
      ];
      const sizes = [
        [post, postHeight, spec.size[2]],
        [post, postHeight, spec.size[2]],
        [spec.size[0], post, spec.size[2]],
      ];
      for (let i = 0; i < centers.length; i++) {
        if (!emit(p.box, [
          stage, centers[i], sizes[i], spec.color, spec.basis,
        ])) return false;
      }
      return true;
    }

    function canopy(stage, spec) {
      if (!ready(stage, spec)) return false;
      const mastHeight = spec.size[1] * 0.8;
      const mastCenter = [
        spec.center[0],
        spec.center[1] - spec.size[1] / 2,
        spec.center[2],
      ];
      const radius = Math.min(spec.size[0], spec.size[2]) * 0.06;
      if (!emit(p.cylinder, [
        stage, mastCenter, radius, mastHeight,
        spec.mastColor || spec.color, 8, spec.basis,
      ])) return false;
      const ridge = spec.size[1] * 0.30;
      return emit(p.prism, [
        stage,
        [spec.center[0], spec.center[1] + spec.size[1] * 0.30, spec.center[2]],
        [spec.size[0], ridge, spec.size[2]],
        spec.color,
        spec.basis,
      ]) && emit(p.box, [
        stage,
        [spec.center[0], spec.center[1] + spec.size[1] * 0.28, spec.center[2]],
        [spec.size[0] * 1.02, spec.size[1] * 0.06, spec.size[2]],
        spec.color,
        spec.basis,
      ]);
    }

    // ── Farm buildings (#7874 m3, Bryce `decision: rows 4 B`) ──────────────
    // A farm form's `center` is its FOOT: the centre of the base on the ground
    // (the circuit seats it with groundAt). `basis` is [r, u, t]; the body
    // rises along u. Offsets are [r, u, t] metres from the foot, applied in
    // that order and skipping zero axes, so a migrated hand-rolled call keeps
    // its exact floating-point sums (graph parity). `mat` / `roof.mat` /
    // `door.mat` / `silo.mat` set `stage._mat` before that part; a form that
    // set any resets it to 0 when done. A silo's cone cap is still the
    // caller's: the kit's primitives carry no cone.
    const UP = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const axes = (spec) => (Array.isArray(spec.basis) && spec.basis.length === 3 &&
      spec.basis.every((axis) => finiteVector(axis, 3))) ? spec.basis : UP;
    const along = (p0, axis, s) => [p0[0] + axis[0] * s, p0[1] + axis[1] * s, p0[2] + axis[2] * s];
    function offsetFrom(foot, b, off) {
      let q = foot;
      if (!off) return q;
      for (let i = 0; i < 3; i++) if (off[i]) q = along(q, b[i], off[i]);
      return q;
    }
    const validOffset = (off) => off === undefined || finiteVector(off, 3);
    const positive = (size) => finiteVector(size, 3) && size.every((v) => v > 0);
    function useMat(stage, mat, state) {
      if (mat === undefined) return;
      stage._mat = mat;
      state.touched = true;
    }

    // Body + gable roof (+ door, + silo shaft). roof:false is a flat-topped
    // shed. roof.size defaults to the body footprint +0.3 m with a 1.4 m rise.
    function barnParts(stage, spec, state, bodies) {
      const b = axes(spec), foot = spec.center, size = spec.size;
      const roof = spec.roof === false ? null : (spec.roof || {});
      if (bodies !== "roof") {
        useMat(stage, spec.mat, state);
        if (!emit(p.box, [stage, along(foot, b[1], size[1] / 2), size, spec.color, spec.basis])) return false;
      }
      if (bodies === "body") return true;
      if (roof) {
        useMat(stage, roof.mat, state);
        const rs = roof.size || [size[0] + 0.3, 1.4, size[2] + 0.3];
        if (!emit(p.prism, [stage, along(foot, b[1], size[1]), rs,
          roof.color || spec.color, spec.basis])) return false;
      }
      if (bodies === "roof") return true;
      if (spec.door) {
        const d = spec.door;
        useMat(stage, d.mat, state);
        if (!emit(p.box, [stage, offsetFrom(foot, b, d.offset), d.size, d.color, spec.basis])) return false;
      }
      if (spec.silo && !siloPart(stage, foot, b, spec.silo, spec.basis, state)) return false;
      return true;
    }
    function siloPart(stage, foot, b, s, basis, state) {
      useMat(stage, s.mat, state);
      return emit(p.cylinder, [stage, offsetFrom(foot, b, s.offset), s.radius, s.height,
        s.color, s.segments || 10, basis]);
    }
    function validBarn(spec) {
      if (!spec || !validOffset(spec.door && spec.door.offset) ||
          !validOffset(spec.silo && spec.silo.offset)) return false;
      if (spec.door && !positive(spec.door.size)) return false;
      if (spec.silo && !(spec.silo.radius > 0 && spec.silo.height > 0)) return false;
      if (spec.roof && spec.roof.size !== undefined && !positive(spec.roof.size)) return false;
      return true;
    }
    function finish(stage, state, ok) {
      if (state.touched) stage._mat = 0;
      return ok;
    }

    function barn(stage, spec) {
      if (!ready(stage, spec) || !validBarn(spec)) return false;
      const state = { touched: false };
      return finish(stage, state, barnParts(stage, spec, state));
    }

    // House + barn, each a barn spec with its own seated foot. Both bodies
    // first, then both roofs, then any door/silo — so one material switch per
    // course (the Burgundy farmstead's emission order).
    function farmstead(stage, spec) {
      if (!validStage(stage) || !spec || !Array.isArray(spec.buildings)) return false;
      const parts = spec.buildings;
      if (parts.length < 1 || parts.length > 4) return false;
      const full = parts.map((part) => Object.assign({ basis: spec.basis }, part));
      if (!full.every((part) => validSpec(part) && validBarn(part))) return false;
      const state = { touched: false };
      for (const part of full)
        if (!barnParts(stage, Object.assign({}, part, { mat: part.mat !== undefined ? part.mat : spec.mat }), state, "body"))
          return finish(stage, state, false);
      for (const part of full) {
        const roof = part.roof === false ? false :
          Object.assign({ mat: spec.roofMat }, part.roof || {});
        if (roof === false) continue;
        if (!barnParts(stage, Object.assign({}, part, { roof }), state, "roof"))
          return finish(stage, state, false);
      }
      for (const part of full) {
        const tail = Object.assign({}, part, { roof: false });
        if (tail.door) {
          useMat(stage, tail.door.mat, state);
          if (!emit(p.box, [stage, offsetFrom(tail.center, axes(tail), tail.door.offset),
            tail.door.size, tail.door.color, tail.basis])) return finish(stage, state, false);
        }
        if (tail.silo && !siloPart(stage, tail.center, axes(tail), tail.silo, tail.basis, state))
          return finish(stage, state, false);
      }
      return finish(stage, state, true);
    }

    // A free-standing silo shaft; `center` is its foot.
    function silo(stage, spec) {
      if (!validStage(stage) || !spec || !finiteVector(spec.center, 3) ||
          !(spec.radius > 0 && spec.height > 0)) return false;
      const state = { touched: false };
      return finish(stage, state,
        siloPart(stage, spec.center, axes(spec), spec, spec.basis, state));
    }

    // Ferris-wheel strut (#7874 m3): a box from p0 to p1. `radial` is the
    // wheel axis the copies closed over (anchor.r). `offset || 0` shifts
    // along it. The face is the un-normalised cross, so a migrated call
    // keeps the hand-rolled member's exact basis.
    function wheelStrut(stage, spec) {
      if (!validStage(stage) || !spec) return false;
      const p0 = spec.p0, p1 = spec.p1, radial = spec.radial, o = spec.offset || 0;
      if (!finiteVector(p0, 3) || !finiteVector(p1, 3) || !finiteVector(radial, 3) ||
          !(spec.thick > 0) || !finiteVector(spec.color, 3)) return false;
      const d0 = p1[0] - p0[0], d1 = p1[1] - p0[1], d2 = p1[2] - p0[2];
      const len = Math.hypot(d0, d1, d2) || 1;
      const axis = [d0 / len, d1 / len, d2 / len];
      const face = [
        radial[1] * axis[2] - radial[2] * axis[1],
        radial[2] * axis[0] - radial[0] * axis[2],
        radial[0] * axis[1] - radial[1] * axis[0],
      ];
      const mid = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2];
      return emit(p.box, [stage,
        [mid[0] + radial[0] * o, mid[1] + radial[1] * o, mid[2] + radial[2] * o],
        [spec.thick, len, spec.thick], spec.color, [radial, axis, face]]);
    }

    // Far-horizon ridge ring (#7874 m3). Thirteen circuits copied this loop.
    // `jitter` is the `h * N` radial scatter and `skirt` is the onTrack
    // clearance; both are required, with no default, so a migrated call keeps
    // its exact sums. `hash`, `onTrack` and `ridge` are the caller's free
    // names. `skip(a, extra)` runs after hash (Watkins Glen's lake gap) so
    // the hash stream stays in the same order. The angles stay the literals
    // 6.2832 and 1.5708: Math.PI * 2 is a different float.
    function validRidgeRing(spec) {
      if (!spec || !Array.isArray(spec.rings) || spec.rings.length < 1 ||
          spec.rings.length > 8) return false;
      if (typeof spec.ridge !== "function" || typeof spec.hash !== "function" ||
          typeof spec.onTrack !== "function") return false;
      if (spec.skip !== undefined && typeof spec.skip !== "function") return false;
      const { cx, cz, rad, pyMin, jitter, skirt } = spec;
      if (![cx, cz, rad, pyMin, jitter, skirt].every(Number.isFinite)) return false;
      if (!(jitter > 0) || !(skirt > 0)) return false;
      for (const ring of spec.rings) {
        if (!Array.isArray(ring) || ring.length < 7) return false;
        const extra = ring[0], count = ring[1], len = ring[2], w = ring[3];
        const hMin = ring[4], hVar = ring[5], col = ring[6];
        if (![extra, count, len, w, hMin, hVar].every(Number.isFinite)) return false;
        if (!Number.isInteger(count) || count < 1 || count > 80) return false;
        if (!(len > 0) || !(w > 0) || !(hMin > 0) || !(hVar >= 0)) return false;
        if (!finiteVector(col, 3)) return false;
      }
      return true;
    }
    function ridgeRing(stage, spec) {
      if (!validStage(stage) || !validRidgeRing(spec)) return false;
      const { cx, cz, rad, pyMin, jitter, skirt } = spec;
      for (const [extra, count, len, w, hMin, hVar, col] of spec.rings) {
        for (let i = 0; i < count; i++) {
          const a = i / count * 6.2832, h = spec.hash(i * 7 + extra);
          if (spec.skip && spec.skip(a, extra)) continue;
          const r = rad + extra + h * jitter;
          const tx = cx + Math.cos(a) * r, tz = cz + Math.sin(a) * r;
          if (spec.onTrack(tx, tz, skirt)) continue;
          if (!emit(spec.ridge, [tx, tz, pyMin, a + 1.5708, len, w, hMin + h * hVar, col])) return false;
        }
      }
      return true;
    }

    return { roof, facade, tower, stadiumSection, arch, canopy, barn, farmstead, silo, wheelStrut, ridgeRing };
  }

  return { create, finiteVector, boundedCount };
})();
Object.freeze(LandmarkKit);
