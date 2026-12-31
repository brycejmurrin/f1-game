/* net-ai-heading-vm.test.mjs — a guest draws the host's AI cars along the road, not side-on.
 * An AI car never advances c.head (it stays 0 from gridUp), and poseRemote draws a net-owned car at
 * tangent − head: sent raw, every AI car faced world +Z on the friend's screen.
 * Run: node --test tests/unit/net-ai-heading-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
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
