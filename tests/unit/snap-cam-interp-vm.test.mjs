/* snap-cam-interp-vm.test.mjs — a camera SNAP frames the car where it is DRAWN.
 *
 * THE BUG THIS GUARDS (#7680 member 2, from #7612 N2). render() builds the race
 * camera from the INTERPOLATED pose the car body is drawn at (playerAnchor /
 * renderPosOf / headInterp, renderAlpha into the last physics step), but
 * snapGameCam() — what every CAMERA TUNER slider calls (applyLive), from the
 * PAUSE menu — read the RAW stepped pose, up to one whole 1/60 s step ahead. In
 * this VM, Monza at ~28 m/s, paused with renderAlpha ~0: a slider nudge moved
 * the chase eye 0.71 m off the car it had been framing (0.24 m after the fix:
 * the live rig's damping lag, which a snap is meant to clear).
 *
 * THE CHECK. Snap while paused mid-step (E1). Then park the car AT its drawn
 * pose (s, x, world position, heading, with the render anchors re-seeded so
 * raw == drawn) and snap again (E2). The two must agree: a snap of a moving car
 * frames the same car a snap of that car standing still on its drawn pose does.
 *
 * Run: node --test tests/unit/snap-cam-interp-vm.test.mjs
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

let g = null;
after(() => { if (g && g.close) g.close(); });

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

for (const mode of ["chase", "far"]) {
  test(`paused ${mode} snap frames the drawn car, not the raw physics step`, async () => {
    if (!g) {
      g = await createGame({ track: "monza" });
      g.apex.go && g.apex.go();
      g.apex.setInput({ throttle: true });
      // 25 ms frames: 1.5 physics steps a frame, so the pose keeps a half-step remainder.
      let now = 1000;
      for (let i = 0; i < 240; i++) { now += 25; g.pumpFrame(now); }
      g.G.cmd.pause(true, "test");
    }
    const G = g.G, p = G.player;
    g.apex.camera(mode);
    const lead = Math.hypot(p.px - p.rPrevPx, p.pz - p.rPrevPz);
    assert.ok(G.paused && p.speed > 15 && lead > 0.2, `the probe needs a moving car between steps (speed ${p.speed}, step ${lead})`);
    const pose = G.camPoseOf(p);
    const drawn = { s: pose.s, x: pose.x, px: pose.carPos[0], pz: pose.carPos[1], head: pose.carHead };
    const raw = { s: p.s, x: p.x, px: p.px, pz: p.pz, head: p.head, rPrevS: p.rPrevS, rPrevX: p.rPrevX, rPrevPx: p.rPrevPx, rPrevPz: p.rPrevPz, rPrevHead: p.rPrevHead };
    G.snapGameCam();
    const e1 = Array.from(G.camEye);
    Object.assign(p, drawn, { rPrevS: drawn.s, rPrevX: drawn.x, rPrevPx: drawn.px, rPrevPz: drawn.pz, rPrevHead: drawn.head });
    G.snapGameCam();
    const e2 = Array.from(G.camEye);
    Object.assign(p, raw);
    assert.ok(dist(e1, e2) < 0.03, `${mode}: the snap stood ${dist(e1, e2).toFixed(3)} m off the eye that frames the drawn car (step ${lead.toFixed(3)} m)`);
  });
}
