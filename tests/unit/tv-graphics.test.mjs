/* tv-graphics.test.mjs — the broadcast FASTEST LAP banner, driven by a REAL Broadcast.
 *
 * TvGraphics looked for `c.fastest` on G.ranked, which nothing ever sets, so the
 * banner never appeared. Broadcast already knows the holder (script.fastest, the
 * same value its tower paints purple); it now hands that to TvGraphics. This test
 * runs ReplayBroadcast.create → start → tick with no `fastest` on any ranked car.
 *
 * Run: node --test tests/unit/tv-graphics.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { ROOT } from "../helpers/root.mjs";



const source = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

function boot() {
  const dom = makeDom();
  const ctx = { console, document: dom.document };
  vm.createContext(ctx);
  seedLog(ctx);
  for (const [f, name] of [["js/race/broadcast.js", "Broadcast"], ["js/overlay/feed.js", "OverlayFeed"],
    ["js/race/tv-graphics.js", "TvGraphics"], ["js/race/replay-broadcast.js", "ReplayBroadcast"]])
    vm.runInContext(source(f) + `;this.${name}=${name};`, ctx, { filename: absSrc(f) });
  return { ctx, dom };
}

test("a real Broadcast hands TvGraphics the fastest-lap holder: the banner shows once script.fastest is reached", () => {
  const { ctx, dom } = boot();
  // G.ranked as the watch puppets carry it: codes and positions, no `fastest` flag anywhere.
  const G = { hudPrefs: { hudProfile: "broadcast" }, state: "race", raceT: 0, lap: 3, laps: 10,
    ranked: [{ code: "LEC", pos: 1, prog: 3000, speed: 60 }, { code: "NOR", pos: 2, prog: 2000, speed: 60 }] };
  const script = { drivers: [{ num: 16, code: "LEC" }, { num: 4, code: "NOR" }], fastest: { num: 4, t: 50 } };
  const bc = ctx.ReplayBroadcast.create(G, {});
  bc.start({ auto: false, tower: false });
  const st = (T) => ({ script, T, speed: 1, list: [], reel: null, follow: null, missingFootage: () => false, carOf: () => null, running: () => [] });
  const banner = () => dom.document.getElementById("tvg-fastest");
  bc.tick(0.3, st(10));
  assert.ok(banner(), "TvGraphics mounted by ReplayBroadcast.start");
  assert.equal(banner().hidden, true, "before the fastest lap is set: no banner");
  bc.tick(0.3, st(60));
  assert.equal(banner().hidden, false, "script.fastest reached: the banner is up");
  assert.equal(banner().textContent, "FASTEST LAP  ·  NOR");
  bc.stop();
});

test("TvGraphics.diff takes an explicit holder over per-car flags", () => {
  const { ctx } = boot();
  const ranked = [{ code: "LEC", pos: 1 }, { code: "NOR", pos: 2 }];
  const first = ctx.TvGraphics.diff(null, ranked, null);
  assert.equal(first.fastest, null);
  const next = ctx.TvGraphics.diff(first.snapshot, ranked, "LEC");
  assert.deepEqual(JSON.parse(JSON.stringify(next.fastest)), { code: "LEC" });
  assert.equal(ctx.TvGraphics.diff(next.snapshot, ranked, "LEC").fastest, null, "a held record is not news again");
});

// #11263 D1: an unchanged 0.25 s tick writes no DOM; an off profile resets once, not every frame.
function spyWrites(el, keys) {
  const n = { count: 0 };
  for (const k of keys) {
    let v = el[k];
    Object.defineProperty(el, k, { configurable: true, get: () => v, set: (x) => { n.count++; v = x; } });
  }
  return n;
}

test("TvGraphics writes text only on change: 20 unchanged ticks set textContent 0 times after the first", () => {
  const { ctx, dom } = boot();
  const G = { hudPrefs: { hudProfile: "broadcast" }, state: "race", raceT: 0,
    ranked: [{ code: "LEC", pos: 1, prog: 3000, speed: 60, best: 80 }, { code: "NOR", pos: 2, prog: 2990, speed: 60, best: 81 }] };
  const tv = ctx.TvGraphics.create(G, dom.document.body, {});
  tv.tick(0.3, true);
  const host = tv.element();
  const els = ["#tvg-lower", ".tvg-battle", "#tvg-fastest"].map((s) => host.querySelector(s) || dom.document.querySelector(s));
  assert.ok(els.every(Boolean), "the three graphics are mounted");
  const text = els.map((el) => spyWrites(el, ["textContent"]));
  const flags = els.map((el) => spyWrites(el, ["hidden"]));
  for (let i = 0; i < 20; i++) tv.tick(0.3);
  assert.equal(text.reduce((a, n) => a + n.count, 0), 0, "no textContent set across 20 unchanged ticks");
  assert.equal(flags.reduce((a, n) => a + n.count, 0), 0, "no hidden flag set across 20 unchanged ticks");
  G.hudPrefs.hudProfile = "standard";
  tv.tick(0.016);
  const afterOff = flags.reduce((a, n) => a + n.count, 0);
  for (let i = 0; i < 20; i++) tv.tick(0.016);
  assert.equal(flags.reduce((a, n) => a + n.count, 0), afterOff, "profile off: reset runs once, not every frame");
  G.hudPrefs.hudProfile = "broadcast";
  tv.tick(0.3, true);
  assert.equal(tv.status().on, true, "back on after the idle reset");
  tv.stop();
});

test("unchanged standings only search for the fastest lap holder", () => {
  const { ctx } = boot();
  const ranked = Array.from({ length: 22 }, (_, i) => ({ code: String(i + 1), pos: i + 1 }));
  const previous = ctx.TvGraphics.diff([], ranked, "1").snapshot;
  let searches = 0;
  previous.find = function (fn) { searches++; return Array.prototype.find.call(this, fn); };
  const result = ctx.TvGraphics.diff(previous, ranked, "2");
  assert.equal(result.fastest.code, "2");
  assert.equal(result.lower, null);
  assert.ok(searches <= 1);
});
