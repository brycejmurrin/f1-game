/* tt-challenge-link.test.mjs — #6884 A3 / #7041: any Time Trial lap shares as a challenge
 * link (circuit + conditions + APXG1 ghost + lap time as the target), and one tap through
 * DeepLink stages a time trial against that ghost in a fresh profile.
 *
 * Run: node --test tests/unit/tt-challenge-link.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedHash32 } from "../helpers/seed-hash32.mjs";
import { ROOT, read } from "../helpers/root.mjs";
import { ensureGameModes } from "../helpers/game-modes-vm.mjs";




const lap = JSON.parse(read("tests/fixtures/ghost-monza-short.json"));   // a recorded lap (js/car/ghost.js shape)

// One fresh "profile": its own realm, no storage at all (a read of localStorage throws).
function profile(opts = {}) {
  const location = { origin: "https://example.test", pathname: "/f1-game/", href: "https://example.test/f1-game/", hash: "", search: "" };
  const sandbox = {
    module: { exports: {} }, TextEncoder, TextDecoder, Uint8Array, Blob, Response, btoa, atob, URL, location,
    CompressionStream: opts.plain ? undefined : CompressionStream,
    DecompressionStream: opts.plain ? undefined : DecompressionStream,
    Tracks: { LIST: [{ id: "spa" }, { id: "monza" }] },
    Log: { info() {}, warn() {} },
  };
  Object.defineProperty(sandbox, "localStorage", { get() { throw new Error("a challenge link must not need storage"); } });
  const ctx = vm.createContext(sandbox);
  seedHash32(ctx);
  vm.runInContext(read("js/ui/share-code.js"), ctx, { filename: absSrc("js/ui/share-code.js") });
  vm.runInContext(read("js/car/ghost-share.js"), ctx, { filename: absSrc("js/car/ghost-share.js") });
  ensureGameModes(ctx);
  vm.runInContext(read("js/ui/deep-link.js").replace(/^const DeepLink\b/m, "var DeepLink"), ctx, { filename: absSrc("js/ui/deep-link.js") });
  const calls = { stop: 0, select: [], mode: [], restore: 0, open: 0, reset: 0 };
  const G = {
    flow: "title", session: "none", trackIdx: 0, raceWeather: "dry", raceTimeOfDay: "default",
    daily: { stop() { calls.stop++; }, select(day, mode) { calls.select.push(day); calls.mode.push(mode); } },
    resetRaceDraft() { calls.reset++; },
  };
  const hooks = { today: "2026-11-26", restoreFreePlay() { calls.restore++; }, open() { calls.open++; } };
  return { ctx, G, hooks, calls, GhostShare: sandbox.module.exports, DeepLink: ctx.DeepLink };
}
const bytes = (arr) => Buffer.from(new Float64Array(arr).buffer);
const COND = { weather: "fog", tod: "dusk" };

test("a recorded TT lap encodes to a link that decodes in a fresh profile to the same circuit, conditions, ghost and target", async () => {
  for (const plain of [false, true]) {
    const sender = profile({ plain });
    const shared = await sender.GhostShare.encode(lap, { track: "monza", context: "{}", cond: COND });
    assert.equal(shared.ok, true);
    assert.equal(shared.url, "https://example.test/f1-game/#ghost=" + shared.code, "the link is the page plus the ghost code");
    const back = await profile({ plain }).GhostShare.decode(shared.url);   // another realm: nothing shared but the text
    assert.equal(back.ok, true);
    assert.equal(back.track, "monza");
    assert.deepEqual({ ...back.cond }, COND);
    assert.equal(back.target, lap.time, "the lap time is the target");
    for (const k of ["t", "s", "x"]) assert.ok(bytes(back.ghost[k]).equals(bytes(lap[k])), k + " samples byte-equal");
  }
});

test("DeepLink.openChallenge stages a time trial on the link's circuit and conditions against its ghost", async () => {
  const shared = await profile().GhostShare.encode(lap, { track: "monza", cond: COND });
  const p = profile();
  const res = await p.DeepLink.openChallenge(shared.url, p.G, p.hooks);
  assert.equal(res.ok, true);
  assert.equal(res.target, lap.time);
  assert.equal(p.G.flow, "gp"); assert.equal(p.G.session, "tt");
  assert.equal(p.G.trackIdx, 1, "monza");
  assert.equal(p.G.raceWeather, "fog"); assert.equal(p.G.raceTimeOfDay, "dusk");
  assert.deepEqual([p.calls.stop, p.calls.restore, p.calls.reset, p.calls.open], [1, 1, 1, 1]);
  assert.equal(p.GhostShare.hasGuest("monza"), true, "the guest rival is the race's ghost");
  assert.equal(p.GhostShare.bestTime(), lap.time);
  assert.deepEqual({ ...p.GhostShare.guest().cond }, COND);
});

test("a challenge from today's Daily stays on the Daily's own plan", async () => {
  const shared = await profile().GhostShare.encode(lap, { track: "monza", day: "2026-11-26", cond: COND });
  const p = profile();
  const res = await p.DeepLink.openChallenge(shared.code, p.G, p.hooks);
  assert.equal(res.ok, true); assert.equal(res.daily, true);
  assert.deepEqual(p.calls.select, ["2026-11-26"]);
  assert.equal(p.G.raceWeather, "dry", "the Daily pins its own weather");
});

test("a Daily ghost link restages the class its lap was set in; a link without one opens the standard Daily (#14888)", async () => {
  const day = "2026-11-26";
  for (const [cls, want] of [["open", "open"], ["standard", "standard"], [undefined, undefined], ["lava", undefined], [{ a: 1 }, undefined]]) {
    const shared = await profile({ plain: true }).GhostShare.encode(lap, { track: "monza", day, class: cls, cond: COND });
    assert.equal(shared.ok, true);
    const p = profile({ plain: true });
    const res = await p.DeepLink.openChallenge(shared.url, p.G, p.hooks);
    assert.equal(res.ok, true, String(cls)); assert.equal(res.daily, true);
    assert.deepEqual([p.calls.select, p.calls.mode], [[day], [want]], String(cls));
  }
  // An older build's envelope has no class field at all, and the class stays outside `h`: both still verify.
  const shared = await profile({ plain: true }).GhostShare.encode(lap, { track: "monza", day, class: "open" });
  const env = JSON.parse(Buffer.from(shared.code.split(".")[2], "base64url").toString());
  delete env.class;
  const p = profile({ plain: true });
  const res = await p.DeepLink.openChallenge(JSON.stringify(env), p.G, p.hooks);
  assert.equal(res.ok, true);
  assert.deepEqual(p.calls.mode, [undefined], "DailyChallenge.select defaults to standard");
});

// The real RaceSettings on a profile's page: stage() is what opening RACE SETTINGS does to the draft.
function raceSettings(p, over) {
  vm.runInContext(read("js/race/race-settings.js").replace(/^const RaceSettings\b/m, "var RaceSettings"), p.ctx, { filename: absSrc("js/race/race-settings.js") });
  const G = { flow: "gp", session: "tt", trackIdx: 1, season: null, daily: null, netLobby: { roomChanged() {} },
    raceLaps: 4, raceWeather: "rain", raceTimeOfDay: "night", raceChangeable: false, store: { get: (_k, d) => d, set() { return true; } },
    $: () => null, GAME_LAPS: 3, TT_LAPS: 4, scheduleFlybyTrack() {}, buildSelect() {}, els: {}, ...over };
  const rs = p.ctx.RaceSettings.create(G, { Tracks: { LIST: [{ id: "spa", gpLaps: 44 }, { id: "monza", gpLaps: 53 }] },
    SettingRow: { paint() {}, disable() {}, wire() {} }, SeasonCal: { formatLaps: (n) => n } });
  const stage = () => { rs.resetDraft(); try { rs.openRaceSettings("select"); } catch (_) { /* inert sheet: stageDraft ran first */ } };
  return { G, stage };
}

test("a Daily link's conditions never reach a later free time trial on that circuit (#14888)", async () => {
  const day = "2026-11-26";
  const shared = await profile().GhostShare.encode(lap, { track: "monza", day, cond: COND });
  const plan = { day, weather: "wet", tod: "dawn", class: "standard" };
  for (const via of ["link, settings opened", "link, left from the picker", "guest already in, settings opened"]) {
    const p = profile();
    if (via.startsWith("link")) assert.equal((await p.DeepLink.openChallenge(shared.url, p.G, p.hooks)).daily, true);
    else assert.equal(p.GhostShare.installGuest(await p.GhostShare.decode(shared.code)), true);
    let active = plan;
    const { G, stage } = raceSettings(p, { daily: { current: () => active } });
    if (via.endsWith("settings opened")) {
      stage();
      assert.deepEqual([G.raceWeather, G.raceTimeOfDay], ["wet", "dawn"], via + ": the Daily's own plan wins");
    }
    active = null;   // back to the title: the Daily is stopped
    stage();
    assert.deepEqual([G.raceWeather, G.raceTimeOfDay], ["dry", "default"], via);
    assert.equal(p.GhostShare.hasGuest("monza"), true, via + ": the rival stays");
  }
});

test("RACE SETTINGS stages a TT draft in the link's conditions once, else the defaults", async () => {
  const shared = await profile().GhostShare.encode(lap, { track: "monza", cond: COND });
  for (const [guestTrack, want] of [["monza", ["fog", "dusk"]], [null, ["dry", "default"]], ["spa", ["dry", "default"]]]) {
    const p = profile();   // the real GhostShare guest slot
    if (guestTrack) {
      const d = await p.GhostShare.decode(shared.code);
      assert.equal(p.GhostShare.installGuest({ ...d, track: guestTrack }), true);
    }
    const { G, stage } = raceSettings(p);
    stage();
    assert.deepEqual([G.raceWeather, G.raceTimeOfDay], want, String(guestTrack));
    // The guest stays the rival, but a later draft on that circuit is the player's own again (review F1).
    stage();
    assert.deepEqual([G.raceWeather, G.raceTimeOfDay], ["dry", "default"], String(guestTrack) + ": one-shot");
    if (guestTrack) assert.equal(p.GhostShare.hasGuest(guestTrack), true);
  }
});

test("a malformed or oversize challenge link is refused with no throw and stages nothing", async () => {
  const good = await profile({ plain: true }).GhostShare.encode(lap, { track: "monza", cond: COND });
  const body = good.code.split(".")[2];
  const json = (o) => "APXG1.p." + Buffer.from(JSON.stringify(o)).toString("base64url");
  const env = JSON.parse(Buffer.from(body, "base64url").toString());
  const rows = [
    ["empty", ""], ["null", null], ["number", 42], ["object", { ghost: 1 }], ["bare fragment", "#ghost="],
    ["bad base64", "#ghost=APXG1.p.!!!"], ["wrong magic", "APXG2.p." + body], ["bad mode", "APXG1.q." + body],
    ["truncated", good.code.slice(0, -40)], ["not JSON", "APXG1.p." + Buffer.from("{nope").toString("base64url")],
    ["oversize code", "APXG1.p." + "A".repeat(64 * 1024 + 1)], ["oversize pasted JSON", "{" + " ".repeat(512 * 1024 + 1) + "}"],
    ["edited time", json({ ...env, time: env.time - 5 })], ["edited sample", json({ ...env, x: env.x.map((v, i) => i === 3 ? v + 1 : v) })],
    ["unknown circuit", json({ ...env, track: "atlantis", h: undefined })], ["no circuit", json({ ...env, track: "" })],
  ];
  for (const [name, value] of rows) {
    const p = profile({ plain: true });
    let res;
    await assert.doesNotReject(async () => { res = await p.DeepLink.openChallenge(value, p.G, p.hooks); }, name);
    assert.equal(res.ok, false, name);
    assert.equal(p.G.session, "none", name + ": nothing staged");
    assert.equal(p.calls.open, 0, name);
    assert.equal(p.GhostShare.guest(), null, name + ": no guest installed");
  }
  // A garbled conditions block keeps the ghost and drops to the picker's defaults.
  for (const cond of [{ weather: "lava" }, "fog", [1], { weather: "rain", tod: "noon" }]) {
    const p = profile({ plain: true });
    const res = await p.DeepLink.openChallenge(json({ ...env, cond }), p.G, p.hooks);
    assert.equal(res.ok, true, JSON.stringify(cond));
    assert.deepEqual(res.cond ? { ...res.cond } : null, cond && cond.weather === "rain" ? { weather: "rain", tod: "default" } : null);
  }
  // A hook that throws, or a circuit decode knows but staging cannot find, is refused with no guest left behind (review F2).
  for (const [name, mutate, reason] of [["throwing hook", (p) => { p.hooks.open = () => { throw new Error("boom"); }; }, "corrupt"],
    ["circuit gone", (p) => { p.ctx.Tracks.LIST.find = () => ({ id: "monza" }); p.ctx.Tracks.LIST.findIndex = () => -1; p.ctx.Tracks.LIST.some = () => false; }, "unknown-track"]]) {
    const p = profile({ plain: true });
    mutate(p);
    let res;
    await assert.doesNotReject(async () => { res = await p.DeepLink.openChallenge(good.code, p.G, p.hooks); }, name);
    assert.deepEqual([res.ok, res.reason], [false, reason], name);
    assert.equal(p.GhostShare.guest(), null, name + ": guest cleared");
  }
});

test("DeepLink.openChallenge restores flow, session and track when the door throws (#7749)", async () => {
  const shared = await profile().GhostShare.encode(lap, { track: "monza", cond: COND });
  const p = profile();
  p.hooks.open = () => { throw new Error("door broke"); };
  const res = await p.DeepLink.openChallenge(shared.url, p.G, p.hooks);
  assert.equal(res.ok, false);
  assert.deepEqual([p.G.flow, p.G.session, p.G.trackIdx], ["title", "none", 0]);
});
