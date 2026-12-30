/* game-state-audit-vm.test.mjs — the 2026-11-09 audit's simulation-state
 * fixes (W2) in the real js/game.js, booted headless. Via tools/lib/game-vm.cjs:
 *
 *   #1 G.teamIdx re-clamps driverIdx: a LEGENDS pick ≥ 2, then a two-seat team
 *      through a share code / settings import (they set G.teamIdx only), put
 *      the player in no car — the race started with player === null.
 *   #2 the drying line does not vanish on the tick a weather arc settles: grip
 *      under a car on the groove stepped 8.7 % in 1/60 s (Monza 0.898 → 0.820).
 *   #4 BOOST pressed on a flat battery does not latch ON (it fired by itself
 *      once regen refilled the battery).
 *   #6 aquaplaning reads the same surface as grip: wetnessAt(c.s, c.x) (a
 *      source pin: TyreModel is frozen, the read cannot be intercepted).
 *   #10 a tyre-wear level changed after boot survives quit-to-menu (MenuQuitTail
 *      was handed the boot-time value, so every quit reset tyres to it).
 * (#5, the lap-0 quali rescue, is in mechanics-race-vm.test.mjs beside the
 * rescue rules it amends.)
 * Run: node --test tests/unit/game-state-audit-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { gameSource } from "../helpers/game-source.mjs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

let g = null;
before(async () => { g = await createGame({ storage: { trackId: "monza" } }); });
after(() => { if (g) g.close(); });

async function drive() {
  g.G.driverIdx = 0; g.G.teamIdx = 0;   // a valid seat whatever #1 left behind
  await g.race("monza");
  g.apex.headless(true); g.apex.go(); g.apex.jump(0.3, 0, 0);
  return g.G.player;
}

test("#1 a LEGENDS seat ≥ 2, then a two-seat team set through G.teamIdx: the race still has a player", async () => {
  const T = g.sandbox.Teams.LIST;
  const legends = T.findIndex((t) => t.legends), two = T.findIndex((t) => !t.legends && !t.custom && t.drivers.length === 2);
  assert.ok(legends >= 0 && T[legends].drivers.length > 2 && two >= 0, "the fixture needs a LEGENDS team and a two-seat team");
  g.G.teamIdx = legends; g.G.driverIdx = 3;
  g.G.teamIdx = two;   // what ShareCode.apply's selectTeam does (js/ui/share-code.js, title-flow.js, settings-export.js)
  assert.ok(g.G.driverIdx >= 0 && g.G.driverIdx < 2, `driverIdx ${g.G.driverIdx} is not a seat of a two-seat team`);
  await g.race("monza");
  assert.ok(g.G.player, "the race started with no player car");
  assert.equal(g.G.player.team.id, T[two].id);
  // A seat that IS valid survives the switch: the clamp only clamps.
  g.G.driverIdx = 1; g.G.teamIdx = two;
  assert.equal(g.G.driverIdx, 1);
});

// `slick`: pin the garage slick as a set that does NOT follow the weather (the
// line's grip advantage is a slick's). Off: the shipped wear-off player, whose
// set follows the weather (#5253) — it must not step either: a tyre change
// at the lap mean's 0.25 switch once cost 2.8 % in one step on a drier line.
async function dryingLine(slick) {
  const p = await drive(), G = g.G;
  if (slick) { p.wxFollow = false; p.tread = 0; }
  assert.equal(slick || p.wxFollow, true, "the fixture runs wear off, so the player's set follows the weather");
  // Rain easing to damp: the line exists only while the road dries (#15545), and at 0.5 there is water left to shave.
  assert.ok(g.apex.weatherArc("rain", "wet", 20), "the arc must arm");
  const arc = G.weatherArc;
  arc.t = arc.dur + 4 * arc.tauD;   // seek (a written t re-bases the clock): the road settles about 0.6 lags later
  const gripAt = (x) => { const x0 = p.x; p.x = x; const v = G.gripMult(p); p.x = x0; return v; };
  const groove = () => { let bx = 0, bv = -1; for (let x = -5; x <= 5; x += 0.25) { const v = gripAt(x); if (v > bv) { bv = v; bx = x; } } return bx; };
  let prev = null, worst = 0, endedAt = -1, onLine = null;
  for (let n = 0; n < 60 * 90; n++) {
    p.speed = 0; g.step(1);
    const gx = groove(), v = gripAt(gx);
    if (prev != null) worst = Math.max(worst, Math.abs(v - prev) / prev);
    prev = v;
    if (!G.weatherArc && endedAt < 0) { endedAt = n; onLine = v; }
    if (endedAt >= 0 && n > endedAt + 6 * 60) break;
  }
  assert.ok(endedAt > 0, "the arc never settled");
  assert.ok(worst < 0.01, `grip on the line stepped ${(worst * 100).toFixed(2)} % in one step`);
  return { onLine, prev, gripAt };
}

test("#2 grip on the drying line fades when a weather arc settles, it does not step", async () => {
  const { onLine, prev, gripAt } = await dryingLine(true);
  assert.ok(onLine > prev + 0.05, `the groove gave no grip at the arc's end (${onLine} vs settled ${prev}) — nothing to fade`);
  const flat = gripAt(0), off = gripAt(4.5);
  assert.ok(Math.abs(flat - off) < 1e-12, "6 s after the arc a static weather is one even wetness again");
});

test("#2b a wear-off set that follows the weather (#5253) changes tyre without a grip step", async () => {
  await dryingLine(false);
});

test("#4 BOOST pressed on a flat battery does not latch on", async () => {
  const p = await drive();
  const I = g.sandbox.Input, orig = I.consumeBoostToggle;
  let press = false;
  I.consumeBoostToggle = () => { const v = press; press = false; return v; };
  try {
    p.energy = 0; p.boostOn = false;
    press = true; g.step(1);
    assert.equal(p.boostOn, false, "a press with nothing in the battery latched BOOST on");
    p.energy = 0.5;
    g.step(30);
    assert.equal(p.boostOn, false, "BOOST engaged by itself once the battery had charge");
    press = true; g.step(1);
    assert.equal(p.boostOn, true, "a press with charge still turns BOOST on");
  } finally { I.consumeBoostToggle = orig; p.boostOn = false; }
});

// TyreModel is frozen, so the read cannot be intercepted in the VM: pin the source.
// Every per-car surface read in game.js passes the car's x (the drying line is lateral).
test("#6 aquaplaning reads the surface under the car at its x, as grip does", () => {
  const src = gameSource();
  const calls = [...src.matchAll(/wxArc\.wetnessAt\(([^()]*)\)/g)].map((m) => m[1].replace(/\s+/g, ""));
  assert.equal(calls.length, 1, `found ${calls.length} wetnessAt reads: carWet(c) is the one car-local sample (#7068)`);
  assert.deepEqual([...new Set(calls)], ["c.s,c.x"], "a per-car wetnessAt read without the car's x: " + calls.join(" | "));
  // One car-local sample, carWet(c) (#7068), feeds grip, aquaplaning, spray and the squeal (its body: wet-grip-ladder). Tread: the lap mean.
  assert.match(src, /surfaceWet = carWet\(c\)/);
  assert.match(src, /TyreModel\.aquaInto\(c, [^;]+, surfaceWet, meanWet\)/);   // depth: surface; tread: the mean (#6611 RW6)
  assert.match(src, /const gmC = aq\.grip\b/);   // brake and axle grip use the combined weather/aquaplaning result
});

test("#10 a tyre-wear level changed after boot survives a quit to the menu", async () => {
  const G = g.G, boot = G.raceTyreWear, other = boot === "light" ? "real" : "light";
  try {
    G.raceTyreWear = other;
    await drive();
    G.quitToMenu();
    assert.equal(G.tyres.setLevel(), other, `quit reset the tyre level to the boot value ${boot}`);
  } finally { G.raceTyreWear = boot; }
});

// The code survey's two flow items (W2 follow-up). Neither is observable in the
// VM — audio is silent there and gfx has no warm to await — so pin the source.
test("survey: update() returns after a natural-flag endRace (no engine / brake-cue / rival audio over the results)", async () => {
  // Behavioural: sound on, the player retired so the race flags naturally (RaceControl.finishDelay →
  // G.endRace), stepped one tick at a time; no engine parameter may be set after endRace() in that tick.
  // Red without the `return` (one setEngine after the flag).
  const p = await drive(), G = g.G, A = g.apex, GA = g.sandbox.GameAudio;
  A.step(1, 1); A.retire(G.cars.indexOf(p), "test");
  const origSet = GA.setEngine, origEnd = G.endRace;
  let ended = false, calls = 0, after = 0;
  GA.setEngine = function () { calls++; if (ended) after++; return origSet.apply(this, arguments); };
  G["endRace"] = function () { ended = true; return origEnd.apply(this, arguments); };
  G.soundOn = true;
  try {
    for (let t = 0; t < 600 * 60 && G.state === "race"; t++) A.step(1 / 60, 1);
    assert.ok(ended && G.state === "results", `the race did not flag (state ${G.state})`);
    assert.ok(calls > 0, "the engine audio ran during the race (the spy discriminates)");
    assert.equal(after, 0, "engine audio was set after endRace() on the flag tick");
  } finally { GA.setEngine = origSet; G["endRace"] = origEnd; G.soundOn = false; }
});
test("survey: loadTrackStepped re-checks live() after the warm await, before it frees the world", () => {
  const src = gameSource();
  const i = src.indexOf("await gfx.warmSettled();"), j = src.indexOf("dropTrackWorld();", i);
  assert.ok(i > 0 && j > i, "the warm await and the free must both be there");
  assert.match(src.slice(i, j), /if \(!live\(\)\) return false;/, "a superseded build must not free the world a newer selection wants");
});

// W29 (PR #5305) found it: in a DRIVEN real race the natural flag and SKIP called
// game.js's local endRace(), past RealRace's wrap of G.endRace (the only path that
// keeps the script's DSQ markers from SportingRegs.applyCompoundRule). Wrap
// G.endRace here the way RealRace does and drive SKIP in the real game.
test("SKIP after the player retires ends the race through G.endRace (the wrap RealRace installs)", async () => {
  const p = await drive(), G = g.G, A = g.apex;
  const orig = G.endRace;
  let wrapped = 0;
  G["endRace"] = function () { wrapped++; return orig.apply(this, arguments); };
  try {
    A.retire(G.cars.indexOf(p), "test");
    g.step(2);
    g.sandbox.document.getElementById("pm-skip-results").onclick();
    assert.equal(G.state, "results", `SKIP did not end the race (state ${G.state}) — the scenario needs postFinishWait()`);
    assert.equal(wrapped, 1, "SKIP ended the race past G.endRace: a driven real race's script DSQs would be wiped");
  } finally { G["endRace"] = orig; }
});
test("no game.js path ends a race past the G.endRace façade", () => {
  // game.js's own segment of the union (each file is headed `// ==== <file>`); ceremony.js
  // calls an INJECTED endRace (apex.js's finishRace dev hook), which is not this path.
  const all = gameSource(), head = "// ==== js/game.js\n", i = all.indexOf(head), j = all.indexOf("\n// ==== ", i + head.length);
  assert.ok(i === 0 && j > i, "the union no longer starts with the game.js segment");
  const src = all.slice(i, j).replace(/\/\/[^\n]*/g, "");
  const bare = [...src.matchAll(/(^|[^.\w])endRace\(/g)].length;
  // `function endRace(` is the one bare match allowed: every caller goes through G.endRace
  assert.equal(bare, 1, `${bare - 1} bare endRace( call(s) — call G.endRace() so RealRace's wrap applies`);
});

// W26 row 5 (Bryce, 2026-11-10: "Keep it", on the promise that PAUSING STOPS THE CLOCK): a player
// stationary for 60 s under green is retired; a pause or a caution counts nothing. __apex.step runs
// update() even while paused (the solo frame loop does not), so the paused case is the rule itself —
// the online path, where the race keeps running under the pause sheet. Stepped one second at a time,
// tracking the highest count: the field comes round and shunts a parked car, and any motion restarts it.
test("W26: a parked player is retired after 60 s under green and under VSC / SC (#5892), never while paused or under a red", async () => {
  const G = g.G, A = g.apex;
  const watch = (p, secs) => { let hi = 0; for (let t = 0; t < secs && !p.retired; t++) { A.step(1, 1); hi = Math.max(hi, p.stallT || 0); } return hi; };
  let p = await drive();
  const hiGreen = watch(p, 300);
  assert.ok(p.retired && p.dnf === "stationary", `control: parked under green should retire within 300 s (max stallT ${hiGreen}, dnf ${p.dnf})`);

  p = await drive(); A.step(1, 1);
  G.cmd.pause(true, "test");
  try {
    const t0 = G.raceT, hi = watch(p, 120);
    assert.ok(G.raceT - t0 > 100, "the race clock ran under the pause (the case discriminates)");
    assert.ok(!p.retired && hi === 0, `paused: max stallT ${hi}, retired ${p.retired}`);
  } finally { G.cmd.pause(false, "test"); }

  // #5892: the caution a stopped car raises itself lasts 60 s; pausing the clock under it gave
  // the car ~60 s more of green on the racing line. Only a red (the field held on purpose) stops it.
  for (const level of [2, 3, 4]) {
    p = await drive(); A.step(1, 1);
    assert.ok(G.applyCaution({ level, replay: true }), "caution applied");
    const hi = watch(p, 90);
    if (!p.retired) assert.equal(A.caution().level, level, "the caution held for the whole window");
    if (level < 4) assert.ok(p.retired && p.dnf === "stationary", `level ${level}: max stallT ${hi}, retired ${p.retired}`);
    else assert.ok(!p.retired && hi === 0, `red: max stallT ${hi}, retired ${p.retired}`);
    G.applyCaution({ level: 0 });
  }
});

// #6631: aero and learn drills run as session "race" with practiceMode set; the stall sweep was
// gated on !isTimeTrial() only, so a car parked 60 s in a drill (reading the coaching overlay)
// was retired "CAR STATIONARY FOR 60 s". The sweep now reads !isPractice(), like the rest of
// race control. Control in the same test: the same parked car in a real race still retires.
test("#6631 a practice / drill car parked 120 s is never retired; the same car in a race is", async () => {
  const G = g.G, A = g.apex;
  const watch = (p, secs) => { let hi = 0; for (let t = 0; t < secs && !p.retired; t++) { A.step(1, 1); hi = Math.max(hi, p.stallT || 0); } return hi; };
  let p = await drive();
  G.practice = true;
  try {
    assert.equal(G.practice, true, "practice armed on a race session (what a drill sets)");
    const t0 = G.raceT, hi = watch(p, 120);
    assert.ok(G.raceT - t0 > 100, "the race clock ran (the case discriminates)");
    assert.ok(!p.retired, `practice: retired ${p.retired} (${p.dnf}), max stallT ${hi}`);
  } finally { G.practice = false; }
  p = await drive();
  const hi = watch(p, 300);
  assert.ok(p.retired && p.dnf === "stationary", `control: a race still retires a parked car (max stallT ${hi}, dnf ${p.dnf})`);
});

// #7891 member 1 (#7515 row 1, decision A: settle silently). QUIT once the player is home settles the
// result through skipToResults() → G.endRace, with no finish jingle, sheet or wrap-up over the title it
// returns to. SKIP TO RESULTS (the same settle, not quitting) still plays it: the control.
// A solo race whose player has retired: postFinishWait() is true, so both SKIP and QUIT settle.
async function homeAndWaiting() {
  g.G.driverIdx = 0; g.G.teamIdx = 0;
  await g.race("monza");
  g.apex.headless(true); g.apex.go(); g.apex.jump(0.3, 0, 0);
  const p = g.G.player;
  g.apex.retire(g.G.cars.indexOf(p), "test");
  g.step(2);
  g.G.els.results.hidden = true;   // a race never shows the sheet (the previous test's sheet is not this race's)
  assert.equal(g.G.state, "race", "the field is still running (the scenario needs postFinishWait())");
  return p;
}

// Spies on the finish cue and the endRace façade for one action; returns what they saw.
function watch(action) {
  const G = g.G, GA = g.sandbox.GameAudio;
  const origFinish = GA.finish, origEnd = G.endRace;
  const seen = { finish: 0, ended: 0, stateAtEnd: null };
  GA.finish = function () { seen.finish++; return origFinish && origFinish.apply(this, arguments); };
  G["endRace"] = function () { seen.ended++; const r = origEnd.apply(this, arguments); seen.stateAtEnd = G.state; return r; };
  G.soundOn = true;
  try { action(); } finally { GA.finish = origFinish; G["endRace"] = origEnd; G.soundOn = false; }
  return seen;
}

test("control: SKIP TO RESULTS settles and plays the finish jingle", async () => {
  await homeAndWaiting();
  const seen = watch(() => g.sandbox.document.getElementById("pm-skip-results").onclick());
  assert.equal(seen.ended, 1, "SKIP settles through G.endRace");
  assert.equal(g.G.state, "results");
  assert.equal(seen.finish, 1, "SKIP plays GameAudio.finish (the spy discriminates)");
  g.G.quitToMenu();
});

test("QUIT after the finish settles the classification silently: no GameAudio.finish, no sheet", async () => {
  const p = await homeAndWaiting();
  for (const c of g.G.cars) c.finPos = 0;
  const seen = watch(() => g.sandbox.document.getElementById("pm-quit").onclick());
  assert.equal(seen.ended, 1, "QUIT settles the finished race through G.endRace (RealRace's wrap)");
  assert.equal(seen.stateAtEnd, "results", "the race was classified before the session was dropped");
  assert.equal(seen.finish, 0, "the finish jingle played over the title after QUIT");
  assert.equal(g.G.state, "menu", "QUIT lands on the menu");
  const pos = g.G.cars.map((c) => c.finPos).sort((a, b) => a - b);
  assert.deepEqual(pos, g.G.cars.map((_, i) => i + 1), "every car holds a classified position");
  assert.ok(p.finPos >= 1, "the player's result is settled");
  assert.equal(g.G.els.results.hidden, true, "the results sheet stays down behind the title");
});
