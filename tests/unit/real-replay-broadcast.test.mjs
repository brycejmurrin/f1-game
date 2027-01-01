// REAL REPLAY BROADCAST (js/race/replay-broadcast.js with the replay): tower, director rules, battles, PiP and
// the running order's speeds. Split from real-replay-vm.test.mjs (M1-15).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");
import { ROOT, host, scriptIn, line, loadReplayBroadcast, transportReplay } from "../helpers/real-replay-fixtures.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";
import { loadRig, makeTrack, runFiles } from "../helpers/camera-rig.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";

// The replay pair formats laps through Dom.fmtLap (#9207): a real Dom for the sandboxes below.
const domFor = () => seedDom(vm.createContext({ Math, isFinite })).Dom;

test("WATCH opens a late lap on a running car when the selected driver's trace has ended", () => {
  const { replay, G, cars, drivers, options, snaps } = transportReplay();
  drivers[0].lapStart[1] = 18;
  assert.equal(replay.start({ ...options, startLap: 2, follow: "BBB" }), true);
  assert.equal(replay.status().follow, "AAA");
  assert.equal(G.player, cars[0]);
  assert.equal(cars[1].retired, true);
  assert.equal(snaps.at(-1), 900);
});

test("WATCH rebuilds TV cards on a paused seek without treating the jump as a pass", () => {
  const { document } = makeDom();
  const { replay, G, cars, options, ctx } = transportReplay({ document, Dom: domFor() }, { completeSubject: true });
  for (const file of ["js/overlay/feed.js", "js/race/tv-graphics.js"]) {
    vm.runInContext(fs.readFileSync(absSrc(file), "utf8"), ctx, { filename: absSrc(file) });
  }
  G.hudPrefs = { ...G.hudPrefs, hudProfile: "minimal" };
  options.traces.cars[1] = line(50, 45, 0, 0, 30);
  options.traces.cars[2] = line(0, 55, 0, 0, 30);
  options.script.fastest = { t: 2, num: 2 };
  cars[0].best = 80;
  G.ranked = cars.slice();
  replay.start(options);
  replay.tick(0);
  const lower = document.getElementById("tvg-lower"), fastest = document.getElementById("tvg-fastest");
  assert.equal(fastest.hidden, true, "a roster time does not set a replay record");
  G.ranked = [cars[1], cars[0]];
  replay.tick(6);
  assert.equal(lower.hidden, false);
  assert.equal(fastest.textContent, "FASTEST LAP  ·  BBB");
  const purple = () => document.getElementById("bc-tower").querySelectorAll(".fl").map((li) => li.querySelector("button").dataset.code);
  assert.deepEqual(purple(), ["BBB"], "one row is fastest-lap purple once it is set (#15764)");

  replay.setPaused(true);
  replay.seek(0);
  assert.equal(lower.hidden, true);
  assert.equal(fastest.hidden, true);
  assert.deepEqual(purple(), [], "and none before it");
  replay.seek(8);
  assert.deepEqual(purple(), ["BBB"]);
  assert.equal(lower.hidden, true);
  assert.equal(fastest.textContent, "FASTEST LAP  ·  BBB");
  replay.setPaused(false);
  replay.tick(0.25);
  assert.equal(lower.hidden, true);
});

test("WATCH plate follows the recorded driver and keeps trace speed during a paused driver change", () => {
  const { document } = makeDom();
  const { replay, G } = transportReplay({ document, HudReadouts: {
    spdPlate: kph => ({ n: Math.round(kph), unit: "KPH" }),
  } }, { completeSubject: true });
  const plate = document.getElementById("bc-viewer");
  replay.seek(1);
  assert.equal(document.body.dataset.spectator, "watch");
  assert.equal(plate.children[1].textContent, "P1  ·  Driver A");
  assert.equal(plate.children[2].textContent, "180 KPH");
  replay.setPaused(true);
  replay.tick(0.25);
  assert.equal(G.player.speed, 0);
  replay.follow("BBB");
  assert.equal(plate.children[1].textContent, "P2  ·  Driver B");
  assert.equal(plate.children[2].textContent, "162 KPH");
  replay.stop();
  assert.equal(document.body.dataset.spectator, undefined);
  assert.equal(document.querySelector("#bc-viewer"), null);
});

test("WATCH identifies the angle and hides speed across an unrecorded position gap", () => {
  const { document } = makeDom();
  const { replay, G, options, ctx } = transportReplay({ document, HudReadouts: {
    spdPlate: kph => ({ n: Math.round(kph), unit: "KPH" }),
  } });
  const modes = vm.runInContext("CamModes.CAM_MODES", ctx);
  for (const mode of modes) mode.label = mode.id.toUpperCase();
  options.traces.cars[1] = { t: [0, 1, 25, 26], prog: [0, 50, 900, 950], x: [0, 0, 0, 0] };
  replay.start(options);
  replay.setPaused(true);
  replay.seek(15);
  const plate = document.querySelector("#bc-viewer");
  assert.equal(plate.children[2].hidden, true);
  const picks = [];
  G.setCamMode = (index, options) => { G.camMode = index; picks.push(options); };
  assert.equal(replay.setCamera("heli"), true);
  assert.equal(plate.children[0].textContent, "RACE REPLAY · HELI");
  assert.equal(picks[0].persist, false);
  assert.ok(picks[0].owner);
  replay.seek(25.5);
  assert.equal(plate.children[2].textContent, "180 KPH");
});

test("WATCH retains a classified finisher through a missing position tail; a timed retirement still says OUT", () => {
  const { document } = makeDom();
  const { replay, G, cars, drivers, options } = transportReplay({ document });
  Object.assign(drivers[0], { grid: 1, laps: [10, 15] });
  Object.assign(drivers[1], { grid: 2, lapStart: [0, 11], laps: [11, 16], dnf: false });
  const retired = { code: "CCC", num: 3, grid: 3, dnf: true, outT: 16, lapStart: [0], laps: [] };
  const retiredCar = { code: retired.code };
  drivers.push(retired);
  cars.push(retiredCar);
  options.seats.set(retiredCar, retired);
  options.traces.cars[3] = line(-30, 40, 0, 0, 20);
  options.follow = "BBB";
  options.camera = "heli";
  const tower = document.getElementById("bc-tower");
  replay.stop();
  tower.replaceChildren();   // Mini DOM does not clear children on textContent assignment.
  replay.start(options);
  replay.setPaused(true);

  const row = (code) => tower.querySelectorAll("button").find((b) => b.dataset.code === code);
  const label = (code) => row(code).getAttribute("aria-label");
  const plate = document.getElementById("bc-viewer");

  replay.seek(12);
  const head = tower.querySelector(".bc-head");
  assert.equal(head.getAttribute("aria-label"), head.textContent + ". Timing tower: show intervals between drivers");
  assert.match(head.textContent, /^LAP \d+\/\d+ · GAP$/);
  assert.equal(label("BBB"), "P2 BBB +1.00, on camera");
  replay.seek(14);
  assert.equal(label("BBB"), "P2 BBB NO FEED, on camera");
  assert.equal(row("BBB").parentNode.classList.contains("out"), false);
  assert.equal(plate.children[2].textContent, "NO FEED");
  assert.equal(G.player, cars[1], "the manually chosen camera stays on its subject");
  assert.equal(cars[1].retired, true, "the expired puppet is still parked");
  assert.equal(replay.follow("BBB"), null, "expired footage is unavailable for camera selection");
  assert.equal(row("CCC").parentNode.classList.contains("out"), false);
  replay.seek(16);
  assert.equal(row("CCC").parentNode.classList.contains("out"), true);
  assert.equal(retiredCar.retired, false, "sporting retirement does not wait for the position tail to expire");

  replay.seek(12);
  assert.equal(label("BBB"), "P2 BBB +1.00, on camera");
  assert.equal(row("CCC").parentNode.classList.contains("out"), false);
  assert.equal(cars[1].retired, false);
});

// The pause card reads RealRace.status().reel, which is the replay's own answer while one runs (real-replay-vm.test.mjs).
test("scrubbed past the last highlight, the plate and the replay's status both leave HIGHLIGHTS (#14534)", () => {
  const { document } = makeDom();
  const { replay, options } = transportReplay({ document }, { completeSubject: true });
  options.script.passes = [{ t: 5, lap: 1, by: 2, over: 1, pos: 1 }];
  replay.start({ ...options, reel: true });
  const labels = () => [document.querySelector("#bc-viewer").children[0].textContent, replay.status().reel];
  assert.deepEqual(labels(), ["HIGHLIGHTS", 1]);
  replay.seek(25);
  assert.deepEqual(labels(), ["RACE REPLAY", 0]);
  replay.seek(5);
  assert.deepEqual(labels(), ["HIGHLIGHTS", 1], "scrubbing back returns to the reel");
  replay.stop();
});

test("clicking a timing row without current footage leaves AUTO in control", () => {
  const { document } = makeDom();
  const { replay } = transportReplay({ document });
  const tower = document.getElementById("bc-tower");
  replay.seek(15);
  const buttons = tower.querySelectorAll("button");
  const unavailable = buttons.find(button => button.dataset.code === "BBB");
  assert.ok(unavailable, "the classification still includes the driver without footage");
  unavailable.setAttribute("data-code", unavailable.dataset.code); // Mini DOM does not reflect dataset into selector attributes.
  tower.dispatchEvent({ type: "click", target: unavailable });
  assert.equal(replay.status().follow, "AAA");
  assert.equal(replay.autoOn(), true);
});

test("WATCH event cursor preserves equal-time dispatch, caption bounds, rewinds, restart and reel cuts", () => {
  const { replay, G, options } = transportReplay({}, { completeSubject: true });
  const seen = [], cards = [];
  G.raceRadio = { commentates: () => true, replayEvent: (h) => { seen.push(h.t); return true; } };
  G.announce = (...args) => cards.push(args);
  options.script.passes = [0, 1, 4, 4, 5, 12, 20].map((t, i) => ({ t, lap: i + 1, by: 1, over: 2 }));
  replay.start(options);
  replay.tick(0);
  replay.tick(4);
  replay.tick(0);
  assert.deepEqual(seen, [0, 1, 4, 4], "inclusive time boundary and same-time order, once each");
  replay.seek(8); replay.tick(0);
  assert.deepEqual(seen.slice(4), [5], "caption window includes exactly T minus three seconds");
  replay.tick(0); assert.equal(seen.length, 5, "no repeated event while the clock holds");
  replay.seek(1); replay.tick(0);
  assert.deepEqual(seen.slice(5), [0, 1], "rewind releases the previous cursor history");
  replay.setSpeed(8); replay.seek(4); replay.tick(0);
  assert.equal(cards.length, 3, "fast playback captions both equal-time events and the window's earlier event");
  const valid = cards.at(-1)[3];
  replay.seek(20); assert.equal(valid(), false, "seek still invalidates accepted caption callbacks");
  replay.setSpeed(1); replay.tick(0); assert.equal(seen.at(-1), 20);
  replay.start({ ...options, reel: true });
  seen.length = 0; replay.tick(0); replay.skip(); replay.skip(); replay.tick(8);
  assert.deepEqual(seen, [0, 12], "restart and explicit reel cuts reset to the new event window");
  replay.stop();
});

// ── BROADCAST (js/race/replay-broadcast.js): the timing tower and the AUTO director ──
test("BROADCAST event windows retain stable ties and absolute shown indices without rereading race history", () => {
  const B = loadReplayBroadcast(vm.createContext({}));
  const rank = { out: 4, pass: 3, fastest: 2, pit: 1 };
  const list = Array.from({ length: 203 }, (_, i) => ({ t: Math.floor(i / 3), kind: ["pit", "pass", "out", "radio", "fastest"][i % 5], num: i % 7 ? i % 5 : null }));
  const old = (T, shown, lead, ok) => {
    let best = null;
    for (let i = 0; i < list.length; i++) {
      const h = list[i];
      if (h.t < T) continue;
      if (h.t > T + lead) break;
      if (shown.has(i) || h.num == null || !rank[h.kind] || (ok && !ok(h.num))) continue;
      if (!best || rank[h.kind] > rank[best.h.kind]) best = { i, h };
    }
    return best;
  };
  for (const T of [-1, 0, 1, 25, 25.5, 66, 67, 100]) for (const lead of [0, 1, 8]) for (const shown of [new Set(), new Set([2, 75, 77, 200])]) {
    for (const ok of [undefined, (num) => num !== 1, (num) => num === 1]) {
      const actual = B.nextEvent(list, T, shown, lead, ok), expected = old(T, shown, lead, ok);
      assert.equal(actual?.i, expected?.i, "same stable absolute event index at " + T);
      if (actual) assert.equal(actual.h, expected.h, "the original event object is retained");
    }
  }
  let reads = 0;
  const counted = list.map((h) => ({ ...h, get t() { reads++; return h.t; } }));
  assert.equal(B.nextEvent(counted, 100, new Set(), 8), null);
  assert.ok(reads <= 8, "a fully past 203-event history takes logarithmic timestamp reads: " + reads);
});

test("BROADCAST tower: the grid at lights out, the leader and gaps at the last line, the car out last, the fastest lap once it is set", async () => {
  const g = await createGame({ track: "baku" });
  try {
    const { script } = scriptIn(g);
    const B = vm.runInContext("ReplayBroadcast", g.ctx);
    const racing = script.drivers.filter((d) => !d.dns);
    const grid = host(B.towerAt(script, 0));
    assert.deepEqual(grid.map((r) => r.code), host(racing.slice().sort((a, b) => (a.grid || 99) - (b.grid || 99)).map((d) => d.code)), "before the first line the grid is the order");
    assert.ok(grid.every((r) => r.gap == null && !r.out), "no gaps and nobody out yet");
    // Just after the leader starts lap 32: 31 laps done at the front.
    const lead = script.drivers.find((d) => d.pos === 1);
    const T = lead.lapStart[31] + 1;
    const rows = host(B.towerAt(script, T));
    assert.equal(rows[0].code, "RUS"); assert.equal(rows[0].lap, 31); assert.equal(rows[0].gap, null);
    assert.ok(rows[1].gap > 0, "P2 carries a gap: " + rows[1].gap);
    assert.ok(rows[1].interval > 0 && Math.abs(rows[1].interval - rows[1].gap) < 1e-6, "P2's interval is its gap");
    const out = rows.filter((r) => r.out);
    assert.ok(out.some((r) => r.code === "STR"), "Stroll out on lap 8");
    assert.ok(rows.findIndex((r) => r.out) >= rows.length - out.length, "the cars out come last");
    for (let i = 2; i < rows.length; i++) {
      const a = rows[i - 1], b = rows[i];
      if (!a.out && !b.out && a.lap === b.lap && !a.down && !b.down && a.gap != null && b.gap != null) assert.ok(b.gap >= a.gap, "gaps grow down the tower at one line: " + a.code + " " + a.gap + " / " + b.code + " " + b.gap);
    }
    assert.ok(rows.filter((r) => !r.out).every((r) => /^[SMHIW]$/.test(r.tyre || "")), "every running car shows its tyre");
    assert.equal(B.fmtGap(rows[0], "gap"), "LEADER");
    assert.match(B.fmtGap(rows[1], "gap"), /^\+\d+\.\d{1,2}$/);   // hundredths under ~10 s (HudReadouts.fmtGapSec), tenths above
    // The fastest lap turns purple only once it is set.
    const f = script.fastest;
    assert.ok(host(B.towerAt(script, f.t - 1)).every((r) => !r.fastest));
    assert.deepEqual(host(B.towerAt(script, f.t + 1)).filter((r) => r.fastest).map((r) => r.num), [f.num]);
  } finally { g.close(); }
});

test("BROADCAST towerAt: pools rows and skips rebuild when the timing-line sample is unchanged", async () => {
  const g = await createGame({ track: "baku" });
  try {
    const { script } = scriptIn(g);
    const B = vm.runInContext("ReplayBroadcast", g.ctx);
    const lead = script.drivers.find((d) => d.pos === 1);
    const T0 = lead.lapStart[31] + 1;
    const T1 = T0 + 0.2; // still between timing lines at 4 Hz tower tick
    const a = B.towerAt(script, T0);
    const snap = host(a);
    const b = B.towerAt(script, T1);
    assert.equal(b, a, "same pooled array when the discrete sample is unchanged");
    assert.deepEqual(host(b), snap, "pooled rows keep the same tower content across a skipped rebuild");
    // towerAt owns the one sample hash: no second, test-only copy that could drift from it (#7319 R5).
    assert.equal(B.towerSample, undefined, "towerSample is not exported");
    // Advance past the next leader crossing: sample and content must move.
    const T2 = lead.lapStart[32] + 1;
    const c = B.towerAt(script, T2);
    assert.equal(c, a, "still the module pool");
    assert.equal(c[0].lap, 32, "leader lap advances after the next crossing");
    assert.notDeepEqual(host(c).map((r) => r.lap), snap.map((r) => r.lap), "row content updates on a new sample");
  } finally { g.close(); }
});

test("BROADCAST director rules: the tightest battle up the order first, the next event by weight, never the same shot twice", async () => {
  const g = await createGame({ track: "baku" });
  try {
    const B = vm.runInContext("Broadcast", g.ctx);
    const cars = [{ key: "a", prog: 1000, speed: 60 }, { key: "b", prog: 970, speed: 60 }, { key: "c", prog: 600, speed: 60 }, { key: "d", prog: 590, speed: 60 }, { key: "e", prog: 400, speed: 60 }];
    const fights = host(B.battles(cars));
    assert.deepEqual(fights.map((x) => x.key), ["d", "b"], "0.17 s for P4 beats 0.5 s for P2; 3 s is no battle");
    const list = [{ t: 10, kind: "pit", num: 1 }, { t: 11, kind: "pass", num: 2 }, { t: 12, kind: "radio", num: 4 }, { t: 30, kind: "out", num: 3 }];
    const replay = vm.runInContext("ReplayBroadcast", g.ctx);
    assert.equal(replay.nextEvent(list, 5, new Set(), 8).h.kind, "pass", "a pass outranks a stop in the same window");
    assert.equal(replay.nextEvent(list, 5, new Set([1]), 8).h.kind, "pit", "shown once");
    assert.equal(replay.nextEvent(list, 5, new Set(), 3), null, "nothing in the next 3 s");
    for (let n = 0; n < 6; n++) assert.notEqual(B.shotFor("pass", "side", n), "side");
  } finally { g.close(); }
});

test("BROADCAST holds an event through its aftermath and keeps the wall-clock minimum at every replay rate", () => {
  for (const speed of [0.25, 1, 8]) {
    const ctx = vm.createContext({ Log: { info() {}, debug() {} },
      CamModes: { CAM_MODES: ["side", "heli", "chase", "tcam", "cinematic", "low"].map((id) => ({ id })) } });
    const B = loadReplayBroadcast(ctx), cuts = [];
    const cars = [{ code: "AAA" }, { code: "BBB" }];
    const G = { camMode: 0, setCamMode: (m) => { G.camMode = m; } };
    const bc = B.create(G, { setFollow: (c) => cuts.push(c.code) });
    const eventAt = 5 * speed + 6 * Math.max(1, speed);
    const st = { script: { drivers: [] }, T: 0, speed, reel: false, follow: cars[0],
      list: [{ t: eventAt, kind: "pass", num: 1 }, { t: eventAt + 3, kind: "pit", num: 2 }],
      missingFootage: () => false, carOf: (n) => cars[n - 1], running: () => [] };
    const advance = (dt) => { st.T += dt * speed; bc.tick(dt, st); };
    bc.start({ auto: true, tower: false });
    advance(5);
    assert.deepEqual(cuts, ["AAA"], speed + "x selects the upcoming pass");
    advance(4.9);
    assert.equal(cuts.length, 1, speed + "x retains the five wall-second minimum");
    advance(0.1);
    advance((eventAt + 2 - st.T) / speed - 0.01);
    assert.equal(cuts.length, 1, speed + "x keeps the pass through its aftermath");
    advance(0.02);
    assert.deepEqual(cuts, ["AAA", "BBB"], speed + "x can cover the next event after the hold");
    bc.setLocked(true); bc.setLocked(false);
    st.list.push({ t: st.T + 5 * speed + 1, kind: "pass", num: 1 });
    advance(5.1);
    assert.equal(cuts.at(-1), "AAA", "a released viewer lock does not retain the old event hold");
    bc.resetTiming(); st.T = 0;
    st.list = [{ t: 1, kind: "pass", num: 2 }];
    advance(0.01);
    assert.equal(cuts.at(-1), "BBB", "a seek releases the old event hold");
    bc.manual(); bc.setAuto(true);
    st.list.push({ t: 1, kind: "pit", num: 1 });
    advance(0.01);
    assert.equal(cuts.at(-1), "AAA", "AUTO immediately releases the viewer's hold");
    bc.stop();
  }
});

test("BROADCAST battles: reuses one pooled array across calls (Director / PiP / ExtraRigs hot path)", async () => {
  const g = await createGame({ track: "baku" });
  try {
    const B = vm.runInContext("Broadcast", g.ctx);
    const cars = [{ key: "a", prog: 1000, speed: 60 }, { key: "b", prog: 970, speed: 60 }, { key: "c", prog: 600, speed: 60 }, { key: "d", prog: 590, speed: 60 }];
    const a = B.battles(cars);
    const snap = host(a);
    const b = B.battles(cars);
    assert.equal(b, a, "same pooled fights array");
    assert.deepEqual(host(b), snap, "content stable across reuse");
    assert.equal(b.length, 2);
    // Fewer battles: length shrinks without allocating a new array.
    const tight = [{ key: "a", prog: 1000, speed: 60 }, { key: "b", prog: 400, speed: 60 }];
    const c = B.battles(tight);
    assert.equal(c, a, "still the pool when the fight count drops");
    assert.equal(c.length, 0, "3 s gap is not a battle");
  } finally { g.close(); }
});

test("BROADCAST battles: the crawl floor rides the pace scale when the caller passes vTop()/VMAX (4-F6)", () => {
  // The same slow corner at OVERALL SPEED pace 1 and pace 0.5: every ground speed and so every progress gap
  // halves. In seconds it is the same fight, but a raw 20 m/s floor reads it twice as tight at the low pace.
  const B = vm.runInContext("(function(){" + fs.readFileSync(path.join(ROOT, "js/race/broadcast.js"), "utf8") + ";return Broadcast;})()", vm.createContext({}), { filename: absSrc("js/race/broadcast.js") });
  const at = (k) => host(B.battles([{ key: "a", prog: 1000 * k, speed: 5 * k }, { key: "b", prog: 1000 * k - 8 * k, speed: 5 * k }], k));
  const full = at(1), half = at(0.5);
  assert.equal(full.length, 1);
  assert.ok(Math.abs(full[0].gapS - 0.4) < 1e-9, "pace 1: 8 m under the 20 m/s floor is 0.4 s: " + full[0].gapS);
  assert.ok(Math.abs(half[0].gapS - full[0].gapS) < 1e-9, "pace 0.5 reads the same seconds: " + half[0].gapS);
  const real = host(B.battles([{ key: "a", prog: 1000, speed: 5 }, { key: "b", prog: 992, speed: 5 }]));
  assert.ok(Math.abs(real[0].gapS - 0.4) < 1e-9, "no scale (WATCH's real m/s): the plain 20 m/s floor");
});

test("BROADCAST in WATCH (camera AUTO): the tower goes up, the director cuts to the car in the next event with a new shot, a follow key hands the picture over, the results take it down", async () => {
  const g = await createGame({ track: "baku", storage: { tyreWear: "real" } });
  try {
    const { G } = g;
    const RR = vm.runInContext("RealRace", g.ctx), R = vm.runInContext("RealReplay", g.ctx), CM = vm.runInContext("CamModes", g.ctx);
    const { script } = scriptIn(g);
    const traces = { frame: "track", cars: { 63: line(-14, 50, 0, -5, 400), 16: line(-22, 48, 1, -5, 400), 18: line(-30, 45, -1, -5, 60) } };
    const side = CM.CAM_MODES.findIndex((m) => m.id === "side");
    RR.launch(script, { seat: "LEC", watch: true, camera: "auto", traces, startLap: 1 });
    await g.settle(() => G.track && G.track.def && G.track.def.id === "baku" && (G.state === "count" || G.state === "race"), 8000);
    g.step(2);
    let bc = RR.status().replay.broadcast;
    assert.ok(bc && bc.auto && bc.tower, JSON.stringify(bc));
    assert.equal(G.camMode, side, "AUTO opens on the TV trackside shot");
    const doc = g.sandbox.document;
    assert.equal(doc.getElementById("bc-tower").hidden, false, "the tower is up");
    assert.ok(doc.body.classList.contains("bc-on"));
    g.apex.go();
    g.step(30);
    assert.ok(RR.status().replay.broadcast.rows >= 20, "a row per driver: " + RR.status().replay.broadcast.rows);
    // The next event with a traced car in it, a few seconds ahead.
    const codeOf = (num) => script.drivers.find((d) => d.num === num).code;
    const h = R.highlightsFor(script).find((x) => (x.num === 63 || x.num === 16) && ["pass", "pit", "out", "fastest"].includes(x.kind) && x.t > 20 && x.t < 380);
    assert.ok(h, "an event for Russell or Leclerc in the first 380 s");
    RR.replay().follow(h.num === 63 ? "LEC" : "RUS");   // on the OTHER car, so the cut is visible
    const before = RR.status().replay.broadcast;
    // The director's first cut comes SHOT_MIN_S after the opening shot: land the clock so the event is
    // still ahead then, inside its lead.
    RR.replay().seek(h.t - 9);
    g.step(60 * 7);
    bc = RR.status().replay.broadcast;
    assert.equal(bc.manual, false);
    assert.ok(bc.cuts > before.cuts, "the director cut: " + JSON.stringify(bc));
    assert.equal(RR.status().replay.follow, codeOf(h.num), "onto the car in the " + h.kind + " at " + h.t);
    assert.notEqual(bc.shot, "side", "with a new shot");
    // A follow key: the viewer has the picture, and the director waits.
    g.sandbox.dispatchEvent({ type: "keydown", code: "Period", repeat: false, target: null, preventDefault() {}, stopPropagation() {} });
    assert.equal(RR.status().replay.broadcast.manual, true);
    // UI-10 (hunt2): focus left on a transport button after a click kept the
    // replay keys dead. Its character keys now reach the replay; Space stays the
    // button's own, and a select keeps every key.
    const key = (code, target) => g.sandbox.dispatchEvent({ type: "keydown", code, repeat: false, target, preventDefault() {}, stopPropagation() {} });
    const inBar = (tagName, extra) => ({ tagName, ...extra, closest: (sel) => (sel === ".watch-transport" ? {} : null) });
    const sp0 = RR.status().replay.speed, paused0 = RR.status().replay.paused;
    key("Equal", inBar("BUTTON"));
    assert.ok(RR.status().replay.speed > sp0, "speed up from a focused transport button");
    key("Minus", inBar("INPUT", { type: "range" }));
    assert.equal(RR.status().replay.speed, sp0, "and down from the focused timeline");
    key("Space", inBar("BUTTON"));
    assert.equal(RR.status().replay.paused, paused0, "Space presses the focused button, never pauses on top of it");
    key("Equal", inBar("SELECT"));
    assert.equal(RR.status().replay.speed, sp0, "a focused select keeps its keys");
    // #2101: Ctrl/Cmd/Alt chords are the browser's (Ctrl+Plus zoom): speed unchanged and the default NOT prevented;
    // the bare key and Shift+Equal ("+") still change speed.
    let prevented = 0;
    const chord = (code, mods, target) => g.sandbox.dispatchEvent({ type: "keydown", code, repeat: false, target, ...mods, preventDefault() { prevented++; }, stopPropagation() {} });
    for (const mods of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      chord("Equal", mods, inBar("BUTTON")); chord("Minus", mods, null);
    }
    assert.equal(RR.status().replay.speed, sp0, "modifier chords leave the playback speed alone");
    assert.equal(prevented, 0, "and leave the browser's zoom default alone");
    chord("Equal", { shiftKey: true }, inBar("BUTTON"));
    assert.ok(RR.status().replay.speed > sp0, "Shift+Equal is still the plus key");
    key("Minus", inBar("BUTTON"));
    assert.equal(RR.status().replay.speed, sp0);
    // The flag: the results take the tower down with the replay.
    RR.replay().seek(405);
    g.step(60 * 8);
    assert.equal(G.state, "results");
    g.step(1);
    assert.equal(doc.getElementById("bc-tower").hidden, true, "the tower comes down");
    assert.ok(!doc.body.classList.contains("bc-on"));
  } finally { g.close(); }
});

test("BROADCAST PiP pick: the followed car's battle partner (the car BEHIND when sandwiched), else the car in the next event, never the followed car", async () => {
  const g = await createGame({ track: "baku" });
  try {
    const B = vm.runInContext("ReplayBroadcast", g.ctx);
    const pick = (fights, follow, ev, kind) => host(B.pipPick(fights, follow, ev, kind));
    const fights = [{ key: "b", ahead: "a", gapS: 0.4 }, { key: "c", ahead: "b", gapS: 0.6 }];
    assert.deepEqual(pick(fights, "a", null), { key: "b", cam: "tcam", kind: "battle" }, "the leader: the car on its tail");
    assert.deepEqual(pick(fights, "b", null), { key: "c", cam: "tcam", kind: "battle" }, "sandwiched: the car BEHIND, the threat");
    assert.deepEqual(pick(fights, "c", null), { key: "b", cam: "tcam", kind: "battle" }, "the chaser: the car it is hunting");
    assert.deepEqual(pick([], "a", "h", "pit"), { key: "h", cam: "chase", kind: "pit" }, "no battle: the car in the next event");
    assert.equal(pick([], "a", "a", "pass"), null, "never the followed car");
    assert.equal(pick([], "a", null), null);
    // With the running order: the inset is never empty while another car runs.
    const run = [{ key: "a" }, { key: "b" }, { key: "c" }];
    const pickR = (follow, ev, kind) => host(B.pipPick([], follow, ev, kind, run));
    assert.deepEqual(pickR("a", null), { key: "b", cam: "tcam", kind: "behind" }, "the leader: the car behind");
    assert.deepEqual(pickR("b", null), { key: "c", cam: "tcam", kind: "behind" });
    assert.deepEqual(pickR("c", null), { key: "b", cam: "chase", kind: "ahead" }, "last: the car ahead");
    assert.deepEqual(pickR("z", null), { key: "a", cam: "chase", kind: "leader" }, "the followed car is out: the leader");
    assert.deepEqual(pickR("a", "c", "pit"), { key: "c", cam: "chase", kind: "pit" }, "an event still outranks the fallback");
    assert.equal(host(B.pipPick([], "a", null, null, [{ key: "a" }])), null, "alone on track: no inset");
  } finally { g.close(); }
});

test("BROADCAST PiP in WATCH with no battle (3 s apart): the inset is still up, on the car behind", async () => {
  const g = await createGame({ track: "baku", storage: { tyreWear: "real" } });
  try {
    const { G } = g;
    const RR = vm.runInContext("RealRace", g.ctx);
    const { script } = scriptIn(g);
    const traces = { frame: "track", cars: { 63: line(-14, 50, 0, -5, 400), 16: line(-164, 50, 1, -5, 400) } };   // Leclerc 150 m = 3 s back
    RR.launch(script, { seat: "RUS", watch: true, camera: "side", traces, startLap: 1 });
    await g.settle(() => G.track && G.track.def && G.track.def.id === "baku" && (G.state === "count" || G.state === "race"), 8000);
    g.step(2);
    g.apex.go();
    g.step(60);
    const bc = RR.status().replay.broadcast;
    assert.ok(bc && bc.pip, "a PiP: " + JSON.stringify(bc));
    assert.equal(bc.pip.code, "LEC");
    assert.equal(bc.pip.label, "BEHIND · LEC");
    RR.replay().stop();
  } finally { g.close(); }
});

test("WATCH in-game AUTO: a picked shot hands the viewer the picture, AUTO hands it back at once; the commentary hears the replay", async () => {
  const g = await createGame({ track: "baku", storage: { tyreWear: "real" } });
  try {
    const { G } = g;
    const RR = vm.runInContext("RealRace", g.ctx), R = vm.runInContext("RealReplay", g.ctx);
    const { script } = scriptIn(g);
    const traces = { frame: "track", cars: { 63: line(-14, 50, 0, -5, 400), 16: line(-22, 48, 1, -5, 400) } };
    const heard = [];
    const rr = G.raceRadio, real = rr.replayEvent;
    rr.replayEvent = (h, a, b) => { heard.push({ kind: h.kind, a: a && a.code, b: b && b.code }); return real(h, a, b); };
    RR.launch(script, { seat: "RUS", watch: true, camera: "side", traces, startLap: 1 });
    await g.settle(() => G.track && G.track.def && G.track.def.id === "baku" && (G.state === "count" || G.state === "race"), 8000);
    g.step(2);
    const rp = RR.replay();
    assert.equal(rp.autoOn(), false, "a hub shot other than AUTO: the viewer's camera");
    assert.equal(rr.debug().watch, true, "the commentator is in WATCH mode");
    assert.equal(rp.setAuto(true), true);
    assert.equal(rp.autoOn(), true);
    g.apex.go();
    g.step(5);
    assert.equal(RR.status().replay.broadcast.manual, false, "AUTO is not read as a viewer change");
    rp.takePicture();
    assert.equal(rp.autoOn(), false, "a picked shot: the viewer has the picture");
    rp.setAuto(true);
    assert.equal(rp.autoOn(), true, "AUTO: the director at once, no 20 s wait");
    // A traced car's highlight at 1x: handed to the commentator, not captioned.
    const h = R.highlightsFor(script).find((x) => (x.num === 63 || x.num === 16) && ["pass", "pit", "out", "fastest"].includes(x.kind) && x.t > 20 && x.t < 380);
    assert.ok(h, "an event for Russell or Leclerc");
    rp.seek(h.t - 1);
    g.step(60 * 2);
    assert.ok(heard.some((e) => e.kind === h.kind && e.a === script.drivers.find((d) => d.num === h.num).code), JSON.stringify({ h, heard }));
    rp.stop();
    assert.equal(rr.debug().watch, false, "the WATCH is over for the commentator");
    assert.equal(rp.autoOn(), false);
  } finally { g.close(); }
});

test("BROADCAST PiP in WATCH: two cars 8 m apart put the partner in the inset (labelled, through the mirror pass); the results clear it", async () => {
  const g = await createGame({ track: "baku", storage: { tyreWear: "real" } });
  try {
    const { G } = g;
    const RR = vm.runInContext("RealRace", g.ctx), MP = vm.runInContext("MirrorPass", g.ctx);
    const { script } = scriptIn(g);
    const traces = { frame: "track", cars: { 63: line(-14, 50, 0, -5, 400), 16: line(-22, 50, 1, -5, 400) } };   // Leclerc 8 m behind Russell, same pace
    RR.launch(script, { seat: "RUS", watch: true, camera: "side", traces, startLap: 1 });
    await g.settle(() => G.track && G.track.def && G.track.def.id === "baku" && (G.state === "count" || G.state === "race"), 8000);
    g.step(2);
    g.apex.go();
    g.step(60);
    const bc = RR.status().replay.broadcast;
    assert.ok(bc && bc.pip, "a PiP: " + JSON.stringify(bc));
    assert.equal(bc.pip.code, "LEC", "the car on Russell's tail");
    assert.equal(bc.pip.label, "ONBOARD · LEC");
    const mp = MP.instance().state().pip;
    assert.equal(mp.code, "LEC", "the mirror pass has the subject");
    assert.equal(mp.cam, "tcam");
    // Follow Leclerc: the inset turns to the car he is hunting.
    RR.replay().follow("LEC");
    g.step(20);
    assert.equal(RR.status().replay.broadcast.pip.code, "RUS");
    RR.replay().seek(405);
    g.step(60 * 8);
    assert.equal(G.state, "results");
    g.step(1);
    assert.equal(MP.instance().state().pip.code, null, "the results clear the subject");
  } finally { g.close(); }
});

test("BROADCAST manual camera ownership keeps the on-air shot and AUTO baseline current", () => {
  const { replay, G, options } = transportReplay();
  replay.start({ ...options, camera: "heli" });
  assert.equal(replay.status().broadcast.shot, "heli", "a fixed-camera launch reports its actual shot");
  G.camMode = 3; replay.takePicture();
  assert.equal(replay.status().broadcast.shot, "chase", "camera picker updates the on-air baseline");
  G.camMode = 2; replay.setLocked(true);
  assert.equal(replay.status().broadcast.shot, "heli", "transport camera lock updates the baseline too");
  replay.setAuto(true);
  replay.eventStep(1);
  assert.notEqual(replay.status().broadcast.shot, "heli", "AUTO chooses a different shot from the viewer's actual one");
  replay.stop();
});

test("WATCH pause stands the director's wall clock: a picked shot keeps its whole manual hold for the resume (#11573 H3)", () => {
  const { replay } = transportReplay();
  const step = (s) => { for (let i = 0; i < Math.round(s * 60); i++) replay.tick(1 / 60); };
  assert.equal(replay.setAuto(true), true);
  assert.equal(replay.autoOn(), true);
  replay.takePicture();
  assert.equal(replay.autoOn(), false, "a picked shot: the viewer has the picture");
  const held = replay.status().broadcast.manualRemaining;
  replay.setPaused(true);
  step(30);   // longer than the 20 s manual hold
  assert.equal(replay.autoOn(), false, "paused: the hold does not age, AUTO waits");
  assert.equal(replay.status().broadcast.manualRemaining, held, "the hold stands while paused");
  replay.setPaused(false);
  step(held - 1);
  assert.equal(replay.autoOn(), false, "playing: the hold ages again");
  step(2);
  assert.equal(replay.autoOn(), true, "the hold runs out on playing time only");
  replay.stop();
});

test("WATCH broadcast: the running order's speeds are the cars' own, whatever the replay rate (battles()/PiP/director read them)", () => {
  // Broadcast.battles() divides a progress gap by the running order's speed to get SECONDS: at 8x the
  // same two cars must read the same battle as at 1x (c.speed is the trace's m/s; the rate rides c.replayRate).
  const grab = (rate) => {
    let seen = null;
    const ctx = vm.createContext({ M4: { clamp: (v, a, b) => Math.max(a, Math.min(b, v)) }, PaceMath: { V_FALLBACK: 80 },   // PaceMath.V_FALLBACK: the vTop() a G without one reads
      Log: { info() {}, warn() {}, debug() {} },
      CamModes: { CAM_MODES: [{ id: "cockpit" }, { id: "heli" }] },
      ReplayBroadcast: { create: () => new Proxy({}, { get: (_t, k) => (k === "tick" ? (_dt, st) => { seen = st; } : () => ({})) }) },
      Tracks: { sample: (_track, s, out) => { out.p = [s, 0, 0]; out.t = [1, 0, 0]; out.r = [0, 0, 1]; out.hw = 7; } } });
    vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/car-fields.js"), "utf8"), ctx, { filename: absSrc("js/race/car-fields.js") });   // CarFields.retire (#7930 m8)
    vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/real-replay.js"), "utf8"), ctx, { filename: absSrc("js/race/real-replay.js") });
    const R = vm.runInContext("RealReplay", ctx);
    const a = { code: "RUS" }, b = { code: "LEC" }, da = { code: "RUS", num: 63, pos: 1, lapStart: [0] }, db = { code: "LEC", num: 16, pos: 2, lapStart: [0] };
    const G = { track: { total: 100000 }, cars: [a, b], state: "race", camMode: 0, followCar: (c) => { G.player = c; }, snapGameCam() {}, setCamMode() {} };
    const replay = R.create(G, { photoState: { mode: false } });
    assert.equal(replay.start({ script: { drivers: [da, db] }, traces: { frame: "track", cars: { 63: line(0, 50, 0, 0, 60), 16: line(-20, 50, 0, 0, 60) } },
      seats: new Map([[a, da], [b, db]]), startLap: 1, camera: "heli", rate }), true);
    replay.seek(10);
    replay.tick(0);
    const rows = JSON.parse(JSON.stringify(seen.running().map((r) => ({ key: r.key.code, prog: r.prog, speed: r.speed }))));
    replay.stop();
    const B = vm.runInContext("(function(){" + fs.readFileSync(path.join(ROOT, "js/race/broadcast.js"), "utf8") + ";return Broadcast;})()", vm.createContext({}), { filename: absSrc("js/race/broadcast.js") });
    return { rows, fights: JSON.parse(JSON.stringify(B.battles(rows))) };
  };
  const one = grab(1), eight = grab(8);
  assert.equal(one.rows.length, 2);
  assert.ok(Math.abs(one.rows[0].speed - 50) < 0.01, "1x: the trace's own speed " + one.rows[0].speed);
  assert.deepEqual(eight.rows.map((r) => r.speed), one.rows.map((r) => r.speed), "8x reports the same speeds as 1x");
  assert.equal(one.fights.length, 1, "20 m at 50 m/s is a battle");
  assert.deepEqual(eight.fights, one.fights, "the same two cars give the same battles at rate 1 and rate 8");
});

// Hunt #5694 B9: on a non-reel replay with the camera on AUTO, a seek past the
// followed car's DNF left the picture on the parked car until the next event
// or SHOT_MAX_S.
test("WATCH AUTO: a seek past the followed car's DNF moves the picture to a running car", async () => {
  const g = await createGame({ track: "baku", storage: { tyreWear: "real" } });
  try {
    const { G } = g;
    const RR = vm.runInContext("RealRace", g.ctx);
    const { script } = scriptIn(g);
    const traces = { frame: "track", cars: { 63: line(-14, 50, 0, -5, 400), 16: line(-22, 48, 1, -5, 400), 18: line(-30, 45, -1, -5, 60) } };
    RR.launch(script, { seat: "LEC", watch: true, camera: "auto", traces, startLap: 1 });
    await g.settle(() => G.track && G.track.def && G.track.def.id === "baku" && (G.state === "count" || G.state === "race"), 8000);
    g.step(2);
    g.apex.go();
    g.step(10);
    const code18 = script.drivers.find((d) => d.num === 18).code;
    RR.replay().follow(code18);
    assert.equal(RR.status().replay.follow, code18);
    assert.equal(RR.status().replay.broadcast.manual, false, "AUTO still directs");
    RR.replay().seek(120);   // car 18's data ended at 60 s: parked
    const follow = RR.status().replay.follow;
    assert.notEqual(follow, code18, "off the retired car at once");
    const running = [63, 16].map((n) => script.drivers.find((d) => d.num === n).code);
    assert.ok(running.some((code) => code === follow), "onto a running car: " + follow);
  } finally { g.close(); }
});

function shotPolicy(extra = {}) {
  const ctx = vm.createContext({ ...extra });
  loadReplayBroadcast(ctx);
  return vm.runInContext('Broadcast', ctx);
}

test('AUTO visits every eligible event shot instead of becoming a two-shot loop', () => {
  const B = shotPolicy();
  for (const [kind, pool] of Object.entries({pass:['side','heli','chase'],battle:['heli','chase','side'],fastest:['tcam','chase','side']})) {
    let shot = pool[0]; const seen = [];
    for (let n = 1; n <= 9; n++) { shot = B.shotFor(kind, shot, n); seen.push(shot); }
    for (let i = 0; i < seen.length; i += 3) assert.equal(new Set(seen.slice(i, i + 3)).size, 3, kind);
  }
});

test('AUTO rejects blocked candidates once each and uses bounded nearby fallback', () => {
  const B = shotPolicy(), seen=[];
  assert.equal(B.shotFor('pass','chase',12,s => {seen.push(s);return s==='heli';}), 'heli');
  assert.deepEqual(seen,['side','heli']);
  seen.length=0;
  assert.equal(B.shotFor('pass','chase',12,s=>{seen.push(s);return false;}),'chase');
  assert.deepEqual(seen,['side','heli','chase']);
});

test('AUTO evaluates the requested subject, isolates probes, and rejects HUD-edge framing', () => {
  const subject={s:200,x:1,px:200,pz:0,speed:40,head:0}, probes=[], scopes=[], rays=[];
  const B=shotPolicy({performance:{now:()=>12345},Tracks:{sample:(_t,_s,out)=>{out.p[1]=10;},banking:()=>({dy:2})},window:{innerWidth:393,innerHeight:852},CamFeel:{scoped:(key,fn)=>{scopes.push(key);return fn();}},FlybySight:{
    camera:(eye,tgt,fov,aspect)=>{assert.equal(aspect,393/852);return {eye};},
    project:cam=>({x:cam.eye[0]===1?.9:0,y:0}),
    transmit:(_track,eye,point)=>{rays.push(point.slice());return {Tdrawn:eye[0]===2?0:1};},
  }});
  const G={track:{},player:{px:-999,pz:0},camVantage:(shot,s,x,speed,now,extra)=>{
    probes.push(shot);assert.equal(now,12345);assert.equal(extra.att,subject);assert.equal(s,200);assert.equal(extra.frameSubject,true);assert.equal(extra.snap,true);
    return {eye:[{side:1,heli:2,chase:3,tcam:4}[shot],4,0],tgt:[200,30,0],fov:55};
  }};
  assert.equal(B.chooseShot(G,subject,'pass','chase',0),'chase');
  assert.deepEqual(probes,['side','heli','chase']);assert.equal(rays.length,2,'edge shot rejected before raycast');
  assert.ok(rays.every(p=>p[0]===200 && p[1]===12.8),'actual body height, not tuned aim');assert.ok(scopes.every(s=>s==='broadcast-probe:'));
  probes.length=0;
  assert.equal(B.chooseShot(G,subject,'fastest','side',0),'tcam','onboard does not need subject-body projection');
});

test('WATCH probes only at eligible cuts and uses the incoming driver', () => {
  let xr=false;const probed=[], probeSpeeds=[];
  const ctx=vm.createContext({Log:{info(){},debug(){}},XrBoot:{comfort:()=>xr},
    CamModes:{CAM_MODES:['side','heli','chase','tcam','cinematic','low'].map(id=>({id}))},
    FlybySight:{camera:()=>({}),project:()=>({x:0,y:0}),transmit:()=>({Tdrawn:1})}});
  const B=loadReplayBroadcast(ctx),a={code:'AAA',px:0,pz:0,s:0},b={code:'BBB',px:100,pz:0,s:100};
  const G={track:{},player:a,camMode:0,setCamMode:m=>{G.camMode=m;},camVantage:(shot,s,x,spd,now,e)=>{probed.push(e.att);probeSpeeds.push(spd);return {eye:[s,5,-10],tgt:[s,1,0],fov:55};}};
  const bc=B.create(G,{setFollow:c=>{G.player=c;},cameraSpeed:c=>c === b ? 50 : 0});
  const st={script:{drivers:[]},T:0,speed:1,reel:false,follow:a,list:[{t:10,kind:'pass',num:2}],missingFootage:()=>false,carOf:()=>b,running:()=>[]};
  bc.start({auto:true,tower:false});assert.deepEqual(probeSpeeds,[0]);probed.length=0;
  st.T=1;bc.tick(1,st);assert.equal(probed.length,0);
  let pipSets = 0; const Set0 = Set; ctx.Set = (...a) => (pipSets++, new Set0(...a));
  for (let i = 0; i < 20; i++) bc.tick(0.25, st);
  assert.equal(pipSets, 0, "#7319 R12: pipTick must not allocate a Set per tower tick");
  st.T=5;bc.tick(4,st);assert.deepEqual(probed,[b]);assert.deepEqual(probeSpeeds,[0,50]);
  probed.length=0;bc.setLocked(true);st.T=25;bc.tick(20,st);assert.equal(probed.length,0);
  bc.setAuto(true);xr=true;bc.tick(20,st);assert.equal(probed.length,0);
  xr=false;bc.manual();bc.tick(1,st);assert.equal(probed.length,0);bc.stop();
});

test("WATCH AUTO rejects an authored angle that the fitted race lens crops", () => {
  const aspect = 852 / 393;
  const viewport = { innerWidth: 852, innerHeight: 393 };
  const { ctx, cams } = loadRig({ window: viewport,
    GameStore: { store: { get(_key, value) { return value; }, set() { return true; } } } });
  runFiles(ctx, ["js/camera/offsets.js", "js/camera/flyby-sight.js", "js/camera/fov-fit.js"]);
  const replayBroadcast = loadReplayBroadcast(ctx);
  const tune = vm.runInContext("CamTune", ctx);
  const broadcast = vm.runInContext("Broadcast", ctx);
  const sight = vm.runInContext("FlybySight", ctx);
  const fit = vm.runInContext("CamFovFit", ctx);
  tune.set("side", "pitch", 26.75);
  tune.set("side", "fov", 35);
  ctx.CamModes = { CAM_MODES: [{ id: "side" }, { id: "chase" }] };
  const track = makeTrack([[1000, 0]]);
  const car = { s: 500, x: 0, px: 0, pz: 500, head: 0, speed: 60 };
  const G = { track, player: car, gfx: { aspect }, camMode: 0,
    setCamMode(mode) { G.camMode = mode; },
    camVantage(shot, ...args) { return ["side", "chase"].includes(shot) ? cams.vantage(track, shot, ...args) : null; } };
  const extra = { att: car, carPos: [car.px, car.pz], carHead: 0, noLook: true, frameSubject: true, dt: 0, snap: true };
  const projectedY = (shot, fitted) => {
    const v = G.camVantage(shot, car.s, car.x, car.speed, 0, extra);
    const fov = fitted ? fit.fitFovY(v.fov * Math.PI / 180, aspect, { boost: (v.fovBoost || 0) * Math.PI / 180 }) * 180 / Math.PI : v.fov;
    return sight.project(sight.camera(v.eye, v.tgt, fov, aspect), [0, 0.8, 500]).y;
  };
  assert.equal(broadcast.chooseShot(G, car, null, null, 0, undefined, 0), "side");
  assert.ok(Math.abs(projectedY("side", false)) < 0.55);
  assert.ok(Math.abs(projectedY("side", true)) > 1);

  // The canvas and window can disagree during resize; WATCH follows the canvas projection.
  [viewport.innerWidth, viewport.innerHeight] = [393, 852];
  const bc = replayBroadcast.create(G, {});
  bc.start({ auto: true, tower: false });
  assert.equal(bc.status().shot, "chase");
  assert.equal(G.camMode, 1);
  assert.ok(Math.abs(projectedY("chase", true)) <= 0.55);
  bc.stop();
});

// #6889 C5: a car in a data gap is parked, not retired; the PiP must leave it and never pick it.
test("BROADCAST PiP leaves a car that falls into a data gap (#6889 C5)", () => {
  const ctx = vm.createContext({ Log: { info() {}, debug() {} },
    CamModes: { CAM_MODES: ["side", "heli", "chase", "tcam", "cinematic", "low"].map((id) => ({ id })) } });
  const B = loadReplayBroadcast(ctx), pips = [];
  const cars = [{ code: "AAA" }, { code: "BBB" }, { code: "CCC" }];
  const G = { camMode: 0, setCamMode: (m) => { G.camMode = m; }, setPip: (k) => pips.push(k && k.code) };
  const bc = B.create(G, { setFollow() {} });
  let live = cars.slice();
  const st = { script: { drivers: [] }, T: 0, speed: 1, reel: false, follow: cars[0], list: [],
    missingFootage: () => false, carOf: (n) => cars[n - 1],
    running: () => live.map((c, i) => ({ key: c, prog: 3000 - i * 400, speed: 60 })) };
  bc.start({ auto: true, tower: false });
  bc.tick(0.3, st);
  assert.equal(pips.at(-1), "BBB", "the car behind is in the inset");
  live = [cars[0], cars[2]];   // BBB's data has a gap: cameraReady false, still not retired
  bc.tick(0.3, st);
  assert.notEqual(pips.at(-1), "BBB", "the inset left the gap car");
  bc.stop();
});

test("WATCH driver lookup preserves first-match identity, raw IDs, and guarded event subjects", () => {
  let state;
  const ctx = vm.createContext({
    Teams: { ink: (t) => t.color }, M4: { clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)) }, PaceMath: { V_FALLBACK: 80 },
    Log: { info() {} },
    Tracks: { sample: (_track, s, out) => { out.p = [s, 0, 0]; out.t = [1, 0, 0]; out.r = [0, 0, 1]; out.hw = 7; } },
    ReplayBroadcast: { create: () => ({ start() {}, stop() {}, tick() {}, resetTiming() {}, autoOn: () => false,
      refresh: (next) => { state = next; } }) },
  });
  for (const file of ["js/race/car-fields.js", "js/race/real-replay.js"]) {
    vm.runInContext(fs.readFileSync(absSrc(file), "utf8"), ctx, { filename: absSrc(file) });
  }
  const first = { code: "AAA", team: { color: false } };
  const second = { code: "AAB", team: { color: "red" } };
  const string = { code: "STR" }, vacant = { code: "VAC", team: { color: "gray" } };
  const malformed = { code: "BAD", team: { color: "gold" } };
  const live = { code: "BBB", team: { color: "blue" } }, noTrace = { code: "NON" };
  const cars = [first, second, string, vacant, malformed, live, noTrace];
  const seats = new Map([[first, 7], [second, 7], [string, "7"], [malformed, undefined], [live, 8], [noTrace, 9]]
    .map(([car, num]) => [car, { code: car.code, num }]));
  const commentary = [];
  const G = { cars, state: "race", track: { total: 1000 }, cssCol: (color) => color,
    raceRadio: { commentates: () => true, replayEvent: (event, car, other) => { commentary.push([event.num, car, other]); return true; } } };
  const replay = vm.runInContext("RealReplay", ctx).create(G, { photoState: { mode: false } });
  const options = { seats, script: { drivers: [...seats.values()], passes: [
    { t: 1, lap: 1, by: null, over: undefined }, { t: 1, lap: 1, by: undefined, over: null },
    { t: 1, lap: 1, by: 7, over: 8 },
  ] }, traces: { frame: "track", cars: { 7: line(0, 50, 0, 0, 8), 8: line(0, 40, 0, 0, 30) } } };
  assert.equal(replay.start(options), true);
  assert.equal(state.carOf(7), first);
  assert.equal(state.colourOf(7), false, "the first match's falsy colour survives");
  assert.equal(state.missingFootage(7), false);
  assert.equal(state.canFeature(7), true);
  assert.equal(state.carOf("7"), string);
  assert.equal(state.colourOf("7"), "");
  assert.equal(state.missingFootage("7"), true, "string ID keeps its own missing trace");
  assert.equal(state.carOf("8"), null);
  assert.equal(state.colourOf("8"), "");
  assert.equal(state.missingFootage("8"), true);
  assert.equal(state.carOf(9), noTrace);
  assert.equal(state.missingFootage(9), true);
  assert.equal(state.canFeature(9), false);
  assert.equal(state.colourOf(8), "blue");
  const cssCol = G.cssCol;
  delete G.cssCol;
  assert.equal(state.colourOf(8), "");
  G.cssCol = cssCol;
  for (const [num, car, color] of [[null, vacant, "gray"], [undefined, malformed, "gold"]]) {
    assert.equal(state.carOf(num), car, "raw callbacks match the exact nullish seat number");
    assert.equal(state.colourOf(num), color);
    assert.equal(state.missingFootage(num), true);
    assert.equal(state.canFeature(num), false);
  }

  replay.tick(1);
  assert.deepEqual(commentary, [[null, null, null], [undefined, null, null], [7, first, live]]);
  first.retired = true;
  assert.equal(state.missingFootage(7), false, "a retired flag does not remove footage while the trace still covers the puppet");
  assert.equal(state.canFeature(7), false, "camera eligibility still rejects the first matched retired puppet");
  replay.seek(12);
  assert.equal(state.missingFootage(7), true);
  first.retired = false;
  assert.equal(state.missingFootage(7), true, "parked footage stays unavailable after the retired flag clears");
  assert.equal(state.missingFootage(8), false, "a covered driver still has footage");
  replay.seek(2);
  assert.equal(state.missingFootage(7), false, "seeking back restores the parked driver's footage");

  G.cars = [second, ...cars.filter((car) => car !== second)];
  assert.equal(replay.start(options), true);
  assert.equal(state.carOf(7), second, "restart reads the new insertion order");
  assert.equal(state.colourOf(7), "red");
  replay.stop();
});

test("BROADCAST towerAt: a mid-lap pass never yields a negative interval or a '+-' string (#10904)", () => {
  const B = loadReplayBroadcast(vm.createContext({}));
  // L leads. R crosses line 1 before A, A passes R mid-lap and crosses line 2 first.
  const script = { drivers: [
    { code: "LLL", num: 3, grid: 1, lapStart: [0, 90, 190], laps: [90, 100] },
    { code: "RRR", num: 1, grid: 2, lapStart: [0, 100, 200], laps: [100, 100] },
    { code: "AAA", num: 2, grid: 3, lapStart: [0, 101, 198], laps: [101, 97] },
  ] };
  const rows = host(B.towerAt(script, 199));
  assert.deepEqual(rows.map((r) => r.code), ["LLL", "AAA", "RRR"]);
  const r = rows[2];
  assert.equal(r.lap, 1);
  assert.ok(r.gap > 0, "gap to the leader is unaffected: " + r.gap);
  assert.ok(r.interval == null || r.interval >= 0, "no negative interval: " + r.interval);
  assert.doesNotMatch(B.fmtGap(r, "interval"), /\+-/);
  assert.equal(B.fmtGap({ pos: 2, interval: -0.43 }, "interval"), "", "fmtGap never prints '+-'");
});

test("BROADCAST towerAt: past the flag the tower shows the published result and FIN, on the Baku timing (#14653)", async () => {
  const g = await createGame({ track: "baku" });
  try {
    const { script } = scriptIn(g);
    const B = vm.runInContext("ReplayBroadcast", g.ctx);
    const by = (code) => script.drivers.find((d) => d.code === code);
    const end = (d) => d.lapStart[d.lapsDone - 1] + d.laps[d.lapsDone - 1];
    assert.ok(end(by("VER")) < end(by("RUS")), "the fixture times VER's last crossing first, against the result");
    const before = host(B.towerAt(script, end(by("VER")) - 1));
    assert.ok(before.every((r) => !r.finished), "nobody has finished before the flag");
    const rows = host(B.towerAt(script, end(by("RUS")) + 1));
    assert.deepEqual(rows.slice(0, 2).map((r) => [r.code, r.pos, B.fmtGap(r, "gap")]), [["RUS", 1, "FIN"], ["VER", 2, "FIN"]]);
    assert.ok(rows.slice(2).every((r) => !r.finished), "a car still on its last lap is not finished");
    assert.equal(B.fmtGap(rows[2], "gap"), "+" + (rows[2].gap).toFixed(1), "P3 still carries its gap");
    const all = host(B.towerAt(script, script.drivers.reduce((t, d) => d.dnf ? t : Math.max(t, end(d)), 0) + 1));
    const result = script.drivers.filter((d) => !d.dnf).sort((a, b) => a.pos - b.pos).map((d) => d.code);
    assert.deepEqual(all.filter((r) => r.finished).map((r) => r.code), host(result), "post-race penalties included");
    assert.ok(all.filter((r) => r.out).every((r) => !r.finished && B.fmtGap(r, "gap") === "OUT"), "retired cars stay OUT");
    assert.ok(host(B.towerAt(script, end(by("VER")) - 1)).every((r) => !r.finished), "a seek back clears FIN");
  } finally { g.close(); }
});

test("BROADCAST towerAt: a lapped car takes the flag without jumping a car still racing; a DSQ car drops below and never shows FIN (#14653)", () => {
  const B = loadReplayBroadcast(vm.createContext({}));
  const script = { laps: 3, drivers: [
    { code: "DSQ", num: 9, grid: 1, pos: null, dnf: true, dsq: true, lapsDone: 3, lapStart: [0, 90, 180], laps: [90, 90, 90] },
    { code: "WIN", num: 1, grid: 2, pos: 1, lapsDone: 3, lapStart: [0, 91, 182], laps: [91, 91, 91] },
    { code: "SEC", num: 2, grid: 3, pos: 2, lapsDone: 3, lapStart: [0, 95, 190], laps: [95, 95, 95] },
    { code: "LAP", num: 3, grid: 4, pos: 3, lapsDone: 2, lapStart: [0, 139, null], laps: [139, 139, null] },
    { code: "RET", num: 4, grid: 5, pos: null, dnf: true, lapsDone: 1, outT: 100, lapStart: [0, 100, null], laps: [100, null, null] },
  ] };
  const at = (T, footage) => host(B.towerAt(script, T, footage)).map((r) => r.code + " " + B.fmtGap(r, "gap"));
  assert.deepEqual(at(269), ["DSQ LEADER", "WIN +2.00", "SEC +10.0", "LAP +49.0", "RET OUT"]);
  assert.deepEqual(at(274), ["WIN FIN", "DSQ ", "SEC +8.00", "LAP +48.0", "RET OUT"]);
  assert.deepEqual(at(280), ["WIN FIN", "DSQ ", "SEC +8.00", "LAP FIN", "RET OUT"], "SEC is still racing, and still ahead of LAP");
  assert.deepEqual(at(286, () => true), ["WIN FIN", "SEC FIN", "LAP FIN", "DSQ NO FEED", "RET OUT"], "FIN outlives the footage");
});

test("BROADCAST live tower: a place-change arrow expires after DELTA_S of live ticks (G331)", () => {
  const { document } = makeDom();
  const ctx = vm.createContext({ document, Dom: domFor(), M4: { clamp: (v, a, b) => Math.max(a, Math.min(b, v)) },
    PaceMath: { V_FALLBACK: 80 }, Log: { info() {}, warn() {}, debug() {} }, CamModes: { CAM_MODES: [{ id: "chase" }] } });
  const RB = loadReplayBroadcast(ctx);
  const a = { code: "AAA", prog: 200, lap: 1 }, b = { code: "BBB", prog: 100, lap: 1 };
  const G = { cars: [a, b], lapsTarget: 3, camMode: 0, player: a };
  const bc = RB.create(G, null);
  bc.start({ live: true, tower: true });
  const deltaOf = (code) => document.getElementById("bc-tower").children[1].children
    .find((li) => li.children[0].dataset.code === code).dataset.delta;   // li > entry[data-code]
  bc.tickLive(1, a);   // first paint: positions recorded, no arrows
  b.prog = 300;        // BBB passes AAA
  bc.tickLive(1, a);
  assert.equal(deltaOf("BBB"), "up", "the pass shows an up arrow");
  for (let i = 0; i < 8; i++) bc.tickLive(1, a);   // 8 s of live time > DELTA_S
  assert.equal(deltaOf("BBB"), undefined, "the arrow clears once DELTA_S of live time has passed");
  bc.stop();
});
