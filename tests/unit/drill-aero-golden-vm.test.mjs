/* drill-aero-golden-vm.test.mjs — the Aero drill's launch and quit, bit-identical in the game VM (#6997, U4.1b of #6920).
 * The trace was captured on the tip BEFORE the drill moved into js/learn-drills/aero.js; the move must not change it.
 * Red on a perturbation: change a start gap, speed fraction or the dirty-air level in aero.js and a row moves.
 * To re-capture after a deliberate change: APEX_PRINT_GOLDEN=1 node --test tests/unit/drill-aero-golden-vm.test.mjs
 *
 * Run: node --test tests/unit/drill-aero-golden-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";

import { drillGame as createGame } from "../helpers/drill-boot.mjs";   // frozen Monza (#14200)
import { aeroDrill } from "../helpers/learn-drill-vm.mjs";

// [tag, state, cars, player s, speed, rival s, speed, towing, wake, aeroX, practice goal]
// steps 36 → 37 on the #7199/#7181 tip (2026-11-27): the tip's own launch takes one more step to stage; re-captured
// on that tip with the drill still in learn-door.js, identical to the moved drill (PR #7177).
// steps 37 → 38 (#7930 PR B, #8208, 2026-12-02): js/race/session-kind.js is one more LAZY_RACE_SESSION script, so
// ensureRaceSession takes one more load tick; every row and `ended` re-captured byte-identical.
// steps 38 → 37 (#8346 row 2, PR #8380, 2026-12-03): the MedalLedger script left LAZY_RACE_SESSION, one load tick
// fewer; every row and `ended` unchanged (only `steps` differed).
// steps 37 → 38 (#7883 R7, PR #8437, 2026-12-03): js/race/race-insights.js moved from FULL into LAZY_RACE_SESSION,
// one more load tick; every row and `ended` unchanged (only `steps` differed).
// steps 38 → 39 (#7883 R10, PR #8441, 2026-12-03): js/race/pit-strategy.js is one more LAZY_RACE_SESSION script, one
// more load tick; every row and `ended` unchanged (only `steps` differed).
// steps 39 → 40 (#7930 m6): js/physics/ai-pitwall.js is one more LAZY_RACE_SESSION script, one more load tick;
// every row and `ended` unchanged (only `steps` differed).
// steps 40 → 42 (#9278 m2, PR #9409): js/fx/visor-optics-light.js and visor-optics-port.js are two more
// LAZY_RACE_SESSION scripts, two more load ticks; every row and `ended` unchanged (only `steps` differed).
// steps 42 → 43 (#9577 m3, PR #9596): js/race/coach-tips.js is one more LAZY_RACE_SESSION script, one more load
// tick; every row and `ended` unchanged (only `steps` differed).
// steps 43 → 44 (#9563 m1, PR #9870): js/race/last-out.js is one more LAZY_RACE_SESSION script, one more load
// tick; every row and `ended` unchanged (only `steps` differed).
// steps 44 → 45 (#9661 m2): js/race/coach-lap-tracker.js is one more LAZY_RACE_SESSION script, one more load tick;
// every row and `ended` unchanged (only `steps` differed).
// steps 45 → 46 (#13570, PR #13618): js/camera/look-apex.js is one more LAZY_RACE_SESSION script, one more load tick;
// every row and `ended` unchanged (only `steps` differed).
// steps 46 → 47 (#13580): js/input/adaptive-assists.js is one more LAZY_RACE_SESSION script, one more load tick;
// every row and `ended` unchanged (only `steps` differed).
// steps 47 → 48 (#13582): js/race/pit-delta.js is one more LAZY_RACE_SESSION script, one more load tick;
// every row and `ended` unchanged (only `steps` differed).
// steps 48 → 49 (#13592): js/career/rival-heat.js is one more LAZY_RACE_SESSION script, one more load tick;
// every row and `ended` unchanged (only `steps` differed).
// steps 49 → 50 (#13588): js/race/rubber-level.js is one more LAZY_RACE_SESSION script, one more load tick;
// every row and `ended` unchanged (only `steps` differed).
// steps stay 50 (#13589): js/lighting/sunset-progress.js joined LAZY_RACE_SESSION, but the merge with #13588
// measured 50 (CI run 50552188544 and the local VM agree); every row and `ended` unchanged.
// steps 50 → 51 (#13589, PR #13968 at bd52ba9a): after the deploy-tip merge sunset-progress.js is one more load tick
// (CI run 50562529804 and APEX_PRINT_GOLDEN=1 agree); every row and `ended` unchanged (only `steps` differed).
// steps 52 → 53 (#15114): js/fx/snow.js joined LAZY_RACE_SESSION, one more load tick.
// steps 51 → 52 (#13573): js/fx/visor-grime.js joined LAZY_RACE_SESSION, one more load tick (local VM);
// every row and `ended` unchanged (only `steps` differed).
// rows re-recorded for #14132 (grip split and AI retune, APEX_PRINT_GOLDEN=1): the leader's line moves by millimetres (tow and wake, 0.005 at most).
// rows re-recorded for #15215 (APEX_PRINT_GOLDEN=1): the AI leader pays for its wing in top speed (AiDrive.wingDrag), 0.08 m/s and 0.09 m at most; `steps` and `ended` held.
const GOLDEN = {
  steps: 53,
  rows: [
    ["start", "race", 2, 100, 56.825, 124, 48.362, 0, 0, 0, "slipstream"],
    ["t1", "race", 2, 114.006, 55.315, 136.159, 48.877, 0.38, 0.38, 0, "slipstream"],
    ["t2", "race", 2, 127.634, 53.805, 148.453, 49.442, 0.304, 0.304, 0, "slipstream"],
    ["t3", "race", 2, 140.886, 52.294, 160.89, 50.004, 0.134, 0.134, 0, "slipstream"],
    ["t4", "race", 2, 153.758, 50.782, 173.464, 50.551, 0.011, 0.011, 0, "slipstream"],
    ["t5", "race", 2, 166.253, 49.27, 186.173, 51.086, 0, 0, 0, "slipstream"],
    ["t6", "race", 2, 178.369, 47.757, 199.015, 51.608, 0.01, 0.01, 0, "slipstream"],
    ["t7", "race", 2, 190.106, 46.244, 211.985, 52.119, 0.059, 0.059, 0, "slipstream"],
    ["t8", "race", 2, 201.466, 44.732, 225.081, 52.619, 0.089, 0.089, 0, "slipstream"],
    ["quit", "menu", 2, 201.466, 44.732, 225.081, 52.619, 0.089, 0.089, 0, "free"],
  ],
  ended: {"ok": true, "id": "aero", "reason": "quit", "state": "menu"},
};

const r3 = (v) => Math.round(v * 1000) / 1000;
const plain = (v) => JSON.parse(JSON.stringify(v));

async function trace() {
  const g = await createGame({ carMeshes: false });
  try {
    const rows = [];
    const row = (tag) => {
      const G = g.G, p = G.player, rival = G.cars.find((c) => c !== p);
      rows.push([tag, G.state, G.cars.length, p && r3(p.s), p && r3(p.speed), rival && r3(rival.s), rival && r3(rival.speed),
        p && r3(p.towing || 0), p && r3(p.wake || 0), p && r3(p.aeroX || 0), G.coach.practiceGoal()]);
    };
    const launched = await g.apex.drillLaunch("aero");
    assert.equal(launched.ok, true, JSON.stringify(launched));
    const up = await g.stepUntil(() => g.G.state === "race" && g.apex.drillState().staging === false, { maxSteps: 600 });
    assert.ok(up.ok, "the drill race never started");
    row("start");
    for (let i = 1; i <= 8; i++) { g.step(15); row("t" + i); }
    const ended = plain(g.apex.drillEnd());
    row("quit");
    return { steps: up.steps, rows, ended };
  } finally { g.close(); }
}

/** The live guide card's primary instruction line (VM DOM stubs break querySelector). */
function aeroGuideTask(g) {
  return vm.runInContext(`(() => {
    const root = document.getElementById("learn-aero-guide");
    const copy = root && root.children[1];
    return copy && copy.children[0] && copy.children[0].textContent || "";
  })()`, g.ctx);
}

function drivingLineApi(g, G) {
  const PC = g.sandbox.PhysicsConsts;
  return Object.assign(vm.runInContext(`(function (trk) { return {
    id: trk.def.id, total: trk.total, track: trk,
    sample: (s, o) => Tracks.sample(trk, s, o), curvature: (s) => Tracks.curvature(trk, s),
    lineAt: trk.line ? (s) => TrackLine.at(trk, s) : null
  }; })`, g.ctx)(G.track), {
    accel: G.aTop(), vTop: G.vTop(), grip: 1, latMax: PC.LAT_MAX, downforce: PC.DOWNFORCE, brake: PC.BRAKE,
  });
}

/** Obey the guide's text: lift on "Ease off", brake when asked, otherwise full throttle (#14905). */
function actOnAeroCue(text) {
  if (/Turn in/.test(text)) return { throttle: true, brake: false, steer: 0 };
  if (/Brake/.test(text)) return { throttle: false, brake: true, steer: 0 };
  if (/Ease off/.test(text)) return { throttle: false, brake: false, steer: 0 };
  if (/Let the rival/.test(text)) return { throttle: false, brake: false, steer: 0 };
  return { throttle: true, brake: false, steer: 0 };
}

// #14905: easing off from 10 m stopped a cue-following driver short of the 8 m clean finish that scores gold.
test("Monza Aero: a driver who follows the guide cues closes enough on one rep for gold", async () => {
  const run = await aeroDrill();
  try {
    const { g, G, host } = run;
    const guide = host.guide();
    const api = drivingLineApi(g, G);
    const gold = vm.runInContext("DrillRegistry.get('aero').medals.gold", g.ctx);
    const rep0 = host.state()?.rep?.i ?? 0;
    let rep = null;
    for (let i = 0; i < 60 * 45; i++) {
      guide.draw({}, api, 1, true);
      g.apex.act(actOnAeroCue(aeroGuideTask(g)), 1 / 60, 1);
      host.tick();
      const st = host.state();
      if (st && st.rep && st.rep.i > rep0) {
        const list = host.active()?.reps?.list || [];
        rep = list[list.length - 1];
        break;
      }
    }
    assert.ok(rep, "the cue-following driver never finished a rep");
    assert.equal(rep.clean, true, JSON.stringify(rep));
    assert.ok(rep.value >= gold, `closed ${rep.value} m, gold needs ${gold} m`);
  } finally { run.close(); }
});

test("Aero drill launch and quit: the VM trace is bit-identical to the pre-move tip", async () => {
  const t = await trace();
  if (process.env.APEX_PRINT_GOLDEN) console.log("GOLDEN " + JSON.stringify(t));
  assert.ok(GOLDEN, "no golden trace captured");
  assert.deepEqual(t, GOLDEN);
});

// #10710 L4: the scope returned on an unchanged pose BEFORE the dirty-air level check, so RE-RUN IN CFD AIR with the
// car parked kept the old level's wake footprint. A rebuilt footprint is one new canvas.
test("Aero scope: a dirty-air level change at the same pose rebuilds the wake footprint (#10710 L4)", async () => {
  const vm = await import("node:vm");
  const { aeroDrill } = await import("../helpers/learn-drill-vm.mjs");
  const run = await aeroDrill();
  try {
    const { g, G, host } = run;
    for (let i = 0; i < 30; i++) { g.apex.act({ throttle: true, brake: false, steer: 0 }, 1 / 60, 1); host.tick(); }
    // game.js's drivingLineApi(track), rebuilt from the same parts (it is not reachable from the VM).
    const api = vm.runInContext(`(function (trk) { return { id: trk.def.id, total: trk.total, track: trk,
      sample: (s, o) => Tracks.sample(trk, s, o), curvature: (s) => Tracks.curvature(trk, s),
      lineAt: trk.line ? (s) => TrackLine.at(trk, s) : null, latMax: PhysicsConsts.LAT_MAX, downforce: PhysicsConsts.DOWNFORCE, brake: PhysicsConsts.BRAKE,
      accel: 10, vTop: G.vTop(), grip: 1 }; })(G.track)`, Object.assign(g.ctx, { G }));
    let canvases = 0;
    const doc = g.ctx.document, make = doc.createElement.bind(doc);
    doc.createElement = (tag, ...rest) => { if (String(tag).toLowerCase() === "canvas") canvases++; return make(tag, ...rest); };
    const guide = host.guide();
    assert.equal(G.raceDirtyAir, "classic");
    guide.draw({}, api, 1, true);
    assert.equal(canvases, 1, "the first draw builds the footprint");
    guide.draw({}, api, 1, true);
    assert.equal(canvases, 1, "an unchanged pose and level redraws nothing");
    G.raceDirtyAir = "cfd";
    guide.draw({}, api, 1, true);
    assert.equal(canvases, 2, "the new level rebuilds the footprint without the car moving");
  } finally { run.close(); }
});
