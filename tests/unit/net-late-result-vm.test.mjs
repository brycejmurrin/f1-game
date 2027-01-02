/* A friend race whose result comes late, or not at all (#16372 n2): the guest's sheet is PROVISIONAL, is redrawn once, and
 * the licence badges are given exactly once (js/ui/results-late.js, ResultsLate). A host that quits files the result first.
 * Run: node --test tests/unit/net-late-result-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { badges, lastLap, screen } from "./net-friend-room-vm.mjs";
const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

const fines = (s) => s.text.match(/\(\+\d+s/g);   // the time penalties on a sheet, top to bottom

/** The guest's sheet opens with the host's penalty and result both held back. */
async function provisional(r) {
  const before = badges(r.guest);
  r.stall = true;
  r.fine(r.host, 5);
  await r.until(() => r.guest.G.state === "results", "the guest's sheet", 40);
  const s = screen(r.guest);
  assert.equal(s.card, "PROVISIONAL");
  assert.deepEqual(badges(r.guest), before, "no badge on a provisional order");
  return s;
}

test("a late result redraws the guest's sheet once, with the badges of the real order", () => lastLap(async (r) => {
  const { host, guest } = r, first = await provisional(r);
  const at = (codes, c) => codes.indexOf(c.code);
  assert.ok(at(first.codes, r.hostOn(guest)) < at(first.codes, r.guestOn(guest)), "the guest's own order has the host in front");
  await r.until(() => host.G.state === "results", "the host's sheet", 40);
  guest.G.player.lap += 3; guest.G.player.penalty = 40;   // the real cars drive on behind the sheet
  r.stall = false;
  await r.run(0.5);
  const h = screen(host), g = screen(guest);
  assert.deepEqual(g.codes, h.codes, "the same order as the host");
  assert.equal(g.card, "");
  assert.deepEqual(fines(g), ["(+5s"], "drawn from the cars as they were at the flag");
  assert.deepEqual(fines(g), fines(h), "the same penalties as the host");
  const won = badges(guest);
  assert.deepEqual(won.filter((id) => id === "first_win"), g.codes[0] === guest.G.player.code ? ["first_win"] : [], "the win badge goes with the host's order");
  assert.ok(won.length, "the badges came with the result");
  assert.equal(g.badge, true);
  assert.equal(g.friend, true, "still a friend race");
  const rows = Array.from(guest.G.netPlay.peerResult());
  const sent = host.G.netPlay.reportResult(rows.map((e) => ({ ...e })).reverse());
  assert.equal(sent, true);
  await r.run(0.5);
  assert.deepEqual(screen(guest).codes, h.codes, "a second result changes nothing");
}));

test("a late result that changes the winner points the results camera at the new one (#16718 m2)", () => lastLap(async (r) => {
  const { host, guest } = r;
  const winner = () => guest.G.cars.find((c) => c.finPos === 1).code;   // results-cam.js looks for the lowest finPos on the game's own cars
  const first = await provisional(r);
  assert.equal(winner(), first.codes[0]);
  await r.until(() => host.G.state === "results", "the host's sheet", 40);
  r.stall = false;
  await r.run(0.5);
  const codes = screen(guest).codes;
  assert.notEqual(codes[0], first.codes[0], "precondition: the host's result has another winner");
  assert.equal(winner(), codes[0]);
  assert.deepEqual([...guest.G.cars].sort((a, b) => a.finPos - b.finPos).map((c) => c.code), codes, "every car has its place on the sheet");
}));

test("the link ends first: the sheet says so and the badges come from the guest's own order", () => lastLap(async (r) => {
  const first = await provisional(r);
  r.pair[0].close();
  await r.run(0.5);
  const s = screen(r.guest);
  assert.equal(s.card, "NOT SHARED WITH YOUR FRIEND");
  assert.deepEqual(s.codes, first.codes);
  assert.ok(badges(r.guest).length);
  assert.equal(s.badge, true);
}));

test("the link ends before the guest's sheet opens: that sheet says so, with its badges", () => lastLap(async (r) => {
  r.stall = true;
  r.fine(r.host, 5);
  await r.until(() => r.guest.G.player.finished, "the guest home", 40);
  assert.equal(r.guest.G.state, "race");
  r.pair[0].close();
  await r.until(() => r.guest.G.state === "results", "the guest's sheet", 40);
  const s = screen(r.guest);
  assert.equal(s.card, "NOT SHARED WITH YOUR FRIEND");
  assert.ok(badges(r.guest).length);
}));

test("a guest that leaves a provisional sheet keeps its badges", () => lastLap(async (r) => {
  await provisional(r);
  r.guest.G.quitToMenu();
  assert.ok(badges(r.guest).length);
}));

test("a guest that closes the page on a provisional sheet keeps its badges", () => lastLap(async (r) => {
  const { guest } = r;
  await provisional(r);
  guest.sandbox.dispatchEvent({ type: "pagehide" });
  const kept = badges(guest);
  assert.ok(kept.length);
  guest.G.quitToMenu();
  assert.deepEqual(badges(guest), kept);
}));

test("a host that quits with every friend home sends the result first", () => lastLap(async (r) => {
  const { host, guest } = r;
  await r.home();
  assert.equal(host.G.state, "race"); assert.equal(guest.G.state, "race");
  host.G.quitToMenu();
  assert.equal(host.G.state, "menu");
  const order = [...host.G.cars].sort((a, b) => a.finPos - b.finPos).map((c) => c.code);
  await r.until(() => guest.G.state === "results", "the guest's sheet", 3);
  assert.ok(guest.G.netPlay.lastResult(), "the guest holds the host's result after the link closed");
  assert.deepEqual(screen(guest).codes, order);
  assert.equal(screen(guest).card, "");
}));

test("a host that files and leaves: the guest who finishes later gets the sheet at once (#16718 m3)", () => lastLap(async (r) => {
  const { host, guest } = r, me = guest.G.player;
  guest.apex.setInput({ throttle: false, brake: true, steer: 0 });
  await r.until(() => host.G.player.finished && r.hostOn(guest).finished, "the host home", 20);
  host.G.endRace();   // what the host's own wait for a friend ends in (RaceControl POST_FINISH_CAP)
  await r.until(() => guest.G.netPlay.peerResult(), "the host's result", 3);
  host.G.quitToMenu();
  await r.until(() => !guest.G.netPlay.active(), "the link closed", 3);
  assert.equal(me.finished, false); assert.equal(guest.G.state, "race");
  guest.apex.setInput({ throttle: true, brake: false, steer: 0 });
  await r.until(() => me.finished, "the guest home", 40);
  assert.ok(guest.G.cars.some((c) => !c.finished && !c.retired), "precondition: cars still run, so the phone's own rule would wait for them");
  await r.until(() => guest.G.state === "results", "the guest's sheet", 1.5);
  assert.equal(screen(guest).card, "", "the host's result, not a provisional one");
}));

test("a host that quits with a friend still driving files nothing", () => lastLap(async (r) => {
  r.host.G.quitToMenu();
  await r.run(0.5);
  assert.equal(r.guest.G.state, "race");
  assert.equal(r.guest.G.netPlay.lastResult(), null);
}));

test("a solo race is never provisional and its badges come with the sheet", async () => {
  const g = await createGame({ track: "monza", carMeshes: false });
  try {
    await g.race("monza", "day", "dry", { laps: 1 });
    g.apex.go(); g.step(60);
    Object.assign(g.G.player, { finished: true, finishT: 60, lap: 2 });
    g.G.endRace();
    assert.equal(g.G.state, "results");
    assert.equal(screen(g).card, "");
    assert.ok(badges(g).includes("first_win"));
  } finally { g.close(); }
});
