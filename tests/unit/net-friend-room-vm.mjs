/* Two real phones' worth of game for the friend-race finish tests (#16372): two game VMs pair through their real lobbies
 * (80 ms delay, 20 ms jitter, 5 % loss) on ONE virtual clock; the event channel can be held. Cars are placed on the last
 * lap, not driven there. The start is random, so compare the phones with each other, never with a fixed order.
 * Used by net-penalty-both-phones-vm.test.mjs and net-late-result-vm.test.mjs (two files, so they run side by side). */
import assert from "node:assert/strict";
import vm from "node:vm";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

async function phone(wall, offset) {   // one game; its own page clock is wall + offset
  let seq = 1; const q = new Map(), now = () => wall.t + offset;
  const add = (every) => (fn, ms, ...a) => { const id = seq++; q.set(id, { fn, a, at: now() + (+ms || 0), every: every ? Math.max(1, +ms || 0) : 0 }); return id; };
  const g = await createGame({ track: "monza", carMeshes: false, onSandbox(s) {
    s.performance = { now, mark() {}, measure() {}, clearMeasures() {}, getEntriesByType: () => [], timeOrigin: 0 };
    s.setTimeout = add(false); s.setInterval = add(true); s.clearTimeout = s.clearInterval = (id) => q.delete(id);
  } });
  g.now = now;
  g.timers = () => { for (const [id, r] of [...q].sort((a, b) => a[1].at - b[1].at)) if (q.has(id) && r.at <= now()) { if (r.every) r.at = now() + r.every; else q.delete(id); r.fn(...r.a); } };
  g.apex.headless(true);
  return g;
}

export const text = (e) => (e.textContent || "") + " " + (e.children || []).map(text).join(" ").replace(/\s+/g, " ");
const walk = (el, visit) => { if (el) { visit(el); for (const c of el.children || []) walk(c, visit); } };
/** What the sheet on screen says: the codes top to bottom, its whole text, and the heading of the card at the top when it has one. */
export function screen(g) {
  const table = g.sandbox.document.getElementById("results-table"), codes = []; let card = "";
  walk(table, (el) => {
    const cls = String(el.className || "").split(/\s+/);
    if (cls.includes("res-name") && codes.length < g.G.cars.length) codes.push(String(el.textContent || "").trim().split(/\s+/)[0]);
    if (el.id === "res-provisional") card = String(el.children[0].textContent);
  });
  const all = text(table);
  return { codes, card, text: all, badge: /BADGES? UNLOCKED/.test(all), friend: g.sandbox.document.getElementById("res-menu").dataset.friend === "1" };
}
export const badges = (g) => Object.keys(vm.runInContext("Badges", g.ctx).read().got).sort();

/** Both friends 300 m and 377 m from the flag of a one-lap race; the host ahead. */
export async function lastLap(fn) {
  const wall = { t: 1000 }, host = await phone(wall, 0), guest = await phone(wall, 12345.6), H = host.G.netLobby, J = guest.G.netLobby;
  const room = { host, guest, stall: false, held: [], pair: null, builds: 0, settled: 0 };
  room.frame = async () => {
    wall.t += 1000 / 60;
    if (!room.stall) for (const f of room.held.splice(0)) f();
    for (const g of [host, guest]) { g.timers(); g.pumpFrame(g.now()); }
    await new Promise((r) => setImmediate(r));
  };
  room.run = async (s) => { for (let i = 0; i < s * 60; i++) await room.frame(); };
  room.until = async (pred, what, s = 60) => { for (let i = 0; i < s * 60 && !pred(); i++) await room.frame(); assert.ok(pred(), what + ": host " + host.G.state + ", guest " + guest.G.state); };
  try {
    host.G.quitToMenu(); guest.G.quitToMenu(); host.G.seed = 4242; host.G.raceLaps = 1;
    H.setTransportFactory(() => {
      const NT = host.sandbox.NetTransport; room.pair = NT.loopback({ latencyMs: 80, jitterMs: 20, loss: 0.05, rnd: host.sandbox.NetLoopback.seededRnd(7) });
      for (const e of room.pair) { const send = e.send; e.send = (ch, d) => (ch === NT.EVENT && room.stall ? (room.held.push(() => send(ch, d)), true) : send(ch, d)); }
      return room.pair[0];
    });
    J.setTransportFactory(() => room.pair[1]);
    H.open(); await H.host(); H.watchForOpen(); J.open(); assert.equal((await J.join()).ok, true); J.watchForOpen();
    await room.until(() => H.status().guests === 1 && J.status().connected && J.roomState().peer, "room");
    for (const L of [H, J]) for (const id of Object.keys(L.verifyCodes())) L.confirmCode(id);
    J.setReady(true); await room.until(() => H.roomState().peerReady, "ready"); H.setReady(true);
    assert.equal(H.startFromRoom(), true);
    const both = [host, guest], L = () => host.G.track.total;
    await room.until(() => both.every((g) => g.G.state === "race"), "lights out");
    for (const g of both) g.apex.setInput({ throttle: true, steer: 0 });
    await room.until(() => both.every((g) => g.G.player.lap === 1), "start line", 30);
    await room.run(1);   // the 20 Hz pose stream must show the crossing before the car is moved, or the host refuses the lap
    both.forEach((g, i) => { g.apex.jump(0.5, 0, i ? 4 : -4, { keepLap: true }); g.apex.setInput({ throttle: false, brake: true, steer: 0 }); });
    await room.until(() => host.G.raceT > 45, "earned lap time");
    host.apex.jump(1 - 300 / L(), 70, 0, { keepLap: true }); guest.apex.jump(1 - 377 / L(), 70, 0, { keepLap: true });
    for (const g of both) g.apex.setInput({ throttle: true, steer: 0 });
    room.hostOn = (g) => g.G.cars.find((c) => c.driverId === host.G.player.driverId);
    room.guestOn = (g) => g.G.cars.find((c) => c.driverId === guest.G.player.driverId);
    room.fine = (g, sec) => g.sandbox.SportingRegs.addPenalty(g.G.player, "track-limits", sec, "track limits");
    room.home = () => room.until(() => both.every((g) => room.hostOn(g).finished && room.guestOn(g).finished), "both friends home on both phones", 20);
    return await fn(room);
  } finally { H.cancel(); J.cancel(); host.close(); guest.close(); }
}
export const sheets = (r) => r.until(() => r.host.G.state === "results" && r.guest.G.state === "results", "both sheets", 40);
