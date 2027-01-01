/* A time penalty counts on both friends' phones as soon as it is given (#16372 n2): the host's race stays open for it, and
 * both results sheets show one order.
 * Run: node --test tests/unit/net-penalty-both-phones-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { lastLap, screen, sheets } from "./net-friend-room-vm.mjs";

test("the host wins on the road with +5 s: both phones show the guest first", () => lastLap(async (r) => {
  const { host, guest } = r;
  r.fine(host, 5);
  await r.run(0.5);
  assert.equal(r.hostOn(guest).penalty, 5, "the guest counts the host's penalty before either car is home");
  await sheets(r);
  const h = screen(host), g = screen(guest);
  assert.equal(r.guestOn(host).finPos < r.hostOn(host).finPos, true, "the penalty puts the guest in front");
  assert.deepEqual(g.codes, h.codes);
  assert.equal(g.card, "", "the host's result came in time: nothing is provisional");
}));

test("the last friend home with +10 s keeps the host's race open until the penalty is served", () => lastLap(async (r) => {
  const { host, guest } = r;
  r.fine(guest, 10);
  await r.home();
  assert.ok(host.G.cars.some((c) => !c.human && !c.finished && !c.retired), "precondition: AI cars still run");
  const due = r.guestOn(host).finishT + 10;
  await r.until(() => host.G.state === "results", "the host's sheet", 40);
  assert.ok(host.G.raceT >= due || host.G.cars.every((c) => c.finished || c.retired), `filed at ${host.G.raceT}, due ${due}`);
}));

test("a blue-flag penalty after the finish reaches the other phone", () => lastLap(async (r) => {
  await r.home();
  r.fine(r.host, 5);   // no crossing is left to carry it
  await r.run(0.5);
  assert.equal(r.hostOn(r.guest).penalty, 5);
}));

test("a guest that loses the host still counts the host's +5 s", () => lastLap(async (r) => {
  r.fine(r.host, 5);
  await r.run(0.5);
  r.pair[0].close();
  await r.run(0.5);
  assert.equal(r.guest.G.netPlay.active(), false);
  assert.equal(r.hostOn(r.guest).penalty, 5);
}));

test("a friend who never came back: a stop after their crossing is no stint on the sheet", () => lastLap(async (r) => {
  const c = r.guestOn(r.host), set = (id, lap0) => ({ code: "M", id, colour: [1, 1, 1], lap0, lap1: null });
  c.tyreLog = [set("one", 0), set("two", 1)];   // the AI that drove on for them stopped after the line
  c._nStandIn = { finished: true, finishT: r.host.G.raceT, lap: 2, stintsAtFlag: 1 };
  r.host.G.endRace();
  assert.equal(c.finished, true);
  assert.deepEqual(Array.from(c.tyreLog, (s) => s.id), ["one"]);
}));
