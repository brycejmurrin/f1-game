/* sporting-regs.test.mjs — the 2026 Sporting Regulations the player is held
 * to (js/race/sporting-regs.js), in a VM: the two-dry-compound verdict at the
 * flag (B6.3.6), the give-back window for a place gained under the Safety Car
 * / VSC (B5.12.2(c), B5.13.2(c); priced per the 2026 Penalty Guidelines), the
 * championship-order grid when no qualifying is held (B2.5.4(a)), a false
 * start at lights-out (B5.11.1; throttle at green or launch inside 0.2 s), and
 * blue-flag compliance while being lapped (App. H 2.5.5(e) / App. L Ch. IV 2(a);
 * Driving Standards §K; Penalty Guidelines Flag Signals → +5 s).
 *
 * The module is pure over the car records it is handed, so a car here is a
 * plain object: {prog, retired, finished, pitState, tyreLog, penalty}.
 *
 * Run: node --test tests/unit/sporting-regs.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { symbolSource } from "../helpers/game-source.mjs";

const ctx = vm.createContext({});
vm.runInContext(readFileSync(join(ROOT, "js/race/sporting-regs.js"), "utf8"), ctx, { filename: absSrc("js/race/sporting-regs.js") });
const R = vm.runInContext("SportingRegs", ctx);
const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

const log = (...codes) => codes.map((code, i) => ({ code, lap0: i * 5, lap1: null }));

// ── 1. TWO DRY COMPOUNDS ────────────────────────────────────────────────────

test("#10588 R2: the wet-tyre waiver is that car's stint log, not the other car's", () => {
  const wet = { driverId: "w", tyreLog: log("M", "I"), penalty: 0 };
  const dry = { driverId: "d", tyreLog: log("M"), penalty: 0 };
  const out = R.applyCompoundRule([wet, dry], { applies: true });
  assert.equal(out.map((c) => c.driverId).join(","), "d");
  assert.equal(wet.dsq, undefined, "B6.3.6: an intermediate set lifts only the car that used it");
  assert.equal(dry.dsq, "one dry compound");
});

test("one dry compound is short; two different ones are not; a wet set lifts the rule", () => {
  assert.equal(R.compoundShort(log("M")), true, "a no-stop race");
  assert.equal(R.compoundShort(log("M", "M")), true, "a stop onto the SAME compound is still one");
  assert.equal(R.compoundShort(log("S", "H")), false);
  assert.equal(R.compoundShort(log("M", "I")), false, "an intermediate set lifts the obligation");
  assert.equal(R.compoundShort(log("W")), false);
  assert.equal(R.compoundShort(null), true, "no log is no second compound");
  // compoundsRun stays module-local; compoundShort covers the dry-count rule.
  assert.equal(R.compoundShort(log("S", "M", "S")), false, "two distinct dry compounds: not short");
});

test("#10588 C2: a place gained in a local yellow is warned, then +10 s", () => {
  const me = { prog: 10, code: "PLY" }, them = { prog: 20, code: "AAA" };
  const back = R.createYellowWatch(5);
  assert.equal(back.tick(me, [me, them], true, 0.1), null, "the first sample only primes");
  me.prog = 30;
  assert.equal(back.tick(me, [me, them], true, 0.1).type, "warn");
  me.prog = 5;
  assert.equal(back.tick(me, [me, them], true, 0.1).type, "cleared", "giving the place back cancels it");

  const held = R.createYellowWatch(1);
  const a = { prog: 10 }, b = { prog: 20 };
  held.tick(a, [a, b], true, 0);
  a.prog = 30;
  assert.equal(held.tick(a, [a, b], true, 0).type, "warn");
  const pen = held.tick(a, [a, b], true, 1.1);
  assert.equal(pen.type, "penalty");
  assert.equal(pen.sec, 10);
  R.addPenalty(a, "caution-pass", pen.sec, "overtaking under yellow");
  assert.equal(a.penalty, 10);

  const green = R.createYellowWatch(5);
  const c = { prog: 10 }, d = { prog: 20 };
  green.tick(c, [c, d], false, 0);
  c.prog = 30;
  assert.equal(green.tick(c, [c, d], false, 0.1), null, "outside the yellow sector nothing is owed");
});

test("#10588 C2: a stricken car and a place taken back are not a yellow offence, and a later pass still is", () => {
  const me = { prog: 10 }, slow = { prog: 20, stricken: true };
  const fair = (o) => !!o.stricken;
  const skip = R.createYellowWatch(5, fair);
  skip.tick(me, [me, slow], true, 0);
  me.prog = 30;
  assert.equal(skip.tick(me, [me, slow], true, 0.1), null, "passing a stricken car is legal");

  const me2 = { prog: 30 }, them = { prog: 10 };
  const back = R.createYellowWatch(5);
  back.tick(me2, [me2, them], true, 0);
  me2.prog = 10; them.prog = 30;
  assert.equal(back.tick(me2, [me2, them], true, 0.1), null, "they came past us");
  me2.prog = 40; them.prog = 20;
  assert.equal(back.tick(me2, [me2, them], true, 0.1), null, "taking the place back is not a second offence");

  const again = R.createYellowWatch(1);
  const a = { prog: 15 }, b = { prog: 20 }, c = { prog: 30 };
  again.tick(a, [a, b, c], true, 0);
  a.prog = 25;
  assert.equal(again.tick(a, [a, b, c], true, 0).type, "warn");
  assert.equal(again.tick(a, [a, b, c], true, 1.1).type, "penalty");
  a.prog = 40;
  assert.equal(again.tick(a, [a, b, c], true, 0).type, "warn", "a later pass in the same yellow is still charged");
  again.reset();
  const e = { prog: 40 };
  a.prog = 10;
  again.tick(a, [a, e], true, 0);
  a.prog = 50;
  assert.equal(again.tick(a, [a, e], true, 0).type, "warn", "a new race can be charged again");
});

test("local yellow charges a finishing pass once, even when the rival takes the flag in the same sample", () => {
  for (const finishT of [null, 100.005]) {
    const w = R.createYellowWatch(5), p = { prog: 99 }, rival = { prog: 99.5 }, cars = [p, rival];
    w.tick(p, cars, true, DT);
    Object.assign(p, { prog: 100.1, finished: true, finishT: 100 });
    if (finishT) Object.assign(rival, { prog: 100.2, finished: true, finishT }); // more overshoot, later crossing
    const ev = w.tick(p, cars, true, DT);
    assert.equal(ev?.type, "penalty");
    assert.equal(ev.sec, 10);
    assert.equal(w.tick(p, cars, true, DT), null);
  }
});

test("a yellow place owed at the line is returned only if the rival crosses first", () => {
  for (const [finishT, first] of [[100.005, false], [99.995, true], [null, false]]) {
    const w = R.createYellowWatch(5), p = { prog: 98 }, rival = { prog: 99 }, cars = [p, rival];
    w.tick(p, cars, true, DT);
    p.prog = 99.5;
    assert.equal(w.tick(p, cars, true, DT).type, "warn");
    Object.assign(p, { prog: 101, finished: true, finishT: 100 });
    Object.assign(rival, { prog: 100.5, finished: true, finishT });
    const ev = w.tick(p, cars, false, DT); // yellow ended, the debt did not
    assert.equal(ev.type, first ? "cleared" : "penalty");
    if (!first) assert.equal(ev.sec, 10);
    assert.equal(w.info().owed, 0);
  }
});

test("VSC and SC credit a place returned on the finishing step only on an earlier same-lap crossing", () => {
  for (const level of [2, 3]) {
    for (const [finishT, lap, returned] of [[99.995, 4, true], [100, 4, false], [100.005, 4, false],
      [null, 4, false], [99.995, 3, false]]) {
      const w = R.createPassWatch(5), p = { prog: 98, lap: 3 }, rival = { prog: 99, lap: 3 }, cars = [p, rival];
      w.tick(p, cars, level, DT);
      p.prog = 99.5;
      assert.equal(w.tick(p, cars, level, DT).type, "warn");
      Object.assign(p, { prog: 101, lap: 4, finished: true, finishT: 100 });
      Object.assign(rival, { prog: 100.5, lap, finished: true, finishT }); // less overshoot even when first
      const ev = w.tick(p, cars, level, DT);
      assert.equal(ev.type, returned ? "cleared" : "penalty");
      if (!returned) assert.equal(ev.sec, 10);
      assert.equal(w.info().owed, 0);
      assert.equal(w.tick(p, cars, level, DT), null);
    }
  }
});

test("#10840: a yellow place still owed at a red-flag restart is charged by settle(), not wiped", () => {
  const w = R.createYellowWatch(5);
  const a = { prog: 10 }, b = { prog: 20 };
  w.tick(a, [a, b], true, 0);
  a.prog = 30;
  assert.equal(w.tick(a, [a, b], true, 0.1).type, "warn");
  const ev = w.settle();
  assert.deepEqual([ev.type, ev.n, ev.sec], ["penalty", 1, 10], "the owed place is charged at the flat yellow tariff");
  assert.equal(w.info().owed, 0, "and the debt is cleared");
  assert.equal(w.settle(), null, "nothing owed: nothing to charge");
  const red = symbolSource("function redFlagRestart(");
  const at = red.indexOf("yellowPassCall(yellowWatch.settle())"), exit = red.indexOf("Scopes.exit(\"race\", { why: \"restart-red\"");
  assert.ok(at > 0 && at < exit, "redFlagRestart charges the owed yellow place before the pass-watch scope exit resets it");
});

// game.js's own yellowPassCall / scPassCall with a stub net session (#10840 review blocker): a pass charged at
// the flag missed the finishing LAP, so either watch must resend the ledger with the penalty (#10267).
function passCalls(finished) {
  const src = ["function penLap(", "function yellowPassCall(", "function scPassCall("].map(symbolSource).join("\n");
  const sent = [];
  const c = vm.createContext({
    player: { penalty: 0, penaltyWhy: null, lap: 12, code: "PLY", local: true, finished }, resultT: 9, soundOn: false,
    Log: { info() {} }, announce() {}, raceCtl: { level: 1 }, SportingRegs: R,
    yellowWatch: { info: () => ({ owed: 0 }) }, scWatch: { info: () => ({ owed: 0 }) },
    netPlay: { active: () => true, reportLap: (d) => sent.push(d), penWire: (p) => ({ pen: p.penalty, pw: p.penaltyWhy }) },
  });
  vm.runInContext(src + "\nthis.yellow = yellowPassCall; this.sc = scPassCall;", c, { filename: "game.js:pass-calls" });
  return { c, sent };
}
test("#10840: a yellow pass charged at the flag in a friend race resends the ledger with the penalty", () => {
  const { c, sent } = passCalls(true);
  c.yellow({ type: "penalty", n: 1, sec: 5 });
  assert.equal(sent.length, 1, "one LAP resend");
  assert.deepEqual([sent[0].lap, sent[0].invalid, sent[0].pen, sent[0].pw], [12, true, 5, "overtaking under yellow"]);
  c.sc({ type: "penalty", n: 1, sec: 5 });
  assert.equal(sent.length, 2, "the SC watch shares the same resend");
  assert.equal(sent[1].pen, 10, "carrying the running total");
  const mid = passCalls(false);
  mid.c.yellow({ type: "penalty", n: 1, sec: 5 });
  assert.equal(mid.sent.length, 0, "mid-race, the next LAP carries it");
  const guest = passCalls(true); guest.c.player.local = false;
  guest.c.yellow({ type: "penalty", n: 1, sec: 5 });
  const solo = passCalls(true); solo.c.netPlay.active = () => false;
  solo.c.yellow({ type: "penalty", n: 1, sec: 5 });
  assert.deepEqual([guest.sent.length, solo.sent.length], [0, 0], "not our car, or no friend race: nothing to send");
});

test("the verdict: DSQ in a race the rule covers, 30 s if it ended suspended, nothing otherwise", () => {
  // compoundVerdict stays module-local; applyCompoundRule owns the public surface.
  const car = { tyreLog: log("M"), penalty: 0 };
  assert.equal(R.applyCompoundRule([car], { applies: false }).length, 0, "a sprint, a short race, a wet race: no rule");
  assert.equal(car.dsq, undefined);
  assert.equal(R.applyCompoundRule([car], { applies: true }).length, 1);
  assert.equal(car.dsq, "one dry compound");
  const sus = { tyreLog: log("M"), penalty: 0 };
  assert.equal(R.applyCompoundRule([sus], { applies: true, suspended: true }).length, 0);
  assert.equal(sus.penalty, 30);
  assert.equal(R.applyCompoundRule([{ tyreLog: log("M", "H"), penalty: 0 }], { applies: true }).length, 0, "complied");
  const retired = { tyreLog: log("M"), retired: true, penalty: 0 };
  assert.equal(R.applyCompoundRule([retired], { applies: true }).length, 0,
    "a retirement is not judged on a stop it never reached");
});

test("flag-time compound compliance survives later live-log changes without freezing unfinished cars", () => {
  const car = { finished: true, compoundShortAtFinish: true, tyreLog: log("S"), penalty: 0 };
  car.tyreLog[0].code = "W"; car.tyreLog.push({ code: "M" });
  assert.equal(R.applyCompoundRule([car], { applies: true }).length, 1, "post-flag fit or mutation cannot erase the verdict");
  assert.equal(car.dsq, "one dry compound");
  const sus = { finished: true, compoundShortAtFinish: true, tyreLog: log("S"), penalty: 0 };
  assert.equal(R.applyCompoundRule([sus], { applies: true, suspended: true }).length, 0);
  assert.equal(sus.penalty, 30);
  const ok = { finished: true, compoundShortAtFinish: false, tyreLog: log("S"), penalty: 0 };
  assert.equal(R.applyCompoundRule([ok], { applies: true }).length, 0, "a compliant finish remains compliant");
  const live = { finished: false, compoundShortAtFinish: true, tyreLog: log("S", "M"), penalty: 0 };
  assert.equal(R.applyCompoundRule([live], { applies: true }).length, 0, "unfinished cars still use their live log");
});

test("applyCompoundRule marks every offender, prices a suspended race, and clears a stale verdict", () => {
  const a = { driverId: "a", tyreLog: log("M", "H"), penalty: 0 };
  const b = { driverId: "b", tyreLog: log("S"), penalty: 5 };
  const c = { driverId: "c", tyreLog: log("M", "S"), penalty: 0, dsq: "stale from last race" };
  const out = R.applyCompoundRule([a, b, c], { applies: true });
  assert.equal(out.map((x) => x.driverId).join(","), "b");   // joined: the array is the VM realm's
  assert.equal(b.dsq, "one dry compound");
  assert.equal(b.penalty, 5, "a DSQ adds no time");
  assert.equal(c.dsq, undefined, "the previous race's verdict does not survive");
  const d = { tyreLog: log("M"), penalty: 5 };
  assert.equal(R.applyCompoundRule([d], { applies: true, suspended: true }).length, 0);
  assert.equal(d.penalty, 35, "suspended, not resumed: +30 s instead");
  assert.equal(d.dsq, undefined);
  R.applyCompoundRule([b], { applies: false });
  assert.equal(b.dsq, undefined, "a race the rule does not cover clears it too");
});

// ── 2. NO PASSING UNDER A CAUTION ───────────────────────────────────────────

/** A tiny field: the player `p` and rivals, ordered by prog. */
function field(n) {
  const p = { id: "p", prog: 100, pitState: "none" };
  const rivals = Array.from({ length: n }, (_, i) => ({ id: "r" + i, prog: 110 + i * 10, pitState: "none" }));
  return { p, rivals, all: [p].concat(rivals) };
}
const DT = 0.1;
function run(w, f, level, seconds, cautionLevel) {
  const evs = [];
  for (let t = 0; t < seconds - 1e-9; t += DT) {
    const e = cautionLevel == null ? w.tick(f.p, f.all, level, DT) : w.tick(f.p, f.all, level, DT, cautionLevel);
    if (e) evs.push(e);
  }
  return evs;
}

test("the price scale: 10 s for one kept place, 20 for two, 30 for more", () => {
  // passPenaltyS stays module-local; pin the documented seconds via createPassWatch.
  const price = (n) => {
    const w = R.createPassWatch(0.2), f = field(Math.max(n, 1));
    w.tick(f.p, f.all, 3, DT);
    f.p.prog = 110 + (n - 1) * 10 + 5;   // past n rivals under the Safety Car
    w.tick(f.p, f.all, 3, DT);
    const evs = run(w, f, 3, 1);
    const pen = evs.find((e) => e.type === "penalty");
    return pen ? pen.sec : 0;
  };
  assert.equal(price(1), 10);
  assert.equal(price(2), 20);
  assert.equal(price(3), 30);
  assert.equal(price(7), 30);
});

test("a place gained under the SC opens the window; given back in time, nothing", () => {
  const w = R.createPassWatch(5), f = field(2);
  w.tick(f.p, f.all, 3, DT);                      // primes the order
  f.p.prog = 115;                                 // past r0 under the Safety Car
  const e = w.tick(f.p, f.all, 3, DT);
  assert.equal(e.type, "warn");
  assert.equal(e.n, 1);
  run(w, f, 3, 2);
  f.p.prog = 105;                                 // back behind r0 inside 5 s
  assert.equal(w.tick(f.p, f.all, 3, DT).type, "cleared");
  assert.deepEqual(run(w, f, 3, 10), [], "no penalty once the place is back");
  assert.equal(w.info().owed, 0);
});

test("info() names the car to let by and counts the window down, for the HUD's flag chip", () => {
  const w = R.createPassWatch(5), f = field(2);
  f.rivals[0].code = "VER"; f.rivals[1].code = "HAM";
  w.tick(f.p, f.all, 3, DT);
  assert.equal(w.info().code, null, "nothing owed: no car named");
  f.p.prog = 115;                                 // past VER under the Safety Car
  assert.equal(w.tick(f.p, f.all, 3, DT).type, "warn");
  const open = w.info();
  assert.equal(open.owed, 1);
  assert.equal(open.code, "VER");
  assert.ok(open.t > 4.5 && open.t <= 5, `the window starts near 5 s (${open.t})`);
  run(w, f, 3, 2);
  assert.ok(Math.abs(w.info().t - (open.t - 2)) < 0.05, `it counts down with the race clock (${w.info().t})`);
  f.p.prog = 105;
  assert.equal(w.tick(f.p, f.all, 3, DT).type, "cleared");
  assert.deepEqual({ ...w.info() }, { owed: 0, t: 0, code: null }, "given back: the chip has nothing to show");
});

test("a place KEPT past the window is +10 s; two places are +20 s", () => {
  let w = R.createPassWatch(5), f = field(3);
  w.tick(f.p, f.all, 2, DT);
  f.p.prog = 115;                                 // past r0 under the VSC
  const evs = run(w, f, 2, 6);
  const pen = evs.find((x) => x.type === "penalty");
  assert.ok(pen, JSON.stringify(evs));
  assert.equal(pen.sec, 10);
  assert.equal(pen.n, 1);
  assert.equal(evs.filter((x) => x.type === "penalty").length, 1, "priced once");

  w = R.createPassWatch(5); f = field(3);
  w.tick(f.p, f.all, 3, DT);
  f.p.prog = 125;                                 // past r0 AND r1 in one go
  const two = run(w, f, 3, 6).find((x) => x.type === "penalty");
  assert.equal(two.sec, 20);
  assert.equal(two.n, 2);
});

test("#14991 each owed place keeps its own give-back timer under the caution", () => {
  for (const [make, level] of [[R.createPassWatch, 3], [R.createYellowWatch, true]]) {
    const w = make(5), f = field(2);
    w.tick(f.p, f.all, level, DT);
    f.p.prog = 115;
    assert.equal(w.tick(f.p, f.all, level, DT).type, "warn");
    run(w, f, level, 4.9);
    f.p.prog = 125;
    const atPass = w.tick(f.p, f.all, level, DT);
    if (atPass && atPass.type === "penalty") {
      assert.equal(atPass.n, 1, "the first 5 s closes on the second-pass tick, not priced with the new place");
      assert.equal(atPass.sec, 10);
    } else {
      assert.equal(atPass.n, 2, "two places warned when the first window has not expired yet");
    }
    assert.equal(w.info().owed, 1, "the late second pass keeps its own window after the first is priced");
    const early = run(w, f, level, 0.5);
    assert.ok(!early.some((e) => e.type === "penalty" && e.n > 1), "the second place is not lumped into an immediate multi-place charge");
    const mid = run(w, f, level, 4.4);
    assert.ok(!mid.some((e) => e.type === "penalty"), "the second pass is not charged before its 5 s");
    const last = run(w, f, level, 0.3).find((e) => e.type === "penalty");
    assert.equal(last && last.n, 1);
    assert.equal(last && last.sec, 10);
  }
});

test("the window survives the caution ending: a place taken under it is still owed", () => {
  const w = R.createPassWatch(5), f = field(1);
  w.tick(f.p, f.all, 3, DT);
  f.p.prog = 115;
  w.tick(f.p, f.all, 3, DT);
  const pen = run(w, f, 0, 6).find((x) => x.type === "penalty");
  assert.equal(pen && pen.sec, 10);
});

test("green-flag passes, and passes of a retired, finished or pitting car, are not offences", () => {
  const w = R.createPassWatch(5), f = field(4);
  w.tick(f.p, f.all, 0, DT);
  f.p.prog = 115;                                 // green: fair
  assert.equal(w.tick(f.p, f.all, 0, DT), null);
  f.rivals[1].pitState = "lane";                  // r1 is in the pit lane
  f.p.prog = 125;
  assert.equal(w.tick(f.p, f.all, 3, DT), null, "a car in the pit lane is fair game");
  f.rivals[2].finished = true;
  f.p.prog = 135;
  assert.equal(w.tick(f.p, f.all, 3, DT), null, "a car that has taken the flag");
  f.rivals[3].retired = true;
  f.p.prog = 145;
  assert.equal(w.tick(f.p, f.all, 3, DT), null, "a retired car (and it is out of the field anyway)");
  assert.deepEqual(run(w, f, 3, 6), []);
});

test("re-passing a car that came past YOU under the caution is not an offence", () => {
  const w = R.createPassWatch(5), f = field(1);
  f.rivals[0].prog = 90;                          // r0 behind the player
  w.tick(f.p, f.all, 3, DT);
  f.rivals[0].prog = 105;                         // r0 passes the player under the SC
  assert.equal(w.tick(f.p, f.all, 3, DT), null);
  f.p.prog = 110;                                 // the player takes the place back
  assert.equal(w.tick(f.p, f.all, 3, DT), null);
  assert.deepEqual(run(w, f, 3, 6), []);
});

test("passing a car slowed by an obvious problem is legal; a healthy car beside it is still owed", () => {
  const stuck = new Set();
  const w = R.createPassWatch(5, (o) => stuck.has(o)), f = field(2);
  w.tick(f.p, f.all, 3, DT);
  stuck.add(f.rivals[0]);                         // r0 spun and stopped under the SC
  f.p.prog = 115;                                 // the player drives round it
  assert.equal(w.tick(f.p, f.all, 3, DT), null, "a stricken car is fair game");
  stuck.delete(f.rivals[0]);                      // r0 recovers behind: nothing owed
  assert.deepEqual(run(w, f, 3, 6), []);
  f.p.prog = 125;                                 // r1 is healthy: that pass counts
  const e = w.tick(f.p, f.all, 3, DT);
  assert.equal(e && e.type, "warn");
  assert.equal(e.n, 1, "only the healthy car is owed");
  assert.equal(run(w, f, 3, 6).find((x) => x.type === "penalty").sec, 10);
});

test("a stricken car that came past the player may be re-passed, and it cannot owe", () => {
  const stuck = new Set();
  const w = R.createPassWatch(5, (o) => stuck.has(o)), f = field(1);
  w.tick(f.p, f.all, 3, DT);
  stuck.add(f.rivals[0]);
  f.p.prog = 115;
  w.tick(f.p, f.all, 3, DT);
  stuck.delete(f.rivals[0]);
  f.rivals[0].prog = 120;                         // r0 recovers and repasses the player
  assert.equal(w.tick(f.p, f.all, 3, DT), null);
  assert.deepEqual(run(w, f, 3, 6), [], "nothing was owed either way");
});

// THE REAL WATCH, IN THE REAL GAME. The caution is flown through the façade's
// scripted hold (G.holdCaution — the hook js/race/real-race.js uses), because the
// VM cannot raise one through debris. The pass is a teleport past exactly ONE
// car (the one directly ahead), so the verdict names that car alone: game.js's
// own scWatch.tick + stricken predicate decide, nothing here re-implements them.
test("under the safety car, passing a healthy car warns and passing a car being rescued does not (game.js scWatch)", async () => {
  const game = await createGame({ track: "monza", carMeshes: false });
  try {
    const { G, apex } = game;
    apex.headless(true);
    await game.race("monza", "day", "dry", { laps: 5 });
    const ready = await game.stepUntil(() => G.state === "race" && G.raceT > 15, { maxSteps: 60 * 40 });
    assert.ok(ready.ok, "the race is running");
    G.holdCaution(3, "SAFETY CAR");
    assert.ok((await game.stepUntil(() => apex.caution().level === 3, { maxSteps: 120 })).ok, "the held SC flies");
    game.step(30);
    const L = G.track.total;
    // Put the player DELTA metres in front of the car directly ahead of it,
    // short of the next one, on that car's lap and speed.
    const carsAhead = () => G.cars.filter((c) => c !== G.player && !c.retired && !c.finished && c.prog > G.player.prog).sort((a, b) => a.prog - b.prog);
    const passNext = async (prep) => {
      const p = G.player;
      // The next two can run side by side (1.5 m apart, #14132): wait until there is room to pass one alone.
      const room = await game.stepUntil(() => { const [a, b] = carsAhead(); return !!b && b.prog - a.prog > 8; }, { maxSteps: 60 * 30 });
      assert.ok(room.ok, "the next two cars ahead are more than 8 m apart");
      const ahead = carsAhead();
      assert.ok(ahead.length >= 2, "two cars ahead of the player");
      const [t, t2] = ahead;
      // Moving: well above stricken()'s "all but stopped" line (vTop × 0.05).
      assert.ok(t.speed > G.vTop() * 0.08 && !(t.pitState && t.pitState !== "none"), `the target runs on track (v ${t.speed})`);
      const delta = Math.min(10, (t2.prog - t.prog) / 2);
      if (prep) prep(t);
      const owedBefore = apex.caution().owed;
      const since = (game.sandbox.Log.records().slice(-1)[0] || { id: 0 }).id;
      apex.jump(((t.s + delta) % L) / L, t.speed, t.x);
      p.lap = t.lap; p.prog = t.prog + delta;
      game.step(1);
      assert.ok(p.prog > t.prog, "the player is ahead of the target after the step");
      assert.ok(p.prog < t2.prog, "and has not passed the car beyond it");
      const warns = game.sandbox.Log.records({ ns: "game", since }).filter((r) => /Caution pass warn/.test(r.msg));
      return { t, warns, owed: apex.caution().owed, owedBefore };
    };
    const rescued = await passNext((t) => { t.rescueT = 2; });
    assert.equal(rescued.warns.length, 0, "a car being rescued as stuck (rescueT > 0.25) may be passed under the SC");
    assert.equal(rescued.owed, rescued.owedBefore, "…and nothing is owed for it");
    const healthy = await passNext();
    assert.equal(healthy.t.rescueT || 0, 0, "the second target is healthy");
    assert.equal(healthy.warns.length, 1, "passing a healthy car under the SC raises the give-back warning");
    assert.equal(healthy.owed, healthy.owedBefore + 1, "one place is owed");
  } finally { game.close(); }
});

// #16707 m1 (B5.13.2(c)): after a safety car there is no overtaking until the car next crosses the line, wherever the
// flag itself dropped. Same real game as above: the SC is held, released mid-lap, and the player is put one place up.
async function passAfterFlag(level, { afterLine = false, then = 0, cautionsOff = false } = {}) {
  const game = await createGame({ track: "monza", carMeshes: false });
  try {
    const { G, apex } = game, L = G.track.total, p = () => G.player;
    apex.headless(true);
    await game.race("monza", "day", "dry", { laps: 5 });
    assert.ok((await game.stepUntil(() => G.state === "race" && G.raceT > 15, { maxSteps: 60 * 40 })).ok, "the race is running");
    G.holdCaution(level, "test");
    assert.ok((await game.stepUntil(() => apex.caution().level === level, { maxSteps: 120 })).ok, "the held flag flies");
    game.step(30);
    G.holdCaution(0);
    if (then) G.holdCaution(then, "test");
    if (cautionsOff) apex.caution(false);
    game.step(2);
    assert.equal(apex.caution().level, then, "the flag dropped");
    // Seat the player just behind the next car up, short of the line or past it, both on one lap.
    const t = G.cars.filter((c) => c !== p() && !c.retired && c.prog > p().prog).sort((a, b) => a.prog - b.prog)[0];
    const put = (c, prog) => { c.prog = prog; c.lap = Math.floor(prog / L) + 1; c.s = ((prog % L) + L) % L; c.speed = 40; };
    const lap = p().lap, line = lap * L;
    const seat = (at, mine) => { put(t, at); apex.jump((((at + mine) % L) + L) % L / L, 40, t.x + 4); put(p(), at + mine); };
    if (afterLine) {   // both drive over the line first, in order
      seat(line - 20, -12); p().lap = t.lap = lap;
      assert.ok((await game.stepUntil(() => p().lap > lap && t.lap > lap, { maxSteps: 240 })).ok, "both crossed the line");
      game.step(2);
      seat(line + 300, -12);
    } else seat(line - 1500, -12);
    game.step(2);
    const from = game.sandbox.Log.records().slice(-1)[0].id;
    const at = t.prog;
    apex.jump((((at + 10) % L) + L) % L / L, 40, t.x + 4); put(p(), at + 10);
    game.step(1);
    assert.ok(p().prog > t.prog, "the player is past");
    const rec = (re) => game.sandbox.Log.records({ since: from }).filter((r) => re.test(r.msg)).length;
    return { warned: rec(/Caution pass warn/), yellow: rec(/Yellow pass warn/) };
  } finally { game.close(); }
}

test("#16707 after a safety car a pass before the line is warned; the same pass after the line is not; a VSC ends at once", async () => {
  const before = await passAfterFlag(3);
  assert.equal(before.warned, 1, "the flag is down, but the line has not come yet");
  assert.equal((await passAfterFlag(3, { afterLine: true })).warned, 0, "racing from the line");
  assert.equal((await passAfterFlag(2)).warned, 0, "a VSC ends at once");
});

test("#16707 an AI car closing on a slower one holds its place to the line after a safety car; after a VSC it goes past", async () => {
  const game = await createGame({ track: "monza", carMeshes: false });
  try {
    const { G, apex } = game, L = G.track.total;
    // Ten seconds at most: the fast car starts 20 m behind, the pair `short` metres before the line.
    const passed = async (level, short) => {
      await game.race("monza", "day", "dry", { laps: 5 });
      apex.jump(0.1, 40, 0); apex.headless(true); apex.reset(0.3, 0, 0); apex.caution(true);
      const d = L - short - 0.3 * L;
      apex.rivals([{ dProg: d - 20, dx: 0, speed: 50 }, { dProg: d, dx: 3, speed: 30 }]);
      const [S, B] = G.cars.filter((c) => !c.isPlayer), lap = S.lap;
      const go = () => { B.speed = 30; apex.act({ steer: 0, throttle: false, brake: true }, 1 / 60, 1); };
      G.holdCaution(level, "test"); go(); go(); G.holdCaution(0);
      for (let i = 0; i < 600; i++) { go(); if (S.prog > B.prog) return S.lap > lap ? "after the line" : "before the line"; }
      return "";
    };
    assert.equal(await passed(3, 1500), "", "held behind the slower car while the line is still ahead");
    assert.equal(await passed(2, 1500), "before the line", "a VSC leaves nothing behind");
    assert.equal(await passed(3, 100), "after the line", "over the line it races");
  } finally { game.close(); }
});

test("#16707 HOW TO PLAY names the yellow penalty and the hold after a safety car", () => {
  const html = readFileSync(join(ROOT, "index.html"), "utf8");
  const entry = html.slice(html.indexOf("<dt>RACE CONTROL</dt>")).split("</dd>")[0];
  assert.match(entry, /yellow flag costs 10 s/);
  assert.match(entry, /passing stays off until you cross the line/);
});

test("#16707 a safety car that steps down to a local yellow charges one pass once; CAUTIONS off ends the hold", async () => {
  const yellow = await passAfterFlag(3, { then: 1 });
  assert.equal(yellow.warned + yellow.yellow, 1, "one pass, one watch");
  assert.equal((await passAfterFlag(3, { cautionsOff: true })).warned, 0, "CAUTIONS off");
});

test("game.js hands the pass watch its stricken-car predicate", () => {
  const src = readFileSync(join(ROOT, "js/game.js"), "utf8");
  assert.match(src, /const scWatch = SportingRegs\.createPassWatch\(0, stricken\);/, "the watch reads the shared predicate");
  const def = (/const stricken = \(o\) => [\s\S]*?;\n/.exec(src) || [""])[0];
  assert.match(def, /incidentSim\.owns\(o\)/, "a car mid-incident may be passed");
  // rescueT (a car being rescued as stuck may be passed) is proven by BEHAVIOUR
  // in the VM test below, not by the word being present.
  assert.match(def, /offroad/, "a beached car may be passed");
  assert.match(def, /vTop\(\) \* 0\.05/, "a car all but stopped on track may be passed");
  // Blue-flag watch (same stricken predicate, same raw game.js read — do not
  // add a second game.js['"] site; source-pin-hygiene ceiling is shrink-only).
  assert.match(src, /const blueWatch = SportingRegs\.createBlueFlagWatch\(stricken\);/);
  assert.match(src, /function blueFlagCall\(ev\)/);
  assert.match(src, /announce\("BLUE FLAG WARNING"/);
  assert.match(src, /announce\("\+" \+ ev\.sec \+ "s IGNORING BLUE FLAGS"/);
  assert.match(src, /blueWatch\.tick\(player, ranked/);
  assert.match(src, /blueWatch\.reset\(\)/);
  assert.match(src, /jumpStartPenalty\.tickAtGreen\(c\)/);
  assert.match(src, /jumpStartPenalty\.tickReaction\(cars\[i\]\)/);
  assert.match(src, /JumpStartPenalty\.create\(G/);
  const jmp = readFileSync(join(ROOT, "js/race/jump-start-penalty.js"), "utf8");
  assert.match(jmp, /SportingRegs\.jumpStartEarlyThrottle/);
  assert.match(jmp, /announce\("\+" \+ penS \+ "s FALSE START"/);   // the seconds come from JUMP_START_PEN_S (#11698)
});

test("a passed car that then pits or takes the flag drops the standing debt: no penalty", () => {
  for (const [label, hit] of [["pits", (o) => { o.pitState = "enter"; }], ["finishes", (o) => { o.finished = true; }]]) {
    const w = R.createPassWatch(5), f = field(1);
    w.tick(f.p, f.all, 3, DT);
    f.p.prog = 115;                               // past r0 under the SC
    assert.equal(w.tick(f.p, f.all, 3, DT).type, "warn", label);
    run(w, f, 3, 1);
    hit(f.rivals[0]);                             // the give-back is now impossible
    const evs = run(w, f, 3, 10);
    assert.ok(!evs.some((x) => x.type === "penalty"), `${label}: ${JSON.stringify(evs)}`);
    assert.equal(w.info().owed, 0, label);
  }
});

test("a passed car that is then stricken (beached, rescued) drops the debt: the give-back is impossible", () => {
  const stuck = new Set();
  const w = R.createPassWatch(5, (o) => stuck.has(o)), f = field(1);
  w.tick(f.p, f.all, 3, DT);
  f.p.prog = 115;                                 // past a HEALTHY r0 under the SC: owed
  assert.equal(w.tick(f.p, f.all, 3, DT).type, "warn");
  run(w, f, 3, 1);
  stuck.add(f.rivals[0]);                         // r0 then beaches itself behind the player
  const evs = run(w, f, 3, 10);
  assert.ok(!evs.some((x) => x.type === "penalty"), JSON.stringify(evs));
  assert.equal(w.info().owed, 0);
});

test("local yellow ignores pit-lane position changes and pauses a pre-existing give-back", () => {
  const w = R.createYellowWatch(5), f = field(2);
  w.tick(f.p, f.all, true, DT);
  f.p.prog = 115;
  assert.equal(w.tick(f.p, f.all, true, DT).type, "warn");
  const before = w.info();
  f.p.pitState = "out";
  f.p.prog = 125; // pit exit runs alongside the yellow sector
  assert.equal(w.tick(f.p, f.all, true, DT), null, "no new debt while in the lane");
  assert.equal(w.tick(f.p, f.all, true, 6), null, "cannot serve a give-back in the lane");
  assert.deepEqual(w.info(), before);
  f.p.pitState = "none";
  assert.equal(w.tick(f.p, f.all, true, DT), null, "rejoining does not replay the pit-lane pass");
  assert.equal(w.tick(f.p, f.all, true, 5).sec, 10, "the original debt resumes after rejoining");
});

test("the player in the pit lane, or already flagged, gains nothing it must give back", () => {
  const w = R.createPassWatch(5), f = field(1);
  w.tick(f.p, f.all, 3, DT);
  f.p.pitState = "out";
  f.p.prog = 115;                                 // a quick stop under the SC jumps r0
  assert.equal(w.tick(f.p, f.all, 3, DT), null);
  assert.deepEqual(run(w, f, 3, 6), []);
});

test("an owed give-back freezes while the player is in the pit lane, and resumes on exit (#8569)", () => {
  const w = R.createPassWatch(5), f = field(2);
  w.tick(f.p, f.all, 3, DT);
  f.p.prog = 115;                                 // past r0 under the Safety Car
  assert.equal(w.tick(f.p, f.all, 3, DT).type, "warn");
  run(w, f, 3, 1);
  const left = w.info().t;
  f.p.pitState = "in";                            // turns into the pits, r0 still behind
  assert.deepEqual(run(w, f, 3, 6), [], "no penalty in the pit lane, where the place cannot be given back");
  assert.equal(w.info().owed, 1, "the obligation stands");
  assert.equal(w.info().t, left, "the window is frozen, not counting down");
  f.p.pitState = "none";                          // rejoins, still ahead of r0
  const evs = run(w, f, 3, 5);
  assert.equal(evs.filter((e) => e.type === "penalty").length, 1, "kept past the resumed window: charged");
});

test("reset() forgets the order, so a re-grid cannot read as a pass", () => {
  const w = R.createPassWatch(5), f = field(1);
  w.tick(f.p, f.all, 4, DT);
  w.reset();
  f.p.prog = 115;
  assert.equal(w.tick(f.p, f.all, 4, DT), null, "the first tick after a reset only primes");
});

test("a tick touches no Set: the order buffers are reused, not cleared and refilled (#5057)", () => {
  // Set.clear() mints a new table and the refill grows it again: ~0.7-1.6 KB a
  // step over a 22-car field (Node VM census, 2026-11-11). Count every Set call.
  const calls = { make: 0, clear: 0, add: 0 };
  class CountingSet extends Set {
    constructor(it) { super(it); calls.make++; }
    clear() { calls.clear++; return super.clear(); }
    add(v) { calls.add++; return super.add(v); }
  }
  const c2 = vm.createContext({ Set: CountingSet });
  vm.runInContext(readFileSync(join(ROOT, "js/race/sporting-regs.js"), "utf8"), c2, { filename: absSrc("js/race/sporting-regs.js") });
  const w = vm.runInContext("SportingRegs", c2).createPassWatch(5), f = field(21);
  const made = calls.make;
  for (const level of [0, 3]) for (let i = 0; i < 60; i++) w.tick(f.p, f.all, level, DT);
  assert.deepEqual({ make: calls.make - made, clear: calls.clear, add: calls.add }, { make: 0, clear: 0, add: 0 });
  f.p.prog = 125;   // and it still sees a pass under the caution
  assert.equal(w.tick(f.p, f.all, 3, DT).type, "warn");
});

// ── 3. CHAMPIONSHIP-ORDER GRID ──────────────────────────────────────────────

test("champOrder: scorers by the standings comparator, the pointless behind in pace order", () => {
  const cars = [
    { driverId: "a", tier: 2 }, { driverId: "b", tier: 0 }, { driverId: "c", tier: 1 }, { driverId: "d", tier: 3 },
  ];
  const pts = { a: 12, d: 30 };
  const cmp = (x, y) => (pts[y] || 0) - (pts[x] || 0) || (x < y ? -1 : 1);
  const out = R.champOrder(cars, cmp, (id) => pts[id] || 0);
  assert.equal(out.map((c) => c.driverId).join(","), "d,a,b,c");
  assert.equal(R.champOrder(cars, cmp, () => 0), null, "round 1: nobody has scored, the caller's default stands");
  assert.equal(cars.map((c) => c.driverId).join(","), "a,b,c,d", "the input is not reordered");
});

test("a place gained under a caution and still owed at the FINISH is charged at once, and the passed car cannot clear it", () => {
  // Bug hunt 2026-09-29: after the flag `caution` is false but the window
  // still counted down its 5 s, and the result countdown (2.2 s) ended the
  // race first — no penalty. A passed car coasting by the finished player
  // also "gave the place back" and cleared the debt.
  const w = R.createPassWatch(5), f = field(2);
  w.tick(f.p, f.all, 3, DT);                      // primes the order
  f.p.prog = 115;                                 // past r0 under the Safety Car
  assert.equal(w.tick(f.p, f.all, 3, DT).type, "warn");
  f.p.finished = true;                            // crosses the line with the place kept
  f.rivals[0].prog = 130;                         // r0 then goes by the coasting, finished car
  const e = w.tick(f.p, f.all, 0, DT);
  assert.ok(e && e.type === "penalty", "charged on the first finished tick: " + JSON.stringify(e));
  assert.equal(e.sec, 10);
  assert.equal(w.info().owed, 0);
});


test("a caution pass on the finishing step is charged once, including another same-step finisher", () => {
  for (const rivalFinished of [false, true]) {
    const w = R.createPassWatch(5), f = field(2);
    w.tick(f.p, f.all, 3, DT);
    f.p.prog = 115; f.p.finished = true; f.p.finishT = 100;
    if (rivalFinished) {
      f.rivals[0].finished = true; f.rivals[0].finishT = 100.005;
      f.rivals[0].prog = 116; // overshoot cannot overturn the crossing clock
    }
    const e = w.tick(f.p, f.all, 3, DT);
    assert.equal(e && e.type, "penalty");
    assert.equal(e.sec, 10);
    assert.equal(w.info().owed, 0);
    f.p.prog = 1000; // post-flag coasting past the next car is not an offence
    assert.equal(w.tick(f.p, f.all, 3, DT), null);
    w.reset();
    assert.equal(w.tick(f.p, f.all, 3, DT), null, "reset forgets the completed race");
  }
});


test("a lapped finisher gains no position by crossing before a car one lap ahead", () => {
  const w = R.createPassWatch(5);
  const winner = { lap: 5, prog: 4001, finished: true, finishT: 99 };
  const player = { lap: 3, prog: 2999.9 };
  const ahead = { lap: 4, prog: 3999.8 };
  const cars = [winner, player, ahead];
  w.tick(player, cars, 3, DT);
  Object.assign(player, { lap: 4, prog: 3000.2, finished: true, finishT: 100.01 });
  Object.assign(ahead, { lap: 5, prog: 4000.1, finished: true, finishT: 100.02 });
  assert.equal(w.tick(player, cars, 3, DT), null, "the later crossing remains one lap ahead in the classification");
  assert.equal(w.info().owed, 0);
});

// ── 4. FALSE START (standing start) ───────────────────────────────────────────

test("jumpStart: throttle at green and a launch inside the reaction window", () => {
  const vRef = 72;
  assert.equal(R.JUMP_START_PEN_S, 5);
  assert.equal(R.JUMP_START_WHY, "false start");
  assert.equal(R.jumpStartEarlyThrottle(0, false), false);
  assert.equal(R.jumpStartEarlyThrottle(R.JUMP_START_THROTTLE, false), false, "at the gate");
  assert.equal(R.jumpStartEarlyThrottle(R.JUMP_START_THROTTLE + 0.01, false), true);
  // Fixed throttle levels, not the constant: the gate itself must stay at a resting foot.
  assert.equal(R.jumpStartEarlyThrottle(0.1, false), false, "a resting foot is no jump start");
  assert.equal(R.jumpStartEarlyThrottle(0.2, false), true, "a light but real press is");
  assert.equal(R.jumpStartEarlyThrottle(0.5, false), true, "half throttle is");
  assert.equal(R.jumpStartEarlyThrottle(1, true), false, "auto-throttle is exempt");
  assert.equal(R.jumpStartFastLaunch(0.1, vRef * R.JUMP_START_SPEED_VREF + 0.1, vRef), true);
  assert.equal(R.jumpStartFastLaunch(0.1, vRef * R.JUMP_START_SPEED_VREF, vRef), false, "at the speed gate");
  assert.equal(R.jumpStartFastLaunch(R.JUMP_START_REACT_S, 50, vRef), false, "past the window");
  assert.equal(R.jumpStartFastLaunch(0.1, 50, 0), false);
});

// ── 5. BLUE FLAGS (being lapped) ────────────────────────────────────────────

const L = 5000;
const VREF = 72;
/** Player at prog P with a lapping car `back` metres behind on the road. */
function blueField(back, extras = {}) {
  const p = { id: "p", prog: 1000, pitState: "none", speed: 50, ...extras.p };
  // Lap up: prog ahead by > L/2; physically behind by `back` on the road.
  const lapper = {
    id: "lap", code: "VER", pitState: "none", speed: 60,
    prog: p.prog - back + L,
    ...extras.lapper,
  };
  return { p, lapper, all: [p, lapper], ctx: { total: L, vRef: VREF, caution: 0, race: true } };
}
function blueRun(w, f, seconds) {
  const evs = [];
  for (let t = 0; t < seconds - 1e-9; t += DT) {
    const e = w.tick(f.p, f.all, f.ctx, DT);
    if (e) evs.push(e);
  }
  return evs;
}

test("blue flag selector: only a car a lap up, physically just behind, within the time window", () => {
  // blueFlagCar stays module-local; createBlueFlagWatch owns the public surface.
  const near = blueField(40);                       // 40 m / 60 m/s ≈ 0.67 s < 1.2 s
  const wNear = R.createBlueFlagWatch();
  assert.ok(blueRun(wNear, near, 5).some((e) => e.type === "warn"), "lapper in the window arms the watch");
  const noTrack = blueField(40);
  noTrack.ctx = { ...noTrack.ctx, total: 0 };
  assert.deepEqual(blueRun(R.createBlueFlagWatch(), noTrack, 5), [], "no track length: no flag");
  const far = blueField(200);                       // 200 / 60 ≈ 3.3 s — past the window
  assert.deepEqual(blueRun(R.createBlueFlagWatch(), far, 5), [], "past the time window: no flag");
  const sameLap = blueField(40);
  sameLap.lapper.prog = sameLap.p.prog - 40;        // behind, but not a lap up
  assert.deepEqual(blueRun(R.createBlueFlagWatch(), sameLap, 5), [], "same lap: no flag");
});

test("no blue flag → no warning and no penalty", () => {
  const w = R.createBlueFlagWatch(), f = blueField(40);
  f.lapper.prog = f.p.prog - 40;                    // same lap: no flag
  assert.deepEqual(blueRun(w, f, 10), []);
  assert.equal(w.info().hold, 0);
});

test("sustained blocking: WARNING at 4 s, then +5 s IGNORING BLUE FLAGS at 8 s", () => {
  const w = R.createBlueFlagWatch(), f = blueField(40);
  const evs = blueRun(w, f, 9);
  const warn = evs.find((e) => e.type === "warn");
  const pen = evs.find((e) => e.type === "penalty");
  assert.ok(warn, "warn: " + JSON.stringify(evs));
  assert.equal(warn.code, "VER");
  assert.ok(pen, "penalty: " + JSON.stringify(evs));
  assert.equal(pen.sec, 5);
  assert.equal(pen.code, "VER");
  assert.equal(evs.filter((e) => e.type === "warn").length, 1);
  assert.equal(evs.filter((e) => e.type === "penalty").length, 1, "one penalty per episode");
  // Still blue after the penalty: no second charge in the same episode.
  assert.deepEqual(blueRun(w, f, 10).filter((e) => e.type === "penalty"), []);
});

test("letting the lapper through clears the episode; a new hold-up can warn again", () => {
  const w = R.createBlueFlagWatch(), f = blueField(40);
  assert.equal(blueRun(w, f, 4.1).find((e) => e.type === "warn").type, "warn");
  f.lapper.prog = f.p.prog + 10;                    // past the player on the road
  assert.equal(w.tick(f.p, f.all, f.ctx, DT), null);
  assert.equal(w.info().hold, 0, "cleared when the flag drops");
  f.lapper.prog = f.p.prog - 40 + L;                // comes round again
  const again = blueRun(w, f, 4.1);
  assert.ok(again.some((e) => e.type === "warn"), "a new episode can warn");
});

test("a queue of lappers: hold time does not carry over from car A to car B (#2163)", () => {
  const w = R.createBlueFlagWatch(), f = blueField(30);
  const a = f.lapper;
  const b = { id: "lap2", code: "HAM", pitState: "none", speed: 60, prog: f.p.prog - 40 + L };
  f.all.push(b);
  const first = blueRun(w, f, 5);
  assert.ok(first.some((e) => e.type === "warn" && e.code === "VER"), "A is held past the warning");
  a.prog = f.p.prog + 10 + L;                       // A let through: now ahead on the road
  const second = blueRun(w, f, 5);
  assert.equal(w.info().code, "HAM", "B is the lapper now");
  assert.deepEqual(second.filter((e) => e.type === "penalty"), [], JSON.stringify(second));
  assert.ok(w.info().hold <= 5 + 1e-6, "B's episode starts from zero: " + w.info().hold);
  // A penalty stays latched for the whole unbroken blue spell (one per spell, not
  // one per car), so a long train cannot stack them; held past BLUE_HOLD_S, B
  // still earns the one penalty this spell has not charged yet.
  const more = blueRun(w, f, 4);
  assert.equal(more.filter((e) => e.type === "penalty").length, 1, JSON.stringify(more));
  assert.equal(more.find((e) => e.type === "penalty").code, "HAM");
});

test("exemptions: caution, pit, finished/retired, troubled player, and non-race", () => {
  const cases = [
    ["caution VSC", (f) => { f.ctx.caution = 2; }],
    ["caution SC", (f) => { f.ctx.caution = 3; }],
    ["caution red", (f) => { f.ctx.caution = 4; }],
    ["player in pit", (f) => { f.p.pitState = "lane"; }],
    ["player finished", (f) => { f.p.finished = true; }],
    ["player retired", (f) => { f.p.retired = true; }],
    ["lapper finished", (f) => { f.lapper.finished = true; }],
    ["lapper retired", (f) => { f.lapper.retired = true; }],
    ["quali / TT", (f) => { f.ctx.race = false; }],
  ];
  for (const [label, hit] of cases) {
    const w = R.createBlueFlagWatch(), f = blueField(40);
    hit(f);
    assert.deepEqual(blueRun(w, f, 10), [], label);
  }
  const stuck = new Set();
  const w = R.createBlueFlagWatch((o) => stuck.has(o)), f = blueField(40);
  stuck.add(f.p);
  assert.deepEqual(blueRun(w, f, 10), [], "troubled / stuck player");
});

// #6630: the HUD hides the blue flag (chip and radio call) under ANY caution or
// while a give-back is owed; the watch used to reset only at VSC and above, so a
// local yellow or an owed place still earned BLUE FLAG WARNING and +5 s.
test("#6630 a local yellow or an owed give-back: no blue warning, no penalty", () => {
  for (const [label, hit] of [
    ["local yellow", (f) => { f.ctx.caution = 1; }],
    ["give-back owed", (f) => { f.ctx.owed = 1; }],
    ["yellow and owed", (f) => { f.ctx.caution = 1; f.ctx.owed = 2; }],
  ]) {
    const w = R.createBlueFlagWatch(), f = blueField(40);
    hit(f);
    assert.deepEqual(blueRun(w, f, 10), [], label);
    assert.equal(w.info().hold, 0, label + ": no hold time banked");
  }
  // Control: the same lapper under green still warns, then charges.
  const evs = blueRun(R.createBlueFlagWatch(), blueField(40), 10);
  assert.deepEqual(evs.map((e) => e.type), ["warn", "penalty"], "a legitimate blue flag still bites");
});

test("#6630 parity: the watch and the HUD flag chip read one blue gate (levels 0-4, owed 0/1)", () => {
  const hud = readFileSync(join(ROOT, "js/ui/hud.js"), "utf8");
  assert.match(hud, /const caution = !!\(cn && \(cn\.level > LEVEL\.GREEN \|\| cn\.owed > 0\)\);[\s\S]{0,600}?const blueCar = _blueHeld = !caution && /,
    "hud.js speakHud's blue gate moved: re-pin it to SportingRegs.blueSuppressed");
  for (let level = 0; level <= 4; level++) {
    for (const owed of [0, 1]) {
      const hudHides = level > 0 || owed > 0;
      assert.equal(R.blueSuppressed(level, owed), hudHides, `level ${level} owed ${owed}`);
      const f = blueField(40);
      f.ctx.caution = level; f.ctx.owed = owed;
      const charged = blueRun(R.createBlueFlagWatch(), f, 10).length > 0;
      assert.equal(charged, !hudHides, `watch at level ${level} owed ${owed}`);
    }
  }
});

test("#6630 hysteresis: a flagged lapper drifting to 1.4 s keeps the watch's clock, as the HUD keeps its chip", () => {
  const hctx = vm.createContext({});
  vm.runInContext(readFileSync(join(ROOT, "js/race/sporting-regs.js"), "utf8") + ";this.SportingRegs=SportingRegs;", hctx,
    { filename: absSrc("js/race/sporting-regs.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/ui/hud-readouts.js"), "utf8") + ";this.HudReadouts=HudReadouts;", hctx,
    { filename: absSrc("js/ui/hud-readouts.js") });
  const HR = hctx.HudReadouts, RS = hctx.SportingRegs;
  const w = RS.createBlueFlagWatch(), f = blueField(40);   // 0.67 s: flagged
  assert.ok(blueRun(w, f, 2).length === 0 && w.info().hold > 1.9, "flagged and counting");
  f.lapper.prog = f.p.prog - 84 + L;                       // 84 m / 60 m/s = 1.4 s: inside the keep band
  assert.equal(HR.blueFlag(f.p, f.all, L, VREF * 0.26, f.lapper), f.lapper, "the HUD keeps the chip for the held car");
  assert.equal(HR.blueFlag(f.p, f.all, L, VREF * 0.26, null), null, "but would not raise it fresh at 1.4 s");
  const evs = blueRun(w, f, 6.5);
  assert.deepEqual(evs.map((e) => e.type), ["warn", "penalty"], "the watch did not reset on the flicker: " + JSON.stringify(w.info()));
});

// #8342 row 2 (#7930 m10): one tick with no lapper used to reset() and drop
// `pen`, so the same spell charged +5 s twice. The latch stays until that car
// is ahead on prog; a different car is a new episode.
test("#8342 row 2: one null tick keeps the blue-flag penalty latched for that car", () => {
  const w = R.createBlueFlagWatch(), f = blueField(40);
  // 80 × 0.1 s lands just under the >= 8 compare; 8.2 s crosses it.
  const first = blueRun(w, f, 8.2);
  const pens = first.filter((e) => e.type === "penalty");
  assert.equal(pens.length, 1, "8 s hold charges once: " + JSON.stringify(first.map((e) => e.type)));
  R.addPenalty(f.p, "blue-flags", pens[0].sec, "ignoring blue flags");
  f.lapper.prog = f.p.prog - 120 + L;   // 120 m / 60 m/s = 2.0 s, outside the 1.6 s keep, still a lap up
  assert.equal(w.tick(f.p, f.all, f.ctx, DT), null, "the flicker tick returns null");
  f.lapper.prog = f.p.prog - 40 + L;
  const second = blueRun(w, f, 8.2);
  const again = second.filter((e) => e.type === "penalty");
  for (const e of again) R.addPenalty(f.p, "blue-flags", e.sec, "ignoring blue flags");
  assert.equal(again.length, 0, "the latch survived the null tick: " + JSON.stringify(second.map((e) => e.type)));
  assert.equal(f.p.penalty, 5, "one addPenalty for the spell");
  f.lapper.prog = f.p.prog + 10;   // ahead on prog: the latch may end
  assert.equal(w.tick(f.p, f.all, f.ctx, DT), null);
  const b = { id: "lap2", code: "HAM", pitState: "none", speed: 60, prog: f.p.prog - 40 + L };
  f.lapper = b; f.all = [f.p, b];
  const third = blueRun(w, f, 8.2);
  assert.equal(third.filter((e) => e.type === "penalty").length, 1, "a new lapper still starts an episode that can penalise");
});

// #11004 G280: prog is cumulative, so a lapper that has passed leads by about a
// lap (L + x), not "+10". The old latch read any lead over L/2 as still behind
// and never released: the same car lapping the player again went unpenalised.
test("#11004 G280: a lapper that passes and later laps the player again is penalised again", () => {
  for (const [label, again] of [
    ["the player unlaps it, then it comes back", (f) => { f.lapper.prog = f.p.prog - 40 + L; }],
    ["it laps the player a second time", (f) => { f.lapper.prog = f.p.prog - 40 + 2 * L; }],
  ]) {
    const w = R.createBlueFlagWatch(), f = blueField(40);
    assert.equal(blueRun(w, f, 8.2).filter((e) => e.type === "penalty").length, 1, label + ": first spell charged");
    f.lapper.prog = f.p.prog + 10 + L;   // passed: ahead on the road, still a lap up on prog
    assert.equal(w.tick(f.p, f.all, f.ctx, DT), null);
    assert.equal(w.info().pen, false, label + ": the pass releases the latch");
    again(f);
    const evs = blueRun(w, f, 8.2);
    assert.equal(evs.filter((e) => e.type === "penalty").length, 1, label + ": " + JSON.stringify(evs));
  }
});

test("#7321 M3: the HUD blue-flag hold is SportingRegs.BLUE_KEEP_S, read at call time", () => {
  const hctx = vm.createContext({});
  vm.runInContext(readFileSync(join(ROOT, "js/ui/hud-readouts.js"), "utf8") + ";this.HudReadouts=HudReadouts;", hctx,
    { filename: absSrc("js/ui/hud-readouts.js") });
  // The race bundle lands after the menu bundle: a stub set after HudReadouts evaluated must still be read.
  hctx.SportingRegs = { BLUE_KEEP_S: 7.25, blueFlagCar: (...a) => a[4] };
  assert.equal(hctx.HudReadouts.blueFlag({}, [], L, 1, null), 7.25, "HudReadouts passes SportingRegs.BLUE_KEEP_S as the hold");
  assert.equal(typeof R.BLUE_KEEP_S, "number");
  assert.doesNotMatch(readFileSync(join(ROOT, "js/ui/hud-readouts.js"), "utf8"), /BLUE_HOLD_S/, "one source for the hold");
});

// #14808: the HUD hides the blue flag for a place owed under a LOCAL YELLOW too, but the race step handed the
// watch only the Safety Car debt, so the hold counted unseen: a warning at 4 s, +5 s at 8 s.
test("#14808 game.js: a place owed from a local yellow holds the blue-flag clock at 0 after the yellow drops", async () => {
  const game = await createGame({ track: "monza", carMeshes: false });
  try {
    const { G, apex } = game;
    apex.headless(true);
    await game.race("monza", "day", "dry", { laps: 5 });
    apex.caution(true);
    const ready = await game.stepUntil(() => G.state === "race" && G.raceT > 15, { maxSteps: 60 * 40 });
    assert.ok(ready.ok, "the race is running");
    const p = G.player, L = G.track.total, [passed, lapper, ...rest] = G.cars.filter((c) => c !== p);
    for (const c of rest) apex.retire(G.cars.indexOf(c));
    for (const c of [passed, lapper]) c.dnfAt = null;
    // `prog` alone decides who is ahead and who laps whom: hold both rivals at a chosen gap each step.
    let gap = 30;
    const hold = () => {
      Object.assign(passed, { prog: p.prog + gap, lap: p.lap, speed: 50 });
      Object.assign(lapper, { prog: p.prog - 40 + L, lap: p.lap + 1, speed: 60 });
      Object.assign(p, { speed: 50, rescueT: 0, offT: 0, offroad: false });
    };
    const step = (n) => { for (let i = 0; i < n; i++) { hold(); game.step(1); } };
    const blue = () => game.sandbox.Scopes.snapshot("race")["pass-watch"].blue;
    G.applyCaution({ level: 1, sector: -1, replay: true });
    step(5);
    gap = -200;   // past it under the yellow
    step(5);
    assert.equal(apex.caution().owed, 1, "the place is owed");
    G.applyCaution({ level: 0, sector: -1, replay: true });
    step(120);
    assert.equal(apex.caution().level, 0, "the yellow has dropped");
    assert.equal(apex.caution().owed, 1, "and the place is still owed");
    assert.equal(blue().hold, 0, "no hold time banked while the HUD hides the blue flag");
    gap = 200;    // the place goes back: the same lapper is now a real, visible blue flag
    step(60);
    assert.equal(apex.caution().owed, 0, "the place is returned");
    assert.ok(blue().hold > 0.5, `the blue clock runs again (${blue().hold})`);
  } finally { game.close(); }
});

test("SKIP after a player DNF under red applies the suspended-race compound tariff", async () => {
  const game = await createGame({ track: "monza", carMeshes: false });
  try {
    const { G, apex } = game;
    apex.headless(true);
    await game.race("monza", "day", "dry", { laps: 10 });
    apex.tyres({ level: "real" }); game.step(1);
    for (const car of G.cars) car.dnfAt = null;
    const rival = G.cars.find((car) => !car.human);
    assert.equal(G.pits.twoCompoundApplies(), true);
    assert.equal(R.compoundShort(rival.tyreLog), true);
    apex.retire(null);
    G.applyCaution({ level: 4, sinceT: G.raceT });
    G.els.pausebtn.onclick();
    const skip = game.sandbox.document.getElementById("pm-skip-results");
    assert.equal(skip.hidden, false, "a retired solo driver can settle the remaining field");
    skip.onclick();
    assert.equal(G.state, "results");
    assert.equal(rival.penalty, 30, "a suspension without a finisher still enforces the +30 s tariff");
    assert.equal(rival.dsq, undefined, "suspended races use a time penalty");
    assert.equal(G.player.penalty || 0, 0, "a retirement is exempt");
  } finally { game.close(); }
});

test("one dry compound: a red flag after the winner has finished is still a disqualification (#16717)", async () => {
  // B6.3.6's 30 s is for a race suspended and never resumed. One the winner has finished was not.
  const end = async (script) => {
    const game = await createGame({ track: "monza", carMeshes: false });
    try {
      const { G, apex } = game, LAPS = 10;
      await game.race("monza", "day", "dry", { laps: LAPS });
      apex.tyres({ level: "real" }); apex.go(); game.step(1);
      for (const car of G.cars) { car.dnfAt = null; car.lap = LAPS; }
      const [win, rival] = G.cars.filter((car) => !car.human);
      assert.equal(G.pits.twoCompoundApplies(), true);
      assert.equal(R.compoundShort(rival.tyreLog), true);
      const finish = () => Object.assign(win, { lap: LAPS + 1, finished: true, finishT: G.raceT });
      const red = () => { G.applyCaution({ level: 4, cause: "test", sinceT: G.raceT }); game.step(1); assert.equal(apex.caution().level, 4); };
      script(finish, red);
      G.endRace();
      assert.equal(G.state, "results");
      return { dsq: !!rival.dsq, penalty: rival.penalty || 0 };
    } finally { game.close(); }
  };
  assert.deepEqual(await end((finish) => finish()), { dsq: true, penalty: 0 }, "no red flag");
  assert.deepEqual(await end((finish, red) => { finish(); red(); }), { dsq: true, penalty: 0 }, "red after the winner finished");
  assert.deepEqual(await end((_finish, red) => red()), { dsq: false, penalty: 30 }, "red before the flag, never restarted");
  assert.deepEqual(await end((finish, red) => { red(); finish(); }), { dsq: false, penalty: 30 }, "a crossing during that red changes nothing");
});

test("a player who retires with a place owed takes no give-back penalty (HUNT-2026-11-02)", () => {
  const w = R.createPassWatch(5), f = field(2);
  w.tick(f.p, f.all, 3, DT);
  f.p.prog = 115;
  assert.equal(w.tick(f.p, f.all, 3, DT).type, "warn");
  assert.equal(w.owedN(), w.info().owed, "owedN (the race step's blue gate, #6630) is info().owed");
  assert.equal(w.owedN(), 1);
  f.p.retired = true;
  assert.deepEqual(run(w, f, 3, 10), [], "no penalty event for a retired car");
  assert.equal(w.info().owed, 0);
});

// #10711 R4: a red-flag restart grids the field in its order at the flag and resets the watch, so a
// place taken under the SC and not yet given back stood for free. settle() charges it first.
test("#10711 R4: settle() charges a place still owed and clears the window; nothing owed, nothing charged", () => {
  const w = R.createPassWatch(5), f = field(2);
  w.tick(f.p, f.all, 3, DT);
  f.p.prog = 115;                                 // past r0 under the Safety Car
  assert.equal(w.tick(f.p, f.all, 3, DT).type, "warn");
  run(w, f, 3, 1);                                // the red comes inside the window
  const pen = w.settle();
  assert.deepEqual({ ...pen }, { type: "penalty", n: 1, sec: 10 });
  assert.equal(w.info().owed, 0, "the debt is paid, not carried onto the grid");
  assert.equal(w.settle(), null, "a second settle charges nothing");
  const clean = R.createPassWatch(5), g = field(2);
  clean.tick(g.p, g.all, 3, DT);
  assert.equal(clean.settle(), null, "no place owed: no penalty at the restart");
});

test("#10866 G018: the give-back countdown freezes under a red flag and resumes after it", () => {
  const w = R.createPassWatch(5), f = field(2);
  w.tick(f.p, f.all, 3, DT);                      // primes the order
  f.p.prog = 115;                                 // past r0 under the Safety Car
  assert.equal(w.tick(f.p, f.all, 3, DT).type, "warn");
  run(w, f, 3, 2);                                // 2 s of the 5 s window spent
  assert.deepEqual(run(w, f, 4, 15), [], "15 s stopped under RED: no penalty, the cars cannot move");
  assert.equal(w.info().owed, 1, "the debt is still owed");
  const evs = run(w, f, 3, 3.5);
  assert.equal(evs.filter((e) => e.type === "penalty").length, 1, "the remaining ~3 s run out after the red flag");
});

// #14990: RED holds the field at 0.02 vTop, under stricken()'s 0.05 line, so a
// carried debt was dropped as "cleared" and a pass while braking opened a new one.
const RED_VTOP = 90;
const redSlow = (o) => !(o.pitState && o.pitState !== "none") && (o.speed || 0) < RED_VTOP * 0.05;
function slowField(n) {
  const f = field(n);
  f.p.speed = RED_VTOP * 0.4;
  for (const r of f.rivals) r.speed = RED_VTOP * 0.4;
  return f;
}

test("#14990: an SC or VSC pass followed by RED still owes, and settle() charges +10 s", () => {
  for (const level of [2, 3]) {
    const w = R.createPassWatch(5, redSlow), f = slowField(1);
    w.tick(f.p, f.all, level, DT);
    f.p.prog = 115;
    assert.equal(w.tick(f.p, f.all, level, DT).type, "warn", "level " + level);
    run(w, f, level, 1);
    f.p.speed = RED_VTOP * 0.02;
    f.rivals[0].speed = RED_VTOP * 0.02;
    const red = run(w, f, 4, 2);
    assert.ok(!red.some((e) => e.type === "cleared"), "RED must not forgive the carried place: " + JSON.stringify(red));
    assert.equal(w.info().owed, 1, "the debt carried into RED is still owed");
    assert.deepEqual({ ...w.settle() }, { type: "penalty", n: 1, sec: 10 }, "restart charges the kept place");
  }
});

test("#14990: passing at RED opens no give-back debt", () => {
  const w = R.createPassWatch(5, redSlow), f = slowField(1);
  w.tick(f.p, f.all, 4, DT);
  f.p.prog = 115;
  const ev = w.tick(f.p, f.all, 4, DT);
  assert.equal(ev, null, "a pass while the field brakes for the red is undone by the re-grid");
  assert.equal(w.info().owed, 0);
});

test("#14990: under RED a retired, finished or pitting car still drops the carried debt", () => {
  for (const [label, hit] of [["retired", (o) => { o.retired = true; }], ["finished", (o) => { o.finished = true; }], ["pits", (o) => { o.pitState = "enter"; }]]) {
    const w = R.createPassWatch(5, redSlow), f = slowField(1);
    w.tick(f.p, f.all, 3, DT);
    f.p.prog = 115;
    assert.equal(w.tick(f.p, f.all, 3, DT).type, "warn", label);
    hit(f.rivals[0]);
    const evs = run(w, f, 4, 1);
    assert.ok(evs.some((e) => e.type === "cleared"), label + ": " + JSON.stringify(evs));
    assert.equal(w.info().owed, 0, label);
  }
});

test("#14990: the yellow give-back countdown freezes under a red flag and resumes after it", () => {
  const w = R.createYellowWatch(5), f = field(2);
  w.tick(f.p, f.all, true, DT, 1);
  f.p.prog = 115;
  assert.equal(w.tick(f.p, f.all, true, DT, 1).type, "warn");
  run(w, f, true, 2, 1);
  const before = w.info().t;
  assert.deepEqual(run(w, f, false, 15, 4), [], "15 s stopped under RED: no penalty, the cars cannot move");
  assert.equal(w.info().owed, 1, "the debt is still owed");
  assert.equal(w.info().t, before, "owedT stays frozen for the whole red");
  const evs = run(w, f, true, 3.5, 1);
  assert.equal(evs.filter((e) => e.type === "penalty").length, 1, "the remaining ~3 s run out after the red flag");
});

test("#14990 game.js: SC then RED charges +10 s at the restart, and a pass at RED opens no debt", async () => {
  const game = await createGame({ track: "monza", carMeshes: false });
  try {
    const { G, apex } = game;
    apex.headless(true);
    await game.race("monza", "day", "dry", { laps: 5 });
    apex.caution(true);
    const ready = await game.stepUntil(() => G.state === "race" && G.raceT > 15, { maxSteps: 60 * 40 });
    assert.ok(ready.ok, "the race is running");
    G.holdCaution(3, "SAFETY CAR");
    assert.ok((await game.stepUntil(() => apex.caution().level === 3, { maxSteps: 120 })).ok, "the held SC flies");
    game.step(30);
    const L = G.track.total;
    const carsAhead = () => G.cars.filter((c) => c !== G.player && !c.retired && !c.finished && c.prog > G.player.prog).sort((a, b) => a.prog - b.prog);
    const room = await game.stepUntil(() => { const [a, b] = carsAhead(); return !!b && b.prog - a.prog > 8; }, { maxSteps: 60 * 30 });
    assert.ok(room.ok, "the next two cars ahead are more than 8 m apart");
    const [t, t2] = carsAhead();
    const delta = Math.min(10, (t2.prog - t.prog) / 2);
    apex.jump(((t.s + delta) % L) / L, t.speed, t.x);
    G.player.lap = t.lap; G.player.prog = t.prog + delta;
    game.step(1);
    assert.equal(apex.caution().owed, 1, "the SC pass is owed");
    G.applyCaution({ level: 4, cause: "test" });
    assert.ok((await game.stepUntil(() => apex.caution().level === 4, { maxSteps: 120 })).ok, "the red flies");
    // Keep the stolen place: under RED the rival can still roll past a stopped player,
    // which is a real give-back and would hide the settle() charge.
    const holdAhead = () => { G.player.prog = t.prog + delta; G.player.lap = t.lap; };
    for (let i = 0; i < 120; i++) { holdAhead(); game.step(1); }
    assert.equal(apex.caution().owed, 1, "RED does not clear the carried SC debt");
    let restartOk = false;
    for (let i = 0; i < 60 * 20 && G.state !== "count"; i++) { holdAhead(); game.step(1); }
    restartOk = G.state === "count";
    assert.ok(restartOk, "the red-flag restart begins");
    assert.equal(G.player.penalty, 10, "settle() charges the kept place at the restart");
  } finally { game.close(); }
});

test("#14990 game.js: a pass at RED opens no give-back debt", async () => {
  const game = await createGame({ track: "monza", carMeshes: false });
  try {
    const { G, apex } = game;
    apex.headless(true);
    await game.race("monza", "day", "dry", { laps: 5 });
    apex.caution(true);
    const ready = await game.stepUntil(() => G.state === "race" && G.raceT > 15, { maxSteps: 60 * 40 });
    assert.ok(ready.ok, "the race is running");
    G.applyCaution({ level: 4, cause: "test" });
    assert.ok((await game.stepUntil(() => apex.caution().level === 4, { maxSteps: 120 })).ok, "the red flies");
    game.step(30);
    const L = G.track.total;
    const carsAhead = () => G.cars.filter((c) => c !== G.player && !c.retired && !c.finished && c.prog > G.player.prog).sort((a, b) => a.prog - b.prog);
    const room = await game.stepUntil(() => { const [a, b] = carsAhead(); return !!b && b.prog - a.prog > 8; }, { maxSteps: 60 * 30 });
    assert.ok(room.ok, "the next two cars ahead are more than 8 m apart");
    const [t, t2] = carsAhead();
    const delta = Math.min(10, (t2.prog - t.prog) / 2);
    const since = (game.sandbox.Log.records().slice(-1)[0] || { id: 0 }).id;
    apex.jump(((t.s + delta) % L) / L, t.speed, t.x);
    G.player.lap = t.lap; G.player.prog = t.prog + delta;
    game.step(90);
    const logs = game.sandbox.Log.records({ ns: "game", since }).filter((r) => /Caution pass (warn|cleared)/.test(r.msg));
    assert.equal(logs.length, 0, "no give-back card for a pass the re-grid reverses: " + JSON.stringify(logs));
    assert.equal(apex.caution().owed, 0, "passing at RED opens no debt");
  } finally { game.close(); }
});

test("#14990 game.js: a yellow-flag owedT freezes under RED", async () => {
  const game = await createGame({ track: "monza", carMeshes: false });
  try {
    const { G, apex } = game;
    apex.headless(true);
    await game.race("monza", "day", "dry", { laps: 5 });
    apex.caution(true);
    const ready = await game.stepUntil(() => G.state === "race" && G.raceT > 15, { maxSteps: 60 * 40 });
    assert.ok(ready.ok, "the race is running");
    const p = G.player, [passed, ...rest] = G.cars.filter((c) => c !== p);
    for (const c of rest) apex.retire(G.cars.indexOf(c));
    passed.dnfAt = null;
    let gap = 30;
    const hold = () => {
      Object.assign(passed, { prog: p.prog + gap, lap: p.lap, speed: 50 });
      Object.assign(p, { speed: 50, rescueT: 0, offT: 0, offroad: false });
    };
    const step = (n) => { for (let i = 0; i < n; i++) { hold(); game.step(1); } };
    G.applyCaution({ level: 1, sector: -1, replay: true });
    step(5);
    gap = -200;
    step(5);
    assert.equal(apex.caution().owed, 1, "the yellow place is owed");
    G.applyCaution({ level: 4, cause: "test" });
    assert.ok((await game.stepUntil(() => apex.caution().level === 4, { maxSteps: 120 })).ok, "the red flies");
    const frozen = apex.caution().owedT;
    step(60);
    assert.equal(apex.caution().owed, 1, "RED keeps the yellow debt");
    assert.equal(apex.caution().owedT, frozen, "game.js passes the real caution level so owedT freezes under RED");
  } finally { game.close(); }
});

test("#14990 game.js: retiring with a yellow-flag place owed clears the debt and HUD chip", async () => {
  const game = await createGame({ track: "monza", carMeshes: false });
  try {
    const { G, apex } = game;
    apex.headless(true);
    await game.race("monza", "day", "dry", { laps: 5 });
    apex.caution(true);
    const ready = await game.stepUntil(() => G.state === "race" && G.raceT > 15, { maxSteps: 60 * 40 });
    assert.ok(ready.ok, "the race is running");
    const p = G.player, L = G.track.total, [passed, ...rest] = G.cars.filter((c) => c !== p);
    for (const c of rest) apex.retire(G.cars.indexOf(c));
    passed.dnfAt = null;
    let gap = 30;
    const hold = () => {
      Object.assign(passed, { prog: p.prog + gap, lap: p.lap, speed: 50 });
      Object.assign(p, { speed: 50, rescueT: 0, offT: 0, offroad: false });
    };
    const step = (n) => { for (let i = 0; i < n; i++) { hold(); game.step(1); } };
    G.applyCaution({ level: 1, sector: -1, replay: true });
    step(5);
    gap = -200;
    step(5);
    assert.equal(apex.caution().owed, 1, "the yellow place is owed");
    apex.retire(null);
    game.step(5);
    assert.equal(G.player.retired, true);
    assert.equal(apex.caution().owed, 0, "retirement clears the yellow debt the HUD chip reads");
    assert.equal(apex.caution().owedT, 0);
  } finally { game.close(); }
});

// The old gate is spliced back in and both watches judge the same seeded races (#15005 R1-6).
test("the pass watch skips an unchanged field and still gives every verdict", () => {
  const src = readFileSync(join(ROOT, "js/race/sporting-regs.js"), "utf8"), gate = "if (primed && caution && !sameField()) {";
  assert.equal(src.split(gate).length, 2, "one gate to splice out");
  const old = vm.createContext({});
  vm.runInContext(src.replace(gate, "if (primed && caution) {"), old, { filename: absSrc("js/race/sporting-regs.js#spliced") });
  const always = vm.runInContext("SportingRegs", old);
  const run = (S, seed) => {
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296), trace = [];
    const watch = S.createPassWatch(1, (o) => o.stricken), yellow = S.createYellowWatch(1, (o) => o.stricken);
    const cars = Array.from({ length: 22 }, (_, i) => ({ code: "C" + i, prog: 1000 - i * 6, lap: 2, retired: false, finished: false, pitState: "none", stricken: false }));
    const p = cars[14];
    let level = 0, T = 0;
    for (let step = 0; step < 500; step++) {
      T += 1 / 60;
      if (rnd() < 0.02) level = Math.floor(rnd() * 5);
      for (const c of cars) {
        if (c.finished || c.retired) continue;
        c.prog += 1;
        if (rnd() < 0.004) c.prog += (rnd() - 0.5) * 24;
        if (rnd() < 0.002) c.pitState = c.pitState === "none" ? "lane" : "none";
        if (rnd() < 0.002) c.stricken = !c.stricken;
        if (step > 400 && rnd() < 0.01) { c.finished = true; c.finishT = T; }
        else if (c !== p && rnd() < 0.0004) c.retired = true;
      }
      const ranked = cars.filter((c) => !c.retired).sort((a, b) => b.prog - a.prog);
      for (const dt of [0, 1 / 60]) {
        trace.push(watch.tick(p, ranked, level, dt), watch.info(), yellow.tick(p, ranked, level === 1, dt, level), yellow.info());
      }
    }
    return JSON.parse(JSON.stringify(trace));
  };
  const seen = new Set();
  for (let seed = 1; seed <= 60; seed++) {
    const was = run(always, seed);
    assert.deepEqual(run(R, seed), was, `seed ${seed}`);
    for (const e of was) if (e?.type) seen.add(e.type);
  }
  assert.deepEqual([...seen].sort(), ["cleared", "penalty", "warn"], "anti-vacuity: every verdict was reached");
});
