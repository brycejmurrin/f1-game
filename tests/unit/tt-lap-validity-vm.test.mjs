// A TIME TRIAL RECORD SET OFF THE CIRCUIT.
//
// The crossing at js/game.js gates `c.best`, the TT board, `G.ttRecord` and the
// stored ghost on ONE latch, `incidentInvalidLap` — set by IncidentSim, by the
// red-flag restart and by the coach. Track limits were not on that list. They
// had a ladder of their own instead: three warnings, then +5 s, which prices a
// cut against the race CLASSIFICATION. A time trial has no classification, so
// nothing priced it, and the cheapest way onto the board was to leave the
// circuit — a lap driven off-track replaced a 42 s record with 5 s, ghost and
// all, in a mode that exists to be a leaderboard.
//
// This drives the REAL detector rather than setting the flag: the car is put
// off the road and stepped until game.js's own 1.2 s threshold counts a cut, so
// the test cannot pass by agreeing with a constant. Two wheels over a kerb is
// still a lap, and the second case pins that.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runInContext } from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

async function timeTrial() {
  const g = await createGame({ track: "monza" });
  g.G.daily.stop();
  g.G.timeTrial = true;
  g.G.raceWeather = "dry";
  await g.G.startRace();
  g.apex.go();
  g.apex.headless(true);
  return g;
}

// jump(), not a hand-written pose. Setting `s`/`x` by hand leaves the heading
// and the world anchors where they were, and the car drove itself BACKWARDS
// over the line on the first try — the lap counter went down. jump() is the
// same path park() uses and is the only reposition this harness should make.
function armLap(g, lapTime) {
  const { G } = g;
  const p = G.player;
  g.apex.jump((G.track.total - 8) / G.track.total, 60, 0, { keepLap: true });   // the fixture fabricates the lap
  p.lap = Math.max(p.lap, 1);
  p.lapTime = lapTime;
  p.offT = 0;
  return p;
}

function crossLine(g) {
  const p = g.G.player;
  const from = p.lap;
  for (let i = 0; i < 600 && p.lap === from; i++) g.apex.step(1 / 60, 1);
  assert.notEqual(p.lap, from, "the player never reached the line — the fixture moved");
}

// Drive off the road at half-distance and step until GAME.JS counts a cut.
// Returns the number of steps it took, so a threshold change shows up as a
// changed count rather than as a silent pass.
function cutOffTrack(g, maxSteps) {
  const p = g.G.player;
  const before = p.cuts | 0;
  g.apex.jump(0.5, 60, 40, { keepLap: true });
  let i = 0;
  for (; i < maxSteps && (p.cuts | 0) === before; i++) g.apex.step(1 / 60, 1);
  return { counted: (p.cuts | 0) > before, steps: i };
}

function ghostState(g) {
  return runInContext(`(() => {
    Ghost.flush(); InputGhost.flush();
    return JSON.stringify({ pose: Ghost.snapshot(), input: InputGhost._t.snapshot(),
      poseStore: localStorage.getItem("apex26.ghost.v1"),
      inputStore: localStorage.getItem("apex26.inputGhost.v1") });
  })()`, g.ctx);
}

function recordSamples(g) {
  g.apex.jump(0.02, 60, 0, { keepLap: true });
  g.apex.setInput({ throttle: true, steer: 0 });
  for (let i = 0; i < 90; i++) g.apex.step(1 / 60, 1);
}

for (const delivered of [false, true]) test(`TT keeps another tab's faster lap with the storage event ${delivered ? "delivered" : "pending"}`, async () => {
  const g = await timeTrial();
  try {
    const key = "apex26.ttlb.monza", disk = g.ctx.localStorage;
    armLap(g, 90);
    crossLine(g);
    const board = JSON.parse(disk.getItem(key));
    board.laps.unshift({ ...board.laps[0], t: 80 });
    disk.setItem(key, JSON.stringify(board));
    if (delivered) g.G.store.onForeignWrite({ key });
    armLap(g, 85);
    crossLine(g);
    const times = JSON.parse(disk.getItem(key)).laps.map(row => Math.floor(row.t));
    assert.deepEqual(times, [80, 85, 90]);
    assert.equal(g.G.ttRecord, 80);
    assert.equal(g.G.ttNewRecord, false);
  } finally { g.close(); }
});

test("TT keeps a quota-refused lap when the next lap saves", async () => {
  const g = await timeTrial();
  try {
    const key = "apex26.ttlb.monza", disk = g.ctx.localStorage, save = disk.setItem;
    disk.setItem = (k, v) => {
      if (k === key) throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
      save(k, v);
    };
    armLap(g, 80);
    crossLine(g);
    assert.equal(disk.getItem(key), null);
    disk.setItem = save;
    armLap(g, 85);
    crossLine(g);
    assert.deepEqual(JSON.parse(disk.getItem(key)).laps.map(row => Math.floor(row.t)), [80, 85]);
    assert.equal(g.G.ttNewRecord, false);
  } finally { g.close(); }
});

test("a time-trial lap with a counted cut sets no record and no ghost", async () => {
  const g = await timeTrial();
  const { G } = g;

  // A clean lap first, so the assertion below is about the SECOND lap being
  // refused rather than about nothing ever having been written.
  recordSamples(g);
  armLap(g, 42);
  crossLine(g);
  const p = G.player;
  assert.ok(isFinite(p.best) && p.best < 43, "a clean lap must still set the record");
  const cleanBest = p.best;
  const cleanRecord = G.ttRecord;
  assert.ok(isFinite(cleanRecord), "the time-trial record must have been written");

  const cleanGhosts = ghostState(g);
  const saved = JSON.parse(cleanGhosts);
  assert.ok(saved.pose?.t.length >= 8, "clean pose tape must exist");
  assert.ok(saved.input?.steer.length >= 30, "clean input tape must exist");
  assert.ok(saved.poseStore && saved.inputStore, "both tapes must be flushed to storage");

  const cut = cutOffTrack(g, 200);
  assert.ok(cut.counted, "the engine never counted a cut — this test is measuring nothing");
  assert.equal(p.incidentInvalidLap, true, "a counted cut must invalidate the time-trial lap");

  // A lap time no clean lap could touch, so an accepted one would be obvious.
  armLap(g, 5);
  assert.equal(p.incidentInvalidLap, true, "the latch must survive to the line");
  crossLine(g);
  assert.equal(p.best, cleanBest, "an off-track lap must not become the personal best");
  assert.equal(G.ttRecord, cleanRecord, "…nor the time-trial record");
  assert.equal(p.incidentInvalidLap, false, "the next lap starts clean");
  assert.equal(ghostState(g), cleanGhosts, "invalid lap must preserve both envelopes and durable stores");

  recordSamples(g);
  armLap(g, 35);
  crossLine(g);
  const replacement = JSON.parse(ghostState(g));
  assert.ok(replacement.pose.time < saved.pose.time, "next clean lap replaces pose tape");
  assert.ok(replacement.input.time < saved.input.time, "next clean lap replaces input tape");
  assert.notEqual(replacement.poseStore, saved.poseStore);
  assert.notEqual(replacement.inputStore, saved.inputStore);
  g.close();
});

// #16327: the words come from the code that voided the lap, so each cause is driven for real here
// (the pit lane's is in tt-pit-lane-vm.test.mjs; the RETRY button's own rules are in lap-retry-vm.test.mjs).
test("what voids a time-trial lap says its own reason, and RETRY puts the car back", async () => {
  const g = await createGame({ storage: { trackId: "monza" } });
  try {
    const { G } = g, was = G.cars;
    assert.ok(g.apex.tt("monza", "day"));
    assert.ok(await g.settle(() => G.cars !== was && G.state === "count", 4000));
    g.pumpFrame(g.sandbox.performance.now() + 50);   // the drop-in: LapRetry's snapshot
    const lr = G.flyingStart.retry, banner = g.sandbox.document.getElementById("announce-text");
    let clock = g.sandbox.performance.now() + 50;
    const readUntil = (t) => { for (let i = 0; i < 160 && !banner.textContent.startsWith(t); i++) { clock += 50; g.pumpFrame(clock); } return banner.textContent; };
    assert.ok(lr.hasSnapshot());
    const onRoad = () => g.apex.jump(0.5, 60, 0, { keepLap: true });
    const causes = {
      "OFF TRACK": () => cutOffTrack(g, 200),
      "RESCUED": () => { onRoad(); G.rescuePlayer(G.player); },
      "CRASH": () => {   // Rapier is not in Node: its bodies are stubbed, the takeover is the real one
        runInContext(`Object.assign(DebrisWorld, { active: () => true, rapierReady: () => true, worldGen: () => 1, promoteCarDynamic: () => true,
          demoteCarKinematic() {}, carBodyPose: () => null })`, g.ctx);
        onRoad(); g.apex.incident({ launch: true }); g.apex.step(1 / 60, 1);
      },
    };
    for (const [word, spoil] of Object.entries(causes)) {
      g.apex.go();
      G.player.lap = 1;
      assert.equal(lr.cause(), null, word + ": clean before");
      spoil();
      assert.equal(G.player.incidentInvalidLap, true, word);
      assert.equal(lr.cause(), word);
      assert.equal(readUntil(word), word + ": LAP WON'T COUNT", "said once the card before it has had its three seconds");
      assert.ok(lr.retry(), word);
      assert.equal(G.player.lap, 0, word + ": back at the drop-in");
    }
  } finally { g.close(); }
});

test("a brief excursion under the cut threshold still sets a record", async () => {
  const g = await timeTrial();
  const { G } = g;
  armLap(g, 44);
  crossLine(g);
  const p = G.player;
  const before = p.best;
  assert.ok(isFinite(before));

  // Off the road for well under the 1.2 s game.js needs to count a cut.
  const cutsBefore = p.cuts | 0;
  g.apex.jump(0.5, 60, 40, { keepLap: true });
  for (let i = 0; i < 30; i++) g.apex.step(1 / 60, 1);   // 0.5 s
  assert.equal(p.cuts | 0, cutsBefore, "0.5 s off the road is not a cut — the threshold moved");
  assert.equal(p.incidentInvalidLap, false, "two wheels over a kerb is still a lap");

  armLap(g, before - 1);
  crossLine(g);
  assert.ok(p.best < before, "a clean-enough lap must still take the record");
});

test("time trial never applies the +5s track-limits ladder", async () => {
  // Bug hunt 2026-09-24 / defect ledger OPEN: four counted cuts announced a
  // race-classification +5s penalty in a mode with nothing to apply it to.
  const g = await timeTrial();
  const p = g.G.player;
  p.penalty = 0;
  p.cutWarn = 0;

  for (let n = 0; n < 4; n++) {
    const cut = cutOffTrack(g, 200);
    assert.ok(cut.counted, "cut " + (n + 1) + " must count");
    assert.equal(p.incidentInvalidLap, true, "each counted cut still invalidates the lap");
    // After a counted cut the car is parked at the -2 grace sentinel; jump
    // back on-track and step until grace clears so the next off-track counts.
    g.apex.jump(0.5, 60, 0, { keepLap: true });
    for (let i = 0; i < 180 && p.offT < 0; i++) g.apex.step(1 / 60, 1);
  }
  assert.equal(p.penalty, 0, "TT must not accrue race-classification seconds");
  assert.equal(p.cutWarn, 0, "the ladder still resets after the fourth cut");
  assert.ok((p.cuts | 0) >= 4, "lifetime cuts still accumulate");
});

async function race() {
  const g = await createGame({ track: "monza" });
  g.G.daily.stop();
  g.G.raceWeather = "dry";
  await g.G.startRace();
  g.apex.go();
  g.apex.headless(true);
  return g;
}

test("a race: 3rd strike is the black-and-white flag, 4th AND EACH ADDITIONAL +5s, no reset (FIA 2026)", async () => {
  // FIA 2026 F1 Penalty Guidelines, track limits (Race): "Lap Deleted /
  // Strike; 3rd offence – B/W; 4th and each additional – 5s"
  // (https://www.fia.com/sites/default/files/2026_f1_penalty_guidelines.pdf).
  // The ladder this replaced gave +10s on the 5th and then reset to warnings
  // (a pre-2026 reading), so the 6th cut was free.
  const g = await race();
  const p = g.G.player;
  p.penalty = 0; p.cutWarn = 0;
  const pens = [], warns = [];
  for (let n = 0; n < 6; n++) {
    const cut = cutOffTrack(g, 200);
    assert.ok(cut.counted, "cut " + (n + 1) + " must count");
    assert.equal(p.incidentInvalidLap, true, "cut " + (n + 1) + " deletes the race lap");
    pens.push(p.penalty); warns.push(p.cutWarn);
    g.apex.jump(0.5, 60, 0, { keepLap: true });
    for (let i = 0; i < 180 && p.offT < 0; i++) g.apex.step(1 / 60, 1);
  }
  assert.deepEqual(pens, [0, 0, 0, 5, 10, 15], "warnings, B/W on the 3rd, then +5s for every strike from the 4th");
  assert.deepEqual(warns, [1, 2, 3, 4, 5, 6], "the strike count never resets inside a race");
  assert.ok((p.cuts | 0) >= 6, "lifetime cuts still accumulate");
});

test("ONE strike per trip off: a long excursion counts once, the next separate trip counts again (#5945 1A)", async () => {
  // The -2 grace used to re-arm WHILE the car was still off, so an 8 s spin on
  // the grass counted a strike every 3.2 s (three strikes, the 4th is +5 s).
  const g = await race();
  try {
    const p = g.G.player;
    p.penalty = 0; p.cutWarn = 0;
    const before = p.cuts | 0;
    // Under throttle so the car is not beached (an auto-rescue ends the trip).
    g.apex.jump(0.5, 60, 40);
    g.apex.setInput({ throttle: true, steer: 0 });
    let offSteps = 0;
    for (let i = 0; i < 8 * 60; i++) { g.apex.step(1 / 60, 1); if (!p.offroad) break; offSteps++; }
    // The old re-arm counted again at 1.2 + 3.2 = 4.4 s; the trip must outlast it.
    assert.ok(offSteps > 4.8 * 60, "the car must stay off past the old re-count (" + offSteps + " steps off)");
    assert.equal((p.cuts | 0) - before, 1, "one continuous trip off is ONE strike");
    g.apex.setInput({ throttle: false, steer: 0 });
    assert.equal(p.cutWarn, 1);
    // Rejoin, let the grace clear, then a separate trip counts again.
    g.apex.jump(0.5, 60, 0);
    for (let i = 0; i < 240 && p.offT < 0; i++) g.apex.step(1 / 60, 1);
    assert.equal(p.offT, 0, "the grace clears once back on the track");
    const cut = cutOffTrack(g, 200);
    assert.ok(cut.counted, "a second, separate trip off counts");
    assert.equal(p.cutWarn, 2);
  } finally { g.close(); }
});

test("a race lap with a counted cut is DELETED — no best/last lap — but still counts for distance", async () => {
  // Same guidelines: "Lap Deleted / Strike". Before, only time trial and
  // qualifying invalidated a cut lap, so a race lap run off-track could be the
  // player's best and the fastest lap of the race.
  const g = await race();
  const { G } = g;
  armLap(g, 90);
  crossLine(g);
  const p = G.player;
  armLap(g, 88);
  crossLine(g);
  assert.ok(isFinite(p.best), "a clean race lap is timed");
  const cleanBest = p.best, cleanLast = p.lastLap;

  const cut = cutOffTrack(g, 200);
  assert.ok(cut.counted, "the engine never counted a cut");
  assert.equal(p.incidentInvalidLap, true, "a counted cut deletes the race lap");
  armLap(g, 5);   // a time no clean lap could touch
  const lapBefore = p.lap;
  crossLine(g);
  assert.equal(p.lap, lapBefore + 1, "the deleted lap still counts toward race distance");
  assert.equal(p.best, cleanBest, "a deleted lap is not the best lap");
  assert.equal(p.lastLap, cleanLast, "…nor a timed last lap");
  assert.equal(p.incidentInvalidLap, false, "the next lap starts clean");
});


// T5-23: the cut ladder for the sessions the time-trial cases above do not cover.
test("a qualifying cut is NO TIME: the lap is deleted, qualiCut is set and no seconds are priced", async () => {
  const g = await createGame({ track: "monza" });
  try {
    g.G.daily.stop(); g.G.raceWeather = "dry";
    g.G.session = "quali";
    await g.G.startRace(); g.apex.go(); g.apex.headless(true);
    const p = g.G.player;
    p.penalty = 0; p.cutWarn = 0;
    // The timed lap, not the lap-0 run-up: a run-up cut deletes nothing (#10303 Q2, quali-persist.test.mjs).
    p.lap = Math.max(p.lap, 1);
    const cut = cutOffTrack(g, 200);
    assert.ok(cut.counted, "the engine never counted a cut — this test is measuring nothing");
    assert.equal(p.incidentInvalidLap, true, "a counted quali cut invalidates the lap");
    assert.equal(p.qualiCut, true, "…and marks the session NO TIME");
    assert.equal(p.penalty, 0, "qualifying has no classification to price");
    armLap(g, 5);
    const lastBefore = p.lastLap, bestBefore = p.best;
    crossLine(g);
    assert.equal(p.lastLap, lastBefore, "a cut quali lap is not a timed last lap");
    assert.equal(p.best, bestBefore, "…nor the best");
  } finally { g.close(); }
});

test("an AI car's counted cut deletes its lap and pays the race ladder like the player's", async () => {
  const g = await createGame({ track: "monza" });
  try {
    g.G.daily.stop(); g.G.raceWeather = "dry";
    await g.G.startRace(); g.apex.go(); g.apex.headless(true);
    const { G } = g;
    const idx = G.cars.findIndex((c) => !c.human);
    const ai = G.cars[idx];
    for (const o of G.cars) if (o !== ai && !o.human) g.apex.retire(G.cars.indexOf(o));
    ai.penalty = 0; ai.cutWarn = 0; ai.cuts = 0; ai.lap = Math.max(ai.lap, 2);
    // Put the AI on the grass at race pace: game.js counts the cut after 1.2 s off the road.
    g.apex.aiPlace(idx, 0.5, 40, 40);
    for (let i = 0; i < 100 && !(ai.cuts > 0); i++) g.apex.step(1 / 60, 1);
    assert.ok(ai.cuts > 0, "the engine never counted an AI cut — this test is measuring nothing");
    assert.equal(ai.incidentInvalidLap, true, "the AI's cut lap is deleted too (nobody's best or the fastest lap)");
    assert.equal(ai.cutWarn, 1, "the strike counts toward its own ladder");
    assert.equal(ai.penalty, 0, "strike 1 is only a warning");
  } finally { g.close(); }
});

test("a practice lap (checkpoint set) is not a timed lap, with no cut involved", async () => {
  const g = await race();
  try {
    const { G } = g, p = G.player;
    armLap(g, 90); crossLine(g);
    armLap(g, 88); crossLine(g);
    const cleanBest = p.best;
    assert.ok(isFinite(cleanBest), "a clean race lap is timed");
    assert.equal(G.coach.armPractice(), true, "practice can be armed in a one-off race");
    assert.equal(G.coach.mark(), true, "a checkpoint can be set in a one-off race");
    assert.equal(G.coach.practiceActive(), true);
    armLap(g, 5);
    crossLine(g);
    assert.equal(p.best, cleanBest, "a practice lap never becomes the best lap");
  } finally { g.close(); }
});


test("a settings-spoiled TT lap cannot replace accepted timing, including the next slower clean lap", async () => {
  const g = await timeTrial();
  try {
    const p = armLap(g, 90); crossLine(g);
    const accepted = p.best;
    assert.equal(g.G.ttLaps.length, 1);
    const pace = g.sandbox.document.getElementById("pm-pace");
    pace.value = "12"; pace.oninput({ target: pace });
    armLap(g, 80); crossLine(g);
    assert.equal(p.best, accepted);
    assert.equal(p.lastLap, accepted);
    assert.equal(g.G.ttLaps.length, 1, "mixed-class lap was rejected exactly once");
    assert.equal(g.G.records.board("monza").length, 0);
    armLap(g, 85); crossLine(g);
    assert.ok(p.best > 85 && p.best < 86, "the clean lap replaces the old accepted best");
    assert.equal(p.best, p.lastLap);
    assert.equal(p.best, g.G.ttRecord);
    assert.equal(g.G.records.board("monza")[0].t, p.best);
    assert.equal(g.G.ttLaps.length, 2);
  } finally { g.close(); }
});

// #8162: an out-lap that opens under the pit limiter (pitState "out" — the machine
// does not re-latch the flag) used to clear incidentInvalidLap at Bahrain's line,
// which sits in the pit window, and then set the TT best once the limiter lifted.
test("a Bahrain pit-limited out-lap stays ineligible through the final crossing (#8162)", async () => {
  const g = await createGame({ track: "bahrain" });
  try {
    g.G.daily.stop();
    g.G.timeTrial = true;
    g.G.raceWeather = "dry";
    await g.G.startRace();
    g.apex.go();
    g.apex.headless(true);
    const { G } = g, p = G.player, L = G.track.total;
    const heldAt = (metres) => {
      const s = ((L + metres) % L + L) % L;
      g.apex.jump(s / L, 25, 0, { keepLap: true });
      p.pitState = "out";
      p.incidentInvalidLap = false;
      return !!G.pits.held(p);
    };
    let openAt = null;
    for (let m = -8; m >= -500 && openAt == null; m -= 10) {
      if (heldAt(m) && heldAt(m + 25)) openAt = m;
    }
    p.pitState = "none";
    p.incidentInvalidLap = false;
    let report = { opened: openAt != null };
    if (openAt != null) {
      armLap(g, 90);
      crossLine(g);
      const cleanBest = p.best, cleanRecord = G.ttRecord;
      p.pitState = "out";
      p.incidentInvalidLap = false;
      p.lapTime = (Number.isFinite(cleanBest) ? cleanBest : 90) + 10;
      g.apex.jump(((L + openAt) % L) / L, 25, 0, { keepLap: true });
      p.pitState = "out";
      p.incidentInvalidLap = false;
      const from = p.lap;
      let heldOnCross = false;
      for (let i = 0; i < 600 && p.lap === from; i++) {
        g.apex.step(1 / 60, 1);
        if (p.lap !== from) heldOnCross = !!G.pits.held(p);
      }
      p.pitState = "none";
      g.apex.jump((L - 30) / L, 40, 0, { keepLap: true });
      const invalidAfterLeave = p.incidentInvalidLap;
      const left = !G.pits.held(p);
      p.lapTime = 5;
      const beforeFinal = p.lap;
      for (let i = 0; i < 600 && p.lap === beforeFinal; i++) g.apex.step(1 / 60, 1);
      report = {
        opened: true,
        heldOnCross,
        left,
        invalidAfterLeave,
        crossed: p.lap !== beforeFinal,
        bestFinite: Number.isFinite(cleanBest),
        best: p.best,
        record: G.ttRecord,
        cleanBest,
        cleanRecord,
      };
    }
    assert.deepEqual(report, {
      opened: true,
      heldOnCross: true,
      left: true,
      invalidAfterLeave: true,
      crossed: true,
      bestFinite: true,
      best: report.cleanBest,
      record: report.cleanRecord,
      cleanBest: report.cleanBest,
      cleanRecord: report.cleanRecord,
    });
  } finally { g.close(); }
});

test("TT ending at the box after an unfinished setup change keeps the accepted leaderboard and medal", async () => {
  const g = await timeTrial();
  try {
    const { G, ctx } = g;
    recordSamples(g);
    armLap(g, 90);
    crossLine(g);
    const accepted = G.records.acceptedBest(), medal = G.records.classMedal();
    assert.ok(Number.isFinite(accepted) && medal);
    const pace = ctx.document.getElementById("pm-pace");
    pace.value = "12";
    pace.oninput({ target: pace });
    assert.notEqual(G.records.current(), G.records.key());
    const { read } = await import("../helpers/root.mjs");
    runInContext(read("js/perf/soak-run.js"), ctx);
    runInContext("SoakRun", ctx).create(G);
    g.apex.jump(0.5, 40, 0, { keepLap: true });
    g.apex.rollout({ policy: "box", seconds: 120 });
    G.refreshHud(true);
    assert.ok(G.pits.canWork(G.player));
    G.els.endSessionBtn.onclick(); G.els.endSessionBtn.onclick();   // it asks first (#16039)
    ctx.document.getElementById("cs-done").onclick();
    assert.equal(G.state, "results");
    assert.equal(G.records.acceptedBest(), accepted);
    assert.equal(G.records.matchesContext(G.records.key()), true);
    assert.deepEqual([G.records.board("monza")[0]?.t, G.records.classMedal()], [accepted, medal]);
  } finally { g.close(); }
});

test("TT retains another tab's higher medal before its storage event arrives", async () => {
  const g = await timeTrial();
  try {
    const { G, ctx } = g, key = "apex26.ttMedals.v1";
    assert.equal(G.records.classMedal(), null);
    const cls = G.records.key();
    ctx.localStorage.setItem(key, JSON.stringify({ monza: { [cls]: "gold" } }));
    armLap(g, G.referencePole("medal") * 1.02);
    crossLine(g);
    assert.ok(Number.isFinite(G.records.acceptedBest()));
    assert.equal(JSON.parse(ctx.localStorage.getItem(key)).monza[cls], "gold");
    assert.equal(G.records.classMedal(), "gold");
  } finally { g.close(); }
});
