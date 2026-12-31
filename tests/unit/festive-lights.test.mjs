// festive-lights — strings of coloured bulbs on every circuit (#15115, js/track/scenery/festive-lights.js).
//
// For EVERY circuit in Tracks.LIST the real track build runs in a VM twice (ON, OFF):
//   * ON hangs at least one string and stays inside the build's budget and the module's CAP,
//   * no bulb is over the road or in the pit lane (measured here from the centreline, not by the
//     engine's own guard),
//   * the pit building carries a string on every garage bay, and the grandstand nearest the start line carries one
//     (#16045), found by where the strings are, not by what the module says of them,
//   * every bulb on those roofs is 0.1 to 0.46 m from the OFF build's nearest triangle: on an edge that is there,
//     neither inside the building nor hanging in the air,
//   * two ON builds hang the same bulbs (every fourth circuit builds ON again, #16130),
//   * OFF hangs none: no festive node or model in the TrackGraph, and the graph's other nodes are
//     the ON build's, in order (the pass only appends),
//   * the lamp registry (track.lampPosts) is the same ON and OFF.
// AUTO is the date rule through the injected clock, and never lights a build under automation.
// Two circuits do it all again at the phone's budget, 800 bulbs (PHONE, #16130).
// A build is over 90 % of a circuit's time, so each stops at the last thing read off it (#16130): OFF runs whole, ON
// ends with the props pass (whole on the fourth circuits), the second ON where the lights hang. The circuits are shared out over WORKERS threads, each with its own VM
// context; every check runs in a worker and the main thread reports it under the circuit's own test name.
// The build context is NOT instrumented: the harness's `prims` records pin every build's whole geometry
// (track-build-vm.cjs trim()), which thrashes the GC (156 builds: 197 s against 103 s on an idle
// 4-core box). Each build's buffers are released once read. The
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
// The same build, abandoned at the first step after which done(track) holds; whole when it never does.
const buildUntil = (def, mode, done) => {
  F.force(mode);
  const it = env.Tracks.buildSteps(def, { night: true });
  try {
    for (let track = null; ;) {
      const r = it.next();
      track = r.value || track;
      if (r.done || done(track)) return track;
    }
  } finally { it.return(); F.force(null); }
};
const propsBuilt = (track) => track.buildProfile.some((p) => p.n === "props" && p.k === "geo");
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

const M = Math;
const seg = (p, a, b) => {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  const f = l > 0 ? M.max(0, M.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / l)) : 0;
  return M.hypot(p[0] - a[0] - d[0] * f, p[1] - a[1] - d[1] * f, p[2] - a[2] - d[2] * f);
};
// The distance from p to the triangle: to its plane where p is over it, else to the nearest side (a sliver has only sides).
function triangle(p, a, b, c) {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], w = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], nn = n[0] * n[0] + n[1] * n[1] + n[2] * n[2];
  if (nn > 1e-12) {
    const cross = (x, y) => (x[1] * y[2] - x[2] * y[1]) * n[0] + (x[2] * y[0] - x[0] * y[2]) * n[1] + (x[0] * y[1] - x[1] * y[0]) * n[2];
    const s = cross(w, v) / nn, q = cross(u, w) / nn;
    if (s >= 0 && q >= 0 && s + q <= 1) return M.abs(w[0] * n[0] + w[1] * n[1] + w[2] * n[2]) / M.sqrt(nn);
  }
  return M.min(seg(p, a, b), seg(p, b, c), seg(p, c, a));
}

// Each point's distance to the nearest triangle of a soup, 9 where none is within about a metre.
function clearance(points, { pos, idx }) {
  const C = 4, at = new Map(), out = points.map(() => 9), key = (x, z) => x * 100003 + z;
  points.forEach((p, i) => {
    for (const k of new Set([-1, 1, -1, 1].map((dx, j) => key(M.floor((p[0] + dx) / C), M.floor((p[2] + (j < 2 ? -1 : 1)) / C))))) at.set(k, [...(at.get(k) || []), i]);
  });
  const v = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
  for (let j = 0; j < idx.length; j += 3) {
    const a = idx[j] * 3, b = idx[j + 1] * 3, c = idx[j + 2] * 3;
    const x1 = M.floor(M.max(pos[a], pos[b], pos[c]) / C), z0 = M.floor(M.min(pos[a + 2], pos[b + 2], pos[c + 2]) / C), z1 = M.floor(M.max(pos[a + 2], pos[b + 2], pos[c + 2]) / C);
    for (let x = M.floor(M.min(pos[a], pos[b], pos[c]) / C); x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const near = at.get(key(x, z));
      if (near) for (const i of near) out[i] = M.min(out[i], triangle(points[i], v(idx[j]), v(idx[j + 1]), v(idx[j + 2])));
    }
  }
  return out;
}

// The pit building and the start line's grandstand (#16045). `lit` is one graph node a string, in the bulbs' order.
function checkRoofs(def, on, off, lit) {
  const { n, px, py, pz, hw, rx, rz, tx, tz, pit, total } = on, ds = total / n;
  // A string's place beside node k: metres along the road, metres out on `side`, metres over the road.
  const from = (nd, k, side) => { const x = nd.o[0] - px[k], z = nd.o[2] - pz[k]; return { a: x * tx[k] + z * tz[k], q: (x * rx[k] + z * rz[k]) * side, y: nd.o[1] - py[k] }; };
  const pits = lit.filter((nd) => nd.meta.on === "pit"), stands = lit.filter((nd) => nd.meta.on === "stand");
  // Three circuits build no garage row: Jeddah has its own building, Mont-Tremblant a control tower alone and Jerez
  // that and El Ovni. There the buildings on the pit side carry the strings.
  if (pit.hasBays) for (const box of pit.row.boxes) {
    const over = lit.filter((nd) => { const s = from(nd, box.k, pit.side); return M.abs(s.a) <= pit.row.pitch / 2 + ds && s.q > hw[box.k] + pit.off.outer * pit.w[box.k] && s.q < hw[box.k] + 40 && s.y > 4; });
    assert.ok(over.length >= 1, `${def.id}: no string on the pit building over the bay at ${box.s.toFixed(0)} m`);
  } else assert.ok(pits.length >= (def.id === "jeddah" ? pit.row.boxes.length : 1), `${def.id}: ${pits.length} strings on the pit side's buildings`);

  // The seat banks (each row a crowdRiser) by their distance from the line: the nearest one's roof carries a string.
  const s0 = (k) => (k > n / 2 ? k - n : k) * ds, banks = new Map();
  for (const nd of off.graph.nodes) {
    if (!nd.meta || nd.meta.kind !== "crowdRiser") continue;
    const k = ((nd.meta.k % n) + n) % n, side = nd.meta.side, id = k + "|" + side, q = from(nd, k, side).q;
    const b = banks.get(id) || banks.set(id, { k, side, half: nd.s[2] / 2, front: q, d: M.max(0, M.abs(s0(k)) - nd.s[2] / 2) }).get(id);
    b.front = M.min(b.front, q);
  }
  const [main] = [...banks.values()].sort((a, b) => a.d - b.d || a.front - b.front);
  if (main && main.d < 200) {
    const over = lit.filter((nd) => { const s = from(nd, main.k, main.side); return M.abs(s.a) <= main.half + 2 && s.q > main.front - 3.5 && s.q < main.front + 17 && s.y > 2.5; });
    assert.ok(over.length >= 1, `${def.id}: no string on the grandstand nearest the line (${s0(main.k).toFixed(0)} m, side ${main.side})`);
  }
  // A main stand can be the circuit's own model, with no seat rows: every circuit has some 30 m of lit roof near the line.
  const near = stands.filter((nd) => M.abs(s0(nd.meta.k)) <= 305);
  assert.ok(near.length >= 8, `${def.id}: ${near.length} strings on the grandstands within 300 m of the line`);

  const bulbs = [], P = on.festive.pos;
  lit.forEach((nd, i) => { if (nd.meta.on) for (let b = i * 5; b < i * 5 + 5; b++) bulbs.push([P[b * 3], P[b * 3 + 1], P[b * 3 + 2]]); });
  assert.equal(bulbs.length, (pits.length + stands.length) * 5);
  clearance(bulbs, off.propsGeo).forEach((d, i) => assert.ok(d >= 0.1 && d <= 0.46,
    `${def.id}: the bulb at ${bulbs[i].map((v) => v.toFixed(2)).join(", ")} is ${d < 9 ? d.toFixed(3) + " m" : "over a metre"} from the nearest wall or roof`));
}

// One circuit's whole check. `again`: ON is a whole build and a second one hangs the same. Throws the first failed assertion.
function checkCircuit(def, again, budget) {
  const on = again ? build(def, "on") : buildUntil(def, "on", propsBuilt), f = on.festive;
  assert.ok(f && f.strings >= 1, `${def.id}: ON hung no string`);
  if (budget) assert.equal(f.budget, budget, `${def.id}: the build ran at another budget`);
  assert.equal(f.bulbs * 3, f.pos.length, "one position a bulb");
  assert.ok(f.bulbs > 0 && f.bulbs <= f.budget && f.budget <= F.CAP, `${def.id}: ${f.bulbs} bulbs, budget ${f.budget}, cap ${F.CAP}`);
  assert.equal(onRoadOrPit(on, f.pos), null);
  const lit = on.graph.nodes.filter(festiveNode);
  assert.equal(lit.length, f.segs, "every string instance is a graph node");
  assert.equal(new Set(lit.map((nd) => nd.model)).size, 1, "one model, so one instanced batch");

  if (again) {
    const twice = buildUntil(def, "on", (track) => !!track.festive), g = twice.festive;
    env.release(twice);
    assert.equal(g.strings, f.strings);
    assert.deepEqual(Array.from(g.pos), Array.from(f.pos), `${def.id}: two ON builds hung different bulbs`);
  }

  const off = build(def, "off");
  assert.equal(off.festive, undefined, "OFF records nothing");
  assert.equal(off.graph.nodes.filter(festiveNode).length, 0, "OFF has no festive node");
  assert.ok(!Object.keys(off.graph.models).some((key) => key.startsWith("festive")), "OFF has no festive model");
  assert.deepEqual(on.graph.nodes.filter((nd) => !festiveNode(nd)).map(nodeSig), off.graph.nodes.map(nodeSig),
    `${def.id}: the lights changed another prop's graph node`);
  if (again) assert.ok(off.propsGeo.idx.length < on.propsGeo.idx.length, "the VM soup carries the strings only when ON");
  assert.deepEqual(JSON.parse(JSON.stringify(on.lampPosts)), JSON.parse(JSON.stringify(off.lampPosts)),
    `${def.id}: the lamp registry differs with the lights ON`);
  assert.equal(on.hasAlwaysLamps, off.hasAlwaysLamps);
  checkRoofs(def, on, off, lit);
  assert.notEqual(on._buildMemoKey, off._buildMemoKey, "the build memo key must tell a lit world from a dark one");
  env.release(on);
  env.release(off);
}

// The phone's world: the build reads the tier off the backend, for its bulbs and for the scenery they hang on.
const PHONE = ["silverstone", "singapore"], PHONE_BULBS = 800;
function checkPhone(def) {
  env.sandbox.GLX.mobileTier = true;
  try {
    checkCircuit(def, false, PHONE_BULBS);
  } finally { delete env.sandbox.GLX.mobileTier; }
}

const WORKERS = 3;
if (!isMainThread) {
  // A worker: check its share of the roster, one message a circuit (null, or the failure's text).
  const run = (id, check) => {
    let err = null;
    try { check(); } catch (e) { err = String((e && e.stack) || e); }
    parentPort.postMessage({ id, err });
  };
  env.Tracks.LIST.forEach((def, i) => { if (i % WORKERS === workerData.slot) run(def.id, () => checkCircuit(def, i % 4 === 0)); });
  PHONE.forEach((id, i) => { if (i % WORKERS === workerData.slot) run("phone " + id, () => checkPhone(env.Tracks.LIST.find((d) => d.id === id))); });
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

  // The game withholds instanced props (the seated crowd, its risers) from the soup the roof edges are measured on; a
  // plain VM build does not. These two hung strings through the crowd until the pass read the batches too (#16045).
  test("a build that instances its crowd hangs the same roof strings as one that does not", () => {
    for (const id of ["spa", "watkins_glen"]) {
      const def = env.Tracks.LIST.find((d) => d.id === id), plain = build(def, "on"), at = Array.from(plain.festive.pos);
      env.release(plain);
      env.sandbox.GLX.createInstancedBatch = () => ({});
      let game;
      try { game = build(def, "on"); } finally { delete env.sandbox.GLX.createInstancedBatch; }
      assert.ok(game.graph.nodes.some((nd) => nd.inst && nd.meta && /^crowd/.test(nd.meta.kind)), `${id}: the crowd was not instanced`);
      const pos = Array.from(game.festive.pos);
      assert.equal(pos.length, at.length, id);
      pos.forEach((v, i) => assert.ok(M.abs(v - at[i]) < 0.02, `${id}: bulb ${M.floor(i / 3)} moved ${M.abs(v - at[i]).toFixed(3)} m`));   // the batches' matrices are Float32
      env.release(game);
    }
  });

  // #16130: `wide` is an instance 40 m across, so the ground grid cannot place it. Its triangles are read only where it
  // reaches a window.
  test("an instance wider than a grid cell is measured only against the windows it reaches", () => {
    const reads = (z) => {
      let n = 0;
      const pos = [20, 6, -20, 20, 6, 20, 20, 0, 0], idx = new Proxy([0, 1, 2], { get: (a, k) => { if (/^\d+$/.test(String(k))) n++; return a[k]; } });
      const at = [0, 0, 0], track = { rx: [1, 1, 1], rz: at, tx: at, tz: [1, 1, 1],
        graph: { batches: () => ({ batches: [{ geo: { pos, idx }, matrices: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, z, 1] }] }) } };
      const wins = [0, 2].map((k) => ({ k, side: 1, a0: -4, a1: 4, m: 2, lo: 10, hi: 30 }));
      for (const _ of F._test.skylines({ px: at, py: at, pz: [0, 150, 300], track, out: { pos: [], idx: [] } }, wins)) { /* drain */ }
      return { n, hit: wins.map((w) => w.best.some(Boolean)) };
    };
    assert.deepEqual(reads(150), { n: 0, hit: [false, false] }, "between two windows, in reach of neither");
    assert.deepEqual(reads(300), { n: 3, hit: [false, true] }, "in the second window");
  });

  // #16130: one step of up to 350 ms on a busy box was one long frame wherever the main thread builds.
  test("the pass gives the frame back between its parts, and a paced build still hangs the same bulbs", () => {
    const def = env.Tracks.LIST.find((d) => d.id === "monza"), whole = build(def, "on"), at = Array.from(whole.festive.pos);
    env.release(whole);
    let steps = 0, most = 0;
    env.sandbox.SceneryFestive = Object.assign({}, F, { *hangSteps(e) {
      const it = F.hangSteps(e), nodes = e.ctx.track.graph.nodes;
      for (let n = nodes.length, r; ; n = nodes.length) {
        r = it.next(); steps++; most = Math.max(most, nodes.length - n);
        if (r.done) return r.value;
        yield;
      }
    } });
    let paced;
    try { paced = buildUntil(def, "on", (track) => !!track.festive); } finally { env.sandbox.SceneryFestive = F; }
    assert.deepEqual(Array.from(paced.festive.pos), at);
    assert.ok(steps >= 15, `the pass ran in ${steps} steps`);
    assert.ok(most <= 40, `one step hung ${most} of ${paced.festive.segs} strings`);
    env.release(paced);
  });

  const waits = new Map();
  for (const id of [...env.Tracks.LIST.map((d) => d.id), ...PHONE.map((d) => "phone " + d)]) { let done; waits.set(id, { p: new Promise((r) => { done = r; }), done }); }
  for (let slot = 0; slot < WORKERS; slot++) {
    const w = new Worker(new URL(import.meta.url), { workerData: { slot } });
    w.on("message", (m) => waits.get(m.id).done(m.err));
    // A worker that dies fails every circuit it had not reported (a settled promise ignores the second answer).
    const lost = (why) => {
      const mine = (ids) => ids.forEach((id, i) => { if (i % WORKERS === slot) waits.get(id).done(`worker ${slot} ${why} before reporting ${id}`); });
      mine(env.Tracks.LIST.map((d) => d.id)); mine(PHONE.map((d) => "phone " + d));
    };
    w.on("error", (e) => lost(`threw ${String((e && e.stack) || e)}`));
    w.on("exit", (code) => lost(`exited ${code}`));
  }
  for (const def of env.Tracks.LIST) {
    test(`${def.id}: lights ON hang clear of the road; OFF is today's build`, async () => {
      const err = await waits.get(def.id).p;
      if (err) assert.fail(err);
    });
  }
  for (const id of PHONE) {
    test(`${id}: at the phone's budget the pit building and the main stand still carry strings, on their edges`, async () => {
      const err = await waits.get("phone " + id).p;
      if (err) assert.fail(err);
    });
  }
}
