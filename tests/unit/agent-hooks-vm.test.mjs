/* agent-hooks-vm.test.mjs — __apex contract checks that have NO browser copy
 * (so this is not a twin: tools/ci/twinned-specs.mjs pairs agent-view.spec.js
 * with agent-view-vm.test.mjs test for test, and these would break that count).
 * Each one pins a defect a VM probe of the hooks found on 2026-10-04:
 * rollout() ticking frozen frames after the flag, a lapped rival read as a
 * lap away, retired cars ranked ahead of the field, the scale hooks saving a
 * fraction as 40 %, renderScale() NaN, a stationary nextCorner.timeS of
 * thousands of seconds, and atmosphere() calling a storm night starry.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const gt = (a, b, m) => assert.ok(a > b, m || `${a} > ${b}`);
const lt = (a, b, m) => assert.ok(a < b, m || `${a} < ${b}`);
const truthy = (v, m) => assert.ok(v, m || `${JSON.stringify(v)} is not truthy`);

let g = null;
before(async () => { g = await createGame({ storage: { trackId: "monza" } }); });
after(() => { if (g) g.close(); });

async function load(trackId = "monza", frac = 0.05, speed = 60) {
  try { g.apex.clearInput(); } catch (_) {}
  try { g.apex.weather("dry"); g.apex.setTimeOfDay("day"); } catch (_) {}
  await g.race(trackId);
  g.apex.go();
  g.apex.jump(frac, speed, 0);
}
const FRAME_MS = 50;
let clock = 0;
function pump(n) {
  if (!clock) clock = g.sandbox.performance.now();
  for (let i = 0; i < n; i++) { clock += FRAME_MS; g.pumpFrame(clock); }
}

test("rollout stops at the flag instead of averaging frozen frames", async () => {
  await load("monza", 0.985, 80);
  g.apex.setLap(g.G.lapsTarget);
  const r = g.apex.rollout({ seconds: 20, input: { steer: 0, throttle: true } });
  assert.equal(r.terminal.reason, "finished");
  truthy(r.ran.stoppedEarly);
  lt(r.ran.ticks, r.ran.requestedTicks);
  lt(r.ran.seconds, 10);
  const again = g.apex.rollout({ seconds: 2 });
  assert.equal(again.ok, false);
  assert.equal(again.error, "RaceOverError");
});

test("agent steps move the cooldown field until player control ends", async () => {
  await load();
  const { player, cars } = g.G;
  const rival = cars.find(c => c !== player);
  rival.speed = 40;
  g.apex.finishRace({ ceremony: true });
  assert.equal(g.apex.ceremony().inputOwner, "player");
  const pos = player.finPos, time = player.finishT;
  const start = player.s, rivalStart = rival.s;
  g.apex.step(1 / 60, 3);
  assert.notEqual(player.s, start);
  assert.notEqual(rival.s, rivalStart);
  assert.equal(player.finPos, pos);
  assert.equal(player.finishT, time);

  g.apex.ceremony("results");
  const parked = cars.map(c => c.s);
  g.apex.step(1 / 60, 3);
  assert.deepEqual(cars.map(c => c.s), parked);
});

test("rollout refuses a policyHz that is not positive", async () => {
  await load("monza", 0.05, 50);
  for (const policyHz of [0, -5]) {
    const r = g.apex.rollout({ seconds: 1, policyHz, policy: () => ({ throttle: true }) });
    assert.equal(r.error, "BadArgumentError");
  }
});

test("a lapped rival a few metres ahead on the road is ahead, not a lap away", async () => {
  await load("monza", 0.5, 50);
  const p = g.G.player, L = g.G.track.total;
  const c = g.G.cars.find((x) => !x.isPlayer);
  c.s = (p.s + 10) % L; c.lap = p.lap - 1; c.prog = c.lap * L - (L - c.s); c.x = p.x; c.speed = 30;
  const id = c.id != null ? c.id : g.G.cars.indexOf(c);
  const r = g.apex.world({ detail: "full" }).rivals.find((x) => x.id === id);
  truthy(r);
  assert.equal(r.rel, "ahead");
  lt(r.gapM, 15);
  assert.equal(r.lapsAhead, -1);
  assert.notEqual(r.threat, "clear");
  // describe("car:N") must use the same road-gap wrap as rivals() — raw prog
  // used to report "behind" by nearly a lap for this same car.
  const d = g.apex.describe("car:" + id);
  assert.equal(d.rel, "ahead");
  lt(d.gapToPlayerM, 15);
});

test("objective and world() agree on overtake / X-mode (no stale cooldown or 3 s look-ahead)", async () => {
  await load("monza", 0.1, 50);
  const trade = g.apex.objective().tradeoffs.join("\n");
  assert.doesNotMatch(trade, /16 s of cooldown|4 s of boost then/i);
  assert.match(trade, /detection line/i);
  assert.match(trade, /0\.5 MJ/);
  const note = g.apex.world({ detail: "full" }).ego.aero.note;
  assert.doesNotMatch(note, /3 s of straight/);
  assert.doesNotMatch(note, /\+7\.5%/);
  assert.match(note, /X-mode zone|activation zone/i);
  const help = g.apex.agentHelp();
  const notes = (help.notes || []).join("\n");
  assert.doesNotMatch(notes, /no agent hook returns null/i);
  assert.match(notes, /obs|physState|probe/i);
  // Cold car: these read hooks return null (the note must not claim otherwise).
  const px = g.G.player.px;
  g.G.player.px = undefined;
  assert.equal(g.apex.obs(), null);
  g.G.player.px = px;
});

test("same-lap rivals do not invent lapsAhead from nearest-prog wrap", async () => {
  // MCP survey B5: first-lap pack with |prog| > L/2 and lap:0 both sides used
  // to report rel:"behind" + lapsAhead:1. Standing is the lap counter.
  await load("spa", 0.5, 50);
  const p = g.G.player, L = g.G.track.total;
  const c = g.G.cars.find((x) => !x.isPlayer);
  p.lap = 0; p.s = 200; p.prog = 200;
  c.lap = 0; c.s = L - 800; c.prog = L - 800; c.x = p.x; c.speed = 30;
  const id = c.id != null ? c.id : g.G.cars.indexOf(c);
  const r = g.apex.world({ detail: "full" }).rivals.find((x) => x.id === id);
  truthy(r);
  assert.equal(r.lap, 0);
  assert.equal(r.lapsAhead, 0);
  assert.equal(r.rel, "ahead");
  gt(r.gapM, L / 2 - 50);
});

test("a retired car is classified behind the running field in every order hook", async () => {
  await load("monza", 0.5, 50);
  const p = g.G.player;
  const ahead = g.G.cars.find((x) => !x.isPlayer && x.prog > p.prog);
  truthy(ahead);
  ahead.retired = true;
  const pos = g.apex.world({ detail: "full" }).ego.pos;
  assert.equal(g.apex.field().player.pos, pos);
  assert.equal(g.apex.timing().pos, pos);
  const fs = g.apex.fieldState();
  assert.equal(fs[fs.length - 1].retired, true);
  ahead.retired = false;
});

test("scale hooks refuse a fraction instead of saving the floor", async () => {
  await load("monza", 0.05, 50);
  const before = g.apex.uiScale().stored;
  for (const [hook, v] of [["uiScale", 1.6], ["hudScale", 1.3], ["btnScale", 0], ["uiScale", "abc"]]) {
    assert.equal(g.apex[hook](v).ok, false, hook + "(" + v + ")");
  }
  assert.equal(g.apex.uiScale().stored, before);
  for (const v of [60, "auto", false]) assert.equal(g.apex.renderScale(v).ok, false, "renderScale(" + v + ")");
  assert.equal(g.apex.renderScale(0.75).scale != null, true);
});

test("nextCorner has no time-to-corner while stationary", async () => {
  await load("monza", 0.05, 0);
  assert.equal(g.apex.world({ detail: "full" }).nextCorner.timeS, null);
});

test("a rainy night does not claim a starry sky the cloud deck hides", async () => {
  await load();
  g.apex.setTimeOfDay("night");
  g.apex.weather("dry");
  pump(2);
  const clear = g.apex.atmosphere();
  assert.match(clear.brief, /stars out/);
  g.apex.weather("rain");
  pump(2);
  const wet = g.apex.atmosphere();
  gt(wet.cloudCover, clear.cloudCover);
  if (wet.cloudCover >= 0.6) assert.doesNotMatch(wet.brief, /stars out|moon up/);
  else assert.match(wet.brief, /stars out/);
  g.apex.weather("dry");
});


// ── round 2, B8 ─────────────────────────────────────────────────────────────

test("act() in a time trial ends the flying-start run-up: the wheel is the agent's", async () => {
  try { g.apex.clearInput(); } catch (_) {}
  const before = g.G.cars;
  assert.ok(g.apex.tt("monza", "day"), "tt() starts");
  await g.settle(() => g.G.cars !== before && g.G.state === "count", 4000);
  pump(3);   // the first countdown frame arms FlyingStart (it is a per-frame update)
  truthy(g.G.flyingStart.active(), "the run-up is armed after tt()");
  const o0 = g.apex.act({ steer: 0, throttle: true }, 1 / 60, 1);
  assert.equal(g.G.flyingStart.active(), false, "act() hands the run-up back");
  const v0 = o0.speed != null ? o0.speed : g.G.player.speed;
  g.apex.act({ steer: 0, throttle: true }, 1 / 60, 30);
  truthy(g.G.player.human, "the player car is human again");
  gt(g.G.player.speed, v0, "throttle input is obeyed (speed rises)");
  // restore a plain race for the tests after this one
  g.G.timeTrial = false;
});

test("reset() ends an armed flying-start run-up", async () => {
  try { g.apex.clearInput(); } catch (_) {}
  const before = g.G.cars;
  g.apex.tt("monza", "day");
  await g.settle(() => g.G.cars !== before && g.G.state === "count", 4000);
  pump(3);
  truthy(g.G.flyingStart.active());
  g.apex.reset(0.1, 40, 0);
  assert.equal(g.G.flyingStart.active(), false);
  truthy(g.G.player.human);
  g.G.timeTrial = false;
});

// #11753: reset() set prog = s with lap 0, a lap ahead of the engine's prog = (lap-1)*total + s (the grid sits
// at lap 0 with prog < 0), so a mid-lap reset ranked the player a lap clear of the field it was placed among.
test("a mid-lap reset() keeps the engine relation prog === (lap - 1) * total + s, after a step too", async () => {
  await load("monza", 0.05, 60);
  const total = g.G.track.total;
  for (const frac of [0.37, 0.5, 0.92]) {
    truthy(g.apex.reset(frac, 30, 0.4, 42), `reset(${frac})`);
    const p = g.G.player;
    assert.equal(p.prog, (p.lap - 1) * total + p.s, `reset(${frac}): prog ${p.prog} lap ${p.lap} s ${p.s}`);
    g.apex.step(1 / 60, 30);
    assert.ok(Math.abs(p.prog - ((p.lap - 1) * total + p.s)) < 1e-6, `reset(${frac}) + 30 steps drifted off the relation`);
  }
});

// #11753 (decisions 2-3): starting on lap 1, the first crossing after a reset near the line would time the 3%
// partial lap (6.1 s lastLap/best on monza) and store its sector-3 fragment as the S3 best. reset() marks that
// lap recrossed and invalid, so it is untimed, splits nothing, and the next full lap is timed with clean splits.
test("reset() near the line: the partial first lap is untimed and splits nothing; the next full lap is timed", async () => {
  await load("monza", 0.05, 60);
  const p = g.G.player, rel = () => p.prog - ((p.lap - 1) * g.G.track.total + p.s);
  truthy(g.apex.reset(0.97, 60, 0, 42), "reset(0.97)");
  const human = p.human;
  try {
    for (let i = 0; i < 6000 && p.lap === 1; i++) g.apex.act({ steer: 0, throttle: true, brake: false }, 1 / 60, 1);
    assert.equal(p.lap, 2, "crossed the line");
    assert.ok(p.lastLap == null && !Number.isFinite(p.best), `partial lap timed: lastLap ${p.lastLap} best ${p.best}`);
    assert.deepEqual([...g.G.sectorBests].filter(Number.isFinite), [], "no sector best from the partial lap");
    assert.ok(Math.abs(rel()) < 1e-6, "relation holds after the crossing");
    p.human = false;   // the AI drives the full lap
    for (let i = 0; i < 20000 && p.lap === 2 && !p.finished; i++) g.apex.act(null, 1 / 60, 1);
    assert.equal(p.lap, 3, "completed the full lap");
    gt(p.lastLap, 60, "the full lap is timed");
    assert.equal(p.best, p.lastLap);
    const sb = [...g.G.sectorBests];
    truthy(sb.every((v) => Number.isFinite(v) && v > 20), `full sectors stored, S3 not the fragment: ${sb}`);
    assert.ok(Math.abs(sb.reduce((a, b) => a + b, 0) - p.lastLap) < 0.1, `sector bests ${sb} sum to the lap ${p.lastLap}`);
  } finally { p.human = human; }
});

// #11755 shepherd review: apex-lobby's lap log spotted a new episode by lap === 0; on lap 1 the next reset() read as a
// backward undo (recross += seen - 1), kept the old episode's laps and swallowed the new one's first crossings.
// reset() now clears the log explicitly (ApexLobby.clearLapLogs); a lap number going down stays an undo.
test("reset() after two timed laps starts an empty lap log; the next full lap is logged valid", async () => {
  try { g.apex.clearInput(); } catch (_) {}
  await g.race("monza", "day", "dry", { laps: 8 }); g.apex.go();   // 8 laps: neither episode reaches the flag
  const p = g.G.player, human = p.human, laps = () => JSON.parse(JSON.stringify(g.apex.lapHistory().laps));
  const driveTo = (lap) => {
    p.human = false;
    for (let i = 0; i < 40000 && p.lap < lap && !p.finished; i++) g.apex.act(null, 1 / 60, 1);
    p.human = human;
    assert.equal(p.lap, lap, `drove to lap ${lap}`);
  };
  try {
    truthy(g.apex.reset(0.97, 60, 0, 42)); driveTo(4);   // reset()'s partial lap, then two timed laps
    assert.equal(JSON.stringify(laps().map((l) => [l.lap, l.valid])), "[[1,false],[2,true],[3,true]]", "episode 1");
    truthy(g.apex.reset(0.95, 60, 0, 42));
    assert.deepEqual(laps().length, 0, "a reset() starts an empty lap log");
    driveTo(3);
    const second = laps();
    // lap 1 is reset()'s partial lap: logged, but invalid (it was never the game's lastLap)
    assert.equal(JSON.stringify(second.map((l) => [l.lap, l.valid])), "[[1,false],[2,true]]", `episode 2: ${JSON.stringify(second)}`);
    assert.equal(second[1].time, +p.lastLap.toFixed(3), "the full lap is the game's lastLap");
  } finally { p.human = human; }
});

test("the lap log still counts a backward undo (lap down by one) as a recross, not a new episode", async () => {
  const p = g.G.player, n0 = g.apex.lapHistory().laps.length, lap0 = p.lap;
  try {
    p.lap = lap0 - 1; g.apex.lapHistory();   // race-control's c.lap-- on a backward crossing
    p.lap = lap0;                            // the re-crossing: timed the first time, not banked again
    assert.equal(g.apex.lapHistory().laps.length, n0, "the undo kept the log and the re-crossing banked nothing");
  } finally { p.lap = lap0; }
});

test("world().ego.pos for a retired player is the same running-then-retired rank as timing()", async () => {
  await load("monza", 0.5, 50);
  g.apex.retire();   // the player
  truthy(g.G.player.retired);
  const pos = g.apex.world({ detail: "full" }).ego.pos;
  gt(pos, 0, "never P0");
  assert.equal(pos, g.apex.timing().pos);
  assert.equal(pos, g.G.cars.length, "the lone retiree is classified last");
});

test("world({since}) reports a small move of a unit-range field (frac within 0.005), not a quarter-range deadband", async () => {
  await load("monza", 0.2, 60);
  const a = g.apex.world({ detail: "drive" });
  g.apex.step(1 / 60, 120);
  const full = g.apex.world({ detail: "drive" });
  gt(Math.abs(full.ego.frac - a.ego.frac), 0.005, "the run moved frac by more than the tolerance");
  g.apex.step(1 / 60, 1);
  const d = g.apex.world({ detail: "drive", since: full.seq });
  const now = g.apex.world({ detail: "drive" });
  // reconstruct from the delta chain: base `full`, plus whatever the delta carried
  const rec = d.ego && d.ego.frac !== undefined ? d.ego.frac : full.ego.frac;
  lt(Math.abs(rec - now.ego.frac), 0.0051, "the reconstructed frac is within 0.005 of the truth");
  // and a 120-frame hop on its own surfaces frac in the delta
  const b = g.apex.world({ detail: "drive" });
  g.apex.step(1 / 60, 120);
  const d2 = g.apex.world({ detail: "drive", since: b.seq });
  truthy(d2.ego && d2.ego.frac !== undefined, "a 120-frame move of frac is carried by the delta");
});

test("obs().axFrac and physState().axFrac agree, both preferring the stored value", async () => {
  await load("monza", 0.3, 50);
  g.G.player.axFrac = 0.42; g.G.player.axEstSm = 0;
  assert.equal(g.apex.obs().axFrac, 0.42);
  assert.equal(g.apex.physState().axFrac, 0.42);
  g.G.player.axFrac = undefined;
});

test("nodeAt(NaN) and other non-numbers answer {ok:false} instead of throwing", async () => {
  await load("monza", 0.3, 50);
  for (const bad of [NaN, undefined, "abc", Infinity, null]) {
    const r = g.apex.nodeAt(bad);
    assert.equal(r && r.ok, false, "nodeAt(" + String(bad) + ")");
  }
  assert.equal(typeof g.apex.nodeAt(0.45).k, "number");
  assert.equal(typeof g.apex.nodeAt(0).k, "number");
});

/* A stepped in-session switch drops the old world (dropTrackWorld: track = null)
 * and builds the new one over many rAF frames. race() + go() in one breath (the
 * gfx-probe shape) forces state "race" over that null window, and tickBody used
 * to run update() → checkRetirements → `track.total` of null every frame: 8 such
 * frames and LoopHealth stopped the loop for good (bug hunt 3 K1/X2/X3). Own
 * handle: the browser's stepped build needs a non-VM user agent, and render()
 * needs the GLX stub to return frustum planes, neither of which the shared page
 * above should inherit. */
test("a stepped race switch under go() keeps the loop alive and step() safe while the world is null", async () => {
  const h = await createGame({ track: "monza" });
  try {
    const P = Array.from({ length: 6 }, () => [0, 0, 0, 1]);
    h.ctx.GLX.makeFrustumPlanes = () => P;
    Object.defineProperty(h.sandbox.navigator, "userAgent", { value: "Mozilla/5.0 Chrome/128.0", configurable: true });
    const A = h.apex, LH = h.ctx.LoopHealth;
    let now = h.sandbox.performance.now();
    const frame = async () => { now += 16.7; h.pumpFrame(now); h.flushTimers(true); await new Promise((r) => setImmediate(r)); };
    A.go(); A.jump(0.05, 60, 0);
    for (let i = 0; i < 5; i++) await frame();
    const f0 = LH.state().faults;
    let done = null, nullFrames = 0, stepThrew = null;
    Promise.resolve(A.race("spa")).then(() => { done = "ok"; }, (e) => { done = "rej " + e.message; });
    A.go();                                    // forces state "race" while the start is in flight
    for (let k = 0; k < 3000 && !done; k++) {
      if (!h.G.track && h.G.state === "race") {
        nullFrames++;
        if (stepThrew === null) { try { A.step(1 / 60, 1); stepThrew = false; } catch (e) { stepThrew = e.message; } }
      }
      await frame();
    }
    assert.equal(done, "ok", "the switch reaches the grid");
    gt(nullFrames, 0, "the switch really spanned frames with no world (else this test proves nothing)");
    assert.equal(stepThrew, false, "__apex.step() with no world is a no-op, not a TypeError");
    assert.equal(LH.state().faults, f0, "no frame faulted during the switch");
    assert.equal(LH.state().stopped, false);
    A.go(); A.jump(0.05, 60, 0);
    const s0 = h.G.player.s, frames0 = LH.state().frames;
    for (let i = 0; i < 60; i++) await frame();
    assert.equal(h.G.track.def.id, "spa");
    gt(h.G.player.s - s0, 10, "the loop still drives the car after the switch");
    assert.equal(LH.state().frames - frames0, 60, "every frame finished clean");
    assert.equal(LH.state().faults, f0);
  } finally { h.close(); }
});

/* go() skips the lights, and so does goRolling (a real-race jump-in). Race entry defers each rear-grid car's atlas
 * upload and shadow caster to drainDeferredCarWarm, which tickBody ran only in state "count": after a green that
 * skipped the count the pieces stayed queued and each built on its first draw, mid-lap (a 140-250 ms Car3D.build
 * when a deferred rival entered caster range). perf-idle-pipeline-churn read that as a bind group + object buffer
 * in an idle window (#5830: `[car] build haas` / `build ferrari` inside the counted stretch). The race frames
 * drain it now, a budget a frame. Own handle: it reorders the grid. */
/* The VM queues setTimeout until flushTimers(), so an async warm whose 8 ms slice runs over budget (a loaded box)
 * waits on yieldWarm's 0 ms timer forever: Node ends the file with "Promise resolution is still pending" and every
 * later test fails (#6680). Drive it the way a browser's task loop would: a macrotask turn, then the due timers. */
async function driveWarm(h, p) {
  let state = "pending", out;
  p.then((v) => { state = "ok"; out = v; }, (e) => { state = "err"; out = e; });
  for (let i = 0; i < 5000 && state === "pending"; i++) {
    await new Promise((r) => setImmediate(r));
    if (state === "pending") h.flushTimers(true);
  }
  if (state === "err") throw out;
  assert.equal(state, "ok", "the stepped warm settled");
  return out;
}
const poleGrid = (h) => { const me = h.G.cars.find((c) => c.isPlayer); let k = 2; for (const c of h.G.cars) c.gridPos = c === me ? 1 : k++; };

/* The drain gates each piece on its kind's last MEASURED cost (wall clock): a race frame skips a kind that last
 * cost more than the 4 ms budget. On a loaded runner the one piece taken below measured > 4 ms, so every race
 * frame skipped the rest and 16 stayed queued (#7977). The test owns the clock: a step per read for the two probe
 * drains, frozen at each frame's time while the frames pump, so a piece's cost is what the test says, not the box. */
test("a green that skipped the lights still drains the rear grid's deferred car warm (#5830)", async () => {
  const h = await createGame({ track: "monza" });
  const perf = h.ctx.performance;
  try {
    const cd = vm.runInContext("CarDraw.instance()", h.ctx);
    poleGrid(h);                               // pole: every rival but P2 is rear grid
    assert.equal(await driveWarm(h, cd.warmCarAssetsAsync(() => true, 8, { deferRear: true })), true, "race entry's stepped warm");
    let t = perf.now(), frozen = false;
    h.ctx.performance = { now: () => (frozen ? t : (t += 1)) };
    // `first` takes one piece whatever its cost; the 1e-9 budget stops it there
    gt(cd.drainDeferredCarWarm(1e-9, true), 0, "the warm queued rear-grid pieces for the lights (one taken here)");
    h.apex.go();
    assert.equal(h.G.state, "race", "go(): green with no countdown");
    frozen = true;
    let now = t;
    for (let i = 0; i < 10; i++) { now += 16.7; t = now; h.pumpFrame(now); }
    frozen = false;
    // a stepping clock and no `first`: every left piece is over the 1e-9 budget, so this only counts the queue
    assert.equal(cd.drainDeferredCarWarm(1e-9), 0, "race frames drained what the skipped lights owed");
  } finally { h.ctx.performance = perf; h.close(); }
});

/* #6680's pin: the loaded-box case made certain. A clock that jumps 10 ms per read puts every slice over the 8 ms
 * budget, so the warm yields before each phase; it must still resolve (it hung on the bare await). */
test("the stepped car warm resolves in the VM when every slice runs over budget (#6680)", async () => {
  const h = await createGame({ track: "monza" });
  const perf = h.ctx.performance, st = h.ctx.setTimeout;
  try {
    const cd = vm.runInContext("CarDraw.instance()", h.ctx);
    poleGrid(h);
    let t = perf.now(), zeroTimers = 0;
    h.ctx.performance = { now: () => (t += 10) };
    h.ctx.setTimeout = (fn, ms, ...a) => { if (!(+ms > 0)) zeroTimers++; return st(fn, ms, ...a); };
    assert.equal(await driveWarm(h, cd.warmCarAssetsAsync(() => true, 8, { deferRear: true })), true, "ran to the end");
    gt(zeroTimers, h.G.cars.length, "it really yielded, at least once per car (else this pins nothing)");
  } finally { h.ctx.performance = perf; h.ctx.setTimeout = st; h.close(); }
});

/* jump() under updateCarAdvance's 20 m teleport threshold (the browser's pole
 * at Monza sits 14 m behind the line, and a rAF frame has already stamped
 * _prevS before the spec's jump(0)): with _prevS left at the old s the next step
 * banked the 14 m into prog a second time and crossed the line, lap 0 → 1
 * (bug hunt 3 K2b; offtrack.spec "prog tracks s" measured |dProg − dS| = 14). */
test("a short jump() across the line is not banked twice and counts no lap", async () => {
  await load("monza", 0.05, 0);
  const L = g.G.track.total;
  g.apex.setPhysics({ drift: 0 });
  g.apex.jump((L - 14) / L, 0, 0);            // stand 14 m behind the line, like pole
  g.apex.step(1 / 60, 1);                     // one frame: _prevS = here
  g.apex.jump(0, 60, 0);                      // 14 m across the line
  const p0 = g.apex.physState();
  for (let i = 0; i < 120; i++) { g.apex.setInput({ steer: 0, throttle: true }); g.apex.step(1 / 60, 1); }
  const p1 = g.apex.physState();
  g.apex.clearInput();
  const dProg = p1.prog - p0.prog, dS = p1.s - p0.s;
  gt(dS, 50, "drove forward");
  lt(Math.abs(dProg - dS), 1e-6, `prog follows s exactly (dProg ${dProg}, dS ${dS})`);
  assert.equal(p1.lap, p0.lap, "a teleport across the line is not a lap");
});

 test("world rejects invalid horizons before changing its delta sequence", async () => {
  await load();
  const a = g.apex.world({ detail: "full" });
  for (const horizonS of [NaN, Infinity, "abc", null, 0, -1])
    assert.equal(g.apex.world({ detail: "full", horizonS }).error, "BadArgumentError");
  assert.equal(g.apex.world({ detail: "full" }).seq, a.seq + 1);
});
 test("rivals across the line keep nearby road gaps with differing standings", async () => {
  await load();
  const p = g.G.player, L = g.G.track.total, c = g.G.cars.find(c => !c.isPlayer);
  const id = c.id != null ? c.id : g.G.cars.indexOf(c);
  for (const ahead of [true, false]) {
    p.lap = ahead ? 1 : 0; c.lap = ahead ? 0 : 1;
    p.s = ahead ? L - 5 : 5; c.s = ahead ? 5 : L - 5;
    p.prog = p.lap * L + p.s; c.prog = c.lap * L + c.s;
    const r = g.apex.world({ detail: "full" }).rivals.find(r => r.id === id);
    assert.equal(r.rel, ahead ? "ahead" : "behind"); assert.equal(r.gapM, 10);
  }
});
 test("aiPlace short line teleport does not count a lap; physical crossing does", async () => {
  await load("monza", .2, 0);
  const idx = g.G.cars.findIndex(c => !c.isPlayer), c = g.G.cars[idx], L = g.G.track.total;
  g.apex.aiPlace(idx, (L - 6) / L, 0, 0); g.apex.step(1 / 60);
  const lap = c.lap;
  g.apex.aiPlace(idx, 0, 0, 0); g.apex.step(1 / 60);
  assert.equal(c.lap, lap);
  g.apex.aiPlace(idx, (L - 1) / L, 60, 0); g.apex.step(.1);
  assert.equal(c.lap, lap + 1);
});
 test("rollout restores input and world delta cache on sampling exceptions", async () => {
  await load();
  const input = { steer: .1, throttle: true }; g.G._testInput = input;
  const a = g.apex.world({ detail: "brief" });
  const sample = g.ctx.Tracks.sample;
  g.ctx.Tracks.sample = () => { throw new Error("injected sample"); };
  try { assert.throws(() => g.apex.rollout({ seconds: .1, input: { brake: true } }), /injected sample/); }
  finally { g.ctx.Tracks.sample = sample; }
  assert.equal(g.G._testInput, input);
  assert.equal(g.apex.world({ detail: "brief" }).seq, a.seq + 1);
});

// #2172: world(), obs() and physState() read ONE slip budget (AgentView.slipBudget).
// world() used to estimate it from axEstSm / LONG_GRIP alone, which ignores the
// mods.braking pedal scaling player-forces bills, so with a strong-brake kit it
// reported more of the circle spent than obs()/physState() did.
test("world(), obs() and physState() report the same slip budget under hard braking with mods.braking > 1", async () => {
  await load("monza", 0.05, 80);
  const mods = g.G.player.mods;
  g.G.player.mods = Object.assign({}, mods, { braking: 1.4 });
  try {
    g.apex.setInput({ steer: 0, throttle: false, brake: true });
    g.apex.step(1 / 60, 20);
    const grip = g.apex.world().ego.grip, o = g.apex.obs(), p = g.apex.physState();
    gt(o.axFrac, 0.3, "the car is braking hard");
    assert.equal(o.axFrac, p.axFrac);
    assert.equal(o.slipFactor, p.slipFactor);
    assert.equal(grip.longUsedPct, Math.round(o.axFrac * 100), "world().ego.grip.longUsedPct");
    assert.ok(Math.abs(grip.slipFactor - o.slipFactor) < 0.006, `world slipFactor ${grip.slipFactor} vs obs ${o.slipFactor}`);
    assert.ok(Math.abs(o.slipFactor - Math.sqrt(1 - o.axFrac * o.axFrac)) < 0.002, "slipFactor is the whole-car circle of axFrac");
    // The driven axle's circle is a different quantity and keeps its own name.
    assert.equal(p.drivenSlip, +g.G.player.slipFactor.toFixed(3));
  } finally {
    g.G.player.mods = mods;
    g.apex.clearInput();
  }
});

// #2172: with no curated `turns`, world()/trackInfo() fall back to peakFracs —
// SMOOTHED curvature peaks, a different rule from __apex.corners()' raw peaks
// (agentview.js says so at peakFracs). Pin the fallback: it runs, it yields a
// sorted list of named corners, and it is not the raw-peak list.
test("a def without turns gets the smoothed-peak corner table, not __apex.corners()' raw peaks", async () => {
  const def = g.ctx.Tracks.LIST.find((t) => t.id === "spa");
  const turns = def.turns;
  assert.ok(Array.isArray(turns) && turns.length > 0, "spa ships a curated turn list");
  def.turns = undefined;
  try {
    await load("spa", 0.05, 60);
    const ti = g.apex.trackInfo();
    const fracs = ti.corners.map((c) => c.frac);
    gt(fracs.length, 5, "the fallback found the circuit's corners");
    lt(fracs.length, turns.length + 10);
    for (let i = 1; i < fracs.length; i++) gt(fracs[i], fracs[i - 1], "sorted, one corner per peak");
    for (const f of fracs) assert.ok(f >= 0 && f < 1, `frac ${f} in [0, 1)`);
    const raw = g.apex.corners();
    assert.notDeepEqual(JSON.parse(JSON.stringify(fracs)), JSON.parse(JSON.stringify(raw)),
      "peakFracs and corners() are documented as different rules");
  } finally {
    def.turns = turns;
  }
});

// UI contract 2026-11-06 rule 8: __apex.sheetFit is SheetShape.layoutProbe behind a selector, so a spec cell and a
// shell probe read one implementation. Pin the alias and its empty answers. The VM DOM's querySelector is a stub that
// mints a fresh element (tools/lib/game-vm.cjs), so the element form carries the identity check and the selector form
// is pinned only as "routes through querySelector" — tests/specs/ui-resize.spec.js reads the real one.
test("sheetFit is SheetShape.layoutProbe behind an element, a selector or the first painted sheet", () => {
  const doc = g.sandbox.document, el = doc.getElementById("pmsettings-inner");
  truthy(el, "the settings sheet is in the shell");
  const byEl = g.apex.sheetFit(el);
  assert.deepEqual(byEl, g.sandbox.SheetShape.layoutProbe(el), "the alias adds nothing and drops nothing");
  assert.equal(byEl.id, "pmsettings-inner");
  for (const k of ["own", "painted", "host", "viewport", "inner", "body", "zoom"]) assert.ok(k in byEl, k);
  const bySel = g.apex.sheetFit("#pmsettings-inner");
  truthy(bySel && typeof bySel === "object", "a selector string is looked up, not probed as an element");
  assert.equal(g.apex.sheetFit(), null, "no argument and no painted .sheet / .fit-managed answers null");
  assert.equal(g.apex.sheetFit(0), null, "a non-element, non-string argument answers null");
});

// ── W25 rows 9 and 11 (2026-11-10): lap integrity, replayable reset, the 1/60 step, spin's sign ──

/* jump() 60 m before the line, then across it, banked the time since the last
 * crossing as a lap: a 2.97-3.57 s best. A teleport is not a driven lap, so it
 * is deleted; {keepLap:true} is the fixture opt-out. fieldLaps()/lapHistory()
 * log both crossings, the deleted one valid:false. */
test("jump() deletes the lap in progress, {keepLap:true} keeps it, and fieldLaps() logs both", async () => {
  await load("monza", 0.05, 60);
  const G = g.G, p = G.player, T = G.track.total;
  const cross = () => { const from = p.lap; for (let i = 0; i < 600 && p.lap === from; i++) g.apex.step(1 / 60, 1); assert.equal(p.lap, from + 1, "never reached the line"); };
  g.apex.setInput({ steer: 0, throttle: true });
  p.lap = Math.max(p.lap, 1);
  g.apex.jump((T - 60) / T, 70, 0);
  cross();
  assert.equal(isFinite(p.best), false, `a teleported lap set a best of ${p.best}`);
  g.apex.step(1 / 60, 30);
  g.apex.jump((T - 60) / T, 70, 0, { keepLap: true });
  cross();
  gt(p.lastLap, 0, "the opted-out lap is timed");
  g.apex.clearInput();
  const mine = g.apex.fieldLaps().find((r) => r.id === G.cars.indexOf(p));
  const tail = mine.laps.slice(-2).map((l) => l.valid);
  assert.equal(tail.join(), "false,true", JSON.stringify(mine.laps));
  assert.equal(mine.laps.at(-1).time, +p.lastLap.toFixed(3));
  assert.equal(g.apex.lapHistory().laps.slice(-2).map((l) => l.valid).join(), "false,true");
});

test("reset() without a seed replays the last seeded episode (the RNG stream is rewound)", async () => {
  await load("monza", 0.05, 0);
  const run = (seed) => {
    if (seed === undefined) g.apex.reset(0, 0, 0); else g.apex.reset(0, 0, 0, seed);
    g.apex.setInput({ steer: 0, throttle: true });
    const st = [];
    for (let k = 0; k < 3; k++) { g.apex.step(1 / 60, 60); st.push(g.G.cars.map((c) => c.prog.toFixed(4)).join(",")); }
    return st.join("|");
  };
  run(7);   // warm-up: the first episode after a load still differs (pre-existing, not this row)
  const seeded = run(7), unseeded = run(), again = run(7);
  g.apex.clearInput();
  assert.equal(again, seeded, "fixture: the same seed replays");
  assert.equal(unseeded, seeded, "reset() without a seed continued the draw stream");
});

test("step(dt) runs whole 1/60 physics steps: 1/120 x 240 and 1/30 x 60 equal 1/60 x 120", async () => {
  await load("monza", 0.05, 0);
  const prog = (dt, n) => { g.apex.reset(0, 0, 0, 7); g.apex.setInput({ steer: 0, throttle: true }); g.apex.step(dt, n); return Array.from(g.G.cars, (c) => c.prog); };
  prog(1 / 60, 120);   // warm-up episode (see the reset() test above)
  const ref = prog(1 / 60, 120), half = prog(1 / 120, 240), dbl = prog(1 / 30, 60);
  g.apex.clearInput();
  assert.deepEqual(half, ref, "a 120 Hz step is not the game physics");
  assert.deepEqual(dbl, ref);
  truthy(g.record.console.some((c) => /runs as whole 1\/60/.test(c[1])), "the quantisation warns");
});

test("spin(+deg) turns the nose LEFT (counter-clockwise from above), as its doc now says", async () => {
  await load("monza", 0.03, 40);
  g.apex.setInput({ steer: 0, throttle: false });
  g.apex.spin(15);
  g.apex.step(1 / 60, 30);
  g.apex.clearInput();
  lt(g.G.player.x, -1, `x ${g.G.player.x}: + x is right of the centreline`);
});

test("classification() orders a live field and caution({force}) flies a scripted flag", async () => {
  await load("monza", 0.05, 0);
  const c = g.apex.classification();
  assert.equal(c.final, false);
  assert.equal(c.rows.length, g.G.cars.length);
  assert.deepEqual(c.rows.map((r) => r.pos), c.rows.map((_, i) => i + 1));
  truthy(c.rows.every((r) => r.status === "running" || r.status === "retired"));
  assert.equal(g.apex.caution({ force: 2, cause: "test" }).level, 0, "the hold lands on the next tick");
  g.apex.step(1 / 60, 1);
  assert.equal(g.apex.caution().level, 2);
  g.apex.caution({ force: 0 });
  assert.equal(g.apex.caution().level, 0, "force:0 releases at once");
});

// W25 row 10: headless races never raised a flag, so the safety-car queue had no VM test.
// caution({force:3}) flies the SC by script; the AI field must close up behind it at SC pace
// and race again once force:0 hands the flag back. Measured on monza (seed 1): the largest
// gap between consecutive AI cars went 74 m -> 34 m in 75 s, top AI speed 55 -> 30 m/s, and
// back to 49 m/s within 10 s of the release.
test("caution({force:3}) queues the AI field behind the safety car and force:0 releases it", async () => {
  await load("monza", 0.05, 60);
  const ai = () => g.G.cars.filter((c) => !c.retired && !c.isPlayer && !c.human);
  const maxGap = () => {
    const p = ai().map((c) => c.prog).sort((a, b) => b - a);
    let m = 0; for (let i = 1; i < p.length; i++) m = Math.max(m, p[i - 1] - p[i]);
    return m;
  };
  const vMax = () => Math.max(...ai().map((c) => c.speed));
  g.apex.step(1 / 60, 60 * 40);
  const greenGap = maxGap(), greenV = vMax();
  g.apex.caution({ force: 3, cause: "test" });
  g.apex.step(1 / 60, 60 * 75);
  assert.equal(g.apex.caution().level, 3);
  const scGap = maxGap(), scV = vMax();
  lt(scGap, greenGap * 0.7, `queue closes: ${scGap.toFixed(0)} m vs ${greenGap.toFixed(0)} m green`);
  lt(scV, greenV * 0.7, `SC pace: ${scV.toFixed(1)} vs ${greenV.toFixed(1)} m/s green`);
  g.apex.caution({ force: 0 });
  g.apex.step(1 / 60, 60 * 10);
  assert.equal(g.apex.caution().level, 0);
  gt(vMax(), scV * 1.3, "the field races again after the release");
});

// finishRace() must end the race through G.endRace as it is AT CALL TIME: RealRace wraps
// G.endRace after boot, and a boot-time capture skipped that wrap (a script DSQ was lost).
test("finishRace() calls the current G.endRace, not a boot-time capture", async () => {
  await load("monza", 0.1, 40);
  const orig = g.G.endRace;
  let calls = 0;
  g.G.endRace = function (...a) { calls++; return orig.apply(this, a); };
  try {
    g.apex.finishRace();
    assert.equal(calls, 1);
    assert.equal(g.apex.info().state, "results");
  } finally { g.G.endRace = orig; }
});

// Live-play audit 2026-11: at the title GameAudio is the eager stub (no profiles()), and
// audio() threw a TypeError instead of the documented no_audio answer; carState()[i].best
// was Infinity before a lap, the only non-finite number any hook returned.
test("audio() at the title answers no_audio, and carState() holds only finite numbers or null", async () => {
  const fresh = await createGame({});
  try {
    const a = fresh.apex.audio();
    assert.equal(a.ok, false);
    assert.equal(a.error, "no_audio");
  } finally { fresh.close(); }
  await load("monza", 0.05, 40);
  const cs = g.apex.carState();
  assert.equal(cs[0].best, null, "no lap yet: best is null, not Infinity");
  const bad = cs.flatMap((o) => Object.entries(o)).filter(([, v]) => typeof v === "number" && !Number.isFinite(v));
  assert.equal(bad.length, 0, JSON.stringify(bad));
});

// bankingDeg reports the peak centreline roll over the corner window (#5712).
// Hugenholtz varies from 4.5° inside to 19° outside; the centreline has their mean gradient.
test("Zandvoort's progressive T3 and uniform T14 report their peak centreline bank", async () => {
  await load("zandvoort", 0.03, 60);
  const cs = g.apex.trackInfo({ what: "corners" }).corners;
  const at = (t) => cs.find((c) => c.turn === t);
  assert.equal(at("T3").bankingDeg, 11.9);
  assert.equal(at("T14").bankingDeg, -18);
});

// The VM twin has no dynamic-import loader, so Rapier never loads and every
// debris hazard reads 0; debris() names that instead of a bare `ready:false`.
test("debris() says the VM cannot load the physics world", async () => {
  await load("monza", 0.05, 60);
  g.apex.debris(true);
  let st = g.apex.debris();
  for (let i = 0; i < 200 && st.loadState === 1; i++) { await new Promise((r) => setImmediate(r)); st = g.apex.debris(); }
  assert.equal(st.loadState, -1);
  assert.equal(st.vmUnsupported, true);
  assert.equal(st.active, false);
});

// Feel and pit loss were on G and never on __apex (#5712).
test("world full carries feel; pit() carries the lane loss", async () => {
  await load("monza", 0.05, 60);
  const feel = g.apex.world({ detail: "full" }).feel;
  assert.deepEqual(Object.keys(feel), ["shake", "hitStop", "camRoll"]);
  assert.equal(feel.shake, 0);
  assert.equal(feel.hitStop, 0);
  const pit = g.apex.pit();
  // Monza's lane at racing speed (the real figure is ~22-24 s).
  assert.equal(pit.lossS, 31.81);   // 23.01 before the box brake, launch and fading climb were priced (#14895 R1)
});

test("race() leaves a career in the saved free-play seat on the requested circuit", async () => {
  const game = await createGame({ storage: { trackId: "monza" }, carMeshes: false });
  try {
    const { apex, G } = game;
    const teams = game.sandbox.Teams.LIST;
    G.store.set("team", teams.findIndex(t => t.id === "mclaren"));
    G.store.set("driver", 0);
    apex.career({ teamId: "haas", seat: 1, seed: 7 });
    assert.equal(teams[G.teamIdx].id, "haas");
    assert.equal(G.driverIdx, 1);
    assert.equal(apex.race("unknown-circuit"), false);
    assert.equal(G.flow, "career");

    await game.race("bahrain");
    assert.equal(G.flow, "gp");
    assert.equal(G.track.def.id, "bahrain");
    assert.equal(G.player.team.id, "mclaren");
    assert.equal(G.driverIdx, 0);
    assert.equal(apex.career().team, "haas");
    assert.equal(apex.career().seat, 1);
  } finally { game.close(); }
});

test("tt() leaves a career in the saved free-play seat on the requested circuit (#16220)", async () => {
  const game = await createGame({ storage: { trackId: "monza" }, carMeshes: false });
  try {
    const { apex, G } = game;
    const teams = game.sandbox.Teams.LIST;
    G.store.set("team", teams.findIndex(t => t.id === "mclaren"));
    G.store.set("driver", 0);
    apex.career({ teamId: "haas", seat: 1, seed: 7 });
    assert.equal(teams[G.teamIdx].id, "haas");
    await apex.tt("bahrain");
    assert.equal(G.flow, "gp");
    assert.equal(G.timeTrial, true);
    assert.equal(G.track.def.id, "bahrain");
    assert.equal(teams[G.teamIdx].id, "mclaren", "the free-play team, not the career's");
    assert.equal(G.driverIdx, 0);
  } finally { game.close(); }
});

test("tyres({level}) after gridUp plans every car, so a finisher is not DSQ'd (#6611 RW2)", async () => {
  await load();
  g.apex.tyres({ level: "off" });
  g.G.cars.forEach((c) => { c.pitPlan = null; });   // a grid built while wear was off
  g.apex.tyres({ level: "real" });
  const bare = g.G.cars.filter((c) => !c.pitPlan);
  assert.equal(bare.length, 0, `${bare.length} car(s) have no pit plan after tyres({level})`);
});

// #7512 row 25: a named policy done on its first tick runs zero ticks. The ±Infinity
// speed seeds used to come back as a success with min/max of ±Infinity (null in JSON).
test("rollout with a named policy done on tick 0 reports ran 0 and no Infinity", async () => {
  await load();
  const had = Object.prototype.hasOwnProperty.call(g.sandbox, "SoakRun");
  const prev = g.sandbox.SoakRun;
  g.sandbox.SoakRun = { POLICY_NAMES: ["stub"],
    policy: () => ({ name: "stub", step: () => null, done: () => "at-goal", release() {} }) };
  try {
    const r = g.apex.rollout({ seconds: 1, policy: "stub" });
    assert.notEqual(r.ok, false, JSON.stringify(r));
    assert.equal(r.ran.ticks, 0);
    assert.equal(r.ran.stoppedEarly.reason, "policy:at-goal");
    assert.equal(r.speedKph.min, null);
    assert.equal(r.speedKph.max, null);
    assert.equal(r.speedKph.mean, null);
    assert.equal(r.minClearanceM, null);
    assert.match(r.why, /no physics tick ran/);
    const walk = (v) => { if (typeof v === "number") assert.ok(Number.isFinite(v), `non-finite ${v}`);
      else if (v && typeof v === "object") Object.values(v).forEach(walk); };
    walk(r);
  } finally { if (had) g.sandbox.SoakRun = prev; else delete g.sandbox.SoakRun; }
  const normal = g.apex.rollout({ seconds: 1, input: { steer: 0, throttle: true } });
  gt(normal.ran.ticks, 0);
  assert.equal(normal.why, undefined);
  assert.equal(typeof normal.speedKph.min, "number");
  assert.equal(typeof normal.minClearanceM, "number");
});

// #7512 row 24: a window of a full lap wrapped to s0 == s1 and matched one point.
test("query with a full-lap window matches the same props as no window", async () => {
  await load();
  const total = g.G.track.total;
  const all = g.apex.query({ limit: 1 }).matched;
  gt(all, 0);
  assert.equal(g.apex.query({ fromS: 0, toS: total, limit: 1 }).matched, all);
  assert.equal(g.apex.query({ fromS: 100, toS: 100 + 2 * total, limit: 1 }).matched, all);
  const part = g.apex.query({ fromS: 0, toS: 300, limit: 1 }).matched;
  lt(part, all);
  const wrapped = g.apex.query({ fromS: total - 200, toS: 200, limit: 1 }).matched;   // fromS > toS: still a window
  gt(wrapped, 0); lt(wrapped, all);
});

// #7512 row 27: "use strict" is a directive only as the IIFE's first statement.
test("agentview.js opens its IIFE with the use-strict directive", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../../js/agent/agentview.js", import.meta.url), "utf8");
  assert.match(src, /const AgentView = \(function \(\) \{\s*"use strict";/);
  assert.equal(src.split('"use strict"').length - 1, 1);
});

// ── #10624: one side label across hooks, and a free camera's road ───────────

test("a side-0 span reads the same side in render circuit and describe (#10624 row 6)", async () => {
  await load();
  const spans = g.G.track.props.spans;
  spans.push({ kind: "probeWall", side: 0, s0: 0.31, s1: 0.32, h: 1 });
  try {
    const w = g.apex.render({ what: "circuit" });
    const i = w.spans.findIndex((s) => s.kind === "probeWall");
    assert.ok(i >= 0, "the injected span is listed");
    const d = g.apex.describe("span:" + i);
    assert.equal(d.kind, "probeWall");
    assert.equal(w.spans[i].side, "across");
    assert.equal(w.spans[i].side, d.side);
  } finally { spans.pop(); }
});

test("objects[i].side matches describe(prop:i).side for a landform (#10624 row 9)", async () => {
  await load();
  const list = g.G.track.props.list;
  const i = list.findIndex((p) => ["ridge", "peak", "mountain"].includes(p.kind) && p.side == null);
  assert.ok(i >= 0, "monza records a landform with no side");
  const w = g.apex.render({ what: "circuit", detail: "full", offset: i, limit: 1 });
  const d = g.apex.describe("prop:" + i);
  assert.equal(w.objects[0].kind, d.kind);
  assert.notEqual(d.side, "off-course");
  assert.equal(w.objects[0].side, d.side);
});

test("a free camera 1 km up-lap still sees road in render view (#10624 row 7)", async () => {
  await load();
  const s = (g.G.player.s + 1000) / g.G.track.total % 1;
  g.apex.view({ s, side: 1, dist: 14, height: 9, look: "in" });
  try {
    truthy(g.G.dbgCam, "view() set the free camera");
    pump(3);   // the live view reads the frame drawn from the free camera
    truthy(g.G.dbgCam, "the free camera survived the frames");
    const f = g.apex.render({ what: "view", cols: 48, rows: 16 });
    gt(f.coveragePct.road || 0, 0);
  } finally { g.apex.view("chase"); }
});
