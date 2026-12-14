#!/usr/bin/env node
// @doc Offline VM lifecycle census: typed resource snapshots and diffs across entry, reset, cancellation and failed boot.
// @skill check-changes
import { exitIfHelp } from "../lib/cli-args.mjs";
exitIfHelp(process.argv[1]?.endsWith("/lifecycle-census.mjs") ? process.argv.slice(2) : [], "Usage: node tools/check/lifecycle-census.mjs [options]\nOffline VM lifecycle census: typed resource snapshots and diffs across entry, reset, cancellation and failed boot.\n--help prints this and exits 0.");
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evalRealRace } from '../../tests/helpers/eval-real-race.mjs';
import { parseCaptureArgs, usage, invoked } from '../shot/capture-contract.mjs';
const { createGame } = createRequire(import.meta.url)('../lib/game-vm.cjs');
export function snapshot(game, phase) {
  const resources = game.resourceSnapshot();
  const info = game.apex.info();
  return { phase, resources, state: info.state, track: info.track, owners: { raceCars: game.G.cars?.length || 0, pendingRace: !!game.G.raceAssetsPending, caution: game.apex.caution(), debris: game.apex.debris(), incident: game.apex.incident() } };
}
export function resourceDiff(before, after) {
  return Object.fromEntries(['timers', 'rafFrames', 'rejectionListeners'].map((key) => [key, after.resources[key] - before.resources[key]]));
}
/**
 * Run the same headless mode transition repeatedly.  A single clean close can
 * hide resources retained by a previous mode, so this deliberately records
 * both the live and post-close snapshots for every cycle.  The VM is not a
 * GPU profiler; this catches deterministic timer/rAF/rejection-listener
 * growth and makes a useful pre-browser soak gate.
 */
export async function lifecycleSoak({ track = 'monza', seed = 1, cycles = 1 } = {}) {
  if (!Number.isInteger(cycles) || cycles < 1 || cycles > 12) throw new Error('cycles bounds: 1..12');
  const rows = [];
  for (let cycle = 0; cycle < cycles; cycle++) {
    let game, row;
    try {
      game = await createGame({ search: '?seed=' + ((seed + cycle) >>> 0), carMeshes: false });
      const before = snapshot(game, `cycle-${cycle}-before`);
      row = { cycle, before }; rows.push(row);
      await game.race(track); game.step(2);
      const entered = snapshot(game, `cycle-${cycle}-entered`);
      game.apex.reset(0.1, 30, 0, (seed + cycle) >>> 0);
      const reset = snapshot(game, `cycle-${cycle}-reset`);
      row.entered = entered; row.reset = reset;
    } finally {
      game?.close();
      if (game && row) row.closed = snapshot(game, `cycle-${cycle}-closed`);
    }
  }
  const clean = (row) => row?.closed?.resources?.closed && row.closed.resources.timers === 0 &&
    row.closed.resources.rafFrames === 0 && row.closed.resources.rejectionListeners === 0;
  return { cycles, rows, ok: rows.length === cycles && rows.every(clean) };
}
export async function pendingWatchCancellation() {
  let release, pendingRequests = 0, launches = 0;
  const context = vm.createContext({
    F1API: { locationData: () => { pendingRequests++; return new Promise((resolve) => { release = (value) => { pendingRequests--; resolve(value); }; }); }, cancelAll() {} },
    RealRace: { launch: () => { launches++; return true; } },
    Log: { info() {}, warn() {} },
  });
  evalRealRace(context);
  const Data = vm.runInContext('DataRealRace', context);
  const tab = Data.create({ sel: { meta: { sessionKey: 987654 } }, isOpen: () => true });
  const script = { sessionKey: 987654, t0: 1700000000000, laps: 1, drivers: [{ num: 1, code: 'FIX', laps: [60], lapStart: [0] }] };
  tab.setSeat('FIX'); tab.watch(script, null, 1, false);
  for (let i = 0; i < 16 && !release; i++) await new Promise((resolve) => setImmediate(resolve));
  if (!release) throw new Error('census fixture WATCH did not create the pending request');
  const before = { pendingRequests, launches, cachedTraces: !!tab.traces() };
  tab.cancel();
  release([{ date: script.t0, x: 100, y: 100 }]);
  for (let i = 0; i < 16; i++) await new Promise((resolve) => setImmediate(resolve));
  const after = { pendingRequests, launches, cachedTraces: !!tab.traces() };
  return { path: 'DataRealRace.watch -> pending fixture F1API.locationData -> cancel -> resolve stale completion', before, after, ok: before.pendingRequests === 1 && after.pendingRequests === 0 && after.launches === 0 && !after.cachedTraces };
}
export async function lifecycleCensus(opts) {
  const rows = []; let game;
  try {
    game = await createGame({ search: '?seed=' + opts.seed, carMeshes: false, rapier: true });
    rows.push(snapshot(game, 'before-entry'));
    await game.race(opts.track); game.step(2); rows.push(snapshot(game, 'entry'));
    // The impact queue lives in the lazy debris pools. Wait for the actual WASM load.
    game.apex.debris(true);
    if (!await game.sandbox.DebrisWorld.ready()) throw new Error('Lifecycle census could not initialize Rapier debris pools');
    game.apex.reset(0.1, 30, 0, opts.seed);
    game.G.holdCaution(3, 'lifecycle-census'); game.apex.act({}, 1 / 60, 1);
    game.apex.incident({ launch: true });
    game.apex.act({}, 1 / 60, 1);
    // Queue last so the physics step that starts the incident cannot drain the burst.
    game.apex.debris({ burst: 3, sev: 8 });
    rows.push(snapshot(game, 'transient-owners-seeded'));
    game.apex.reset(0.1, 30, 0, opts.seed); rows.push(snapshot(game, 'reset'));
    game.G.resetEpisodeOwners(); rows.push(snapshot(game, 'owner-reset'));
  } finally { game?.close(); if (game) rows.push(snapshot(game, 'closed')); }
  const cancellation = await pendingWatchCancellation();
  const soak = await lifecycleSoak({ track: opts.track, seed: opts.seed, cycles: opts.cycles || 1 });
  let failure;
  try { const bad = await createGame({ track: '__census_unknown_track__', carMeshes: false }); bad.close(); failure = { rejected: false }; }
  catch (err) { failure = { rejected: true, error: err.message, resources: err.resources }; }
  const seeded = rows.find((r) => r.phase === 'transient-owners-seeded')?.owners;
  const reset = rows.find((r) => r.phase === 'reset')?.owners;
  const incidentLaunched = seeded.incident.count > 0 && seeded.incident.owned > 0;
  const resetClean = seeded.caution.level === 3 && seeded.debris.queued === 3 && incidentLaunched &&
    reset.caution.level === 0 && reset.debris.queued === 0 && reset.incident.count === 0 && reset.incident.owned === 0;
  const closed = rows.at(-1)?.resources;
  const clean = (r) => r && r.closed && r.timers === 0 && r.rafFrames === 0 && r.rejectionListeners === 0;
  return { schemaVersion: 1, mode: 'vm-no-renderer', requestedSeed: opts.seed, seed: game.apex.seed(), track: opts.track, ok: resetClean && cancellation.ok && soak.ok && clean(closed) && failure.rejected && clean(failure.resources), snapshots: rows, diffs: rows.slice(1).map((row, i) => ({ from: rows[i].phase, to: row.phase, resources: resourceDiff(rows[i], row) })), resetOwners: { ok: resetClean, incidentPhysicalLaunch: incidentLaunched ? 'exercised' : 'not-exercised' }, cancellation, soak, failedBoot: failure };
}
if (invoked(import.meta.url)) {
  try {
    const opts = parseCaptureArgs(process.argv.slice(2), 'lifecycle-census', ['--cycles']);
    if (opts.help) console.log(usage('lifecycle-census'));
    else if (opts.plan) console.log(JSON.stringify(opts, null, 2));
    else { const report = await lifecycleCensus(opts); mkdirSync(opts.out, { recursive: true }); writeFileSync(resolve(opts.out, 'census.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2)); if (!report.ok) process.exitCode = 1; }
  } catch (err) { console.error(err.message); process.exitCode = 2; }
}
