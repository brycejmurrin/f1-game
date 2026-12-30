// @doc Fleet: no drawn catch fence or sponsor board stands more than 1 m inside the driving limit (#15323).
//
// fence() and sponsorHoarding() never set a driving limit, by design. One that stands on open run-off
// with no rail, wall or tyre stack in front is therefore something the car drives straight through:
// 8 circuits' fences and 16 circuits' boards did, by 2 to 7 m. The cure is WHERE the run stands (just
// behind the limit: fence at gap 10.3, board at 10.1 on the default 9 m run-off), never a new limit.
// Anything solid in front has already pulled barL/barR in, so the finished limit is the whole question.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools/lib/track-build-vm.cjs"));

const CAR_HALF = 1.0;    // the car's side, out from the centre the limit holds
const MAX_INSIDE = 1.0;  // metres a car's side may pass a run (the issue's Done-when)

/** Record the nodes where each fence / sponsorHoarding call really DREW a panel (the guards refuse some). */
function recordRuns(sandbox) {
  const real = sandbox.SceneryStructures, runs = [];
  sandbox.SceneryStructures = { fullLap: real.fullLap, create(ctx) {
    let cur = null, k = 0;
    const seen = Object.create(ctx);
    seen.anchor = (kk, side, gap) => { k = kk; return ctx.anchor(kk, side, gap); };
    seen.addBox = (...a) => {
      const drawn = ctx.addBox(...a);
      if (drawn && cur && cur.kind === "board") cur.nodes.add(k);
      return drawn;
    };
    seen.instance = (key, place, build, meta, opts) => {
      const prims = ctx.instance(key, place, build, meta, opts);
      if (prims > 0 && cur && meta && meta.kind === "fence" && key.startsWith("fence-mesh")) cur.nodes.add(meta.k);
      return prims;
    };
    const api = real.create(seen);
    for (const [name, kind] of [["fence", "fence"], ["sponsorHoarding", "board"]]) {
      const emit = api[name];
      api[name] = (s0, s1, side, gap, ...rest) => {
        const outer = cur;
        cur = { kind, s0, s1, side, gap, nodes: new Set() };
        runs.push(cur);
        try { return emit(s0, s1, side, gap, ...rest); } finally { cur = outer; }
      };
    }
    return api;
  } };
  return runs;
}

/** How far past the run a car's side gets at node k, metres (the pit wall limits the road side too). */
function pastRun(track, contact, run, k) {
  const bar = run.side > 0 ? track.barR : track.barL;
  const pitX = contact.pitWallX(track, k / track.n * track.total) * run.side;
  const limit = pitX > 0 ? Math.min(bar[k], pitX) : bar[k];
  return limit - track.hw[k] + CAR_HALF - run.gap;
}

// Where the pit entry/exit road leaves the track, TrackPit.openBoundary opens the limit through whatever
// line stood there; the barrier in front of the run is still drawn (montreal's wall at the entry). Only the
// mouths are excused: beside the pit wall the wall's face is the limit, and pastRun judges it.
const pitMouth = (track, contact, side, k) => {
  const p = track.pit;
  return !!(p && !p.painted && p.side === side && p.keep[k] > 0)
    && !(contact.pitWallX(track, k / track.n * track.total) * side > 0);
};

// Runs whose every panel the road / overlap guards refuse: nothing is drawn, so nothing can be driven through.
// Any other run that draws nothing means the recorder (or a move) lost it.
const UNDRAWN = new Set(["indianapolis board 0.980-0.030 side=1", "shanghai board 0.970-0.010 side=1"]);

test("fleet: no drawn fence or sponsor board is more than 1 m inside the driving limit", () => {
  const env = buildContext({ instrument: false });
  const contact = vm.runInContext(
    `${fs.readFileSync(path.join(ROOT, "js/physics/contact-geometry.js"), "utf8")};ContactGeometry`, env.sandbox,
    { filename: absSrc("js/physics/contact-geometry.js") });
  const runs = recordRuns(env.sandbox);
  const bad = [], empty = [], panels = { fence: 0, board: 0 };
  for (const def of env.Tracks.LIST) {
    runs.length = 0;
    let track;
    try {
      track = env.Tracks.build(def);
      for (const run of runs) {
        panels[run.kind] += run.nodes.size;
        const name = `${def.id} ${run.kind} ${run.s0.toFixed(3)}-${run.s1.toFixed(3)} side=${run.side}`;
        if (!run.nodes.size && !UNDRAWN.has(name)) empty.push(`${name} gap=${run.gap}`);
        let worst = 0, at = 0, count = 0;
        for (const k of run.nodes) {
          if (pitMouth(track, contact, run.side, k)) continue;
          const past = pastRun(track, contact, run, k);
          if (past > MAX_INSIDE + 1e-3) { count++; if (past > worst) { worst = past; at = k; } }
        }
        if (count) bad.push(`${name} gap=${run.gap}: `
          + `${count}/${run.nodes.size} panels, worst ${worst.toFixed(1)} m at ${(at / track.n).toFixed(3)}`);
      }
    } finally {
      env.trim(0);
      env.release(track);
    }
  }
  assert.ok(panels.fence > 5000 && panels.board > 500, `the recorder saw too little: ${JSON.stringify(panels)}`);
  assert.deepEqual(empty, [], "these runs draw no panel at all (lap fractions and side in the engine frame)");
  assert.deepEqual(bad, [], "lap fractions and side in the engine frame; the car drives through these: move each run to just behind the limit "
    + "(fence gap 10.3, board 10.1 on open run-off) or give the stretch the barrier it is missing");
});
