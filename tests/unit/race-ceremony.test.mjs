/* race-ceremony.test.mjs — RaceCeremony phase machine (js/race/ceremony.js).
 * Pure transitions, eligibility, seek/skip, data-ceremony-phase; no browser.
 * Run: node --test tests/unit/race-ceremony.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { screensStub } from "../helpers/screens-stub.mjs";

const src = (p) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/^const\b/gm, "var");

function boot() {
  const clock = { t: 0 }, clicks = [];
  const results = {
    hidden: true,
    dataset: {},
  };
  const sb = {
    Math, console, Object, Array, Number, String, JSON, performance: { now: () => clock.t },
    isFinite, parseFloat, parseInt,
    Log: { info() {}, debug() {}, warn() {}, enabled() { return false; } },
    document: {
      getElementById(id) { return id === "results" ? results : null; },
      addEventListener(type, fn, capture) { if (type === "click" && capture === true) clicks.push(fn); },
    },
    ResultsStory: {
      summary(order) {
        const podium = (order || []).filter((c) => c && !c.retired && !c.dsq && c.classified !== false)
          .slice(0, 3).map((c, i) => ({ car: c, pos: i + 1 }));
        return { podium, player: null };
      },
    },
  };
  sb.window = sb;
  sb.Screens ??= screensStub((id) => sb.document?.getElementById?.(id) ?? null);   // #7924 m8a
  const ctx = vm.createContext(sb);
  vm.runInContext(src("js/race/ceremony.js"), ctx, { filename: absSrc("js/race/ceremony.js") });
  return { R: vm.runInContext("RaceCeremony", ctx), results, sb, clock, clicks };
}

function cars(n, extras = {}) {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(Object.assign({ code: "C" + i, retired: false, dsq: null, classified: true, finPos: i + 1 }, extras));
  }
  return out;
}

function Gbase(over = {}) {
  return Object.assign({
    session: "race",
    practice: false,
    player: { retired: false, dsq: null },
    cars: cars(5),
    els: { results: null },
    netPlay: { active: () => false },
  }, over);
}

test("eligible: GP on; TT / practice / duel / net / watch off", () => {
  const { R } = boot();
  assert.equal(R.eligible(Gbase()), true);
  assert.equal(R.eligible(Gbase({ session: "tt" })), false);
  assert.equal(R.eligible(Gbase({ session: "quali" })), false);
  assert.equal(R.eligible(Gbase({ practice: true })), false);
  assert.equal(R.eligible(Gbase(), { duel: true }), false);
  assert.equal(R.eligible(Gbase(), { watch: true }), false);
  assert.equal(R.eligible(Gbase({ netPlay: { active: () => true } })), false);
});

test("start → cooldown; seek chain → results shows sheet + data-ceremony-phase", () => {
  const { R, results } = boot();
  const els = { results };
  const G = Gbase({ els });
  const api = R.create(G, { duelOn: () => false, isWatch: () => false });
  assert.equal(api.start(G.cars, {}), true);
  assert.equal(api.status().phase, "cooldown");
  assert.equal(results.hidden, true);
  assert.equal(results.dataset.ceremonyPhase, "cooldown");

  assert.ok(api.seek("parcFerme"));
  assert.equal(api.status().phase, "parcFerme");
  assert.equal(api.status().skipped, true);
  assert.equal(results.dataset.ceremonyPhase, "parcFerme");

  assert.ok(api.seek("podium"));
  assert.equal(api.status().phase, "podium");

  assert.ok(api.seek("results"));
  assert.equal(api.status().phase, "results");
  assert.equal(results.hidden, false);
  assert.equal(results.dataset.ceremonyPhase, "results");
  assert.equal(api.status().live, false);
});

// #16039 P6: CONTINUE comes up where SKIP was, so the second tap of a double tap pressed it and the podium never showed.
test("a double tap on SKIP presses one button: CONTINUE hears nothing for 400 ms, then works", () => {
  const { R, results, clock, clicks } = boot();
  const G = Gbase({ els: { results } }), api = R.create(G, {});
  const press = (id, o = {}) => {
    let stopped = false;
    const ev = { isTrusted: true, timeStamp: clock.t, target: { closest: (sel) => sel.split(", ").includes("#" + id) ? {} : null },
      stopImmediatePropagation() { stopped = true; }, preventDefault() {}, ...o };
    for (const fn of clicks) fn(ev);
    if (!stopped) api.skip();   // what the beat's own handler does
    return stopped;
  };
  clock.t = 5000; api.start(G.cars, {});
  clock.t = 9000; api.seek("parcFerme");
  clock.t = 9500; assert.equal(press("ceremony-parc-skip"), false);
  assert.equal(api.status().phase, "podium");
  clock.t = 9620; assert.equal(press("ceremony-continue"), true);
  assert.equal(api.status().phase, "podium", "the podium stays");
  assert.equal(press("some-other-button"), false, "no other button is held");
  api.seek("podium"); clock.t = 9700;
  assert.equal(press("ceremony-continue", { isTrusted: false }), false, "Escape and a pad press the door themselves");
  api.seek("podium"); clock.t = 10101;
  assert.equal(press("ceremony-continue"), false, "a later tap works");
  assert.equal(api.status().phase, "results");
});

test("cooldown renders live and parc fermé presents one static frame before giving ResultsCam the view", () => {
  const { R, results, sb } = boot();
  sb.ParcFerme = { create: () => ({ start() {}, reset() {}, staticView: () => true }) };
  const G = Gbase({ els: { results } });
  const calls = [];
  let resultShot = true;
  const camera = {
    reset() { resultShot = false; calls.push("reset"); },
    live: () => resultShot,
    onFlag() { resultShot = true; calls.push("results"); },
  };
  const api = R.create(G, { resultsCam: () => camera, snapCooldown: () => calls.push("chase") });
  api.start(G.cars, {});
  assert.equal(api.cameraPhase(), "cooldown");
  assert.equal(api.needsWorldFrame(), true);
  assert.equal(camera.live(), false);
  api.seek("parcFerme");
  assert.equal(api.cameraPhase(), "parcFerme");
  assert.equal(api.needsWorldFrame(), true);
  api.worldPresented();
  assert.equal(api.needsWorldFrame(), false);
  assert.equal(camera.live(), false);
  api.seek("results");
  assert.equal(api.cameraPhase(), null);
  assert.equal(api.needsWorldFrame(), false);
  assert.equal(camera.live(), true);
  assert.deepEqual(calls, ["reset", "chase", "reset", "results"]);
});

test("skip advances one phase; podium skipped when fewer than 3", () => {
  const { R, results } = boot();
  const G = Gbase({ els: { results }, cars: cars(2) });
  const api = R.create(G);
  assert.equal(api.start(G.cars, {}), true);
  assert.equal(api.status().phase, "cooldown");
  assert.ok(api.skip());
  assert.equal(api.status().phase, "parcFerme");
  assert.ok(api.skip());
  assert.equal(api.status().phase, "results", "no podium without three finishers");
  assert.equal(results.hidden, false);
});

test("retired player skips cooldown into parcFerme", () => {
  const { R, results } = boot();
  const G = Gbase({ els: { results }, player: { retired: true, dsq: null } });
  const api = R.create(G);
  assert.equal(api.start(G.cars, {}), true);
  assert.equal(api.status().phase, "parcFerme");
  assert.equal(api.status().skipped, true);
});

test("ineligible start returns false and leaves idle", () => {
  const { R, results } = boot();
  const G = Gbase({ els: { results }, practice: true });
  const api = R.create(G);
  assert.equal(api.start(G.cars, {}), false);
  assert.equal(api.status().phase, "idle");
  assert.equal(api.status().eligible, false);
  assert.equal(results.hidden, true);
  assert.equal(results.dataset.ceremonyPhase, undefined);
});

test("tick auto-advances parcFerme after DUR", () => {
  const { R, results } = boot();
  const G = Gbase({ els: { results } });
  const api = R.create(G);
  api.start(G.cars, {});
  api.seek("parcFerme");
  let t = 0;
  while (api.status().phase === "parcFerme" && t < 60) { api.tick(0.25); t += 0.25; }
  assert.equal(api.status().phase, "podium");
  assert.ok(Math.abs(t - R.DUR.parcFerme) <= 0.25, `parc fermé played ${t} s of ${R.DUR.parcFerme} s at 4 fps: no stall`);
});

test("#14652: a 10 s gap (hidden tab) skips no beat; each still plays its length less one second", () => {
  const { R, results } = boot();
  const G = Gbase({ els: { results } });
  const api = R.create(G);
  api.start(G.cars, {});
  for (const beat of ["cooldown", "parcFerme", "podium"]) {
    api.seek(beat);
    api.tick(10);
    assert.equal(api.status().phase, beat, beat + " survives the gap");
    assert.equal(api.status().age, 1, beat + ": the gap counts as one second");
  }
});

test("finishThrough: default stays instant, {ceremony:true} arms; apexCall is idle-safe", () => {
  const { R } = boot();
  const mk = () => ({ raceT: 40, state: "race", cars: [{}, { retired: true }] });
  const run = (opts) => {
    const G = mk(); let ended = null;
    R.finishThrough(G, (o) => { ended = o; }, (c) => c, opts);
    return { G, ended, armed: R.want() };
  };
  let r = run();
  assert.equal(r.armed, false, "default finishRace does not arm the ceremony");
  assert.equal(r.G.cars[0].finishT, 40); assert.equal(r.G.cars[1].finished, undefined, "a retirement never crosses the line");
  assert.equal(r.ended, r.G.cars);
  assert.equal(run({ ceremony: true }).armed, true);
  R.want(false);
  assert.equal(R.apexCall("skip"), false, "no live ceremony: skip is refused");
});

test("want + afterClassify: armed eligible defers sheet; default shows it", () => {
  const { R, results } = boot();
  const G = Gbase({ els: { results } });
  R.create(G);
  R.want(true);
  assert.equal(R.afterClassify(G, G.cars, {}), true);
  assert.equal(results.hidden, true);
  assert.equal(R.get().status().phase, "cooldown");
  R.resetLive();
  R.want(false);
  assert.equal(R.afterClassify(G, G.cars, {}), false);
  assert.equal(results.hidden, false);
});

test("resetLive disarms a stale want: a quali/TT flag must not arm the NEXT race's SKIP TO RESULTS", () => {
  // update() arms want(true) at every natural flag; endRace returns before afterClassify in
  // qualifying and time trial. startRaceBody and quitToMenu both call resetLive().
  const { R } = boot();
  R.want(true);
  R.resetLive();
  assert.equal(R.want(), false);
});

test("#7321 M2: the podium phase ends through RacePodium's own timer, not the ceremony backstop", async () => {
  const { makeDom } = await import("../helpers/mini-dom.mjs");
  const dom = makeDom();
  const results = dom.document.createElement("dialog");
  results.id = "results";
  results.hidden = true;
  dom.document.body.appendChild(results);
  const ctx = vm.createContext({
    Math, console, Object, Array, Number, String, JSON, isFinite, parseFloat, parseInt,
    document: dom.document, performance, Teams: { ink: (t) => t && t.color }, Screens: screensStub((id) => dom.document.getElementById(id)),
    Log: { info() {}, debug() {}, warn() {}, enabled() { return false; } },
  });
  for (const rel of ["js/ui/dom.js", "js/ui/results-story.js", "js/ui/podium-beat.js", "js/race/podium-beat.js"]) {
    vm.runInContext(src(rel), ctx, { filename: absSrc(rel) });
  }
  // Record each beat exit's reason; ceremony.js reads RacePodium at create time.
  const real = ctx.RacePodium, reasons = [];
  ctx.RacePodium = {
    PODIUM_S: real.PODIUM_S, eligible: real.eligible,
    create(G, d) {
      const p = real.create(G, d);
      return Object.assign({}, p, { start: (o, opts, done) => p.start(o, opts, (r) => { reasons.push(r.reason); if (done) done(r); }) });
    },
  };
  vm.runInContext(src("js/race/ceremony.js"), ctx, { filename: absSrc("js/race/ceremony.js") });
  const R = vm.runInContext("RaceCeremony", ctx);
  assert.ok(R.DUR.podium > real.PODIUM_S, `the ceremony backstop (${R.DUR.podium} s) sits past the beat's ${real.PODIUM_S} s`);
  const G = Gbase({ els: { results }, cars: cars(5) });
  const api = R.create(G);
  assert.ok(api.start(G.cars, {}));
  assert.ok(api.seek("podium"));
  assert.equal(api.status().phase, "podium");
  const dt = 1 / 60;
  let t = 0;
  while (api.status().phase === "podium" && t < 20) { api.tick(dt); t += dt; }
  assert.equal(api.status().phase, "results");
  assert.deepEqual(reasons, ["timer"], "the beat's own timer ended the podium");
  assert.ok(Math.abs(t - real.PODIUM_S) < 2 * dt, `the podium played ${t.toFixed(3)} s, the beat's ${real.PODIUM_S} s`);
});

test("#7321 M2: with no RacePodium loaded the podium is a bare timer phase", () => {
  const { R } = boot();
  assert.ok(R.DUR.podium > 0 && Number.isFinite(R.DUR.podium));
});

test("a seek from the results sheet back into a beat hides #results (G332)", () => {
  const { R, results } = boot();
  const G = Gbase({ els: { results } });
  const api = R.create(G, { duelOn: () => false, isWatch: () => false });
  assert.equal(api.start(G.cars, {}), true);
  assert.ok(api.seek("results"));
  assert.equal(results.hidden, false, "the sheet is up");
  for (const beat of ["cooldown", "parcFerme", "podium"]) {
    assert.ok(api.seek(beat));
    assert.equal(api.status().phase, beat);
    assert.equal(results.hidden, true, beat + ": the results sheet no longer covers the beat");
    assert.ok(api.seek("results"));
    assert.equal(results.hidden, false);
  }
});

// #11263 D3: each beat owns one length; the ceremony backstop reads it, never a second literal.
test("the ceremony backstop reads each beat's own length: ParcFerme.PARC_S, CooldownLap.WALL_S", () => {
  const ctx = vm.createContext({
    Math, console, Object, Array, Number, String, JSON, isFinite, parseFloat, parseInt,
    Log: { info() {}, debug() {}, warn() {}, enabled() { return false; } },
  });
  for (const rel of ["js/race/parc-ferme.js", "js/race/cooldown-lap.js", "js/race/ceremony.js"]) {
    vm.runInContext(src(rel), ctx, { filename: absSrc(rel) });
  }
  const R = vm.runInContext("RaceCeremony", ctx);
  const parc = vm.runInContext("ParcFerme", ctx), cool = vm.runInContext("CooldownLap", ctx);
  assert.ok(parc.PARC_S > 0 && cool.WALL_S > 0, "both beats export their length");
  assert.equal(R.DUR.parcFerme, parc.PARC_S);
  assert.equal(R.DUR.cooldown, cool.WALL_S);
  // Without the beats loaded (the title-time shell) the backstop still has a length.
  const { R: bare } = boot();
  assert.ok(bare.DUR.parcFerme > 0 && bare.DUR.cooldown > 0);
});

test("every beat hands Captions the screen in front of the player, then the sheet, then nothing (#16576)", () => {
  const { R, results, sb } = boot();
  const staged = [], node = (id) => ({ id, hidden: false, dataset: {} });
  const cool = node("ceremony-cooldown"), parc = node("ceremony-parc"), skip = node("ceremony-cooldown-skip");
  const podium = Object.assign(node("ceremony-podium"), { firstElementChild: node("ceremony-podium-body") });
  skip.style = {};
  const beat = (over) => ({ create: () => Object.assign({ start: () => true, reset() {}, tick() {}, staticView: () => true }, over) });
  sb.CooldownLap = beat({ driveAllowed: () => false, mountSkip: () => skip, skipEl: () => skip });
  sb.ParcFerme = beat({});
  sb.RacePodium = beat({ host: () => podium });
  sb.document.getElementById = (id) => ({ results, "ceremony-cooldown": cool, "ceremony-parc": parc })[id] || null;
  sb.Captions = { stage: (host, by) => staged.push([host === results ? "results" : host?.id, by?.id]) };
  const G = Gbase({ els: { results } });
  R.create(G);
  R.want(true);
  assert.equal(R.afterClassify(G, cars(5), {}), true);
  assert.deepEqual(staged.at(-1), ["ceremony-cooldown", "ceremony-cooldown-skip"], "set before afterClassify returns: the read starts next");
  R.get().skip();
  assert.deepEqual(staged.at(-1), ["ceremony-parc", "ceremony-parc"]);
  R.get().skip();
  assert.deepEqual(staged.at(-1), ["ceremony-podium", "ceremony-podium-body"]);
  R.get().skip();
  assert.deepEqual(staged.at(-1), ["results", undefined]);
  R.resetLive();
  assert.deepEqual(staged.at(-1), [undefined, undefined]);
});
