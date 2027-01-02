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
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";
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
      throttle: () => !!opts.gas,
      keyBindings: () => (opts.binds || [
        { id: "throttle", label: "GAS", codes: ["ArrowUp", "KeyW"] },
        { id: "brake", label: "BRAKE", codes: ["KeyS", null] },
        { id: "overtake", label: "OVERTAKE", codes: ["KeyX", null] },
        { id: "aero", label: "ACTIVE AERO", codes: ["KeyZ", null] },
      ]),
      keyLabel: (c) => String(c || "").replace(/^Key/, ""),
      padBindings: () => [
        { id: "throttle", label: "GAS", codes: [7, 0] },
        { id: "brake", label: "BRAKE", codes: [6, 1] },
        { id: "overtake", label: "OVERTAKE", codes: [3, null] },
        { id: "aero", label: "ACTIVE AERO", codes: opts.aeroButtons || [12, null] },
      ],
      padLabel: (i) => `BTN${i}`,
    },
    LazyBundles: { live: () => ({ wantAgentSurface: () => !!opts.harness }) },
    BrakeCue: { debug: () => ({ on: true, urgency: opts.urgency != null ? opts.urgency : 0 }) },
    ...opts.globals,
  });
  seedLog(ctx);
  vm.runInContext(SRC, ctx, { filename: absSrc("js/ui/onboard.js") });
  const O = vm.runInContext("Onboard", ctx);
  const G = {
    state: "race",
    player: { s: 0, human: true, throttleDemand: 1,   // on the gas: HOLD GAS has its own tests
       otArmed: false, otT: 0, xOn: false, aeroX: 0, xArmed: !!opts.aeroArmed },
    announceBusy: false,
    raceT: 0,
    raceAeroMode: opts.aeroMode || "manual",
    aeroZoneAhead: () => (opts.aeroAhead != null ? opts.aeroAhead : -1),
    announce: (m, d, kind, still, quiet) => said.push([m, d, kind, still, quiet]),
    recordControls: () => ({ autoThrottle: !!opts.auto }),
    store: { get: (k, d) => (stored.has(k) ? stored.get(k) : d), set: (k, v) => stored.set(k, v) },
  };
  return { O, G, said, stored, on: O.create(G, opts.lineApi), setUrgency: (u) => { opts.urgency = u; } };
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
    speed: 70, human: true, throttleDemand: 0.4, brakeDemand: 0,
  };
  G.vTop = () => 90;
  on.tick(1 / 60);
  assert.equal(said.length, 1);
  assert.match(said[0][0], /ENERGY FULL — DEPLOY ON STRAIGHTS/);
  assert.match(said[0][0], /a full battery stops harvesting, so spend some/);
  step(on, 30);
  assert.equal(said.length, 1, "once only");
});

/* HOLD GAS. Auto-throttle ships off, so a newcomer is handed a coasting car; a full battery with the pedals
   released fired ENERGY FULL as the first lesson instead. */
const coasting = { human: true, energy: 0.99, deploying: false, otT: 0, otArmed: false, xArmed: false, aeroX: 0,
  speed: 70, throttleDemand: 0, brakeDemand: 0 };
function coaster(opts = {}) {
  const h = load(opts);
  h.opts = opts;
  h.G.player = { ...coasting, ...opts.car };
  h.G.vTop = () => 90;
  return h;
}

test("HOLD GAS holds back ENERGY FULL until the throttle is first used, aloud once, then never again", () => {
  const h = coaster();
  step(h.on, 3);
  assert.deepEqual([...new Set(h.said.map((s) => s[0]))], ["HOLD ArrowUp OR W FOR GAS"], "the energy line waits");
  assert.equal(h.said[0][2], "coach");
  assert.equal(h.said[0][4], false, "the first is spoken");
  assert.deepEqual(h.said.slice(1).map((s) => s[4]), [true, true], "the rest only keep the card up: quiet");
  assert.equal(h.said[0][3](), true, "still true while the pedal is untouched");
  assert.equal(h.stored.get("onboarded") || 0, 0, "not learned by being told");
  h.G.announceBusy = true;               // the press lands under a card on screen, and is short
  h.opts.gas = true; step(h.on, 1); h.opts.gas = false;
  h.G.announceBusy = false;
  assert.equal(h.said[0][3](), false, "a queued copy is dropped");
  assert.equal(h.stored.get("onboarded"), h.O.GAS, "learned by the press");
  h.said.length = 0;
  step(h.on, 1);
  assert.equal(h.said[0][0].split(" — ")[0], "ENERGY FULL", "now the energy line may come");
  const next = coaster({ stored: Object.fromEntries(h.stored) });
  step(next.on, 30);
  assert.deepEqual(next.said, [], "the next session says neither again");
});

test("HOLD GAS names the control this player has", () => {
  assert.equal(load({ touch: true }).O.prompt("gas"), "HOLD GAS");
  assert.equal(load({ touch: true, activeSource: "phone" }).O.prompt("gas"), "HOLD GAS");
  assert.equal(load({ activeSource: "controller" }).O.prompt("gas"), "HOLD BTN7 FOR GAS");
  assert.equal(load({ binds: [] }).O.prompt("gas"), "HOLD GAS", "no key bound: no key named");
});

test("HOLD GAS is silent with auto-throttle on, for a player who has learned, and while the AI drives", () => {
  for (const opts of [{ auto: true }, { harness: true }]) {
    const h = coaster(opts);
    step(h.on, 1);
    assert.equal(h.said[0][0].split(" — ")[0], "ENERGY FULL", "nothing to hold: " + JSON.stringify(opts));
    assert.equal(h.O.holdGas(), "");
  }
  for (const stored of [{ onboarded: 15 }, { onboarded: 32 | 8 }, { onboardRaces: 3 }]) {
    const vet = coaster({ stored });
    step(vet.on, 30);
    assert.deepEqual(vet.said, [], JSON.stringify(stored));
    assert.equal(vet.O.holdGas(), "", JSON.stringify(stored));
  }
  const runUp = coaster({ car: { human: false, throttleDemand: 0.4 } });
  step(runUp.on, 30);
  assert.deepEqual(runUp.said, [], "the AI's run-up: no HOLD GAS, and no energy line either");
  assert.equal(runUp.O.holdGas(), "HOLD ArrowUp OR W FOR GAS", "the hand-over itself says it");
  runUp.G.player.human = true; runUp.G.player.throttleDemand = 0;
  step(runUp.on, 1);
  assert.equal(runUp.said[0][4], true, "the hand-over spoke it: this one only keeps it on screen");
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
    speed: 70, human: true, throttleDemand: 0.4, brakeDemand: 0 };
  const said = [];
  const coast = load();
  coast.G.player = guard({ ...car, throttleDemand: 0 });
  step(coast.on, 30);
  assert.equal(coast.said[0][0], "HOLD ArrowUp OR W FOR GAS");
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

/* ── FIRST LAP (#13579): the cold-start START DRIVING path (js/ui/first-lap.js), whose settled bit rides this mask.
 * A first visit (no `onboarded` bit, no progress rows, no link) gets ONE choice; QUICK LAP starts a flying-start time
 * trial from that one tap; the first timed lap is said at the line and the run drives on (#16327); leaving, or the flag,
 * brings a card with time, medal and ONE next step, then the full menu;
 * a returning player and a challenge link never see it, and both settle the bit for good. */
const FL_SRC = readFileSync(join(ROOT, "js/ui/first-lap.js"), "utf8");
const FL_LOG = { info() {}, warn() {}, error() {} };

// The few DOM calls FirstLap makes: getElementById, createElement, insertBefore/appendChild, remove, focus.
function flDoc() {
  const byId = new Map();
  const node = (tag) => {
    const n = {
      tagName: tag.toUpperCase(), children: [], attrs: {}, hidden: false, parentNode: null, textContent: "",
      _id: "", className: "",
      get id() { return this._id; },
      set id(v) { this._id = v; byId.set(v, this); },
      setAttribute(k, v) { this.attrs[k] = v; },
      appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
      insertBefore(c, ref) { c.parentNode = this; const i = this.children.indexOf(ref); this.children.splice(i < 0 ? this.children.length : i, 0, c); return c; },
      remove() { const p = this.parentNode; if (p) p.children.splice(p.children.indexOf(this), 1); this.parentNode = null; forget(this); },
      focus() { doc.focused = this; },
      click() { if (this.onclick) this.onclick(); },
    };
    return n;
  };
  const forget = (n) => { if (byId.get(n.id) === n) byId.delete(n.id); for (const c of n.children) forget(c); };
  const doc = {
    focused: null,
    createElement: node,
    getElementById: (id) => byId.get(id) || null,
  };
  const overlay = node("main"); overlay.id = "overlay";
  const menu = node("div"); menu.id = "menu-buttons"; overlay.appendChild(menu);
  return doc;
}

function flStore(init = {}) {
  const m = new Map(Object.entries(init));
  return { get: (k, d) => (m.has(k) ? m.get(k) : d), set: (k, v) => { m.set(k, v); }, map: m };
}

function flLoad(opts = {}) {
  const ctx = vm.createContext({
    Math, Object, Array, Number, JSON, Date, Log: FL_LOG,
    Tracks: { LIST: opts.tracks || [{ id: "bahrain" }, { id: "monza", name: "MONZA" }, { id: "spielberg" }] },
    ShareCode: { recordSession: (_store, row) => { (ctx.saved ||= []).push(row); return true; } },
    Quali: { medalFor: (t, pole, o) => (t <= pole * 0.95 && o?.platinum ? "platinum" : t <= pole ? "gold" : t <= pole * 1.07 ? "bronze" : null) },
    GameModes: { enter: (G, m) => { G.mode = m; } },
  });
  Object.assign(ctx, { PaceMath: {} });
  seedDom(ctx);   // FirstLap.fmtLap routes through Dom.fmtLap
  vm.runInContext(SRC + "\nthis.Onboard = Onboard;", ctx, { filename: absSrc("js/ui/onboard.js") });
  vm.runInContext(FL_SRC + "\nthis.FirstLap = FirstLap;", ctx, { filename: absSrc("js/ui/first-lap.js") });
  return ctx;
}

function flG(store, extra = {}) {
  const G = {
    store, state: "menu", player: null, trackIdx: 0,
    daily: { stop() { G.dailyStopped = true; }, select() {} },
    buildSelect(o) { G.staged = o && o.stagedTrackId; },
    startRace() { G.started++; },
    quitToMenu(then) { G.quit++; G.state = "menu"; if (then) then(); },
    referencePole: () => 80,
    announce(m) { G.said.push(m); return true; },
    announcer: { talking: true, speaking() { return this.talking; }, stop() { this.talking = false; } },
    ...extra,
  };
  // Test recorders live outside the literal: game-ctx-closed pins the fake to GameCtx's members.
  Object.assign(G, { started: 0, quit: 0, said: [] });
  return G;
}

function flHarness(storeInit, loc, gExtra) {
  const ctx = flLoad();
  const doc = flDoc();
  const store = flStore(storeInit);
  const G = flG(store, gExtra);
  G.openTimeTrialPicker ||= (req) => { G.request = req.kind; G.openedTT = req.kind === "daily"; G.mode = "tt"; G.staged = req.track; };
  let tickFn = null;
  const timeouts = [];
  const api = ctx.FirstLap.create(G, {
    setTimeout: (fn) => { timeouts.push(fn); },
    doc, menu: () => doc.getElementById("menu-buttons"), loc: loc || { hash: "", search: "" },
    setInterval: (fn) => { tickFn = fn; return 1; }, clearInterval: () => { tickFn = null; },
    now: () => 12345,
    openTimeTrial: (daily, staged) => { G.openedTT = daily; G.mode = "tt"; if (staged) G.staged = staged.track; },
  });
  return { ctx, doc, store, G, api, timeouts, saved: (ctx.saved ||= []), tick: () => tickFn && tickFn(), ticking: () => !!tickFn };
}

test("FirstLap #13579: FIRST_LAP is the same bit in FirstLap and Onboard, outside the coach marks' ALL", () => {
  const ctx = flLoad();
  assert.equal(ctx.FirstLap.FIRST_LAP, ctx.Onboard.FIRST_LAP);
  assert.equal(ctx.FirstLap.FIRST_LAP & ctx.Onboard.ALL, 0);
});

test("FirstLap #13579: first-visit detection: an empty store with no link is offered START DRIVING", () => {
  const ctx = flLoad();
  assert.equal(ctx.FirstLap.decide(flStore(), { hash: "", search: "" }), "offer");
  const h = flHarness();
  assert.equal(h.api.verdict, "offer");
  assert.equal(h.api.state(), "offered");
  const panel = h.doc.getElementById("first-lap");
  assert.ok(panel, "the START DRIVING section is mounted");
  assert.equal(h.doc.getElementById("first-lap-title").textContent, "START DRIVING");
  assert.equal(h.doc.getElementById("menu-buttons").hidden, true, "the full menu waits behind the choice");
  assert.ok(h.doc.getElementById("fl-quick") && h.doc.getElementById("fl-all"), "exactly the two choices");
  assert.equal(h.doc.focused, h.doc.getElementById("fl-quick"), "focus lands on QUICK LAP");
  assert.equal(h.store.get("onboarded", 0), 0, "offering alone settles nothing");
});

test("FirstLap #13579: returning-player bypass: any progress row or the settled bit shows the normal title", () => {
  for (const init of [{ onboarded: 3 }, { onboardRaces: 1 }, { pitTaught: 1 }, { "learnMedals.v1": { a: { medal: "gold" } } }, { career: { team: "x" } }, { "career.driver.0": { flavour: "driver", team: "x" } }, { "career.myteam.2": { flavour: "myteam", team: "y" } }, { records: { a: 1 } }, { "ttMedals.v1": { monza: { k: "gold" } } }]) {
    const h = flHarness(init);
    assert.equal(h.api.verdict, "returning", JSON.stringify(init));
    assert.equal(h.doc.getElementById("first-lap"), null);
    assert.equal(h.doc.getElementById("menu-buttons").hidden, false);
    assert.ok(h.store.get("onboarded", 0) & 16, "a returning player is settled, so the file is never fetched again");
  }
  const s = flHarness({ onboarded: 16 });
  assert.equal(s.api.verdict, "settled");
  assert.equal(s.doc.getElementById("first-lap"), null);
  // An empty object is no progress.
  assert.equal(flLoad().FirstLap.isReturning(flStore({ records: {} })), false);
});

test("FirstLap #14806: slotted career saves count as returning (careerSlot is not required)", () => {
  const ctx = flLoad();
  const withSlot = { "career.driver.1": { flavour: "driver", team: "haas", money: 1 }, careerSlot: "driver:0" };
  assert.equal(ctx.FirstLap.isReturning(flStore(withSlot)), true);
  assert.equal(ctx.FirstLap.decide(flStore(withSlot), { hash: "", search: "" }), "returning");
  assert.equal(ctx.FirstLap.isReturning(flStore({ careerSlot: "driver:0" })), false, "careerSlot alone is not progress");
  assert.equal(ctx.FirstLap.decide(flStore({ careerSlot: "myteam:1" }), { hash: "", search: "" }), "offer");
});

test("FirstLap #13579: challenge-link skip: #ghost= / #share= / ?go= never see START DRIVING", () => {
  const ctx = flLoad();
  for (const loc of [{ hash: "#ghost=abc", search: "" }, { hash: "#x=1&share=APXC1", search: "" }, { hash: "", search: "?go=daily" }]) {
    assert.equal(ctx.FirstLap.isChallengeLink(loc), true, JSON.stringify(loc));
    const h = flHarness({}, loc);
    assert.equal(h.api.verdict, "challenge");
    assert.equal(h.doc.getElementById("first-lap"), null);
    assert.ok(h.store.get("onboarded", 0) & 16);
  }
  assert.equal(ctx.FirstLap.isChallengeLink({ hash: "#htp-controls", search: "" }), false);
});

test("FirstLap #13579: quick-lap preset: a time trial on the first forgiving circuit the build has", () => {
  const ctx = flLoad();
  assert.deepEqual({ ...ctx.FirstLap.quickLapPreset([{ id: "bahrain" }, { id: "spielberg" }, { id: "monza" }]) }, { mode: "tt", trackId: "monza", trackIdx: 2 });
  assert.deepEqual({ ...ctx.FirstLap.quickLapPreset([{ id: "bahrain" }, { id: "spielberg" }]) }, { mode: "tt", trackId: "spielberg", trackIdx: 1 });
  assert.equal(ctx.FirstLap.quickLapPreset([{ id: "bahrain" }]).trackId, "bahrain", "no forgiving circuit: the first one");
  assert.equal(ctx.FirstLap.quickLapPreset([]), null);
});

test("FirstLap #13579: one START DRIVING tap reaches driving: QUICK LAP stages Monza TT and starts", () => {
  const h = flHarness();
  h.doc.getElementById("fl-quick").click();
  assert.equal(h.G.mode, "tt");
  assert.equal(h.G.openedTT, false, "free-play time trial, not the Daily");
  assert.equal(h.G.request, "session", "staged as a time trial: four dry laps (js/game.js openTimeTrialPicker)");
  assert.equal(h.G.staged, "monza");
  assert.equal(h.G.started, 1, "startRace ran from the one tap");
  assert.equal(h.doc.getElementById("first-lap"), null);
  assert.equal(h.doc.getElementById("menu-buttons").hidden, false, "no path leaves the title menu hidden under the race");
  assert.ok(h.store.get("onboarded", 0) & 16, "one offer: a reload mid-lap lands on the normal title");
  assert.equal(h.api.state(), "driving");
  h.tick();
  assert.equal(h.G.announcer.talking, false, "the welcome read is cut on the quick lap");
});

test("FirstLap #16327: the race runs on after the first timed lap; leaving shows time, medal, ONE next step, then the full menu", () => {
  const h = flHarness();
  h.doc.getElementById("fl-quick").click();
  h.G.state = "race";
  h.G.player = { lap: 1, lastLap: undefined, throttleDemand: 0 };   // a flying start: lastLap unset until lap 1 ends
  h.tick();
  h.G.player.throttleDemand = 1;
  h.tick();
  h.G.player.lap = 2; h.G.player.lastLap = 84.5;
  h.tick();
  assert.equal(h.G.quit, 0, "the first lap does not end the run");
  assert.equal(h.G.state, "race");
  assert.equal(h.ticking(), true);
  assert.equal(h.doc.getElementById("first-lap"), null, "no card over the driving");
  assert.deepEqual(h.G.said, ["LAP 1:24.500 · BRONZE MEDAL"], "the line says the time and the medal");
  h.G.player.lap = 3; h.G.player.lastLap = 83.25;
  h.tick();
  assert.equal(h.G.said.length, 1, "later laps are the race's own to call");
  h.G.state = "menu";   // PAUSE, MAIN MENU
  h.tick();
  assert.equal(h.ticking(), false);
  assert.equal(h.G.quit, 0, "the player quit; the card does not quit again");
  assert.deepEqual({ ...h.api.result() }, { lap: 84.5, medal: "bronze", throttleS: 12.345 });
  assert.equal(h.doc.getElementById("first-lap-title").textContent, "FIRST LAP");
  const panel = h.doc.getElementById("first-lap");
  const lines = panel.children.filter((c) => c.tagName === "P").map((c) => c.textContent);
  assert.deepEqual(lines, ["LAP 1:24.500", "BRONZE MEDAL"]);
  const next = h.doc.getElementById("fl-next");
  assert.equal(next.textContent, "PLAY TODAY'S DAILY");
  assert.equal(h.doc.getElementById("menu-buttons").hidden, true);
  next.click();
  assert.equal(h.G.openedTT, true, "the next step opens today's Daily");
  assert.equal(h.doc.getElementById("menu-buttons").hidden, false, "the full menu is revealed");
  assert.equal(h.doc.getElementById("first-lap"), null);
});

test("FirstLap: the Daily button says today's circuit and weather, and HELP OFF only to a player who has help", () => {
  const plan = { trackName: "Las Vegas", weather: "overcast", tod: "night" };
  const cardNext = (settings, stubs) => {
    const h = flHarness({}, null, { daily: { stop() {}, select() {}, plan: () => plan }, ROAD_FOLLOW: 0, raceLineAssist: 0, ...settings });
    Object.assign(h.ctx, stubs);
    h.doc.getElementById("fl-quick").click();
    flRun(h, 84.5);
    const b = h.doc.getElementById("fl-next");
    assert.equal(b.textContent, "PLAY TODAY'S DAILY", "the same label");
    assert.equal(b.className, "bigbtn", "still the main button");
    assert.equal(b.children.length, 1, "one line under the label");
    assert.equal(b.children[0].className, "mb-sub");
    return { raw: b.children[0].textContent, sub: b.children[0].textContent.replace(/\u00a0/g, " "), spoken: b.attrs["aria-label"] };
  };
  const grip = (n) => ({ GripSteer: { level: () => n }, LoadingCard: { wxWord: () => "CLOUDY" } });
  const none = cardNext({}, grip(1));
  assert.equal(none.sub, "LAS VEGAS · CLOUDY", "no help of their own to lose");
  assert.equal(none.spoken, "PLAY TODAY'S DAILY, LAS VEGAS, cloudy");
  for (const [settings, stubs] of [[{ ROAD_FOLLOW: 0.31 }, grip(1)], [{ raceLineAssist: 0.2 }, grip(1)], [{}, grip(6)]]) {
    const c = cardNext(settings, stubs);
    assert.equal(c.sub, "LAS VEGAS · CLOUDY · HELP OFF");
    assert.equal(c.spoken, "PLAY TODAY'S DAILY, LAS VEGAS, cloudy, steering help off");
    assert.deepEqual(c.raw.split(" ").map((w) => w.length), [9, 1, 6, 1, 8], "a long line wraps between parts, never inside one");
  }
  assert.equal(cardNext({ raceLineAssist: -0.2 }, grip(1)).sub, "LAS VEGAS · CLOUDY", "a negative STEER ASSIST pushes off the line: no help");
});

test("FirstLap #13579: next step and medal rules", () => {
  const ctx = flLoad();
  assert.equal(ctx.FirstLap.nextStep({ dailyAvailable: true }).id, "daily");
  assert.equal(ctx.FirstLap.nextStep({ dailyAvailable: false }).id, "share");
  assert.equal(ctx.FirstLap.medalOf(79, 80), "gold");
  assert.equal(ctx.FirstLap.medalOf(70, 80), "platinum", "the card names the medal the line did (#16327)");
  assert.equal(ctx.FirstLap.medalOf(200, 80), "finisher", "any timed first lap earns a medal");
  assert.equal(ctx.FirstLap.medalOf(null, 80), null);
  assert.equal(ctx.FirstLap.fmtLap(65.25), "1:05.250");
  assert.equal(ctx.FirstLap.fmtLap(59.9996), "1:00.000");
  assert.equal(ctx.FirstLap.fmtLap(69.9996), "1:10.000");
});

test("FirstLap #13579: SHOW ME EVERYTHING settles and reveals the menu; quitting mid-lap reveals it too", () => {
  const a = flHarness();
  a.doc.getElementById("fl-all").click();
  assert.equal(a.doc.getElementById("first-lap"), null);
  assert.equal(a.doc.getElementById("menu-buttons").hidden, false);
  assert.ok(a.store.get("onboarded", 0) & 16);
  assert.equal(a.G.started, 0);
  const b = flHarness();
  b.doc.getElementById("fl-quick").click();
  b.G.state = "race"; b.G.player = { lap: 0, lastLap: 0 };
  b.tick();
  b.G.state = "menu";
  b.tick();
  assert.equal(b.ticking(), false);
  assert.equal(b.api.state(), "off");
  assert.equal(b.doc.getElementById("menu-buttons").hidden, false);
  // startRace bailed (a failed load quits to the menu before "race"): the watcher gives up, the menu is visible.
  const c = flHarness();
  c.doc.getElementById("fl-quick").click();
  for (let i = 0; i < 60; i++) c.tick();
  assert.equal(c.ticking(), false);
  assert.equal(c.doc.getElementById("menu-buttons").hidden, false);
});

/** Drive the run in progress to its card: `lapS` a timed lap, null a lap counter that ran on with no time. */
function flRun(h, lapS, throttle = 0) {
  h.G.state = "race"; h.G.player = { lap: 1, lastLap: undefined, throttleDemand: throttle };
  h.tick();
  h.G.player.lap = lapS ? 2 : 3;
  if (lapS) h.G.player.lastLap = lapS;
  h.tick();
  h.G.state = "menu";   // the run goes on until the player leaves (#16327)
  h.tick();
}
const flCard = (h) => {
  const kids = h.doc.getElementById("first-lap").children;
  return { lines: kids.filter((c) => c.tagName === "P").map((c) => c.textContent),
    buttons: kids.find((c) => c.tagName === "DIV").children.map((c) => c.textContent) };
};
const FL_UNTIMED = { lines: ["LAP NOT TIMED"], buttons: ["RETRY QUICK LAP", "MAIN MENU"] };

test("FirstLap #14500: a load longer than the bail window keeps the FIRST LAP card; a settled start still bails", async () => {
  for (const end of ["resolve", "reject"]) {
    const loads = [];
    const h = flHarness({}, null, { startRace() { this.started++; return new Promise((resolve, reject) => loads.push({ resolve, reject })); } });
    h.doc.getElementById("fl-quick").click();
    for (let i = 0; i < 60; i++) h.tick();
    assert.equal(h.ticking(), true, "still loading: the watcher waits");
    loads.at(-1).resolve();
    await new Promise((r) => setImmediate(r));
    flRun(h, 84.5);
    assert.equal(h.api.state(), "result");
    assert.deepEqual(flCard(h).lines, ["LAP 1:24.500", "BRONZE MEDAL"]);
    const b = flHarness({}, null, { startRace() { this.started++; return new Promise((resolve, reject) => loads.push({ resolve, reject })); } });
    b.doc.getElementById("fl-quick").click();
    for (let i = 0; i < 60; i++) b.tick();
    loads.at(-1)[end](new Error("load failed"));
    await new Promise((r) => setImmediate(r));
    if (end === "resolve") {   // no outcome to read: the bail window decides
      for (let i = 0; i < 50; i++) b.tick();
      assert.equal(b.ticking(), true, "the whole window after the start settled");
      b.tick();
    }
    assert.equal(b.ticking(), false, end + ": then the watcher gives up");   // a failed start: at once (#14548)
    assert.equal(b.api.state(), "off");
  }
});

/** startRace as js/race/session-entry.js returns it: a promise whose `outcome` says whether this start committed. */
function flLoads() {
  const loads = [];
  return { loads, startRace() {
    this.started++;
    let settle;
    const outcome = new Promise((r) => { settle = r; });
    loads.push({ settle: async (kind) => { settle({ kind }); await new Promise((r) => setImmediate(r)); } });
    return Object.assign(outcome.then(() => undefined), { outcome });
  } };
}

test("FirstLap #14548: a cancelled first load never takes a later race for the first lap", async () => {
  // Another race starts before the cancelled load settles.
  const { loads, startRace } = flLoads();
  const h = flHarness({}, null, { startRace });
  h.doc.getElementById("fl-quick").click();
  h.tick();
  flRun(h, 84.5);
  assert.equal(h.G.quit, 0, "the later race is not quit");
  assert.equal(h.doc.getElementById("first-lap"), null, "no card over it");
  await loads[0].settle("canceled");
  assert.equal(h.ticking(), false, "the cancelled load ends the watch");
  assert.equal(h.api.state(), "off");
  // The load settles first, or fails, or the player quits in the countdown: a race inside the bail window is not ours.
  for (const kind of ["canceled", "failed", "committed"]) {
    const l = flLoads(), b = flHarness({}, null, { startRace: l.startRace });
    b.doc.getElementById("fl-quick").click();
    await l.loads[0].settle(kind);
    b.tick();   // on the menu
    assert.equal(b.ticking(), false, kind);
    flRun(b, 84.5);
    assert.equal(b.G.quit, 0, kind);
  }
  // The start that committed still gets its card.
  const l = flLoads(), ok = flHarness({}, null, { startRace: l.startRace });
  ok.doc.getElementById("fl-quick").click();
  ok.G.state = "count";
  await l.loads[0].settle("committed");
  ok.tick();
  flRun(ok, 84.5);
  assert.equal(ok.api.state(), "result");
});

test("FirstLap #14500: a button's sub line stacks under its label", () => {
  const css = readFileSync(join(ROOT, "css/menus.css"), "utf8");
  assert.match(css, /#first-lap \.bigbtn > \.mb-sub \{ display: block; \}/);
});

test("FirstLap #14344: an untimed lap offers RETRY QUICK LAP and MAIN MENU, no Daily or share", () => {
  for (const extra of [{}, { daily: null }]) {   // with a Daily, and with none (the share offer)
    const h = flHarness({}, null, extra);
    h.doc.getElementById("fl-quick").click();
    flRun(h, null);
    assert.deepEqual(flCard(h), FL_UNTIMED);
    assert.equal(h.doc.getElementById("fl-next"), null);
    assert.equal(h.doc.focused, h.doc.getElementById("fl-retry"), "focus lands on the retry");
    h.doc.getElementById("fl-menu").click();
    assert.equal(h.doc.getElementById("first-lap"), null);
    assert.equal(h.doc.getElementById("menu-buttons").hidden, false);
    assert.equal(h.G.started, 1, "MAIN MENU starts nothing");
    assert.equal(h.api.state(), "off");
  }
});

test("FirstLap #14344: RETRY QUICK LAP stages the same circuit, starts once, and is judged on its own lap", () => {
  const h = flHarness();
  h.doc.getElementById("fl-quick").click();
  for (let i = 0; i < 40; i++) h.tick();   // a slow first load uses most of the bail window
  flRun(h, null, 1);
  assert.equal(h.api.result().throttleS, 12.345);
  h.G.staged = h.G.openedTT = null;
  h.doc.getElementById("fl-retry").click();
  assert.equal(h.G.staged, "monza");
  assert.equal(h.G.openedTT, false, "free-play time trial, not the Daily");
  assert.equal(h.G.started, 2, "one more start");
  assert.equal(h.api.state(), "driving");
  assert.equal(h.api.result(), null, "the first run's result is gone");
  assert.equal(h.doc.getElementById("first-lap"), null);
  assert.equal(h.ticking(), true);
  // The load gets the whole bail window again, then a second untimed lap offers the retry again.
  for (let i = 0; i < 50; i++) h.tick();
  assert.equal(h.ticking(), true);
  flRun(h, null);
  assert.deepEqual(flCard(h), FL_UNTIMED);
  assert.equal(h.api.result().throttleS, null, "no throttle on this run");
  // A timed lap after a retry reports that lap's time.
  h.doc.getElementById("fl-retry").click();
  flRun(h, 84.5);
  assert.equal(h.api.result().lap, 84.5);
  assert.deepEqual(flCard(h), { lines: ["LAP 1:24.500", "BRONZE MEDAL"], buttons: ["PLAY TODAY'S DAILY", "MAIN MENU"] });
  assert.equal(h.G.started, 3);
});

test("FirstLap #14360: QUICK LAP and its retry start the race only after the select screen has swapped in", () => {
  const h = flHarness();
  let titleUp = true;
  h.doc.getElementById("menu-buttons").closest = () => (titleUp ? null : {});   // the hidden title around the menu
  for (const [i, id] of ["fl-quick", "fl-retry"].entries()) {
    titleUp = true;   // a view transition: openTimeTrial returned, the swap has not run
    h.doc.getElementById(id).click();
    h.timeouts.shift()();
    assert.equal(h.G.started, i, id + ": no start while the select screen is still to come");
    titleUp = false;
    h.timeouts.shift()();
    assert.equal(h.G.started, i + 1, id + ": one start, after the swap");
    assert.equal(h.timeouts.length, 0);
    flRun(h, null);
  }
  h.doc.getElementById("fl-retry").click();
  assert.equal(h.G.started, 3, "already swapped (phone, reduced motion): the start stays in the tap");
  // A swap that never comes must not strand the player on the title.
  flRun(h, null);
  titleUp = true;
  h.doc.getElementById("fl-retry").click();
  for (let n = 0; n < 200 && h.timeouts.length; n++) h.timeouts.shift()();
  assert.equal(h.G.started, 4);
});

test("FirstLap #16327: one card for one lap: a record's own card already says the time and the medal", () => {
  for (const [lapS, said] of [[84.5, []], [200, ["LAP 3:20.000 · FINISHER MEDAL"]]]) {   // the record card knows no FINISHER
    const h = flHarness({}, null, { ttNewRecord: true });
    h.doc.getElementById("fl-quick").click();
    flRun(h, lapS);
    assert.deepEqual(h.G.said, said);
  }
});

test("FirstLap #16327: the flag ends the run at the card, with the first lap's time", () => {
  for (const sheetFirst of [false, true]) {
    const h = flHarness();
    h.doc.getElementById("fl-quick").click();
    h.G.state = "race"; h.G.player = { lap: 1, lastLap: undefined, throttleDemand: 1 };
    h.tick();
    for (const [lap, t] of [[2, 84.5], [3, 83], [4, 82], [5, 81]]) { h.G.player.lap = lap; h.G.player.lastLap = t; h.tick(); assert.equal(h.G.quit, 0); }
    h.G.player.finished = true;
    if (sheetFirst) { h.G.state = "results"; h.tick(); }   // a hidden tab ticks late: the results sheet got there first
    else for (let i = 0; i < 20 && h.ticking(); i++) h.tick();
    assert.equal(h.ticking(), false);
    assert.equal(h.G.quit, 1, "back to the title for the card");
    assert.deepEqual(flCard(h).lines, ["LAP 1:24.500", "BRONZE MEDAL"]);
  }
});

test("FirstLap #16327: a spoiled lap's card gives the reason said on the track", () => {
  const h = flHarness({}, null, { flyingStart: { retry: { cause: () => "PIT LANE" } } });
  h.doc.getElementById("fl-quick").click();
  flRun(h, null);
  assert.deepEqual(flCard(h), { ...FL_UNTIMED, lines: ["LAP NOT TIMED", "PIT LANE"] });
});

test("FirstLap #16327: the first lap is saved for CONTINUE at the line, and a better one replaces it", () => {
  const h = flHarness();
  h.doc.getElementById("fl-quick").click();
  h.G.state = "race"; h.G.player = { lap: 1, lastLap: undefined, throttleDemand: 1 };
  h.tick();
  assert.deepEqual(h.saved, []);
  for (const t of [84.5, 86, 83.25]) { h.G.player.lap++; h.G.player.lastLap = t; h.tick(); }
  assert.deepEqual(h.saved.map((x) => ({ ...x })), [84.5, 83.25].map((time) => ({ trackId: "monza", trackName: "MONZA", session: "tt", time })));
});

test("FirstLap #13579: an invalid first lap still ends at the card, untimed", () => {
  const h = flHarness();
  h.doc.getElementById("fl-quick").click();
  flRun(h, null);
  assert.equal(h.api.result().lap, null);
  assert.equal(h.api.result().medal, null);
  assert.equal(h.doc.getElementById("first-lap").children[1].textContent, "LAP NOT TIMED");
});

test("FirstLap #13579: Onboard: the FIRST_LAP bit is no coach mark, and both resets keep it", () => {
  const ctx = flLoad();
  const store = flStore({ onboarded: 16 });
  const G = { store, state: "menu", announce: () => true };
  const ob = ctx.Onboard.create(G);
  assert.equal(ob.state().done, false, "bit 16 alone must not count as every mark seen");
  ob.resetControls();
  assert.equal(store.get("onboarded", 0), 16);
  store.set("onboarded", 16 | 15);
  ob.reset();
  assert.equal(store.get("onboarded", 0), 16, "RESET keeps the first-lap choice");
});

// #15213: BRAKE CUE ships off, so a default player never met the brake mark. With the cue off it reads the driving
// line's braking profile 1 s ahead. The profile here is flat at 60, then falls 10 m/s per 20 m from s = 400.
function cueOff(opts = {}) {
  const line = opts.line || ((s) => s < 400 ? 60 : Math.max(20, 60 - (s - 400) / 2));
  const reads = { prepare: 0 };
  const api = { id: "t" };
  const l = load({ ...opts, lineApi: () => api, globals: {
    BrakeCue: { debug: () => ({ on: false, urgency: 0 }) },
    DrivingLine: { prepare: (a) => { assert.equal(a, api); reads.prepare++; }, speedAt: line, cue: (v, s) => (v > line(s) * 1.1 ? 1 : 0) },
  } });
  Object.assign(l.G.player, { speed: 60, s: 0 });
  return Object.assign(l, { reads });
}

test("#15213: with the brake cue off the mark still shows once, before the first braking zone", () => {
  const a = cueOff();
  step(a.on, 30);
  assert.deepEqual(a.said, [], "nothing on the straight");
  a.G.player.s = 360;                                  // 1 s ahead is s 420: the line is braking there
  step(a.on, 1);
  assert.equal(a.said.length, 1);
  assert.equal(a.said[0][0], "BRAKE — S — into the corner");
  const reads = a.reads.prepare;
  step(a.on, 60, 1);
  assert.equal(a.said.length, 1, "once, not once a corner");
  assert.equal(a.reads.prepare, reads, "the corner is not read again after the mark");

  const again = cueOff({ stored: { onboarded: 1 } });
  again.G.player.s = 360;
  step(again.on, 60, 1);
  assert.deepEqual(again.said, [], "never again, across a reload");
  assert.equal(again.reads.prepare, 0);
});

test("#15213: the cue-off brake mark ignores a car the AI drives and a car quicker than the line out of a corner", () => {
  const ai = cueOff();
  Object.assign(ai.G.player, { human: false, s: 360 });
  step(ai.on, 30);
  assert.deepEqual(ai.said, [], "a run-up the AI drives teaches nobody");
  const exit = cueOff({ line: (s) => 20 + s / 20 });
  step(exit.on, 30);
  assert.deepEqual(exit.said, [], "the line is speeding up: no braking zone");
});

test("#15213: another mark's gap does not cost the brake mark its zone, but a line on screen or a refusal still does", () => {
  const a = cueOff({ aeroArmed: true });
  step(a.on, 1);
  assert.equal(a.said[0][0], "ACTIVE AERO — Z — you can open it now");
  a.G.player.s = 360;
  a.G.announceBusy = true;
  step(a.on, 1);
  assert.equal(a.said.length, 1, "never over a line still up");
  a.G.announceBusy = false;
  step(a.on, 1);
  assert.equal(a.said[1]?.[0], "BRAKE — S — into the corner", "inside the 8 s gap");

  const cueOn = load({ urgency: 0.1, aeroArmed: true });
  step(cueOn.on, 1);
  cueOn.setUrgency(0.9);
  step(cueOn.on, 1);
  assert.equal(cueOn.said[1]?.[0], "BRAKE — S — into the corner", "the same rule with the cue on");

  const refused = cueOff();
  let asked = 0;
  refused.G.announce = () => { asked++; return false; };
  refused.G.player.s = 360;
  step(refused.on, 30);
  assert.equal(asked, 1, "a refused line waits a beat, not a frame");
  assert.equal(refused.on.state().shown, 0, "and stays armed");
});

test("#15213: in the real game a fresh profile gets the mark at Monza's first chicane, and the car does not feel it", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  // The coach js/game.js itself builds, taken as Onboard is frozen: its lineApi wiring is part of the test.
  function onSandbox(_s, ctx) {
    vm.runInContext(`{ const freeze = Object.freeze; Object.freeze = (o) => {
    if (o && o.create && o.holdGas) { const make = o.create; o.create = (...a) => (globalThis.__coach = make(...a)); }
    return freeze(o); }; }`, ctx);
  }
  async function run(coached) {
    const g = await createGame({ track: "monza", storage: { drivingHelp: 1 }, onSandbox });
    try {
      const { G, apex: A } = g, coach = g.sandbox.__coach;
      const { BrakeCue, GameAudio, Input } = vm.runInContext("({ BrakeCue, GameAudio, Input })", g.ctx);
      await g.race("monza");
      A.headless(true); A.go(); A.reset(0, 0, 0);
      const said = [], buzz = [], trace = [];
      Object.defineProperty(G, "announceBusy", { value: false, configurable: true });   // no frames here to clear the banner
      Object.defineProperty(G, "announce", { value: (m) => { said.push([m, G.player.s]); return true; }, configurable: true });
      let ticking = false;
      for (const [o, k] of [[GameAudio, "brakeCue"], [Input, "vibrate"], [Input, "rumble"]]) {
        const f = o[k]; o[k] = function (...a) { if (ticking) buzz.push(k); return f && f.apply(this, a); };
        assert.notEqual(o[k], f, `${k} is watched`);
      }
      assert.equal(BrakeCue.on(), false, "the cue ships off");
      for (let i = 0; i < 60 * 20; i++) {
        const p = G.player;
        A.act({ steer: Math.max(-1, Math.min(1, 4.2 * (Math.atan2(-p.x, 25) - p.angle))), throttle: true, brake: false }, 1 / 60, 1);
        if (coached) { ticking = true; coach.tick(1 / 60); ticking = false; }
        trace.push([p.s, p.x, p.speed, p.angle, p.steerCommand, p.brakeDemand]);
      }
      assert.equal(BrakeCue.on(), false, "and stays off");
      return { trace, buzz, brake: said.filter(([m]) => /^BRAKE/.test(m)) };
    } finally { g.close(); }
  }
  const [a, b] = [await run(true), await run(false)];
  assert.equal(a.brake.length, 1, "shown once");
  assert.ok(a.brake[0][1] > 380 && a.brake[0][1] < 540, `before the first chicane, s ${a.brake[0][1]}`);
  assert.deepEqual(a.buzz, [], "no tone, no vibration");
  assert.equal(b.brake.length, 0);
  assert.deepEqual(a.trace, b.trace, "bit-identical car with and without the coach");
});

// THE CONTROL EDITOR TIP (#16354): once, after the first finished race, to a touch player who was new when it started.
const tips = (o) => o.said.filter((s) => s[0] === o.O.EDITOR_TIP).length;
function raceTo(o, { finish = true } = {}) {
  o.G.session = "race"; o.G.player.finished = false;
  o.G.state = "count"; o.on.tick(1 / 60);
  o.G.state = "race"; o.on.tick(1 / 60);
  if (finish) { o.G.player.finished = true; step(o.on, 120); }
}

test("the editor tip shows once, after a touch player's first finished race", () => {
  const a = load({ touch: true });
  raceTo(a, { finish: false });
  step(a.on, 60 * 30);
  assert.equal(tips(a), 0, "not before the flag");
  a.G.player.finished = true;
  step(a.on, 120);
  assert.equal(tips(a), 1, "in the wait after the flag");
  assert.equal(a.stored.get("onboarded") & 64, 64, "persisted");
  raceTo(a);
  assert.equal(tips(a), 1, "once");
  const again = load({ touch: true, stored: Object.fromEntries(a.stored) });
  raceTo(again);
  assert.equal(tips(again), 0, "not after a reload either");
});

test("no editor tip for a returning player, a keyboard player, a retirement, qualifying or a harness", () => {
  const vet = load({ touch: true, stored: { onboarded: 0, onboardRaces: 1 } });
  raceTo(vet);
  assert.equal(tips(vet), 0, "races behind them before this shipped");
  for (const opts of [{}, { touch: true, harness: true }]) {
    const o = load(opts);
    raceTo(o);
    assert.equal(tips(o), 0, JSON.stringify(opts));
  }
  const out = load({ touch: true });
  out.G.player.retired = true;
  raceTo(out);
  assert.equal(tips(out), 0, "a retired car did not finish");
  const q = load({ touch: true });
  raceTo(q, { finish: false });
  q.G.session = "quali"; q.G.player.finished = true;
  step(q.on, 120);
  assert.equal(tips(q), 0, "a qualifying lap is not a race");
});

test("a first race left unfinished still owes the tip, across a reload and past the marks' own race cap", () => {
  const a = load({ touch: true });
  for (let i = 0; i < 4; i++) raceTo(a, { finish: false });
  assert.equal(a.on.state().done, true);
  const b = load({ touch: true, stored: Object.fromEntries(a.stored) });
  raceTo(b);
  assert.equal(tips(b), 1);
});

test("a refused tip is not spent: it waits, and the next race offers it again", () => {
  const a = load({ touch: true });
  const say = a.G.announce;
  a.G.announce = () => false;
  raceTo(a);
  assert.equal(a.stored.get("onboarded") & 64, 0, "refused: not marked as seen");
  a.G.announce = say;
  raceTo(a, { finish: false });
  step(a.on, 60 * 30);
  assert.equal(tips(a), 1);
});

test("the tip's bits keep clear of the marks, REPEAT CONTROL REMINDERS and the save merge; reset() re-arms it", () => {
  const { O } = load();
  const { EDITOR, EDITOR_DUE } = O;
  const used = O.ALL | O.FIRST_LAP | O.GAS;
  assert.equal(EDITOR & used, 0); assert.equal(EDITOR_DUE & (used | EDITOR), 0);
  const a = load({ touch: true });
  raceTo(a);
  a.on.resetControls();
  assert.equal(a.stored.get("onboarded") & 192, 192, "reminders are not the tip");
  raceTo(a);
  assert.equal(tips(a), 1);
  a.on.reset();
  assert.equal(a.stored.get("onboarded") & 192, 0);
  raceTo(a);
  assert.equal(tips(a), 2, "a full reset is a new player");
});

test("the tip gives the path to the editor's button on SETTINGS › CONTROLS", () => {
  const { O } = load();
  assert.match(O.EDITOR_TIP, /SETTINGS › CONTROLS › REPOSITION TOUCH CONTROLS$/);
});
