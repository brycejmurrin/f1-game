/* onboard.test.mjs — the first-run COACH MARKS, in a VM.
 *
 * The rules this file exists for: each mark fires ONCE and is remembered across
 * a reload; a mark never stomps a race message (#announce is one channel and
 * LIGHTS OUT! owns it); the wording names the control this player actually has;
 * and the module reads REPORTS only — the brake cue's urgency, the overtake arm
 * flag, the car's own active-aero ARM state — so it can never reach the car.
 *
 * Run: node --test tests/unit/onboard.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const SRC = readFileSync(join(ROOT, "js/ui/onboard.js"), "utf8");

function load(opts = {}) {
  const stored = new Map(Object.entries(opts.stored || {}));
  const said = [];
  const ctx = vm.createContext({
    Math, console, Object, Array, Number, JSON,
    // The bind tables the marks now READ, rather than the literals they used to
    // hardcode. `binds` lets a test move a key and assert the prompt follows —
    // which is the actual contract, and the one the old string assertions could
    // not express (they passed while the aero mark named a key it was not on).
    Input: {
      touchControlsNeeded: () => !!opts.touch,
      keyboardSeen: () => !!opts.keyboardSeen,
      activeInputSource: () => opts.activeSource || (opts.touch ? "touch" : "keyboard"),
      padPresent: () => !!opts.pad,
      keyBindings: () => (opts.binds || [
        { id: "brake", label: "BRAKE", codes: ["KeyS", null] },
        { id: "overtake", label: "OVERTAKE", codes: ["KeyX", null] },
        { id: "aero", label: "ACTIVE AERO", codes: ["KeyZ", null] },
      ]),
      keyLabel: (c) => String(c || "").replace(/^Key/, ""),
      padBindings: () => [
        { id: "brake", label: "BRAKE", codes: [6, 1] },
        { id: "overtake", label: "OVERTAKE", codes: [3, null] },
        { id: "aero", label: "ACTIVE AERO", codes: opts.aeroButtons || [12, null] },
      ],
      padLabel: (i) => `BTN${i}`,
    },
    BrakeCue: { debug: () => ({ on: true, urgency: opts.urgency != null ? opts.urgency : 0 }) },
  });
  seedLog(ctx);
  vm.runInContext(SRC, ctx, { filename: absSrc("js/ui/onboard.js") });
  const O = vm.runInContext("Onboard", ctx);
  const G = {
    state: "race",
    player: { s: 0, otArmed: false, otT: 0, xOn: false, aeroX: 0, xArmed: !!opts.aeroArmed },
    announceBusy: false,
    raceT: 0,
    raceAeroMode: opts.aeroMode || "manual",
    aeroZoneAhead: () => (opts.aeroAhead != null ? opts.aeroAhead : -1),
    announce: (m, d) => said.push([m, d]),
    store: { get: (k, d) => (stored.has(k) ? stored.get(k) : d), set: (k, v) => stored.set(k, v) },
  };
  return { O, G, said, stored, on: O.create(G) };
}
const step = (on, n, dt) => { for (let i = 0; i < (n || 1); i++) on.tick(dt != null ? dt : 1 / 60); };

test("the brake mark fires once when the cue is genuinely urgent, and is remembered", () => {
  const a = load({ urgency: 0.1 });
  step(a.on, 30);
  assert.deepEqual(a.said, [], "a corner already made prompts nothing");
  const b = load({ urgency: 0.9 });
  step(b.on, 30);
  assert.equal(b.said.length, 1);
  assert.match(b.said[0][0], /^BRAKE — S — into the corner$/);
  step(b.on, 60 * 30);
  assert.equal(b.said.length, 1, "once, not once a corner");
  assert.equal(b.stored.get("onboarded") & 1, 1, "persisted");
  const again = load({ urgency: 0.9, stored: { onboarded: 1 } });
  step(again.on, 30);
  assert.deepEqual(again.said, [], "a player who has seen it is never told twice");
});

test("a bit another tab stored after load() survives the next mark's write (#11565 F4)", () => {
  const b = load({ urgency: 0.1 });
  step(b.on, 1);                                   // load() has cached the empty bitmask
  b.stored.set("onboarded", 8);                    // another tab: harvest seen
  b.G.player.otArmed = true;
  step(b.on, 1);
  assert.equal(b.said.length, 1, "the overtake mark fired");
  assert.equal(b.stored.get("onboarded"), 8 | 2, "both the external bit and the fired bit are stored");
});

test("overtake and aero fire on their own signals, and two marks never land together", () => {
  const { on, G, said } = load({ urgency: 0.9, aeroArmed: true });
  G.player.otArmed = true;
  on.tick(1 / 60);
  assert.equal(said.length, 1, "one per frame");
  step(on, 30);
  assert.equal(said.length, 1, "…and the 8 s gap holds the next one back");
  step(on, 1, 9);
  assert.equal(said.length, 2);
  step(on, 1, 9);
  assert.equal(said.length, 3);
  assert.deepEqual(said.map((s) => s[0].split(" — ")[0]), ["BRAKE", "OVERTAKE", "ACTIVE AERO"]);
  step(on, 1, 9);
  assert.equal(said.length, 3, "brake, overtake and aero — harvest is a separate gate");
  assert.equal(on.state().done, false, "four marks now; three shown is not done");
});

test("a coach mark never stomps a race message, and never speaks outside a race", () => {
  const busy = load({ urgency: 0.9 });
  busy.G.announceBusy = true;
  step(busy.on, 60);
  assert.deepEqual(busy.said, [], "LIGHTS OUT! keeps the channel");
  busy.G.announceBusy = false;
  step(busy.on, 1);
  assert.equal(busy.said.length, 1);

  const menu = load({ urgency: 0.9 });
  menu.G.state = "menu";
  step(menu.on, 60);
  assert.deepEqual(menu.said, []);
  menu.G.state = "count";
  step(menu.on, 60);
  assert.deepEqual(menu.said, [], "not during the countdown either");
});

test("a paused race shows no mark, and the mark survives to the resume", () => {
  const a = load({ urgency: 0.9 });
  a.G.paused = true;
  step(a.on, 60, 1);
  assert.deepEqual(a.said, [], "the pause card hides #announce; a mark here is burnt unseen");
  assert.equal(a.stored.get("onboarded") || 0, 0, "nothing consumed while paused");
  a.G.paused = false;
  step(a.on, 1);
  assert.equal(a.said.length, 1, "fires on the first unpaused frame");
});

test("the wording names the control the player actually has", () => {
  const touch = load({ urgency: 0.9, touch: true });
  step(touch.on, 1);
  assert.match(touch.said[0][0], /^TAP AND HOLD BRAKE/);
  const keys = load({ urgency: 0.9 });
  step(keys.on, 1);
  assert.match(keys.said[0][0], /BRAKE — S/);
  const t2 = load({ touch: true, aeroArmed: true });
  step(t2.on, 1);
  assert.match(t2.said[0][0], /^TAP AERO/);
});

// THE REGRESSION THIS FILE MISSED FOR MONTHS: the aero mark said "ACTIVE AERO
// — A" for a control bound to Z, and no assertion here could see it, because
// every expected string was written from the same defaults the module was
// hardcoding. Moving a bind and demanding the prompt follow is the only shape
// of test that catches it.
test("a rebound key is what the mark names", () => {
  const moved = load({
    aeroArmed: true,
    binds: [
      { id: "brake", label: "BRAKE", codes: ["KeyB", null] },
      { id: "overtake", label: "OVERTAKE", codes: ["KeyO", null] },
      { id: "aero", label: "ACTIVE AERO", codes: ["KeyN", "KeyM"] },
    ],
  });
  step(moved.on, 1);
  assert.match(moved.said[0][0], /^ACTIVE AERO — N OR M — /,
    "both bound slots, in order, from the live table");
});

test("a controller is named by its buttons, not by a keyboard key", () => {
  const pad = load({ aeroArmed: true, pad: true, activeSource: "controller" });
  step(pad.on, 1);
  assert.match(pad.said[0][0], /^ACTIVE AERO — BTN12 — /);
});

test("clearing the last controller button never teaches a keyboard or touch action", () => {
  for (const touch of [false, true]) {
    const aeroButtons = [null, null];
    const pad = load({ aeroArmed: true, pad: true, activeSource: "controller", touch, aeroButtons });
    step(pad.on, 1);
    assert.equal(pad.said[0][0], "ACTIVE AERO — you can open it now");
    aeroButtons[1] = 0;
    assert.equal(pad.O.prompt("aero"), "ACTIVE AERO — BTN0");
  }
});

test("an idle connected controller does not override the player's active keyboard", () => {
  const keyboard = load({ urgency: 0.9, pad: true, keyboardSeen: true, activeSource: "keyboard" });
  step(keyboard.on, 1);
  assert.match(keyboard.said[0][0], /^BRAKE — S — /,
    "the coach follows the active keyboard binding even when a pad is connected");

  const legacyFallback = load({ urgency: 0.9, pad: true, keyboardSeen: true });
  step(legacyFallback.on, 1);
  assert.match(legacyFallback.said[0][0], /^BRAKE — S — /,
    "the default source also ignores a connected but unused controller");
});

test("the aero mark waits for the ARM, and never fires in auto mode", () => {
  // It used to fire on `aeroZoneAhead() < 250` — up to 250 m BEFORE the zone,
  // where xArmed is still false and js/game.js's `if (!c.xArmed) c.xOn = false`
  // discards the toggle in the same frame. The one-shot mark was spent teaching
  // a press that does nothing. It now waits until the car can actually take it.
  const early = load({ aeroAhead: 120, aeroArmed: false });
  step(early.on, 60);
  assert.deepEqual(early.said, [], "approaching the zone is not yet a usable control");
  early.G.player.xArmed = true;
  step(early.on, 1);
  assert.equal(early.said.length, 1, "armed: now the press does something");
  assert.match(early.said[0][0], /^ACTIVE AERO/);

  // In auto mode the game opens the wing itself, the toggle is never read and
  // the button is hidden — naming a key there is worse than silence.
  const auto = load({ aeroArmed: true, aeroMode: "auto" });
  step(auto.on, 60);
  assert.deepEqual(auto.said, [], "auto mode: the player has no control to be taught");

  // Already open is not a teaching moment either — and it is the FLAP's travel
  // that says so, not the xOn switch (docs/PHYSICS.md's flat rule).
  const open = load({ aeroArmed: true });
  open.G.player.aeroX = 0.5;
  step(open.on, 60);
  assert.deepEqual(open.said, [], "the wing is already open");
});

test("a red-flag standing restart does not burn one of the two races", () => {
  // A restart runs count -> race just like a real start. Telling them apart is
  // the race clock: a genuine start is at zero, a restart resumes the clock the
  // flag stopped. Without this a red-flagged race spent both allowances before
  // the player had seen a single mark.
  const { on, G } = load({ urgency: 0.9 });
  step(on, 1);
  assert.equal(on.state().races, 0, "the first start is counted on its NEXT lights-out");
  G.state = "count"; on.tick(1 / 60); G.state = "race"; on.tick(1 / 60);
  assert.equal(on.state().races, 1, "a genuine start at raceT 0 counts");
  G.raceT = 42;                       // the flag stopped a race already running
  G.state = "count"; on.tick(1 / 60); G.state = "race"; on.tick(1 / 60);
  assert.equal(on.state().races, 1, "the standing restart must NOT count");
});

test("it stops after two races even with a mark unseen, and reset() puts it back", () => {
  const { on, G, said } = load({ urgency: 0.9 });
  step(on, 1);
  assert.equal(said.length, 1);
  for (let r = 0; r < 3; r++) { G.state = "count"; on.tick(1 / 60); G.state = "race"; on.tick(9); }
  assert.equal(on.state().done, true, "three lights-out sequences: the player has learned the car");
  assert.equal(said.length, 1, "only the brake mark ever had a signal; the cap stops the rest");
  on.reset();
  assert.equal(on.state().shown, 0);
  assert.equal(on.state().done, false);
});

test("harvest clip cue fires once on a full pack at straight-line pace", () => {
  const { on, G, said } = load({ stored: { onboarded: 7 } });
  G.player = {
    energy: 0.99, deploying: false, otT: 0, otArmed: false, xArmed: false, aeroX: 0,
    speed: 70, throttleDemand: 0.4, brakeDemand: 0,
  };
  G.vTop = () => 90;
  on.tick(1 / 60);
  assert.equal(said.length, 1);
  assert.match(said[0][0], /ENERGY FULL — DEPLOY ON STRAIGHTS/);
  assert.match(said[0][0], /a full battery stops harvesting, so spend some/);
  step(on, 30);
  assert.equal(said.length, 1, "once only");
});

test("the module reads reports only — no Tracks, no curvature, no car writes", () => {
  assert.doesNotMatch(SRC, /Tracks\./, "the arc must not reach the driver: no Tracks read");
  assert.doesNotMatch(SRC, /curvature/, "…and no curvature");
  assert.doesNotMatch(SRC, /\bp\.[a-zA-Z]+\s*=[^=]/, "never assigns to the car");
  assert.doesNotMatch(SRC, /G\.player\.[a-zA-Z]+\s*=[^=]/, "…through any spelling");
});

// Behaviour, not spelling: the regexes above miss `const car = G.player; car.speed *= 0.5`. Run every mark's path
// with the car behind a Proxy that records any write, whatever alias the module holds it by.
test("ticking every mark's path writes nothing to the car, through any alias", () => {
  const writes = [];
  const guard = (car) => new Proxy(car, {
    set(t, k, v) { writes.push(String(k)); t[k] = v; return true; },
    defineProperty(t, k, d) { writes.push(String(k)); return Reflect.defineProperty(t, k, d); },
    deleteProperty(t, k) { writes.push(String(k)); return Reflect.deleteProperty(t, k); },
  });
  const car = { s: 0, otArmed: false, otT: 0, xOn: false, aeroX: 0, xArmed: false, energy: 0.5, deploying: false,
    speed: 70, throttleDemand: 0.4, brakeDemand: 0 };
  const said = [];
  for (const opts of [{ urgency: 0.9 }, {}, { aeroArmed: true }, { stored: { onboarded: 7 } }, { touch: true }, { pad: true }]) {
    const h = load(opts);
    h.G.vTop = () => 90;
    h.G.player = guard({ ...car, xArmed: !!opts.aeroArmed });
    step(h.on, 30);
    h.G.player = guard({ ...car, otArmed: true });
    step(h.on, 30, 4);
    h.G.player = guard({ ...car, energy: 0.99 });
    step(h.on, 30, 4);
    said.push(...h.said);
  }
  assert.ok(said.length >= 4, `the brake, overtake, aero and harvest paths ran (${said.length} marks)`);
  assert.deepEqual(writes, [], "the coach marks wrote to the car");
});

// THE TWO-RACE BUDGET OUTLIVES THE PAGE. `races` was session memory while the
// bitmask persisted, so RACES_MAX restarted at every load and an unseen mark
// could still appear many sessions in. It is stored beside the bitmask now.
test("the race budget survives a reload: two races in one session, a third start in the next, done", () => {
  const first = load();
  const run = (o) => { o.G.state = "count"; o.on.tick(1 / 60); o.G.state = "race"; o.on.tick(9); };
  run(first); run(first);
  assert.equal(first.on.state().races, 2);
  assert.equal(first.stored.get("onboardRaces"), 2, "persisted as it counts");
  const next = load({ stored: Object.fromEntries(first.stored) });
  assert.equal(next.on.state().races, 2, "a new page load starts from the stored count, not 0");
  run(next);
  assert.equal(next.on.state().done, true, "past RACES_MAX: no more marks, in any session");
  next.on.reset();
  assert.equal(next.stored.get("onboardRaces"), 0, "reset() gives the marks their two races back");
});

// REPEAT CONTROL REMINDERS (js/ui/key-binds.js, Onboard.resetControlsRefresher) re-arms the
// three CONTROL marks only. It ran the whole reset(): the harvest mark re-armed and the stored
// race count was wiped — and a veteran past the two-race cap would otherwise see nothing at all.
test("REPEAT CONTROL REMINDERS re-arms brake, overtake and aero only, keeps the harvest mark and the race count", () => {
  const vet = load({ urgency: 0.9, stored: { onboarded: 15, onboardRaces: 3 } });
  assert.equal(vet.on.state().done, true, "a veteran: every mark seen, past the race cap");
  assert.equal(vet.O.resetControlsRefresher(), true);
  assert.equal(vet.on.state().shown, 8, "shown &= ~7: the harvest bit stays");
  assert.equal(vet.stored.get("onboarded"), 8, "persisted");
  assert.equal(vet.stored.get("onboardRaces"), 3, "the race count is left alone");
  assert.equal(vet.on.state().races, 3);
  assert.equal(vet.on.state().done, false, "the re-armed reminders get their own window");
  const run = () => { vet.G.state = "count"; vet.on.tick(1 / 60); vet.G.state = "race"; vet.on.tick(1 / 60); };
  run();
  step(vet.on, 30);
  assert.equal(vet.said.length, 1, "the brake reminder shows again");
  assert.equal(vet.said[0][0].split(" — ")[0], "BRAKE", "…the brake one");
  run(); run();
  assert.equal(vet.on.state().done, true, "two more races and the window closes again");
  assert.equal(vet.stored.get("onboardRaces") > 3, true, "the count kept counting from where it was");
});

// UI-04 (hunt2): announce() drops "coach" lines on the TV cameras and on a
// full queue (returns false). The mark was saved as seen BEFORE that answer,
// so a first race on a TV camera spent BRAKE / OVERTAKE / ACTIVE AERO unseen.
test("a mark the banner refuses stays unseen and fires once the banner accepts it", () => {
  const a = load({ urgency: 0.9 });
  let accept = false;
  a.G.announce = (m, d) => { if (!accept) return false; a.said.push([m, d]); return true; };
  step(a.on, 60);
  assert.deepEqual(a.said, [], "nothing shown on a TV camera");
  assert.equal(a.stored.get("onboarded") || 0, 0, "and nothing saved as seen");
  accept = true;
  step(a.on, 1, 1.1);
  assert.equal(a.said.length, 1, "the retry lands once the banner takes coach lines again");
  assert.match(a.said[0][0], /^BRAKE/);
  assert.equal(a.stored.get("onboarded") & 1, 1, "saved only now");
});

// Clean-room audit fix 59: G.state stays "race" on the cool-down lap
// (game.js soloPlayerDone), so a tip could land after the chequered flag.
test("no first-race tip once the player has finished or retired", () => {
  for (const flag of ["finished", "retired"]) {
    const a = load({ urgency: 0.9 });
    a.G.player[flag] = true;
    step(a.on, 30);
    assert.deepEqual(a.said, [], "no tip after the player's race is over (" + flag + ")");
  }
});
