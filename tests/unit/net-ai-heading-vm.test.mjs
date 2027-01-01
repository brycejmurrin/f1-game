/* net-ai-heading-vm.test.mjs — a guest draws the host's AI cars along the road, not side-on.
 * An AI car never advances c.head (it stays 0 from gridUp), and poseRemote draws a net-owned car at
 * tangent − head: sent raw, every AI car faced world +Z on the friend's screen.
 * Run: node --test tests/unit/net-ai-heading-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { createGame } = require(path.join(ROOT, "tools/lib/game-vm.cjs"));

function fakeSession(sent) {
  return {
    clearHandlers() { return this; }, onSnapshot() { return this; }, onClose() { return this; }, onEvent() { return this; },
    sendEvent() { return true; }, sendState(pkt) { sent.push(pkt); return true; },
    pump() { return true; }, alive: () => true, lagMs: () => 0, rtt: () => 0, synced: () => true,
    peerToLocal: (t) => t, localToPeer: (t) => t, stats: () => ({}), close() { return true; },
  };
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

test("the host sends each AI car's drawn heading: road-aligned on the grid, its lean once racing", async () => {
  const g = await createGame({ carMeshes: false });
  try {
    await g.race("redbull", "day", "dry");
    const G = g.G, sb = g.sandbox, sent = [];
    assert.equal(G.netPlay.start({ role: "host", session: fakeSession(sent) }).ok, true, "net host session must start");
    const smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
    const tangent = (s) => { sb.Tracks.sample(G.track, s, smp); return Math.atan2(smp.t[0], smp.t[2]); };
    let now = 100000;
    // The angle off the road a guest would draw, against the angle the host draws.
    const worst = () => {
      sent.length = 0;
      for (let f = 0; f < 20; f++) { now += 1000 / 60; G.netPlay.tick(now); }
      const byId = new Map(G.cars.map((c) => [G.wireId(c), c]));
      let n = 0, off = 0, road = 0;
      for (const e of sb.NetSnapshot.decodeSnapshot(sent[sent.length - 1]).cars.concat(sent.length > 1 ? sb.NetSnapshot.decodeSnapshot(sent[sent.length - 2]).cars : [])) {
        const c = byId.get(e.id);
        if (!c || c === G.player) continue;
        const drawn = wrap(tangent(e.s) - e.head);
        n++; off = Math.max(off, Math.abs(wrap(drawn - (c.yawVis || 0)))); road = Math.max(road, Math.abs(drawn));
      }
      assert.ok(n >= 10, `the packet must carry the AI field, got ${n}`);
      return { off, road };
    };
    assert.ok(Math.abs(wrap(tangent(G.player.s))) > 0.5, "the start straight must not point down +Z, or the test proves nothing");
    const grid = worst();
    assert.ok(grid.road < 0.05, `AI cars sit ${(grid.road * 57.3).toFixed(0)} deg off the road on the guest's grid`);
    g.apex.setInput({ throttle: true, steer: 0 });
    g.step(60 * 10);
    const racing = worst();
    assert.ok(racing.off < 0.02, `a racing AI car is drawn ${(racing.off * 57.3).toFixed(0)} deg off the host's own picture`);
    // A crash-owned car's head IS its world heading: it goes out as it is.
    const aiIds = new Set(sent.flatMap((p) => sb.NetSnapshot.decodeSnapshot(p).cars).map((e) => e.id));   // not the guest's own car
    const spun = G.cars.find((c) => c !== G.player && !c.retired && aiIds.has(G.wireId(c)));
    spun._incidentOwned = true; spun.head = 1.25;
    sent.length = 0;
    for (let f = 0; f < 20; f++) { now += 1000 / 60; G.netPlay.tick(now); }
    const heads = sent.flatMap((p) => sb.NetSnapshot.decodeSnapshot(p).cars).filter((e) => e.id === G.wireId(spun)).map((e) => e.head);
    assert.ok(heads.length > 0 && heads.every((h) => Math.abs(wrap(h - 1.25)) < 0.001), `a crashed car must keep its real heading, got ${heads}`);
  } finally { g.close(); }
});

// #16343 m2: a guest never timed an AI car, so a lapped guest's laps to go ignored an AI leader.
test("the host times its AI for the guest: a lapped guest counts to the AI leader's flag, and owns no false fastest lap", async () => {
  const load = async (role, laps, onLap) => {
    const g = await createGame({ carMeshes: false });
    await g.race("redbull", "day", "dry", { laps });
    const on = new Map(), ses = Object.assign(fakeSession([]), {
      onEvent(t, fn) { on.set(t, fn); return this; }, sendEvent(t, d) { if (t === "lap") onLap(d); return true; } });
    assert.equal(g.G.netPlay.start({ role, session: ses }).ok, true, `net ${role} session must start`);
    return { g, G: g.G, on };
  };
  const LAPS = 20, wire = [];
  const host = await load("host", LAPS, (d) => wire.push(JSON.parse(JSON.stringify(d))));
  const timed = new Map();
  try {
    host.g.apex.headless(true);
    host.g.apex.go();
    for (let i = 0; i < 200 * 60 && timed.size < 6; i++) {
      host.g.step(1);
      for (const c of host.G.cars) if (!c.human && c.lastLap > 0) timed.set(c.driverId, c.lastLap);
    }
  } finally { host.g.close(); }
  assert.ok(timed.size >= 6, `control: the AI cars finished a timed lap (${timed.size})`);
  for (const [id, t] of timed) assert.equal(wire.find((d) => d.driverId === id)?.time, t, `the host never sent ${id}'s lap`);
  assert.ok(wire.every((d) => d.driverId === undefined || d.code === undefined || d.retired), "no code on an AI lap: the guest matches it first");

  const guest = await load("guest", LAPS, () => {});
  try {
    const { G, on, g } = guest, total = G.track.total, P = G.player;
    const [RaceFacts, AiPitWall] = vm.runInContext("[RaceFacts, AiPitWall]", g.ctx);
    const ids = new Set(timed.keys()), L = G.cars.find((c) => c !== P && ids.has(c.driverId));
    const facts = RaceFacts.create();
    facts.observe(G, 0.1);   // the radio is listening before the first lap time lands
    for (const d of wire) on.get("lap")(d);
    assert.equal(L.lastLap, timed.get(L.driverId), "the guest has the AI leader's lap time");
    // The leader is on its last lap; the guest is a lap and a bit behind, on lap 19 of 20 by its own count.
    G.cars.forEach((c, i) => { c.lap = 1; c.prog = (1 - i / 100) * total; });
    Object.assign(L, { lap: LAPS, prog: (LAPS - 0.5) * total });
    Object.assign(P, { lap: LAPS - 1, prog: (LAPS - 1.6) * total, lastLap: L.lastLap + 2, best: L.lastLap + 2 });
    assert.equal(AiPitWall.lapsRemaining(P, LAPS, L, total), 1, "the leader's flag ends this lap");
    const { f } = facts.observe(G, 0.1);
    assert.equal(f.toGo, 1, "the radio's count too");
    assert.ok(f.fastest && f.fastest.car !== P, "an AI car has been quicker than the guest");
  } finally { guest.g.close(); }
});
