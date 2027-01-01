/* podium-celebration.test.mjs — #13590 confetti, champagne, night fireworks,
 * phone counts, skip cleanup, reduced motion, podium camera, crowd swell.
 * Run: node --test tests/unit/podium-celebration.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { makeRng } from "../helpers/seeded-fuzz.mjs";
import { screensStub } from "../helpers/screens-stub.mjs";

const src = (p) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/^const\b/gm, "var");

function threeCars() {
  return [1, 2, 3].map((n) => ({
    driverId: "d" + n,
    code: "C" + n,
    name: "Driver " + n,
    team: { name: "Team " + n, color: [0.2 * n, 0.1, 0.8 - 0.2 * n] },
    isPlayer: n === 1,
    finPos: n,
    classified: true,
    px: n, py: 0.4, pz: 2, head: 0,
  }));
}

function boot(opts = {}) {
  const rng = makeRng(0xc0ffee);
  const seededMath = Object.assign(Object.create(Math), { random: () => rng.unit() });
  const dom = makeDom();
  const results = dom.document.createElement("dialog");
  results.id = "results";
  results.hidden = true;
  dom.document.body.appendChild(results);
  const swells = [];
  const ctx = vm.createContext({
    document: dom.document, performance, Teams: { ink: (t) => t && t.color },
    Math: seededMath,
    Float32Array, Uint8Array, Array, Object, Number, String,
    matchMedia: opts.matchMedia,
    TitleFx: opts.TitleFx,
    M4: { isNight: (tod, track) => tod === "night" || (tod === "default" && !!(track && track.night)) },
    CrowdAudio: {
      swell(amount, seconds) { swells.push({ amount, seconds }); },
    },
    LightTune: { LT: { particleMul: 1 } },
    PerfGov: { autoShed: () => 0, tier: () => 0 },
    Screens: screensStub((id) => dom.document?.getElementById?.(id) ?? null),
  });
  seedLog(ctx);
  for (const rel of [
    "js/fx/particles.js",
    "js/ui/dom.js",
    "js/ui/results-story.js",
    "js/ui/podium-beat.js",
    "js/race/podium-beat.js",
    "js/camera/results-cam.js",
    "js/race/ceremony.js",
  ]) {
    vm.runInContext(src(rel), ctx, { filename: absSrc(rel) });
  }
  const Particles = vm.runInContext("Particles", ctx);
  Particles.init({ mobileTier: !!opts.mobile, drawParticles() {} });
  ctx.Particles = Particles;
  return {
    Particles,
    RacePodium: vm.runInContext("RacePodium", ctx),
    ResultsCam: vm.runInContext("ResultsCam", ctx),
    RaceCeremony: vm.runInContext("RaceCeremony", ctx),
    PodiumBeat: vm.runInContext("PodiumBeat", ctx),
    results,
    document: dom.document,
    swells,
    ctx,
  };
}

function startPodium(env, Gextra = {}) {
  const order = threeCars();
  const G = Object.assign({
    cssCol: () => "#f00",
    cars: order,
    player: order[0],
    gfx: { isMobile: false, mobileTier: false },
    raceTimeOfDay: "day",
    track: { def: { night: false } },
  }, Gextra);
  const api = env.RacePodium.create(G, {
    els: { results: env.results },
    resultsCam: { startPodium() { return true; }, startOrbit() { return true; } },
    buildResults() {},
  });
  api.start(order, { points: [25, 18, 15] });
  return { api, G, order };
}

test("celebratePlan: phone counts are lower; night adds 3–5 bursts; reduce zeros particles", () => {
  const { Particles } = boot();
  const desk = Particles.celebratePlan({ mobile: false, night: false });
  const phone = Particles.celebratePlan({ mobile: true, night: false });
  const night = Particles.celebratePlan({ mobile: false, night: true });
  const nightPhone = Particles.celebratePlan({ mobile: true, night: true });
  const calm = Particles.celebratePlan({ reducedMotion: true, night: true, mobile: false });
  assert.ok(phone.confetti < desk.confetti);
  assert.ok(phone.champagne < desk.champagne);
  assert.equal(desk.fireworks, 0);
  assert.equal(night.fireworks, 5);
  assert.equal(nightPhone.fireworks, 3);
  assert.equal(calm.confetti, 0);
  assert.equal(calm.champagne, 0);
  assert.equal(calm.fireworks, 0);
});

test("confetti, champagne and firework emitters fill the shared pool", () => {
  const { Particles } = boot();
  Particles.confetti(0, 0, 0, [[0.9, 0.1, 0.1]], 8);
  const afterConfetti = Particles.count();
  assert.ok(afterConfetti > 0);
  Particles.champagne(0, 0, 0, 0, 1, 6);
  assert.ok(Particles.count() > afterConfetti);
  Particles.firework(0, 18, 0, 8);
  assert.ok(Particles.count() > afterConfetti);
  Particles.update(0.05);
  assert.ok(Particles.count() > 0);
});

test("podium beat starts confetti and champagne; day races skip fireworks", () => {
  const env = boot();
  const { api } = startPodium(env, { raceTimeOfDay: "day" });
  const celeb = api.celebration();
  assert.equal(celeb.live, true);
  assert.equal(celeb.plan.fireworks, 0);
  assert.equal(celeb.shots, 0);
  assert.ok(env.Particles.count() > 0);
  assert.equal(env.swells.length, 1);
  assert.ok(env.swells[0].amount > 0);
});

test("night podium fires firework bursts; day does not add more on tick", () => {
  const day = boot();
  const dayApi = startPodium(day, { raceTimeOfDay: "day" }).api;
  const dayCount = day.Particles.count();
  dayApi.tick(1.2);
  assert.equal(dayApi.celebration().shots, 0);
  assert.ok(day.Particles.count() >= dayCount);

  const night = boot();
  const nightApi = startPodium(night, { raceTimeOfDay: "night" }).api;
  assert.equal(nightApi.celebration().plan.fireworks, 5);
  assert.equal(nightApi.celebration().shots, 1);
  nightApi.tick(1.2);
  assert.ok(nightApi.celebration().shots >= 2);
});

test("phone podium uses the reduced particle plan", () => {
  const env = boot({ mobile: true });
  const { api } = startPodium(env, { gfx: { isMobile: true, mobileTier: true } });
  const plan = api.celebration().plan;
  assert.equal(plan.mobile, true);
  assert.equal(plan.confetti, 10);
  assert.equal(plan.champagne, 8);
});

test("CONTINUE skip clears celebration particles", () => {
  const env = boot();
  const { api } = startPodium(env);
  assert.ok(env.Particles.count() > 0);
  api.finish("continue");
  assert.equal(api.celebration().live, false);
  assert.equal(env.Particles.count(), 0);
  assert.equal(env.PodiumBeat.visible(), false);
});

test("idle podium reset leaves unrelated pool particles in place", () => {
  const env = boot();
  env.Particles.confetti(0, 0, 0, [[0.9, 0.1, 0.1]], 8);
  const before = env.Particles.count();
  assert.ok(before > 0);
  const { api } = startPodium(env);
  api.reset();
  assert.equal(env.Particles.count(), 0, "reset after a live celebration still clears");

  env.Particles.confetti(0, 0, 0, [[0.2, 0.8, 0.1]], 8);
  const idle = env.Particles.count();
  assert.ok(idle > 0);
  api.reset();
  assert.equal(env.Particles.count(), idle, "idle reset must not wipe the shared pool");
});

test("ceremony skip from podium clears celebration particles", () => {
  const env = boot();
  const results = { hidden: true, dataset: {} };
  const order = threeCars();
  const G = {
    session: "race", practice: false, player: order[0],
    cars: order, els: { results }, netPlay: { active: () => false },
    gfx: { isMobile: false }, cssCol: () => "#f00",
    raceTimeOfDay: "day", track: { def: { night: false } },
  };
  const api = env.RaceCeremony.create(G, {
    resultsCam: () => ({ reset() {}, live: () => false, onFlag() { return false; }, startPodium() { return true; } }),
  });
  api.start(order, {});
  api.seek("podium");
  assert.equal(api.status().phase, "podium");
  assert.ok(env.Particles.count() > 0);
  assert.equal(api.skip(), true);
  assert.equal(env.Particles.count(), 0);
});

test("reduced motion skips celebration particles", () => {
  const env = boot({ TitleFx: { mode: () => "reduce" } });
  const { api } = startPodium(env, { raceTimeOfDay: "night" });
  assert.equal(api.celebration().plan.reduce, true);
  assert.equal(env.Particles.count(), 0);
  api.tick(1.2);
  assert.equal(env.Particles.count(), 0);
});

test("podium camera stays live on a phone; finish cut stays off", () => {
  const env = boot({ mobile: true });
  const car = { s: 0, x: 0, px: 1, py: 1, pz: 2, head: 0, speed: 0, finPos: 1 };
  const G = {
    player: car, cars: [car], dbgCam: null, netPlay: { active: () => false },
    gfx: { isMobile: true },
  };
  const cam = env.ResultsCam.create(G);
  assert.equal(cam.onFlag(), false);
  assert.equal(cam.startPodium(), true);
  assert.equal(cam.live(), true);
  assert.equal(cam.status().phase, "podium");
  assert.ok(G.dbgCam && G.dbgCam._resultsCam);
  cam.tick(1 / 30);
  assert.equal(cam.live(), true);
});

test("podium -> results: a phone or a shedding desktop stops drawing the world, desktop keeps its orbit (#14453)", () => {
  const run = (isMobile, tier) => {
    const env = boot({ mobile: isMobile });
    env.ctx.PerfGov = { tier: () => tier };
    const field = threeCars().map((c, i) => ({ s: 0, x: 0, px: i, py: 1, pz: 2, head: 0, speed: 0, ...c }));
    const G = {
      session: "race", practice: false, player: field[0], cars: field, dbgCam: null,
      els: { results: { hidden: true, dataset: {} } }, netPlay: { active: () => false },
      gfx: { isMobile }, cssCol: () => "#f00",
      camVantage: () => ({ eye: [0, 4, -10], target: [0, 1, 0], fov: 58 }),
    };
    const cam = env.ResultsCam.create(G);
    const api = env.RaceCeremony.create(G, { resultsCam: () => cam });
    api.start(G.cars, {});
    api.seek("podium");
    assert.equal(cam.status().phase, "podium", "the podium camera runs on every device");
    assert.equal(cam.live(), true);
    api.skip();
    assert.equal(api.status().phase, "results");
    cam.tick(1 / 30);
    return { live: cam.live(), world: api.needsWorldFrame(), dbg: G.dbgCam };
  };
  for (const [isMobile, tier] of [[true, 0], [false, 2]]) {
    const r = run(isMobile, tier);
    assert.equal(r.live, false, `mobile ${isMobile} tier ${tier}: camera released`);
    assert.equal(r.world, false, "no world frame needed behind the sheet");
    assert.equal(r.dbg, null);
  }
  const desk = run(false, 0);
  assert.equal(desk.live, true, "desktop keeps its orbit");
  assert.ok(desk.dbg && desk.dbg._resultsCam);
});

test("podium -> results in the rain: one clean world frame from the podium's camera, then the phone freezes (#14474)", () => {
  const env = boot({ mobile: true });
  env.ctx.PerfGov = { tier: () => 0 };
  const field = threeCars().map((c, i) => ({ s: 0, x: 0, px: i, py: 1, pz: 2, head: 0, speed: 0, ...c }));
  const G = {
    session: "race", practice: false, player: field[0], cars: field, dbgCam: null,
    els: { results: { hidden: true, dataset: {} } }, netPlay: { active: () => false },
    gfx: { isMobile: true }, cssCol: () => "#f00",
  };
  const cam = env.ResultsCam.create(G);
  let ends = 0;
  G.wxArc = { swapLive: () => ({}), viewRainfall: () => 1, endSession() { ends++; }, syncWetness() {} };
  env.ctx.GameAudio = { ...env.ctx.GameAudio, stopRain() {} };
  const api = env.RaceCeremony.create(G, { resultsCam: () => cam });
  env.RaceCeremony.want(true);
  assert.equal(env.RaceCeremony.holdWeather(G, {}), true);
  api.start(G.cars, {});
  env.RaceCeremony.showWeather(G);
  api.seek("podium");
  api.worldPresented();
  assert.equal(ends, 0, "the weather outlives every beat");
  api.skip();
  assert.equal(ends, 1, "and ends with the sheet");
  assert.equal(api.needsWorldFrame(), true, "the wet frame is redrawn");
  assert.equal(cam.live(), true, "from the podium's camera");
  api.worldPresented();
  assert.equal(api.needsWorldFrame(), false);
  assert.equal(cam.live(), false, "then the camera is released");
  assert.equal(G.dbgCam, null);
});

test("ceremony keeps a world frame through the podium beat", () => {
  const env = boot();
  const results = { hidden: true, dataset: {} };
  const G = {
    session: "race", practice: false, player: { retired: false },
    cars: threeCars(), els: { results }, netPlay: { active: () => false },
    gfx: { isMobile: true }, cssCol: () => "#f00",
  };
  const api = env.RaceCeremony.create(G, {
    resultsCam: () => ({ reset() {}, live: () => false, onFlag() { return false; }, startPodium() { return true; } }),
  });
  api.start(G.cars, {});
  api.seek("podium");
  assert.equal(api.status().phase, "podium");
  assert.equal(api.needsWorldFrame(), true);
});
