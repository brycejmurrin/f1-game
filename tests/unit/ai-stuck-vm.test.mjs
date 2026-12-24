/* ai-stuck-vm.test.mjs — the AI-behind-a-stopped-player weld, in the Node VM
 * (tools/lib/game-vm.cjs). Not a twin of any browser spec: this is a NEW
 * behavioural gate, so twinned-specs does not count it.
 *
 * THE DEFECT, measured on monza before the fix: park the player on the racing
 * line, drop an AI three metres behind it, and fifteen seconds later the pair
 * are exactly where they started — dProg pinned at -4.75 m (the collision
 * slop), AI speed 0.00, contactT re-armed at 0.22 on BOTH cars every frame.
 *
 * Three mechanisms locked together, and each is asserted below:
 *   - the queue cap `blocker.speed + clamp(gap - follow, -6, 8)` goes NEGATIVE
 *     behind a stopped car inside the follow distance, so the AI was commanded
 *     to a dead stop;
 *   - latFac scales with speed, so a stopped car has ZERO lateral authority and
 *     the dig-out pull it computed could never move it;
 *   - contactT gated the AI rescue outright, so the one state most in need of
 *     a rescue was the one state that could never get one.
 *
 * Measured while writing these: a pair held at the slop distance is in genuine,
 * repeating micro-contact — the resolver corrects a real penetration every
 * frame and _colSepPair puts them back — so contactT staying armed there is
 * CORRECT, not the latch it looks like. The `corr > CORR_EPS` guard in
 * _colResolvePair is for the other case, a correction of numerical dust, and it
 * is asserted structurally below rather than through a scenario that does not
 * reach it.
 *
 * Run: node --test tests/unit/ai-stuck-vm.test.mjs   (~10 s, one boot)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

let g = null;
before(async () => { g = await createGame({ track: "monza" }); });
after(() => { if (g) g.close(); });

// Park the player mid-track and drop one AI `behind` metres back, then hold the
// player still while the AI is left to deal with it. Returns a per-second trace.
async function stalemate(behind, seconds) {
  const A = g.apex;
  await g.race("monza");
  A.jump(0.1, 40, 0);
  A.headless(true);
  A.reset(0.3, 0, 0);
  const idx = A.rival(behind, 0).rival;
  const trace = [];
  for (let i = 0; i < seconds * 60; i++) {
    A.act({ steer: 0, throttle: false, brake: true }, 1 / 60, 1);
    if (i % 30 === 0) {
      const cars = A.cars();
      const p = cars.find((c) => c.p);
      const ai = cars[idx];
      trace.push({ t: i / 60, dProg: ai.prog - p.prog, dx: ai.x - p.x, aiSpd: ai.speed, aiCt: ai.ct, pCt: p.ct });
    }
  }
  A.headless(false);
  return trace;
}

test("an AI that catches a stopped player gets past it", async () => {
  const trace = await stalemate(-3, 15);
  const end = trace[trace.length - 1];
  // Measured before the fix: dProg never left -4.75 in fifteen seconds.
  assert.ok(end.dProg > 20,
    `AI still welded to the player: dProg ${end.dProg.toFixed(2)} m after 15 s`);
  assert.ok(end.aiSpd > 15,
    `AI never got going: ${end.aiSpd.toFixed(2)} m/s after 15 s`);
});

test("the AI is moving, and moving sideways, well before it is clear", async () => {
  const trace = await stalemate(-3, 15);
  // The queue floor: within five seconds it is no longer stopped. Absolute
  // speeds here are the harness's own PACE 1 — the floor itself is pace-scaled.
  const atFive = trace.find((r) => r.t >= 5);
  assert.ok(atFive.aiSpd > 1,
    `queue cap still commands a standstill at t=5: ${atFive.aiSpd.toFixed(2)} m/s`);
  // The lateral floor: it has shuffled off the player's line, which a car with
  // latFac = 0 could not do however hard the dig-out pulled. Sampled as "by
  // t=5", not "at t=5": since the pass latch landed it is clear and back on
  // the racing line before the fifth second (measured: |dx| 2.7 m at t=4.3,
  // dProg +8 m at t=5), so the escape is earlier, not absent.
  const escaped = trace.filter((r) => r.t <= 5).map((r) => Math.abs(r.dx));
  assert.ok(Math.max(...escaped) > 1,
    `no lateral escape by t=5: max |dx| ${Math.max(...escaped).toFixed(2)} m`);
});

test("contactT is armed while welded and clears once the cars are apart", async () => {
  const trace = await stalemate(-3, 15);
  // Anti-vacuity first: the scenario really does make contact.
  assert.ok(trace.some((r) => r.pCt > 0), "the setup never made contact at all");
  const end = trace[trace.length - 1];
  assert.equal(end.aiCt, 0, `AI contactT still armed with the cars apart: ${end.aiCt}`);
  assert.equal(end.pCt, 0, `player contactT still armed with the cars apart: ${end.pCt}`);
});

// #14113: a car stopped towards the road edge, a rival closing at 35 m/s already 1.05 m to its OUTSIDE.
// The rival committed to that side though the road edge left it under a car's width there. Measured
// before the fix: contact at ~3.2 s in three of these four (monza -5 passed).
// `hold` pins the player at 0 m/s; otherwise the held brake reverses it at up to 5 m/s, as in play.
async function closeOnStopped(track, px, dx, { back = 55, v = 35, hold = false, launchOn = false } = {}) {
  const A = g.apex;
  await g.race(track);
  A.seed(1);
  A.headless(true);
  A.reset(0.3, v, px);
  const idx = A.rival(-back, dx).rival;
  A.jump(0.3, 0, px);
  g.G.cars.find((c) => c.human).launchOn = launchOn;
  let contactAt = null, ahead = -Infinity;
  for (let i = 0; i < 8 * 60; i++) {
    if (hold) A.jump(0.3, 0, px);
    A.act({ steer: 0, throttle: false, brake: !hold }, 1 / 60, 1);
    const cars = A.cars(), p = cars.find((c) => c.p), ai = cars[idx];
    if (contactAt == null && (ai.ct > 0 || p.ct > 0)) contactAt = i / 60;
    ahead = ai.prog - p.prog;
  }
  A.headless(false);
  return { contactAt, ahead };
}

for (const track of ["monza", "spa"]) for (const side of [1, -1]) {
  test(`#14113: at ${track} an AI passes a car stopped at x ${5 * side} on the side with room`, async () => {
    const r = await closeOnStopped(track, 5 * side, 1.05 * side);
    assert.equal(r.contactAt, null, `contact at ${r.contactAt} s`);
    assert.ok(r.ahead > 20, `only ${r.ahead.toFixed(1)} m ahead after 8 s`);
  });
}

// #14341: the passing AI lost the hazard half way (the player reversed over 3.6 m/s, or it was 2.2 m aside,
// outside the blocker box) and turned back into the player. Before the fix: contact at 1.6-3.2 s in 11 of these 20.
for (const hold of [false, true]) {
  test(`#14341: an AI passes a player ${hold ? "held at 0 m/s" : "reversing on the brake"} without a touch`, async () => {
    for (const [track, px, dxs] of [["spa", 0, [1.05, -1.05, 0.95, -0.95]], ["monza", 0, [1.05, -1.05]],
      ["monza", 3.5, [1.05, -1.05]], ["monza", 4.5, [1.05, -1.05]]]) for (const dx of dxs) {
      const r = await closeOnStopped(track, px, dx, { hold }), at = `${track} px ${px} dx ${dx}`;
      assert.equal(r.contactAt, null, `${at}: contact at ${r.contactAt} s`);
      assert.ok(r.ahead > 20, `${at}: only ${r.ahead.toFixed(1)} m ahead after 8 s`);
    }
  });
}

test("#14341: a reversing friend is a hazard too, though a re-roled grid slot keeps launchOn", async () => {
  // netplay's setCarRole makes an AI slot human after gridUp set launchOn, and nothing clears it on a remote car.
  const r = await closeOnStopped("monza", 3.5, 1.05, { launchOn: true });
  assert.equal(r.contactAt, null, `contact at ${r.contactAt} s`);
});

test("#14341: the side is judged on the road at the stopped car, not only at the AI", async () => {
  // Monza narrows here: from 74-88 m back the +x side fits by the AI's own half-width, not by the player's.
  for (const v of [40, 55]) for (const back of [74, 81, 88]) {
    const r = await closeOnStopped("monza", 4, 1.05, { back, v });
    assert.equal(r.contactAt, null, `${back} m back at ${v} m/s: contact at ${r.contactAt} s`);
  }
});

test("#14341: an AI already close on the tight side squeezes by instead of crossing the stopped car", async () => {
  for (const [back, v] of [[16, 12], [20, 12], [20, 25], [25, 40], [35, 47], [41, 55]]) for (const side of [1, -1]) {
    const r = await closeOnStopped("spa", 5 * side, 1.05 * side, { back, v });
    assert.equal(r.contactAt, null, `side ${side}, ${back} m back at ${v} m/s: contact at ${r.contactAt} s`);
  }
});

test("a correction of numerical dust does not count as contact", async () => {
  // `corr > 0` reads like "did this frame separate them" and is not: at the
  // slop distance the penetration is `LCAR - |dProg|`, so corr lands at ~3e-16
  // — positive, so the guard passes, while nothing moves. The pre-existing
  // speed scrub used that gate, and its own comment says it exists to stop
  // "perpetual zero-corr side contact draining speed without separating the
  // cars" — which the dust defeated. Both scrub and flag now compare against a
  // real distance. Structural because the scenario above cannot reach it: a
  // pair held at the slop distance is in genuine repeating micro-contact.
  const src = readFileSync(new URL("../../js/physics/collide.js", import.meta.url), "utf8");
  const eps = src.match(/^\s*const CORR_EPS = ([\d.e-]+);/m);
  assert.ok(eps, "CORR_EPS is gone from js/physics/collide.js");
  assert.ok(Number(eps[1]) > 0, `CORR_EPS must be a real distance, got ${eps[1]}`);
  assert.ok(Number(eps[1]) < 0.01, `CORR_EPS must stay under a centimetre, got ${eps[1]}`);
  // Every arm of contactT in the resolver sits behind that comparison. The
  // rear-end arm flags both cars; the side arm flags both ONLY with a human in
  // the pair (the human's flag gates their rescue, the AI's makes it compliant)
  // and otherwise exactly the yielder (AiDrive.sideYieldsA, with the next corner — ONE kTurn for the pair, AiDrive.cornerK of both, so bucket order cannot pick the yielder, audit4 F10 — owning a level pair), which is also the
  // only car scrubbed — so an AI pair never mirrors each other into a standoff.
  const body = src.slice(src.indexOf("function _colResolvePair"), src.indexOf("function _colSepPair"));
  const both = body.match(/contactT = b\.contactT = 0\.22/g) || [];
  assert.equal(both.length, 1, `expected the human-pair both-car side arm, found ${both.length}`);
  // The rear-end arm flags both cars too, except a net-owned one: its flag is its owner's (#2164).
  assert.ok(body.includes("if (corr > CORR_EPS) { if (!netPlay.owns(a)) a.contactT = 0.22; if (!netPlay.owns(b)) b.contactT = 0.22; }"),
    "the rear-end arm lost its CORR_EPS gate or its net-ownership guard");
  assert.ok(body.includes("if (a.human || b.human) a.contactT = b.contactT = 0.22;"), "the side branch lost its human-pair arm");
  // A STATIC yielder (iA/iB 0: a parked retirement, a net-owned rival) hands the yield to the moving car (#6743 P5).
  for (const line of ["let yA = AiDrive.sideYieldsA(dProg, a.x, b.x, a.human || b.human ? 0 : AiDrive.cornerK(a.kTurn, b.kTurn));",
    "if (yA ? !iA && iB : !iB && iA) yA = !yA;",
    "if (yA) { if (last) a.speed = scrub(a.speed, rubScrub); a.contactT = 0.22; }",
    "else { if (last) b.speed = scrub(b.speed, rubScrub); b.contactT = 0.22; }"])
    assert.ok(body.includes(line), `the side branch no longer scrubs (once a frame) and flags exactly the yielder: missing \`${line}\``);
  // scrub() takes MAGNITUDE (a human reversing keeps its sign); for a car rolling forwards it is the old floor.
  assert.ok(src.includes("function scrub(v, d) { return v > 0 ? Math.max(0, v - d) : Math.min(0, v + d); }"), "scrub() lost its magnitude form");
  for (const guard of ["if (corr > CORR_EPS) {", "if (corr > CORR_EPS) { if (!netPlay.owns(a)) a.contactT"])
    assert.ok(body.includes(guard), `_colResolvePair lost its guard: ${guard}`);
});
