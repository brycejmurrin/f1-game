// ambient-env-override — which baked environment of the asset pack lights a session.
//
// Atmosphere.applyRaceSettings() copies the pack's environment (ambientSky/ambientGround/zenith/horizon) over the
// time-of-day base. It looks up "<track>|<tod>" then "*|<tod>" with DEFAULT already resolved to the circuit's DAY or
// NIGHT (#16156). A wildcard never replaces the warm dusk/dawn ambient (#6910), and a night session reads none.
//
// Run: node --test tests/unit/ambient-env-override.test.mjs  (npm run test:tooling-fast)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { fakeG } from "../helpers/fake-g.mjs";

import { ROOT } from "../helpers/root.mjs";
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

const ENV_WILD = { ambientSky: [0.369, 0.374, 0.386], ambientGround: [0.071, 0.092, 0.125],
                   skyZenith: [0.2, 0.3, 0.6], skyHorizon: [0.6, 0.6, 0.7] };
const ENV_EXACT = { ambientSky: [0.5, 0.2, 0.2], ambientGround: [0.2, 0.05, 0.05] };

// Boot atmosphere.js in a VM with the real knob defaults and the REAL Assets
// module (js/render/shared/assets.js), fed a manifest through its own loader:
// only the network is stubbed, so the "<track>|<tod>" -> "*|<tod>" lookup the
// rule depends on is the shipped one, not a copy of it.
async function run({ env, palette, tod = "default", night = false }) {
  const Math2 = Object.assign(Object.create(Math), { random: () => 0.5 });
  const sandbox = {
    Math: Math2, console,
    fetch: async () => ({ ok: true, json: async () => ({ env }) }),
    LampBake: { prebake: () => null, budget: () => 0, forTrack: () => null },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    window: {}, document: { getElementById: () => null },
  };
  vm.createContext(sandbox);
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/lighting/knobs.js", "js/render/shared/assets.js", "js/lighting/atmosphere.js"])
    vm.runInContext(read(f), sandbox, { filename: absSrc(f) });
  await vm.runInContext("Assets", sandbox).manifest();
  vm.runInContext("LightTune = { LT: LightKnobs.LT, buildTrackLights: () => [] };", sandbox);
  const G = fakeG({
    clamp: (v, a, b) => Math.min(b, Math.max(a, v)),
    // the atmosphere module writes these real G members (js/game.js declares them)
    _cloudBase: undefined, _ltBase: undefined, _ltFlash: 0, _ltNextT: 0, _lastFloodEmit: undefined,
    satAdjust: (c) => c, wxArc: { isWetRoad: () => false, isWetAt: () => false, seedDrizzle: () => {} }, isFloodActiveSession: () => false,
    _nightAmbientBand: () => 0, applyLightTune: () => {},
    // loadTrack seeds these once; applyRaceSettings only refines them.
    frame: { ambientSky: [0.3, 0.3, 0.3], ambientGround: [0.1, 0.1, 0.1], sunDir: [0, 1, 0], sunColor: [1, 1, 1], fogColor: [0.5, 0.5, 0.5] },
    frameSky: { zenith: [0.1, 0.2, 0.5], horizon: [0.6, 0.7, 0.8], sunDir: [0, 1, 0], sunColor: [1, 1, 1] },
    gfx: null, state: "menu",
    raceTimeOfDay: tod, raceWeather: "dry",
    track: { def: { id: "testtrack", night, palette } },
  });
  const Atmosphere = vm.runInContext("Atmosphere", sandbox);
  Atmosphere.create(G).applyRaceSettings();
  return G;
}

const PAL = { sunDir: [0.4, 0.7, 0.3], sunColor: [1, 0.95, 0.9], sun: [1, 0.95, 0.9],
              ambientSky: [0.26, 0.33, 0.50], ambientGround: [0.24, 0.19, 0.12],
              zenith: [0.1, 0.3, 0.8], horizon: [0.7, 0.8, 0.9] };

// #16156: DEFAULT is the circuit's explicit DAY (or NIGHT), so it reads that time's key and never one of its own.
test("DEFAULT on a day circuit takes the pack's day environment, exactly like an explicit day", async () => {
  const plain = (G) => JSON.parse(JSON.stringify({ frame: G.frame, sky: G.frameSky }));
  const env = { "*|day": ENV_WILD, "*|default": ENV_EXACT, "testtrack|default": ENV_EXACT };
  const bare = plain(await run({ env: {}, palette: PAL }));
  const auto = plain(await run({ env, palette: PAL }));
  assert.deepEqual(auto, plain(await run({ env, palette: PAL, tod: "day" })));
  assert.deepEqual(auto.frame.ambientSky, ENV_WILD.ambientSky, "the day key reached the frame");
  assert.deepEqual(bare, plain(await run({ env: { "*|default": ENV_WILD, "testtrack|default": ENV_EXACT }, palette: PAL })), "a |default key is never read");
});

test("DEFAULT fills in what the palette did not author from the resolved day key", async () => {
  const { ambientSky, ambientGround, ...noAmbient } = PAL;
  const bare = await run({ env: {}, palette: noAmbient });
  const wild = await run({ env: { "*|day": ENV_WILD }, palette: noAmbient });
  assert.notDeepEqual(bare.frame.ambientSky, ENV_WILD.ambientSky);
  assert.notDeepEqual(wild.frame.ambientSky, bare.frame.ambientSky, "the pack should supply ambientSky when the palette has none");
  assert.notDeepEqual(wild.frame.ambientGround, bare.frame.ambientGround, "the pack should supply ambientGround when the palette has none");
  assert.deepEqual(JSON.parse(JSON.stringify(wild.frame.ambientGround)), ENV_WILD.ambientGround);
});

test("on DEFAULT an exact <track>|day key overrides the wildcard, sky included (it is that circuit's measurement)", async () => {
  const bare = await run({ env: {}, palette: PAL });
  const key = { ...ENV_EXACT, skyZenith: [0.9, 0.1, 0.1], skyHorizon: [0.8, 0.2, 0.2] };
  const exact = await run({ env: { "*|day": ENV_WILD, "testtrack|day": key }, palette: PAL });
  assert.notDeepEqual(exact.frame.ambientSky, bare.frame.ambientSky, "the exact key did not override");
  assert.notDeepEqual(exact.frame.ambientGround, bare.frame.ambientGround, "the exact key did not override");
  assert.deepEqual([exact.frame.ambientSky, exact.frame.ambientGround], [ENV_EXACT.ambientSky, ENV_EXACT.ambientGround]);
  assert.deepEqual(exact.frameSky.zenith, [0.9, 0.1, 0.1]);
  assert.deepEqual(exact.frameSky.horizon, [0.8, 0.2, 0.2]);
  assert.notDeepEqual(bare.frameSky.zenith, exact.frameSky.zenith, "fixture: the key must change something");
});

test("on an explicit time of day the wildcard still replaces the formula base (nothing was authored there)", async () => {
  const bare = await run({ env: {}, palette: PAL, tod: "day" });
  const wild = await run({ env: { "*|day": ENV_WILD }, palette: PAL, tod: "day" });
  assert.notDeepEqual(wild.frame.ambientSky, bare.frame.ambientSky, "the day base is a formula, the pack should still refine it");
});

// Bryce's decision 2026-11-26 (#6910, "Keep warm dusk/dawn"): the wildcard env no
// longer replaces the formula ambient of an explicit dusk or dawn.
test("explicit dusk/dawn keep their warm formula ambient over the wildcard env (#6910)", async () => {
  const plain = (v) => JSON.parse(JSON.stringify(v));
  for (const tod of ["dusk", "dawn"]) {
    const bare = await run({ env: {}, palette: PAL, tod });
    const wild = await run({ env: { ["*|" + tod]: ENV_WILD }, palette: PAL, tod });
    assert.deepEqual(plain(wild.frame.ambientSky), plain(bare.frame.ambientSky), tod + " ambientSky");
    assert.deepEqual(plain(wild.frame.ambientGround), plain(bare.frame.ambientGround), tod + " ambientGround");
    assert.notDeepEqual(plain(bare.frame.ambientGround), ENV_WILD.ambientGround, "fixture: not vacuous");
    const exact = await run({ env: { ["*|" + tod]: ENV_WILD, ["testtrack|" + tod]: ENV_EXACT }, palette: PAL, tod });
    assert.deepEqual(plain(exact.frame.ambientGround), ENV_EXACT.ambientGround, tod + ": exact key still wins");
  }
});

test("a night session ignores the pack environment entirely (night ambient is near-black on purpose)", async () => {
  for (const [label, opts] of [["explicit night", { tod: "night" }], ["default on a night circuit", { tod: "default", night: true }]]) {
    const bare = await run({ env: {}, palette: PAL, ...opts });
    const withEnv = await run({ env: { "*|night": ENV_WILD, "*|default": ENV_WILD, "testtrack|night": ENV_EXACT, "testtrack|default": ENV_EXACT }, palette: PAL, ...opts });
    const plain = (v) => JSON.parse(JSON.stringify(v));   // arrays minted in different vm realms
    assert.deepEqual(plain(withEnv.frame.ambientSky), plain(bare.frame.ambientSky), label + ": ambientSky");
    assert.deepEqual(plain(withEnv.frame.ambientGround), plain(bare.frame.ambientGround), label + ": ambientGround");
    assert.deepEqual(plain(withEnv.frameSky.zenith), plain(bare.frameSky.zenith), label + ": zenith");
  }
});
