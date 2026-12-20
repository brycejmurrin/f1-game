import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

// Live js-debugger sweep (#2586): non-finite hook arguments wrote NaN into the player / camera / career.
function loadApex(G, extra) {
  const context = vm.createContext(Object.assign({
    CamModes: { CAM_MODES: [{ id: "chase" }, { id: "cockpit" }] }, LightTune: { TUNE_DEFS: [], LT: {} },
    AgentView: { create: () => ({}) },
  }, extra));
  context.window = context.window || context;   // simSteps banks through PhysicsConsts.fixedStep
  vm.runInContext(fs.readFileSync(new URL("../../js/physics/consts.js", import.meta.url), "utf8"), context, { filename: absSrc("js/physics/consts.js") });
  vm.runInContext(fs.readFileSync(new URL("../../js/agent/apex-net.js", import.meta.url), "utf8"), context);
  vm.runInContext(fs.readFileSync(new URL("../../js/agent/agent-race.js", import.meta.url), "utf8"), context, { filename: absSrc("js/agent/agent-race.js") });
  for (const f of ["apex-cam.js", "apex-track.js", "apex-lobby.js"])
    vm.runInContext(fs.readFileSync(new URL("../../js/agent/" + f, import.meta.url), "utf8"), context);
  vm.runInContext(fs.readFileSync(new URL("../../js/agent/apex.js", import.meta.url), "utf8"), context);
  return vm.runInContext("ApexApi", context).create(G);
}

test("jump() refuses non-finite arguments before touching the player", () => {
  const player = { prog: 100, s: 100, speed: 5, x: 0 };
  const api = loadApex({ player, track: { total: 5000 } });
  for (const bad of [[Infinity], ["x"], [{}], [0.5, NaN], [0.5, 10, Infinity]])
    assert.equal(api.jump(...bad), false, JSON.stringify(bad));
  assert.deepEqual(player, { prog: 100, s: 100, speed: 5, x: 0 });
});

test("camera() rejects NaN and fractional indices without calling setCamMode", () => {
  const calls = [];
  const api = loadApex({ track: {}, camMode: 0, setCamMode: (i) => calls.push(i) });
  for (const bad of [NaN, 1.5, -1, 2, "nope"]) assert.equal(api.camera(bad), false, String(bad));
  assert.deepEqual(calls, []);
  api.camera("cockpit");
  assert.deepEqual(calls, [1]);
});

test("careerGrant() maps a non-finite amount to the default grant", () => {
  const got = [];
  const api = loadApex({ track: {} }, { Career: { grant: (n) => { got.push(n); return 1; } } });
  for (const v of [Infinity, NaN, "x"]) api.careerGrant(v);
  api.careerGrant(250);
  // A finite 0 or negative passes through, so Career.grant refuses it (#7366)
  // instead of granting the default.
  api.careerGrant(0); api.careerGrant(-5);
  assert.deepEqual(got, [undefined, undefined, undefined, 250, 0, -5]);
});

test("setSpeed / spin / nudge / aim / setLap refuse non-finite input and leave the player alone", () => {
  const player = { px: 0, speed: 10, head: 1, vLat: 0, lap: 2, s: 0 };
  const before = { ...player };
  const api = loadApex({ player, track: { total: 100 }, cars: [] }, { Tracks: { sample: () => {} } });
  assert.equal(api.setSpeed(), false); assert.equal(api.setSpeed(NaN), false);
  assert.equal(api.spin(), false); assert.equal(api.spin(Infinity), false);
  assert.equal(api.nudge(Infinity), false); assert.equal(api.nudge(0, NaN), false);
  assert.equal(api.aim(Infinity), false);
  assert.equal(api.setLap(Infinity), false);
  assert.deepEqual(player, before);
  assert.equal(api.rivals(-1).length, 0);
});

test("act()/step() fall back to one 1/60 s step on non-finite dt/n instead of update(NaN) or looping forever", () => {
  const dts = [];
  const G = { player: { px: 0 }, track: {}, cars: [], state: "race", update: (d) => dts.push(d), syncRenderAnchors: () => {} };
  const api = loadApex(G, { AgentView: { create: () => ({}), syncRenderAnchors: () => {}, obs: () => ({}) } });
  api.step(NaN, Infinity); api.step(-1, NaN); api.step(0.5, 2);
  // step(dt, n) runs dt*n as whole 1/60 s steps (the game's only physics step, W25 row 9): 0.5 x 2 = 60 of them.
  assert.equal(dts.length, 62);
  assert.ok(dts.every((d) => d === 1 / 60), JSON.stringify(dts.slice(0, 4)));
});

const PARTS_STUB = { CATALOG: [{ id: "aero", options: [{ id: "a" }] }, { id: "brakes", options: [{ id: "carbon" }] }] };

test("reset() / seed() / garageParts() refuse non-finite or non-string input before mutating", () => {
  let owners = 0, saved = null;
  const player = { prog: 7 };
  const G = { player, track: { total: 100 }, seed: 5, resetEpisodeOwners: () => { owners++; },
    setupPreviewOn: true, teamIdx: 0, getTeamParts: () => ({ aero: "a" }), saveTeamParts: (t, p) => { saved = p; },
    buildSetup: () => {} };
  const api = loadApex(G, { Teams: { LIST: [{ id: "t" }] }, Parts: PARTS_STUB });
  for (const bad of [[Infinity], [0, NaN], [0, 1, "x"], [0, 1, 0, NaN]]) assert.equal(api.reset(...bad), false);
  assert.equal(owners, 0); assert.equal(player.prog, 7);
  api.seed(NaN); api.seed("x"); assert.equal(G.seed, 5);
  api.seed(9); assert.equal(G.seed, 9);
  api.garageParts({ aero: Infinity, engine: {}, brakes: "carbon" });
  assert.deepEqual({ ...saved }, { aero: "a", brakes: "carbon" });
});

// #11371 H3: saveTeamParts stores as-is, so an unknown category or option must be refused before it.
test("garageParts() refuses an unknown category or option and leaves the stored parts alone", () => {
  let saves = 0;
  const G = { player: {}, track: {}, setupPreviewOn: true, teamIdx: 0, getTeamParts: () => ({ aero: "a" }),
    saveTeamParts: () => { saves++; }, buildSetup: () => {} };
  const api = loadApex(G, { Teams: { LIST: [{ id: "t" }] }, Parts: PARTS_STUB });
  assert.deepEqual({ ...api.garageParts({ wing: "zzz" }) }, { ok: false, error: "unknown_part", cat: "wing", id: "zzz" });
  assert.deepEqual({ ...api.garageParts({ brakes: "carbon", aero: "zzz" }) }, { ok: false, error: "unknown_part", cat: "aero", id: "zzz" });
  assert.equal(saves, 0);
  assert.equal(api.garageParts({ brakes: "carbon" }).ok, true);
  assert.equal(saves, 1);
});

test("go() refuses when no race() built a player and grid (#2532)", () => {
  const G = { player: null, cars: [], track: {}, state: "menu", raceT: 0 };
  const api = loadApex(G);
  assert.equal(api.go(), false);
  assert.equal(G.state, "menu");
  assert.equal(G.raceT, 0);
});

test("go() still starts a built race", () => {
  const G = { player: { px: 0 }, cars: [{}], track: {}, state: "countdown", raceT: 0, lightsLit: 5, flyingStart: null, els: { lights: { hidden: false, children: [] } } };
  G.cmd = { setState: (s) => { G.state = s; } };   // U2.4: state is owned by game.js; the stub supplies the command
  const api = loadApex(G);
  assert.equal(api.go(), "race");
  assert.equal(G.raceT, 0.5);
});

test("hudSecFlash() answers no_seam without GameHud.secFlash and passes its value through when present", () => {
  const G = { player: { px: 0 }, track: {}, cars: [] };
  const bare = loadApex(G, {});
  assert.equal(bare.hudSecFlash().error, "no_seam");
  const value = { flash: [0, 0.35, 0], last: 1, raceT: 42 };
  const seam = loadApex(G, { GameHud: { secFlash: () => value } });
  assert.equal(seam.hudSecFlash(), value);
});

test("hudFitSettled() answers no_seam without HudFit.fitSettled and passes its value through (#14061)", () => {
  const G = { player: { px: 0 }, track: {}, cars: [] };
  const bare = loadApex(G, {});
  assert.equal(bare.hudFitSettled().error, "no_seam");
  assert.equal(bare.hudFitSettled().settled, false);
  const value = { ok: true, settled: true, dirty: false, settleTimer: false, pending: false, sinceFitMs: 3100 };
  const seam = loadApex(G, { HudFit: { fitSettled: () => value } });
  assert.equal(seam.hudFitSettled(), value);
});

// #11521: four hook edges from hunt #11363 (H1-H5).
test("previewCam() refuses an empty-string frac, speed or lat (+\"\" is 0)", () => {
  const G = { track: { total: 5000 }, dbgCam: null };
  const api = loadApex(G);
  for (const args of [["chase", ""], ["chase", 0.4, "", 0], ["chase", 0.4, 60, ""]]) {
    const r = api.previewCam(...args);
    assert.equal(r.ok, false, JSON.stringify(args));
    assert.equal(r.error, "bad_argument", JSON.stringify(args));
  }
  assert.equal(G.dbgCam, null);
});

test("studio(false) keeps an ambient that changed while the rig was armed", () => {
  const sky0 = [0.1, 0.1, 0.1], gnd0 = [0.2, 0.2, 0.2];
  const G = { track: {}, frame: { ambientSky: sky0, ambientGround: gnd0 } };
  const api = loadApex(G);
  api.studio();
  assert.notEqual(G.frame.ambientSky, sky0, "the rig mixes the ambient");
  api.studio(false);
  assert.equal(G.frame.ambientSky, sky0, "an untouched frame restores the session ambient");
  assert.equal(G.frame.ambientGround, gnd0);
  api.studio();
  const sky1 = [0.5, 0.4, 0.3], gnd1 = [0.3, 0.3, 0.3];   // a track load / lighting preset in between
  G.frame.ambientSky = sky1; G.frame.ambientGround = gnd1;
  api.studio(false);
  assert.equal(G.frame.ambientSky, sky1, "the new ambient survives");
  assert.equal(G.frame.ambientGround, gnd1);
  assert.equal(G._studioRig, null);
});

test("garageTeam() refuses a team whose seats are all taken by peers", () => {
  const set = [];
  const G = {
    track: {}, setupPreviewOn: true, teamIdx: 0, driverIdx: 0,
    peerSeats: () => [{ team: "b", driver: 0 }, { team: "b", driver: 1 }],
    store: { set: (k, v) => set.push([k, v]) }, buildSetup: () => set.push("build"), tickUi: () => {},
  };
  const Teams = { LIST: [{ id: "a", name: "A", drivers: [{}, {}] }, { id: "b", name: "B", drivers: [{}, {}] }] };
  const api = loadApex(G, { Teams });
  assert.deepEqual({ ...api.garageTeam("b") }, { ok: false, error: "seat_taken", id: "b", seat: 1 });
  assert.equal(api.garageTeam("b", 0).error, "seat_taken", "an explicit taken seat is refused too");
  assert.equal(G.teamIdx, 0); assert.equal(G.driverIdx, 0);
  assert.deepEqual(set, []);
});

test("turnProbe(): a relay after an ICE error reads ok:true with the error as a warning", async () => {
  class PC {
    constructor() { PC.last = this; }
    createDataChannel() {}
    createOffer() { return { then: () => ({ catch: () => {} }) }; }
    close() {}
  }
  const NetTransport = { iceServers: () => [{ urls: "turn:relay.example:3478", username: "u", credential: "c" }] };
  const api = loadApex({ track: {} }, { RTCPeerConnection: PC, NetTransport, setTimeout, clearTimeout, Log: { warn() {} } });
  const p = api.turnProbe(1000);
  PC.last.onicecandidateerror({ errorCode: 701, errorText: "STUN host lookup received error." });
  PC.last.onicecandidate({ candidate: { candidate: "candidate:1 1 udp 1 203.0.113.5 5000 typ relay raddr 0.0.0.0 rport 0" } });
  PC.last.onicecandidate({ candidate: null });
  const r = await p;
  const row = r.servers[0];
  assert.equal(row.ok, true);
  assert.equal(row.relay, 1);
  assert.equal("error" in row, false);
  assert.equal(row.warning, "ice_701 STUN host lookup received error.");
  assert.equal(r.ok, true);
});

test("ApexBridge no longer exports READ_CMDS (isRead is the predicate)", () => {
  const context = vm.createContext({});   // no window/location: boot() stays idle
  for (const f of ["js/core/mat4.js", "js/agent/bridge-link.js", "js/agent/apex-bridge.js"])
    vm.runInContext(fs.readFileSync(new URL("../../" + f, import.meta.url), "utf8"), context, { filename: absSrc(f) });
  const bridge = vm.runInContext("ApexBridge", context);
  assert.equal("READ_CMDS" in bridge, false);
  assert.equal(bridge.isRead({ cmd: "ping" }), true);
});
