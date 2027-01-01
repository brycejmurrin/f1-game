/* hud-rel-energy — rival FULL/OK/LOW read for RELATIVE rows (#13574). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { withI18n } from "../helpers/i18n-ctx.mjs";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { netStubG } from "../helpers/fake-g.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/ui/hud-rel-energy.js"), "utf8");
const HUD_CSS = fs.readFileSync(path.join(ROOT, "css/hud.css"), "utf8");

function load(extra = {}) {
  const ctx = { console, ...extra };
  vm.createContext(ctx); withI18n(ctx);
  vm.runInContext(SRC, ctx, { filename: absSrc("js/ui/hud-rel-energy.js") });
  vm.runInContext("this.HudRelEnergy = HudRelEnergy;", ctx);
  return ctx.HudRelEnergy;
}

const L = 5000;
const relDist = (ps, os, total) => {
  let d = (os || 0) - (ps || 0);
  if (!(total > 0)) return d;
  d %= total;
  if (d > total / 2) d -= total;
  else if (d <= -total / 2) d += total;
  return d;
};

test("cleanMode and off setting hide pips", () => {
  const E = load();
  assert.equal(E.cleanMode("coarse"), "coarse");
  assert.equal(E.cleanMode("bogus"), "coarse");
  assert.equal(E.cleanMode("off"), "off");
  assert.equal(E.pip("low", "off", 0.2), null);
});

test("classify maps energy and recent deployment to FULL / OK / LOW", () => {
  const E = load();
  const car = (energy, extra = {}) => ({ energy, human: false, lap: 2, deploying: false, otT: 0, ...extra });
  assert.equal(E.classify(car(0.9)), "full");
  assert.equal(E.classify(car(0.15)), "low");
  assert.equal(E.classify(car(0.55)), "ok");
  const c = car(0.7, { deploying: true });
  for (let i = 0; i < 40; i++) { c.energy = 0.7 - i * 0.01; E.track(c); }
  assert.equal(E.classify(c), "low", "heavy recent deploy reads LOW");
});

test("R12: a 0.2 drop then 60 s at energy 1 reads full (#14971)", () => {
  const E = load();
  const c = { energy: 1, human: false, lap: 2, deploying: true, otT: 0 };
  E.track(c);
  c.energy = 0.8;
  E.track(c);
  c.deploying = false;
  c.energy = 1;
  for (let i = 0; i < 600; i++) E.track(c);   // 10 Hz × 60 s
  assert.equal(E.classify(c), "full");
});

test("R13: Overtake at energy 0.47 stays ok (#14971)", () => {
  const E = load();
  const c = { energy: 0.47, human: false, lap: 2, deploying: true, otT: 1 };
  E.track(c);
  for (let i = 0; i < 10; i++) E.track(c);
  assert.equal(E.classify(c), "ok");
});

test("roadNeighbours picks the closest ahead and behind on the road", () => {
  const E = load();
  const p = { s: 1000, prog: 0 };
  const cars = [p,
    { s: 1100, retired: false }, { s: 1400 }, { s: 950 }, { s: 600 },
    { s: 1050, retired: true }];
  const n = E.roadNeighbours(cars, p, L, relDist);
  assert.equal(n.ahead.s, 1100);
  assert.equal(n.behind.s, 950);
});

test("pip: coarse letters and exact percentage", () => {
  const E = load();
  assert.equal(E.pip("full", "coarse", 0.88).text, "F");
  assert.equal(E.pip("ok", "exact", 0.67).text, "67");
});

// The real RaceRadio (js/race/race-radio.js energyCallLap gate) with the real
// HudRelEnergy and HudRelative.relDist, driven through one long lap behind a LOW rival.
function radioRace() {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite, Map, Set, String, RegExp,
    Float64Array, Int32Array, WeakMap, WeakSet });
  seedLog(ctx); withI18n(ctx); loadDom(ctx);
  ctx.window = ctx;
  ctx.CamModes = { CAM_MODES: [{ id: "chase" }, { id: "cockpit" }, { id: "heli" }] };
  for (const f of ["js/core/mat4.js", "js/physics/ai-pitwall.js", "js/race/sporting-regs.js", "js/audio/radio-voice.js", "js/race/radio-lines.js", "js/race/race-facts.js",
    "js/race/race-control.js", "js/ui/hud-rel-energy.js", "js/ui/hud-relative.js", "js/race/race-radio.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  const RR = vm.runInContext("RaceRadio", ctx);
  // 3.2 km at 25 m/s: a 128 s lap, room for two calls past the rivalE 45 s cooldown.
  const LAP = 3200, V = 25;
  const mk = (code, prog, extra) => Object.assign({ code, name: "Driver " + code, prog, s: prog, speed: V, lap: 1,
    lastLap: 0, best: Infinity, retired: false, finished: false, pitState: "none", pitStops: 0, energy: 0.6 }, extra);
  const cars = [mk("LOW", 290, { energy: 0.15 }), mk("PLY", 250, { isPlayer: true, local: true, human: true })];
  const store = new Map();
  const G = {
    state: "race", raceT: 0, cars, player: cars[1], track: { total: LAP }, lapsTarget: 20, timeTrial: false,
    practice: false, camMode: 0, hudPrefs: { hudProfile: "standard" }, LAT_MAX: 30, vTop: () => 80, raceRound: 0,
    announceBusy: false, rivalEnergyIntel: "coarse",
    cautionInfo: () => ({ level: 0 }), cautionLevel: () => 0,
    store: { get: (k, d) => (store.has(k) ? store.get(k) : d), set: (k, v) => store.set(k, v) },
    announce: () => true,
  };
  const radio = RR.create(G, { seed: 3 });
  const step = (dt, n) => {
    for (let i = 0; i < n; i++) {
      G.raceT += dt;
      for (const c of cars) {
        c.prog += c.speed * dt; c.s = c.prog % LAP;
        c.lap = Math.floor(c.prog / LAP) + 1;
      }
      radio.update(dt);
    }
  };
  const calls = () => radio.debug().log.filter((e) => e.id === "rivalE");
  // Spoken or not (a queued call can expire behind the lap card), every offer leaves a log or drop row.
  const offers = () => { const d = radio.debug(); return d.log.concat(d.drops).filter((e) => e.id === "rivalE"); };
  return { G, step, calls, offers, lap2At: (LAP - cars[1].prog) / V };
}

test("once-per-lap engineer gate: the real RaceRadio calls a LOW rival once per player lap (#14129 H2)", () => {
  const { G, step, calls, offers, lap2At } = radioRace();
  // Lap 1 ends at t=118 s: past SETTLE, the rivalE 45 s cooldown would reopen twice inside it.
  step(0.1, Math.floor((lap2At - 2) * 10));
  assert.equal(G.player.lap, 1, "still on the first lap");
  const lap1 = calls();
  assert.equal(lap1.length, 1, "one rival-energy call per lap, not one per cooldown: " + JSON.stringify(lap1));
  // The next lap reopens the gate: the engineer offers the call again.
  step(0.1, 300);
  assert.equal(G.player.lap, 2);
  assert.ok(offers().some((e) => e.t >= lap2At), "a new lap reopens the gate: " + JSON.stringify(offers()));
});

// The real NetPlay beside the real panel: car 0 is this phone's, car 1 the friend's, car 2 an AI 60 m ahead.
function panel() {
  const dom = makeDom();
  const ctx = vm.createContext({ console, performance });
  seedLog(ctx); withI18n(ctx);
  ctx.document = dom.document; loadDom(ctx);
  ctx.window = ctx;
  for (const f of ["js/core/mat4.js", "js/race/car-fields.js", "js/net/interp.js", "js/net/snapshot.js", "js/net/wire-schema.js",
    "js/net/spectate.js", "js/net/session.js", "js/net/quali-wire.js", "js/net/strategy-wire.js", "js/net/netplay.js",
    "js/ui/hud-layout-pack.js", "js/ui/hud-rel-energy.js", "js/ui/hud-relative.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  const root = dom.byId("hud-rel");
  const deps = netStubG(3, 0);
  const [me, friend, ai] = deps.cars;
  me.s = 1000; friend.s = 3000; ai.s = 1060;
  for (const c of deps.cars) Object.assign(c, { prog: c.s, energy: 1, speed: 60 });
  const net = vm.runInContext("NetPlay", ctx).create(deps);
  const R = vm.runInContext("HudRelative", ctx);
  const G = { cars: deps.cars, track: deps.track, vTop: () => 90, rivalEnergyIntel: "coarse", netPlay: net };
  const closers = [], heard = {}, sent = {};
  const session = { clearHandlers() { return this; }, onSnapshot(fn) { heard.pose = fn; return this; },
    onEvent(type, fn) { heard[type] = fn; return this; },
    onClose(fn) { closers.push(fn); return this; }, sendEvent: (type, d) => { sent[type] = d; return true; }, sendState: () => true, pump: () => true,
    alive: () => true, lagMs: () => 0, synced: () => true, peerToLocal: (t) => t, localToPeer: (t) => t, stats: () => ({}), close() {} };
  const row = () => {
    R.tick(G, me);
    const el = root.children[1];
    assert.equal(el.children[1].textContent, ai.code, "the AI car is the row directly ahead");
    const ers = el.children[2];
    return { text: ers.textContent, state: ers.getAttribute("data-energy"), label: el.getAttribute("aria-label") };
  };
  // The host's race comes up on the same build (its MODEL ends the wait for it), then one real pose packet.
  const Snap = vm.runInContext("NetSnapshot", ctx);
  const hostUp = () => heard.model({ ...sent.model, epoch: "host" }, "model");
  const hostPoses = (t, s) => heard.pose(Snap.decodeSnapshot(Snap.encodeSnapshot(t, [{ id: ai.idx, car: { ...ai, s } }])), t);
  return { net, session, deps, ai, row, hostUp, hostPoses, hostLeaves: () => closers.splice(0).forEach((fn) => fn("bye")) };
}

test("a guest sees no battery mark for the host's AI car; a solo race and the host still do (#16476 m1)", () => {
  const { net, session, deps, ai, row, hostUp, hostPoses, hostLeaves } = panel();
  const marked = row();
  assert.equal(marked.text, "F", "solo: this phone runs the AI car, so it knows the battery");
  assert.equal(marked.state, "full");

  assert.equal(net.start({ role: "guest", session }).ok, true);
  assert.equal(net.owns(ai), true, "precondition: the host drives the AI car");
  const guest = row();
  assert.equal(guest.text, "", "the host never sends the level: the starting value is not a reading");
  assert.equal(guest.state, null);
  assert.notEqual(guest.label, marked.label, "nor is it spoken");

  // A real start: the host comes up and its pose lands on the AI car.
  const tick = (t) => { deps.netNow = t; net.tick(t); };
  tick(9_000);
  hostUp();
  hostPoses(10_000, 1070);
  tick(10_000);
  assert.equal(net.owns(ai), true, "precondition: the host still drives the AI car");
  assert.equal(ai.s, 1070, "precondition: the host's pose landed");
  assert.equal(row().text, "", "a pose carries no battery level");

  // Past STALE_MS of silence the local AI covers the car, still from the starting value.
  tick(13_000);
  assert.equal(net.owns(ai), false, "precondition: the host went quiet");
  ai.s = 1060;
  assert.equal(row().text, "", "a silence does not teach this phone the battery");

  net.stop();
  assert.equal(row().text, "F", "back to a race of this phone's own");
  assert.equal(net.start({ role: "host", session }).ok, true);
  assert.equal(row().text, "F", "the host runs the AI cars");
  net.stop();
  assert.equal(net.start({ role: "spectator", session }).ok, true);
  assert.equal(row().text, "", "a spectator is told no more than a guest");
  net.stop();

  assert.equal(net.start({ role: "guest", session }).ok, true);
  assert.equal(row().text, "");
  hostLeaves();
  assert.equal(net.active(), false, "precondition: the host left");
  assert.equal(row().text, "F", "every rival is this phone's AI from here");
});

test("colour-vision CSS: shaped letter fallback on RELATIVE energy cells", () => {
  assert.match(HUD_CSS, /\[data-cb-cues="on"\].*#hud-rel \[data-energy\]\[data-energy-letter\]::before/s);
  assert.match(HUD_CSS, /data-energy="full".*border-radius:\s*50%/s);
});

test("radio phrasebook includes the rival-low energy engineer line", () => {
  const radio = fs.readFileSync(path.join(ROOT, "js/race/radio-lines.js"), "utf8");
  assert.match(radio, /eng\.rivalEnergyLow/);
  assert.match(radio, /LOW ON ENERGY/);
});