import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { absSrc } from "../helpers/abs-src.mjs";
import { seedGameAudioSignalBridge } from "../helpers/game-audio-signal-bridge.mjs";
const root = path.resolve(new URL('../..', import.meta.url).pathname);
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const copy = (v) => JSON.parse(JSON.stringify(v));
test('Spotify actual input invalidates pending searches synchronously, including clear', async () => {
  const src = read('js/audio/spotify.js'), pending = [], timers = new Map(); let input, seq = 0;
  const ctx = vm.createContext({ sessionGen: 1, searchRevision: 0, searchHoldUntil: 0, pollHoldUntil: 0, document: {}, URLSearchParams, results: [], searchT: null, closeTracks() {}, render() {}, encodeURIComponent, readJson: (r) => Promise.resolve().then(() => r.json()).catch(() => null), api: () => new Promise((resolve) => pending.push(resolve)), on: (id, event, fn) => { input = fn; }, setTimeout: (fn) => { timers.set(++seq, fn); return seq; }, clearTimeout: (id) => timers.delete(id) });
  vm.runInContext(src.slice(src.indexOf('  function searchPlaylists(q'), src.indexOf('  function playUri(uri) {')) + src.slice(src.indexOf('    on("sp-search", "input",'), src.indexOf('    on("as-sp-play", "click",')), ctx);
  const fire = () => { const list = [...timers.values()]; timers.clear(); list.forEach((fn) => fn()); };
  const resolve = async (i, name) => { pending[i]({ ok: true, json: () => Promise.resolve({ playlists: { items: [{ name, uri: "spotify:playlist:" + name }] } }) }); for (let j = 0; j < 10; j++) await Promise.resolve(); };
  input({ target: { value: 'old' } }); fire(); input({ target: { value: 'new' } }); await resolve(0, 'OLD'); assert.equal(ctx.results.length, 0, 'stale response during debounce is ignored');
  fire(); input({ target: { value: '' } }); assert.equal(ctx.results.length, 0); await resolve(1, 'REAPPEARED'); assert.equal(ctx.results.length, 0);
});
test('race mix audition respects disabled buses and cancels all owned work at Stop or mute', () => {
  let next = 0; const timers = new Map(), calls = []; let sound = true;
  const ctx = vm.createContext({ setTimeout: (fn) => { timers.set(++next, fn); return next; }, clearTimeout: (id) => timers.delete(id) }); vm.runInContext(read('js/audio/race-mix-audition.js'), ctx, { filename: absSrc("js/audio/race-mix-audition.js") }); const A = vm.runInContext('RaceMixAudition', ctx);
  assert.equal(vm.runInContext('globalThis.RaceMixAudition', ctx), A, 'RaceMixAudition is a global, not a script-scoped const (#11285)');
  let engineGeneration = 0;
  const audio = { enginePlaybackGeneration: () => engineGeneration, stopEngineIfGeneration(g) { if (g !== engineGeneration) return false; ++engineGeneration; calls.push('engine-stop'); return true; }, enabled: () => sound, init() {}, debug: () => ({ engineOn: false }), currentTrackId: () => 'already-playing', musicBackend: () => null, startEngine: () => { ++engineGeneration; calls.push('engine-start'); }, stopEngine: () => { ++engineGeneration; calls.push('engine-stop'); }, setEngine() {}, setSkid() {}, startMusic: () => calls.push('music-start'), stopMusic: () => calls.push('music-stop') };
  const store = { get: (key, d) => key === 'sfx' || key === 'radioVoice' ? false : d };
  assert.equal(A.start({ audio, store, soundOn: () => sound }), true); assert.deepEqual(calls, []); A.stop(); assert.equal(timers.size, 0);
  assert.equal(A.start({ audio, store: { get: (k, d) => d }, soundOn: () => sound }), true); assert.deepEqual(calls, ['engine-start']); sound = false; [...timers.values()][0](); assert.equal(A.active(), false); assert.ok(calls.includes('engine-stop')); assert.equal(timers.size, 0);
});
test('race mix auditions the kerb at steady speed and releases before shifting', () => {
  const timers = new Map(), frames = [];
  const ctx = vm.createContext({ setTimeout(fn, ms) { timers.set(fn, ms); return fn; }, clearTimeout(fn) { timers.delete(fn); } });
  vm.runInContext(read('js/audio/race-mix-audition.js'), ctx, { filename: absSrc("js/audio/race-mix-audition.js") });
  const audio = { enabled: () => true, init() {}, startEngine() {}, stopEngineIfGeneration() {}, enginePlaybackGeneration: () => 1,
    setEngine(rev, boost, off, speed, gear, physics) { frames.push([speed, gear, !!physics?.onKerb]); }, setSkid() {} };
  assert.equal(ctx.RaceMixAudition.start({ audio }), true);
  for (const [fire, ms] of [...timers].sort((a, b) => a[1] - b[1])) if (ms <= 1200) fire();
  assert.deepEqual(frames[0], [0.45, 4, false]);
  assert.deepEqual(frames[1], [0.45, 4, true]);
  assert.deepEqual(frames.at(-2), [0.45, 4, false]);
  assert.deepEqual(frames.at(-1), [0.8, 6, false]);
  ctx.RaceMixAudition.stop();
  assert.equal(timers.size, 0);
});
test('uploaded-track playback failures skip normally and report only the current track; success clears health', async () => {
  const states = [], media = [];
  const ctx = vm.createContext({ Log: { info() {}, warn() {} }, MusicLib: { playbackStatus: (id, state) => states.push([id, state.state]) }, localStorage: { getItem: () => '1' }, document: { hidden: false }, Audio: function () { const el = { play: () => Promise.resolve(), pause() {}, load() {}, removeAttribute() {} }; media.push(el); return el; } });
  vm.runInContext(read('js/audio/soundtrack.js'), ctx, { filename: absSrc("js/audio/soundtrack.js") });
  const graph = { state: 'running', createGain: () => ({ gain: { value: 1, setTargetAtTime() {} }, connect() {} }), createMediaElementSource: () => ({ connect() {} }) };
  ctx.host = { context: () => graph, master: () => ({}), clamp01: (v) => Math.max(0, Math.min(1, v)), now: () => 0, enabled: () => true, engineRunning: () => false, sfxOk: () => true };
  const S = vm.runInContext('GameAudioSoundtrack.create(host)', ctx);
  S.addTracks([{ id: 'user:1', name: 'bad', url: 'blob:bad' }, { id: 'user:2', name: 'good', url: 'blob:good' }]); S.setMusicSource('user'); S.playTrackId('user:1');
  media[0].onerror(); assert.deepEqual(states[0], ['user:1', 'failed']); assert.equal(S.currentTrackId(), 'user:2');
  media[0].onplaying(); assert.deepEqual(states.at(-1), ['user:2', 'playing']); S.stopMusic();
});
test('music library health is scoped to an existing upload and focused Retry does not affect another row', async () => {
  const played = [], ctx = vm.createContext({ Log: { info() {}, warn() {} }, GameAudio: { addTracks() {}, tracks: () => [], playTrackId: (id) => { played.push(id); return true; } }, document: { readyState: 'loading', getElementById: () => null, addEventListener() {} }, URL: { createObjectURL: () => 'blob:upload', revokeObjectURL() {} }, setTimeout, clearTimeout,
    indexedDB: { open() { const request = {}; queueMicrotask(() => { request.result = { close() {}, transaction: () => ({ objectStore: () => ({ getAll() { const r = {}; queueMicrotask(() => { r.result = [{ id: 1, name: 'bad', blob: {}, size: 10 }, { id: 2, name: 'other', blob: {}, size: 10 }]; r.onsuccess(); }); return r; } }) }) }; request.onsuccess(); }); return request; } } });
  ctx.window = ctx;
  seedGameAudioSignalBridge(ctx);
  vm.runInContext(read('js/audio/music-db.js'), ctx, { filename: absSrc('js/audio/music-db.js') }); vm.runInContext(read('js/audio/music-lib.js'), ctx, { filename: absSrc("js/audio/music-lib.js") }); const L = ctx.MusicLib; await L.init();
  assert.equal(L.playbackStatus('user:unknown', { state: 'failed' }), false);
  L.playbackStatus('user:1', { state: 'failed', reason: 'unsupported format' }); L.playbackStatus('user:2', { state: 'failed', reason: 'unavailable' });
  assert.equal(L.health('user:1').reason, 'unsupported format'); L.retry('user:1'); assert.deepEqual(played, ['user:1']); assert.equal(L.health('user:1'), null); assert.equal(L.health('user:2').state, 'failed');
  L.playbackStatus('user:2', { state: 'playing' }); assert.equal(L.health('user:2'), null);
});
function auditionMusicHarness() {
  const timers = new Map(), media = []; let timerId = 0;
  const graph = { state: 'running', createGain: () => ({ gain: { value: 1, setTargetAtTime() {} }, connect() {} }), createMediaElementSource: () => ({ connect() {} }) };
  const ctx = vm.createContext({ Log: { info() {}, warn() {} }, localStorage: { getItem: () => '1' }, document: { hidden: false }, Audio: function () { const el = { play: () => Promise.resolve(), pause() {}, load() {}, removeAttribute() {} }; media.push(el); return el; }, setTimeout: (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; }, clearTimeout: (id) => timers.delete(id) });
  vm.runInContext(read('js/audio/soundtrack.js') + '\n' + read('js/audio/race-mix-audition.js'), ctx);
  ctx.host = { context: () => graph, master: () => ({}), clamp01: (v) => Math.max(0, Math.min(1, v)), now: () => 0, enabled: () => true, engineRunning: () => false, sfxOk: () => true };
  const S = vm.runInContext('GameAudioSoundtrack.create(host)', ctx), A = vm.runInContext('RaceMixAudition', ctx);
  S.addTracks([{ id: 'user:1', name: 'one', url: 'blob:one' }, { id: 'user:2', name: 'two', url: 'blob:two' }]); S.setMusicSource('user');
  const audio = { enabled: () => true, init() {}, debug: () => ({ engineOn: false }), currentTrackId: S.currentTrackId, musicBackend: S.musicBackend, startMusic: S.startMusic, stopMusic: S.stopMusic, musicPlaybackGeneration: S.musicPlaybackGeneration, stopMusicIfGeneration: S.stopMusicIfGeneration };
  const start = () => A.start({ audio, store: { get: (key, d) => key === 'sfx' ? false : key === 'music' ? true : d } });
  return { A, S, media, timers, start };
}
test('audition Stop leaves a later manual track action playing, even when selecting the same track id', () => {
  for (const id of ['user:2', 'user:1']) {
    const { A, S, timers, start } = auditionMusicHarness(); assert.equal(start(), true); assert.equal(S.currentTrackId(), 'user:1');
    S.playTrackId(id); A.stop(); assert.equal(S.currentTrackId(), id); assert.equal(timers.size, 0); S.stopMusic();
  }
});
test('audition ownership spans automatic playlist advancement but not a later manual skip or source choice', () => {
  { const { A, S, media, start } = auditionMusicHarness(); start(); const generation = S.musicPlaybackGeneration(); media[0].onended(); assert.equal(S.currentTrackId(), 'user:2'); assert.equal(S.musicPlaybackGeneration(), generation); A.stop(); assert.equal(S.currentTrackId(), null, 'automatically advanced audition music still stops'); }
  for (const action of [(S) => S.skipTrack(), (S) => S.setMusicSource('builtin')]) {
    const { A, S, start } = auditionMusicHarness(); start(); action(S); const selected = S.currentTrackId(); A.stop(); assert.equal(S.currentTrackId(), selected); S.stopMusic();
  }
});
test('audition deadline cancels its own playback and pending timers while preserving later user playback', () => {
  for (const takeover of [false, true]) {
    const { S, timers, start } = auditionMusicHarness(); start(); if (takeover) S.playTrackId('user:2');
    [...timers.values()].find((t) => t.ms === 6000).fn(); assert.equal(S.currentTrackId(), takeover ? 'user:2' : null); assert.equal(timers.size, 0); S.stopMusic();
  }
});
// Audit W19 (2026-11-09): Safari evicts best-effort storage (7 days without interaction, webkit.org/blog/10218;
// storage pressure, webkit.org/blog/14403), so MY TRACKS asks navigator.storage.persist() once after a track lands.
function musicLibHarness(storage) {
  const rows = [];
  const req = (fill) => { const r = {}; queueMicrotask(() => { fill(r); r.onsuccess && r.onsuccess(); }); return r; };
  const db = { close() {}, objectStoreNames: { contains: () => true }, transaction() {
    const t = {}; const store = { getAll: () => req((r) => { r.result = rows.slice(); }), add(rec) { const r = req((x) => { rec.id = rows.length + 1; rows.push(rec); x.result = rec.id; }); queueMicrotask(() => queueMicrotask(() => t.oncomplete && t.oncomplete())); return r; } };
    t.objectStore = () => store; return t; } };
  const ctx = vm.createContext({ Log: { info() {}, warn() {} }, GameAudio: { addTracks() {}, tracks: () => [] }, document: { readyState: 'loading', getElementById: () => null, addEventListener() {} }, URL: { createObjectURL: () => 'blob:u', revokeObjectURL() {} }, setTimeout, clearTimeout, queueMicrotask,
    navigator: storage === undefined ? {} : { storage }, indexedDB: { open() { const r = {}; queueMicrotask(() => { r.result = db; r.onsuccess(); }); return r; } } });
  ctx.window = ctx;
  seedGameAudioSignalBridge(ctx);
  vm.runInContext(read('js/audio/music-db.js'), ctx, { filename: absSrc('js/audio/music-db.js') }); vm.runInContext(read('js/audio/music-lib.js'), ctx, { filename: absSrc("js/audio/music-lib.js") });
  return ctx.MusicLib;
}
test('MY TRACKS asks for persistent storage once, after the first saved track, and survives its absence', async () => {
  let asks = 0;
  const L = musicLibHarness({ persist: () => { asks++; return Promise.resolve(false); } });
  await L.init();
  assert.equal(asks, 0, 'opening the library asks nothing');
  const song = (n) => ({ name: n + '.mp3', type: 'audio/mpeg', size: 1000 + n.length });
  const r = await L.add([song('one')]);
  assert.equal(r.added, 1);
  assert.equal(asks, 1, 'the first saved track asks for persistence');
  await L.add([song('two'), song('three')]);
  assert.equal(asks, 1, 'once per page, refusal or not');
  const N = musicLibHarness(undefined); await N.init();
  assert.equal((await N.add([song('four')])).added, 1, 'no StorageManager: the upload still lands');
  assert.doesNotMatch(read('js/audio/music-lib.js').slice(0, 600), /forever/, 'the header no longer promises forever');
});

test('audition: music setting unset defaults to OFF, matching game.js (#6886 row 12)', () => {
  const { A, S } = auditionMusicHarness();
  A.start({ audio: { enabled: () => true, init() {}, debug: () => ({ engineOn: false }), currentTrackId: S.currentTrackId, musicBackend: S.musicBackend, startMusic: S.startMusic, stopMusic: S.stopMusic, musicPlaybackGeneration: S.musicPlaybackGeneration, stopMusicIfGeneration: S.stopMusicIfGeneration }, store: { get: (key, d) => key === 'sfx' ? false : d } });
  assert.equal(S.currentTrackId(), null, 'an empty store must not start music');
  A.stop();
});
test('soundtrack: SOUND OFF refuses playTrackId (#6886 row 7)', () => {
  let on = true; const ctx = vm.createContext({ Log: { info() {}, warn() {} }, document: { hidden: false }, Audio: function () { return { play: () => Promise.resolve(), pause() {}, load() {}, removeAttribute() {} }; }, setTimeout, clearTimeout });
  vm.runInContext(read('js/audio/soundtrack.js'), ctx, { filename: absSrc('js/audio/soundtrack.js') });
  ctx.host = { context: () => ({ state: 'running', createGain: () => ({ gain: { value: 1, setTargetAtTime() {} }, connect() {} }), createMediaElementSource: () => ({ connect() {} }) }), master: () => ({}), clamp01: (v) => v, now: () => 0, enabled: () => on, engineRunning: () => false, sfxOk: () => true };
  const T = vm.runInContext('GameAudioSoundtrack.create(host)', ctx);
  T.addTracks([{ id: 'user:1', name: 'one', url: 'blob:one' }]); T.setMusicSource('user'); T.setMusicEnabled(true); T.stopMusic();
  on = false;
  assert.equal(T.playTrackId('user:1'), false); assert.equal(T.currentTrackId(), null);
  on = true; assert.equal(T.playTrackId('user:1'), true);
});

// #9274 m3 characterization: MY TRACKS' IndexedDB contract (name, version,
// object store and its key, one transaction per operation and its mode, the
// stored record shape) through a fake IDB whose disk outlives a MusicLib
// instance, so a second boot reads back what the first one wrote.
function fakeIdb() {
  const disk = { stores: new Map(), opens: [], txs: [], closes: 0, dbs: [], failNextTx: null };
  const later = (fn) => queueMicrotask(fn);
  function makeDb() {
    const db = {
      objectStoreNames: { contains: (n) => disk.stores.has(n) },
      createObjectStore(n, opts) { disk.stores.set(n, { opts: { ...opts }, rows: new Map(), next: 1 }); },
      close() { disk.closes++; },
      transaction(name, mode) {
        if (disk.failNextTx) { const e = disk.failNextTx; disk.failNextTx = null; throw e; }
        disk.txs.push([name, mode]);
        const s = disk.stores.get(name), t = {};
        const req = (fill) => { const r = {}; later(() => { fill(r); if (r.onsuccess) r.onsuccess(); }); return r; };
        const done = () => later(() => later(() => later(() => { if (t.oncomplete) t.oncomplete(); })));
        t.objectStore = () => ({
          getAll: () => req((r) => { r.result = [...s.rows.values()].map((v) => ({ ...v })); }),
          add(rec) { const r = req((x) => { const id = s.next++; s.rows.set(id, { ...rec, id }); x.result = id; }); done(); return r; },
          delete(id) { const r = req(() => { s.rows.delete(id); }); done(); return r; },
          clear() { const r = req(() => { s.rows.clear(); }); done(); return r; },
        });
        return t;
      },
    };
    disk.dbs.push(db);
    return db;
  }
  const indexedDB = {
    open(name, version) {
      disk.opens.push([name, version]);
      const r = {};
      later(() => { r.result = makeDb(); if (!disk.stores.size && r.onupgradeneeded) r.onupgradeneeded(); r.onsuccess(); });
      return r;
    },
  };
  return { disk, indexedDB };
}
function bootMusicLib(idb) {
  const added = [], removed = [];
  const ctx = vm.createContext({ Log: { info() {}, warn() {} }, GameAudio: { addTracks: (e) => added.push(...e.map((x) => x.id)), removeTrack: (id) => removed.push(id), tracks: () => [] },
    document: { readyState: 'loading', getElementById: () => null, addEventListener() {} }, URL: { createObjectURL: () => 'blob:u', revokeObjectURL() {} },
    setTimeout, clearTimeout, queueMicrotask, navigator: {}, indexedDB: idb.indexedDB });
  ctx.window = ctx;
  seedGameAudioSignalBridge(ctx);
  vm.runInContext(read('js/audio/music-db.js'), ctx, { filename: absSrc('js/audio/music-db.js') }); vm.runInContext(read('js/audio/music-lib.js'), ctx, { filename: absSrc('js/audio/music-lib.js') });
  return { L: ctx.MusicLib, added, removed };
}
test('MY TRACKS IndexedDB contract: same DB name and version, put/list/delete/clear round-trip across a reboot (#9274 m3)', async () => {
  const idb = fakeIdb();
  const song = (n, size) => ({ name: n + '.mp3', type: 'audio/mpeg', size });
  const a = bootMusicLib(idb);
  assert.deepEqual(await a.L.list(), []);
  assert.deepEqual(idb.disk.opens, [['apex26.music', 1]]);
  assert.deepEqual([...idb.disk.stores.keys()], ['tracks']);
  assert.deepEqual(idb.disk.stores.get('tracks').opts, { keyPath: 'id', autoIncrement: true });
  assert.equal(a.L.available(), true);

  const r = await a.L.add([song('First_Song', 1111), song('second song', 2222)]);
  assert.equal(r.added, 2);
  assert.deepEqual(a.added, ['user:1', 'user:2']);
  const rows = [...idb.disk.stores.get('tracks').rows.values()];
  assert.deepEqual(rows.map((x) => Object.keys(x).sort().join(',')), ['added,blob,id,name,size,type', 'added,blob,id,name,size,type']);
  assert.deepEqual(rows.map((x) => [x.id, x.name, x.size, x.type, x.blob.name]),
    [[1, 'First Song', 1111, 'audio/mpeg', 'First_Song.mp3'], [2, 'second song', 2222, 'audio/mpeg', 'second song.mp3']]);
  assert.deepEqual(idb.disk.txs, [['tracks', 'readonly'], ['tracks', 'readwrite'], ['tracks', 'readwrite']]);

  // A second page boot on the same disk lists what the first wrote, oldest first.
  const b = bootMusicLib(idb);
  const listed = await b.L.list();
  assert.deepEqual(listed.map((m) => [m.id, m.name, m.size]), [[1, 'First Song', 1111], [2, 'second song', 2222]]);
  assert.equal(listed[0].added, rows[0].added);
  assert.deepEqual([...new Set(b.added)], ['user:1', 'user:2'], 'the reboot hands both uploads to the playlist');
  assert.deepEqual(idb.disk.opens, [['apex26.music', 1], ['apex26.music', 1]]);

  assert.equal(await b.L.remove(1), true);
  assert.deepEqual(b.removed, ['user:1']);
  assert.deepEqual([...idb.disk.stores.get('tracks').rows.keys()], [2]);
  await b.L.clear();
  assert.deepEqual(b.removed, ['user:1', 'user:2']);
  assert.equal(idb.disk.stores.get('tracks').rows.size, 0);
  assert.deepEqual(await bootMusicLib(idb).L.list(), []);
});
test('MY TRACKS IndexedDB: a lost connection reopens once and the write lands; versionchange closes and goes dead (#9274 m3)', async () => {
  const idb = fakeIdb();
  const { L } = bootMusicLib(idb);
  await L.list();
  const lost = new Error('gone'); lost.name = 'InvalidStateError';
  idb.disk.failNextTx = lost;
  assert.equal((await L.add([{ name: 'x.mp3', type: 'audio/mpeg', size: 5 }])).added, 1);
  assert.equal(idb.disk.opens.length, 2, 'the dead handle is dropped and the DB opened again');
  assert.equal(idb.disk.closes, 1, 'the dead handle is closed');
  assert.equal(idb.disk.stores.get('tracks').rows.size, 1);
  const live = idb.disk.dbs[idb.disk.dbs.length - 1];
  live.onversionchange();
  assert.equal(idb.disk.closes, 2, 'another tab upgrading closes this connection');
  assert.equal(L.available(), false);
  assert.deepEqual((await L.list()).map((m) => m.name), ['x'], 'the next init reopens and reads the disk');
  assert.equal(idb.disk.opens.length, 3);
  assert.equal(L.available(), true);
});
for (const action of ['remove', 'clear']) {
  test(`MY TRACKS can retry ${action} after a transient reopen failure`, async () => {
    const idb = fakeIdb(), { L, removed } = bootMusicLib(idb);
    await L.add([{ name: 'song.mp3', type: 'audio/mpeg', size: 5 }]);
    const open = idb.indexedDB.open;
    idb.disk.failNextTx = new DOMException('lost', 'InvalidStateError');
    idb.indexedDB.open = () => {
      const r = {};
      queueMicrotask(() => r.onerror());
      return r;
    };
    const attempt = () => action === 'clear' ? L.clear() : L.remove(1);
    await attempt();
    assert.equal(L.available(), false);
    assert.equal(L.count(), 1);
    assert.deepEqual(removed, []);

    idb.indexedDB.open = open;
    await attempt();
    assert.equal(L.available(), true);
    assert.equal(idb.disk.stores.get('tracks').rows.size, 0);
    assert.equal(L.count(), 0);
    assert.deepEqual(removed, ['user:1']);
  });
}
test('one non-Blob record skips only that track; the rest of the library stays usable (#10166 F-M6)', async () => {
  const added = [], made = [];
  const ctx = vm.createContext({ Log: { info() {}, warn() {} }, GameAudio: { addTracks: (e) => added.push(...e), tracks: () => [] }, document: { readyState: 'loading', getElementById: () => null, addEventListener() {} }, setTimeout, clearTimeout,
    URL: { createObjectURL: (b) => { if (!(b instanceof Blob)) throw new TypeError('Overload resolution failed.'); const u = 'blob:' + made.length; made.push(u); return u; }, revokeObjectURL() {} },
    indexedDB: { open() { const request = {}; queueMicrotask(() => { request.result = { close() {}, transaction: () => ({ objectStore: () => ({ getAll() { const r = {}; queueMicrotask(() => { r.result = [{ id: 1, name: 'one', blob: new Blob(['a']), size: 1, added: 1 }, { id: 2, name: 'bad', blob: { not: 'a blob' }, size: 1, added: 2 }, { id: 3, name: 'three', blob: new Blob(['c']), size: 1, added: 3 }]; r.onsuccess(); }); return r; } }) }) }; request.onsuccess(); }); return request; } } });
  ctx.window = ctx;
  seedGameAudioSignalBridge(ctx);
  vm.runInContext(read('js/audio/music-db.js'), ctx, { filename: absSrc('js/audio/music-db.js') }); vm.runInContext(read('js/audio/music-lib.js'), ctx, { filename: absSrc("js/audio/music-lib.js") }); const L = ctx.MusicLib; await L.init();
  assert.equal(L.available(), true, 'the library stays usable');
  assert.equal(L.count(), 2);
  assert.deepEqual(copy((await L.list()).map((t) => t.id)), [1, 3]);
  assert.deepEqual([...new Set(added.map((e) => e.id))], ['user:1', 'user:3'], 'only the good records reach the playlist');
});
