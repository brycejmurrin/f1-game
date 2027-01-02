/* race-radio.test.mjs — the race radio: phrasebook, facts, and the brain.
 *
 * What this pins, in the order a line travels:
 *
 *  1. WORDS. Every template in the phrasebook can be SPOKEN inside its own card
 *     (RadioVoice.plan refuses a line it cannot finish — and a radio that drops
 *     its own lines is silent exactly when it has the most to say), and a pool
 *     remembers recent variants so nothing repeats back to back.
 *  2. FACTS. Gaps come from the timing loop, not prog/speed; a swap only counts
 *     as a pass once it HOLDS; a car in the pit lane is never "overtaken".
 *  3. THE BRAIN. Lines wait for the straight (never while braking or loaded up
 *     in a corner), stale lines die when their situation ends, the chatter level
 *     is obeyed, and commentary only talks while the player is watching.
 *
 * Run: node --test tests/unit/race-radio.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { gameSource } from "../helpers/game-source.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

function load(MapType = Map, SetType = Set) {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite, Map: MapType, Set: SetType, String, RegExp,
    Float64Array, Int32Array });
  seedLog(ctx);
  ctx.window = ctx;
  ctx.CamModes = { CAM_MODES: [{ id: "chase" }, { id: "cockpit" }, { id: "heli" }] };
  for (const f of ["js/core/mat4.js", "js/physics/ai-pitwall.js", "js/race/sporting-regs.js", "js/audio/radio-voice.js", "js/race/radio-lines.js", "js/race/race-facts.js", "js/race/race-control.js", "js/race/race-radio.js"]) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  const get = (n) => vm.runInContext(n, ctx);
  return { ctx, RV: get("RadioVoice"), RL: get("RadioLines"), RF: get("RaceFacts"), RR: get("RaceRadio") };
}
const { ctx, RV, RL, RF, RR } = load();

// ── 1. WORDS ────────────────────────────────────────────────────────────────

// The longest plausible value for every slot: a long surname, a double-digit
// gap, a lap time with minutes.
const LONG = { pos: 20, passed: "VERSTAPPEN", by: "VERSTAPPEN", n: 12, gap: "10.5", ahead: "VERSTAPPEN",
  behind: "VERSTAPPEN", rate: "0.8", laps: 12, gapA: "10.5", gapB: "10.5", time: "1:32.4", delta: "2.3",
  left: 10, grid: 20, sector: 3, name: "VERSTAPPEN", leader: "VERSTAPPEN", a: "VERSTAPPEN", b: "HULKENBERG",
  why: "MECHANICAL TROUBLE" };
test("every phrasebook line can be spoken inside its own card", () => {
  const refused = [];
  let n = 0;
  for (const [key, pool] of Object.entries(RL.POOLS)) {
    const tv = key.startsWith("tv.");
    for (const tpl of pool) {
      const msg = RL.fill(tpl, LONG);
      assert.ok(msg, `${key}: "${tpl}" has a slot this test does not fill`);
      const kind = tv ? "comm" : "info";
      const dur = RR.durFor(msg, kind);
      const life = Math.max(RV.ANN_CARD_MIN_S, dur + RV.ANN_CARD_PAD_S);   // js/game.js showAnnounce
      const p = RV.plan({ msg, life, kind, lead: tv ? 0 : RV.RADIO_LEAD_S,
        enabled: true, soundOn: true, api: true, state: "race" });
      n++;
      if (!p.speak) refused.push(`${key}: "${msg}" (${p.reason})`);
    }
  }
  assert.ok(n > 100, `expected the whole phrasebook, spoke ${n}`);
  assert.deepEqual(refused, []);
});

test("a pool remembers recent picks: never the same line twice in a row", () => {
  const pools = { k: ["A", "B", "C", "D"] };
  const d = RL.create(7, pools);
  let prev = null;
  for (let i = 0; i < 50; i++) {
    const s = d.pick("k", {});
    assert.notEqual(s, prev, "the same line twice in a row");
    prev = s;
  }
});

test("a slot that cannot be filled skips the variant rather than saying half a line", () => {
  assert.equal(RL.fill("{gap} TO {ahead}", { gap: "1.2" }), "");
  const d = RL.create(1, { k: ["{missing} X", "PLAIN"] });
  for (let i = 0; i < 6; i++) assert.equal(d.pick("k", {}), "PLAIN");
  assert.equal(RL.gapText(1.234), "1.2");
  assert.equal(RL.gapText(12.6), "13");
  assert.equal(RL.timeText(92.44), "1:32.4");
  assert.equal(RL.surname({ name: "Lewis Hamilton", code: "HAM" }), "HAMILTON");
  assert.equal(RL.surname({ name: "Nyck De Vries", surname: "De Vries", code: "DEV" }), "DE VRIES");
  assert.equal(RL.surname({ name: "Zhou Guanyu", surname: "Zhou", code: "ZHO" }), "ZHOU");
});

// ── a tiny race the facts and the brain can watch ──────────────────────────

const LAP = 3200;
function car(code, prog, speed, extra) {
  return Object.assign({ code, name: "Driver " + code, prog, speed, lap: 1, lastLap: 0, best: Infinity,
    retired: false, finished: false, pitState: "none", pitStops: 0, energy: 0.6 }, extra || {});
}
function race(opts = {}) {
  const said = [];
  const store = new Map(Object.entries(opts.store || {}));
  const cars = opts.cars || [car("AAA", 400, 60), car("BBB", 370, 60), car("PLY", 340, 60, { isPlayer: true, local: true })];
  const G = {
    state: "race", raceT: 0, cars, player: cars.find((c) => c.isPlayer), track: { total: LAP },
    lapsTarget: opts.laps || 20, timeTrial: false, practice: false, camMode: opts.cam || 0, hudPrefs: { hudProfile: "standard" },
    LAT_MAX: 30, vTop: () => 80, raceRound: 0, announceBusy: false,
    cautionInfo: () => ({ level: G._caution || 0, sector: G._sector ?? -1 }),
    cautionLevel: () => G._caution || 0,
    store: { get: (k, d) => (store.has(k) ? store.get(k) : d), set: (k, v) => store.set(k, v) },
    announce: (msg, dur, kind) => {
      if (G._holdAnnounce) return false;
      said.push({ t: +G.raceT.toFixed(2), msg, kind });
      return true;
    },
  };
  const radio = RR.create(G, { seed: 3 });
  function step(dt, n = 1) {
    for (let i = 0; i < n; i++) {
      G.raceT += dt;
      for (const c of G.cars) {
        if (c.retired || c.finished) continue;
        const was = Math.floor(c.prog / LAP);
        c.prog += c.speed * dt;
        const now = Math.floor(c.prog / LAP);
        if (now > was) { c.lastLap = LAP / c.speed; c.best = Math.min(c.best, c.lastLap); c.lap = now + 1; }
      }
      radio.update(dt);
    }
  }
  return { G, cars, radio, said, step, store };
}

// ── 2. FACTS ────────────────────────────────────────────────────────────────

test("stable rankings skip stale-entry sweeps, a retirement still prunes pairs and battles", () => {
  let scans = 0;
  class CountingMap extends Map {
    values() { scans++; return super.values(); }
    keys() { scans++; return super.keys(); }
  }
  const facts = load(CountingMap).RF.create(), { G } = race();
  const tick = () => {
    G.raceT += 0.1;
    for (const c of G.cars) c.prog += 6;
    facts.observe(G, 0.1);
  };
  for (let i = 0; i < 60; i++) tick();
  assert.equal(facts.battles().length, 2);
  scans = 0;
  for (let i = 0; i < 10; i++) tick();
  assert.equal(scans, 0);
  G.cars[1].retired = true;
  tick();
  assert.equal(scans, 2);
  assert.equal(facts.battles().length, 0);
});

test("steady race timing reuses battle records without rebuilding scratch sets", () => {
  let clears = 0;
  class CountingSet extends Set {
    clear() { clears++; super.clear(); }
  }
  const facts = load(Map, CountingSet).RF.create(), { G } = race();
  const tick = () => {
    G.raceT += 1 / 60;
    for (const c of G.cars) c.prog++;
    facts.observe(G, 1 / 60);
  };
  for (let i = 0; i < 360; i++) tick();
  const [first] = facts.battles();
  assert.deepEqual(Object.keys(first).sort(), ["a", "b", "gap", "pos", "since"]);
  clears = 0;
  for (let i = 0; i < 60; i++) tick();
  assert.equal(facts.battles()[0], first);
  assert.equal(clears, 0);
});

test("reset releases cars from the reusable race facts, fastest lap and events", () => {
  const facts = RF.create(), { G } = race();
  facts.observe(G, 0.1);
  for (const c of G.cars) { c.lastLap = 80; c.finished = true; }
  const out = facts.observe(G, 0.1), snapshot = out.f, fastest = snapshot.fastest;
  assert.ok(out.ev.some(e => e.type === "finish"));
  assert.ok(fastest.car);
  facts.reset();
  assert.equal(out.ev.length, 0);
  assert.equal(out.f, null);
  for (const key of ["ahead", "behind", "leader", "second", "fastest"]) assert.equal(snapshot[key], null);
  assert.equal(fastest.car, null);
});

test("the timing-loop gap is the time between two cars at the same line, not prog/speed", () => {
  const f = RF.create();
  const a = car("AAA", 1000, 80), b = car("BBB", 920, 80);
  const G = { state: "race", raceT: 0, cars: [a, b], player: b, track: { total: LAP }, cautionInfo: () => ({ level: 0 }), cautionLevel: () => 0 };
  let out;
  for (let i = 0; i < 600; i++) {
    G.raceT += 1 / 60;
    a.prog += a.speed / 60; b.prog += b.speed / 60;
    // B brakes hard for a moment: a prog/speed gap would read 4 s, the loop does not move.
    if (i === 595) b.speed = 20;
    out = f.observe(G, 1 / 60);
  }
  assert.ok(Math.abs(out.f.gapA - 1.0) < 0.05, `expected ~1.0 s, got ${out.f.gapA}`);
});

test("#7321 a forward jump stamps no checkpoints: no 0.0 s gaps, no invented battles", () => {
  const f = RF.create();
  const a = car("AAA", 1000, 60), b = car("BBB", 880, 60), c = car("PLY", 760, 60, { isPlayer: true });
  const G = { state: "race", raceT: 0, cars: [a, b, c], player: c, track: { total: LAP }, cautionInfo: () => ({ level: 0 }), cautionLevel: () => 0 };
  const tick = () => { G.raceT += 1 / 60; for (const x of G.cars) x.prog += x.speed / 60; return f.observe(G, 1 / 60); };
  for (let i = 0; i < 600; i++) tick();
  const before = f.gap(a, b);
  assert.ok(Math.abs(before - 2) < 0.05, `baseline ~2 s, got ${before}`);
  assert.equal(f.battles().length, 0, "2 s apart is no fight");
  // The jump: every car +10 laps in one step (a jump-in place(), a forward re-grid).
  for (const x of G.cars) x.prog += 10 * LAP;
  G.raceT += 1 / 60;
  f.observe(G, 1 / 60);
  assert.equal(f.battles().length, 0, "the jump invented battles: " + JSON.stringify(f.battles().map((t) => t.gap)));
  const g = f.gap(a, b);
  assert.ok(g === null || Math.abs(g - before) < 0.05, `no 0.0 s gap after the jump, got ${g}`);
  // Until each car crosses one more real line, and after: still no fight, and the gap comes back at ~2 s.
  const seg = LAP / 32;
  for (let i = 0; i < Math.ceil((seg + 130) / (60 / 60)) + 10; i++) {
    tick();
    assert.equal(f.battles().length, 0, `tick ${i}: battles ${JSON.stringify(f.battles().map((t) => t.gap))}`);
    const gi = f.gap(a, b);
    assert.ok(gi === null || gi > 1.5, `tick ${i}: gap ${gi}`);
  }
  assert.ok(Math.abs(f.gap(a, b) - 2) < 0.05, `the gap re-reads at the next real crossing, got ${f.gap(a, b)}`);
});

test("a pass counts only once the new order has HELD", () => {
  const f = RF.create();
  const a = car("AAA", 1000, 60), b = car("BBB", 999, 60), p = car("PLY", 500, 60, { isPlayer: true });
  const G = { state: "race", raceT: 0, cars: [a, b, p], player: p, track: { total: LAP }, cautionInfo: () => ({ level: 0 }), cautionLevel: () => 0 };
  const passes = [];
  const tick = () => { G.raceT += 0.1; for (const c of G.cars) c.prog += c.speed * 0.1; passes.push(...f.observe(G, 0.1).ev.filter((e) => e.type === "pass")); };
  for (let i = 0; i < 40; i++) tick();
  // Side by side: B pokes ahead for half a second, then drops back.
  b.prog = a.prog + 2; for (let i = 0; i < 5; i++) tick();
  b.prog = a.prog - 2; for (let i = 0; i < 20; i++) tick();
  assert.equal(passes.length, 0, "a half-second nose ahead is not a pass");
  b.prog = a.prog + 5; for (let i = 0; i < 20; i++) tick();
  assert.equal(passes.length, 1);
  assert.equal(passes[0].a, b);
  assert.equal(passes[0].pos, 1);
});

function passFacts() {
  const a = car("AAA", 1090, 0), b = car("BBB", 1088, 0);
  const c = car("CCC", 1086, 0), d = car("DDD", 1084, 0), p = car("PLY", 500, 0, { isPlayer: true });
  const G = { state: "race", raceT: 5, cars: [a, b, c, d, p], player: p, track: { total: LAP } };
  const facts = RF.create();
  const tick = () => { G.raceT += 0.25; return Array.from(facts.observe(G, 0.25).ev).filter((e) => e.type === "pass").map((e) => ({ ...e })); };
  tick();
  return { a, b, c, d, G, facts, tick };
}

test("a pending pass fires on the hold boundary tick and only once", () => {
  const { a, b, tick } = passFacts();
  b.prog = 1092;
  for (let i = 0; i < 3; i++) assert.deepEqual(tick(), [], "less than one second is still pending");
  const ev = tick();
  assert.equal(ev.length, 1);
  assert.deepEqual(ev[0], { type: "pass", a: b, b: a, pos: 1 });
  for (let i = 0; i < 5; i++) assert.deepEqual(tick(), [], "a held order must not repeat the pass");
});

test("a pending pair that leaves the comparison span starts fresh when it returns", () => {
  const { a, b, c, d, tick } = passFacts();
  const pair = (ev) => ev.filter((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a));
  b.prog = 1092;
  tick(); tick();                         // half the hold before the pair disappears
  b.prog = 1098; c.prog = 1096; d.prog = 1094;
  assert.deepEqual(pair(tick()), []);     // B, C, D, A: A/B now outside PAIR_SPAN
  a.prog = 1097;
  for (let i = 0; i < 6; i++) assert.deepEqual(pair(tick()), [], "returning order is a new baseline");
  a.prog = 1099;
  for (let i = 0; i < 3; i++) assert.deepEqual(pair(tick()), []);
  const ev = pair(tick());
  assert.equal(ev.length, 1);
  assert.equal(ev[0].a, a);
  assert.equal(ev[0].b, b);
});

test("a single car moving back a checkpoint preserves unrelated pending passes", () => {
  const { a, b, d, tick } = passFacts();
  b.prog = 1092;
  tick(); tick();
  d.prog = 900;                           // only D's pairs should lose their baseline
  assert.deepEqual(tick(), []);
  const ev = tick();
  assert.equal(ev.length, 1);
  assert.deepEqual(ev[0], { type: "pass", a: b, b: a, pos: 1 });
});

test("reset and a replacement field discard pending pairs and keep current car identities", () => {
  for (const mode of ["reset", "replacement"]) {
    const { a, b, G, facts, tick } = passFacts();
    b.prog = 1092;
    tick(); tick();
    if (mode === "reset") facts.reset();
    else { G.cars = G.cars.map((c) => ({ ...c })); G.player = G.cars[4]; }
    G.raceT = 5;
    for (let i = 0; i < 6; i++) assert.deepEqual(tick(), [], mode + " must establish a new baseline");
    const currentA = G.cars[0], currentB = G.cars[1];
    currentA.prog = 1094;
    for (let i = 0; i < 3; i++) assert.deepEqual(tick(), []);
    const ev = tick();
    assert.equal(ev.length, 1);
    assert.deepEqual(ev[0], { type: "pass", a: currentA, b: currentB, pos: 1 });
    assert.equal(ev[0].a, currentA);
    assert.equal(ev[0].b, currentB);
    if (mode === "replacement") { assert.notEqual(ev[0].a, a); assert.notEqual(ev[0].b, b); }
  }
});

test("the caution edge reads the allocation-free cautionLevel() when the facade has it", () => {
  const f = RF.create();
  const a = car("AAA", 1000, 60), p = car("PLY", 900, 60, { isPlayer: true });
  let lvl = 0, infoCalls = 0;
  const G = { state: "race", raceT: 0, cars: [a, p], player: p, track: { total: LAP },
    cautionLevel: () => lvl, cautionInfo: () => { infoCalls++; return { level: lvl }; } };
  const evs = [];
  const tick = () => { G.raceT += 0.1; for (const c of G.cars) c.prog += c.speed * 0.1; evs.push(...f.observe(G, 0.1).ev); };
  for (let i = 0; i < 10; i++) tick();
  lvl = 2; tick();
  const c = evs.filter((e) => e.type === "caution");
  assert.equal(c.length, 1);
  assert.equal(c[0].level, 2);
  assert.equal(infoCalls, 0, "cautionInfo() allocates an object per call; the per-step path must not use it");
  // The ranking is one array reused in place, and order() still hands out a copy.
  const o1 = f.order(), o2 = f.order();
  assert.notEqual(o1, o2);
  assert.equal(o1.length, 2);
  assert.ok(o1[0] === a && o1[1] === p, "the leader first");
});

test("a car in the pit lane is not overtaken — that is a pit stop", () => {
  const f = RF.create();
  const a = car("AAA", 1000, 60), b = car("BBB", 950, 60), p = car("PLY", 500, 60, { isPlayer: true });
  const G = { state: "race", raceT: 0, cars: [a, b, p], player: p, track: { total: LAP }, cautionInfo: () => ({ level: 0 }), cautionLevel: () => 0 };
  const evs = [];
  const tick = () => { G.raceT += 0.1; for (const c of G.cars) c.prog += c.speed * 0.1; evs.push(...f.observe(G, 0.1).ev); };
  for (let i = 0; i < 40; i++) tick();
  a.pitState = "enter"; a.speed = 15;
  for (let i = 0; i < 80; i++) tick();
  assert.equal(evs.filter((e) => e.type === "pass").length, 0);
  assert.equal(evs.filter((e) => e.type === "pitIn").length, 1);
});

// ── 3. THE BRAIN ────────────────────────────────────────────────────────────

test("gaining a place is called, by name, once the pass holds", () => {
  const r = race();
  r.step(0.05, 100);
  r.cars[2].prog = r.cars[1].prog + 5;   // PLY past BBB
  r.step(0.05, 80);
  const line = r.said.find((s) => /P2/.test(s.msg));
  assert.ok(line, `expected a P2 call, heard ${JSON.stringify(r.said)}`);
  assert.equal(line.kind, "info");
});

test("a burst of lost places is ONE call with the net change, not one call per car", () => {
  const cars = [car("PLY", 1000, 60, { isPlayer: true, local: true })];
  for (let i = 0; i < 6; i++) cars.push(car("C" + i, 990 - i * 10, 60));
  const r = race({ cars });
  r.step(0.05, 300);
  // The player stops dead; the field streams past inside a few seconds.
  r.G.player.speed = 0;
  r.step(0.05, 200);
  const pos = r.said.filter((s) => /P\d/.test(s.msg) && s.kind === "info");
  assert.equal(pos.length, 1, JSON.stringify(r.said));
  assert.match(pos[0].msg, /P7/);
  assert.match(pos[0].msg, /6|DOWN|LOST/);
});

test("nothing below tier 5 is said while the driver is braking or loaded up in a corner", () => {
  const r = race();
  r.step(0.05, 100);
  r.G.player.brakeDemand = 0.8;
  r.cars[2].prog = r.cars[1].prog + 5;
  r.step(0.05, 60);
  assert.equal(r.said.filter((s) => s.kind === "info").length, 0, "spoke under braking");
  r.G.player.brakeDemand = 0;
  r.step(0.05, 20);
  assert.ok(r.said.some((s) => /P2/.test(s.msg)), "the held line is said on the straight");
});

test("a defend call for a car that has already dropped back is dropped, not said late", () => {
  const r = race({ cars: [car("AAA", 2000, 60), car("PLY", 1000, 60, { isPlayer: true, local: true }), car("BBB", 950, 60)] });
  r.G._holdAnnounce = true;              // the card is taken…
  r.step(0.05, 200);
  r.cars[2].speed = 40;                  // …and BBB falls away before it frees up
  r.step(0.05, 200);
  r.G._holdAnnounce = false;
  r.step(0.05, 40);
  assert.equal(r.said.filter((s) => /BBB/.test(s.msg) && /DEFEND|MIRRORS|CLOSING|TIGHT|INSIDE/.test(s.msg)).length, 0,
    `a stale defend call was said: ${JSON.stringify(r.said)}`);
});

test("chatter OFF silences the race engineer; flags still reach the card through race control", () => {
  const r = race({ store: { radioChat: "off" } });
  r.step(0.05, 100);
  r.cars[2].prog = r.cars[1].prog + 5;
  r.G._caution = 3;
  r.step(0.05, 100);
  assert.deepEqual(r.said, []);
});

test("a safety car is tier 5: it goes out even over a busy card and a loaded car", () => {
  const r = race();
  r.step(0.05, 40);
  r.G.announceBusy = true; r.G.player.brakeDemand = 1;
  r.G._caution = 3;
  r.step(0.05, 2);
  const sc = r.said.find((s) => /SAFETY CAR/.test(s.msg));
  assert.ok(sc, JSON.stringify(r.said));
  assert.equal(sc.kind, "warning");
});

test("commentary talks only while the player is watching — a TV camera — unless set to ALWAYS", () => {
  const cockpit = race({ cam: 1 });
  cockpit.step(0.05, 200);
  assert.equal(cockpit.said.filter((s) => s.kind === "comm").length, 0, "commentary over a driving camera");
  const heli = race({ cam: 2 });
  heli.step(0.05, 200);
  assert.ok(heli.said.some((s) => s.kind === "comm" && /LIGHTS OUT/.test(s.msg)), JSON.stringify(heli.said));
  const always = race({ cam: 1, store: { commentary: "on" } });
  always.step(0.05, 200);
  assert.ok(always.said.some((s) => s.kind === "comm"));
});

test("the result is called with the position, after the flag", () => {
  // Four cars: P3 of a three-car field is last, not a podium.
  const r = race({ laps: 2, cars: [car("AAA", 400, 60), car("BBB", 370, 60), car("PLY", 340, 60, { isPlayer: true, local: true }), car("CCC", 300, 60)] });
  r.step(0.05, 40);
  const p = r.G.player;
  p.finished = true;
  r.step(0.05, 10);
  assert.ok(r.said.some((s) => /P3/.test(s.msg) && /PODIUM/.test(s.msg)), JSON.stringify(r.said));
});

test("the result call IS the flag card: it is on the air within half a second of the line, and game.js's FINISH! stands down for it", () => {
  // Queued behind a 2 s FINISH! card it reached the front as the results screen
  // took over (2.2 s after the flag), and radio-voice — which speaks only in a
  // race — dropped it unheard.
  const r = race({ laps: 2, cars: [car("AAA", 400, 60), car("PLY", 340, 60, { isPlayer: true, local: true }), car("CCC", 300, 60)] });
  assert.equal(r.radio.callsResult(), false, "not live before the first tick");
  r.step(0.05, 40);
  assert.equal(r.radio.callsResult(), true);
  const before = r.said.length;
  r.G.player.finished = true;
  r.step(0.05, 10);
  assert.ok(r.said.slice(before).some((s) => /P2/.test(s.msg)), JSON.stringify(r.said.slice(before)));
  r.radio.setChat("off");
  assert.equal(r.radio.callsResult(), false, "chatter OFF: FINISH! is the only call, so it stays");
});

test("RADIO CHECK answers on demand with the position and both gaps", () => {
  const r = race({ cars: [car("AAA", 2000, 60), car("PLY", 1900, 60, { isPlayer: true, local: true }), car("BBB", 1750, 60)] });
  let pressed = false;
  ctx.Input = { consumeRadio: () => { const v = pressed; pressed = false; return v; } };
  try {
    r.step(0.05, 200);
    const before = r.said.length;
    pressed = true;
    r.step(0.05, 1);
    const line = r.said[before];
    assert.ok(line && /P2/.test(line.msg) && /1\.7/.test(line.msg) && /2\.5/.test(line.msg), JSON.stringify(r.said.slice(before)));
    assert.equal(line.kind, "race");
  } finally { delete ctx.Input; }
});

// ── regressions from the post-merge bug hunt ─────────────────────────────────

test("a second race starts with a fresh radio — game.js never ticks it between races", () => {
  const field = () => [car("AAA", 400, 60), car("BBB", 370, 60), car("PLY", 340, 60, { isPlayer: true, local: true })];
  const r = race({ cars: field() });
  r.step(0.05, 4000);                          // race one: 200 s of memory and cooldowns
  const before = r.said.length;
  // The next race: makeCars builds a new array and the clock restarts. The
  // radio sees no "not racing" tick in between (game.js returns before it).
  r.G.cars = field(); r.G.player = r.G.cars[2]; r.G.raceT = 0;
  r.step(0.05, 100);
  r.G.cars[2].prog = r.G.cars[1].prog + 5;
  r.step(0.05, 200);
  assert.ok(r.said.slice(before).some((s) => /P2/.test(s.msg)), `race two was silent: ${JSON.stringify(r.said.slice(before))}`);
});

test("the result is the order the flag fell in, not the cars array (finPos is 0 until endRace)", () => {
  const P = car("PLY", 900, 60, { isPlayer: true, local: true }), W = car("WIN", 1000, 60), X = car("XXX", 800, 60), Y = car("YYY", 700, 60);
  const r = race({ cars: [P, W, X, Y] });      // the player is cars[0]
  r.step(0.05, 100);
  W.finished = true; r.step(0.05, 20);
  P.finished = true; r.step(0.05, 40);
  const result = r.said.filter((s) => s.kind === "race" && /P\d|WIN/.test(s.msg));
  assert.equal(result.length, 1, JSON.stringify(r.said));
  assert.doesNotMatch(result[0].msg, /WIN|RACE WINNER|WHAT A DRIVE/);
  assert.match(result[0].msg, /P2/);
});

test("a retirement ahead is told once, as the new place — never as a pass on the car behind", () => {
  const A = car("AAA", 1300, 60), B = car("BBB", 1200, 60), C = car("CCC", 1100, 60),
    P = car("PLY", 1000, 60, { isPlayer: true, local: true }), D = car("DDD", 900, 60);
  const r = race({ cars: [A, B, C, P, D] });
  r.step(0.05, 300);
  B.retired = true; B.dnf = "engine";
  r.step(0.05, 400);
  const after = r.said.filter((s) => s.t > 15);
  assert.deepEqual(after.map((s) => s.msg).filter((m) => /P\d/.test(m)).length, 1, JSON.stringify(after));
  assert.match(after[0].msg, /BBB.*P3/);
});

// The place the driver HEARD, not the one a retirement gave them, is what the next call counts from (#15720).
const isLine = (key, vars) => (s) => RL.POOLS[key].some((tpl) => RL.fill(tpl, vars) === s.msg);
const placeCall = (s) => /\bP\d|PLACES|NICE MOVE|GOOD PASS/.test(s.msg);
// Every step below stays inside lap one: the end-of-lap-one call names the place too.
function rivalAheadRetires(opts, saturated, dnf = "engine", out = 1) {
  const cars = [car("AAA", 1300, 60), car("BBB", 1200, 60), car("CCC", 1100, 60),
    car("PLY", 1000, 60, { isPlayer: true, local: true }), car("DDD", 900, 60)];
  const r = (saturated ? raceSaturated : race)(Object.assign({ cars }, opts));
  r.step(0.05, 300);
  r.since = r.said.length;
  if (saturated) r.G.announce("BLOCK", 3, "race");
  cars[out].retired = true; cars[out].dnf = dnf;
  r.calls = () => r.said.slice(r.since).filter(placeCall);
  r.move = (behind) => { r.since = r.said.length; r.G.player.prog = behind.prog + 40; r.step(0.05, 120); };
  return r;
}

test("#15720: a retirement call that is spoken is the whole news, and the next pass counts from it", () => {
  const r = rivalAheadRetires();
  r.step(0.05, 160);
  assert.equal(r.calls().length, 1, JSON.stringify(r.said));
  assert.ok(isLine("eng.rivalOut", { name: "BBB", pos: 3 })(r.calls()[0]), JSON.stringify(r.said));
  r.move(r.cars[2]);
  assert.equal(r.calls().length, 1, JSON.stringify(r.said));
  assert.ok(isLine("eng.gain", { pos: 2, passed: "CCC" })(r.calls()[0]), JSON.stringify(r.said));
});

test("a non-starter ahead is neither a retirement call nor a pass, from the engineer or the booth (#16394)", () => {
  const cam = ctx.CamModes.CAM_MODES.findIndex((c) => c.id === "heli");   // the booth is live
  // CCC, not P2: the "leads second" line names P2 from 15 s, when a real non-starter is long gone.
  const about = (r) => r.said.slice(r.since).filter((s) => /CCC/.test(s.msg));
  const ids = (r) => r.radio.debug().log.map((l) => l.id).filter((id) => id === "retire" || id === "rivalOut");
  for (const opts of [{}, { cam }]) {
    const dns = rivalAheadRetires(opts, false, "dns", 2);
    dns.step(0.05, 400);
    assert.equal(dns.calls().length + about(dns).length + ids(dns).length, 0, JSON.stringify([dns.said, ids(dns)]));
    const broke = rivalAheadRetires(opts, false, "engine", 2);
    broke.step(0.05, 400);
    assert.ok(about(broke).length >= 1, "a mechanical retirement is still told: " + JSON.stringify(broke.said));
    assert.ok(ids(broke).includes(opts.cam == null ? "rivalOut" : "retire"), JSON.stringify(ids(broke)));
    assert.ok(!broke.calls().some((s) => /PASS|NICE MOVE/.test(s.msg)), JSON.stringify(broke.said));
  }
});

test("#15720: a refused retirement call is not a pass, and the next pass counts from the place last heard", () => {
  const r = rivalAheadRetires({ store: { radioChat: "key" } });
  r.step(0.05, 160);
  assert.deepEqual(r.calls(), [], JSON.stringify(r.said));
  r.move(r.cars[2]);
  assert.equal(r.calls().length, 1, JSON.stringify(r.said));
  assert.ok(isLine("eng.gainMany", { pos: 2, n: 2 })(r.calls()[0]), JSON.stringify(r.said));
});

test("#15720: after a refused retirement call, losing the place it gave is still called", () => {
  const r = rivalAheadRetires({ store: { radioChat: "key" } });
  r.step(0.05, 160);
  r.since = r.said.length;
  r.cars[4].prog = r.G.player.prog + 40; r.step(0.05, 120);
  assert.equal(r.calls().length, 1, JSON.stringify(r.said));
  assert.ok(isLine("eng.lost", { pos: 4, by: "DDD" })(r.calls()[0]), JSON.stringify(r.said));
});

test("#15720: a place lost while still up on the place last heard is one place lost, not several", () => {
  const cars = ["AAA", "BBB", "CCC", "EEE"].map((c, i) => car(c, 1400 - i * 100, 60))
    .concat(car("PLY", 1000, 60, { isPlayer: true, local: true }), car("DDD", 900, 60));
  const r = race({ cars, store: { radioChat: "key" } });
  r.step(0.05, 300);
  for (const c of cars.slice(0, 3)) { c.retired = true; c.dnf = "engine"; }
  r.step(0.05, 160);
  const since = r.said.length;
  cars[5].prog = r.G.player.prog + 40; r.step(0.05, 120);
  const calls = r.said.slice(since).filter(placeCall);
  assert.equal(calls.length, 1, JSON.stringify(r.said));
  assert.ok(isLine("eng.lost", { pos: 3, by: "DDD" })(calls[0]), JSON.stringify(r.said));
});

test("#15720: a retirement call the driver mutes while it waits behind another card was never heard", () => {
  const r = rivalAheadRetires({}, true);
  r.step(0.05, 4);
  assert.ok(r.radio.debug().log.some((l) => l.id === "rivalOut"), "the banner accepted the card");
  r.radio.setChat("key");
  r.step(0.05, 160);
  assert.deepEqual(r.calls(), [], JSON.stringify(r.said));
  r.move(r.cars[2]);
  assert.equal(r.calls().length, 1, JSON.stringify(r.said));
  assert.ok(isLine("eng.gainMany", { pos: 2, n: 2 })(r.calls()[0]), JSON.stringify(r.said));
});

test("#15720: a retirement call the banner drops unread is not a pass, and the next pass counts from the place last heard", () => {
  const r = rivalAheadRetires({}, true);
  r.step(0.05, 10);
  assert.ok(r.radio.debug().log.some((l) => l.id === "rivalOut"), "the banner accepted the card");
  r.G.player.brakeDemand = 0.9; r.step(0.05, 200);   // held back at the drain until it expires
  r.G.player.brakeDemand = 0; r.step(0.05, 20);
  assert.deepEqual(r.calls(), [], JSON.stringify(r.said));
  r.move(r.cars[2]);
  assert.equal(r.calls().length, 1, JSON.stringify(r.said));
  assert.ok(isLine("eng.gainMany", { pos: 2, n: 2 })(r.calls()[0]), JSON.stringify(r.said));
});

test("LAST OUT: a knocked-out player hears the elimination, never that the car is stopping (#14779)", () => {
  for (const [dnf, key] of [["eliminated", "eng.eliminated"], ["engine", "eng.out"]]) {
    const r = race(); r.step(0.05, 40);
    r.G.player.retired = true; r.G.player.dnf = dnf;
    r.step(0.05, 200);
    const row = r.radio.debug().log.find((l) => l.id === "result");
    assert.ok(row, dnf + ": the player is told");
    const heard = (k) => { const own = new Set(RL.POOLS[k].map((tpl) => RL.fill(tpl, { pos: 3 }))); return r.said.filter((s) => own.has(s.msg)).length; };
    assert.deepEqual([heard("eng.eliminated"), heard("eng.out")], key === "eng.out" ? [0, 1] : [1, 0], `${dnf}: ${JSON.stringify(r.said)}`);
  }
});

test("LAST OUT: the commentary never calls a rival's elimination a car failure (#14779)", () => {
  const cam = ctx.CamModes.CAM_MODES.findIndex((c) => c.id === "heli");
  for (const [dnf, want] of [["eliminated", ", P3"], ["mechanical", ". MECHANICAL TROUBLE"]]) {
    const r = race({ cam, cars: [car("AAA", 400, 60), car("PLY", 370, 60, { isPlayer: true, local: true }), car("BBB", 340, 60)] });
    r.step(0.05, 40);
    r.cars[2].retired = true; r.cars[2].dnf = dnf;
    r.step(0.05, 300);
    const tv = r.said.filter((s) => s.kind === "comm" && /BBB/.test(s.msg) && /OUT OF THE RACE|HEARTBREAK/.test(s.msg));
    assert.equal(tv.length, 1, `${dnf}: ${JSON.stringify(r.said)}`);
    assert.equal(tv[0].msg.slice(-want.length), want);
  }
});

test("a retirement behind in the tick the player is passed never reads as a rival out ahead (#7746)", () => {
  const A = car("AAA", 1300, 60), P = car("PLY", 1000, 60, { isPlayer: true, local: true }),
    D = car("DDD", 900, 60), E = car("EEE", 800, 60);
  const r = race({ cars: [A, P, D, E] });
  r.step(0.05, 300);
  const before = r.said.length;
  E.prog = P.prog + 40;            // passes the player in one step...
  D.retired = true; D.dnf = "engine";   // ...as the car behind the player retires
  r.step(0.05, 400);
  const after = r.said.slice(before);
  assert.equal(after.filter((s) => /DDD/.test(s.msg)).length, 0, JSON.stringify(after));
});

test("a nearby AI mistake triggers engineer + commentary radio lines", () => {
  // Ahead car within ~1 s: eng.rivalErr + tv.mistake. commentary:"on" so TV
  // speaks on a chase cam (default store is "tv", which needs a broadcast cam).
  const A = car("AAA", 1060, 60, { errCount: 0 });
  const P = car("PLY", 1000, 60, { isPlayer: true, local: true });
  const B = car("BBB", 940, 60);
  const r = race({ cars: [A, P, B], store: { commentary: "on" } });
  r.step(0.05, 400);   // settle timing-loop gaps
  const before = r.said.length;
  A.errCount = 1;
  r.step(0.05, 400);
  const after = r.said.slice(before);
  // Engineer → kind "info" (tier 2); TV → kind "comm".
  // eng.rivalErr stays inside the recorded voice pack ("AHEAD. PUSH NOW" etc.).
  const eng = after.filter((s) => s.kind === "info" && /AHEAD|PUSH NOW|ATTACK|GO FOR IT|LINE IT UP/i.test(s.msg)
    && /AAA|Driver AAA/i.test(s.msg));
  // TV lines stay inside the commentator pack ("OH! {name}" — see radio-lines.js).
  const tv = after.filter((s) => s.kind === "comm" && /\bOH\b/i.test(s.msg) && /AAA|Driver AAA/i.test(s.msg));
  assert.ok(eng.length >= 1, `engineer silent on rival mistake: ${JSON.stringify(after)}`);
  assert.ok(tv.length >= 1, `commentary silent on rival mistake: ${JSON.stringify(after)}`);
});

test("a red-flag restart does not read the bunched-up grid as the car ahead closing 6 s a lap", () => {
  const A = car("AAA", 2 * LAP + 480, 60), P = car("PLY", 2 * LAP, 60, { isPlayer: true, local: true }), B = car("BBB", 2 * LAP - 600, 60);
  const r = race({ cars: [A, P, B] });
  r.step(0.05, 2400);
  const before = r.said.length;
  for (const [c, s] of [[A, LAP - 100], [P, LAP - 190], [B, LAP - 280]]) c.prog = Math.floor(c.prog / LAP) * LAP - (LAP - s);
  r.step(0.05, 600);
  assert.equal(r.said.slice(before).filter((s) => /QUICKER|CLOSING/.test(s.msg)).length, 0, JSON.stringify(r.said.slice(before)));
});

test("a RADIO CHECK on the tick a safety car comes out does not swallow the safety car", () => {
  let pressed = false;
  ctx.Input = { consumeRadio: () => { const v = pressed; pressed = false; return v; } };
  try {
    const r = race({ cars: [car("AAA", 2000, 60), car("PLY", 1900, 60, { isPlayer: true, local: true }), car("BBB", 1750, 60)] });
    r.step(0.05, 200);
    r.G._caution = 3; pressed = true;
    r.step(0.05, 200);
    assert.ok(r.said.some((s) => /SAFETY CAR/.test(s.msg)), JSON.stringify(r.said));
  } finally { delete ctx.Input; }
});

test("RaceRadio reads and writes only its own two settings", () => {
  const r = race();
  assert.equal(r.radio.chat(), "normal");
  assert.equal(r.radio.comm(), "tv");
  r.radio.setChat("chatty"); r.radio.setComm("on");
  assert.equal(r.store.get("radioChat"), "chatty");
  assert.equal(r.store.get("commentary"), "on");
  assert.equal(r.radio.setChat("loud"), "chatty", "an unknown level is refused");
});

// ── Regressions from the 2026-09-24 radio review (a kinematic field, 1/60 s) ──
// Cars move at a set speed round a 3 km lap; laps, lap times and the flag are
// kept the way js/game.js keeps them. Enough to replay each reported case.
const SIM_L = 3000, SIM_DT = 1 / 60;
if (!ctx.CamModes) ctx.CamModes = { CAM_MODES: [{ id: "chase" }] };
const simCar = (code, prog, speed, extra) => Object.assign({ code, name: "Driver " + code, prog, speed,
  lap: prog >= 0 ? Math.floor(prog / SIM_L) + 1 : 0, lastLap: 0, best: Infinity, lapStart: 0, retired: false,
  finished: false, pitState: "none", pitStops: 0, energy: 0.6, finPos: 0, hits: 0, hitSev: 0 }, extra || {});
function sim(cars, laps = 20) {
  const said = [];
  let lvl = 0;
  const G = { state: "race", raceT: 0, cars, player: cars.find((c) => c.isPlayer), track: { total: SIM_L }, lapsTarget: laps,
    timeTrial: false, practice: false, camMode: 0, hudPrefs: { hudProfile: "standard" }, LAT_MAX: 30, vTop: () => 80, raceRound: 0,
    announceBusy: false, cautionInfo: () => ({ level: lvl }), cautionLevel: () => lvl, store: null,
    announce: (msg, dur, kind) => { said.push({ t: G.raceT, msg, kind }); return true; } };
  const radio = RR.create(G, { seed: 3 });
  const flagOut = () => G.cars.some((c) => c.finished && !c.retired);
  const step = (secs) => {
    for (let k = 0; k < Math.round(secs / SIM_DT); k++) {
      G.raceT += SIM_DT;
      for (const c of G.cars) {
        if (c.retired) continue;
        const before = c.prog; c.prog += c.speed * SIM_DT;
        if (c.finished) continue;
        if (Math.floor(c.prog / SIM_L) > Math.floor(before / SIM_L)) {
          const lt = G.raceT - c.lapStart; c.lapStart = G.raceT; c.lap += 1;
          if (c.lap > 1) { c.lastLap = lt; c.best = Math.min(c.best, lt); }
          if (c.lap > laps || (c.lap > 1 && flagOut())) c.finished = true;
        }
      }
      radio.update(SIM_DT);
    }
  };
  return { G, radio, said, step, caution: (v) => { lvl = v; }, lines: (from = 0) => said.filter((s) => s.t >= from).map((s) => s.msg) };
}

test("a car flagged second is never told it won, whatever it overshot the line by", () => {
  for (let o = 0; o < 40; o++) {
    const W = simCar("WIN", 3 * SIM_L - 20 - 0.03 * o, 85);
    const P = simCar("PLY", 3 * SIM_L - 20 - 85 * 20 - 0.041 * ((o * 7) % 40), 85, { isPlayer: true });
    const r = sim([W, P, simCar("XXX", 3 * SIM_L - 20 - 85 * 40, 85)], 3);
    r.step(30);
    assert.ok(!r.lines().some((m) => /YOU WIN|RACE WINNER|WHAT A DRIVE/.test(m)), `offset ${o}: ${r.lines().join(" | ")}`);
  }
});

test("after your own stop, the next place gained is called as a gain, not 'DOWN 4'", () => {
  const cs = ["AAA", "BBB"].map((c, i) => simCar(c, 1200 - i * 60, 60));
  const P = simCar("PLY", 1080, 60, { isPlayer: true });
  const rest = ["CCC", "DDD", "EEE", "FFF"].map((c, i) => simCar(c, 1020 - i * 40, 60));
  const r = sim([...cs, P, ...rest], 30);
  r.step(20);
  P.prog = cs[1].prog + 10; r.step(15);
  P.pitState = "entry"; P.speed = 25; r.step(12);
  P.pitState = "none"; P.speed = 60; r.step(20);
  const t0 = r.G.raceT;
  const ahead = r.G.cars.filter((c) => c !== P && c.prog > P.prog).sort((a, b) => a.prog - b.prog)[0];
  P.prog = ahead.prog + 8; r.step(20);
  const after = r.lines(t0);
  assert.ok(!after.some((m) => /DOWN \d|LOST \d|PAYBACK/.test(m)), after.join(" | "));
  assert.ok(after.some((m) => /P6/.test(m)), `the gain to P6 is called: ${after.join(" | ")}`);
});

test("a lapped player hears the last lap on the last lap, and nothing after the flag but the result", () => {
  const P = simCar("PLY", 30, 60, { isPlayer: true });
  const r = sim([simCar("LDR", 60, 90), P], 6);
  r.step(400);
  const log = r.radio.debug().log.filter((l) => l.ch === "eng");
  assert.equal(log.length ? log[log.length - 1].id : "", "result", `the result is the last word: ${r.lines().join(" | ")}`);
  assert.ok(r.lines().some((m) => /ONE TO GO|LAST LAP|ONE MORE/.test(m)), `the last lap is called: ${r.lines().join(" | ")}`);
});

test("#16068: a laps-to-go milestone the lapping skips over is still called, once", () => {
  // The leader is a shade quicker and laps the player as the count nears ten: it drops by two on that crossing.
  const P = simCar("PLY", 30, 60, { isPlayer: true });
  const r = sim([simCar("LDR", 60, 66), P], 20);
  r.radio.setChat("chatty");
  const seen = [];
  let lap = P.lap;
  for (let i = 0; i < 12000 && !P.finished; i++) {
    r.step(0.1);
    if (P.lap !== lap) { lap = P.lap; seen.push(r.radio.debug().facts.toGo); }
  }
  assert.deepEqual(seen.filter((n) => n <= 11 && n >= 8), [11, 9, 8], `precondition: the count skips ten: ${seen}`);
  const calls = r.radio.debug().log.filter((l) => l.ch === "eng" && l.id === "toGo");
  assert.equal(calls.length, 4, `ten (said as nine), five, three, two: ${JSON.stringify(calls)}`);
  assert.ok(r.lines().some((m) => /^9 (LAPS )?(TO GO|LEFT)/.test(m)), r.lines().join(" | "));
});

// #16343 m1 / #16303 m5: the radio counts the laps to go by the pit wall's rule, AiPitWall.lapsRemaining.
const PitWall = vm.runInContext("AiPitWall", ctx);
test("#16343: one stop by the leader or the lapped player never makes the radio's laps to go rise or skip", () => {
  for (const who of ["LDR", "PLY"]) {
    const P = simCar("PLY", 30, 60, { isPlayer: true }), L = simCar("LDR", 30 + 1.45 * SIM_L, 60);
    const r = sim([L, P], 16), c = who === "PLY" ? P : L, seen = [];
    let lap = P.lap;
    for (let i = 0; i < 9000 && !P.finished; i++) {
      c.speed = c.lap === 9 ? 48 : 60;   // one lap of 62.5 s among 50 s ones; the sim's first laps are part laps
      r.step(0.1);
      if (P.lap !== lap && !P.finished) { lap = P.lap; if (lap > 4) seen.push(r.radio.debug().facts.toGo); }
    }
    assert.ok(seen.length > 8 && seen.at(-1) === 1 && seen.slice(1).every((n, i) => n === seen[i] - 1), `${who} stops: ${seen}`);
  }
});

test("#16303 m5: the radio and the pit wall count the same laps to go", () => {
  for (const [lead, prog] of [[14.5, 13.2], [14.5, 13.7], [13.2, 11.9], [13.5, 12.52], [8.5, 8.1]]) {
    const L = simCar("LDR", lead * SIM_L, 60, { lastLap: 50 }), P = simCar("PLY", prog * SIM_L, 60, { isPlayer: true, lastLap: 56 });
    const r = sim([L, P], 16);
    r.step(0.1);
    assert.equal(r.radio.debug().facts.toGo, PitWall.lapsRemaining(P, 16, L, SIM_L), `leader ${lead}, player ${prog}`);
  }
});

test("#16068: a laps-to-go line still queued when a red flag rewinds the lap is offered again", () => {
  const P = simCar("PLY", 5 * SIM_L - 20, 60, { isPlayer: true });
  const r = sim([P, simCar("BBB", 4 * SIM_L, 60)], 10), say = r.G.announce;
  r.G.announce = () => false;   // the banner refuses: the line waits in the queue
  r.step(2);
  assert.equal(r.radio.debug().facts.toGo, 5);
  P.lap = 5; P.prog = 5 * SIM_L - 1800;   // game.js redFlagRestart's rewind: 30 s, past the queued line's life
  r.step(29);
  r.G.announce = say;
  r.step(5);
  assert.equal(r.radio.debug().log.filter((l) => l.ch === "eng" && l.id === "toGo").length, 1, r.lines().join(" | "));
});

test("#14778: a retired player hears the leader's last lap again when a red flag re-runs it", () => {
  const A = simCar("AAA", SIM_L + 2800, 60), B = simCar("BBB", SIM_L + 2700, 60);
  const P = simCar("PLY", SIM_L + 500, 0, { isPlayer: true, retired: true });
  const r = sim([A, B, P], 3);
  const last = () => r.radio.debug().log.filter((l) => l.ch === "tv" && l.id === "arc").length;
  r.step(3);
  r.radio.callsLastLap();   // game.js finalLap() asks as the leader starts the last lap
  r.step(12);
  assert.equal(A.lap, 3); assert.equal(last(), 1, "called the first time");
  for (const c of [A, B]) { c.lap = 2; c.prog = 2 * SIM_L - (c === A ? 600 : 620); }   // game.js redFlagRestart's rewind
  r.step(8);
  assert.equal(A.lap, 2); assert.equal(last(), 1, "not before the leader starts it again");
  r.radio.callsLastLap();
  r.step(20);
  assert.equal(A.lap, 3); assert.equal(last(), 2, "called once more, and only once");
});

test("#14778: the first ask of a race never repeats a last-lap line already said", () => {
  // VS FRIEND: a remote leader never reaches game.js finalLap(); a local car asks later, after the TV line.
  const A = simCar("AAA", SIM_L + 2800, 60), P = simCar("PLY", SIM_L + 500, 0, { isPlayer: true, retired: true });
  const r = sim([A, simCar("BBB", SIM_L + 2700, 60), P], 3);
  const last = () => r.radio.debug().log.filter((l) => l.ch === "tv" && l.id === "arc").length;
  r.step(15);
  assert.equal(last(), 1, "precondition: said for the remote leader");
  r.radio.callsLastLap();
  r.step(20);
  assert.equal(last(), 1);
});

test("#14778: a last-lap line still queued when the red flag falls is dropped", () => {
  const P = simCar("PLY", 2 * SIM_L - 20, 60, { isPlayer: true });
  const r = sim([P, simCar("BBB", SIM_L + 2700, 60)], 3);
  const say = r.G.announce;
  r.step(0.1);
  r.G.announce = () => false;   // the banner refuses: the line waits in the queue
  r.step(2);
  assert.ok(r.radio.debug().pending.eng.includes("last"), "precondition: queued");
  P.lap = 2; P.prog = 2 * SIM_L - 600;   // game.js redFlagRestart's rewind
  const t0 = r.G.raceT;
  r.G.announce = say;
  r.step(5);
  assert.ok(!r.lines(t0).some((l) => /ONE TO GO|LAST LAP|ONE MORE/.test(l)), r.lines(t0).join(" | "));
  assert.ok(!r.radio.debug().pending.eng.includes("last"));
});

test("gaps closed under the safety car are not called as pace after the restart", () => {
  const A = simCar("AAA", 1300, 60), P = simCar("PLY", 1000, 60, { isPlayer: true }), B = simCar("BBB", 820, 60);
  const r = sim([A, P, B], 30);
  r.step(120);
  r.caution(3); A.speed = P.speed = B.speed = 30; r.step(20);
  P.prog = A.prog - 45 * 1.5; B.prog = P.prog - 45 * 1.6; r.step(100);
  const t0 = r.G.raceT;
  r.caution(0); A.speed = P.speed = B.speed = 60; r.step(40);
  assert.ok(!r.lines(t0).some((m) => /QUICKER|CLOSING|PULLING|LOSING/.test(m)), r.lines(t0).join(" | "));
});

test("a car that dropped three places at once does not fire a stale pass when it meets them again", () => {
  const X = simCar("XXX", 1500, 60), A = simCar("AAA", 1480, 60), B = simCar("BBB", 1460, 60), C = simCar("CCC", 1440, 60);
  const r = sim([X, A, B, C, simCar("PLY", 1000, 60, { isPlayer: true })], 30);
  r.radio.setComm("on");
  r.step(30);
  X.prog = C.prog - 30; r.step(20);
  const t0 = r.G.raceT;
  X.prog = C.prog + 5; r.step(8);
  assert.ok(!r.lines(t0).some((m) => /CHANGE AT THE FRONT|LEADS/.test(m)), r.lines(t0).join(" | "));
});

test("lap times round before they split: 119.97 s is 2:00.0", () => {
  assert.equal(RL.timeText(119.97), "2:00.0");
  assert.equal(RL.timeText(92.44), "1:32.4");
});

test("two cars swapping the lead again and again get one lead-change call per 30 s, not one per swap", () => {
  const A = simCar("AAA", 2000, 60), B = simCar("BBB", 1990, 60);
  const r = sim([A, B, simCar("PLY", 1000, 60, { isPlayer: true })], 30);
  r.radio.setComm("on");
  r.step(12);
  const t0 = r.G.raceT;
  for (let k = 0; k < 12; k++) {                // a swap every 5 s for a minute
    const [lead, other] = A.prog > B.prog ? [A, B] : [B, A];
    other.prog = lead.prog + 6;
    r.step(5);
  }
  const leads = r.lines(t0).filter((m) => /LEAD|FRONT/.test(m));
  assert.ok(leads.length <= 3, `lead calls in 60 s: ${leads.length} — ${leads.join(" | ")}`);
  assert.ok(leads.length >= 1, "a lead change is still called");
});

test("'out of reach' is an end-of-race call: never on lap one of a short race", () => {
  const A = simCar("AAA", 1500, 70), P = simCar("PLY", 1000, 60, { isPlayer: true }), B = simCar("BBB", 900, 55);
  const r = sim([A, P, B], 3); r.radio.setChat("chatty");
  r.step(60);
  // eng.outOfReach: "{ahead} IS {gap} AHEAD. HOLD P{pos}" / "TOO FAR TO {ahead}. BRING HOME P{pos}"
  assert.ok(!r.lines().some((m) => /AHEAD\. HOLD P|TOO FAR TO/.test(m)), r.lines().join(" | "));
});

test("commentary leaves room: at least 10 s between ordinary lines, and one pass call per pair per 40 s", () => {
  const cars = [];
  for (let i = 0; i < 8; i++) cars.push(simCar("C" + i, 2000 - i * 12, 60));
  cars.push(simCar("PLY", 500, 60, { isPlayer: true }));
  const r = sim(cars, 30);
  r.radio.setComm("on");
  r.step(15);
  const t0 = r.G.raceT;
  for (let k = 0; k < 20; k++) {                 // pairs trading places every 3 s
    const i = 1 + (k % 5), a = cars[i], b = cars[i + 1];
    const [front, back] = a.prog > b.prog ? [a, b] : [b, a];
    back.prog = front.prog + 4;
    r.step(3);
  }
  const comm = r.said.filter((s) => s.kind === "comm" && s.t >= t0 && !/LEAD|FRONT/.test(s.msg));
  for (let i = 1; i < comm.length; i++) {
    assert.ok(comm[i].t - comm[i - 1].t >= 10 - 1e-6, `lines ${comm[i - 1].t.toFixed(1)} -> ${comm[i].t.toFixed(1)}: ${comm.map((c) => c.msg).join(" | ")}`);
  }
  assert.ok(comm.length >= 2, "commentary still talks");
});

test("a driver who has finished hears nothing more but their result — not a safety car for the others", () => {
  const P = simCar("PLY", 3 * SIM_L - 100, 60, { isPlayer: true });
  const r = sim([P, simCar("AAA", 3 * SIM_L - 400, 60), simCar("BBB", 3 * SIM_L - 700, 60)], 3);
  r.step(8);                                       // the player takes the flag
  assert.ok(P.finished, "precondition: flagged");
  const t0 = r.G.raceT;
  r.caution(3); r.step(10);
  // The COMMENTATOR may call it — a finished driver is watching the broadcast;
  // the ENGINEER may not.
  const eng = r.said.filter((x) => x.t >= t0 && x.kind !== "comm").map((x) => x.msg);
  assert.ok(!eng.some((m) => /SAFETY CAR/.test(m)), eng.join(" | "));
});

test("the engineer says points only for a place the table being raced for pays (#14754)", () => {
  // The real tables: SPRINT_POINTS and CLASSIC_POINTS out of season-cal.js, Teams.POINTS out of teams.js.
  const row = (file, name) => JSON.parse(readFileSync(join(ROOT, file), "utf8").match(new RegExp(`const ${name} = (\\[[^\\]]*\\])`))[1]);
  const SPRINT = row("js/career/season-cal.js", "SPRINT_POINTS"), CLASSIC = row("js/career/season-cal.js", "CLASSIC_POINTS"),
    NORMAL = row("js/data/teams.js", "POINTS");
  const own = load(), pool = own.RL.POOLS;
  vm.runInContext(readFileSync(join(ROOT, "js/race/session-kind.js"), "utf8"), own.ctx, { filename: absSrc("js/race/session-kind.js") });
  // The engineer's result line for a car that starts and finishes at `pos` of 12.
  function result(pos, { season = true, stage = "race", table = NORMAL, real = null } = {}) {
    own.ctx.SeasonCal = { SPRINT_POINTS: SPRINT, stage: () => stage, pointsTable: () => table };
    const cars = Array.from({ length: 12 }, (_, i) => car("C" + i, 2000 - i * 100, 60, i === pos - 1 ? { isPlayer: true, local: true, gridPos: pos } : { gridPos: i + 1 }));
    const said = [], G = Object.assign(race({ cars }).G, { session: "race", seasonMode: season, season: {}, realRace: { current: () => real },
      announce: (msg, dur, kind) => { said.push({ msg, kind }); return true; } });
    const radio = own.RR.create(G, { seed: 3 });
    const run = (n) => { for (let i = 0; i < n; i++) { G.raceT += 0.05; for (const c of cars) if (!c.finished) c.prog += c.speed * 0.05; radio.update(0.05); } };
    run(40);
    for (const c of cars) { c.finished = true; c.finishT = G.raceT + cars.indexOf(c) * 0.01; }
    run(200);
    const keys = ["eng.points", "eng.finish"].filter((k) => said.some((x) => x.kind !== "comm" && pool[k].some((tpl) => own.RL.fill(tpl, { pos }) === x.msg)));
    return keys.join("+");
  }
  const got = {
    "sprint P8": result(8, { stage: "sprint" }), "sprint P9": result(9, { stage: "sprint" }),
    "real sprint P9": result(9, { season: false, real: { session: "Sprint" } }),
    "10-6-4 P6": result(6, { table: CLASSIC }), "10-6-4 P7": result(7, { table: CLASSIC }),
    "P10": result(10), "P11": result(11), "one-off P10": result(10, { season: false, table: CLASSIC }),
  };
  assert.deepEqual(got, {
    "sprint P8": "eng.points", "sprint P9": "eng.finish", "real sprint P9": "eng.finish",
    "10-6-4 P6": "eng.points", "10-6-4 P7": "eng.finish",
    "P10": "eng.points", "P11": "eng.finish", "one-off P10": "eng.points",
  });
});

test("paused (a VS FRIEND race keeps running under the menu), the radio holds its lines", () => {
  const A = simCar("AAA", 1010, 60), P = simCar("PLY", 1000, 60, { isPlayer: true });
  const r = sim([A, P], 30);
  r.step(20);
  r.G.paused = true;
  const t0 = r.G.raceT;
  P.prog = A.prog + 8; r.step(15);
  assert.deepEqual(r.lines(t0), [], "nothing while paused");
  r.G.paused = false; r.step(3);
  assert.ok(r.lines(t0).length > 0, "and the queued line comes out after");
});

test("an urgent line refused by a full card queue is offered again, not lost", () => {
  const P = simCar("PLY", 2 * SIM_L - 300, 60, { isPlayer: true });
  const r = sim([P, simCar("AAA", 2 * SIM_L - 600, 60)], 3);
  let refuse = 0;
  const real = r.G.announce;
  r.G.announce = (msg, dur, kind) => { if (kind === "race" && refuse < 3) { refuse++; return false; } return real(msg, dur, kind); };
  r.step(12);                                      // crosses into the last lap
  assert.ok(refuse > 0, "precondition: the card refused it");
  assert.ok(r.lines().some((m) => /LAST LAP|ONE TO GO|ONE MORE/.test(m)), r.lines().join(" | "));
});

test("a player flagged first with a time penalty is not told they won when a rival crosses inside it", () => {
  const P = car("PLY", 1000, 60, { isPlayer: true, local: true, penalty: 5 }), R = car("RIV", 820, 60), X = car("XXX", 500, 60), Y = car("YYY", 400, 60);
  const r = race({ cars: [P, R, X, Y] });
  r.step(0.05, 100);
  P.finished = true; r.step(0.05, 60);         // 3 s: RIV is still running, inside the 5 s
  assert.ok(!r.said.some((s) => /WIN|RACE WINNER|WHAT A DRIVE/.test(s.msg)), "called the win before the penalty ran out: " + JSON.stringify(r.said));
  R.finished = true; r.step(0.05, 80);         // RIV crosses 3 s after: classified ahead on the corrected clock
  const result = r.said.filter((s) => s.kind === "race" && /P\d|WIN/.test(s.msg));
  assert.equal(result.length, 1, JSON.stringify(r.said));
  assert.match(result[0].msg, /P2/);
  assert.doesNotMatch(result[0].msg, /WIN|RACE WINNER|WHAT A DRIVE/);
});

test("a penalised player flagged last still hears the result before endRace (no one left running)", () => {
  // RaceControl.finishDelay waits out a penalty only while a car is running;
  // with none left, endRace comes 2.2 s after the flag and the radio stops.
  const R = car("RIV", 1400, 60), X = car("XXX", 1300, 60), P = car("PLY", 1000, 60, { isPlayer: true, local: true, penalty: 5 });
  const r = race({ cars: [R, X, P] });
  r.step(0.05, 100);
  R.finished = true; X.finished = true; r.step(0.05, 20);
  P.finished = true; r.step(0.05, 40);         // 2 s: inside the 2.2 s before results
  const result = r.said.filter((s) => s.kind === "race" && /P\d|WIN/.test(s.msg));
  assert.equal(result.length, 1, JSON.stringify(r.said));
  assert.match(result[0].msg, /P3/);
});

test("under a safety car a place changing is not called as a move", () => {
  const L = simCar("LLL", 2400, 60), A = simCar("AAA", 1300, 60), B = simCar("BBB", 1280, 60), P = simCar("PLY", 900, 60, { isPlayer: true });
  const r = sim([L, A, B, P], 30);
  r.radio.setComm("on");
  r.step(30);
  r.caution(3); for (const c of [L, A, B, P]) c.speed = 30;
  r.step(20); const t0 = r.G.raceT;
  B.prog = A.prog + 10; r.step(15);               // waved through, or A slowing with a problem
  assert.ok(!r.lines(t0).some((m) => /MOVE|PAST|THROUGH|FAVOUR|BACK FROM|GREAT/.test(m)), r.lines(t0).join(" | "));
});

test("a lap that ends green but ran under a VSC is not called slow", () => {
  const A = simCar("AAA", 1300, 60), P = simCar("PLY", 1000, 60, { isPlayer: true }), B = simCar("BBB", 700, 60);
  const r = sim([A, P, B], 30);
  const store = new Map([["radioChat", "chatty"]]);
  r.G.store = { get: (k, d) => (store.has(k) ? store.get(k) : d), set: (k, v) => store.set(k, v) };
  r.radio.setChat("chatty");
  r.step(250);                                     // five green laps: a best to compare with
  r.caution(2); for (const c of [A, P, B]) c.speed = 25;
  r.step(40);
  r.caution(0); for (const c of [A, P, B]) c.speed = 60;
  const t0 = r.G.raceT;
  r.step(60);                                      // the neutralised lap ends green
  assert.ok(!r.lines(t0).some((m) => /OFF\. RESET|LOST TIME|SLOW/.test(m)), r.lines(t0).join(" | "));
});

test("a red-flag re-grid reorders the field without a pass being called, then or after the lights", () => {
  const L = simCar("LLL", 2400, 60), A = simCar("AAA", 1300, 60), B = simCar("BBB", 1290, 60), P = simCar("PLY", 900, 60, { isPlayer: true });
  const r = sim([L, A, B, P], 30);
  r.radio.setComm("on");
  r.step(30);
  const t0 = r.G.raceT;
  r.G.state = "count";                              // the restart countdown: the field back on the grid
  const base = L.prog - 1500;
  for (const [k, c] of [L, B, A, P].entries()) { c.prog = base - k * 8; c.speed = 0; }   // B now ahead of A
  r.step(6);
  r.G.state = "race"; for (const c of [L, A, B, P]) c.speed = 60;
  r.step(20);
  const said = r.lines(t0);
  assert.ok(!said.some((m) => /BBB|AAA/.test(m) && /MOVE|PAST|THROUGH|FAVOUR|BACK FROM|GREAT/.test(m)), said.join(" | "));
  assert.ok(!said.some((m) => /LIGHTS OUT/.test(m)), "the radio forgot the race and started it again: " + said.join(" | "));
});

test("a penalised player who takes the flag last hears the result before race control ends the race", () => {
  const W = car("WIN", 1400, 60), X = car("XXX", 1300, 60), P = car("PLY", 1200, 60, { isPlayer: true, local: true, penalty: 5 }), Y = car("YYY", 1000, 60);
  const r = race({ cars: [W, X, P, Y] });
  r.step(0.05, 100);
  W.finished = X.finished = true; Y.retired = true; r.step(0.05, 20);
  P.finished = true; r.step(0.05, 40);          // 2 s: finishDelay ends the race at 2.2 s, inside the +5 s
  const result = r.said.filter((s) => s.kind === "race" && /P\d/.test(s.msg));
  assert.equal(result.length, 1, "no result call before the race ended: " + JSON.stringify(r.said));
  assert.match(result[0].msg, /P3/);
});

test("a one-lap race still gets attack and defend calls: it is all last lap", () => {
  const A = simCar("AAA", 60, 60), P = simCar("PLY", 30, 60.5, { isPlayer: true });
  const r = sim([A, P], 1);
  r.step(40);
  assert.ok(r.lines(0).some((m) => /AAA/.test(m) && /ATTACK|RANGE|GO FOR IT|LINE IT UP|AHEAD/.test(m)), r.lines(0).join(" | "));
});

test("a rival's lap time that arrives after its lap count (VS FRIEND) is still timed, and can take the fastest lap", () => {
  const f = RF.create();
  const a = car("RIV", 100, 60), p = car("PLY", 90, 60, { isPlayer: true });
  const G = { state: "race", raceT: 0, cars: [a, p], player: p, track: { total: LAP }, cautionInfo: () => ({ level: 0 }), cautionLevel: () => 0 };
  const evs = [];
  const tick = () => { G.raceT += 0.1; evs.push(...f.observe(G, 0.1).ev); };
  for (let i = 0; i < 5; i++) tick();
  p.lap = 2; p.lastLap = 60; tick();
  a.lap = 2; tick(); tick();                        // the pose: a new lap count, no time yet
  a.lastLap = 58; a.best = 58; tick();              // the LAP event lands a tick later
  const fastest = evs.filter((e) => e.type === "fastest").map((e) => e.car.code);
  assert.deepEqual(fastest, ["PLY", "RIV"]);
});

test("two finishers are ordered by their own flag times, not by the tick the radio saw them cross", () => {
  const f = RF.create();
  const r = car("RIV", 100, 60), p = car("PLY", 99, 60, { isPlayer: true });
  const G = { state: "race", raceT: 10, cars: [r, p], player: p, track: { total: LAP }, cautionInfo: () => ({ level: 0 }), cautionLevel: () => 0 };
  const evs = [];
  const tick = () => { G.raceT += 0.05; evs.push(...f.observe(G, 0.05).ev); };
  tick();
  p.finished = true; p.finishT = G.raceT; tick();   // you cross; the rival is drawn ~100 ms behind
  r.finished = true; r.finishT = p.finishT - 0.04; tick();
  assert.equal(f.order().map((c) => c.code).join(","), "RIV,PLY");
});

test("everyone in: a penalty-held finish is released before endRace, not lost", () => {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite, Map, Set });
  seedLog(ctx); ctx.window = ctx;
  for (const f of ["js/core/mat4.js", "js/physics/ai-pitwall.js", "js/race/sporting-regs.js", "js/race/race-facts.js", "js/race/race-control.js"]) vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  const RF = vm.runInContext("RaceFacts", ctx), RC = vm.runInContext("RaceControl", ctx);
  const facts = RF.create();
  const p = { isPlayer: true, human: true, name: "You", prog: 0, lap: 1, penalty: 0 };
  const ai = { name: "Rival", prog: 10, lap: 1, penalty: 0 };
  const G = { player: p, cars: [ai, p], track: { total: 5000 }, raceT: 0, state: "race", lapsTarget: 3, cautionLevel: () => 0 };
  let resultT = 0, ended = null; const evs = [];
  for (let i = 0; i < 4000 && ended == null; i++) {
    G.raceT += 0.05;
    for (const c of G.cars) if (!c.finished) { c.prog += 4; if (c.prog >= 15000) { c.finished = true; c.finishT = G.raceT; c.lap = 4; } }
    if (G.raceT > 1 && !p.penalty) p.penalty = 5;   // a +5 s track-limits penalty
    const { ev } = facts.observe(G, 0.05);
    for (const e of ev) if (e.type === "finish") evs.push({ car: e.car.name, pos: e.pos, t: +G.raceT.toFixed(2) });
    if (resultT === 0) resultT = RC.finishDelay(G.cars, G.raceT, G.lapsTarget);
    if (resultT > 0 && (resultT -= 0.05) <= 0) ended = +G.raceT.toFixed(2);
  }
  assert.ok(ended != null, "the race ended");
  assert.ok(evs.some((e) => e.car === "You"), "the last car home with a penalty still gets its finish (and its engineer line) before endRace");
});

test("reset() forgets the last race's pit exit, so this race's pace rates are not muted", () => {
  // Race 1: the player leaves the pit lane late (raceT ~300). Race 2 restarts the clock at 0.
  // Without reset() clearing pitEndT, every checkpoint of race 2 sits "within 5 s of the pit exit".
  const rateAfter = (doReset) => {
    const f = RF.create();
    const a = car("AAA", 1000, 62), p = car("PLY", 900, 60, { isPlayer: true });
    const G = { state: "race", raceT: 300, cars: [a, p], player: p, track: { total: LAP }, cautionInfo: () => ({ level: 0 }), cautionLevel: () => 0 };
    const tick = () => { G.raceT += 0.1; for (const c of G.cars) c.prog += c.speed * 0.1; return f.observe(G, 0.1).f; };
    p.pitState = "exit"; tick(); p.pitState = "none"; tick();
    if (doReset) f.reset();
    G.raceT = 0; a.prog = 1000; p.prog = 900;
    let rate = null;
    for (let i = 0; i < 600; i++) { const o = tick(); if (o.rateA != null) rate = o.rateA; }
    return rate;
  };
  assert.notEqual(rateAfter(true), null, "after reset() the new race reads a pace rate");
  assert.equal(rateAfter(false), null, "negative control: a stale pit exit does mute the rate");
});

test("the TV last lap follows the LEADER's laps: a retired player still hears it", () => {
  const r = race({ laps: 3, store: { commentary: "on" } });
  r.step(0.05, 100);
  r.G.player.retired = true;
  r.step(0.05, 2400);   // past the leader starting lap 3 (~107 s at 60 m/s)
  const comm = r.said.filter((s) => s.kind === "comm").map((s) => s.msg);
  assert.ok(comm.some((m) => /LAST LAP!|FINAL LAP\./.test(m)), `the leader's last lap is called: ${comm.join(" | ")}`);
});

test("a player racing on the lead lap hears the last lap once — the engineer's, not the commentator's too", () => {
  const r = race({ laps: 3, store: { commentary: "on" } });
  assert.equal(r.radio.callsLastLap(), false, "not live before the first tick");
  r.step(0.05, 2400);
  assert.equal(r.radio.callsLastLap(), true, "so game.js's plain FINAL LAP card stands down");
  const comm = r.said.filter((s) => s.kind === "comm").map((s) => s.msg);
  assert.ok(!comm.some((m) => /LAST LAP!|FINAL LAP\./.test(m)), `no TV last lap on the player's own lap: ${comm.join(" | ")}`);
  assert.ok(r.said.some((s) => s.kind !== "comm" && /LAST LAP|LAST ONE|ONE TO GO|ONE MORE|EVERYTHING YOU'VE GOT|HOLD .* OFF/.test(s.msg)),
    `the engineer calls it: ${r.said.map((s) => s.msg).join(" | ")}`);
  r.radio.setChat("off");
  assert.equal(r.radio.callsLastLap(), false, "chatter OFF: the FINAL LAP card is the only call, so it stays");
});

test("#11846 R1: a once line the banner prunes as stale is un-spent and said again, re-queued only once", () => {
  const r = race({ laps: 3 });
  const stills = new Map();
  const base = r.G.announce;
  r.G.announce = (msg, dur, kind, still) => { const ok = base(msg, dur, kind, still); if (ok) stills.set(msg, still); return ok; };
  r.step(0.05, 2400);
  const isLast = (m) => /LAST LAP|LAST ONE|ONE TO GO|ONE MORE|EVERYTHING YOU'VE GOT|HOLD .* OFF/.test(m);
  const first = r.said.filter((s) => s.kind !== "comm" && isLast(s.msg));
  assert.equal(first.length, 1, `the engineer's last lap: ${r.said.map((s) => s.msg).join(" | ")}`);
  const still = stills.get(first[0].msg);
  assert.equal(typeof still?.onDrop, "function", "the accepted line carries an onDrop");
  still.onDrop("stale");                            // the banner pruned it unread
  assert.ok(r.radio.debug().drops.some((d) => d.reason === "banner-stale"), "the drop is logged");
  r.step(0.05, 20);
  const again = r.said.filter((s) => s.kind !== "comm" && isLast(s.msg));
  assert.equal(again.length, 2, `the once line was lost for the race: ${r.said.map((s) => s.msg).join(" | ")}`);
  stills.get(again[1].msg).onDrop("stale");         // dropped a second time: no endless re-queue
  r.step(0.05, 20);
  assert.equal(r.said.filter((s) => s.kind !== "comm" && isLast(s.msg)).length, 2, "re-queued once only");
});

test('queued driving advice is discarded when a caution starts, the driver retires, or a pit stop begins', () => {
  for (const change of ['caution', 'retired', 'pit']) {
    const r = race();
    r.G._holdAnnounce = true;
    r.step(.1, 130);
    assert.ok(r.radio.debug().pending.eng.includes('attack'), 'attack waits behind the card');
    if (change === 'caution') r.G._caution = 2;
    if (change === 'retired') r.G.player.retired = true;
    if (change === 'pit') r.G.player.pitState = 'lane';
    r.step(.1);
    assert.ok(!r.radio.debug().pending.eng.includes('attack'), change + ' invalidates the advice');
  }
});

test('a queued low-battery warning is dropped after the battery recovers', () => {
  const r = race(); r.G._holdAnnounce = true; r.G.player.energy = .05;
  r.step(.1, 130);
  assert.ok(r.radio.debug().pending.eng.includes('batt'));
  r.G.player.energy = .6; r.step(.1);
  assert.ok(!r.radio.debug().pending.eng.includes('batt'));
});

test("#9438 a held tier-5 line logs announce-refused once, keeps retrying and is spoken when announce accepts", () => {
  const r = race({ store: { radioChat: "chatty" } });
  r.step(.1, 2);
  r.G._holdAnnounce = true;
  r.G._caution = 3;                      // SC: the tier-5 "flag" line, urgent, bypasses the gap gate
  r.step(.1, 50);                        // inside the line's 8 s ttl
  const rows = r.radio.debug().drops.filter((d) => d.reason === "announce-refused" && d.id === "flag" && d.ch === "eng");
  assert.equal(rows.length, 1, `one refusal row for the held line, got ${rows.length}`);
  assert.ok(r.radio.debug().pending.eng.includes("flag"), "the line stays queued for the retry");
  r.G._holdAnnounce = false;
  r.step(.1, 5);
  assert.ok(r.said.some((s) => s.kind === "warning"), "spoken once announce accepts: " + JSON.stringify(r.said));
  assert.ok(!r.radio.debug().pending.eng.includes("flag"), "spoken, no longer queued");
});

test('a flag accepted into the card queue retains a live validity check', () => {
  const r = race(), pending = [];
  r.G.announce = (msg, dur, kind, still) => { pending.push({ msg, still }); return true; };
  r.step(.1, 2);
  r.G._caution = 2; r.step(.1);
  const flag = pending.find(row => /VIRTUAL|VSC/.test(row.msg));
  assert.ok(flag); assert.equal(flag.still(), true);
  r.G._caution = 0; r.step(.1);
  assert.equal(flag.still(), false);
});

test("#16707 after a safety car the green call waits until the player crosses the line; after a VSC or a yellow it does not", () => {
  const RC = vm.runInContext("RaceControl", ctx), GREEN = RL.POOLS["eng.green"];
  const run = (level, { then = 0, back = false, chat = "chatty", ask = false } = {}) => {
    const r = race({ store: { radioChat: chat, battleEarcon: ask } });
    r.G.soundOn = true;
    r.G.netPlay = { active: () => false, ownsRaceControl: () => true, reportCaution() {} };
    r.G.store = { get: (k, d) => (k === "caution" ? true : d), set() {} };   // the radio kept its own store
    const rc = RC.create(r.G), calls = () => r.said.filter((s) => GREEN.includes(s.msg)).length;
    rc.reset();
    const fly = (v) => { rc.apply({ level: v }); r.G._caution = v; };
    const go = (n) => { for (let i = 0; i < n; i++) { RC.beginLineStep(r.cars); r.step(.1); } };
    go(2); fly(level); go(100); fly(0); go(2);
    const atOnce = calls();
    go(100);   // well past the line's own 6 s life, still short of the line
    const short = calls();
    if (ask) { const reply = r.radio.request(); rc.reset(); return { reply }; }
    if (then) { fly(then); go(5); if (back) { fly(0); go(5); } }
    for (let i = 0; i < 600 && r.G.player.lap < 2; i++) go(1);
    go(5);
    const out = { atOnce, short, over: calls() };
    rc.reset();
    return out;
  };
  assert.deepEqual(run(3), { atOnce: 0, short: 0, over: 1 }, "safety car: said once, over the line");
  assert.deepEqual(run(2), { atOnce: 1, short: 1, over: 1 }, "VSC: at once");
  assert.equal(run(1).short, 1, "local yellow: at once");
  assert.equal(run(3, { then: 2 }).over, 0, "a new flag before the line drops the call");
  assert.deepEqual(run(3, { then: 1, back: true, chat: "key" }), { atOnce: 0, short: 0, over: 1 }, "a yellow in between does not lose it, at any chat level");
  assert.match(run(3, { ask: true }).reply, /P3/, "a radio check is answered while the call waits, Battle tones on");
});

test("#16707 no attack call while the player is still held to the line; it comes once the line is behind", () => {
  const RC = vm.runInContext("RaceControl", ctx), r = race({ store: { radioChat: "chatty" } });
  r.G.netPlay = { active: () => false, ownsRaceControl: () => true, reportCaution() {} };
  const rc = RC.create(r.G), fly = (v) => { rc.apply({ level: v }); r.G._caution = v; };
  const go = (n) => { for (let i = 0; i < n; i++) { RC.beginLineStep(r.cars); r.step(.1); } };
  const attacks = () => r.radio.debug().log.filter((l) => l.id === "attack" || l.id === "closing").length;
  rc.reset(); go(2); fly(3); go(100); fly(0); go(150);   // 30 m, half a second, behind BBB throughout
  assert.ok(RC.lineHeld(r.G.player), "still short of the line");
  assert.equal(attacks(), 0, "no advice to pass where a pass costs a penalty");
  for (let i = 0; i < 600 && r.G.player.lap < 2; i++) go(1);
  go(150);
  assert.ok(attacks() > 0, "racing again over the line");
  rc.reset();
});

test('reset removes old facts and prevents a status reply from the previous session', () => {
  const r = race(); r.step(.1, 150);
  assert.ok(r.radio.debug().facts);
  r.radio.reset();
  assert.equal(r.radio.debug().facts, null);
  assert.equal(r.radio.request(), '');
  assert.equal(r.radio.debug().log.length, 0);
  r.step(.1); assert.ok(r.radio.debug().facts);
});

test('alongside traffic holds routine radio but a safety-car instruction still goes through', () => {
  let alongside = true;
  ctx.Spotter = { create: () => ({ update() {}, occupied: () => alongside, debug: () => ({}) }) };
  try {
    const r = race();
    r.step(.1, 140);
    assert.equal(r.radio.trafficBusy(), true);
    assert.equal(r.said.length, 0);
    r.G._caution = 3; r.step(.1);
    assert.ok(r.said.some(row => /SAFETY CAR/.test(row.msg)));
    alongside = false; r.G._caution = 0; r.step(.1);
    assert.equal(r.radio.trafficBusy(), false);
  } finally { delete ctx.Spotter; }
});

test('local yellow instructions use the protected race channel', () => {
  const r = race(); r.step(.1, 2); r.G._caution = 1; r.step(.1);
  const flag = r.said.find(row => /YELLOW/.test(row.msg));
  assert.ok(flag); assert.equal(flag.kind, 'warning');
});

test("the yellow call names the flagged sector, or no place when none is known (#14779)", () => {
  for (const sector of [0, 1, 2, -1]) {
    const r = race(); r.G._sector = sector; r.step(.1, 2); r.G._caution = 1; r.step(.1);
    const flag = r.said.find((row) => /YELLOW/.test(row.msg));
    assert.ok(flag, "sector " + sector);
    const own = new Set(RL.POOLS[sector >= 0 ? "eng.yellow" : "eng.yellowAny"].map((tpl) => RL.fill(tpl, { sector: sector + 1, pos: 3 })));
    assert.ok(own.has(flag.msg), `sector ${sector}: ${flag.msg}`);
  }
  const placed = [...RL.POOLS["eng.yellow"], ...RL.POOLS["eng.yellowAny"]].filter((tpl) => /NEXT|AHEAD/.test(tpl));
  assert.deepEqual(placed, [], "no line places the yellow relative to the car");
});

test("a yellow call still waiting says the sector flagged when it is spoken (#14779)", () => {
  const r = race(); r.step(.1, 2);
  r.G._holdAnnounce = true; r.G._sector = 0; r.G._caution = 1; r.step(.1, 3);
  r.G._sector = 2; r.G._holdAnnounce = false; r.step(.1, 30);
  const flags = r.said.filter((row) => /YELLOW/.test(row.msg));
  assert.equal(flags.length, 1, JSON.stringify(r.said));
  assert.equal(/SECTOR (\d)/.exec(flags[0].msg)[1], "3");
});

// ── REAL RACE WATCH (js/race/real-replay.js setWatching / replayEvent) ─────

function watch(opts = {}) {
  const r = race(Object.assign({ cam: 1 }, opts));   // a driving camera: WATCH talks anyway
  const hooks = { busy: false, nameOf: (c) => "REAL" + c.code, radioBusy: () => hooks.busy };
  r.radio.setWatching(hooks);
  return Object.assign(r, { hooks });
}
const comm = (r) => r.said.filter((s) => s.kind === "comm");

test("#5557: a paused replay holds the queued line; it is spoken on resume", () => {
  const r = watch();
  r.hooks.paused = () => r.hooks.held;
  r.step(0.05, 20);
  r.hooks.held = true;
  assert.equal(r.radio.replayEvent({ kind: "pass", pos: 3 }, r.cars[1], r.cars[0]), true);
  r.step(0.05, 80);
  assert.equal(comm(r).length, 0, "nothing is spoken over the frozen cars");
  r.hooks.held = false;
  r.step(0.05, 80);
  assert.equal(comm(r).filter((s) => /REALBBB/.test(s.msg)).length, 1);
});

test("a WATCH speaks the replay's highlights through the commentator, on any camera, by the REAL names", () => {
  const r = watch();
  r.step(0.05, 20);
  const [a, b] = r.cars;
  assert.equal(r.radio.replayEvent({ kind: "pass", pos: 3 }, b, a), true);
  r.step(0.05, 80);
  assert.ok(comm(r).some((s) => /REALBBB/.test(s.msg) && /REALAAA/.test(s.msg)), JSON.stringify(r.said));
  assert.equal(r.radio.debug().watch, true);
  for (const [h, re] of [[{ kind: "pit", pos: 2 }, /REALAAA/], [{ kind: "out", pos: 5 }, /REALAAA/],
    [{ kind: "fastest", pos: 1, dur: 92.44 }, /1:32\.4/], [{ kind: "sc", level: 3 }, /SAFETY CAR/]]) {
    const w = watch();
    w.step(0.05, 20);   // before the battle talk (SETTLE_S): the highlight is the first line
    if (h.kind === "sc") w.G._caution = h.level;
    assert.equal(w.radio.replayEvent(h, w.cars[0], null), true, h.kind);
    w.step(0.05, 20);
    const all = comm(w).map((s) => s.msg).join(" | ");
    assert.match(all, re, h.kind + ": " + all);
    assert.equal(w.said.filter((s) => s.kind !== "comm").length, 0, "no engineer in a replay: " + JSON.stringify(w.said));
  }
});

test("a WATCH that starts mid-race (or rewinds) never calls LIGHTS OUT, and says no engineer line", () => {
  const r = watch({ cam: 2 });
  r.step(0.05, 200);
  r.G.raceT = 1;   // a HIGHLIGHTS cut: the clock goes back
  r.step(0.05, 200);
  assert.equal(r.said.filter((s) => /LIGHTS OUT|AWAY/.test(s.msg)).length, 0, JSON.stringify(r.said));
  assert.equal(r.said.filter((s) => s.kind !== "comm").length, 0, JSON.stringify(r.said));
});

test("rewinding a WATCH releases future cooldowns and allows the replayed pass to be heard", () => {
  const r = watch();
  r.G.raceT = 100;
  r.step(0.05);
  const pass = () => r.radio.replayEvent({ kind: "pass", pos: 3 }, r.cars[1], r.cars[0]);
  pass(); r.step(0.05);
  assert.equal(comm(r).length, 1);
  r.G.raceT = 1;
  r.step(0.05);
  pass(); r.step(0.05);
  assert.equal(comm(r).length, 2, "the earlier timeline must not wait for race time 100 to catch up");
  assert.ok(comm(r)[1].t < 2);
  pass(); r.step(0.05);
  assert.equal(comm(r).length, 2, "ordinary repeated events still obey their cooldown after the cut");
});

test("an explicit WATCH timeline cut drops pending copy and can accept its new event before the next update", () => {
  const r = watch();
  r.step(0.05, 20);
  r.hooks.busy = true;
  r.radio.replayEvent({ kind: "pass", pos: 1 }, r.cars[1], r.cars[0]);
  r.step(0.05);
  assert.ok(r.radio.debug().pending.tv.includes("lead"));
  r.G.raceT += 1;   // a short forward seek still falls inside the old line's TTL
  r.radio.resetTimeline();
  assert.equal(r.radio.debug().pending.tv.length, 0);
  r.hooks.busy = false;
  assert.equal(r.radio.replayEvent({ kind: "out" }, r.cars[0]), true);
  r.step(0.05);
  assert.equal(comm(r).length, 1);
  assert.equal(r.radio.debug().log.at(-1).id, "retire", "only the destination event reaches the commentator");
});

test("a WATCH timeline cut halts the active voice and invalidates already accepted announcement cards", () => {
  const r = watch(), accepted = [];
  let halted = 0;
  r.G.radio = { halt() { halted++; } };
  r.G.announce = (msg, dur, kind, still) => { accepted.push({ msg, still }); return true; };
  r.step(0.05, 20);
  r.G._caution = 3;
  r.radio.replayEvent({ kind: "sc", level: 3 });
  r.step(0.05);
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].still(), true);
  r.G.raceT += 1;
  r.radio.resetTimeline();
  assert.equal(halted, 1, "playing and pending voice are stopped at the timeline boundary");
  assert.equal(accepted[0].still(), false, "the game card queue cannot start a stale transmission later");
  r.G._caution = 0;
  r.radio.replayEvent({ kind: "green" });
  r.step(0.05);
  assert.equal(accepted.length, 2);
  assert.equal(accepted[1].still(), true, "the destination timeline owns its new card");
  r.radio.setWatching(null);
  assert.equal(accepted[1].still(), false, "ending WATCH also invalidates delayed commentary");
});

test("RADIO CHECK stays silent during WATCH, including a real team radio clip", () => {
  const r = watch();
  r.step(0.05, 20);
  for (const busy of [false, true]) {
    r.hooks.busy = busy;
    assert.equal(r.radio.request(), "", "a replay has no driver asking an engineer for status");
  }
  assert.equal(r.said.length, 0);
  const live = race();
  live.step(0.05, 20);
  assert.ok(live.radio.request(), "the same explicit request still answers a driver");
});

test("a WATCH holds its commentary while a real team radio clip plays, and says it after", () => {
  const r = watch();
  r.step(0.05, 20);
  r.hooks.busy = true;
  r.radio.replayEvent({ kind: "pass", pos: 1 }, r.cars[1], r.cars[0]);
  r.step(0.05, 60);
  assert.equal(comm(r).length, 0, "talked over the team radio");
  r.hooks.busy = false;
  r.step(0.05, 60);
  assert.equal(comm(r).length, 1, JSON.stringify(r.said));
});

test("a WATCH has no spotter: no 'car left' round a puppet, and a live race still gets one", () => {
  // Its own realm with the REAL spotter: the shared one above has none, and
  // adding it there would put traffic holds under every other test.
  const sb = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite, Map, Set, String, RegExp,
    Float64Array, Int32Array });
  seedLog(sb);
  sb.window = sb;
  sb.CamModes = { CAM_MODES: [{ id: "chase" }] };
  for (const f of ["js/core/mat4.js", "js/physics/ai-pitwall.js", "js/race/sporting-regs.js", "js/audio/radio-voice.js", "js/race/radio-lines.js", "js/race/race-facts.js", "js/race/race-control.js", "js/race/spotter.js", "js/race/race-radio.js"]) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), sb, { filename: absSrc(f) });
  }
  const RRs = vm.runInContext("RaceRadio", sb);
  const run = (watching) => {
    const spoke = [];
    const pack = { ensure() {}, busy: () => false, plan: () => ({ secs: 0.5 }), stop() {},
      speak: (id, text, o) => { if (o && o.channel === "spotter") spoke.push(text); return true; } };
    // The followed car (G.player in a WATCH: RealReplay.setFollow) with a rival on its left.
    const me = car("PLY", 340, 60, { isPlayer: true, local: true, s: 340, x: 0 });
    const cars = [car("AAA", 1400, 60, { s: 1400, x: 0 }), car("BBB", 341, 60, { s: 341, x: -2.5 }), me];
    // Shipped spotter is OFF; the live-race control still needs a live call.
    const store = new Map([["spotter", true]]);
    const G = { state: "race", soundOn: true, raceT: 0, cars, player: me, track: { total: LAP }, lapsTarget: 20,
      timeTrial: false, practice: false, camMode: 0, hudPrefs: { hudProfile: "standard" }, LAT_MAX: 30, vTop: () => 80, raceRound: 0,
      announceBusy: false, cautionInfo: () => ({ level: 0 }), cautionLevel: () => 0,
      store: { get: (k, d) => (store.has(k) ? store.get(k) : d), set: (k, v) => store.set(k, v) },
      announce: () => true,
      radio: { pack, recordedPack: () => "george", volume: () => 1, busy: () => false } };
    const radio = RRs.create(G, { seed: 3 });
    if (watching) radio.setWatching({ nameOf: (c) => "REAL" + c.code, radioBusy: () => false });
    for (let i = 0; i < 60; i++) { G.raceT += 1 / 60; radio.update(1 / 60); }
    return { spoke, radio };
  };
  assert.deepEqual(run(false).spoke, ["Car left."], "control: the spotter calls a car alongside in a race");
  const w = run(true);
  assert.deepEqual(w.spoke, [], "a replay has no engineer, and the spotter is the engineer's voice");
  assert.equal(w.radio.trafficBusy(), false, "nor does a puppet's traffic hold the commentary");
});

test("trafficSide: the spotter's left/right occupancy reaches the HUD with the spoken spotter OFF and no pack", () => {
  // The visual spotter (js/ui/hud.js syncAlong) is the phone player's: the
  // voice spotter defaults OFF, needs sound and the recorded pack — none of
  // which may hide the edge glow. Real spotter, its own realm (see above).
  const sb = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite, Map, Set, String, RegExp,
    Float64Array, Int32Array });
  seedLog(sb);
  sb.window = sb;
  sb.CamModes = { CAM_MODES: [{ id: "chase" }] };
  for (const f of ["js/core/mat4.js", "js/physics/ai-pitwall.js", "js/race/sporting-regs.js", "js/audio/radio-voice.js", "js/race/radio-lines.js", "js/race/race-facts.js", "js/race/race-control.js", "js/race/spotter.js", "js/race/race-radio.js"]) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), sb, { filename: absSrc(f) });
  }
  const RRs = vm.runInContext("RaceRadio", sb), Sp = vm.runInContext("Spotter", sb);
  const me = car("PLY", 340, 60, { isPlayer: true, local: true, s: 340, x: 0 });
  const rival = car("BBB", 342, 60, { s: 342, x: -2 });
  const cars = [car("AAA", 1400, 60, { s: 1400, x: 0 }), rival, me];
  const G = { state: "race", soundOn: false, raceT: 0, cars, player: me, track: { total: LAP }, lapsTarget: 20,
    timeTrial: false, practice: false, camMode: 0, hudPrefs: { hudProfile: "standard" }, LAT_MAX: 30, vTop: () => 80, raceRound: 0,
    announceBusy: false, cautionInfo: () => ({ level: 0 }), cautionLevel: () => 0,
    store: { get: (k, d) => d, set() {} },          // nothing stored: the shipped default, spotter OFF
    announce: () => true, radio: { pack: null, volume: () => 1, busy: () => false } };
  // The module itself: Δs = 2 m, Δx = −2 m → LEFT (1), with the setting off.
  const sp = Sp.create(G);
  assert.equal(sp.update(1 / 60), "", "no call: the spoken spotter is off");
  assert.equal(sp.side(), 1, "…but the occupancy is measured: a car on the left");
  // Through the radio, the accessor the HUD reads.
  const radio = RRs.create(G, { seed: 3 });
  assert.equal(radio.spotter(), false, "precondition: the spotter setting is OFF");
  const side = () => { G.raceT += 1 / 60; radio.update(1 / 60); return radio.trafficSide(); };
  assert.equal(side(), 1, "left");
  rival.x = 2;
  assert.equal(side(), 2, "right");
  cars.push(car("CCC", 338, 60, { s: 338, x: -2.5 }));
  assert.equal(side(), 3, "both sides: three wide");
  rival.s = 400; cars.pop();
  assert.equal(side(), 0, "clear");
  rival.s = 342;
  assert.equal(side(), 2);
  G.paused = true;
  assert.equal(side(), 0, "paused: no live race, no glow");
  G.paused = false;
  radio.setWatching({ nameOf: (c) => c.code, radioBusy: () => false });
  assert.equal(side(), 0, "a WATCH has nobody to spot for");
});

test("replayEvent outside a WATCH, with commentary OFF, or after the WATCH ends is a no-op", () => {
  const r = race({ cam: 2 });
  r.step(0.05, 20);
  assert.equal(r.radio.replayEvent({ kind: "out", pos: 3 }, r.cars[0], null), false);
  const off = watch({ store: { commentary: "off" } });
  off.step(0.05, 20);
  assert.equal(off.radio.commentates(), false);
  assert.equal(off.radio.replayEvent({ kind: "out", pos: 3 }, off.cars[0], null), false);
  const w = watch();
  w.step(0.05, 20);
  w.radio.setWatching(null);
  assert.equal(w.radio.replayEvent({ kind: "out", pos: 3 }, w.cars[0], null), false);
  assert.equal(w.radio.debug().watch, false);
});

// observe() runs every physics step; it now reuses its answer (`f`, the `ev`
// array, the wrapper) instead of minting them per step. The contract race-radio
// relies on: read `f` and walk `ev` before the next observe — `f` is always the
// LATEST facts (so radio's `last` snapshot is still current), and `ev` holds only
// this tick's events.
test("observe reuses one answer: f is the latest facts, ev only this tick's events", () => {
  const facts = RF.create();
  const a = car("AAA", 1000, 60, { lastLap: 0 }), p = car("PLY", 900, 60, { isPlayer: true });
  const G = { state: "race", raceT: 0, cars: [a, p], player: p, track: { total: LAP }, cautionLevel: () => 0 };
  G.raceT = 0.1; const o1 = facts.observe(G, 0.1);
  const f1 = o1.f;
  assert.ok(f1 && o1.ev.some((e) => e.type === "start"), "the start fires once");
  a.lastLap = 88.5;
  G.raceT = 0.2; const o2 = facts.observe(G, 0.1);
  assert.equal(o2, o1); assert.equal(o2.f, f1, "the same facts object, updated");
  assert.equal(f1.t, 0.2);
  assert.ok(!o2.ev.some((e) => e.type === "start"), "last tick's events are gone");
  assert.ok(o2.ev.some((e) => e.type === "lap"), "this tick's are there");
  assert.deepEqual({ ...f1.fastest }, { car: a, time: 88.5 });
  const none = facts.observe({ cars: G.cars, track: G.track }, 0.1);   // no player: no facts
  assert.equal(none.f, null); assert.equal(none.ev.length, 0);
});

// THE FIELD IS RANKED AT 10 Hz, not every physics step (hunt3 5-F3): the sort,
// the pair walk and the battles ran 60 times a second for a radio that speaks
// every few seconds. A quiet second of 60 steps sorts at most ceil(60/6) times.
test("observe ranks the field at 10 Hz, not every physics step", () => {
  const rctx = vm.createContext({});
  vm.runInContext(readFileSync(join(ROOT, "js/race/sporting-regs.js"), "utf8"), rctx, { filename: absSrc("js/race/sporting-regs.js") });   // SportingRegs.inPits (#7930 m9)
  vm.runInContext(readFileSync(join(ROOT, "js/race/race-facts.js"), "utf8"), rctx, { filename: absSrc("js/race/race-facts.js") });
  const facts = vm.runInContext("RaceFacts", rctx).create();
  const cars = [];
  for (let i = 0; i < 22; i++) cars.push(car("C" + i, 4000 - i * 150, 70, i === 10 ? { isPlayer: true } : {}));
  const G = { state: "race", raceT: 5, cars, player: cars[10], track: { total: LAP }, cautionLevel: () => 0 };
  // rank() reads every car's `retired` once per pass; the timing loop reads it twice per step.
  const sorts = { n: 0 }; let reads = 0;
  Object.defineProperty(cars[21], "retired", { get() { reads++; return false; } });
  facts.observe(G, 1 / 60);   // first sight (and the start) rank at once
  reads = 0;
  for (let i = 0; i < 60; i++) {
    G.raceT += 1 / 60;
    for (const c of cars) c.prog += c.speed / 60;
    const { f } = facts.observe(G, 1 / 60);
    assert.equal(f.t, G.raceT, "f is returned every step, its clock current");
  }
  sorts.n = reads - 120;
  assert.ok(sorts.n > 0 && sorts.n <= Math.ceil(60 / 6), `ranked ${sorts.n} times in 60 steps`);
});

 test("WATCH rewind rebases cooldowns so later distinct commentary can speak", () => {
  const r = watch(); r.G.raceT = 600; r.step(.05);
  r.radio.replayEvent({ kind: "fastest", dur: 92 }, r.cars[0]); r.step(.05, 100);
  const before = comm(r).length;
  assert.ok(before > 0);
  r.G.raceT = 60; r.step(.05); r.step(.05, 900);
  r.radio.replayEvent({ kind: "fastest", dur: 91 }, r.cars[1]); r.step(.05, 200);
  assert.ok(comm(r).slice(before).some(s => /1:31/.test(s.msg)), JSON.stringify(r.said));
});

test("current caution invalidates delayed TV and replay flags through the real announce queue", () => {
  const r = watch(); r.step(0.1);
  r.hooks.busy = true;
  r.G._caution = 3; r.step(0.1);
  r.G._caution = 0; r.step(0.1);
  r.G._caution = 1; r.step(0.1);
  r.hooks.busy = false; r.step(0.1);
  assert.equal(comm(r).length, 0, "green copy expires when local yellow replaces green");

  // The real banner accepts a line now but checks still() at display time.
  const shown = [];
  const announceText = {};
  Object.defineProperty(announceText, "textContent", { set(v) { shown.push(v); }, get() { return shown.at(-1) || ""; } });
  const ac = vm.createContext({
    performance: { now: () => 0 },
    RadioVoice: { SPEAKERS: { race: "radio", warning: "control" } },
    GameAudio: { radioLeadS: () => 0, radioSting() {} },
  });
  vm.runInContext(readFileSync(new URL("../../js/race/announce-banner.js", import.meta.url), "utf8"), ac);
  const banner = vm.runInContext("AnnounceBanner", ac).create({
    els: () => ({ announceText, announceWho: { textContent: "" }, announceNum: { textContent: "" }, announce: { className: "", hidden: true, dataset: {} }, announceLive: { textContent: "" } }),
    player: () => ({ name: "A Driver", num: 1 }), state: () => "race", hudProfile: () => "standard",
    camMode: () => 0, camModes: () => [{ id: "chase" }], radioVoice: () => ({ say() {} }), history: () => null,
  });
  const w = watch(); w.step(0.1);
  let queued = 0;
  w.G.announce = (...args) => { const ok = banner.announce(...args); if (ok) queued++; return ok; };
  banner.announce("BLOCK", 5, "race");
  queued = 0;
  w.G._caution = 3;
  w.radio.replayEvent({ kind: "sc", level: 3 }); w.step(0.1);
  assert.equal(queued, 1, "SC card accepted downstream");
  w.G._caution = 0;
  w.radio.replayEvent({ kind: "green" }); w.step(0.1);
  for (let i = 0; i < 120; i++) banner.tick(0.1);
  assert.equal(shown.length, 2);
  assert.match(shown[1], /GREEN/);
  assert.ok(!shown.some((msg) => /SAFETY CAR/.test(msg)), "accepted SC is stale by display time");
  for (const level of [2, 3, 4, 0]) {
    w.G._caution = level;
    w.radio.replayEvent(level ? { kind: "sc", level } : { kind: "green" }); w.step(0.1);
    for (let i = 0; i < 60; i++) banner.tick(0.1);
  }
  assert.equal(shown.length, 6, "valid VSC, SC, red and green each play once");
});

test("last-lap urgent retries refresh the battle and retain one final-lap reminder", () => {
  for (const scenario of ["lead", "ahead", "defend", "calm"]) {
    const r = race({ laps: 3, store: { radioChat: "key", commentary: "off" } });
    r.step(0.1, 100);
    let blocked = true; const attempts = [];
    r.G.announce = (msg, dur, kind) => { attempts.push({ msg, kind, accepted: !blocked }); return !blocked; };
    r.G.player.lap = 3; r.step(0.1);
    assert.match(attempts.at(-1).msg, /BBB/, "first offer attacks original rival");
    const [a, b, p] = r.cars;
    if (scenario === "lead") p.prog = a.prog + 30;
    else if (scenario === "ahead") b.prog = a.prog + 30;
    else if (scenario === "defend") { p.prog = b.prog + 12; a.prog = p.prog + 240; }
    else { a.prog = p.prog + 240; b.prog = p.prog + 180; }
    // Let both cars cross fresh timing lines after the changed order: gaps
    // are measured checkpoint times, so the previous gap can persist briefly.
    if (scenario === "defend" || scenario === "calm") r.step(0.1, 50);
    blocked = false; r.step(0.1, 3);   // a refused card retries every 0.25 s, not every tick (#11721)
    const accepted = attempts.filter((x) => x.accepted && x.kind === "race");
    assert.equal(accepted.length, 1);
    const msg = accepted[0].msg;
    if (scenario === "lead") assert.match(msg, /LEADING|WIN/);
    else if (scenario === "ahead") { assert.match(msg, /AAA/); assert.doesNotMatch(msg, /BBB/); }
    else if (scenario === "defend") assert.match(msg, /BBB.*(OFF|BACK|BEHIND)|HOLD BBB/);
    else assert.match(msg, /LAST LAP|ONE TO GO/);
    r.step(0.1, 20);
    assert.equal(attempts.filter((x) => x.accepted && x.kind === "race").length, 1, "last-lap reminder remains once-only");
  }
});

test("accepted live race cards cannot survive a new field or a radio reset", () => {
  for (const boundary of ["field", "reset"]) {
    const r = race(), accepted = [];
    r.G.announce = (msg, dur, kind, still) => { accepted.push({ msg, kind, still }); return true; };
    r.step(.05);
    r.G._caution = 3;
    r.step(.05);
    const card = accepted.find((c) => /SAFETY CAR/.test(c.msg));
    assert.ok(card, "urgent live safety car card was accepted");
    assert.equal(card.still(), true, "same race and caution remain valid");
    r.G.paused = true;
    assert.equal(card.still(), true, "a pause preserves this race's news");
    r.G.paused = false;
    if (boundary === "field") {
      r.G.cars = r.cars.map((c) => ({ ...c }));
      r.G.player = r.G.cars.find((c) => c.isPlayer);
      assert.equal(card.still(), false, "field replacement invalidates before the next radio tick");
      r.step(.05);
    } else {
      r.radio.reset();
      r.step(.05);
    }
    assert.equal(card.still(), false, "a matching caution in a new race cannot revive old copy");
  }
});

test("commentary OFF permanently discards accepted WATCH copy without suppressing new news", () => {
  const r = watch(), accepted = [];
  r.G.announce = (msg, dur, kind, still) => { accepted.push({ msg, still }); return true; };
  r.step(.05);
  r.G._caution = 3;
  r.radio.replayEvent({ kind: "sc", level: 3 });
  r.step(.05);
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].still(), true);
  r.radio.setComm("off");
  assert.equal(accepted[0].still(), false, "OFF applies to accepted cards waiting behind other news");
  r.radio.setComm("on");
  assert.equal(accepted[0].still(), false, "re-enabling must not resurrect discarded copy");
  r.G._caution = 0;
  r.radio.replayEvent({ kind: "green" });
  r.step(.05);
  assert.equal(accepted.length, 2);
  assert.equal(accepted[1].still(), true, "new commentary remains available");
});

// ── saturated announce (coach + TV + engineer share one card) ───────────────

function raceSaturated(opts = {}) {
  // The REAL AnnounceBanner queue (ANN_PRI, ANN_QUEUE_MAX, floor, drain): a priority-table or
  // queue-depth change in announce-banner.js changes what this saturated race sees (RC2-04).
  const r = race(opts);
  const G = r.G;
  let nowMs = 0;
  const bctx = vm.createContext({
    performance: { now: () => nowMs },
    RadioVoice: RV,
    GameAudio: { radioLeadS: () => 0, radioSting() {} },
  });
  vm.runInContext(readFileSync(join(ROOT, "js/race/announce-banner.js"), "utf8"), bctx, { filename: absSrc("js/race/announce-banner.js") });
  const els = { announceText: { textContent: "" }, announceWho: { textContent: "" }, announceNum: { textContent: "" },
    announce: { className: "", hidden: true, dataset: {} }, announceLive: { textContent: "" } };
  const banner = vm.runInContext("AnnounceBanner", bctx).create({
    els: () => els, player: () => G.player, state: () => "race", hudProfile: () => "standard",
    camMode: () => 0, camModes: () => [{ id: "chase" }], history: () => null,
    radioVoice: () => ({ say: (msg, life, kind) => r.said.push({ t: +G.raceT.toFixed(2), msg, kind }) }),
  });
  G.announce = (msg, dur, kind, still) => banner.announce(msg, dur, kind, still);
  Object.defineProperty(G, "announceBusy", { configurable: true, enumerable: true, get: () => banner.t > 0 });
  const base = r.step;
  r.step = (dt, n = 1) => { for (let i = 0; i < n; i++) { base(dt); nowMs += dt * 1000; banner.tick(dt); } };
  return r;
}

test("the real announce queue plays a burst in priority order, penalty-hit over penalty-warn over warning, capped at QMAX", () => {
  const r = raceSaturated();
  r.G.announce("FIRST", 3, "race");            // on screen, inside its floor
  assert.equal(r.said.length, 1);
  r.G.announce("comm line", 3, "comm");
  r.G.announce("warn line", 3, "warning");
  r.G.announce("hit line", 3, "penalty-hit");
  r.G.announce("pw line", 3, "penalty-warn");
  r.step(0.1, 400);
  const order = r.said.map((s) => s.msg);
  assert.deepEqual(order.slice(0, 3), ["FIRST", "hit line", "pw line"], JSON.stringify(order));
  assert.ok(!order.includes("comm line"), "the weakest card was shed once the deeper queue filled");
});

test("an accepted card is never taken back: announce() true means the card plays (no pop of a queued line)", () => {
  // The comment promised "a slot once given is NEVER taken back" while the code raised the cap to 5
  // and popped cards that had already returned true — their callers spent cooldowns for words
  // nobody heard. A full queue now refuses the newcomer instead; the caller offers it again.
  const r = raceSaturated();
  r.G.announce("FIRST", 3, "race");                      // on screen, inside its floor
  const accepted = [];
  const offer = (msg, kind) => { if (r.G.announce(msg, 3, kind) === true) accepted.push(msg); };
  offer("warn A", "warning");                            // warnings always play (never stale-dropped)
  offer("warn B", "warning");                            // the two base slots
  offer("box 1", "box");                                 // outranks the tail: queues deeper
  offer("box 2", "box");
  offer("box 3", "box");                                 // five waiting: the queue is full
  offer("hit 1", "penalty-hit");                         // used to pop "warn B" (already told true)
  r.step(0.1, 400);
  const said = r.said.map((x) => x.msg);
  assert.deepEqual(accepted, ["warn A", "warn B", "box 1", "box 2", "box 3"], "the newcomer to a full queue is refused, not swapped in");
  assert.deepEqual(accepted.filter((m) => !said.includes(m)), [], `every accepted card was played (${JSON.stringify(said)})`);
});

function loadEngineer() {
  const ectx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite });
  seedLog(ectx);
  ectx.window = ectx;
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js",
    "js/car/parts.js", "js/physics/tyre-model.js", "js/physics/ai-pitwall.js", "js/race/race-control.js", "js/ui/hud-strategy.js", "js/race/engineer.js"]) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ectx, { filename: absSrc(f) });
  }
  return vm.runInContext("RaceEngineer", ectx);
}

test("engineer lines and a BOX call survive a saturated announce queue; announce-refused stays bounded", () => {
  const r = raceSaturated({ laps: 8, store: { radioChat: "chatty", commentary: "on" } });
  const RE = loadEngineer();
  const tctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite });
  seedLog(tctx);
  tctx.window = tctx;
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/car/parts.js", "js/physics/tyre-model.js"]) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), tctx, { filename: absSrc(f) });
  }
  const TyreModel = vm.runInContext("TyreModel", tctx);
  const tm = TyreModel.create({
    lapsTarget: 8, track: { total: LAP, def: {} }, LAT_REF: 22,
    aTop: () => 7, vTop: () => 60, raceWeather: "dry",
  });
  tm.setLevel("real");
  r.G.tyres = tm;
  r.G.pits = {
    estimate: () => ({ lossS: 22, gapS: 2, marginS: -20, caution: false }),
    lastCue: () => null,
    nextCode: () => "H",
  };
  r.G.lapsTarget = 8;
  const eng = RE.create(r.G);
  const c = r.G.player;
  Object.assign(c, { human: true, local: true, consistency: 0.75, accSm: 0, lastLap: 90, pitStops: 0,
    pitPlan: { stops: 1, seq: ["medium", "hard"], stints: [5, 3], lapsAt: [5] } });
  tm.fit(c, { id: "t", code: "M", life: 0.88, off: 0, tread: 0, colour: [1, 1, 1] });
  c.lap = 5;
  c.tyreTs = TyreModel.optTemp(0.88);
  c.tyreTb = TyreModel.optTemp(0.88);
  c.tyreWear = 0.55;
  c.tyreWearF = 0.55;
  c.tyreWearR = 0.55;

  for (let i = 0; i < 350; i++) {
    r.G.announce("ACTIVE AERO — Z — you can open it now", 3, "coach");
    if (i % 4 === 0) r.G.announce("COMMENTARY FILLER " + i, 3, "comm");
    r.step(0.1);
    eng.update(c, 0.1);
  }
  const engLog = r.radio.debug().log.filter((l) => l.ch === "eng");
  const refused = r.radio.debug().dropCounts["announce-refused"] || 0;
  assert.ok(engLog.length >= 1, `expected engineer race-radio lines, got ${engLog.length}: ${JSON.stringify(engLog)}`);
  assert.ok(refused < 80, `announce-refused should retry, not storm-drop (${refused})`);
  eng.update(c, RE.QUIET_S + 1);
  c._eng.said = {};
  c._eng.t = 0;
  assert.equal(eng.senseOf(c).lapsToStop, 0, "stop lap armed for BOX BOX BOX");
  const box = eng.update(c, 1);
  assert.match(box, /BOX BOX BOX/, `pit call on the stop lap: ${box}`);
  assert.ok(r.said.some((s) => s.kind === "box" && /BOX/.test(s.msg)), `box priority reached the card: ${JSON.stringify(r.said.filter((s) => s.kind === "box"))}`);
});

test("engineer OFF permanently invalidates accepted last-lap copy, including OFF then ON", () => {
  const r = race(), accepted = [];
  r.G.announce = (msg, dur, kind, still) => { accepted.push({ msg, kind, still }); return true; };
  r.step(.1);
  r.G.player.prog = 19 * LAP + 340; r.G.player.lap = 20; r.step(.1);
  const card = accepted.find(c => c.kind === "race");
  assert.ok(card && /LAST|ONE TO GO|ONE MORE|EVERYTHING|HOLD/.test(card.msg), "last-lap call was accepted");
  assert.equal(card.still(), true);
  assert.equal(r.radio.setChat("off"), "off");
  assert.equal(r.store.get("radioChat"), "off");
  assert.equal(card.still(), false, "accepted copy waiting in the card queue obeys OFF immediately");
  r.radio.setChat("normal");
  assert.equal(card.still(), false, "re-enabling must not resurrect discarded engineer copy");
  r.G._caution = 3; r.step(.1);
  const fresh = accepted.find(c => /SAFETY CAR/.test(c.msg));
  assert.ok(fresh); assert.equal(fresh.still(), true, "new engineer news remains available");
});

test("engineer OFF clears refused pending urgent copy before chatter is re-enabled", () => {
  const r = race(), accepted = [];
  r.G.announce = (msg, dur, kind) => { if (kind === "race") return false; accepted.push(msg); return true; };
  r.step(.1); r.G.player.prog = 19 * LAP + 340; r.G.player.lap = 20; r.step(.1);
  assert.ok(r.radio.debug().pending.eng.includes("last"), "refused urgent last lap remains pending");
  r.radio.setChat("off");
  assert.equal(r.radio.debug().pending.eng.length, 0, "OFF discards internal engineer queue");
  r.radio.setChat("normal");
  r.G.announce = msg => { accepted.push(msg); return true; }; r.step(.1, 5);
  assert.ok(!accepted.some(msg => /LAST LAP|ONE TO GO|ONE MORE|LAST ONE/.test(msg)), "old last-lap offer stays discarded");
});

test("engineer chatter changes preserve accepted WATCH commentary and valid non-OFF modes", () => {
  const w = watch(), accepted = [];
  w.G.announce = (msg, dur, kind, still) => { accepted.push({ msg, still }); return true; };
  w.G._caution = 3; w.step(.1); w.radio.replayEvent({ kind: "sc", level: 3 }); w.step(.1);
  const tv = accepted[0]; assert.ok(tv); assert.equal(tv.still(), true);
  w.radio.setChat("off"); w.radio.setChat("chatty");
  assert.equal(tv.still(), true, "TV and race-control commentary retain their own setting/generation");
  const r = race(), cards = [];
  r.G.announce = (msg, dur, kind, still) => { cards.push({ msg, still }); return true; };
  r.step(.1); r.G._caution = 3; r.step(.1);
  const engineer = cards.find(c => /SAFETY CAR/.test(c.msg)); assert.ok(engineer);
  r.radio.setChat("chatty"); assert.equal(engineer.still(), true);
  assert.equal(r.radio.setChat("bogus"), "chatty"); assert.equal(engineer.still(), true);
});

// ── localisation (#1606): pools in locales/, per-locale card fit, language never in the seed ──

import { existsSync } from "node:fs";
const readJson = (rel) => JSON.parse(readFileSync(join(ROOT, rel), "utf8"));
// TTS runs slower in some languages: a locale's text may take this many times English's estimate before
// the card refuses it. A locale not listed gets the default. (Owner may tune; en is the baseline.)
const LOCALE_BUDGET = { en: 1, es: 1.25, pt: 1.25, it: 1.2, de: 1.3, fr: 1.2, nl: 1.2, ja: 1 };
const DEFAULT_BUDGET = 1.3;

test("locales/en.json radio.* is the phrasebook, byte for byte", () => {
  const en = readJson("locales/en.json");
  for (const [k, pool] of Object.entries(RL.POOLS)) assert.deepEqual(en["radio." + k], [...pool], k);
  for (const [k, w] of Object.entries(RL.WHY)) assert.equal(en["radio.why." + k], w, k);
  assert.equal(Object.keys(en).filter((k) => k.startsWith("radio.") && !k.startsWith("radio.why.")).length, Object.keys(RL.POOLS).length);
});

test("every locale's radio pool fits its card inside that language's budget", () => {
  const manifest = readJson("locales/manifest.json");
  const refused = [];
  let n = 0;
  for (const lang of Object.keys(manifest)) {
    const table = readJson(`locales/${lang}.json`);
    const factor = LOCALE_BUDGET[lang.slice(0, 2)] || DEFAULT_BUDGET;
    for (const [fullKey, pool] of Object.entries(table)) {
      if (!fullKey.startsWith("radio.") || fullKey.startsWith("radio.why.") || !Array.isArray(pool)) continue;
      const key = fullKey.slice(6);
      const tv = key.startsWith("tv.");
      for (const tpl of pool) {
        const msg = RL.fill(tpl, LONG);
        assert.ok(msg, `${lang} ${key}: "${tpl}" has a slot this test does not fill`);
        const kind = tv ? "comm" : "info";
        const life = Math.max(RV.ANN_CARD_MIN_S, RR.durFor(msg, kind) + RV.ANN_CARD_PAD_S);
        const p = RV.plan({ msg, life: life / factor, kind, lead: tv ? 0 : RV.RADIO_LEAD_S,
          enabled: true, soundOn: true, api: true, state: "race" });
        n++;
        if (!p.speak) refused.push(`${lang} ${key}: "${msg}" (${p.reason})`);
      }
    }
  }
  assert.ok(n > 100, `expected the English phrasebook at least, spoke ${n}`);
  assert.deepEqual(refused, []);
});

test("a locale pool replaces English by key, and the replay stream does not depend on the language", () => {
  vm.runInContext(readFileSync(join(ROOT, "js/core/i18n.js"), "utf8"), ctx, { filename: absSrc("js/core/i18n.js") });
  const I18n = vm.runInContext("I18n", ctx);
  const draw = (seed) => {
    const d = RL.create(seed);
    const out = [];
    for (let i = 0; i < 40; i++) out.push(d.pick("eng.gain", { pos: 3, passed: "X" }));
    return out;
  };
  const EN = RL.POOLS["eng.gain"];
  const idxOf = (lines, pool) => lines.map((l) => pool.findIndex((t) => RL.fill(t, { pos: 3, passed: "X" }) === l));
  I18n._installCatalog("en", {});
  const english = draw(4242);
  assert.deepEqual(english.slice(0, 3), idxOf(english.slice(0, 3), EN).map((i) => RL.fill(EN[i], { pos: 3, passed: "X" })));
  // Same number of variants, other words: the SAME variant indices come out for the same seed.
  const xx = EN.map((t, i) => `XX${i} P{pos} {passed}`);
  I18n._installCatalog("xx", { "radio.eng.gain": xx });
  const other = draw(4242);
  assert.deepEqual(idxOf(other, xx), idxOf(english, EN), "the language must not enter the replay stream");
  assert.ok(other[0].startsWith("XX"), "the locale pool is used");
  // A key the locale lacks falls back to English.
  assert.ok(RL.create(1).pick("eng.lead", {}).length > 0);
  I18n._installCatalog("xx", { "radio.why.engine": "MOTORSCHADEN" });
  assert.equal(RL.why("engine"), "MOTORSCHADEN");
  assert.equal(RL.why("gearbox"), RL.WHY.gearbox);
  I18n._resetForTest();
});

test("the radio seed is built from the race seed and round only — no language", () => {
  for (const f of ["js/race/race-radio.js", "js/race/radio-lines.js"]) {
    const src = readFileSync(join(ROOT, f), "utf8");
    for (const m of src.matchAll(/RadioLines\.create\([^\n]*|function create\(seed[^\n]*|const rand = rng\([^\n]*/g)) {
      assert.ok(!/I18n|lang/i.test(m[0]), `${f}: "${m[0]}" must not read the language`);
    }
  }
});

test("quiet cockpit ticks check the commentary camera only when rules are due or an event arrives", () => {
  const { G, radio, step, said } = race({ cam: 1 });
  let cameraReads = 0;
  Object.defineProperty(G, "camMode", { get() { cameraReads++; return 1; } });
  step(1 / 64, 63);
  assert.equal(cameraReads, 2, "the two half-second evaluations");
  assert.ok(radio.request(), "fresh facts still answer an on-demand check");
  G._caution = 3;
  step(1 / 64);
  assert.ok(said.some(line => line.kind === "warning"));
});

test("#11262 C3: a refused status check burns no phrase variant; an accepted one still counts as heard", () => {
  const cars = [car("AAA", 400, 60), car("PLY", 370, 60, { isPlayer: true, local: true }), car("CCC", 340, 60)];
  const r = race({ cars });
  r.step(.1, 150);
  const offered = [];
  r.G.announce = (msg) => { offered.push(msg); return false; };
  for (let i = 0; i < 20; i++) assert.equal(r.radio.request(), "", "a refused card answers nothing");
  assert.equal(offered.length, 20);
  assert.ok(offered.every((m) => / BEHIND| BACK/.test(m)), "the pooled two-gap reply: " + offered[0]);
  // Unremembered, the pool may offer the same variant again; remembered, it never could back to back.
  assert.ok(offered.some((m, i) => i > 0 && m === offered[i - 1]),
    "a refused reply was remembered: no variant ever repeated across " + offered.length + " refusals");
  const heard = [];
  r.G.announce = (msg) => { heard.push(msg); return true; };
  for (let i = 0; i < 20; i++) assert.ok(r.radio.request());
  for (let i = 1; i < heard.length; i++) assert.notEqual(heard[i], heard[i - 1], "a shown reply is committed as heard");
});

test("#11721 R1: a refused engineer card retries at a measured pace, not every tick, and plays once announce accepts", (t) => {
  let picks = 0;
  const real = ctx.RadioLines;
  // The radio re-creates its phrasebook when the race starts, so the counting stub stays until the test ends.
  ctx.RadioLines = Object.assign({}, real, { create: (...a) => {
    const d = real.create(...a);
    return Object.assign({}, d, { pick: (...p) => { picks++; return d.pick(...p); } });
  } });
  t.after(() => { ctx.RadioLines = real; });
  const r = race({ store: { radioChat: "chatty" } });
  r.step(.1, 2);
  r.G._holdAnnounce = true;
  r.G._caution = 3;                      // SC: the tier-5 "flag" line, kept queued while refused
  picks = 0;
  r.step(.1, 20);                        // 2 s of refusals, inside the line's 8 s ttl
  assert.ok(picks >= 2 && picks <= 9, `a refused card re-picks ~4/s, not every tick: ${picks} picks in 2 s`);
  assert.ok(r.radio.debug().pending.eng.includes("flag"), "the line stays queued for the retry");
  r.G._holdAnnounce = false;
  r.step(.1, 5);
  assert.equal(r.said.filter((s) => s.kind === "warning").length, 1, "spoken once: " + JSON.stringify(r.said));
});

test("#11721 R2a: a re-pass the chat level refuses keeps the earlier swap in memory", () => {
  const cars = [car("AAA", 400, 60), car("PLY", 370, 60, { isPlayer: true, local: true }), car("CCC", 340, 60), car("DDD", 330, 60)];
  const r = race({ cars, store: { radioChat: "chatty" } });
  const [, ply, ccc, ddd] = cars;
  r.step(.1, 150);
  ccc.prog = ply.prog + 5; r.step(.1, 120);             // CCC passes the player: remembered, and told P3
  r.radio.setChat("off");
  ply.prog = ccc.prog + 5; r.step(.1, 40);              // re-passed with the radio OFF: offer refused, nothing forgotten
  r.radio.setChat("chatty");
  ccc.prog = ply.prog + 8; ddd.prog = ply.prog + 4; r.step(.1, 40);   // both by in one go: only DDD (just ahead) is "by"
  r.step(.1, 100);                                      // let the "lost" call air
  ply.prog = ddd.prog + 2; r.step(.1, 120);             // the player takes DDD back …
  ply.prog = ccc.prog + 2; r.step(.1, 120);             // … then CCC, never "by" since the refused re-pass
  const pos = r.radio.debug().log.filter((l) => l.id === "pos").map((l) => l.text);
  assert.ok(pos.length >= 3, "the loss and both re-passes are called: " + JSON.stringify(pos));
  const last = pos[pos.length - 1] || "";
  assert.ok(RL.POOLS["eng.repass"].some((tpl) => RL.fill(tpl, { passed: "CCC", pos: 2 }) === last),
    "a genuine re-pass of CCC reads as a re-pass: " + JSON.stringify(pos));
});

test("#11721 R2b: TV \"returns the favour\" only for a recent reverse pass", () => {
  for (const [gap, want] of [[20, "tv.repass"], [200, "tv.pass"]]) {
    // P2/P3: a P1 swap is a lead-change call, not a pass call.
    const cars = [car("LDR", 700, 60), car("AAA", 400, 60), car("BBB", 390, 60), car("PLY", 200, 60, { isPlayer: true, local: true })];
    const r = race({ cars, cam: 2 });
    const [, aaa, bbb] = cars;
    r.step(.1, 150);
    bbb.prog = aaa.prog + 3; r.step(.1, gap * 10);     // BBB takes P2 …
    aaa.prog = bbb.prog + 3; r.step(.1, 60);            // … AAA takes it back, `gap` s later
    const said = r.radio.debug().log.filter((l) => l.ch === "tv").map((l) => l.text);
    const lastLead = said.filter((x) => /AAA/.test(x)).pop() || "";
    const repass = RL.POOLS["tv.repass"].some((tpl) => RL.fill(tpl, { a: "AAA", b: "BBB", pos: 2 }) === lastLead);
    assert.equal(repass, want === "tv.repass", `gap ${gap}: ${JSON.stringify(said)}`);
  }
});

test("all TV mix cameras allow TV commentary, but queued copy stays out of the cockpit", () => {
  const { ctx, RR } = load();
  for (const id of ["trackside", "rival", "pitwall", "drone", "tv"]) {
    ctx.CamModes.CAM_MODES[2] = { id };
    const { G } = race({ cam: 2 });
    const radio = RR.create(G), cards = [];
    G.announce = (msg, dur, kind, still) => { cards.push({ kind, still }); return true; };
    G.raceT = .1; radio.update(.1);
    const card = cards.find(c => c.kind === "comm");
    assert.ok(card?.still(), id);
    G.camMode = 1;
    assert.equal(card.still(), false);
  }
});

test("Key drops Normal attack advice both before and after banner acceptance", () => {
  for (const blocked of [true, false]) {
    const r = race(), cards = [];
    r.G.announce = (msg, dur, kind, still) => { cards.push(still); return true; };
    r.G.player.brakeDemand = blocked ? .8 : 0;
    r.step(.05, 230);
    if (blocked) assert.ok(r.radio.debug().pending.eng.some(id => id === "attack"));
    else assert.ok(cards[0]());
    r.radio.setChat("key"); r.G.player.brakeDemand = 0; r.step(.05, 10);
    assert.equal(cards.filter(still => still()).length, 0);
  }
});

test("a last-lap call waiting behind the banner updates after losing the lead", () => {
  const r = raceSaturated();
  r.G.announce("BLOCK", 3, "race"); r.step(.1);
  r.G.player.prog = 19 * LAP + 340; r.G.player.lap = 20; r.step(.1);
  assert.ok(RL.POOLS["eng.lastLead"].some(line => line === r.radio.debug().log.at(-1).text));
  r.cars[0].prog = 19 * LAP + 365; r.cars[0].lap = 20; r.step(.1, 60);
  assert.equal(r.said.length, 2);
  assert.ok(RL.POOLS["eng.lastAttack"].some(line => RL.fill(line, { ahead: "AAA", gap: RL.gapText(0.3) }) === r.said[1].msg), r.said[1].msg);
});

test("a queued pass call waits out braking at banner drain", () => {
  const r = raceSaturated(); r.step(.05, 100);
  r.G.announce("BLOCK", 3, "race");
  r.cars[2].prog = r.cars[1].prog + 5; r.step(.05, 45);
  assert.ok(r.radio.debug().log.some(c => c.id === "pos"));
  r.G.player.brakeDemand = .9; r.step(.05, 40);
  assert.equal(r.said.length, 1);
  r.G.player.brakeDemand = 0; r.step(.05, 10);
  assert.ok(RL.POOLS["eng.gain"].some(line => RL.fill(line, { pos: 2, passed: "BBB" }) === r.said[1].msg), r.said[1].msg);
});

test("a retirement call cannot report P2 after the player takes the lead", () => {
  for (const hold of ["pause", "banner"]) {
    const r = raceSaturated(); r.step(.05, 100);
    if (hold === "pause") r.G.paused = true; // VS FRIEND keeps running
    else r.G.announce("BLOCK", 3, "race");
    r.cars[1].retired = true; r.cars[1].dnf = "engine";
    r.cars[0].speed = 20; r.G.player.speed = 45;
    r.step(.05, 75); // pass the leader while the retirement call waits
    r.G.paused = false; r.step(.05, 120);
    assert.equal(r.radio.debug().facts.pos, 1);
    assert.ok(r.said.some(s => RL.POOLS["eng.lead"].includes(s.msg)), JSON.stringify(r.said));
    assert.ok(!r.said.some(s => /BBB.*P2/.test(s.msg)), hold + ": " + JSON.stringify(r.said));
  }
});

test("#16378: the car a new engine sent to the back gets its own climb call, any other climber the usual one", () => {
  for (const newEngine of [true, false]) {
    const cars = Array.from({ length: 14 }, (_, i) => car("C" + i, 4000 - i * 60, 60, { gridPos: i + 1 }));
    const last = cars[13];
    Object.assign(last, { newEngine });
    Object.assign(cars[0], { isPlayer: true, local: true });
    const r = race({ cars, cam: 2 });
    r.step(.1, 150);
    last.prog = cars[7].prog - 10; r.step(.1, 20);   // up to P9's tail
    last.prog = cars[7].prog + 3; r.step(.1, 200);   // P14 to P8
    const said = r.radio.debug().log.filter((l) => l.ch === "tv").map((l) => l.text);
    const has = (key) => RL.POOLS[key].some((tpl) => said.includes(RL.fill(tpl, { a: "C13", pos: 8, grid: 14 })));
    assert.deepEqual([has("tv.engineCharge"), has("tv.charge")], [newEngine, !newEngine], JSON.stringify(said));
  }
});

// ── VS FRIEND: the friend's stop and trip off (#16444 m1) ───────────────────
const duelWithField = (extra) => {
  const mate = car("MAT", 1400, 60, { human: true, ...extra });
  const r = race({ cars: [mate, car("AAA", 900, 60), car("BBB", 640, 60),
    car("PLY", 340, 60, { isPlayer: true, local: true, human: true })] });
  r.step(0.1, 200);
  return { ...r, mate, about: (re) => r.said.filter((l) => l.msg.includes("MAT") && re.test(l.msg)) };
};

test("#16444: a friend's pit stop is called once, wherever they are", () => {
  const r = duelWithField();
  r.mate.pitState = "lane"; r.step(0.1, 200);
  r.mate.pitState = "none"; r.step(0.1, 200);
  assert.equal(r.about(/PIT/).length, 1);
  const ai = duelWithField({ human: false });
  ai.mate.pitState = "lane"; ai.step(0.1, 200);
  assert.equal(ai.about(/PIT/).length, 0, "a far AI car's stop stays quiet");
});

test("#16444: a friend directly ahead who pits has the normal line only", () => {
  const r = race({ cars: [car("MAT", 500, 60, { human: true }), car("PLY", 340, 60, { isPlayer: true, local: true, human: true })] });
  r.step(0.1, 200);
  const n = r.radio.debug().log.length;
  r.cars[0].pitState = "lane"; r.step(0.1, 200);
  assert.deepEqual([...r.radio.debug().log.slice(n).map((l) => l.id).filter((id) => /pit/i.test(id))], ["rivalPit"]);
});

test("#16444: a friend off the road is called once per trip; a brief run wide and your own trip are not", () => {
  const r = duelWithField();
  const off = () => r.about(/OFF/).length;
  r.mate.offroad = true; r.step(0.1, 8); r.mate.offroad = false; r.step(0.1, 100);
  assert.equal(off(), 0, "0.8 s wide is not news");
  r.mate.offroad = true; r.step(0.1, 30);
  r.mate.offroad = false; r.step(0.1, 10);
  r.mate.offroad = true; r.step(0.1, 30);
  r.mate.offroad = false; r.step(0.1, 150);
  assert.equal(off(), 1, "one trip, one line");
  r.mate.offroad = true; r.step(0.1, 30); r.mate.offroad = false; r.step(0.1, 150);
  assert.equal(off(), 2, "a second trip is its own event");
  r.G.player.offroad = true; r.step(0.1, 100);
  assert.equal(r.said.filter((l) => /PLY.*OFF/.test(l.msg)).length, 0);
});

// ── the place that wins the title (#16444 m2) ───────────────────────────────
/** A last round where titlePlace answers `place()`. */
function titleRace(place, season = { round: 4 }) {
  const r = race({ laps: 60 });
  ctx.SeasonCal = { stage: () => season.stage || "race", rounds: () => 5, titlePlace: place, pointsTable: () => [25], SPRINT_POINTS: [8] };
  r.G.seasonMode = true; r.G.season = season;
  r.titles = () => r.said.filter((l) => /CHAMPION/.test(l.msg)).map((l) => /P(\d+)/.exec(l.msg)[1]);
  return r;
}

test("#16444: the title place is said once it holds; a flip back and forth is one line, a lasting change a second", (t) => {
  t.after(() => { delete ctx.SeasonCal; });
  let place = 2;
  const r = titleRace(() => place);
  r.step(0.1, 400);
  assert.deepEqual(r.titles(), ["2"]);
  for (let i = 0; i < 20; i++) { place = place === 2 ? 1 : 2; r.step(0.1, 40); }
  assert.deepEqual(r.titles(), ["2"], "4 s flips over 80 s say nothing new");
  place = 1; r.step(0.1, 300);
  assert.deepEqual(r.titles(), ["2", "1"]);
  r.step(0.1, 1500);
  assert.deepEqual(r.titles(), ["2", "1"], "and it is not repeated");
});

test("#16444: no title line when the title is settled, before the last round, in a sprint, or outside a championship", (t) => {
  t.after(() => { delete ctx.SeasonCal; });
  for (const [why, place, season] of [["any place wins it", 3], ["none does", 0], ["not the last round", 2, { round: 3 }],
    ["the sprint leg", 2, { round: 4, stage: "sprint" }]]) {
    const r = titleRace(() => place, season);
    r.step(0.1, 600);
    assert.deepEqual(r.titles(), [], why);
  }
  const won = titleRace(() => 1); won.G.cars[0].finished = true; won.step(0.1, 600);
  assert.deepEqual(won.titles(), [], "a car already home holds P1");
  const gp = titleRace(() => 2); gp.G.seasonMode = false; gp.step(0.1, 600);
  assert.deepEqual(gp.titles(), [], "a one-off");
});
