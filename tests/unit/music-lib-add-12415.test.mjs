/* music-lib-add-12415.test.mjs — MusicLib.add() resolves when URL.createObjectURL throws (#12415).
 * The write's success handler mints the track's object URL; a throw there must not reject add()
 * (the file's "never throw at the caller" contract) nor drop the other tracks of the pick.
 * Run: node --test tests/unit/music-lib-add-12415.test.mjs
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

function fixture(throwFor) {
  const rows = new Map(), playlist = new Map();
  let nextId = 1, urlCount = 0;
  const store = {
    add(rec) { const id = nextId++; rows.set(id, { ...rec, id }); return id; },
    delete(id) { rows.delete(id); },
    clear() { rows.clear(); },
  };
  const MusicDb = {
    connectionLost: () => false,
    create() {
      return {
        openDb: () => Promise.resolve(true),
        readAll: () => Promise.resolve([...rows.values()]),
        write: (fn) => new Promise((res) => queueMicrotask(() => res(fn(store)))),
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
    URL: {
      createObjectURL: (blob) => {
        if (throwFor(blob)) throw new TypeError("Failed to execute 'createObjectURL'");
        return "blob:music-" + ++urlCount;
      },
      revokeObjectURL() {},
    },
    Map, Set, Promise, queueMicrotask,
  });
  ctx.window = ctx;
  seedLog(ctx);
  vm.runInContext(source, ctx, { filename: absSrc(SRC) });
  return { lib: ctx.MusicLib, rows, playlist };
}

const file = (name, size = 100) => ({ name, type: "audio/mpeg", size });

test("add() resolves with its result when createObjectURL throws on every file", async () => {
  const f = fixture(() => true);
  await f.lib.init();
  const out = await f.lib.add([file("a.mp3")]);   // rejected before the fix
  assert.equal(out.added, 1, "the saved track counts as added");
  assert.deepEqual([...out.errors], []);
  assert.equal(f.rows.size, 1, "the track is saved to the store");
  assert.equal(f.lib._test.count(), 1);
  assert.equal(f.playlist.size, 0, "no URL, so nothing reaches the playlist");
});

test("one file whose URL will not mint does not drop the rest of the pick", async () => {
  const f = fixture((blob) => blob.name === "bad.mp3");
  await f.lib.init();
  const out = await f.lib.add([file("good.mp3"), file("bad.mp3", 200), file("also.mp3", 300)]);
  assert.equal(out.added, 3);
  assert.equal(f.lib._test.count(), 3);
  assert.deepEqual([...f.playlist.values()].map((e) => e.name).sort(), ["also", "good"]);
  // The queue is free: a later pick still imports.
  const next = await f.lib.add([file("d.mp3", 400)]);
  assert.equal(next.added, 1);
});
