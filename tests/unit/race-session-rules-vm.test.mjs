/* race-session-rules-vm.test.mjs — #10303 race-session rules, driven through the REAL game in the
 * Node VM (tools/lib/game-vm.cjs):
 *   R3: a PRACTICE session prices no track-limits seconds (every other penalty source exempts it);
 *       the same strikes in a race still charge +5 s.
 *   L1: the FINAL LAP banner follows the LEADER onto the last lap, once, not the player's own lap
 *       count: a lapped player saw it a lap late, or never.
 *   Q2: a track-limits cut on the quali RUN-UP (lap 0, untimed) latches no NO TIME: the latch
 *       used to survive to the flying lap and delete it (QualiModel unit: quali-persist.test.mjs).
 *
 * Run: node --test tests/unit/race-session-rules-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

async function race() {
  const g = await createGame({ track: "monza" });
  g.G.daily.stop();
  g.G.raceWeather = "dry";
  await g.G.startRace();
  g.apex.go();
  g.apex.headless(true);
  return g;
}

// Put the player on the grass at half distance and step until game.js's own 1.2 s detector
// counts a cut, then rejoin and let the -2 s grace clear so the next trip counts again.
function strike(g) {
  const p = g.G.player;
  const before = p.cuts | 0;
  g.apex.jump(0.5, 60, 40, { keepLap: true });
  for (let i = 0; i < 200 && (p.cuts | 0) === before; i++) g.apex.step(1 / 60, 1);
  assert.ok((p.cuts | 0) > before, "the engine never counted a cut — this test is measuring nothing");
  g.apex.jump(0.5, 60, 0, { keepLap: true });
  for (let i = 0; i < 180 && p.offT < 0; i++) g.apex.step(1 / 60, 1);
}

async function strikePenalties(practice) {
  const g = await race();
  try {
    if (practice) g.G.practice = true;
    assert.equal(g.G.practice, practice, "the fixture must be in the session it names");
    const p = g.G.player;
    p.penalty = 0; p.cutWarn = 0;
    for (let n = 0; n < 4; n++) strike(g);
    return p.penalty;
  } finally { g.close(); }
}

test("a cut on the quali run-up lap deletes nothing; the flying lap stays timed (#10303 Q2)", async () => {
  const g = await createGame({ track: "monza" });
  try {
    g.G.daily.stop(); g.G.raceWeather = "dry";
    g.G.session = "quali";
    await g.G.startRace(); g.apex.go(); g.apex.headless(true);
    const p = g.G.player;
    assert.equal(p.lap, 0, "the quali car starts on its untimed run-up");
    strike(g);
    assert.equal(p.qualiCut, false, "a run-up cut must not mark the session NO TIME");
  } finally { g.close(); }
});

test("practice prices no track-limits seconds; the same four strikes in a race charge +5 s (#10303 R3)", async () => {
  assert.equal(await strikePenalties(true), 0, "a practice session has no classification to price");
  assert.equal(await strikePenalties(false), 5, "the race ladder is unchanged: the 4th strike is +5 s");
});

test("FINAL LAP shows when the LEADER starts the last lap, once, with the player a lap down (#10303 L1)", async () => {
  const g = await race();
  try {
    const { G } = g;
    // The banner's own text node: read after each crossing, cleared between them so a second
    // FINAL LAP cannot hide behind the first one's 1.6 s hold.
    const text = g.sandbox.document.getElementById("announce-text");
    // With team radio on, the engineer owns the last-lap call and the plain card stands down;
    // radio OFF is the case the issue names ("nothing else announces it").
    G.raceRadio.setChat("off");
    assert.equal(G.raceRadio.callsLastLap(), false, "radio must not own the call in this fixture");
    const target = G.lapsTarget;
    assert.ok(target > 1, "a multi-lap race");
    const p = G.player;
    const idx = G.cars.findIndex((c) => !c.human);
    const leader = G.cars[idx];
    // The player is a lap down and parked mid-lap; the leader is just short of the line.
    g.apex.jump(0.5, 0, 0, { keepLap: true });
    p.lap = target - 2;
    leader.lap = target - 1;
    g.apex.aiPlace(idx, 0.985, 60, 0);
    leader.lap = target - 1;
    for (let i = 0; i < 600 && leader.lap < target; i++) g.apex.step(1 / 60, 1);
    assert.equal(leader.lap, target, "the leader never reached the line — the fixture moved");
    assert.equal(p.lap, target - 2, "the player is still a lap down");
    assert.equal(text.textContent, "FINAL LAP", "the leader's crossing onto the last lap shows the banner");
    text.textContent = "";

    // The lapped player then starts THEIR last-lap-number lap: no second banner.
    g.apex.jump((G.track.total - 8) / G.track.total, 60, 0, { keepLap: true });
    p.lap = target - 1;
    for (let i = 0; i < 600 && p.lap < target; i++) g.apex.step(1 / 60, 1);
    assert.equal(p.lap, target, "the player never reached the line — the fixture moved");
    assert.notEqual(text.textContent, "FINAL LAP", "FINAL LAP shows once per race, not again for a lapped car");

    // A lap rewrite (reverse-and-recross, red-flag restart) puts the leader back short of the
    // line on lapsTarget - 1: crossing again must not call it twice.
    p.lap = target - 2;   // nobody else on the last lap: only the once-latch can stop it
    g.apex.aiPlace(idx, 0.985, 60, 0);
    leader.lap = target - 1;
    for (let i = 0; i < 600 && leader.lap < target; i++) g.apex.step(1 / 60, 1);
    assert.equal(leader.lap, target, "the leader never re-crossed — the fixture moved");
    assert.notEqual(text.textContent, "FINAL LAP", "a re-crossing onto the last lap does not show it again");
  } finally { g.close(); }
});
