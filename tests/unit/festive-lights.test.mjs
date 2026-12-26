// festive-lights — strings of coloured bulbs on every circuit (#15115, js/track/scenery/festive-lights.js).
//
// For EVERY circuit in Tracks.LIST the real track build runs in a VM three times (ON, ON again, OFF):
//   * ON hangs at least one string and stays inside the build's budget and the module's CAP,
//   * no bulb is over the road or in the pit lane (measured here from the centreline, not by the
//     engine's own guard),
//   * two ON builds hang the same bulbs,
//   * OFF hangs none: no festive node or model in the TrackGraph, and the graph's other nodes are
//     the ON build's, in order (the pass only appends),
//   * the lamp registry (track.lampPosts) is the same ON and OFF.
// AUTO is the date rule through the injected clock, and never lights a build under automation.
// ~3 builds a circuit (group node-slow). The circuits are shared out over WORKERS threads, each with its own VM
// context; every check runs in a worker and the main thread reports it under the circuit's own test name.
// The build context is NOT instrumented: the harness's `prims` records pin every build's whole geometry
// (track-build-vm.cjs trim()), and 156 builds of that thrash the GC (197 s of builds against 103 s on an idle
// 4-core box). Each build's buffers are released once read. Serial and trimmed the file takes ~100 s there; the
// merge train's fold gives a car's own test 180 s (merge-train.mjs foldGuards), which the first version missed.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require("../../tools/lib/track-build-vm.cjs");
const { loadJs } = require("../../tools/lib/game-vm.cjs");

const env = buildContext({ instrument: false });
const F = env.sandbox.SceneryFestive;
const build = (def, mode) => {
  F.force(mode);
  try { return env.Tracks.build(def, { night: true }); } finally { F.force(null); }
};
const festiveNode = (nd) => !!(nd.meta && nd.meta.kind === "festive");
const nodeSig = (nd) => nd.model + "@" + nd.o.map((v) => v.toFixed(3)).join(",");

// The first bulb standing on tarmac or in the pit lane, or null. The nearest centreline node decides.
function onRoadOrPit(track, pos) {
  const { n, px, py, pz, hw, rx, rz } = track, pit = track.pit;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    let best = -1, bd = Infinity;
    for (let k = 0; k < n; k++) {
      const d = (x - px[k]) * (x - px[k]) + (z - pz[k]) * (z - pz[k]);
      if (d < bd) { bd = d; best = k; }
    }
    const lat = (x - px[best]) * rx[best] + (z - pz[best]) * rz[best];
    if (Math.abs(lat) <= hw[best]) return `bulb ${i / 3} over the road at node ${best} (lat ${lat.toFixed(2)}, hw ${hw[best].toFixed(2)}, y ${(y - py[best]).toFixed(1)} above it)`;
    // The lane tarmac: from the fast lane's inner edge to the working lane's outer edge (track.pit.off, metres
    // beyond the road edge, scaled by the entry/exit tapers v and w). The verge and the wall platform are not lane.
    if (pit && pit.keep && pit.keep[best] > 0) {
      const c = lat * pit.side - hw[best];
      if (c >= pit.off.fastIn * pit.v[best] && c <= pit.off.outer * pit.w[best])
        return `bulb ${i / 3} in the pit lane at node ${best} (${c.toFixed(2)} m beyond the edge, lane ${pit.off.fastIn * pit.v[best]}..${pit.off.outer * pit.w[best]})`;
    }
  }
  return null;
}

// One circuit's whole check: three real builds. Throws the first failed assertion.
function checkCircuit(def) {
  const on = build(def, "on"), f = on.festive;
  assert.ok(f && f.strings >= 1, `${def.id}: ON hung no string`);
  assert.equal(f.bulbs * 3, f.pos.length, "one position a bulb");
  assert.ok(f.bulbs > 0 && f.bulbs <= f.budget && f.budget <= F.CAP, `${def.id}: ${f.bulbs} bulbs, budget ${f.budget}, cap ${F.CAP}`);
  assert.equal(onRoadOrPit(on, f.pos), null);
  const lit = on.graph.nodes.filter(festiveNode);
  assert.equal(lit.length, f.segs, "every string instance is a graph node");
  assert.equal(new Set(lit.map((nd) => nd.model)).size, 1, "one model, so one instanced batch");

  const twice = build(def, "on"), again = twice.festive;
  env.release(twice);
  assert.equal(again.strings, f.strings);
  assert.deepEqual(Array.from(again.pos), Array.from(f.pos), `${def.id}: two ON builds hung different bulbs`);

  const off = build(def, "off");
  assert.equal(off.festive, undefined, "OFF records nothing");
  assert.equal(off.graph.nodes.filter(festiveNode).length, 0, "OFF has no festive node");
  assert.ok(!Object.keys(off.graph.models).some((key) => key.startsWith("festive")), "OFF has no festive model");
  assert.deepEqual(on.graph.nodes.filter((nd) => !festiveNode(nd)).map(nodeSig), off.graph.nodes.map(nodeSig),
    `${def.id}: the lights changed another prop's graph node`);
  assert.ok(off.propsGeo.idx.length < on.propsGeo.idx.length, "the VM soup carries the strings only when ON");
  assert.deepEqual(JSON.parse(JSON.stringify(on.lampPosts)), JSON.parse(JSON.stringify(off.lampPosts)),
    `${def.id}: the lamp registry differs with the lights ON`);
  assert.equal(on.hasAlwaysLamps, off.hasAlwaysLamps);
  assert.notEqual(on._buildMemoKey, off._buildMemoKey, "the build memo key must tell a lit world from a dark one");
  env.release(on);
  env.release(off);
}

const WORKERS = 3;
if (!isMainThread) {
  // A worker: check its share of the roster, one message a circuit (null, or the failure's text).
  for (const def of env.Tracks.LIST.filter((_, i) => i % WORKERS === workerData.slot)) {
    let err = null;
    try { checkCircuit(def); } catch (e) { err = String((e && e.stack) || e); }
    parentPort.postMessage({ id: def.id, err });
  }
} else {
  test("the module is loaded by the track build and is dark by default in a VM", () => {
    assert.ok(F, "SceneryFestive is not on the TRACK_VM list");
    assert.equal(F.wanted(), false, "a VM build (no page, no setting) must not hang lights");
  });

  test("AUTO follows the injected clock: 1 Dec to 6 Jan, device-local", () => {
    const at = (y, m, d) => F.resolve("auto", { automated: false, clock: () => new Date(y, m, d, 12) });
    assert.equal(at(2026, 11, 1), true, "1 December");
    assert.equal(at(2026, 11, 25), true, "25 December");
    assert.equal(at(2027, 0, 6), true, "6 January");
    assert.equal(at(2026, 10, 30), false, "30 November");
    assert.equal(at(2027, 0, 7), false, "7 January");
    assert.equal(F.resolve("auto", { automated: true, clock: () => new Date(2026, 11, 25) }), false, "automation keeps AUTO dark");
    assert.equal(F.resolve("on", { automated: true }), true);
    assert.equal(F.resolve("off", { automated: false, clock: () => new Date(2026, 11, 25) }), false);
  });

  test("the FESTIVE LIGHTS knob ships AUTO (0) with ON (1) and OFF (2)", () => {
    const defs = loadJs(vm.createContext({}), "js/lighting/knobs.js", { tail: "\n;LightKnobs.TUNE_DEFS" });
    const k = defs.find((d) => d.id === "festive");
    assert.deepEqual([k.min, k.max, k.step, k.def], [0, 2, 1, 0]);
    assert.deepEqual(Array.from(F.MODES), ["auto", "on", "off"], "the knob value is the MODES index");
  });

  test("the budget thins on a phone and never passes the cap", () => {
    assert.ok(F.budget(true, 0) < F.budget(false, 0), "a phone hangs fewer bulbs");
    assert.ok(F.budget(false, 0) <= F.budget(false, 2), "a desktop DETAIL level hangs no fewer");
    for (const [m, d] of [[true, 0], [false, 0], [false, 3]]) assert.ok(F.budget(m, d) <= F.CAP);
  });

  // The worker hand-off (#15115 pick A): the page's ask is a MODES index and the worker pins it for its build
  // (js/track/build-worker.js: force(resolve(MODES[m.festive] || "off", { automated: false }) ? "on" : "off")).
  test("the worker's pin: an absent or OFF ask is OFF, ON is ON, AUTO is the worker's own date", () => {
    const pinned = (v, clock) => F.resolve(F.MODES[v] || "off", { automated: false, clock });
    assert.equal(pinned(undefined), false);
    assert.equal(pinned(2), false);
    assert.equal(pinned(1), true);
    assert.equal(pinned(0, () => new Date(2026, 11, 25)), true);
    assert.equal(pinned(0, () => new Date(2026, 6, 1)), false);
  });

  const waits = new Map();
  for (const def of env.Tracks.LIST) { let done; waits.set(def.id, { p: new Promise((r) => { done = r; }), done }); }
  for (let slot = 0; slot < WORKERS; slot++) {
    const w = new Worker(new URL(import.meta.url), { workerData: { slot } });
    w.on("message", (m) => waits.get(m.id).done(m.err));
    // A worker that dies fails every circuit it had not reported (a settled promise ignores the second answer).
    const lost = (why) => env.Tracks.LIST.forEach((def, i) => { if (i % WORKERS === slot) waits.get(def.id).done(`worker ${slot} ${why} before reporting ${def.id}`); });
    w.on("error", (e) => lost(`threw ${String((e && e.stack) || e)}`));
    w.on("exit", (code) => lost(`exited ${code}`));
  }
  for (const def of env.Tracks.LIST) {
    test(`${def.id}: lights ON hang clear of the road, twice the same; OFF is today's build`, async () => {
      const err = await waits.get(def.id).p;
      if (err) assert.fail(err);
    });
  }
}
