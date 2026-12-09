/* hunt-sim-coach-rewind-tyres.test.mjs — a practice RETRY / REWIND restarts the coach's tyre watch.
 *
 * tyreWatch files each tick's wear under the turn the car is at and judges the lap when c.lap changes.
 * restoreWorld() puts the cars and the clock back but left that accumulator holding the abandoned lap:
 * a restore to an earlier lap is a lap CHANGE, so the discarded partial lap was judged and the coach
 * reported "TURN n IS EATING THE FRONTS" for wear the restore had just taken away.
 *
 * The fixture is tests/unit/driving-coach.test.mjs's, trimmed to what this file drives.
 *
 * Run: node --test tests/unit/hunt-sim-coach-rewind-tyres.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { absSrc } from '../helpers/abs-src.mjs';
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
  if (realInsights) vm.runInContext(readFileSync(new URL('../../js/race/race-insights.js', import.meta.url), 'utf8'), ctx, { filename: absSrc('js/race/race-insights.js') });
  // Shell order (#4748): the FULL façade, then the LAZY_RACE_SESSION body it creates.
  // LAZY_RACE_SESSION loads the SimState registry (js/core/sim-state.js, #6860) before the body that captures through it.
  vm.runInContext(readFileSync(new URL('../../js/race/car-fields.js', import.meta.url), 'utf8'), ctx, { filename: absSrc('js/race/car-fields.js') });   // FULL: SimState reads CarFields.SNAPSHOT
  vm.runInContext(readFileSync(new URL('../../js/race/lap-record.js', import.meta.url), 'utf8'), ctx, { filename: absSrc('js/race/lap-record.js') });   // FULL: SimState's sectorValid part reads LapRecord.current() (#7931)
  vm.runInContext(readFileSync(new URL('../../js/core/sim-state.js', import.meta.url), 'utf8'), ctx, { filename: absSrc('js/core/sim-state.js') });
  for (const f of ['driving-coach-boot.js', 'coach-tips.js', 'coach-lap-tracker.js', 'driving-coach.js'])   // the body after its tip classifier (#9577 m3) and lap tracker (#9661 m2)
    vm.runInContext(readFileSync(new URL('../../js/race/' + f, import.meta.url), 'utf8'), ctx, { filename: absSrc('js/race/' + f) });
  const coach = vm.runInContext('DrivingCoach', ctx).create(G);
  const tick = (seconds, fields = {}) => {
    Object.assign(c, fields);
    for (let t = 0; t < seconds - 1e-9; t += .05) { G.raceT += .05; coach.update(.05); }
  };
  const enable = () => coach.toggle();
  return { coach, G, c, ctx, announcements, tick, enable };
}

// A practice-armed RACE with tyre wear on: the watch runs (not a Time Trial) and checkpoints are allowed.
function practiceRace() {
  const f = fixture();
  f.enable(); f.G.timeTrial = false; f.G.practice = true; f.G.tyres = { on: () => true };
  Object.assign(f.c, { isPlayer: true, finished: false, retired: false, lap: 4, s: 900, prog: 4900,
    tyreStints: 0, tyreWear: 0.2, tyreWearF: 0.2, tyreWearR: 0.2, pitPlan: { loadK: 1.4 } });
  f.G.cars = [f.c]; f.G.raceT = 100;
  return f;
}
// Turn 2 (apex at 500 m) takes most of this lap's wear, fronts first: the shape the watch reports.
function eatTurn2(f) {
  for (let i = 0; i < 20; i++) { f.c.s = 500; f.c.tyreWear += 0.004; f.c.tyreWearF += 0.006; f.c.tyreWearR += 0.002; f.tick(0.1); }
  for (let i = 0; i < 5; i++) { f.c.s = 300; f.c.tyreWear += 0.001; f.c.tyreWearF += 0.001; f.c.tyreWearR += 0.001; f.tick(0.1); }
}
const eating = (f) => f.announcements.map((a) => a[0]).filter((m) => /EATING/.test(m));

test('a retry back across the line does not judge the abandoned lap', () => {
  const f = practiceRace(), { c, coach, tick } = f;
  tick(0.2);                                     // the watch primes on lap 4
  assert.equal(coach.mark(), true, 'checkpoint on lap 4');
  c.lap = 5; c.s = 20; tick(0.2);                // across the line: lap 4 had no wear to judge
  eatTurn2(f);                                   // most of lap 5 driven…
  assert.deepEqual(eating(f), [], 'nothing is said mid-lap');
  assert.equal(coach.retry(), true);             // …and thrown away
  assert.equal(c.lap, 4, 'the world is back on lap 4');
  tick(2);
  assert.deepEqual(eating(f), [], 'the discarded lap is not reported');
  assert.ok(!coach.feedback().counts.some((r) => r.id === 'tyres'), 'and not logged for the debrief');
});

test('after a retry the watch still reports the lap that IS driven', () => {
  const f = practiceRace(), { c, coach, tick } = f;
  tick(0.2);
  assert.equal(coach.mark(), true);
  c.lap = 5; c.s = 20; tick(0.2);
  assert.equal(coach.retry(), true);
  tick(0.2);                                     // primes again on the restored lap 4
  eatTurn2(f);
  c.lap = 5; tick(0.2); tick(1);
  assert.equal(eating(f).length, 1, eating(f).join(' | '));
  assert.match(eating(f)[0], /TURN 2 IS EATING THE FRONTS/);
});
