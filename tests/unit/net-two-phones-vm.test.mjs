/* net-two-phones-vm.test.mjs — two real games in one friend room (#16372). Both phones must start from the same grid,
 * and a friend who leaves must not change the rules of the race. Run: node --test tests/unit/net-two-phones-vm.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { twoPhones } from "../helpers/two-phones.mjs";

const global = (phone, name) => phone.sandbox[name];
const inRace = (r) => () => r.host.G.state === "race" && r.guest.G.state === "race";

test("n1: a guest who goes to the grid before the host finishes qualifying starts from the host's grid", async () => {
  const r = await twoPhones({ rules: (G) => { G.raceLaps = 1; G.raceGrid = "quali"; } });
  const { host, guest } = r;
  try {
    assert.equal(r.H.startFromRoom(), true);
    await r.until(() => !host.el("quali").hidden && !guest.el("quali").hidden, "both qualifying sheets");
    guest.el("q-sim").onclick();
    assert.equal(guest.el("q-go").disabled, true, "the guest waits for the host's lap first");
    host.el("q-drive").onclick();
    await r.until(() => host.G.session === "quali" && host.G.state === "race", "the host's qualifying lap");
    await r.until(() => !guest.el("q-go").disabled, "the guest's 60 s wait ends");
    assert.match(guest.el("q-go").textContent, /NO LAP FROM THEM/);
    guest.el("q-go").onclick();
    for (let i = 0; i < 120; i++) await r.frame();
    assert.equal(guest.G.state, "menu", "no race is built before the host's grid is known");
    assert.equal(guest.el("vsfriend").hidden, false, "the guest waits in the room");
    assert.equal(r.J.status().connected, true);

    host.G.player.lastLap = host.G.player.best = 60;   // pole: the guest's sheet has only a model time for this car
    host.G.endRace();
    await r.until(() => !host.el("quali").hidden && !host.el("q-go").disabled, "the host's result");
    host.el("q-go").onclick();
    await r.until(inRace(r), "lights out on both");
    assert.equal(host.grid()[0], host.G.cars.find((c) => c.isPlayer).driverId, "the host's driven lap took pole");
    assert.equal(host.grid().length, 22);
    assert.deepEqual(guest.grid(), host.grid(), "both phones list the same 22 slots");
  } finally { r.close(); }
});

test("n1: on the pace grid, friends in different teams see every car in the same box", async () => {
  const r = await twoPhones({ rules: (G) => { G.raceLaps = 1; G.raceGrid = "tier"; }, guestTeam: 7 });
  try {
    assert.equal(r.H.startFromRoom(), true);
    await r.until(inRace(r), "lights out on both");
    const ids = [r.host, r.guest].map((g) => g.G.player.driverId), grid = r.host.grid();
    assert.notEqual(ids[0].split(":")[0], ids[1].split(":")[0], "anti-vacuity: two teams");
    assert.deepEqual(r.guest.grid(), grid);
    assert.deepEqual(ids.map((id) => grid.indexOf(id) + 1).sort(), [12, 13], "the friends start together from P12");
  } finally { r.close(); }
});

// A dry 8-lap race with tyre wear on, run on one compound: solo it is a disqualification, in a room it is not.
const LONG = { rules: (G) => { G.raceLaps = 8; G.raceGrid = "tier"; G.raceTyreWear = "real"; G.raceWeather = "dry"; }, storage: { tyreWear: "real" } };
async function onLastLap() {
  const r = await twoPhones(LONG);
  assert.equal(r.H.startFromRoom(), true);
  await r.until(inRace(r), "lights out on both");
  const { G } = r.host, P = G.player;
  assert.equal(G.lapsTarget, 8); assert.equal(G.tyres.on(), true);
  P.lap = G.lapsTarget;
  assert.equal(P.tyreLog.length, 1, "one dry compound so far");
  return { r, G, P };
}
function flag(G, P) { G.raceT = P.finishT = 100; P.finished = true; P.compoundShortAtFinish = true; }

test("n3: the last friend leaves before the flag, and the winner keeps the win", async () => {
  const { r, G, P } = await onLastLap();
  try {
    assert.equal(G.pits.compoundDue(P), false, "no compound call in a room");
    r.J.cancel(); r.guest.G.quitToMenu();
    await r.until(() => !G.netPlay.active(), "the friend's leaving reaches the host");
    assert.equal(G.pits.compoundDue(P), false, "and none once the friend has gone");
    assert.equal(global(r.host, "RaceEngineer").create(G).senseOf(P).oneCompound, false);
    flag(G, P);
    G.endRace();
    assert.ok(!P.dsq, `not disqualified (got ${P.dsq})`);
    assert.equal(P.finPos, 1);
  } finally { r.close(); }
});

test("n3: a player who quits after the flag keeps the result", async () => {
  const { r, G, P } = await onLastLap();
  try {
    flag(G, P);
    G.quitToMenu();   // the link closes first, then the race settles
    assert.equal(G.netPlay.active(), false);
    assert.ok(!P.dsq, `not disqualified (got ${P.dsq})`);
    assert.equal(P.finPos, 1, "the race was settled, and won");
  } finally { r.close(); }
});

test("n3: the next solo race holds the two-compound rule again", async () => {
  const { r, G } = await onLastLap();
  try {
    G.quitToMenu();
    await r.host.race("monza", "day", "dry", { laps: 8 });
    assert.equal(G.pits.twoCompoundApplies(), true);
  } finally { r.close(); }
});

// Hold or break one phone's next race build, in the real startRace().
function gateBuild(phone) {
  const D = global(phone, "DebrisWorld"), real = D.ready;
  let settle; const gate = new Promise((ok, no) => { settle = { ok, no }; });
  D.ready = () => { D.ready = real; return gate.then(() => real.call(D)); };
  return { open: () => settle.ok(), fail: () => settle.no(new Error("no scenery")), used: () => D.ready === real };
}
const TIER = { rules: (G) => { G.raceLaps = 1; G.raceGrid = "tier"; } };
async function bothBackThenRace(r) {
  const { host, guest, H, J } = r;
  await r.until(() => /host could not start the race/i.test(guest.el("vs-status").textContent), "the guest is told");
  assert.deepEqual([guest.el("vsfriend").hidden, guest.el("vs-room").hidden, guest.G.state], [false, false, "menu"], "and is in the room");
  assert.equal(guest.G.netPlay.active(), false);
  assert.equal(host.el("vsfriend").hidden, false, "the host's room is still up");
  for (let i = 0; i < 400; i++) await r.frame();      // longer than the lobby's 6 s of silence
  assert.equal(J.status().connected, true, "on an open link"); assert.equal(H.status().guests, 1);
  assert.equal(guest.G.raceGrid, "tier", "with the host's rules"); assert.equal(J.roomState().selfReady, true);
  assert.equal(H.startFromRoom(), true, "both are still READY");
  await r.until(inRace(r), "a second START races on both");
  assert.deepEqual(guest.grid(), host.grid());
  host.G.netPlay.sendEvent("lap", { lap: 1, code: host.G.player.code, driverId: host.G.player.driverId });
  await r.until(() => guest.G.netPlay.peerLaps().length, "the host's message");
  assert.equal(guest.G.netPlay.peerLaps().length, 1, "each message is handled once");
}

test("a host whose start throws after the guest is on the grid brings the guest back to the room", async () => {
  const r = await twoPhones(TIER), build = gateBuild(r.host);
  try {
    assert.equal(r.H.startFromRoom(), true);
    await r.until(() => r.guest.G.netPlay.active() && r.guest.G.netPlay.awaitingStart(), "the guest waits at the lights");
    build.fail();
    await bothBackThenRace(r);
  } finally { r.close(); }
});

test("a host whose start throws while the guest is still loading brings the guest back to the room", async () => {
  const r = await twoPhones(TIER), build = gateBuild(r.host), slow = gateBuild(r.guest);
  try {
    assert.equal(r.H.startFromRoom(), true);
    await r.until(() => build.used() && slow.used(), "both are loading");
    build.fail();
    for (let i = 0; i < 30; i++) await r.frame();
    slow.open();
    await bothBackThenRace(r);
  } finally { r.close(); }
});

// ── #16672: a car built over the parts budget is the same car on both phones ──
// Haas: no build of the default McLaren can pass its cap.
const HAAS = 6;
// The dearest option in every category, which FREE BUILD (on by default) lets a player fit.
function maxOut(phone) {
  const { G } = phone, { Parts, Teams } = { Parts: global(phone, "Parts"), Teams: global(phone, "Teams") }, team = Teams.LIST[G.teamIdx];
  const parts = { ...Parts.getFactorySetup(team) };
  for (const cat of Parts.CATALOG) for (const o of cat.options) {
    const trial = { ...parts, [cat.id]: o.id };
    if (Parts.getCost(trial, team) > Parts.getCost(parts, team)) parts[cat.id] = o.id;
  }
  assert.ok(Parts.getCost(parts, team) > Parts.freeBudget(team), `anti-vacuity: the ${team.id} build is over the budget`);
  G.saveTeamParts(team.id, parts);
  return { team, parts, full: G.modsFor(team, parts), factory: G.modsFor(team, Parts.getFactorySetup(team)) };
}
const same = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-9, `${why} (${a}, want ${b})`);   // the tyre row is divided out and put back
const plain = (o) => JSON.parse(JSON.stringify(o));
// The stub DOM keeps a fragment as a child and never clears the list, so the newest paint is the last one.
const flat = (el) => [...el.children].flatMap((c) => (c.className ? [c, ...flat(c)] : flat(c)));
const roomNotes = (phone) => [...phone.el("vs-roster").children].at(-1).children
  .map((li) => flat(li).find((c) => c.dataset.factoryCar != null)?.textContent ?? null);

for (const [name, grid] of [["straight to the grid", "tier"], ["through friend qualifying", "quali"]]) {
  test(`#16672: an over-budget car races as a factory car on both phones, ${name}`, async () => {
    const r = await twoPhones({ rules: (G) => { G.raceLaps = 1; G.raceGrid = grid; G.teamIdx = HAAS; } });
    const { host, guest, H, J } = r;
    try {
      const b = maxOut(host);
      assert.ok(Math.abs(b.full.speed - b.factory.speed) > 0.01, "anti-vacuity: the parts change the speed factor");
      H.roomChanged("car");
      await r.until(() => roomNotes(guest).some(Boolean), "the guest's room says so");
      assert.deepEqual(roomNotes(host), ["Over the parts budget: you race a factory car", null], "and the host's own row, only that one");
      assert.deepEqual(roomNotes(guest), [null, "Over the parts budget: races a factory car"]);
      H.setReady(true); J.setReady(true);
      await r.until(() => H.roomState().peerReady && J.roomState().peerReady, "both ready again");
      assert.equal(H.startFromRoom(), true);
      if (grid === "quali") {
        await r.until(() => !host.el("quali").hidden && !guest.el("quali").hidden, "both qualifying sheets");
        host.el("q-drive").onclick();
        await r.until(() => host.G.session === "quali" && host.G.state === "race", "the host's qualifying lap");
        same(host.G.player.mods.speed, b.factory.speed, "the lap that sets the grid is the factory car's too");
        host.G.player.lastLap = host.G.player.best = 60;
        host.G.endRace();
        guest.el("q-sim").onclick();
        await r.until(() => !host.el("quali").hidden && !host.el("q-go").disabled, "the host's result");
        host.el("q-go").onclick();
        await r.until(() => !guest.el("q-go").disabled, "the guest may go");
        guest.el("q-go").onclick();
      }
      await r.until(inRace(r), "lights out on both");
      const mine = host.G.player, theirs = guest.G.cars.find((c) => c.driverId === mine.driverId);
      assert.ok(theirs?.human && !theirs.local, "anti-vacuity: the guest's copy of the host's car");
      same(mine.mods.speed, b.factory.speed, "the factory car on its own phone");
      assert.deepEqual(plain(mine.mods), plain(theirs.mods), "the same car on both phones");
      assert.deepEqual([mine.aeroLoad, mine.visStamp, theirs.visStamp],
        [global(host, "Parts").aeroLoad(global(host, "Parts").getFactorySetup(b.team), b.team), "", ""], "factory wing and factory shape");
      assert.deepEqual(plain(host.G.getTeamParts(b.team.id)), plain(b.parts), "the saved garage keeps the build");
      host.G.quitToMenu();
      await host.race("monza", "day", "dry", { laps: 3 });
      same(host.G.player.mods.speed, b.full.speed, "a solo race still has FREE BUILD");
    } finally { r.close(); }
  });
}
