// @doc Track-engine hunt rows (#11826, from hunt #11811): the camera's terrain floor beside the pit straight reads the levelled pit apron.
/* track-hunt-rows-1214.test.mjs — T2: GameCams.vantage clamps a lowered eye to the ground profile, and that profile is
 * levelled under the pit complex only on pit.side (TrackSurface heightAt's third argument). The clamp read it
 * side-less, so on Catalunya's pit straight (ground falling away from the apron) a low eye could sink below the drawn
 * apron: 5 cm at the verge, 19 cm at 16 m out (MEASURED before the fix). VM, ~2 s (one real circuit build).
 * T1 (racing-line overlap) is in track-line.test.mjs; T3 (plain trees on a taken spot) in lobed-trees.test.mjs. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import vm from "node:vm";
import { CAM_FILES, runFiles, camTune } from "../helpers/camera-rig.mjs";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);

test("catalunya: a lowered eye over the pit apron rests on heightAt(k, d, pit.side), within 5 cm (#11826 T2)", () => {
  const { buildContext } = require(join(ROOT, "tools/track/verify-track.cjs"));
  const Tracks = buildContext(undefined, { quiet: true });
  const ctx = Tracks._vmContext;
  // the tuner's HEIGHT -6 m: the eye always ends in the clamp, so it sits exactly on the floor
  const tune = camTune({});
  tune.apply = (_m, eye, _t, fov) => { eye[1] -= 6; return fov; };
  ctx.CamTune = tune;
  runFiles(ctx, CAM_FILES);
  const cams = vm.runInContext("GameCams", ctx);
  cams.init({ vmax: 72 });
  const def = Tracks.LIST.find((d) => d.id === "catalunya");
  const tr = Tracks.buildCenterline(def);
  tr.pit = ctx.TrackPit.build(tr, def, Tracks.curvature);
  tr.surface = ctx.TrackSurface.profile(def, tr);
  const p = tr.pit, n = tr.n, L = tr.total, MIN_CLEAR = 0.8;
  const fr = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
  let checked = 0, maxGap = 0, maxSplit = 0;
  for (let k = 0; k < n; k++) {
    if (!(p.keep[k] > 0) || p.w[k] < 0.99) continue;
    for (const off of [5, 15, 25]) {
      const s = (k + 0.5) / n * L;
      Tracks.sample(tr, s, fr);
      const cx = p.side * (fr.hw + off);
      cams.resetSmoothing();
      const v = cams.vantage(tr, "chase", s, cx, 30, 0, { att: {}, carPos: [fr.p[0] + fr.r[0] * cx, fr.p[2] + fr.r[2] * cx],
        carHead: Math.atan2(fr.t[0], fr.t[2]), dt: 0, snap: true, noListener: true });
      Tracks.sample(tr, s, fr);   // chase reads its floor at the car's arc
      const lat = (v.eye[0] - fr.p[0]) * fr.r[0] + (v.eye[2] - fr.p[2]) * fr.r[2];
      const beyond = Math.max(0, Math.abs(lat) - fr.hw);
      if (beyond <= 0 || Math.sign(lat) !== p.side) continue;
      const pos = s / L * n, k0 = Math.floor(pos) % n, f = pos - Math.floor(pos);
      const at = (side) => (1 - f) * tr.surface.heightAt(k0, beyond, side) + f * tr.surface.heightAt((k0 + 1) % n, beyond, side);
      const bank = Tracks.banking ? Tracks.banking(tr, s, lat, {}, true) : null;
      const want = at(p.side) + (bank ? bank.dy : 0);
      const gap = Math.abs(v.eye[1] - MIN_CLEAR - want);
      maxGap = Math.max(maxGap, gap);
      maxSplit = Math.max(maxSplit, Math.abs(at(p.side) - at(undefined)));
      assert.ok(gap < 0.05, `node ${k} +${off} m: floor ${(v.eye[1] - MIN_CLEAR).toFixed(3)} vs apron ${want.toFixed(3)} (side-less ${at(undefined).toFixed(3)})`);
      checked++;
    }
  }
  assert.ok(checked >= 30, `pit-apron samples checked: ${checked}`);
  assert.ok(maxSplit > 0.15, `the levelled apron and the side-less ground differ somewhere (max ${maxSplit.toFixed(3)} m)`);
});
