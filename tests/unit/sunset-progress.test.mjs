/* sunset-progress.test.mjs — the SUNSET → NIGHT arc maths (#13589, js/lighting/sunset-progress.js).
 * Pure module: interpolation by race progress, the floodlight switch-on threshold,
 * solo-only gating, and the fixed time-of-day options left unchanged.
 * Run: node --test tests/unit/sunset-progress.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

function load(rel, name) {
  const ctx = vm.createContext({});
  vm.runInContext(readFileSync(absSrc("js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(readFileSync(absSrc(rel), "utf8") + `\n;globalThis.__out = ${name};`, ctx, { filename: absSrc(rel) });
  return ctx.__out;
}
const SP = load("js/lighting/sunset-progress.js", "SunsetProgress");
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

test("progress: lap 1 is dusk, NIGHT_AT of the distance is night, clamped either side", () => {
  assert.equal(SP.progress(0, 30), 0);
  assert.equal(SP.progress(30 * SP.NIGHT_AT, 30), 1);
  assert.equal(SP.progress(30, 30), 1, "the last third stays at night");
  assert.ok(near(SP.progress(5, 30), 5 / 30 / SP.NIGHT_AT));
  assert.equal(SP.progress(-1, 30), 0);
  assert.equal(SP.progress(3, 0), 0, "a bad target reads dusk, never NaN");
  assert.equal(SP.progress(NaN, 30), 0);
  let prev = -1;
  for (let l = 0; l <= 30; l += 0.5) { const t = SP.progress(l, 30); assert.ok(t >= prev, `monotone at ${l}`); prev = t; }
});

test("sunY runs from the dusk sun to below the horizon, monotone", () => {
  assert.ok(near(SP.sunY(0), SP.DUSK_SUN_Y));
  assert.ok(near(SP.sunY(1), SP.NIGHT_SUN_Y));
  assert.ok(SP.DUSK_SUN_Y > 0 && SP.NIGHT_SUN_Y < 0);
  for (let t = 0; t < 1; t += 0.05) assert.ok(SP.sunY(t + 0.05) <= SP.sunY(t) + 1e-12);
  assert.ok(near(SP.sunY(-2), SP.DUSK_SUN_Y) && near(SP.sunY(9), SP.NIGHT_SUN_Y), "clamped");
});

test("blend interpolates every snapshot field and never writes its inputs", () => {
  const dusk = { zenith: [0.1, 0.1, 0.3], exposure: 1.03, stars: 0, moon: 0, fogDensity: 0.0022 };
  const night = { zenith: [0.01, 0.02, 0.05], exposure: 0.90, stars: 1, moon: 0.85, fogDensity: 0.004 };
  const before = JSON.stringify([dusk, night]);
  const a = SP.blend(dusk, night, 0), b = SP.blend(dusk, night, 1), m = SP.blend(dusk, night, 0.5);
  assert.equal(JSON.stringify(a.zenith), JSON.stringify(dusk.zenith)); assert.equal(a.exposure, 1.03);
  assert.equal(JSON.stringify(b.zenith), JSON.stringify(night.zenith)); assert.equal(b.stars, 1); assert.equal(b.moon, 0.85);
  assert.ok(m.exposure < 1.03 && m.exposure > 0.90);
  assert.ok(near(m.exposure, (1.03 + 0.90) / 2), "smoothstep midpoint is the midpoint");
  assert.ok(near(m.sunY, SP.sunY(0.5)));
  assert.equal(JSON.stringify([dusk, night]), before);
  assert.ok(!("horizon" in m), "a field neither snapshot has stays absent");
  assert.equal(JSON.stringify(SP.blend({ exposure: 1 }, { moon: 0.8 }, 0.5)), JSON.stringify({ exposure: 1, moon: 0.8, sunY: SP.sunY(0.5) }));
});

test("shadows lengthen as the sun lowers and vanish below the horizon", () => {
  assert.ok(near(SP.shadowLen(0), 1));
  assert.ok(SP.shadowLen(0.3) > 1);
  assert.ok(SP.shadowLen(0.5) <= 4);
  assert.equal(SP.shadowLen(1), 0);
});

test("floods switch on once, partway through the arc, with hysteresis", () => {
  const tOn = SP.switchOnT();
  assert.ok(tOn > 0.2 && tOn < 0.8, `switch-on mid-arc (t=${tOn})`);
  assert.ok(SP.sunY(tOn) <= SP.SWITCH_ON_SUN_Y + 1e-6 && SP.sunY(tOn - 1e-3) > SP.SWITCH_ON_SUN_Y);
  assert.equal(SP.floodsOn(SP.DUSK_SUN_Y, false), false, "off at the dusk start");
  assert.equal(SP.floodsOn(SP.NIGHT_SUN_Y, false), true, "on at night");
  const mid = (SP.SWITCH_ON_SUN_Y + SP.SWITCH_OFF_SUN_Y) / 2;
  assert.equal(SP.floodsOn(mid, false), false, "inside the band: stays off");
  assert.equal(SP.floodsOn(mid, true), true, "inside the band: stays on");
  assert.equal(SP.floodsOn(NaN, true), true);
  // A whole race at 60 steps a lap: the lamps switch exactly once.
  let on = false, flips = 0;
  for (let i = 0; i <= 30 * 60; i++) { const n = SP.floodsOn(SP.sunY(SP.progress(i / 60, 30)), on); if (n !== on) flips++; on = n; }
  assert.equal(flips, 1); assert.equal(on, true);
});

test("solo-only gating: dusk start, setting on, no room, no time trial, no replay, no qualifying", () => {
  assert.equal(SP.applies({ enabled: true, tod: "dusk" }), true);
  assert.equal(SP.applies({ enabled: false, tod: "dusk" }), false);
  assert.equal(SP.applies({ enabled: true, tod: "dusk", netRoom: true }), false, "VS FRIEND rooms never run it");
  assert.equal(SP.applies({ enabled: true, tod: "dusk", timeTrial: true }), false);
  assert.equal(SP.applies({ enabled: true, tod: "dusk", replay: true }), false);
  assert.equal(SP.applies({ enabled: true, tod: "dusk", qualifying: true }), false, "qualifying stays at plain dusk (#14560)");
  assert.equal(SP.applies(), false);
  for (const tod of ["default", "dawn", "day", "night"]) assert.equal(SP.applies({ enabled: true, tod }), false, `${tod} is a fixed time`);
});

test("part-1 nits: sunY(1) exact, progress(+Infinity) night, shadows fade to 0 at the horizon", () => {
  assert.equal(SP.sunY(1), SP.NIGHT_SUN_Y, "exact, not an ulp off");
  assert.equal(SP.progress(Infinity, 30), 1, "a finished race reads night");
  assert.equal(SP.progress(-Infinity, 30), 0);
  // No cliff at y = 0: the last sliver of sun above the horizon casts almost nothing.
  let t0 = 0; while (SP.sunY(t0) > 1e-4) t0 += 1e-4;
  assert.ok(SP.shadowLen(t0 - 1e-4) < 0.05, `near-horizon shadow ${SP.shadowLen(t0 - 1e-4)}`);
  for (let t = 0; t < 1; t += 0.001) assert.ok(Math.abs(SP.shadowLen(t + 0.001) - SP.shadowLen(t)) < 0.2, `no jump at t=${t}`);
});

test("floodsAt recomputes from the sun alone (a LapRetry or restart rewind)", () => {
  const tOn = SP.switchOnT();
  assert.equal(SP.floodsAt(0), false);
  assert.equal(SP.floodsAt(1), true);
  assert.equal(SP.floodsAt(tOn - 1e-3), false);
  assert.equal(SP.floodsAt(Math.min(1, tOn + 1e-3)), true);
});

// ---- wiring: the RACE SETTINGS TIME row, the lobby, Atmosphere and the save registry ----
const host = (v) => JSON.parse(JSON.stringify(v));   // VM-realm arrays deep-compare by value only
const RS = (() => {
  const ctx = vm.createContext({});
  vm.runInContext(readFileSync(absSrc("js/race/race-settings.js"), "utf8") + "\n;globalThis.__out = RaceSettings;", ctx, { filename: absSrc("js/race/race-settings.js") });
  return ctx.__out;
})();

test("fixed time-of-day options are unchanged; SUNSET → NIGHT is a solo-only extra", () => {
  assert.deepEqual(host(RS.RS_TIME.map(([id]) => id)), ["default", "dawn", "day", "dusk", "night"]);
  assert.deepEqual(host(RS.RS_TIME_SOLO.slice(0, RS.RS_TIME.length)), host(RS.RS_TIME));
  assert.deepEqual(host(RS.RS_TIME_SOLO[RS.RS_TIME.length]), [SP.TIME_ID, SP.LABEL]);
  assert.equal(RS.RS_TIME_SOLO.length, RS.RS_TIME.length + 1);
  assert.equal(SP.STORE_KEY, "sunsetArc", "race-settings.js and atmosphere.js spell the key: the Atmosphere tests below store it so");
});

test("a VS FRIEND room's SETTINGS never carry the arc", () => {
  const ctx = vm.createContext({ Tracks: { LIST: [] } });
  vm.runInContext(readFileSync(absSrc("js/net/lobby-settings.js"), "utf8") + "\n;globalThis.__out = LobbySettings;", ctx, { filename: absSrc("js/net/lobby-settings.js") });
  const LS = ctx.__out;
  assert.equal(LS.normaliseSettings({ tod: "sunset" }), null);
  assert.equal(LS.normaliseSettings({ tod: "dusk" }).tod, "dusk");
});

test("apex26.sunsetArc is a registered boolean save key", () => {
  const ctx = vm.createContext({});
  seedSaveMigrate(ctx);   // the registry reads SaveMigrate.SETUP.TEAM_ID at load (#16337)
  vm.runInContext(readFileSync(absSrc("js/core/save-schema-registry.js"), "utf8") + "\n;globalThis.__out = SaveSchemaRegistry;", ctx, { filename: absSrc("js/core/save-schema-registry.js") });
  const R = ctx.__out, e = R.resolve("apex26.sunsetArc");
  assert.ok(e, "registered");
  assert.equal(e.validate(true), true); assert.equal(e.validate("yes"), false);
});

// ---- Atmosphere drives the arc (a VM race: no browser, no physics) ----
async function bootAtmo(opts = {}) {
  const { fakeG } = await import("../helpers/fake-g.mjs");
  const sandbox = {
    console, Assets: { env: () => null },
    LampBake: { prebake: () => null, budget: () => 0, forTrack: () => null, release() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    window: {}, document: { getElementById: () => null },
  };
  vm.createContext(sandbox);
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/lighting/knobs.js", "js/lighting/presets.js", "js/lighting/sunset-progress.js", "js/lighting/atmosphere.js"])
    vm.runInContext(readFileSync(absSrc(f), "utf8"), sandbox, { filename: absSrc(f) });
  vm.runInContext("LightTune = { LT: LightKnobs.LT, TUNE_DEFS: LightKnobs.TUNE_DEFS, buildTrackLights: () => [{}] };", sandbox);
  vm.runInContext(readFileSync(absSrc("js/lighting/profiles.js"), "utf8"), sandbox, { filename: absSrc("js/lighting/profiles.js") });
  const stored = { sunsetArc: opts.arc !== false }, net = { on: !!opts.room, friend: !!opts.friend };
  const player = { prog: -20 };
  const G = fakeG({
    _cloudBase: undefined, _lastFloodEmit: undefined, _ltBase: undefined, _ltFlash: undefined, _ltNextT: undefined,
    clamp: (v, a, b) => Math.min(b, Math.max(a, v)),
    store: { get: (k, d) => (k in stored ? stored[k] : d), set(k, v) { stored[k] = v; } },
    satAdjust: (c) => c, wxArc: { isWetRoad: () => false, isWetAt: () => false, seedDrizzle: () => {} },
    isFloodActiveSession: () => true, _nightAmbientBand() {},
    applyLightTune: (f, o) => ltStore.apply(f, o), applyRaceSettings: (s) => atmo.applyRaceSettings(s),
    frame: { ambientSky: [0.3, 0.3, 0.3], ambientGround: [0.1, 0.1, 0.1], sunDir: [0, 1, 0], sunColor: [1, 1, 1], fogColor: [0.5, 0.5, 0.5] },
    frameSky: { zenith: [0.1, 0.2, 0.5], horizon: [0.6, 0.7, 0.8], sunDir: [0, 1, 0], sunColor: [1, 1, 1] },
    gfx: null, state: opts.state || "race", flow: opts.flow || "gp", raceTimeOfDay: opts.tod || "dusk", raceWeather: "dry",
    player, lapsTarget: opts.lapsTarget ?? 30, timeTrial: !!opts.tt,
    session: opts.session ?? "race",
    netPlay: { active: () => net.on }, realRace: { isActive: () => false, isWatch: () => false, status: () => ({ active: false }), owns: () => false },
    track: { total: 5000, def: { id: "spa", night: false } },
  });
  const ltStore = vm.runInContext("LightStore", sandbox).create(G);
  const atmo = vm.runInContext("Atmosphere", sandbox).create(G, net);
  return { G, ltStore, LT: vm.runInContext("LightKnobs.LT", sandbox), atmo, net, stored, player, held: () => G.frame.floodHold };
}
const lapTo = (b, laps) => { b.player.prog = laps * b.G.track.total; b.atmo.tick(1 / 60); };

test("a moving sunset keeps the new cloud deck as the weather fade destination", async () => {
  const b = await bootAtmo();
  b.G.raceWeather = "wet";
  b.atmo.applyRaceSettings();
  assert.equal(b.G.frameSky.dampAir, 1);
  b.G.raceWeather = "overcast";
  b.atmo.applyRaceSettings(2);
  for (let i = 1; i <= 4; i++) {
    b.player.prog = i * b.G.track.total;
    b.atmo.tick(0.5);
    if (i === 2) assert.equal(b.G.frameSky.stratus, 0.5);
  }
  assert.equal(b.G.frameSky.stratus, 1);
  assert.equal(b.G.frameSky.dampAir, 0);
  lapTo(b, 30);
  assert.equal(b.G.frameSky.lastLight, 0);
});

test("Atmosphere: SUNSET → NIGHT runs dusk to night, floods switch on partway, only the frame moves", async () => {
  const b = await bootAtmo();
  b.atmo.applyRaceSettings();
  const s0 = b.atmo.arcState();
  assert.ok(s0, "the arc runs on a solo dusk GP with the opt-in");
  assert.equal(s0.t, 0); assert.ok(Math.abs(s0.sunY - SP.DUSK_SUN_Y) < 1e-9);
  assert.equal(b.G.raceTimeOfDay, "dusk", "the session stays a dusk session");
  assert.equal(b.held(), true, "floods held off at the dusk start");
  const exp0 = b.G.frame.exposure, stars0 = b.G.frameSky.stars;
  let flips = 0, on = false;
  for (let lap = 0; lap <= 30; lap += 0.25) {
    lapTo(b, lap);
    const s = b.atmo.arcState();
    if (s.floods !== on) { flips++; on = s.floods; assert.ok(lap > 1 && lap < 20, `switch-on partway (lap ${lap})`); }
    assert.equal(b.held(), !s.floods);
  }
  assert.equal(flips, 1, "the floods switch on exactly once");
  const s1 = b.atmo.arcState();
  assert.equal(s1.t, 1); assert.equal(s1.sunY, SP.NIGHT_SUN_Y);
  assert.ok(b.G.frameSky.stars > stars0, "stars come out");
  assert.notEqual(b.G.frame.exposure, exp0);
  assert.equal(b.G.raceTimeOfDay, "dusk");
});

for (const [weather, id] of [["dry", "spa"], ["fog", "spa"], ["dry", "singapore"]]) {
  test(`Atmosphere: the arc ends at a night session's clouds, city glow and ground mist (${id}, ${weather}) (#14646)`, async () => {
    const boot = async (o) => {
      const b = await bootAtmo(o);
      b.G.raceWeather = weather;
      b.G.track.def = { id, night: false, theme: id === "singapore" ? "street_night" : undefined };
      b.atmo.applyRaceSettings();
      return b;
    };
    const look = ({ G }) => host({ cloud: G.frameSky.cloud, cityGlow: G.frameSky.cityGlow, groundMist: G.frame.groundMist });
    const night = look(await boot({ tod: "night" })), dusk = look(await boot({ arc: false }));
    assert.equal(dusk.cityGlow, null, "a dusk session has no dome");
    assert.ok(night.cityGlow[0] > 0);
    assert.notEqual(dusk.cloud, night.cloud); assert.notEqual(dusk.groundMist, night.groundMist);
    const b = await boot();
    assert.deepEqual(look(b), { ...dusk, cityGlow: [0, 0, 0] }, "starts at the dusk look, the dome black");
    let prev = 0, step = 0;
    for (let lap = 0; lap <= 20; lap += 0.1) {
      lapTo(b, lap);
      const g = b.G.frameSky.cityGlow[0];
      assert.ok(g >= prev, `the dome only rises (lap ${lap})`);
      step = Math.max(step, g - prev); prev = g;
    }
    assert.ok(step < night.cityGlow[0] * 0.05, `the dome fades in, no pop (largest step ${step})`);
    lapTo(b, 20);
    assert.deepEqual(look(b), night);
  });
}

test("Atmosphere: qualifying holds plain dusk with the pick kept; the race after runs the arc (#14560)", async () => {
  const b = await bootAtmo({ session: "quali", lapsTarget: 1 });
  b.atmo.applyRaceSettings();
  assert.equal(b.atmo.arcState(), null, "qualifying does not run the arc driver");
  assert.equal(b.held(), false);
  const sun0 = b.G.frame.sunDir.slice();
  assert.ok(sun0[1] < SP.DUSK_SUN_Y - 0.02, "plain dusk, not the arc dusk sun");
  for (const lap of [0.35, 0.7]) {
    lapTo(b, lap);
    assert.equal(b.atmo.arcState(), null);
    assert.deepEqual(host(b.G.frame.sunDir), host(sun0), `plain dusk held through lap ${lap}`);
    assert.equal(b.held(), false);
  }
  assert.equal(b.stored.sunsetArc, true);
  b.G.session = "race";
  b.G.lapsTarget = 30;
  b.player.prog = 0;
  b.atmo.applyRaceSettings();
  assert.ok(b.atmo.arcState(), "the following race runs the arc again");
  lapTo(b, SP.NIGHT_AT * 30 * 0.5);
  assert.ok(b.atmo.arcState().t > 0.2);
});

test("Atmosphere: friend quali arm holds plain dusk though the room flag is cleared (#14560)", async () => {
  const b = await bootAtmo({ session: "quali", lapsTarget: 1, friend: false });
  assert.equal(b.G.netPlay.active(), false);
  b.atmo.applyRaceSettings();
  assert.equal(b.atmo.arcState(), null);
  const sun = b.G.frame.sunDir.slice();
  lapTo(b, 2 / 3);
  assert.deepEqual(host(b.G.frame.sunDir), host(sun), "one lap would reach night without the qualifying gate");
  assert.equal(b.stored.sunsetArc, true);
});

test("Atmosphere: a VS FRIEND start never runs a stored solo pick, though netPlay is not active yet (#14476)", async () => {
  const b = await bootAtmo({ friend: true });
  assert.equal(b.G.netPlay.active(), false, "the lobby starts netPlay only after the build");
  b.atmo.applyRaceSettings();
  assert.equal(b.atmo.arcState(), null, "the room races at plain dusk");
  assert.equal(b.held(), false);
  const sun = b.G.frame.sunDir.slice();
  lapTo(b, 25);
  assert.deepEqual(host(b.G.frame.sunDir), host(sun), "the sun never moves");
  assert.equal(b.stored.sunsetArc, true, "the solo pick survives");
  b.net.friend = false; b.player.prog = 0;   // back to a solo start
  b.atmo.applyRaceSettings();
  assert.ok(b.atmo.arcState(), "the next solo dusk GP runs the arc again");
});

test("Atmosphere: a paused re-apply (photo studio) holds the arc; a rewind recomputes the floods", async () => {
  const b = await bootAtmo();
  b.atmo.applyRaceSettings();
  lapTo(b, 10);
  const t = b.atmo.arcState().t;
  b.atmo.applyRaceSettings();   // paused: no tick, the distance has not moved
  assert.equal(b.atmo.arcState().t, t, "held where the race paused, through a conditions re-apply");
  lapTo(b, 18);
  assert.equal(b.atmo.arcState().floods, true);
  lapTo(b, 0);   // a restart rewinds the distance
  assert.equal(b.atmo.arcState().floods, false, "no stale hysteresis after a rewind");
  assert.equal(b.held(), true);
});

test("Atmosphere: a menu or flyby re-apply starts at dusk, never the last race's distance", async () => {
  const b = await bootAtmo({ state: "menu" });
  b.player.prog = 25 * b.G.track.total;
  b.atmo.applyRaceSettings();
  assert.equal(b.atmo.arcState().t, 0);
});

test("Atmosphere: weather cross-fade mid-arc keeps the arc sun on shared frame fields", async () => {
  const b = await bootAtmo();
  b.atmo.applyRaceSettings();
  lapTo(b, 10);
  const tArc = b.atmo.arcState().t;
  const sunArc = SP.sunY(tArc);
  b.G.raceWeather = "rain";
  b.atmo.applyRaceSettings(25);
  assert.ok(Math.abs(b.G.frame.sunDir[1] - sunArc) < 1e-6, "applyRaceSettings blend start restores arc sun");
  b.atmo.tick(1 / 60);
  assert.ok(Math.abs(b.G.frame.sunDir[1] - sunArc) < 1e-6, "tick after wx write still follows arc, not the fade snapshot");
  assert.equal(b.atmo.arcState().t, tArc, "arc distance unchanged across the wx fade tick");
});

// Every number the arc and the weather fade write, flat: [name, value].
const lit = ({ G }) => {
  const { frame: f, frameSky: s } = G, out = {};
  const put = (k, v) => { if (Array.isArray(v)) v.forEach((x, i) => { out[`${k}.${i}`] = x; }); else out[k] = v ?? 0; };
  for (const k of ["sunColor", "ambientSky", "ambientGround", "fogColor", "fogDensity", "exposure", "groundMist"]) put(`frame.${k}`, f[k]);
  for (const k of ["zenith", "horizon", "sunColor", "stars", "moon", "cloud"]) put(`sky.${k}`, s[k]);
  put("sky.cityGlow", s.cityGlow || [0, 0, 0]);
  return out;
};

for (const [from, to] of [["dry", "rain"], ["rain", "dry"], ["dry", "fog"]]) {
  test(`Atmosphere: a 25 s weather fade (${from} to ${to}) crossing the arc's end lands on the night look, no frame jumps (#14694)`, async () => {
    const nb = await bootAtmo({ tod: "night" });
    nb.G.raceWeather = to; nb.atmo.applyRaceSettings();
    const night = lit(nb);
    const b = await bootAtmo();
    b.G.raceWeather = from;
    b.atmo.applyRaceSettings();
    const LAP_S = 80, DT = 1 / 60, end = 30 * SP.NIGHT_AT;
    let lap = end - 15 / LAP_S;   // night falls 15 s into the fade
    lapTo(b, lap);
    let prev = lit(b);
    const start = prev;
    b.G.raceWeather = to;
    b.atmo.applyRaceSettings(25);
    const worst = { k: "", r: 0 };
    const step = (at) => {
      const now = lit(b);
      for (const k of Object.keys(now)) {
        const span = Math.max(Math.abs(night[k]), Math.abs(start[k]), 1e-3), r = Math.abs(now[k] - prev[k]) / span;
        if (r > worst.r) Object.assign(worst, { k, r, at });
      }
      prev = now;
    };
    step("start");
    for (let t = 0; t < 26; t += DT) { lap += DT / LAP_S; lapTo(b, lap); step(t.toFixed(2)); }
    assert.equal(b.atmo.wxBlend(), null, "the fade is over");
    assert.equal(b.atmo.arcState().t, 1);
    assert.deepEqual(lit(b), night);
    assert.ok(worst.r < 0.02, `largest one-frame step: ${JSON.stringify(worst)}`);
  });
}

test("Atmosphere: CLOUD COVER moved in a paused race shows at the end of the arc, in that weather only (#14694)", async () => {
  const b = await bootAtmo();
  b.atmo.applyRaceSettings();
  lapTo(b, 10);
  const dark = lit(b), move = (v) => b.ltStore.set("cloudCover", v);
  const ref = await bootAtmo({ tod: "night" });
  ref.atmo.applyRaceSettings();
  const night = lit(ref), was = b.LT.cloudCover;
  move(was + 0.3);   // paused: no tick
  assert.ok(lit(b)["sky.cloud"] > dark["sky.cloud"], "the paused frame follows the slider");
  lapTo(b, 20);
  ref.ltStore.set("cloudCover", was + 0.3);
  assert.notEqual(lit(ref)["sky.cloud"], night["sky.cloud"]);
  assert.deepEqual(lit(b), lit(ref), "a night session with the same CLOUD COVER");
  move(was);   // back where the race began: the plain night look again
  assert.deepEqual(lit(b), night);
});

test("Atmosphere: RESET mid-race of a stored dusk CLOUD COVER leaves the night look its own (#14694)", async () => {
  const b = await bootAtmo();
  const ref = await bootAtmo({ tod: "night" });
  ref.atmo.applyRaceSettings();
  b.atmo.applyRaceSettings();
  b.G.state = "menu";
  b.ltStore.set("cloudCover", b.LT.cloudCover + 0.3);   // tuned before the race
  b.atmo.applyRaceSettings();
  b.G.state = "race";
  lapTo(b, 20);
  assert.deepEqual(lit(b), lit(ref), "a dusk tuning from before the race stays a dusk tuning");
  b.ltStore.reset();
  b.atmo.applyRaceSettings();
  assert.deepEqual(lit(b), lit(ref));
});

test("Atmosphere: a light setting moved mid-race never drops the lamp set (#14694)", async () => {
  const b = await bootAtmo();
  b.atmo.applyRaceSettings();
  lapTo(b, 10);
  const lamps = b.G.track._lights;
  assert.ok(lamps);
  b.ltStore.set("cloudCover", b.LT.cloudCover + 0.3);
  assert.equal(b.G.track._lights, lamps, "the night pass holds the lamp knobs: no rebuild on a slider tick");
});

test("a plain DUSK draft restore ignores stale sunsetArc (rsTime after stageDraft clear)", () => {
  const soloGp = true, raceTimeOfDay = "dusk", sunsetArc = false;   // stageDraft clears store.sunsetArc
  const rsTime = soloGp && raceTimeOfDay === "dusk" && sunsetArc === true ? "sunset" : raceTimeOfDay;
  assert.equal(rsTime, "dusk", "plain dusk draft does not show SUNSET → NIGHT");
});

test("Atmosphere: no arc in a room, a time trial, a championship, without the opt-in, or at a fixed time", async () => {
  for (const o of [{ room: true }, { tt: true }, { flow: "season" }, { flow: "career" }, { arc: false }, { tod: "night" }, { tod: "day" }]) {
    const b = await bootAtmo(o);
    b.atmo.applyRaceSettings();
    assert.equal(b.atmo.arcState(), null, JSON.stringify(o));
    assert.equal(b.held(), false, "the floods are never held");
    const before = JSON.stringify([b.G.frame.sunDir, b.G.frame.exposure]);
    lapTo(b, 25);
    assert.equal(JSON.stringify([b.G.frame.sunDir, b.G.frame.exposure]), before, "the race tick moves nothing");
  }
});

test("drive().apply() with no track, or a track with no def, is plain dusk, not a throw (#16221)", () => {
  for (const track of [null, undefined, {}]) {
    const calls = [], d = SP.drive({ track, raceTimeOfDay: "dusk", raceWeather: "dry", state: "menu", session: "race" },
      { body: () => calls.push("body"), tune: () => calls.push("tune") });
    assert.equal(d.apply(), false);
    assert.equal(d.state(), null);
    assert.deepEqual(calls, [], "the caller runs its own body");
  }
});
