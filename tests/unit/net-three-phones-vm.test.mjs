/* Three phones, one race: every car a phone draws must match what its owner
 * drew — place, lane, facing, gear, lap, kerb and gravel. Slow VM suite: kept
 * out of the fast local set.
 *
 * Run: node --test tests/unit/net-three-phones-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { createGame } = require(path.join(ROOT, "tools/lib/game-vm.cjs"));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

function link(a, b) {
  const end = (me, you) => ({
    snap: null, ev: new Map(), q: [],
    clearHandlers() { this.snap = null; this.ev = new Map(); return this; },
    onSnapshot(f) { this.snap = f; return this; },
    onClose() { return this; },
    onEvent(type, fn) {
      if (!this.ev.has(type)) this.ev.set(type, []);
      this.ev.get(type).push(fn);
      return this;
    },
    onClockStep() { return this; },
    sendEvent(t, d) { this.peer.q.push(["e", t, d === undefined ? undefined : JSON.parse(JSON.stringify(d))]); return true; },
    sendState(p) { this.peer.q.push(["s", Uint8Array.from(p)]); this.last = Uint8Array.from(p); return true; },
    pump(now) {
      const batch = this.q.splice(0);
      for (const m of batch) {
        if (m[0] === "s" && this.snap) this.snap(me.g.sandbox.NetSnapshot.decodeSnapshot(m[1]), now);
        if (m[0] === "e") for (const fn of this.ev.get(m[1]) || []) fn(m[2]);
      }
      return true;
    },
    alive: () => true, lagMs: () => 0, rtt: () => 0, synced: () => true,
    peerToLocal: (t) => t - you.off + me.off, localToPeer: (t) => t - me.off + you.off,
    stats: () => ({}), close() { return true; }, setTimeoutMs() {},
  });
  const x = end(a, b), y = end(b, a); x.peer = y; y.peer = x; return [x, y];
}

function placeOnTrack(p, x) {
  const c = p.me, smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
  c.x = x;
  p.g.sandbox.Tracks.sample(p.g.G.track, c.s, smp);
  let rx = smp.r[0], rz = smp.r[2];
  const rl = Math.hypot(rx, rz) || 1;
  c.px = smp.p[0] + (rx / rl) * x;
  c.pz = smp.p[2] + (rz / rl) * x;
}

test("every phone draws every car where, and facing the way, its owner drew it", async () => {
  const seats = [[0, 0], [2, 0], [3, 0]], P = [];
  for (let i = 0; i < 3; i++) {
    const g = await createGame({ carMeshes: false });
    P.push({ g, off: i * 7000 });
  }
  try {
    for (let i = 0; i < 3; i++) {
      const { G } = P[i].g;
      G.teamIdx = seats[i][0]; G.driverIdx = seats[i][1]; G.seed = 77;
      await P[i].g.race("redbull", "day", "dry", { grid: "tier" });
      P[i].me = G.player; P[i].id = G.wireId(G.player);
    }
    assert.equal(new Set(P.map((p) => p.id)).size, 3, "three different drivers");
    const prof = (p) => ({ team: p.me.team.id, driver: p.me.seat });
    const [hb, bh] = link(P[0], P[1]), [hc, ch] = link(P[0], P[2]);
    const start = (p, role, s, peers) => {
      const r = p.g.G.netPlay.start({ role, session: s[0].session, sessions: s, peers });
      assert.equal(r.ok, true, JSON.stringify(r));
    };
    start(P[0], "host", [{ id: "b", session: hb }, { id: "c", session: hc }],
      [{ id: "b", profile: prof(P[1]) }, { id: "c", profile: prof(P[2]) }]);
    start(P[1], "guest", [{ id: "h", session: bh }],
      [{ id: "h", profile: prof(P[0]) }, { id: "c", profile: prof(P[2]) }]);
    start(P[2], "guest", [{ id: "h", session: ch }],
      [{ id: "h", profile: prof(P[0]) }, { id: "b", profile: prof(P[1]) }]);

    const track = P[0].g.G.track, total = track.total;
    const ids = P[0].g.G.cars.map((c) => P[0].g.G.wireId(c));
    const owner = (id) => P.find((p) => p.id === id) || P[0];
    const at = (p, id) => p.g.G.cars.find((c) => p.g.G.wireId(c) === id);
    const shot = (c) => ({
      k: (c.lap - 1) * total + c.s, x: c.x, px: c.px, pz: c.pz, yaw: c.yawVis || 0,
      gear: c.gear || 1, off: !!c.offroad, kerb: !!c.onKerb, dep: !!c.deploying, prog: c.prog,
    });
    const log = new Map();

    P[1].me.x = 3; P[2].me.x = -3;
    P[0].g.apex.setInput({ throttle: true, steer: 0 });
    P[1].g.apex.setInput({ throttle: true, steer: 0.03 });
    P[2].g.apex.setInput({ throttle: true, steer: -0.03 });

    let now = 50_000;
    const bad = [];
    for (let f = 0; f < 150; f++) {
      now += 18;   // a little over 1/60 so physAcc leaves a remainder for the pose stamp
      for (const p of P) p.g.pumpFrame(now + p.off);
      for (const id of ids) {
        const c = at(owner(id), id);
        let rows = log.get(id);
        if (!rows) log.set(id, rows = []);
        rows.push(shot(c));
      }
      if (f < 40) continue;
      for (let i = 0; i < 3; i++) {
        for (const id of ids) {
          const o = owner(id);
          if (o === P[i]) continue;
          const drawn = at(P[i], id), own = at(o, id);
          if (!drawn || !own || own.retired || own._incidentOwned) continue;
          if (!P[i].g.G.netPlay.owns(drawn)) { bad.push(`phone ${i} car ${id} is not net-owned`); continue; }
          const d = shot(drawn), rows = log.get(id);
          let best = rows[rows.length - 1], err = 1e9;
          for (let j = Math.max(0, rows.length - 45); j < rows.length; j++) {
            const q = Math.abs(rows[j].k - d.k);
            if (q <= err) { err = q; best = rows[j]; }
          }
          const who = `phone ${i} car ${id}`;
          if (err > 2.5) { bad.push(`${who} along-lap ${err.toFixed(1)} m`); continue; }
          if (Math.abs(d.x - best.x) > 0.8) bad.push(`${who} lane ${d.x} vs ${best.x}`);
          if (Math.hypot(d.px - best.px, d.pz - best.pz) > 5) {
            bad.push(`${who} world ${d.px.toFixed(1)},${d.pz.toFixed(1)} vs ${best.px.toFixed(1)},${best.pz.toFixed(1)}`);
          }
          if (Math.abs(wrap(d.yaw - best.yaw)) * 57.3 > 12) {
            bad.push(`${who} facing ${(wrap(d.yaw - best.yaw) * 57.3).toFixed(1)} deg`);
          }
          if (Math.abs(d.prog - d.k) > 3) bad.push(`${who} prog ${d.prog} vs ${d.k}`);
        }
      }
    }

    P[1].me.deploying = true; P[1].me.gear = 6;
    P[2].me.offroad = true; P[2].me.onKerb = false;
    P[0].me.onKerb = true; P[0].me.offroad = false;
    placeOnTrack(P[1], 12);
    for (let f = 0; f < 30; f++) {
      now += 18;
      P[1].me.deploying = true; P[1].me.gear = 6;
      placeOnTrack(P[1], 12);
      P[2].me.offroad = true; P[2].me.onKerb = false;
      P[0].me.onKerb = true; P[0].me.offroad = false;
      for (const p of P) p.g.pumpFrame(now + p.off);
      placeOnTrack(P[1], 12);
    }

    const guestSeesB = at(P[2], P[1].id);
    assert.ok(guestSeesB, "guest C sees guest B");
    assert.ok(Math.abs(guestSeesB.x - 12) < 1.2, `pit-lane x survives, drawn ${guestSeesB.x}`);
    const ownerB = P[1].me;
    assert.ok(Math.hypot(guestSeesB.px - ownerB.px, guestSeesB.pz - ownerB.pz) < 4,
      `pit-lane world pose survives, drawn ${guestSeesB.px.toFixed(1)},${guestSeesB.pz.toFixed(1)} vs ${ownerB.px.toFixed(1)},${ownerB.pz.toFixed(1)}`);
    assert.equal(!!guestSeesB.deploying, true, "guest C sees B deploying");
    assert.equal(guestSeesB.gear, 6, "guest C sees B's gear");
    const guestSeesC = at(P[1], P[2].id);
    assert.equal(!!guestSeesC.offroad, true, "guest B sees C offroad, not as a kerb");
    const guestSeesHost = at(P[1], P[0].id);
    assert.equal(!!guestSeesHost.onKerb, true, "guest B sees the host on the kerb");
    assert.equal(!!guestSeesHost.offroad, false, "kerb is not reported as gravel");

    // 5 ms frames: the leftover often exceeds the next frame, so a stamp in the
    // future is rejected and the packet is labelled with this frame's clock.
    let sawStamp = false;
    for (let f = 0; f < 30; f++) {
      now += 5;
      for (const p of P) p.g.pumpFrame(now + p.off);
      if (!hb.last) continue;
      const stamp = P[1].g.sandbox.NetSnapshot.decodeSnapshot(hb.last);
      if (!stamp) continue;
      sawStamp = true;
      assert.ok(stamp.tick <= now - 3,
        `pose stamp ${stamp.tick} lags the frame clock ${now} by the unspent remainder`);
    }
    assert.ok(sawStamp, "the host published during the short-frame stamp check");

    const hostSeesB = at(P[0], P[1].id), guestSeesB2 = at(P[2], P[1].id);
    assert.ok(Math.hypot(hostSeesB.px - guestSeesB2.px, hostSeesB.pz - guestSeesB2.pz) < 3,
      `relay keeps guest C on the same pose the host draws, ${hostSeesB.px.toFixed(1)} vs ${guestSeesB2.px.toFixed(1)}`);

    assert.deepEqual(bad.slice(0, 12), []);
  } finally {
    for (const p of P) p.g.close();
  }
});
