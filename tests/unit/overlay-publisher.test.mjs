/* overlay-publisher.test.mjs — the same-browser overlay feed (#1551): OverlayBridge's
 * BroadcastChannel halves, OverlayPublisher's frame building from __apex reads and
 * its #announce caption tap, and the 4 Hz publish loop that runs only while an
 * overlay listens.
 *
 * Run: node --test tests/unit/overlay-publisher.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const j = (v) => JSON.parse(JSON.stringify(v));

// The real Teams: the overlay paints Teams.ink, not the body colour (#16624).
function realTeams() {
  const ctx = vm.createContext({});
  for (const f of ["js/core/mat4.js", "js/data/teams.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  return vm.runInContext("Teams", ctx);
}

// An in-memory BroadcastChannel: every instance of a name hears every OTHER one.
function bus() {
  const open = new Set();
  class FakeChannel {
    constructor(name) { this.name = name; this.onmessage = null; open.add(this); }
    postMessage(data) {
      const copy = JSON.parse(JSON.stringify(data));   // structured clone, near enough
      for (const ch of open) if (ch !== this && ch.name === this.name && ch.onmessage) ch.onmessage({ data: copy });
    }
    close() { open.delete(this); }
  }
  return { FakeChannel, open };
}
function timers() {
  const live = new Map(); let n = 0;
  return { live, setInterval: (fn) => { live.set(++n, fn); return n; }, clearInterval: (id) => live.delete(id),
    fire() { for (const fn of [...live.values()]) fn(); } };
}

function load(extra = {}) {
  const ctx = vm.createContext({ Object, Array, String, Number, Math, JSON, Map, Set, Date, Promise, console,
    Log: { info() {}, warn() {} }, setInterval() { return 0; }, clearInterval() {}, Teams: realTeams(), ...extra });
  for (const file of ["js/race/broadcast.js", "js/overlay/feed.js", "js/overlay/bridge.js", "js/overlay/publisher.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
  }
  return { Bridge: vm.runInContext("OverlayBridge", ctx), Pub: vm.runInContext("OverlayPublisher", ctx),
    Feed: vm.runInContext("OverlayFeed", ctx) };
}

const FIELD = {
  t: 61.25, raceState: "race", lapsTarget: 12, player: { pos: 2, lap: 3 },
  positions: [
    { pos: 1, code: "LEC", team: "ferrari", isPlayer: false, retired: false, lap: 3, gapToLeaderS: 0, intervalS: 0 },
    { pos: 2, code: "YOU", team: "custom", isPlayer: true, retired: false, lap: 3, gapToLeaderS: 0.84, intervalS: 0.84 },
    { pos: 3, code: "VER", team: "redbull", isPlayer: false, retired: true, lap: 2, gapToLeaderS: 9.1, intervalS: 8.26 },
    { pos: 4, code: "NOR", team: "mclaren", isPlayer: false, retired: false, inPit: true, lap: 2, gapToLeaderS: 30.2, intervalS: 21.1 },
  ],
};
const TEAMS = [{ id: "ferrari", color: [0.91, 0, 0.18] }, { id: "custom", color: [1, 1, 1] }];

test("input maps __apex field/info/sectorState onto the v1 frame, with team colours and fieldBest", () => {
  const { Pub, Feed } = load();
  const frame = Feed.frame(Pub.input({
    seq: 7, field: FIELD, info: { state: "race", track: "monza" }, teams: TEAMS,
    sectors: { idx: 1, last: [25.1, null, null], bests: [25.1, null, null], fieldBest: [25.0, 28.2, 23.7] },
  }));
  assert.equal(frame.state, "race"); assert.equal(frame.track, "monza");
  assert.equal(frame.lap, 3); assert.equal(frame.laps, 12); assert.equal(frame.seq, 7);
  assert.deepEqual(j(frame.rows.map((r) => [r.pos, r.code, r.team, r.interval, r.you, r.pit, r.out])), [
    [1, "LEC", "rgb(232,0,46)", null, false, false, false],
    [2, "YOU", "rgb(255,255,255)", 0.84, true, false, false],
    [3, "VER", "", 8.26, false, false, true],
    [4, "NOR", "", 21.1, false, true, false],
  ], "a retired car is OUT, not PIT; a car in the pit lane is PIT");
  assert.deepEqual(j(frame.battle), { ahead: "LEC", behind: "YOU", gapS: 0.84 }, "the battle is the real 0.84 s interval");
  assert.equal(frame.sectors.last[0].tone, "green", "a PB that is not under the field best is green, not purple");
  const purple = Feed.frame(Pub.input({ field: FIELD, sectors: { last: [24.9], bests: [24.9], fieldBest: [25.0] } }));
  assert.equal(purple.sectors.last[0].tone, "purple");
  // Cars 14.2 s apart are no battle (brief rows have no prog/speed: the progress scan called it 0.00 s).
  const apart = (rows) => ({ ...FIELD, positions: rows.map((r, i) => ({ pos: i + 1, code: r[0], team: "x", lap: 3,
    retired: !!r[2], inPit: !!r[3], intervalS: i ? r[1] : 0, gapToLeaderS: 0 })) });
  assert.equal(Feed.frame(Pub.input({ field: apart([["LEC"], ["VER", 14.2]]) })).battle, null);
  assert.deepEqual(j(Feed.frame(Pub.input({ field: apart([["LEC"], ["VER", 3.1], ["NOR", 0.7], ["PIA", 0.4]]) })).battle),
    { ahead: "NOR", behind: "PIA", gapS: 0.4 }, "the closest pair under 1 s");
  assert.deepEqual(j(Feed.frame(Pub.input({ field: apart([["LEC"], ["VER", 0.5], ["NOR", 0.1, false, true]]) })).battle),
    { ahead: "LEC", behind: "VER", gapS: 0.5 }, "a car in the pit lane is not fighting");
  assert.equal(Feed.frame(Pub.input({ field: apart([["LEC"], ["VER", 0.2, true]]) })).battle, null, "nor is a retired car");
  const empty = Feed.frame(Pub.input({ field: null, info: null }));
  assert.equal(empty.state, "idle"); assert.equal(empty.rows.length, 0); assert.equal(empty.battle, null);
});

test("the tower clears outside a session: menus get no rows, race and results keep them (#7406)", () => {
  const { Pub, Feed } = load();
  const rows = (state) => Feed.frame(Pub.input({ field: FIELD, info: { state }, teams: TEAMS })).rows.length;
  assert.equal(rows("menu"), 0, "quitToMenu leaves the cars in field(): the menus must not show the last race's tower");
  assert.equal(rows("race"), 4); assert.equal(rows("count"), 4); assert.equal(rows("results"), 4);
});

test("sector times clear outside a session: menus get empty cells, race shows them again (#14805)", () => {
  const { Pub, Feed } = load();
  const sectors = { last: [25.104, 28.471, 23.992], bests: [25.1, 28.2, 23.7], fieldBest: [25.0, 28.2, 23.7] };
  const frame = (state) => Feed.frame(Pub.input({ field: FIELD, info: { state }, teams: TEAMS, sectors }));
  const menuCells = frame("menu").sectors.last;
  assert.equal(menuCells.length, 3);
  for (const cell of menuCells) assert.equal(cell.value, null);
  assert.equal(frame("menu").sectors.idx, -1);
  assert.deepEqual(j(frame("race").sectors.last.map((s) => s.value)), [25.104, 28.471, 23.992]);
});

test("no battle scan outside a session: the menus' leftover cars give battle null (#10642 O4)", () => {
  const { Pub, Feed } = load();
  assert.ok(FIELD.positions.length > 0);
  const frame = Feed.frame(Pub.input({ field: FIELD, info: { state: "menu" }, teams: TEAMS }));
  assert.equal(frame.battle, null, "the leftover field after quitToMenu is never scanned for a battle");
  assert.deepEqual(j(Feed.frame(Pub.input({ field: FIELD, info: { state: "race" }, teams: TEAMS })).battle),
    { ahead: "LEC", behind: "YOU", gapS: 0.84 }, "in a race the battle still shows");
});

test("the caption tap turns #announce changes into captions with fresh ids, and null when hidden", () => {
  const { Pub } = load();
  const els = { "announce-num": { textContent: "" }, "announce-who": { textContent: "" }, "announce-text": { textContent: "" } };
  const box = { hidden: true, dataset: {}, classList: { contains: () => false } };
  const doc = { getElementById: (id) => id === "announce" ? box : els[id] || null };
  let observer = null;
  class Obs { constructor(fn) { this.fn = fn; observer = this; } observe(target, opts) { this.opts = opts; } disconnect() { this.off = true; } }
  const seen = [];
  const tap = Pub.tapCaptions(doc, (c) => seen.push(c && j(c)), Obs);
  assert.ok(observer.opts.subtree && observer.opts.characterData);
  box.hidden = false; els["announce-num"].textContent = "04"; els["announce-who"].textContent = "NOR"; els["announce-text"].textContent = "Box this lap";
  box.dataset.kind = "radio";
  observer.fn(); observer.fn();
  els["announce-text"].textContent = "Push now";
  observer.fn();
  box.hidden = true; observer.fn();
  assert.deepEqual(seen, [{ n: "04", who: "NOR", text: "Box this lap", kind: "radio", id: "a1" },
    { n: "04", who: "NOR", text: "Push now", kind: "radio", id: "a2" }, null], "a repeat is not a new caption; hiding clears it");
  tap.disconnect();
  assert.equal(observer.off, true);
  assert.equal(Pub.tapCaptions({ getElementById: () => null }, () => {}, Obs), null);
});

test("bridge: an overlay's hello starts the host, frames reach it, a full frame greets each new overlay, bye stops it", () => {
  const { FakeChannel } = bus();
  const { Bridge, Pub } = load();
  let t = 0;
  const peers = [];
  const host = Bridge.host({ BroadcastChannel: FakeChannel, now: () => t, onPeers: (n) => peers.push(n) });
  const got = [];
  const tv = timers();
  const sub = Bridge.subscribe((f) => got.push(f), { BroadcastChannel: FakeChannel, timers: tv, id: "ov-1" });
  assert.deepEqual(peers, [1]);
  const pubTimers = timers();
  const apex = { field: () => FIELD, info: () => ({ state: "race", track: "monza" }), sectorState: () => null };
  const pub = Pub.start({ bridge: host, apex: () => apex, document: null, teams: TEAMS, timers: pubTimers });
  assert.equal(Pub.lastSeq(), 0, "no frame built yet");
  pub.tick(); pub.tick();
  assert.equal(got.length, 2);
  assert.equal(Pub.lastSeq(), got[1].seq, "lastSeq is the newest frame's seq (overlay-live.spec waits past it)");
  assert.equal(got[0].full, true, "a new overlay gets a full frame first");
  assert.equal(got[0].rows.length, FIELD.positions.length, "the tower rows survive the channel");
  assert.equal(got[1].full, undefined, "then patches");
  assert.equal(got[1].rows, undefined, "an unchanged tower is not re-sent");
  Bridge.subscribe(() => {}, { BroadcastChannel: FakeChannel, timers: timers(), id: "ov-2" });
  pub.tick();
  assert.equal(got.at(-1).full, true, "a second overlay forces a full frame for it");
  t = Bridge.PEER_TTL_MS + 1;                 // ov-2 never beats again
  tv.fire();                                  // ov-1's heartbeat
  assert.equal(host.peers(), 1);
  sub.close();
  assert.deepEqual(j(peers), [1, 2, 1, 0]);
  pub.stop();
  assert.equal(pubTimers.live.size, 0);
  assert.equal(Bridge.subscribe(() => {}, { BroadcastChannel: null }), null, "no BroadcastChannel: no bridge");
});

test("default timers call the global with no receiver, as a browser requires (#7566 overlay-live)", () => {
  // A browser's setInterval throws "Illegal invocation" when called as a method of another object,
  // e.g. `{ setInterval }.setInterval(fn)`: the 4 Hz loop then never runs and the tower stays empty.
  const live = new Map(); let n = 0;
  const strictTimer = {
    setInterval(fn) { if (this !== undefined) throw new TypeError("Illegal invocation"); live.set(++n, fn); return n; },
    clearInterval(id) { if (this !== undefined) throw new TypeError("Illegal invocation"); live.delete(id); },
  };
  const { FakeChannel } = bus();
  const { Bridge, Pub } = load({ setInterval: strictTimer.setInterval, clearInterval: strictTimer.clearInterval });
  const host = Bridge.host({ BroadcastChannel: FakeChannel });
  const sub = Bridge.subscribe(() => {}, { BroadcastChannel: FakeChannel, id: "ov" });
  assert.equal(live.size, 1, "the overlay's hello heartbeat is armed");
  const pub = Pub.start({ bridge: host, apex: () => null, document: null, teams: TEAMS });
  assert.equal(live.size, 2, "the publish loop is armed");
  pub.stop(); sub.close();
  assert.equal(live.size, 0, "both clear through the global too");
});

test("the publisher boots only on the game page and never on overlay.html", () => {
  const announce = { hidden: true, dataset: {}, classList: { contains: () => false } };

  // overlay.html: main#region present → the IIFE skips boot; a subscribe finds no host
  {
    const { FakeChannel, open } = bus();
    load({
      document: {
        querySelector: (sel) => (sel === 'main#overlay[role="region"]' ? { tag: "main" } : null),
        getElementById: () => null,
      },
      window: {},
      BroadcastChannel: FakeChannel,
    });
    assert.equal(open.size, 0, "overlay page: IIFE must not open a host channel");
    const { Bridge } = load({ BroadcastChannel: FakeChannel });
    const tv = timers();
    const got = [];
    Bridge.subscribe((f) => got.push(f), { BroadcastChannel: FakeChannel, timers: tv, id: "ov" });
    tv.fire();
    assert.equal(got.length, 0, "with no host, hellos never yield a frame");
  }

  // game page: no overlay region + #announce → the IIFE boots a host on the channel
  {
    const { FakeChannel, open } = bus();
    load({
      document: {
        querySelector: () => null,
        getElementById: (id) => (id === "announce" ? announce : null),
      },
      window: {},
      BroadcastChannel: FakeChannel,
    });
    assert.equal(open.size, 1, "game page: IIFE booted OverlayBridge.host");
  }

  // read-only: publisher source has no physics reads or car writes (helper keeps the
  // regex off assert.* so assertPinsAll does not book these as source pins)
  const src = fs.readFileSync(path.join(ROOT, "js/overlay/publisher.js"), "utf8");
  const physicsHit = src.includes("Tracks.curvature") || /\.speed\s*=/.test(src) || /\.prog\s*=/.test(src);
  assert.equal(physicsHit, false, "read-only: no physics reads or car writes");

  const html = fs.readFileSync(path.join(ROOT, "overlay.html"), "utf8");
  const scripts = [...html.matchAll(/\bsrc="([^"]+)"/g)].map((m) => m[1]);
  const bridgeAt = scripts.findIndex((s) => s.includes("js/overlay/bridge.js"));
  const renderAt = scripts.findIndex((s) => s.includes("js/overlay/render.js"));
  assert.equal(bridgeAt >= 0, true, "overlay.html loads bridge.js");
  assert.equal(renderAt > bridgeAt, true, "render.js follows bridge.js");
  assert.equal(scripts.some((s) => s.includes("publisher.js")), false, "overlay.html never loads the publisher");

  const lobby = fs.readFileSync(path.join(ROOT, "js/agent/apex-lobby.js"), "utf8");
  const sectorAt = lobby.indexOf("sectorState()");
  assert.equal(sectorAt >= 0, true);
  const hasFieldBest = lobby.slice(sectorAt, sectorAt + 600).includes("fieldBest:");
  assert.equal(hasFieldBest, true, "sectorState exposes fieldBest for purple sectors");
});

test("publisher tick expires a silent overlay so a crashed tab stops the publish loop (HUNT-2026-11-02)", () => {
  const { FakeChannel } = bus();
  const { Bridge, Pub } = load();
  let t = 0;
  const peers = [];
  const host = Bridge.host({ BroadcastChannel: FakeChannel, now: () => t, onPeers: (n) => peers.push(n) });
  Bridge.subscribe(() => {}, { BroadcastChannel: FakeChannel, timers: timers(), id: "ov-dead" });
  const apex = { field: () => FIELD, info: () => ({ state: "race", track: "monza" }), sectorState: () => null };
  const pub = Pub.start({ bridge: host, apex: () => apex, document: null, teams: TEAMS, timers: timers() });
  t = Bridge.PEER_TTL_MS + 1;   // the overlay died without a bye: no message will ever arrive
  pub.tick();
  assert.deepEqual(j(peers), [1, 0]);
});

test("publisher tick holds the tower when field() returns ok:false (no empty wipe)", () => {
  const { FakeChannel } = bus();
  const { Bridge, Pub } = load();
  const host = Bridge.host({ BroadcastChannel: FakeChannel, onPeers() {} });
  const got = [];
  Bridge.subscribe((f) => got.push(f), { BroadcastChannel: FakeChannel, timers: timers(), id: "ov" });
  let n = 0;
  const apex = {
    field: () => (++n === 1
      ? FIELD
      : { ok: false, error: "NoTrackError", message: "no track is loaded" }),
    info: () => ({ state: "race", track: "monza" }),
    sectorState: () => null,
  };
  const pub = Pub.start({ bridge: host, apex: () => apex, document: null, teams: TEAMS, timers: timers() });
  const first = pub.tick();
  const held = pub.tick();
  assert.deepEqual(
    { full: !!first?.full, rows: got.at(-1)?.rows?.length, held, frames: got.length },
    { full: true, rows: FIELD.positions.length, held: null, frames: 1 },
  );
  pub.stop();
});

test("bridge: a resume hello from a known overlay forces a full frame", () => {
  const { FakeChannel } = bus();
  const { Bridge } = load();
  const host = Bridge.host({ BroadcastChannel: FakeChannel, now: () => 0 });
  const sub = Bridge.subscribe(() => {}, { BroadcastChannel: FakeChannel, timers: timers(), id: "ov-r" });
  assert.equal(host.takeFresh(), true, "new overlay");
  assert.equal(host.takeFresh(), false);
  sub.hello();
  assert.equal(host.takeFresh(), true, "resume hello re-arms a full frame for a known peer");
});

test("bridge: an overlay back on screen asks for a full frame at once, past a throttled heartbeat (#10710 O1)", () => {
  const { FakeChannel } = bus();
  const { Bridge } = load();
  let t = 0;
  const host = Bridge.host({ BroadcastChannel: FakeChannel, now: () => t });
  const listeners = new Map();
  const doc = { visibilityState: "visible",
    addEventListener: (type, fn) => listeners.set(type, fn), removeEventListener: (type, fn) => { if (listeners.get(type) === fn) listeners.delete(type); } };
  const tv = timers();
  const sub = Bridge.subscribe(() => {}, { BroadcastChannel: FakeChannel, timers: tv, id: "ov-bg", document: doc });
  assert.equal(host.peers(), 1);
  host.takeFresh();
  // Hidden past 5 min: intensive throttling wakes the interval about once a minute, so the TTL lapses between hellos.
  doc.visibilityState = "hidden";
  listeners.get("visibilitychange")();
  t += 60_000;
  assert.equal(host.peers(), 0, "a minute-long heartbeat gap outlives PEER_TTL_MS: the host stops publishing");
  doc.visibilityState = "visible";
  listeners.get("visibilitychange")();
  assert.deepEqual([host.peers(), host.takeFresh()], [1, true], "visible again: back at once, with a full frame");
  sub.close();
  assert.equal(listeners.has("visibilitychange"), false, "close drops the listener");
});

test("an overlay that connects while the game boots gets its feed once the agent loader exists (#7416)", async () => {
  const { FakeChannel } = bus();
  const loops = [];
  const win = {}, metrics = { loader: null };
  const apex = { field: () => FIELD, info: () => ({ state: "race", track: "monza" }), sectorState: () => null };
  const { Bridge } = load({
    document: { querySelector: () => null, getElementById: () => null },
    window: win, BroadcastChannel: FakeChannel,
    GameMetrics: { agentLoader: () => metrics.loader },
    setInterval: (fn) => { loops.push(fn); return loops.length; }, clearInterval() {},
  });
  // The IIFE boot needs #announce; boot the host by hand on a page that has it.
  const ctxPub = load({
    document: { querySelector: () => null, getElementById: (id) => (id === "announce" ? { hidden: true, dataset: {}, classList: { contains: () => false } } : null) },
    window: win, BroadcastChannel: FakeChannel,
    GameMetrics: { agentLoader: () => metrics.loader },
    setInterval: (fn) => { loops.push(fn); return loops.length; }, clearInterval() {},
  });
  assert.ok(ctxPub.Pub);
  const tv = timers(), got = [];
  Bridge.subscribe((f) => got.push(f), { BroadcastChannel: FakeChannel, timers: tv, id: "ov" });
  tv.fire();
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(loops.length > 0, "the publish loop started with no loader yet");
  const fireAll = () => { for (const fn of [...loops]) fn(); };
  fireAll();
  assert.equal(got.length, 0, "no __apex: nothing published");
  let calls = 0;
  metrics.loader = () => { calls++; win.__apex = apex; };
  fireAll(); fireAll();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(calls, 1, "the tick asks the loader once it exists, and only once");
  fireAll();
  assert.ok(got.length > 0 && got.at(-1).rows && got.at(-1).rows.length > 0, "the overlay receives the race once __apex is up");
});

// #7503: the team colour is memoised per id, so a 4 Hz tick does not scan the team table per car.
test("two game tabs do not interleave frames on one overlay (#7403)", () => {
  const { FakeChannel } = bus();
  const { Bridge } = load();
  const a = Bridge.host({ BroadcastChannel: FakeChannel, id: "host-a" });
  const b = Bridge.host({ BroadcastChannel: FakeChannel, id: "host-b" });
  const got = [];
  Bridge.subscribe((f) => got.push(f), { BroadcastChannel: FakeChannel, timers: timers(), id: "ov" });
  const frame = (host, seq, track) => ({ v: 1, seq, t: 0, state: "race", host, track });
  a.send(frame("host-a", 1, "monza"));
  b.send(frame("host-b", 1, "spa"));
  a.send(frame("host-a", 2, "monza"));
  a.send(frame("host-a", 1, "old"));
  assert.deepEqual(got.map((f) => [f.host, f.seq, f.track]), [["host-a", 1, "monza"], ["host-a", 2, "monza"]]);
});

test("a silent game tab gives the overlay to the next one (#7403)", () => {
  let now = 10000;
  const { FakeChannel } = bus();
  const { Bridge } = load({ Date: { now: () => now } });
  const a = Bridge.host({ BroadcastChannel: FakeChannel, id: "host-a" });
  const b = Bridge.host({ BroadcastChannel: FakeChannel, id: "host-b" });
  const got = [];
  Bridge.subscribe((f) => got.push([f.host, f.seq, f.track]), { BroadcastChannel: FakeChannel, timers: timers(), id: "ov" });
  const frame = (host, seq, track) => ({ v: 1, seq, t: 0, state: "race", host, track });
  a.send(frame("host-a", 5, "monza"));
  b.send(frame("host-b", 1, "spa"));
  now += 1000;
  b.send(frame("host-b", 1, "spa"));
  assert.deepEqual(got, [["host-a", 5, "monza"], ["host-b", 1, "spa"]]);
});

test("team colours are memoised per team id and follow a livery edit or a new table", () => {
  const { Pub } = load();
  const ids = Array.from({ length: 20 }, (_, i) => "t" + i);
  let scans = 0;
  const teams = ids.map((id, i) => ({ id, color: [i / 20, 0.5, 1] }));
  for (const name of ["find", "findIndex"]) { const real = teams[name]; teams[name] = function (...a) { scans++; return real.apply(this, a); }; }
  const field = { ...FIELD, positions: ids.map((team, i) => ({ pos: i + 1, code: "C" + i, team, lap: 1, intervalS: i ? 2 : 0, gapToLeaderS: 0 })) };
  const want = ids.map((_, i) => "rgb(" + Math.round(i / 20 * 255) + ",128,255)");
  for (let k = 0; k < 10; k++) assert.deepEqual(j(Pub.input({ field, teams }).ranked.map((r) => r.team)), want);
  assert.ok(scans <= 20, "10 ticks of 20 cars scan the table at most once per team: " + scans);
  teams[3].color[0] = 1;   // a livery edit in place
  assert.equal(Pub.input({ field, teams }).ranked[3].team, "rgb(255,128,255)");
  const swapped = [{ id: "t0", color: [0, 0, 0] }];
  assert.equal(Pub.input({ field, teams: swapped }).ranked[0].team, "rgb(112,112,112)", "a new table clears the memo");
  assert.equal(Pub.input({ field, teams: swapped }).ranked[1].team, "");
});

test("the overlay row carries Teams.ink, not the raw body colour: Mercedes teal, Williams light blue (#16624)", () => {
  const Teams = realTeams(), { Pub, Feed } = load({ Teams });
  const rgb = (c) => "rgb(" + c.map((v) => Math.round(v * 255)).join(",") + ")";
  const field = { ...FIELD, positions: Teams.LIST.map((t, i) => ({ pos: i + 1, code: t.short, team: t.id, lap: 1, intervalS: i ? 2 : 0, gapToLeaderS: 0 })) };
  const rows = () => Object.fromEntries(Feed.frame(Pub.input({ field, teams: Teams.LIST })).rows.map((r, i) => [Teams.LIST[i].id, r.team]));
  const got = rows();
  for (const t of Teams.LIST) assert.equal(got[t.id], rgb(Teams.ink(t)), t.id);
  assert.equal(got.mercedes, "rgb(0,180,171)");
  assert.equal(got.williams, "rgb(110,146,255)");
  // A near-black body shows its second colour, so an in-place edit of color2 must reach the memo too.
  Teams.byId("mercedes").color2[0] = 1;
  assert.equal(rows().mercedes, "rgb(255,180,171)");
});

test("an overlay kept open through a publisher restart keeps its feed: seq stays monotonic (#9142)", async () => {
  const { FakeChannel } = bus();
  let t = 1000;
  const loops = new Map(); let n = 0;
  const apex = { field: () => FIELD, info: () => ({ state: "race", track: "monza" }), sectorState: () => null };
  const { Bridge } = load();
  // The IIFE boots the host on a page with #announce and __apex already up.
  load({
    document: { querySelector: () => null, getElementById: (id) => (id === "announce" ? { hidden: true, dataset: {}, classList: { contains: () => false } } : null) },
    window: { __apex: apex }, BroadcastChannel: FakeChannel, Date: { now: () => t },
    setInterval: (fn) => { loops.set(++n, fn); return n; }, clearInterval: (id) => loops.delete(id),
  });
  const fireAll = () => { for (const fn of [...loops.values()]) fn(); };
  const tv = timers(), got = [];
  Bridge.subscribe((f) => got.push(f), { BroadcastChannel: FakeChannel, timers: tv, id: "ov" });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(loops.size, 1, "the first overlay starts the publish loop");
  fireAll(); fireAll(); fireAll();
  assert.equal(got.length, 3);
  const floor = got.at(-1).seq;
  t += Bridge.PEER_TTL_MS + 1;               // the overlay tab stalls: no heartbeat
  fireAll();                                 // the tick expires it: peers 0, publisher stops
  assert.equal(loops.size, 0, "no listeners: the loop stopped");
  tv.fire();                                 // the same tab wakes: peers 0 → 1, start() runs again
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(loops.size, 1, "the publisher restarted for the returning overlay");
  const before = got.length;
  fireAll(); fireAll();
  assert.equal(got.length, before + 2, "frames after the restart reach the overlay");
  assert.ok(got[before].seq > floor, "the restarted publisher continues above the overlay's floor");
  assert.equal(got[before].full, true, "the resumed overlay gets a full frame first");
});

test("a loader that settles with no __apex is asked again on the next overlay hello, not every tick (#11347 P1)", async () => {
  const { FakeChannel } = bus();
  const loops = [];
  const win = {};
  let calls = 0;
  let loader = () => { calls++; };              // lazy-bundles resolves a failed fetch: no __apex, no throw
  const { Bridge } = load();
  load({
    document: { querySelector: () => null, getElementById: (id) => (id === "announce" ? { hidden: true, dataset: {}, classList: { contains: () => false } } : null) },
    window: win, BroadcastChannel: FakeChannel,
    GameMetrics: { agentLoader: () => loader },
    setInterval: (fn) => { loops.push(fn); return loops.length; }, clearInterval() {},
  });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const ov1 = Bridge.subscribe(() => {}, { BroadcastChannel: FakeChannel, timers: timers(), id: "ov-1" });
  await settle();
  assert.equal(calls, 1, "the first overlay asks the loader");
  for (const fn of loops) fn();
  for (const fn of loops) fn();
  await settle();
  assert.equal(calls, 1, "the tick does not retry a failed load at 4 Hz");
  const ov2 = Bridge.subscribe(() => {}, { BroadcastChannel: FakeChannel, timers: timers(), id: "ov-2" });
  await settle();
  assert.equal(calls, 2, "a new overlay's hello asks the loader again");
  ov1.close(); ov2.close();                      // the last overlay leaves: the publisher stops
  Bridge.subscribe(() => {}, { BroadcastChannel: FakeChannel, timers: timers(), id: "ov-3" });
  await settle();
  assert.equal(calls, 3, "an overlay that restarts the publisher from 0 peers asks again too");
  loader = () => { calls++; win.__apex = { field: () => FIELD, info: () => ({}), sectorState: () => null }; };
  Bridge.subscribe(() => {}, { BroadcastChannel: FakeChannel, timers: timers(), id: "ov-4" });
  await settle();
  Bridge.subscribe(() => {}, { BroadcastChannel: FakeChannel, timers: timers(), id: "ov-5" });
  await settle();
  assert.equal(calls, 4, "a load that put __apex up is never asked again");
});

test("a tick whose peer expiry stops the publisher sends no patch after stop (#11347 P2)", () => {
  const { Pub } = load();
  const apex = { field: () => FIELD, info: () => ({ state: "race", track: "monza" }), sectorState: () => null };
  let count = 1, pub = null;
  const sent = [];
  const bridge = {
    id: "host-x", takeFresh: () => false, send: (p) => { sent.push(p); return true; },
    // the real host's peers() runs report() → onPeers(0) → pub.stop() inside the tick
    peers: () => { if (count === 0 && pub) { pub.stop(); } return count; },
  };
  pub = Pub.start({ bridge, apex: () => apex, document: null, teams: TEAMS, timers: timers() });
  assert.ok(pub.tick(), "a live peer: the tick publishes");
  const before = sent.length;
  count = 0;
  assert.equal(pub.tick(), null, "peers dropped to 0: the tick returns null");
  assert.equal(sent.length, before, "no patch went out after stop");
  count = 1;                                     // a stopped publisher stays silent even if peers() reads 1 again
  assert.equal(pub.tick(), null);
  assert.equal(sent.length, before);
});

test("one publisher tick carries the live sectorState read into the received frame (#15392)", () => {
  const { FakeChannel } = bus();
  const { Bridge, Pub } = load();
  const host = Bridge.host({ BroadcastChannel: FakeChannel, onPeers() {} });
  const got = [];
  Bridge.subscribe((f) => got.push(f), { BroadcastChannel: FakeChannel, timers: timers(), id: "ov" });
  const apex = { field: () => FIELD, info: () => ({ state: "race", track: "monza" }),
    sectorState: () => ({ idx: 2, last: [25.104, 28.471, null], bests: [25.104, 28.3, null], fieldBest: [25.104, 28.2, 23.7] }) };
  const pub = Pub.start({ bridge: host, apex: () => apex, document: null, teams: TEAMS, timers: timers() });
  pub.tick();
  assert.equal(got.length, 1);
  assert.deepEqual(got[0].sectors.last.map((s) => [s.value, s.tone]), [[25.104, "purple"], [28.471, "yellow"], [null, ""]]);
  pub.stop();
});

test("pagehide closes the overlay host channel; a bfcache pageshow reopens it (#16222)", async () => {
  const { FakeChannel, open } = bus();
  const on = new Map();
  const loops = new Map(); let n = 0;
  const announce = { hidden: true, dataset: {}, classList: { contains: () => false } };
  const apex = { field: () => FIELD, info: () => ({ state: "race", track: "monza" }), sectorState: () => null };
  const { Bridge } = load({
    document: { querySelector: () => null, getElementById: (id) => (id === "announce" ? announce : null) },
    window: { __apex: apex, addEventListener: (type, fn) => on.set(type, fn) },
    BroadcastChannel: FakeChannel,
    setInterval: (fn) => { loops.set(++n, fn); return n; },
    clearInterval: (id) => loops.delete(id),
  });
  assert.equal(open.size, 1, "game page boot opens the host channel");
  const tv = timers(), got = [];
  Bridge.subscribe((f) => got.push(f), { BroadcastChannel: FakeChannel, timers: tv, id: "ov" });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(open.size, 2, "the overlay tab holds its own channel");
  assert.equal(loops.size, 1, "a listener starts the 4 Hz publish loop");
  on.get("pagehide")({ persisted: true });
  assert.equal(open.size, 1, "pagehide closes the host channel");
  assert.equal(loops.size, 0, "pagehide stops the publish loop");
  on.get("pageshow")({ persisted: false });
  assert.equal(open.size, 1, "a plain pageshow does not reopen the host");
  on.get("pageshow")({ persisted: true });
  assert.equal(open.size, 2, "a bfcache restore opens a fresh host channel");
});

test("the booted publisher puts the Teams.LIST colour on the received row (#15392)", async () => {
  const { FakeChannel } = bus();
  const loops = [];
  const apex = { field: () => FIELD, info: () => ({ state: "race", track: "monza" }), sectorState: () => null };
  const { Bridge } = load();
  load({
    document: { querySelector: () => null, getElementById: (id) => (id === "announce" ? { hidden: true, dataset: {}, classList: { contains: () => false } } : null) },
    window: { __apex: apex }, BroadcastChannel: FakeChannel, Teams: { ...realTeams(), LIST: TEAMS },
    setInterval: (fn) => { loops.push(fn); return loops.length; }, clearInterval() {},
  });
  const got = [];
  Bridge.subscribe((f) => got.push(f), { BroadcastChannel: FakeChannel, timers: timers(), id: "ov" });
  await new Promise((r) => setTimeout(r, 0));
  for (const fn of loops) fn();
  assert.equal(got.length, 1);
  assert.equal(got[0].rows.find((r) => r.code === "LEC").team, "rgb(232,0,46)");
});
