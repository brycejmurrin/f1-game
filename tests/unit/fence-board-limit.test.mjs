// @doc Fleet: no drawn catch fence or sponsor board stands more than 1 m inside the driving limit (#15323),
// and no board within the car's side of it (#15350).
//
// fence() and sponsorHoarding() never set a driving limit, by design. One that stands on open run-off
// with no rail, wall or tyre stack in front is therefore something the car drives straight through:
// 8 circuits' fences and 16 circuits' boards did, by 2 to 7 m. The cure is WHERE the run stands (just
// behind the limit: fence at gap 10.3, board at 10.1 on the default 9 m run-off), never a new limit.
// Anything solid in front has already pulled barL/barR in, so the finished limit is the whole question.
//
// Boards get the stricter second test: the limit holds the car's CENTRE, so every panel must stand CAR_SIDE
// outside it along its whole length, measured against every road node near it. A panel is one straight piece,
// so it cuts into a bend its run's gap clears, and it can stand on ANOTHER stretch of road's run-off.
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
const CAR_SIDE = 1.1;    // limit to board face line: the half-width plus the 0.1 m every barrier clamp keeps
const SLACK = 0.02;      // half a board's depth (0.08) less this still clears the half-width itself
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
      if (drawn && cur && cur.kind === "board") {
        const [, c, size, , basis] = a;
        if (!cur.nodes.has(k)) cur.panels.push({ k, c: c.slice(), t: basis[2].slice(), half: size[2] / 2 });   // the face comes first
        cur.nodes.add(k);
      }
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
        cur = { kind, s0, s1, side, gap, nodes: new Set(), panels: [] };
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

/** The furthest a car's side gets past one board panel, metres, from any road within reach of it. */
function panelReach(Tracks, track, contact, panel) {
  const { n, px, py, pz, tx, tz, rx, rz } = track, ds = track.total / n, far = panel.half + 40;
  let worst = -Infinity, at = 0;
  for (let i = 0; i < n; i++) {
    const cx = panel.c[0] - px[i], cz = panel.c[2] - pz[i];
    if (cx * cx + cz * cz > far * far) continue;
    const apart = Math.abs(i - panel.k), own = Math.min(apart, n - apart) * ds < 60;
    if (!own && Math.abs(panel.c[1] - py[i]) > 4) continue;   // another road, over or under it (its own may stand on a bank)
    for (let j = -3; j <= 3; j++) {
      const f = j / 3 * panel.half, dx = cx + panel.t[0] * f, dz = cz + panel.t[2] * f;
      const along = dx * tx[i] + dz * tz[i];
      if (Math.abs(along) > ds * 0.8) continue;   // not abreast of this node (0.8, not 0.5: nodes fan out past a bend)
      const lat = dx * rx[i] + dz * rz[i], side = lat > 0 ? 1 : -1;
      const pitX = contact.pitWallX(track, i * ds) * side, wall = Tracks.wallAt(track, i * ds + along, side);
      const past = (pitX > 0 ? Math.min(wall, pitX) : wall) + CAR_SIDE - Math.abs(lat);
      if (past > worst) { worst = past; at = i; }
    }
  }
  return { past: worst, at };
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

// Runs with no room to clear a car's side without moving the driving limit, each with its reason. None today.
const NO_ROOM = new Map();

test("fleet: no drawn fence or sponsor board is more than 1 m inside the driving limit, and no board within a car's side of it", () => {
  const env = buildContext({ instrument: false });
  const contact = vm.runInContext(
    `${fs.readFileSync(path.join(ROOT, "js/physics/contact-geometry.js"), "utf8")};ContactGeometry`, env.sandbox,
    { filename: absSrc("js/physics/contact-geometry.js") });
  const runs = recordRuns(env.sandbox);
  const bad = [], clipped = [], empty = [], panels = { fence: 0, board: 0 };
  let measured = 0;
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
        const reach = run.panels.map((p) => ({ k: p.k, ...panelReach(env.Tracks, track, contact, p) }));
        measured += reach.filter((h) => Number.isFinite(h.past)).length;
        const hits = reach.filter((h) => h.past > SLACK).sort((a, b) => b.past - a.past);
        if (hits.length && !NO_ROOM.has(name)) clipped.push(`${name} gap=${run.gap}: ${hits.length}/${run.panels.length} panels, `
          + `worst ${hits[0].past.toFixed(2)} m: the board at ${(hits[0].k / track.n).toFixed(4)}, from the road at ${(hits[0].at / track.n).toFixed(4)}`);
      }
    } finally {
      env.trim(0);
      env.release(track);
    }
  }
  assert.ok(panels.fence > 5000 && panels.board > 500, `the recorder saw too little: ${JSON.stringify(panels)}`);
  assert.ok(measured === panels.board, `only ${measured} of ${panels.board} boards were abreast of any road`);
  assert.deepEqual(empty, [], "these runs draw no panel at all (lap fractions and side in the engine frame)");
  assert.deepEqual(bad, [], "lap fractions and side in the engine frame; the car drives through these: move each run to just behind the limit "
    + "(fence gap 10.3, board 10.1 on open run-off) or give the stretch the barrier it is missing");
  assert.deepEqual(clipped, [], "lap fractions and side in the engine frame; a car's side clips these boards: move the run out, or split it "
    + "round the bend or the other stretch of road. The driving limit does not move for a board");
});
