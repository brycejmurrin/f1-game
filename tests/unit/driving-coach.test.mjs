import { makeDom } from '../helpers/mini-dom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { absSrc } from '../helpers/abs-src.mjs';
import { seedLog } from '../helpers/seed-log.mjs';
import { seedNativeDownload } from '../helpers/seed-native-download.mjs';

function fixture({ realInsights = false } = {}) {
  const nodes = new Map(['pm-coach-status', 'pm-coach-tip', 'pm-coach-summary', 'pm-drill-status', 'pm-lap-report', 'pm-practice-state', 'pm-driving-trace'].map(id => [id, { textContent: '' }]));
  // The coach SHIPS OFF (js/data/settings-defaults.js). This fake store only
  // knows the call-site fallback, so seed OFF explicitly — these tests start
  // from a coach the player has not enabled.
  const saved = new Map([['drivingCoach', false]]), announcements = [];
  // Throttle held: the default car is driving, not coasting (a coasting tip is its own test).
  const c = { speed: 60, lapTime: 0, brakeDemand: 0, throttleDemand: 1 };
  // A 1000 m lap with curated apexes at 100 m, 500 m and 980 m — the last one
  // sits just before the line so the wrap is exercised.
  const G = { player: c, track: { total: 1000, def: { turns: [0.10, 0.50, 0.98] } },
    state: 'race', raceT: 0, paused: false, announceBusy: false,
    vTop: () => 100, trackWetness: () => 0, cautionInfo: () => ({ level: 0 }), cautionLevel: () => 0,
    fmtTime: t => { const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(2); },
    store: { get: (key, fallback) => saved.get(key) ?? fallback, set: (key, value) => saved.set(key, value) },
    // practice, not timeTrial, is what gates checkpoints and rewind now — a
    // Time Trial is simply always practice (G.practice derives it in game.js).
    // Both are stubbed: the coach reads `practice` for the gate and `timeTrial`
    // for the copy that distinguishes an armable session from a TT.
    $: id => nodes.get(id) || null, timeTrial: true, practice: true, daily: { isActive: () => false }, netPlay: { active: () => false },
    records: { invalidate() {}, config: () => ({}) }, tyres: { on: () => false },
    // announce() returns the banner's VERDICT: false when the line never
    // reaches the screen (a cinematic camera drops "coach"). G.heard is the
    // knob a test turns to stand in for that camera.
    pits: { ownedTyres: () => [], choices: () => [], estimate: () => null }, heard: true,
    announce: (...args) => { announcements.push(args); return G.heard; } };
  const ins = { update() {}, reset() {}, summary: () => ({}), journal: () => [], forecast: () => null, network: () => null,
    startDrill: () => true, attempts: () => [], mastery: () => null, brakingRef: () => '100 km/h' };
  const ctx = vm.createContext({
    // MasteryStore (#7883 R7) owns the drill catalogue the coach body names goals from.
    RaceInsights: { create: () => ins }, MasteryStore: { DRILLS: { free: 'Free practice', sector: 'Finish this sector cleanly',
      corner: 'Drive through the next corner', braking: 'Brake to a controlled stop', trail: 'Release the brake into a turn',
      slalom: 'Six clean direction changes', start: 'Start', slipstream: 'Slipstream', defend: 'Defend' } },
    // A reference lap of 60 s that reaches each apex at an even 20 s: the
    // arithmetic below is then readable by eye.
    SettingRow: { paint() {}, disable() {}, wire() {} },
    Ghost: { timeAt: s => ({ 100: 0, 500: 20, 980: 40 })[Math.round(s)] ?? null, bestTime: () => 60 },
    IncidentSim: { reset() {} }, DebrisWorld: { reset() {} },
    PhysicsConsts: { BRAKE: 22, REVISION: 'test' }
  });
  if (realInsights) vm.runInContext(readFileSync(new URL('../../js/race/mastery-store.js', import.meta.url), 'utf8'), ctx, { filename: absSrc('js/race/mastery-store.js') });
  if (realInsights) vm.runInContext(readFileSync(new URL('../../js/perf/spans.js', import.meta.url), 'utf8'), ctx, { filename: absSrc('js/perf/spans.js') });   // eager at boot: race-insights' pace parity reads PerfSpans.median
  if (realInsights) vm.runInContext(readFileSync(new URL('../../js/race/race-insights.js', import.meta.url), 'utf8'), ctx);
  // Shell order (#4748): the FULL façade, then the LAZY_RACE_SESSION body it creates.
  // LAZY_RACE_SESSION loads the SimState registry (js/core/sim-state.js, #6860) before the body that captures through it.
  vm.runInContext(readFileSync(new URL('../../js/race/car-fields.js', import.meta.url), 'utf8'), ctx, { filename: absSrc('js/race/car-fields.js') });   // FULL: SimState reads CarFields.SNAPSHOT
  vm.runInContext(readFileSync(new URL('../../js/race/lap-record.js', import.meta.url), 'utf8'), ctx, { filename: absSrc('js/race/lap-record.js') });   // FULL: SimState's sectorValid part reads LapRecord.current() (#7931)
  vm.runInContext(readFileSync(new URL('../../js/core/sim-state.js', import.meta.url), 'utf8'), ctx, { filename: absSrc('js/core/sim-state.js') });
  for (const f of ['driving-coach-boot.js', 'coach-tips.js', 'coach-lap-tracker.js', 'driving-coach.js'])   // the body after its tip classifier (#9577 m3) and lap tracker (#9661 m2)
    vm.runInContext(readFileSync(new URL('../../js/race/' + f, import.meta.url), 'utf8'), ctx);
  seedNativeDownload(ctx);
  const coach = vm.runInContext('DrivingCoach', ctx).create(G);
  const tick = (seconds, fields = {}) => {
    Object.assign(c, fields);
    for (let t = 0; t < seconds - 1e-9; t += .05) { G.raceT += .05; coach.update(.05); }
  };
  const enable = () => coach.toggle();
  return { coach, G, c, ctx, ins: coach.insights, nodes, saved, announcements, tick, enable, drills: vm.runInContext('MasteryStore.DRILLS', ctx) };
}
const braking = { brakeDemand: 1, throttleDemand: 1, axEstSm: -21.7, axFrac: .64, steerAngle: .1 };   // full brake, dry: the measured plateau
const rear = { rearUtil: .97, frontUtil: .6, slipRear: .12 };

test('checkpoint retry clears an armed finish countdown before racing resumes', () => {
  const { coach, G, c, ctx } = fixture();
  Object.assign(c, { isPlayer: true, finished: false, retired: false, lap: 2, s: 800, prog: 1800 });
  G.cars = [c]; G.raceT = 100; G.resultT = 0;
  assert.equal(coach.mark(), true);
  Object.assign(c, { finished: true, finishT: 110, lap: 3, s: 5, prog: 2005 });
  G.raceT = 110; G.resultT = 2.1;
  assert.equal(coach.retry(), true);
  assert.equal(c.finished, false);
  assert.equal(G.raceT, 100);
  assert.equal(G.resultT, 0);
  vm.runInContext(readFileSync(new URL('../../js/race/race-control.js', import.meta.url), 'utf8'), ctx);
  const control = vm.runInContext('RaceControl', ctx);
  assert.equal(control.finishDelay(G.cars, G.raceT, 2, 0), 0, 'restored field does not rearm results');
  const game = readFileSync(new URL('../../js/game' + '.js', import.meta.url), 'utf8');
  const binding = game.match(/get resultT\(\) \{[^\n]+/)[0];
  const clock = vm.runInNewContext('let resultT = 2.1; const G = {' + binding + '}; G.resultT = 0; resultT;');
  assert.equal(clock, 0, 'the facade clears the actual game countdown, not a detached property');
});

test('trace export attaches its anchor so the native document download listener sees the click', async () => {
  const { ctx, nodes } = fixture();
  let attached = false, clicked = false, exported;
  const anchor = { click() { assert.equal(attached, true); clicked = true; }, remove() { attached = false; } };
  Object.assign(ctx, {
    Blob, URL: { createObjectURL(blob) { exported = blob; return 'blob:trace'; }, revokeObjectURL() {} },
    setTimeout() {}, document: { body: { appendChild(a) { assert.equal(a, anchor); attached = true; } }, createElement: () => anchor },
  });
  nodes.get('pm-driving-trace').onclick();
  assert.equal(clicked, true);
  assert.equal(attached, false);
  assert.equal(anchor.download, 'apex26-driving-trace.json');
  assert.equal(JSON.parse(await exported.text()).physics, 'test');
});

test('native trace export awaits sharing and reports failure without opening an anchor fallback', async () => {
  for (const cancelled of [false, true]) {
    const { ctx, nodes, announcements } = fixture();
    let reject, saved, calls = 0;
    const held = new Promise((resolve, fail) => { reject = fail; });
    Object.assign(ctx, { Blob, NativeDownload: {
      viable: () => true,
      saveBlob: (blob, name) => { calls++; saved = { blob, name }; return calls === 1 ? held : Promise.resolve(); },
      isCancelled: (e) => e.message === 'Share canceled',
    } });
    nodes.get('pm-driving-trace').onclick();
    nodes.get('pm-driving-trace').onclick();
    assert.equal(calls, 1, 'a second tap cannot open an overlapping native share request');
    assert.equal(saved.name, 'apex26-driving-trace.json');
    assert.equal(JSON.parse(await saved.blob.text()).physics, 'test');
    assert.equal(announcements.length, 0);
    reject(new Error(cancelled ? 'Share canceled' : 'disk full'));
    await new Promise(setImmediate);
    assert.equal(announcements.at(-1)[0], cancelled ? 'TRACE EXPORT CANCELLED' : 'TRACE EXPORT FAILED');
    nodes.get('pm-driving-trace').onclick();
    await new Promise(setImmediate);
    assert.equal(calls, 2, 'the guard releases after cancellation or failure');
  }
});

test('every real practice drill has readable help and canonical goal state survives a session reset', () => {
  const { coach, nodes, drills } = fixture({ realInsights: true });
  assert.equal(coach.practiceGoal(), 'free');
  for (const id of Object.keys(drills)) {
    assert.equal(coach.setPracticeGoal(id), true, id);
    assert.equal(coach.practiceGoal(), id);
    const help = nodes.get('pm-drill-status').textContent;
    assert.ok(help.length > 20, id + ': missing instructions');
    assert.doesNotMatch(help, /undefined|null/, id);
  }
  const selected = coach.practiceGoal(), help = nodes.get('pm-drill-status').textContent;
  assert.equal(coach.setPracticeGoal('missing'), false);
  assert.equal(coach.practiceGoal(), selected);
  assert.equal(nodes.get('pm-drill-status').textContent, help);
  coach.reset();
  assert.equal(coach.practiceGoal(), selected);
});

test('the practice arming method refuses career and season scoring even when called directly', () => {
  const { coach, G, announcements } = fixture();
  G.timeTrial = false; G.practice = false;
  let invalidated = 0; G.records.invalidate = () => invalidated++;
  for (const flow of ['career', 'season']) {
    G.flow = flow;
    assert.equal(coach.canArm(), false);
    assert.equal(coach.armPractice(), false);
    assert.equal(G.practice, false);
  }
  assert.equal(invalidated, 0);
  assert.equal(announcements.length, 0);
  G.flow = 'gp';
  assert.equal(coach.canArm(), true);
  assert.equal(coach.armPractice(), true);
  assert.equal(G.practice, true);
  assert.equal(invalidated, 1);
});

test('arming practice makes the session practice for the lap line too, so an armed qualifying lap is not timed (#8345 F2)', () => {
  const { coach, G } = fixture();
  G.timeTrial = false; G.practice = false; G.flow = 'gp';
  assert.equal(coach.practiceActive(), false, 'an unarmed race lap counts');
  assert.equal(coach.armPractice(), true);
  assert.equal(coach.practiceActive(), true, 'game.js gates lapValid on practiceActive(): the armed lap must not count');
});

test('a coach switched off paints as off, saves the toggle, and paints understandable empty feedback', () => {
  const { coach, saved, nodes, tick } = fixture();
  tick(2, braking); assert.equal(coach.feedback().total, 0);
  coach.paint(); assert.match(nodes.get('pm-coach-status').textContent, /Coach off/);
  assert.equal(nodes.get('pm-coach-tip').hidden, true, 'coach OFF promises no next tip (#14019 N15)');
  assert.equal(nodes.get('pm-lap-report').hidden, true, 'coach OFF shows no lap report (#14019 N15)');
  coach.toggle(); assert.equal(saved.get('drivingCoach'), true);
  assert.equal(nodes.get('pm-coach-tip').hidden, false);
  assert.equal(nodes.get('pm-coach-tip').textContent, 'Your next tip will appear here after you drive.');
  assert.equal(nodes.get('pm-coach-summary').textContent, 'No coaching tips yet this session. This is a reminder count, not a driving score.');
  assert.equal(coach.status().coach.state, 'watching');
  assert.match(nodes.get('pm-coach-summary').textContent, /not a driving score/);
});

test('six recommendations use actual inputs and axle slip without changing car state', () => {
  const { coach, c } = fixture();
  const advice = fields => coach.advice({ ...c, ...fields });
  assert.match(advice({ offroad: true, speed: 1 }), /REJOIN GENTLY/);
  assert.match(advice(braking), /EASE THE BRAKE AS YOU TURN/);
  assert.match(advice({ ...rear, throttleDemand: 1 }), /EASE THE THROTTLE/);
  assert.match(advice({ ...rear, brakeDemand: 1, throttleDemand: 1 }), /EASE THE BRAKE GENTLY/);
  assert.match(advice({ ...rear, throttleDemand: 0 }), /KEEP INPUTS SMOOTH/);
  assert.match(advice({ frontUtil: .97, slipFront: .12, steerAngle: .1 }), /UNWIND/);
  assert.equal(advice({ brakeDemand: 1, axEstSm: -8, axFrac: .24, steerAngle: .1 }), '', 'a trailed brake at a third of the ceiling is the technique, not the mistake');
  assert.equal(advice({ brakeDemand: 0, throttleDemand: .4, axEstSm: -21.7, axFrac: .64, steerAngle: .1 }), '', 'deceleration without the pedal is not a braking tip');
  assert.ok(coach.status().brakeUse >= 0 && coach.status().brakeUse <= 1);
  assert.equal(advice({ rearUtil: .99, frontUtil: .6, throttleDemand: 1 }), '', 'load alone does not establish a slide');
  assert.equal(advice({ throttleDemand: 1, brakeDemand: 1 }), '', 'normal auto-throttle with braking is not a mistake');
  assert.equal(advice({ ...rear, throttleDemand: 1, speed: 4 }), '');
  assert.equal(advice({ offroad: true, speed: -2 }), '');
  assert.deepEqual(c, { speed: 60, lapTime: 0, brakeDemand: 0, throttleDemand: 1 });
});

test('coasting and X-mode tips read the pedals, the flaps and the cornering load, and coasting needs sustained evidence', () => {
  const { coach, c, tick, enable, announcements } = fixture(); enable();
  const advice = fields => coach.advice({ ...c, ...fields });
  assert.match(advice({ throttleDemand: 0 }), /COASTING/);
  assert.equal(advice({ throttleDemand: .1 }), '', 'a breath of throttle is driving');
  assert.equal(advice({ throttleDemand: 0, brakeDemand: .1 }), '');
  assert.equal(advice({ throttleDemand: 0, speed: 30 }), '', 'a slow car is not coasting');
  assert.match(advice({ aeroX: 1, lateralAccel: 8 }), /CLOSE THE WING/);
  assert.equal(advice({ aeroX: 1, lateralAccel: 2 }), '', 'open flaps on a straight are the point of X-mode');
  assert.equal(advice({ aeroX: .2, lateralAccel: 8 }), '', 'flaps closing already');
  assert.equal(advice({ aeroX: 1, lateralAccel: 8, speed: 30 }), '');
  tick(1, { throttleDemand: 0 }); assert.equal(announcements.length, 0, 'a one-second lift is a corner entry');
  tick(.3); assert.equal(announcements.length, 1); assert.equal(coach.feedback().latest.id, 'coasting');
  assert.equal(coach.feedback().latest.detail, 'Neither pedal was used at speed on a clear straight. If you are not deliberately saving energy, build speed until your braking point.');
});

// #5557: in a real-race WATCH G.player is the followed replay puppet (zero pedal demands at trace speed).
test('a replay puppet is not coached: no coasting tip, no tip count, and the coach reads ready', () => {
  const { coach, G, tick, enable, announcements } = fixture(); enable();
  G.realRace = { owns: car => car === G.player };
  tick(3, { throttleDemand: 0 });
  assert.equal(announcements.length, 0);
  assert.equal(coach.feedback().latest, null);
  assert.equal(coach.feedback().state, 'ready');
  G.realRace = { owns: () => false };
  tick(1.5);
  assert.equal(announcements.length, 1, 'the driven car is coached again');
});

test('a tip the banner never showed is not recorded as advice given', () => {
  // The cinematic cameras silence "coach" so a film shot is not captioned. The
  // coach's own log, its 30 s repeat block and the post-session feedback all
  // claim to describe what the player was TOLD, so a silenced tip must leave
  // none of them — and must still be on offer once the camera comes back.
  const { coach, G, tick, enable, announcements } = fixture(); enable();
  G.heard = false;
  tick(1.4, { throttleDemand: 0 });
  assert.ok(announcements.length > 1, 'the coach stopped offering the tip, not just saying it');
  assert.equal(coach.feedback().latest, null, 'a tip nobody saw was logged as delivered');
  G.heard = true;
  const before = announcements.length;
  tick(.05);
  assert.equal(announcements.length, before + 1, 'a held candidate had to re-serve its whole dwell');
  assert.equal(coach.feedback().latest.id, 'coasting');
});

test('a track-limits warning is coached at once, but not the count the coach first saw nor the reset after a penalty', () => {
  const { coach, c, G, tick, enable, announcements } = fixture(); enable();
  c.cutWarn = 2; tick(.5); assert.equal(announcements.length, 0, 'an existing count is history, not a new warning');
  c.cutWarn = 3; tick(.05); assert.equal(announcements.length, 1); assert.equal(coach.feedback().latest.id, 'limits');
  assert.match(announcements[0][0], /TRACK LIMITS/);
  tick(9.5); c.cutWarn = 0; tick(.5); assert.equal(announcements.length, 1, 'the game announces the penalty that reset the ladder');
  tick(21);
  G.announceBusy = true; c.cutWarn = 1; tick(2); assert.equal(announcements.length, 1, 'held while a race message shows');
  G.announceBusy = false; tick(.1); assert.equal(announcements.length, 2);
  tick(31);
  // The game's own TRACK LIMITS n/4 card holds the channel ANN_MIN_S (3 s)
  // from the same step: a window that ran under it never reached the player.
  G.announceBusy = true; c.cutWarn = 2; tick(3.2); G.announceBusy = false; tick(.1);
  assert.equal(announcements.length, 3, 'the tip waits out the card that announced the warning');
  tick(31);
  G.announceBusy = true; c.cutWarn = 3; tick(12.5); G.announceBusy = false; tick(.5);
  assert.equal(announcements.length, 3, 'a warning a long hold swallowed is stale');
  assert.equal(coach.feedback().counts.find(r => r.id === 'limits').count, 3);
});

test('a tip records the curated turn it happened at, wrapping across the start line', () => {
  const { coach, c, G, tick, enable } = fixture(); enable();
  c.s = 100; tick(.5, braking);                       // the apex itself
  assert.equal(coach.feedback().latest.turn, 1);
  c.s = 975; tick(31);                                // 5 m before Turn 3's apex, and past the cooldown
  assert.equal(coach.feedback().latest.turn, 3);
  c.s = 5; tick(31);                                  // 25 m PAST that apex, over the line — still Turn 3
  assert.equal(coach.feedback().latest.turn, 3);
  c.s = 300; tick(31);                                // mid-straight: 200 m from the nearest apex, outside the 150 m window
  assert.equal(coach.feedback().latest.turn, null, 'a tip on a straight names no turn');
  assert.equal(JSON.stringify(coach.feedback().turns.map(r => [r.turn, r.count])), '[[3,2],[1,1]]');
  const view = coach.feedback(); view.turns[0].count = 99;
  assert.equal(coach.feedback().turns[0].count, 2, 'the review is a copy');
  G.track = null; c.s = 100; tick(31);
  assert.equal(coach.feedback().latest.turn, null, 'a circuit with no curated turns simply has no location');
});

test('the turn window is a distance, not a share of the lap, so a long circuit keeps its straights', () => {
  const { coach, c, G, tick, enable } = fixture(); enable();
  G.track = { total: 10000, def: { turns: [0.5] } };   // a 10 km lap with one apex, at 5000 m
  c.s = 5100; tick(.5, braking);
  assert.equal(coach.feedback().latest.turn, 1, '100 m past the apex is that turn on any circuit');
  c.s = 5300; tick(31);
  assert.equal(coach.feedback().latest.turn, null, '300 m out is 3% of this lap — a fraction window would have called it Turn 1');
});

test('a repeated tip names the practice goal that drills it, and the review reads as advice', () => {
  const { coach, c, tick, enable, nodes } = fixture(); enable();
  c.s = 100;
  tick(.5, braking); assert.equal(coach.feedback().suggest, null, 'one tip is not a pattern');
  tick(31); assert.equal(coach.feedback().suggest, null);
  tick(31);
  const suggest = coach.feedback().suggest;
  assert.equal(suggest.id, 'trail'); assert.equal(suggest.mode, 'trail');
  assert.equal(suggest.goal, 'Release the brake into a turn');
  assert.equal(suggest.goalLabel, 'TRAIL BRAKING', 'the review names the goal the way the picker does');
  assert.equal(suggest.count, 3);
  coach.paint();
  const summary = nodes.get('pm-coach-summary').textContent;
  assert.match(summary, /3 tips recorded this session/);
  assert.match(summary, /Most at Turn 1 \(3\)/);
  assert.match(summary, /Braking into turns came up 3 times\. The TRAIL BRAKING practice goal drills it\./);
  assert.match(summary, /not a driving score/);
  coach.reset();
  assert.equal(coach.feedback().suggest, null); assert.equal(coach.feedback().turns.length, 0);
});

test('counts rank the most repeated tip first so the panel does not ask the driver to compare numbers', () => {
  const { coach, c, tick, enable } = fixture(); enable();
  c.s = 300;
  tick(.5, braking); tick(31); tick(31);                                  // three trail tips
  tick(10, { ...rear, brakeDemand: 0, throttleDemand: 1, axEstSm: 0 });   // …and one on power, after the 8 s quiet window
  const counts = coach.feedback().counts;
  assert.equal(JSON.stringify(counts.map(r => [r.id, r.count])), '[["trail",3],["power",1]]');
});

// The reference lap reaches T1 at 0 s, T2 at 20 s, T3 at 40 s and the line at
// 60 s — so every ghost segment is worth exactly 20 s and the arithmetic reads
// by eye. `at` drives the car to an apex and returns the segment just closed.
function lapDriver({ c, G, tick }) {
  return (s, hold) => { if (hold) tick(hold); c.s = s; tick(.05); return G.raceT; };
}

test('the lap report differences your time against the reference at each apex, and names the worst corner', () => {
  const { coach, c, G, tick, enable, announcements } = fixture(); enable();
  const at = lapDriver({ c, G, tick });
  c.s = 0; tick(.05);
  at(105);              // T1: the anchor. Five metres past the apex, where a frame actually lands
  at(505, 21);          // T1 -> T2 took ~21s against the reference 20s
  at(985, 20);          // T2 -> T3 on the reference's pace
  at(105, 23);          // T3 -> T1, across the start line, ~3s lost — and this closes the lap
  const report = coach.status().lapReport;
  assert.ok(report, 'a lap closed');
  const by = Object.fromEntries(report.segments.map(r => [r.turn, r.lost]));
  assert.ok(Math.abs(by[1] - 1) < .2, `T1 segment ${by[1]} ~ 1s`);
  assert.ok(Math.abs(by[2]) < .2, `T2 segment ${by[2]} ~ 0s`);
  assert.ok(Math.abs(by[3] - 3) < .2, `T3 segment ${by[3]} ~ 3s — the segment spanning the line is measured, not dropped`);
  assert.equal(report.worst.turn, 3, 'the worst corner is named');
  assert.ok(Math.abs(report.total - 4) < .3, `lap total ${report.total} ~ 4s`);
  assert.equal(report.segments[0].turn, 3, 'segments are ranked worst first');
  assert.match(announcements.at(-1)[0], /^TURN 3 COST 3\.\d\dS$/);
  assert.equal(announcements.at(-1)[2], 'coach', 'the lap report is an advisory, not a race message');
});

test('a lap report is a copy, clears on reset, and needs a reference lap to exist at all', () => {
  const { coach, c, G, tick, enable, nodes } = fixture(); enable();
  const at = lapDriver({ c, G, tick });
  coach.paint();
  assert.match(nodes.get('pm-lap-report').textContent, /saved best on this circuit/);
  c.s = 0; tick(.05); at(105); at(505, 21); at(985, 20); at(105, 23);
  coach.paint();
  const text = nodes.get('pm-lap-report').textContent;
  assert.match(text, /Last lap: 4\.\d\ds slower than your best/);
  assert.match(text, /Turn 3 \+3\.\d\ds, Turn 1 \+1\.\d\ds/, 'two corners, worst first');
  assert.match(text, /exit speed is paid for at the apex/);
  const view = coach.status().lapReport; view.worst.turn = 99;
  assert.equal(coach.status().lapReport.worst.turn, 3, 'the report handed out is a copy');
  coach.reset();
  assert.equal(coach.status().lapReport, null);
});

// #14114: `deltas` are seconds against the 20 s reference segments of T1, T2 and T3; `tick(.05)` in `at` is part of each.
function cornersLine(deltas) {
  const { coach, c, G, tick, enable, nodes, announcements } = fixture(); enable();
  const at = lapDriver({ c, G, tick });
  c.s = 0; tick(.05); at(105);
  [505, 985, 105].forEach((s, i) => at(s, 19.95 + deltas[i]));
  coach.paint();
  const [, head, corners] = nodes.get('pm-lap-report').textContent
    .match(/^Last lap: (.*?) than your best, measured corner by corner\. (.*)\. Each figure covers/);
  return { head, corners, said: announcements.map(a => a[0]), segments: coach.status().lapReport.segments };
}

test('the lap report pairs the biggest loss with the strongest gain worth repeating (#14114)', () => {
  const mixed = cornersLine([.30, .25, -.45]);
  assert.equal(mixed.head, '0.10s slower', 'the lap total is unchanged');
  assert.equal(mixed.corners, 'Focus on Turn 1 (0.30s lost). Repeat Turn 3 (0.45s gained)');
  assert.ok(mixed.said.includes('TURN 1 COST 0.30S'), 'the live advisory still names the loss');
  assert.equal(mixed.segments.length, 3, 'the report data keeps every corner');
  assert.equal(cornersLine([.30, -.20, .25]).corners, 'Focus on Turn 1 (0.30s lost). Repeat Turn 2 (0.20s gained)', '0.20s qualifies');
});

test('with every corner gained the biggest gain leads, and nothing is called a loss (#14114)', () => {
  assert.equal(cornersLine([-.25, -.60, -.35]).corners, 'Repeat Turn 2 (0.60s gained) and Turn 3 (0.35s gained)');
  assert.equal(cornersLine([-.25, -.05, -.10]).corners, 'Repeat Turn 1 (0.25s gained)', 'a small gain is not one to repeat');
  assert.equal(cornersLine([-.05, -.15, -.10]).corners, 'Turn 2 -0.15s, Turn 3 -0.10s', 'small gains stay plain figures');
  assert.equal(cornersLine([0, -.40, 0]).corners, 'Repeat Turn 2 (0.40s gained)', 'an even corner is not a loss');
});

test('without a gain of 0.20s the lap report keeps its two worst corners (#14114)', () => {
  assert.equal(cornersLine([.30, .25, -.15]).corners, 'Turn 1 +0.30s, Turn 2 +0.25s');
  assert.equal(cornersLine([.30, -.15, .25]).corners, 'Turn 1 +0.30s, Turn 3 +0.25s');
  assert.equal(cornersLine([.10, .40, .20]).corners, 'Turn 2 +0.40s, Turn 3 +0.20s');
});

test('a teleport cannot invent a segment, and a faster lap reads as faster', () => {
  const { coach, c, G, tick, enable, announcements } = fixture(); enable();
  const at = lapDriver({ c, G, tick });
  c.s = 0; tick(.05); at(105);
  tick(5); c.s = 905; tick(.05);        // a practice retry: 800 m of arc in one frame
  at(105, 21);
  assert.equal(coach.status().lapReport, null, 'the jumped lap produced no report');
  // …and the next clean lap reports normally, faster than the reference this time.
  at(505, 19); at(985, 19); at(105, 19);
  const report = coach.status().lapReport;
  assert.ok(report, 'the lap after the teleport is measured');
  assert.ok(report.total < 0, `total ${report.total} is a gain`);
  assert.equal(announcements.filter(a => /COST/.test(a[0])).length, 0, 'nothing is announced when no corner cost 0.2s');
});

test('only a Time Trial lap is measured, and a caution lap is dropped rather than charged to a corner', () => {
  // A race measures against whatever ghost the last Time Trial loaded.
  { const { coach, c, G, tick, enable } = fixture(); enable(); G.timeTrial = false;
    const at = lapDriver({ c, G, tick });
    c.s = 0; tick(.05); at(105); at(505, 21); at(985, 20); at(105, 23);
    assert.equal(coach.status().lapReport, null, 'a race lap was measured against a Time Trial ghost'); }
  // A safety car mid-lap: its 20 s are the neutralisation, not turn 2.
  { const { coach, c, G, tick, enable, announcements } = fixture(); enable();
    const at = lapDriver({ c, G, tick });
    c.s = 0; tick(.05); at(105); at(505, 21);
    G.cautionLevel = () => 3; tick(.05); G.cautionLevel = () => 0;
    at(985, 40); at(105, 23);
    assert.equal(coach.status().lapReport, null, 'the caution lap produced a report');
    assert.equal(announcements.filter(a => /COST/.test(a[0])).length, 0);
    at(505, 20); at(985, 20); at(105, 20);
    assert.ok(coach.status().lapReport, 'the next clean lap is measured'); }
});

test('checkpoint messages name the practice goal, and the pause menu lists attempts and the saved best', () => {
  const { coach, ins, announcements, nodes } = fixture();
  assert.equal(coach.mark(), true); assert.match(announcements.at(-1)[0], /^PRACTICE: FREE PRACTICE — LAPS NOT SAVED$/);
  assert.equal(coach.retry(), true); assert.match(announcements.at(-1)[0], /^TRY AGAIN: FREE PRACTICE$/);
  ins.attempts = () => [{ clean: false, score: 3, reason: 'left the track' }, { clean: true, score: 2.5 }, { clean: true, score: 2.1 }];
  ins.mastery = () => ({ best: 1.9, completed: 4 });
  ins.summary = () => ({ lastDrill: { mode: 'free', clean: false, reason: 'left the track' } });
  coach.paint();
  assert.match(nodes.get('pm-drill-status').textContent, /retry suggested · left the track\. This session: 3 attempts, 2 clean, best 2\.1s\. Saved best: 1\.9s over 4 clean runs\.$/);
  ins.attempts = () => []; ins.mastery = () => null; ins.summary = () => ({ lastDrill: null });
  coach.paint();
  assert.equal(nodes.get('pm-drill-status').textContent, 'Repeat any section at your own pace.');
});

test('retry puts the pit plan back: replan() mutates it in place, so it rides in the checkpoint with tyre and pitNext', () => {
  const { coach, G, c } = fixture();
  G.cars = [c];
  c.pitPlan = { seq: ['medium', 'hard'], lapsAt: [10], stops: 1, loadK: 1 };
  assert.equal(coach.mark(), true);
  // pit-lane.js replan(): plan.seq / lapsAt / stops / loadK are reassigned on the live object.
  c.pitPlan.seq = ['medium', 'soft', 'hard']; c.pitPlan.lapsAt = [4, 9]; c.pitPlan.stops = 2; c.pitPlan.loadK = 2;
  assert.equal(coach.retry(), true);
  assert.equal(JSON.stringify(c.pitPlan), JSON.stringify({ seq: ['medium', 'hard'], lapsAt: [10], stops: 1, loadK: 1 }), 'the plan the checkpoint saw');
  c.pitPlan.lapsAt[0] = 3;   // a second attempt mutates the restored plan: the checkpoint must not alias it
  assert.equal(coach.retry(), true);
  assert.deepEqual(JSON.parse(JSON.stringify(c.pitPlan.lapsAt)), [10], 'the saved plan is a copy');
  c.pitPlan = null;
  assert.equal(coach.retry(), true);
  assert.equal(JSON.stringify(c.pitPlan), JSON.stringify({ seq: ['medium', 'hard'], lapsAt: [10], stops: 1, loadK: 1 }));
});

test('practice guidance says retry and rewind restore the grid and race clock', () => {
  const { coach, nodes } = fixture();
  assert.equal(coach.mark(), true);
  coach.paint();
  const live = nodes.get('pm-practice-state').textContent;
  assert.match(live, /restores the saved grid, race clock and practice goal/);
  assert.match(live, /steps the grid and race clock back/);
  assert.doesNotMatch(live, /your car only|not the others/);
  const shell = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  assert.match(shell, /restores the saved grid, race clock and practice goal/);
  assert.match(shell, /solo race or qualifying session can use checkpoints[\s\S]{0,160}ARM PRACTICE/);
  assert.doesNotMatch(shell, /does not rewind the race clock|Checkpoints are unavailable in races|other cars keep the ground/);
});

test('brief transients and suspended frames cannot trigger a tip; sustained evidence can', () => {
  const { coach, tick, enable, c, announcements } = fixture(); enable();
  tick(.3, braking); tick(.1, { brakeDemand: 0 }); tick(.3, braking);
  assert.equal(announcements.length, 0);
  tick(.2); assert.equal(announcements.length, 1);
  assert.equal(announcements[0][2], 'coach');
  assert.equal(coach.feedback().latest.id, 'trail');
  assert.equal(coach.status().coach.total, 1);
  const savedCar = JSON.stringify(c); tick(.3); assert.equal(JSON.stringify(c), savedCar);
  coach.reset(); Object.assign(c, braking); coach.update(30);
  assert.equal(coach.feedback().total, 0);
});

test('global spacing and per-tip cooldown prevent repeated reminders', () => {
  const { coach, tick, enable, announcements } = fixture(); enable();
  tick(.5, braking); assert.equal(announcements.length, 1);
  tick(7, { ...rear, brakeDemand: 0, throttleDemand: 1 }); assert.equal(announcements.length, 1);
  tick(2); assert.equal(announcements.length, 2);
  tick(18, { rearUtil: 0, slipRear: 0, ...braking }); assert.equal(announcements.length, 2);
  tick(4); assert.equal(announcements.length, 3);
  assert.equal(coach.feedback().counts.find(r => r.id === 'trail').count, 2);
});

test('cautions and race messages discard pending evidence rather than queue a stale tip', () => {
  for (const block of ['message', 'caution', 'contact']) {
    const { coach, G, c, tick, enable, announcements } = fixture(); enable(); tick(.4, braking);
    if (block === 'message') G.announceBusy = true;
    if (block === 'caution') { G.cautionInfo = () => ({ level: 1 }); G.cautionLevel = () => 1; }
    if (block === 'contact') c.contactT = .5;
    tick(2); assert.equal(coach.feedback().state, 'waiting'); assert.equal(announcements.length, 0);
    G.announceBusy = false; G.cautionInfo = () => ({ level: 0 }); G.cautionLevel = () => 0; c.contactT = 0;
    tick(.2); assert.equal(announcements.length, 0);
    tick(.3); assert.equal(announcements.length, 1);
  }
});

test('pause, pits, finish and retirement suppress coaching, and toggle resets pending evidence', () => {
  for (const fields of [{ paused: true }, { pitState: 'box' }, { finished: true }, { retired: true }]) {
    const { coach, G, c, tick, enable, announcements } = fixture(); enable();
    if ('paused' in fields) G.paused = true; else Object.assign(c, fields);
    tick(2, braking); assert.equal(announcements.length, 0);
    assert.notEqual(coach.feedback().state, 'watching');
  }
  const { coach, tick, enable, announcements } = fixture(); enable(); tick(.4, braking);
  coach.toggle(); coach.toggle(); tick(.2); assert.equal(announcements.length, 0);
  tick(.3); assert.equal(announcements.length, 1);
});

test('feedback snapshots cannot corrupt session counts; reset clears history but keeps the preference', () => {
  const { coach, tick, enable, nodes } = fixture(); enable(); tick(.5, braking);
  const view = coach.feedback(); view.latest.text = 'changed'; view.counts[0].count = 999;
  assert.equal(coach.feedback().total, 1); assert.notEqual(coach.feedback().latest.text, 'changed');
  coach.paint(); assert.match(nodes.get('pm-coach-tip').textContent, /Release the brake gradually/);
  assert.match(nodes.get('pm-coach-summary').textContent, /1 tip recorded/);
  coach.reset(); assert.equal(coach.feedback().total, 0); assert.equal(coach.feedback().latest, null);
  assert.equal(coach.feedback().enabled, true);
});

test('coasting advice allows cornering and a deliberate lift behind traffic, including over the line', () => {
  const { coach, G, c } = fixture();
  Object.assign(c, { s: 980, x: 0, throttleDemand: 0, speed: 60 });
  assert.match(coach.advice(c), /COASTING/);
  c.lateralAccel = 8; assert.equal(coach.advice(c), '');
  c.lateralAccel = 0; c.steerAngle = .1; assert.equal(coach.advice(c), '');
  c.steerAngle = 0;
  G.cars = [c, { s: 10, x: 0 }]; assert.equal(coach.advice(c), '');
  G.cars[1].s = 200; assert.match(coach.advice(c), /COASTING/);
});

test('coach yields to alongside traffic and does not accumulate evidence while paused', () => {
  const { coach, G, tick, enable } = fixture(); enable();
  G.raceRadio = { trafficBusy: () => true };
  tick(2, braking); assert.equal(coach.feedback().total, 0);
  assert.equal(coach.feedback().state, 'waiting');
  G.raceRadio.trafficBusy = () => false;
  tick(.3); G.paused = true; tick(30); G.paused = false;
  tick(.1); assert.equal(coach.feedback().total, 0, 'pause is not sustained braking evidence');
  tick(.15); assert.equal(coach.feedback().total, 1);
});

test('repeated corner mistakes earn a next-lap approach reminder without adding mistakes', () => {
  const { coach, G, c, tick, enable, announcements } = fixture(); enable();
  G.timeTrial = false;
  Object.assign(c, { s: 500, lap: 1 });
  tick(.6, braking);
  tick(31, { brakeDemand: 0, steerAngle: 0, axEstSm: 0 });
  c.lap = 2; tick(.6, braking);
  assert.equal(coach.feedback().total, 2);
  tick(9, { brakeDemand: 0, steerAngle: 0, axEstSm: 0 });
  Object.assign(c, { lap: 3, s: 300 });
  tick(.6);
  assert.match(announcements.at(-1)[0], /TURN 2 — RELEASE THE BRAKE AS YOU TURN/);
  assert.equal(coach.feedback().latest.reminder, true);
  assert.equal(coach.feedback().reminders, 1);
  assert.equal(coach.feedback().total, 2);
  tick(31); assert.equal(coach.feedback().reminders, 1, 'one reminder per turn per lap');
  coach.reset(); assert.equal(coach.feedback().reminders, 0);
});

test('approach reminders find the next apex across the line without sorting the track', () => {
  const { coach, G, c, tick, enable, announcements } = fixture(); enable();
  G.timeTrial = G.practice = false;
  let sorts = 0;
  class Turns extends Array {
    sort(compare) { sorts++; return super.sort(compare); }
  }
  G.track.def.turns = Turns.from({ length: 20 }, (_, i) => .1 + i * .04);
  Object.assign(c, { s: 100, lap: 1 });
  tick(.6, braking);
  tick(31, { brakeDemand: 0, steerAngle: 0, axEstSm: 0 });
  c.lap = 2; tick(.6, braking);
  tick(9, { brakeDemand: 0, steerAngle: 0, axEstSm: 0 });
  Object.assign(c, { lap: 3, s: 900 }); // 200 m to turn 1 at 60 m/s
  tick(.6);
  assert.equal(announcements.at(-1)[0], 'TURN 1 — RELEASE THE BRAKE AS YOU TURN');
  assert.equal(coach.feedback().reminders, 1);
  assert.equal(sorts, 0);
});

test('lap-loss feedback waits for traffic and braking to clear', () => {
  const { coach, G, c, tick, enable, announcements } = fixture(); enable();
  const at = lapDriver({ c, G, tick });
  c.s = 0; tick(.05); at(105); at(505, 21); at(985, 20);
  G.raceRadio = { trafficBusy: () => true };
  at(105, 23);
  assert.ok(coach.status().lapReport);
  assert.equal(announcements.length, 0);
  G.raceRadio.trafficBusy = () => false; c.brakeDemand = .2;
  tick(.5); assert.equal(announcements.length, 0);
  c.brakeDemand = 0; tick(.1);
  assert.match(announcements.at(-1)[0], /^TURN 3 COST/);
});

test('the tyre watch names the corner eating a fast-wearing set, and which end of the car', () => {
  const { G, c, tick, enable, announcements, coach } = fixture();
  enable(); G.timeTrial = false; G.practice = false; G.tyres = { on: () => true };
  Object.assign(c, { lap: 2, s: 300, tyreStints: 0, tyreWear: 0.2, tyreWearF: 0.2, tyreWearR: 0.2, pitPlan: { loadK: 1.4 } });
  tick(0.2);                                     // the watch primes on this set
  // Turn 2 (apex at 500 m): the fronts take most of the lap's wear there.
  for (let i = 0; i < 20; i++) { c.s = 500; c.tyreWear += 0.004; c.tyreWearF += 0.006; c.tyreWearR += 0.002; tick(0.1); }
  for (let i = 0; i < 5; i++) { c.s = 300; c.tyreWear += 0.001; c.tyreWearF += 0.001; c.tyreWearR += 0.001; tick(0.1); }
  c.lap = 3; tick(0.2); tick(1);
  const said = announcements.map((a) => a[0]);
  assert.ok(said.some((m) => /TURN 2 IS EATING THE FRONTS — BRAKE EARLIER/.test(m)), said.join(' | '));
  assert.ok(coach.feedback().counts.some((r) => r.id === 'tyres'), 'logged for the debrief');
  // A set wearing AT its plan is nobody's business: nothing is said.
  const f2 = fixture(); f2.enable(); f2.G.timeTrial = false; f2.G.practice = false; f2.G.tyres = { on: () => true };
  Object.assign(f2.c, { lap: 2, s: 300, tyreStints: 0, tyreWear: 0.2, tyreWearF: 0.2, tyreWearR: 0.2, pitPlan: { loadK: 1.0 } });
  f2.tick(0.2);
  for (let i = 0; i < 20; i++) { f2.c.s = 500; f2.c.tyreWear += 0.004; f2.c.tyreWearF += 0.006; f2.tick(0.1); }
  f2.c.lap = 3; f2.tick(1.2);
  assert.ok(!f2.announcements.some((a) => /EATING/.test(a[0])), 'no tyre line at the planned rate');
});

const wakeExit = { wake: .8, _dirtyAirMul: .9, _coachAssisted: false, frontUtil: .96,
  slipFront: .12, steerAngle: .1, lateralAccel: 9, aeroX: 0, s: 100, lap: 1, prog: 100 };
test('wake exit cue requires sustained measured loss and keeps the existing quiet/repeat policy', () => {
  const { coach, tick, enable, announcements, c } = fixture();
  tick(1.2, wakeExit); assert.equal(coach.feedback().total, 0, 'opt-in only');
  enable(); tick(.9); assert.equal(coach.feedback().total, 0);
  tick(.15); assert.equal(coach.feedback().latest.id, 'wake');
  assert.match(announcements.at(-1)[0], /^WAKE COSTING FRONT GRIP — LEAVE ROOM ON EXIT$/);
  assert.equal(coach.status().dirtyAirMul, .9); assert.equal(coach.status().wake, .8);
  const motion = [c.speed, c.steerAngle, c.throttleDemand];
  tick(9); assert.equal(coach.feedback().counts.find(t => t.id === 'wake').count, 1);
  assert.deepEqual([c.speed, c.steerAngle, c.throttleDemand], motion, 'advice never drives the car');
});

for (const fields of [{ _dirtyAirMul: 1 }, { _dirtyAirMul: undefined }, { wake: .2 }, { aeroX: 1 },
  { _coachAssisted: true }, { incidentInvalidLap: true }, { dnf: 'dns' }, { pitState: 'lane' },
  { throttleDemand: 0 }, { brakeDemand: .3 }, { speed: 5 }])
  test(`wake cue suppresses unqualified evidence ${JSON.stringify(fields)}`, () => {
    const { coach, tick, enable } = fixture(); enable(); tick(1.2, { ...wakeExit, ...fields });
    assert.ok(!coach.feedback().counts.some(t => t.id === 'wake'));
  });

test('wake dwell yields to flags and traffic and respects the once-per-frame stamp', () => {
  const { coach, G, c, tick, enable } = fixture(); enable(); Object.assign(c, wakeExit);
  G.raceRadio = { trafficBusy: () => true }; tick(1.2); assert.equal(coach.feedback().total, 0);
  G.raceRadio.trafficBusy = () => false; G.cautionLevel = () => 1; tick(1.2);
  assert.equal(coach.feedback().total, 0); G.cautionLevel = () => 0;
  G._s8Stamp = 1; for (let i = 0; i < 50; i++) coach.update(.05);
  assert.equal(coach.feedback().total, 0, 'duplicate frame does not accumulate dwell');
  delete G._s8Stamp; tick(.9); assert.equal(coach.feedback().total, 0);
  tick(.1); assert.equal(coach.feedback().latest.id, 'wake');
});

test('cooling goal uses the existing selected practice control and displays its measured verdict', () => {
  const { coach, G, c, nodes } = fixture({ realInsights: true });
  G.tyres = { on: () => true, gripMul: () => c.measuredGrip }; G.pits.pickFor = () => null;
  Object.assign(c, { prog: 0, lap: 1, tyreWear: .1, tyreStints: 0, tyre: { id: 'soft' }, tyreGrain: .4, tyreBlister: .01, measuredGrip: .8 });
  assert.equal(coach.setPracticeGoal('cooling'), true);
  assert.equal(coach.mark(), true, 'explicitly arms through checkpoint button API');
  G.raceT = 1; coach.insights.update(c);
  Object.assign(c, { prog: 10, lap: 2 }); G.raceT = 2; coach.insights.update(c);
  for (let i = 1; i <= 10; i++) { c.prog = 10 + i * 100; G.raceT += 2; coach.insights.update(c); }
  Object.assign(c, { lap: 3, tyreGrain: .3, measuredGrip: .84 }); c.prog += 1; G.raceT++; coach.insights.update(c);
  coach.paint();
  assert.match(nodes.get('pm-drill-status').textContent, /Measured recovery.*Grain -10.0pp; grip \+5.0%/);
  assert.doesNotMatch(nodes.get('pm-drill-status').textContent, /best|nulls/);
});


test('WATCH pause hides pit strategy and cannot choose tyres; driving restores it', () => {
  const { coach, G, ctx, nodes } = fixture();
  let watching = true, picked = 0, selections = 0;
  G.realRace = { isWatch: () => watching };
  ctx.RealRace = { status: () => ({ watch: watching }) };
  ctx.SettingRow.disable = (row, disabled) => { if (row) row.disabled = disabled; };
  ctx.SettingRow.wire = (row, options) => { if (row) row.write = options.write; };
  for (const id of ['pm-pit-panel', 'pm-pit-choice', 'pm-pit-help', 'pm-pit-estimate']) nodes.set(id, { textContent: '' });
  G.tyres.on = () => true;
  G.pits.pickFor = () => { picked++; return { id: 'soft', code: 'C4' }; };
  G.pits.selectNext = () => selections++;
  const panelCoach = vm.runInContext('DrivingCoach', ctx).create(G);
  panelCoach.paint();
  nodes.get('pm-pit-choice').write('soft');
  G.timeTrial = false;
  G.practice = false;
  assert.equal(panelCoach.canArm(), false, 'a followed replay car cannot arm practice');
  assert.equal(panelCoach.armPractice(), false);
  G.practice = true;
  assert.equal(panelCoach.mark(), false, 'a followed replay car cannot save a checkpoint');
  assert.equal(selections, 0, 'even a retained strategy handler cannot edit replay tyres');
  assert.equal(nodes.get('pm-pit-panel').hidden, true);
  assert.equal(nodes.get('pm-pit-choice').disabled, true);
  assert.equal(picked, 0, 'WATCH does not calculate a simulated pit recommendation');
  assert.doesNotMatch(nodes.get('pm-pit-help').textContent, /AUTO will fit/);
  watching = false; panelCoach.paint();
  assert.equal(nodes.get('pm-pit-panel').hidden, false);
  assert.equal(nodes.get('pm-pit-choice').disabled, false);
  assert.match(nodes.get('pm-pit-help').textContent, /^Next tyres: soft \(C4\) · drive into pit entry$/);
  assert.equal(picked, 1);
  G.player.pitState = 'box';
  panelCoach.paint();
  assert.equal(nodes.get('pm-pit-help').textContent, 'Tyres are being fitted');
  G.tyres.on = () => false;
  panelCoach.paint();
  assert.equal(nodes.get('pm-pit-help').textContent, 'Tyre wear is off');
});

test('setup trial hook arms real unscored launch, samples equivalence and settles once through the comparison owner', () => {
  const h=fixture({realInsights:true}),{G,c,coach,ctx,tick}=h,received=[],observed=[];
  ctx.SetupTrials={active:()=>true,observe:x=>observed.push(x),record:r=>{if(!received.length)received.push(r);},invalidate(){}};
  G.records.key=()=> 'trial-test';G.setupTrialContext=()=>({unscored:true,stableWeather:true});G.practice=true;Object.assign(c,{speed:0,prog:0,lap:1,s:0,throttleDemand:0});
  assert.equal(coach.beginSetupTrial(),true);assert.equal(coach.practiceGoal(),'launch');tick(.2);tick(.3,{throttleDemand:1,speed:10,prog:5});tick(.3,{speed:51,prog:25});
  assert.equal(received.length,1);assert.equal(received[0].mode,'launch');assert.equal(received[0].clean,true);assert.ok(Number.isFinite(received[0].score));assert.ok(observed.length>0);
  G.practice=false;assert.equal(coach.beginSetupTrial(),false,'refuses a scored session');
});

test('practice pathway and energy review use fixed settings blueprints without changing assists', () => {
  const h = fixture(), dom = makeDom(); h.ctx.document = dom.document;
  const practice = dom.byId('pm-practice-panel'), review = dom.byId('pm-session-review');
  h.nodes.set('pm-practice-panel', practice); h.nodes.set('pm-session-review', review);
  const path = dom.document.createElement('details'); path.id = 'pm-practice-pathway'; practice.appendChild(path);
  const note = dom.document.createElement('p'); note.textContent = 'A self-guided checklist, not verified drill completion.'; path.appendChild(note);
  for (const mode of ['braking', 'trail', 'lap']) {
    const button = dom.document.createElement('button'); button.id = 'pm-pathway-' + mode; path.appendChild(button); h.nodes.set(button.id, button);
    const check = dom.document.createElement('input'); check.type = 'checkbox'; check.id = 'pm-pathway-check-' + mode; path.appendChild(check); h.nodes.set(check.id, check);
  }
  const box = dom.document.createElement('details'); box.id = 'pm-last-lap-energy'; review.appendChild(box);
  const text = dom.document.createElement('p'); text.id = 'pm-last-lap-energy-text'; box.appendChild(text); h.nodes.set(text.id, text);
  const before = { practice: h.G.practice, timeTrial: h.G.timeTrial };
  h.coach.paint(); assert.equal(practice.querySelector('#pm-practice-pathway'), path);
  const buttons = path.querySelectorAll('button'), checks = path.querySelectorAll('input');
  assert.equal(buttons.length, 3); buttons[1].onclick(); assert.equal(h.coach.practiceGoal(), 'trail');
  assert.deepEqual({ practice: h.G.practice, timeTrial: h.G.timeTrial }, before);
  checks[0].checked = true; h.coach.reset(); assert.equal(checks[0].checked, false);
  h.G.practice = false; h.G.timeTrial = false; h.coach.paint(); assert.ok(buttons.every(b => b.disabled));
  const card = review.querySelector('#pm-last-lap-energy'); assert.ok(card);
  assert.equal(card.querySelector('p').textContent,
    'Complete one full clean lap in stable conditions for a measured sector-by-sector review. Partial laps, pits, incidents, cautions and changed conditions are excluded.');
  h.ins.forecast = () => ({ lastLapEnergy: { lap: 2, sectors: [.1, -.05, .02], netUsed: .07 } }); h.coach.paint();
  assert.equal(card.querySelector('p').textContent,
    'Lap 2: 7.0 percentage points used. Sector 1: 10.0 percentage points used · Sector 2: 5.0 percentage points recovered · Sector 3: 2.0 percentage points used. Measured net battery change, including recovery; this does not identify why energy changed.');
  h.coach.paint(); assert.equal(review.querySelectorAll('#pm-last-lap-energy').length, 1);
});

test('retry and rewind stay silent when startDrill refuses (it already announced why)', () => {
  const { coach, G, c, ins, announcements, enable, tick } = fixture();
  Object.assign(c, { isPlayer: true, finished: false, retired: false, lap: 2, s: 800, prog: 1800 });
  G.cars = [c]; G.raceT = 100;
  assert.equal(coach.mark(), true);
  announcements.length = 0;
  ins.startDrill = () => false;
  assert.equal(coach.retry(), true);
  assert.equal(announcements.some(a => /TRY AGAIN/.test(a[0])), false, 'no TRY AGAIN after a refused drill');
  ins.startDrill = () => true;
  assert.equal(coach.retry(), true);
  assert.equal(announcements.some(a => /TRY AGAIN/.test(a[0])), true, 'control: an accepted drill still announces');
  enable(); tick(2);
  for (const [accept, expected] of [[false, false], [true, true]]) {
    announcements.length = 0; ins.startDrill = () => accept;
    assert.equal(coach.rewind(), true);
    assert.equal(announcements.some(a => /REWIND/.test(a[0])), expected, 'rewind announces only after an accepted drill');
    tick(2);
  }
});

test('saved bests print positive in each drill\'s own unit (start, slipstream and defend are stored negated)', () => {
  const { coach, ins, nodes } = fixture();
  const shown = [['start', -2], ['slipstream', -12], ['defend', -12.04]].map(([mode, best]) => {
    ins.mastery = () => ({ best, completed: 1 });
    assert.equal(coach.setPracticeGoal(mode), true);
    return nodes.get('pm-drill-status').textContent.match(/Saved best: (.*) over/)[1];
  });
  assert.deepEqual(shown, ['+2 places', '12 m closed', '12.0s held']);
});
// #7503: the trace is a fixed 600-slot ring of reused rows; every reader sees the newest 600 in time order.
test('the driving trace keeps the newest 600 samples in time order once the ring wraps', async () => {
  const { coach, c, ctx, nodes, tick, enable } = fixture();
  enable();
  const seen = [];
  for (let k = 0; k < 1600; k++) { c.speed = k; tick(.05); const r = coach.trace(); if (r.length) seen.push(r[r.length - 1]); }
  const rows = coach.trace();
  assert.equal(rows.length, 600);
  const all = [...new Map(seen.map(r => [r.time, r])).values()];   // every sample, deduped by time
  assert.ok(all.length > 700, 'the ring wrapped: ' + all.length + ' samples');
  assert.deepEqual(Array.from(rows), all.slice(-600), 'the newest 600 rows, oldest first, each row intact');
  assert.ok(rows.every((r, i) => !i || r.time > rows[i - 1].time));
  assert.notEqual(coach.trace()[0], rows[0], 'trace() hands out copies');
  let exported;
  Object.assign(ctx, { Blob, URL: { createObjectURL(b) { exported = b; return 'blob:t'; }, revokeObjectURL() {} }, setTimeout() {},
    document: { body: { appendChild() {} }, createElement: () => ({ click() {}, remove() {} }) } });
  nodes.get('pm-driving-trace').onclick();
  assert.deepEqual(JSON.parse(await exported.text()).rows, JSON.parse(JSON.stringify(rows)), 'the download reads the same time order');
  coach.reset(); assert.equal(coach.trace().length, 0);
});

// #7883 R8: the readiness gate, carved out of create() — the table the inline chain answered.
test('the coach readiness gate answers one tag per (enabled, state, player, puppet, paused, pit, busy, contact)', () => {
  const { ctx } = fixture();
  const { readiness, scoredElsewhere, championship } = vm.runInContext('DrivingCoachBody', ctx);
  const car = (o = {}) => ({ finished: false, retired: false, pitState: 'none', contactT: 0, ...o });
  const no = () => false, yes = () => true;
  const base = { enabled: true, state: 'race', player: car(), puppet: no, paused: false, busy: no };
  const rows = [
    [{ enabled: false }, 'off'],
    [{ state: 'menu' }, 'ready'], [{ state: 'count' }, 'ready'], [{ player: null }, 'ready'],
    [{ player: car({ finished: true }) }, 'complete'], [{ player: car({ retired: true }) }, 'complete'],
    [{ puppet: yes }, 'ready'], [{ puppet: yes, paused: true }, 'ready'],
    [{ paused: true }, 'paused'], [{ paused: true, player: car({ pitState: 'in' }) }, 'paused'],
    [{ player: car({ pitState: 'in' }) }, 'pit'], [{ player: car({ pitState: 'in', contactT: 1 }) }, 'pit'],
    [{ busy: yes }, 'waiting'], [{ player: car({ contactT: .1 }) }, 'waiting'],
    [{}, 'watching'],
  ];
  for (const [over, want] of rows) assert.equal(readiness({ ...base, ...over }), want, JSON.stringify(Object.keys(over)));
  // The lazy reads stay lazy: a coach that is off or out of the race never asks the radio or the replay.
  const boom = () => { throw new Error('asked too early'); };
  assert.equal(readiness({ ...base, enabled: false, puppet: boom, busy: boom }), 'off');
  assert.equal(readiness({ ...base, paused: true, busy: boom }), 'paused');
  assert.equal(readiness({ ...base, player: car({ finished: true }), puppet: boom, busy: boom }), 'complete');
  assert.equal(readiness({ ...base, player: car({ pitState: 'in' }), busy: boom }), 'pit');
  const s = (o) => ({ timeTrial: false, daily: { isActive: () => false }, netPlay: { active: () => false }, ...o });
  assert.equal(scoredElsewhere(s({})), false);
  assert.equal(scoredElsewhere(s({ timeTrial: true })), true);
  assert.equal(scoredElsewhere(s({ daily: { isActive: () => true } })), true);
  assert.equal(scoredElsewhere(s({ netPlay: { active: () => true } })), true);
  for (const [flow, want] of [['season', true], ['career', true], ['quick', false], [undefined, false]]) assert.equal(championship(flow), want, String(flow));
});

test('#14019 N8: an empty Session Review list says so in a <p> after the <ol>, never as list item 1', () => {
  const h = fixture(), dom = makeDom(); h.ctx.document = dom.document;
  const review = dom.byId('pm-session-review'), ol = dom.document.createElement('ol'); ol.id = 'pm-incident-log'; review.appendChild(ol);
  h.nodes.set('pm-incident-log', ol);
  h.coach.paint();
  assert.equal(ol.children.length, 0, 'the empty state is not an <li> in the <ol>');
  const empty = review.querySelectorAll('p').find(p => p.getAttribute('data-help') === 'keep');
  assert.ok(empty && !empty.hidden, 'a visible <p> beside the list');
  assert.equal(empty.textContent, 'No incidents yet — penalties, contact, off-track moments and pit phases appear here as they happen.');
  assert.equal(empty.getAttribute('data-help'), 'keep', 'MENU HELP off must not hide the empty state');
  h.ins.journal = () => [{ time: 1.25, text: 'Track limits T4' }]; h.coach.paint();
  assert.equal(ol.children.length, 1); assert.equal(empty.hidden, true);
  assert.equal(review.querySelectorAll('p').filter(p => p.getAttribute('data-help') === 'keep').length, 1, 'repaints reuse the one line');
});

test('#14216 f26: in the armable, not-yet-practice state the arming notice is written once, to #pm-practice-state', () => {
  const { coach, G, nodes } = fixture();
  nodes.set('pm-practice-help', { textContent: 'Choose a goal and save your starting point before resuming.' });
  G.timeTrial = false; G.practice = false; G.flow = 'gp';
  assert.equal(coach.canArm(), true);
  assert.equal(coach.canPractice(), false);
  coach.paint();
  const help = nodes.get('pm-practice-help').textContent, state = nodes.get('pm-practice-state').textContent;
  assert.equal(state.startsWith('Arming practice makes'), true, 'the notice sits where the buttons\' aria-describedby points');
  assert.notEqual(help, state, 'the two paragraphs never hold the same text');
  assert.equal(help, '');
  assert.equal(coach.armPractice(), true);
  coach.paint();
  assert.notEqual(nodes.get('pm-practice-help').textContent, nodes.get('pm-practice-state').textContent, 'armed: still distinct');
});

test('pause NEXT TYRES lists AUTO and one row per functional compound only (#16204)', () => {
  const ctx = vm.createContext({ Math, console, Float32Array });
  seedLog(ctx);
  ctx.window = ctx;
  for (const p of ['js/core/mat4.js', 'js/physics/consts.js', 'js/data/teams.js',
    'js/car/parts.js', 'js/physics/tyre-model.js', 'js/physics/ai-strategy.js', 'js/physics/ai-start.js',
    'js/physics/ai-band.js', 'js/physics/ai-drive.js', 'js/physics/ai-pitwall.js', 'js/race/sporting-regs.js',
    'js/race/pit-geom.js', 'js/race/session-kind.js', 'js/race/pit-strategy.js', 'js/race/pit-lane.js']) {
    vm.runInContext(readFileSync(new URL('../../' + p, import.meta.url), 'utf8'), ctx, { filename: absSrc(p) });
  }
  const T = vm.runInContext('TyreModel', ctx);
  const G = {
    track: { total: 5386, n: 1346, def: {} }, vTop: () => 60, lapsTarget: 25, raceWeather: 'dry', cars: [],
    trackWetness: () => 0, tyres: { on: () => true, spent: () => 0, planLaps: (life, laps) => life * laps,
      classRecord: T.classRecord, optionRecord: T.optionRecord },
  };
  const player = { local: true, human: true, code: 'YOU', speed: 40, s: 1000, lap: 3, tyre: T.classRecord('medium'),
    tyreWear: 0, pitState: 'none', pitStops: 0, pitFitted: false, pitPlan: null, tyreLog: [{ code: 'M', lap0: 0, lap1: null }] };
  G.player = player; G.cars = [player];
  const pits = vm.runInContext('PitLane', ctx).create(G);
  const all = pits.choices(player);
  const functional = (() => { const list = all, out = [], seen = new Set();
    for (const r of list) if ("SMHIW".includes(r.code) && !seen.has(r.code)) { seen.add(r.code); out.push(r); }
    return out; })();
  assert.ok(all.length > functional.length, 'the full garage catalog is larger than the strategy picker');
  assert.ok(functional.length >= 3, 'dry race exposes at least soft/medium/hard letters');
  const codes = functional.map((r) => r.code);
  assert.equal(codes.length, new Set(codes).size, 'one row per compound letter: ' + codes.join(','));
  for (const code of codes) assert.ok('SMHIW'.includes(code), code);
  const rows = [];
  const panelCtx = vm.createContext({
    RaceInsights: { create: () => ({ update() {}, reset() {}, summary: () => ({}), journal: () => [], forecast: () => null,
      network: () => null, startDrill: () => true, attempts: () => [], mastery: () => null, brakingRef: () => '' }) },
    MasteryStore: { DRILLS: { free: 'Free practice' } },
    SettingRow: { paint: (el, ...args) => { if (el) rows.push(['paint', ...args]); }, disable: () => {}, wire() {} },
    Ghost: { timeAt: () => null, bestTime: () => 60 }, PhysicsConsts: { BRAKE: 22, REVISION: 'test' },
    DrivingCoach: { GOALS: [] }, document: { createElement: () => ({}) },
  });
  for (const f of ['js/race/driving-coach-boot.js', 'js/race/coach-tips.js', 'js/race/coach-lap-tracker.js', 'js/race/driving-coach.js']) {
    vm.runInContext(readFileSync(new URL('../../' + f, import.meta.url), 'utf8'), panelCtx, { filename: absSrc(f) });
  }
  const nodes = new Map(['pm-pit-panel', 'pm-pit-help', 'pm-pit-estimate', 'pm-pit-choice'].map((id) => [id, { id, textContent: '', hidden: false }]));
  const panelG = { ...G, state: 'race', practice: false, timeTrial: false, paused: false, store: { get: (k, d) => d, set() {} },
    $: (id) => nodes.get(id) || null, fmtTime: (t) => String(t), netPlay: { active: () => false }, daily: { isActive: () => false },
    records: { invalidate() {}, config: () => ({}) }, announce: () => true, pits };
  vm.runInContext('DrivingCoachBody', panelCtx).create(panelG).paint();
  const labels = rows.find((r) => r[0] === 'paint')[2].map((pair) => pair[1]);
  assert.equal(labels[0].startsWith('AUTO'), true);
  assert.ok(!labels.some((t) => /Cadillac|Brackley|Raised Letters/i.test(t)), labels.join(' | '));
  assert.ok(labels.some((t) => t.startsWith('S · ')), labels.join(' | '));
});

test('track limits keeps the strike turn and lap while the warning card is up', () => {
  const { coach, G, tick, enable, nodes, announcements } = fixture(); enable();
  G.timeTrial = G.practice = false;
  tick(.1, { cutWarn: 0, s: 975, lap: 1, speed: 40 });
  for (const lap of [1, 2]) {
    G.announceBusy = true;
    tick(.05, { cutWarn: lap, s: 975, lap }); // Turn 3, just before the line
    tick(3.2, { s: 103, lap: lap + 1 }); // at Turn 1 when the card clears
    G.announceBusy = false; tick(.05);
    tick(31, { s: 600 });
  }
  G.paused = true; coach.paint();
  assert.match(nodes.get('pm-coach-tip').textContent, /^Turn 3: TRACK LIMITS/);
  G.paused = false;
  tick(.6, { s: 860, lap: 3 }); // both strikes were on previous laps
  assert.equal(announcements.at(-1)[0], 'TURN 3 — STAY INSIDE THE WHITE LINES');
});
