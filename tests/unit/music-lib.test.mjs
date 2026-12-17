/* music-lib.test.mjs — MusicLib drops stale state across CLEAR and a DB version change (#11550 X1-5).
 * The IndexedDB connection is a fake MusicDb (js/audio/music-db.js's create() contract), so each write can be
 * held open to stage the race.
 * Run: node --test tests/unit/music-lib.test.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const SRC = "js/audio/music-lib.js";
const source = fs.readFileSync(path.join(ROOT, SRC), "utf8");

function fixture() {
  const rows = new Map(), held = [], revoked = [], playlist = new Map();
  let nextId = 1, urlCount = 0, hooks = null, hold = false;
  const store = {
    add(rec) { const id = nextId++; rows.set(id, { ...rec, id }); return id; },
    delete(id) { rows.delete(id); },
    clear() { rows.clear(); },
  };
  const MusicDb = {
    connectionLost: () => false,
    create(h) {
      hooks = h;
      return {
        openDb: () => Promise.resolve(true),
        readAll: () => Promise.resolve([...rows.values()]),
        write: (fn) => new Promise((res) => {
          const run = () => res(fn(store));
          if (hold) held.push(run); else queueMicrotask(run);
        }),
      };
    },
  };
  const audio = {
    addTracks(entries) { for (const e of entries) playlist.set(e.id, e); },
    removeTrack(id) { playlist.delete(id); },
    tracks: () => [...playlist.values()],
    currentTrackId: () => null, uiTick() {},
  };
  const ctx = vm.createContext({
    document: { readyState: "complete", addEventListener() {}, getElementById: () => null },
    indexedDB: {}, MusicDb, GameAudioSignal: { audio: () => audio },
    URL: { createObjectURL: () => "blob:music-" + ++urlCount, revokeObjectURL: (u) => revoked.push(u) },
    Map, Set, Promise, queueMicrotask,
  });
  ctx.window = ctx;
  seedLog(ctx);
  vm.runInContext(source, ctx, { filename: absSrc(SRC) });
  return { lib: ctx.MusicLib, rows, held, revoked, playlist, hooks: () => hooks, hold: (on) => { hold = on; }, urls: () => urlCount };
}

const file = (name, size = 100) => ({ name, type: "audio/mpeg", size });
const flush = () => new Promise(setImmediate);

test("CLEAR during a pending add ends with an empty library", async () => {
  const f = fixture();
  await f.lib.init();
  f.hold(true);
  const first = f.lib.add([file("a.mp3"), file("b.mp3")]);   // a.mp3's write is held in flight
  const second = f.lib.add([file("c.mp3")]);                 // queued behind it
  await flush();
  assert.equal(f.held.length, 1, "one write in flight");
  const cleared = f.lib.clear();
  f.hold(false);
  f.held.shift()();
  await Promise.all([first, second, cleared]);
  await flush();
  assert.equal(f.lib._test.count(), 0, "an import queued before CLEAR landed after it");
  assert.equal((await f.lib.list()).length, 0);
  assert.equal(f.rows.size, 0, "the store still holds a cleared import");
  assert.equal(f.playlist.size, 0, "a cleared track is still in the playlist");
  assert.equal(f.revoked.length, f.urls(), "every URL minted for an import is revoked");
  // The queue is free again: a pick after CLEAR imports normally.
  const after = await f.lib.add([file("d.mp3")]);
  assert.equal(after.added, 1); assert.equal(f.lib._test.count(), 1);
});

test("a DB version change revokes every URL and empties the cache", async () => {
  const f = fixture();
  await f.lib.init();
  await f.lib.add([file("a.mp3"), file("b.mp3", 200), file("c.mp3", 300)]);
  assert.equal(f.lib._test.count(), 3); assert.equal(f.urls(), 3);
  f.hooks().onVersionChange();
  assert.equal(f.lib._test.count(), 0, "the list still renders tracks the closed DB no longer serves");
  assert.deepEqual([...f.revoked].sort(), ["blob:music-1", "blob:music-2", "blob:music-3"]);
  assert.equal(f.playlist.size, 0, "the playlist still points at revoked URLs");
  assert.equal(f.lib._test.available(), false);
});
