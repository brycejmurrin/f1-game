// #8620: race-mode memory census must observe tracks the in-session switch
// installs from TrackBuildClient.replay (the build worker), not only the ones
// Tracks.build / buildPaced return.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { censusInitScript, readCensus } from '../../tools/lib/mem-census.mjs';
import { summariseCensus } from '../../tools/gfx/mem-census.mjs';
import { absSrc } from '../helpers/abs-src.mjs';

// One vm entry, named for the page half it runs (vm-filename-lint).
const run = (src, context) => vm.runInContext(src, context, { filename: absSrc('tools/lib/mem-census.mjs') });

// A WeakRef whose referent the test "collects" by adding it to `freed`.
const freed = new WeakSet();
class FakeRef { constructor(v) { this.v = v; } deref() { return freed.has(this.v) ? undefined : this.v; } }

function page({ clientFirst = false } = {}) {
  const made = (id) => ({ def: { id } });
  const context = vm.createContext({
    WeakRef: FakeRef, requestAnimationFrame() {}, setInterval, clearInterval,
    Tracks: { build: (def) => made(def.id), buildPaced: async (def) => made(def.id) },
    performance: { memory: { usedJSHeapSize: 100 * 1048576 } },
    GLX: { backend: 'three', backendState: () => ({ api: 'webgpu' }) },
    renderer: { info: { memory: { geometries: 1, textures: 1, programs: 1 } }, _objects: { _renderObjects: new Map() } },
  });
  // build-client.js, as the page loads it: a classic-script const, then published on window.
  const client = `const TrackBuildClient = (function () {
      async function replay(msg, def) { return msg === 'cancel' ? null : { def }; }
      return { build: async () => 'msg', replay };
    })();
    if (typeof window !== "undefined") window.TrackBuildClient = TrackBuildClient;`;
  if (clientFirst) run('window = globalThis;' + client, context);
  run(`window = globalThis; (${censusInitScript.toString()})();`, context);
  if (!clientFirst) run(client, context);
  const read = () => JSON.parse(JSON.stringify(run(`(${readCensus.toString()})()`, context)));
  // The game's own references go through the script binding, not window.
  const replay = (id) => run(`TrackBuildClient.replay("msg", { id: ${JSON.stringify(id)} })`, context);
  return { context, read, replay };
}

const row = (cycle, track, r) => ({ step: `${cycle}:${track}`, cycle, track, heapBytes: 100 * 1048576, ...r });

test('race mode: a worker-replayed track is the one observed root, and the census passes', async () => {
  const { context, read, replay } = page();
  // Visit 1 enters from the menu on the paced build; visit 2 switches in session through the worker.
  const suzuka = await context.Tracks.buildPaced({ id: 'suzuka' });
  const first = read();
  assert.deepEqual(first.aliveTracks, ['suzuka']);
  assert.equal(first.instrumentation.replayReady, true);
  const monaco = await replay('monaco');
  assert.equal(monaco.def.id, 'monaco');
  freed.add(suzuka); // the switch dropped the old world
  const second = read();
  assert.deepEqual(second.aliveTracks, ['monaco'], 'replayed track observed (was [] before #8620)');
  freed.add(monaco);
  const o = { backend: 'three', mode: 'race', tracks: ['suzuka', 'monaco'], cycles: 1, settle: 0 };
  const s = summariseCensus(o, [row(1, 'suzuka', first), row(1, 'monaco', second)], []);
  assert.equal(s.correctness.status, 'pass', JSON.stringify(s.correctness.issues));
  assert.equal(s.verdict, 'ok');
});

test('replay observation: a cancelled replay records nothing; a leaked replayed root is reported', async () => {
  const { read, replay, context } = page();
  assert.equal(await run(`TrackBuildClient.replay("cancel", { id: "monza" })`, context), null);
  assert.deepEqual(read().aliveTracks, []);
  await replay('monza'); await replay('spa'); // monza never freed: a leak on the worker path
  const r = read();
  assert.deepEqual(r.aliveTracks, ['monza', 'spa']);
  const o = { backend: 'three', mode: 'race', tracks: ['spa'], cycles: 1, settle: 0 };
  const s = summariseCensus(o, [row(1, 'spa', { ...r, instrumentation: { tracksReady: true, replayReady: true } })], []);
  assert.equal(s.correctness.status, 'fail');
});

test('a client already loaded before the init script is wrapped once', async () => {
  const { read, replay, context } = page({ clientFirst: true });
  assert.equal(read().instrumentation.replayReady, true);
  await replay('imola');
  run(`(${censusInitScript.toString()})()`, context); // idempotent re-run
  await replay('imola');
  assert.deepEqual(read().aliveTracks, ['imola', 'imola'], 'two distinct worlds, each noted once');
});
