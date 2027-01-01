/* two-phones.mjs — two real copies of js/game.js (tools/lib/game-vm.cjs) in one friend room, paired through their
 * real lobbies over the loopback transport, on one virtual wall clock. From the test base on #16377.
 * Not real: the link is loopback, nothing is drawn, and a test places cars instead of driving every lap. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

async function phone(wall, offset, storage) {   // one game; its page clock is wall + offset
  let seq = 1; const q = new Map(), now = () => wall.t + offset;
  const add = (every) => (fn, ms, ...a) => { const id = seq++; q.set(id, { fn, a, at: now() + (+ms || 0), every: every ? Math.max(1, +ms || 0) : 0 }); return id; };
  const g = await createGame({ track: "monza", carMeshes: false, storage, onSandbox(s) {
    s.performance = { now, mark() {}, measure() {}, clearMeasures() {}, getEntriesByType: () => [], timeOrigin: 0 };
    s.setTimeout = add(false); s.setInterval = add(true); s.clearTimeout = s.clearInterval = (id) => q.delete(id);
  } });
  g.now = now;
  g.timers = () => { for (const [id, r] of [...q].sort((a, b) => a[1].at - b[1].at)) if (q.has(id) && r.at <= now()) { if (r.every) r.at = now() + r.every; else q.delete(id); r.fn(...r.a); } };
  g.el = (id) => g.sandbox.document.getElementById(id);
  g.grid = () => [...g.G.cars].sort((a, b) => a.gridPos - b.gridPos).map((c) => c.driverId);
  g.apex.headless(true);
  return g;
}

/** A room with both players READY. `rules(hostG)` sets the host's race before anyone joins; `guestTeam` is a teamIdx. */
export async function twoPhones({ rules = () => {}, guestTeam = null, storage, latencyMs = 30 } = {}) {
  const wall = { t: 1000 };
  const host = await phone(wall, 0, storage), guest = await phone(wall, 12345.6, storage), both = [host, guest];
  const H = host.G.netLobby, J = guest.G.netLobby;
  const frame = async (ms = 1000 / 60) => {
    wall.t += ms;
    for (const g of both) { g.timers(); g.pumpFrame(g.now()); }
    await new Promise((r) => setImmediate(r));
  };
  const until = async (pred, what, { max = 6000, ms } = {}) => {
    for (let i = 0; i < max && !pred(); i++) await frame(ms);
    assert.ok(pred(), `${what} (host ${host.G.state}/${host.G.session}, guest ${guest.G.state}/${guest.G.session})`);
  };
  const close = () => { H.cancel(); J.cancel(); host.close(); guest.close(); };
  try {
    for (const g of both) g.G.quitToMenu();
    host.G.seed = 4242; rules(host.G);
    if (guestTeam != null) guest.G.teamIdx = guestTeam;
    let pair = null;
    H.setTransportFactory(() => (pair = host.sandbox.NetTransport.loopback({ latencyMs }))[0]);
    J.setTransportFactory(() => pair[1]);
    H.open(); await H.host(); H.watchForOpen();
    J.open(); assert.equal((await J.join()).ok, true); J.watchForOpen();
    await until(() => H.status().guests === 1 && J.status().connected && J.roomState().peer, "the room");
    for (const L of [H, J]) for (const id of Object.keys(L.verifyCodes())) L.confirmCode(id);
    J.setReady(true); await until(() => H.roomState().peerReady, "the guest is ready"); H.setReady(true);
  } catch (e) { close(); throw e; }
  return { host, guest, H, J, frame, until, close, wall };
}
