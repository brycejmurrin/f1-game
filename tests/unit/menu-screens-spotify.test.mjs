// The archive's Spotify recipe opens the panel the way the game does (#15802): the real spotify.js in a VM
// with no account, driven by the recipe itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { seedStore } from "../helpers/seed-store.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { seedGameAudioSignalBridge } from "../helpers/game-audio-signal-bridge.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";
import { SCREENS } from "../../tools/ui/menu-screens.mjs";

function game() {
  const fetches = [], writes = [], elements = new Map();
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, {
      id, value: "", dataset: {}, style: {}, hidden: id === "spotifypanel", disabled: false, children: [],
      parentNode: { hidden: false }, _text: "", get textContent() { return this._text; }, set textContent(v) { this._text = v; this.children = []; },
      appendChild(child) { this.children.push(child); }, addEventListener() {}, after() {}, contains: () => false,
      classList: { toggle() {}, add() {}, remove() {} }, setAttribute() {}, getAttribute: () => null, removeAttribute() {},
    });
    return elements.get(id);
  };
  let n = 0;
  const sandbox = {
    console, URL, URLSearchParams, TextEncoder, Uint8Array, CustomEvent,
    fetch: (url) => { fetches.push(String(url)); return Promise.reject(new Error("no network")); },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
    location: { origin: "https://game.test", pathname: "/", hostname: "game.test", href: "https://game.test/", search: "" },
    history: { replaceState() {} },
    document: { readyState: "complete", addEventListener() {}, dispatchEvent() {},
      getElementById: element, createElement: () => element("created-" + ++n), head: { appendChild() {} } },
    localStorage: { getItem: () => null, setItem: (k) => writes.push(k), removeItem: (k) => writes.push(k) },
    sessionStorage: makeStorage(new Map()),
    Log: { info() {}, warn() {}, debug() {} },
  };
  sandbox.window = sandbox;
  seedGameAudioSignalBridge(sandbox);
  const ctx = vm.createContext(sandbox);
  seedStore(ctx);
  for (const file of ["js/audio/spotify-auth.js", "js/audio/spotify.js"])
    vm.runInContext(readFileSync(join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
  return { ctx, element, fetches, writes };
}

test("the spotify recipe calls openPanel() and the selects carry placeholder options (#15802)", async (t) => {
  const { ctx, element, fetches, writes } = game();
  const real = ctx.SpotifyMusic.openPanel;
  let opened = 0;
  ctx.SpotifyMusic.openPanel = (...args) => { opened++; return real(...args); };
  const page = {
    click: async () => {}, waitForSelector: async () => {}, waitForFunction: async () => {},
    // The recipe's in-page functions reach the game through `window`; settle()'s frame wait is skipped.
    evaluate: async (fn) => (/requestAnimationFrame/.test(String(fn)) ? undefined : fn()),
  };
  globalThis.window = ctx;
  t.after(() => { delete globalThis.window; });
  await SCREENS.find((s) => s.id === "spotify").open(page);
  assert.equal(opened, 1);
  assert.equal(element("spotifypanel").hidden, false);
  const options = (id) => element(id).children.map((o) => o.textContent);
  assert.deepEqual(options("sp-playlist2"), ["Connect to load playlists", "♥ Liked Songs"]);
  assert.deepEqual(options("sp-device2"), ["No available devices"]);
  assert.deepEqual(fetches, [], "no account, so no network call");
  assert.deepEqual(writes, [], "a capture changes no preference");
});
