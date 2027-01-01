/* phone-pad-codec.test.mjs — the PHONE AS CONTROLLER wire vocabulary is ONE list,
 * and the steering tunables Input reads have ONE home (#7608, #7400 items 1, 2, 4).
 *
 *   1. Every edge in PhonePadCodec.EVENTS survives encodeEvent → decodeEvent, and
 *      EVENTS is exactly the set of names input.js REMOTE_EDGES acts on (Bryce's
 *      decision D1: `mirror` joins the wire list).
 *   2. The wire's bit sets and the ack frame live in the codec: HELD, DASH,
 *      encodeAck / ackOf; PhonePadPage re-exports the same objects.
 *   3. Input reads LINEARITY and SPEED STEER live from the source steer-tuning
 *      wires (setSteerTuneSource): a write to the source alone reaches the
 *      digital ramp, and the ramp is bit-identical to the old push path.
 *
 * Run: node --test tests/unit/phone-pad-codec.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { read } from "../helpers/root.mjs";

function loadPhone() {
  const ctx = vm.createContext({ Math, Object, Array, Number, JSON, isFinite, URL, Uint8Array });
  for (const f of ["js/net/bytes.js", "js/input/phone-pad-codec.js", "js/input/phone-pad-page.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  return { Codec: vm.runInContext("PhonePadCodec", ctx), Page: vm.runInContext("PhonePadPage", ctx) };
}

// The real js/input/input.js in a VM with a hand-stepped clock (digital-steer.test.mjs's harness).
function bootInput() {
  const listeners = {};
  const clock = { t: 0 };
  const el = () => ({
    addEventListener() {}, removeEventListener() {}, style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, getAttribute: () => null, removeAttribute() {}, children: [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 300 }),
    setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => false,
  });
  const sb = {
    Math, Object, Array, Number, isFinite, JSON, Map, Set, Date,
    performance: { now: () => clock.t }, DeviceOrientationEvent: function DeviceOrientationEvent() {},
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    addEventListener: (t, f) => { (listeners[t] ||= []).push(f); },
    removeEventListener() {}, setTimeout: () => 0, clearTimeout() {},
    navigator: {}, screen: {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    document: {
      addEventListener: (t, f) => { (listeners[t] ||= []).push(f); }, removeEventListener() {},
      getElementById: el, querySelector: el, querySelectorAll: () => [], hidden: false,
      body: { classList: { add() {}, remove() {}, toggle() {} } },
    },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  const src = (f) => read(f).replace(/^const\b/gm, "var");
  vm.runInContext(src("js/core/mat4.js"), ctx, { filename: absSrc("js/core/mat4.js") });
  for (const f of ["js/input/tilt-roll.js", "js/input/bindings.js", "js/input/pad-menu.js", "js/input/haptics.js",
    "js/input/pedal-travel.js", "js/input/hold-buttons.js", "js/input/input.js"])
    vm.runInContext(src(f), ctx, { filename: absSrc(f) });
  const Input = vm.runInContext("Input", ctx);
  Input.init(Object.assign(el(), { addEventListener() {} }));
  const key = (k, down) => (listeners[down ? "keydown" : "keyup"] || [])
    .forEach((f) => f({ key: k, code: k, repeat: false, preventDefault() {}, target: { tagName: "BODY" } }));
  return { Input, key, clock };
}

test("every phone edge round-trips the codec, mirror included (D1)", () => {
  const { Codec } = loadPhone();
  assert.equal(Codec.EVENTS.filter((k) => k === "mirror").length, 1, "the phone's wire list has no `mirror`: the game's REMOTE_EDGES edge is dropped at decode");
  for (const k of Codec.EVENTS)
    assert.deepEqual({ ...Codec.decodeEvent(Codec.encodeEvent(k)) }, { t: "ev", k }, `edge ${k} did not survive the wire`);
  assert.equal(Codec.decodeEvent(Codec.encodeEvent("selfDestruct")), null, "an unknown edge is refused");
  assert.equal(new Set(Codec.EVENTS).size, Codec.EVENTS.length, "EVENTS has a duplicate");
});

test("the wire list and input.js REMOTE_EDGES are one set", () => {
  const { Codec } = loadPhone();
  const { Input } = bootInput();
  assert.ok(Array.isArray(Input.REMOTE_EDGE_NAMES), "Input exports the names REMOTE_EDGES acts on");
  assert.deepEqual([...Input.REMOTE_EDGE_NAMES].sort(), [...Codec.EVENTS].sort());
});

test("a phone mirror edge decoded off the wire flips the game's mirror latch", () => {
  const { Codec } = loadPhone();
  const { Input } = bootInput();
  Input.remoteSample({ source: "phone", seq: 1, roll: 0, thr: 0, brk: 0, held: 0 });
  const ev = Codec.decodeEvent(Codec.encodeEvent("mirror"));
  assert.ok(ev, "decode");
  assert.equal(Input.remoteEvent(ev.k), true, "Input.remoteEvent knows the edge");
  assert.equal(Input.consumeMirror(), true, "the edge reached the mirror latch");
  assert.equal(Input.consumeMirror(), false, "an edge, not a hold");
});

test("CAM hold is one number: the codec, input.js and mode-switch.js", () => {
  const { Codec } = loadPhone();
  const literal = (file, re) => {
    const m = re.exec(read(file));
    assert.ok(m, `${file} has the hold literal`);
    return Number(m[1]);
  };
  assert.equal(Codec.CAM_MENU_HOLD_MS, 340);
  assert.equal(literal("js/input/phone-pad-codec.js", /const CAM_MENU_HOLD_MS = (\d+);/), Codec.CAM_MENU_HOLD_MS);
  // input.js is eager and the codec is lazy, so the literal stays and is pinned (REMOTE_HELD / HELD).
  assert.equal(literal("js/input/input.js", /const CAM_MENU_HOLD_MS = (\d+);/), Codec.CAM_MENU_HOLD_MS);
  // controller.html does not load mode-switch.js, so that literal stays too.
  assert.equal(literal("js/camera/mode-switch.js", /const HOLD_MS = (\d+);/), Codec.CAM_MENU_HOLD_MS);
  const { Page } = loadPhone();
  assert.equal(Page.CAM_MENU_HOLD_MS, Codec.CAM_MENU_HOLD_MS);
});

test("HELD, DASH and the ack frame live in the codec; the page re-exports them", () => {
  const { Codec, Page } = loadPhone();
  const { Input } = bootInput();
  assert.ok(Codec.HELD && Codec.DASH, "PhonePadCodec owns HELD and DASH");
  assert.equal(Page.HELD, Codec.HELD, "PhonePadPage.HELD is the codec's object");
  assert.equal(Page.DASH, Codec.DASH, "PhonePadPage.DASH is the codec's object");
  assert.deepEqual({ ...Input.REMOTE_HELD }, { ...Codec.HELD }, "input.js REMOTE_HELD (eager) equals the codec's HELD (lazy)");
  const bits = Object.values(Codec.DASH);
  assert.equal(new Set(bits).size, bits.length, "no two DASH flags share a bit");
  for (const b of bits) assert.ok(b > 0 && (b & (b - 1)) === 0, `DASH bit ${b} is one bit`);
  // A sample carrying the look-back hold round-trips.
  const s = Codec.decodeSample(Codec.encodeSample({ seq: 9, roll: 3, thr: 0.5, brk: 0, held: Codec.HELD.lookBack }));
  assert.equal(s.held & Codec.HELD.lookBack, Codec.HELD.lookBack);
  // The ack frame: the exact bytes older peers parse, and the parse half.
  assert.equal(Codec.encodeAck(41), JSON.stringify(["A", 41]));
  assert.equal(Codec.ackOf(JSON.parse(Codec.encodeAck(41))), 41);
  for (const bad of [null, ["A"], ["A", 1.5], ["A", "7"], ["H", 1], { 0: "A", 1: 2 }])
    assert.equal(Codec.ackOf(bad), null, `${JSON.stringify(bad)} is not an ack`);
});

// Hold the right arrow for 300 ms in 1/60 s steps at `speed` m/s, adaptive on.
function ramp({ Input, key, clock }, speed) {
  Input.reset(); Input.setAdaptiveButtons(1); Input.setSpeedStd(speed);
  clock.t = 0; key("ArrowRight", true);
  const out = [];
  for (let i = 0; i < 18; i++) { clock.t += 1000 / 60; out.push(Input.steer()); }
  key("ArrowRight", false);
  return out;
}

test("LINEARITY and SPEED STEER have one home: Input reads the wired source live", () => {
  const pushed = bootInput();
  pushed.Input.setSteerExpo(1.4); pushed.Input.setSteerSpeedRef(25);
  const viaSetter = ramp(pushed, 50);

  const live = bootInput();
  assert.equal(typeof live.Input.setSteerTuneSource, "function", "Input takes a steer-tune source");
  const G = { STEER_EXPO: 2.3889, STEER_SPEED_REF: 41.7 };
  live.Input.setSteerTuneSource({ get expo() { return G.STEER_EXPO; }, get speedRef() { return G.STEER_SPEED_REF; } });
  const before = ramp(live, 50);
  G.STEER_EXPO = 1.4; G.STEER_SPEED_REF = 25;   // a write to G alone, no Input push
  const after = ramp(live, 50);
  assert.notDeepEqual(after, before, "a G write alone must reach the digital ramp");
  assert.deepEqual(after, viaSetter, "the source path is bit-identical to the old push path");
});

test("an unusable source value falls back to the shipped defaults", () => {
  const ref = bootInput();
  const shipped = ramp(ref, 50);
  const bad = bootInput();
  bad.Input.setSteerTuneSource({ expo: NaN, speedRef: 0 });
  assert.deepEqual(ramp(bad, 50), shipped);
});

// normalisePlace (phone-pad-page.js): a non-number offset falls back to 0 and a
// non-number size falls back to 100, so an all-default control is omitted.
test("normalisePlace keeps a non-number size at 100 and clamps finite offsets", () => {
  const { Page } = loadPhone();
  const place = (p) => JSON.parse(JSON.stringify(Page.normaliseLayout({ place: { brake: p } }).place));
  assert.deepEqual(place({ x: "nope", y: null, s: "nope" }), {});
  assert.deepEqual(place({ x: NaN, y: Infinity, s: -Infinity }), {});
  assert.deepEqual(place({ x: -100, y: 200, s: 10 }), { brake: { x: -90, y: 90, s: 40 } });
  assert.deepEqual(place({ x: 12.26, y: 0, s: 120.4 }), { brake: { x: 12.3, y: 0, s: 120 } });
  assert.deepEqual(place({ x: 0, y: 0, s: 300 }), { brake: { x: 0, y: 0, s: 250 } });
  assert.deepEqual(place({ w: "nope", h: Infinity }), {});
  assert.deepEqual(place({ w: 0, h: 2.26 }), { brake: { x: 0, y: 0, s: 100, w: 1, h: 2.3 } });
  assert.deepEqual(place({ w: 99 }), { brake: { x: 0, y: 0, s: 100, w: 90 } });
});

// clampN returns its default for a non-finite value; PhonePadCodec.num returns 0.
// Same clamp for a finite number. x/y pass default 0, so they share num. w/h are
// only called after Number.isFinite, so their default is unreachable. s defaults
// to 100, so a non-number size stays on clampN.
test("clampN and num differ only when the fallback is not 0", () => {
  const { Codec, Page } = loadPhone();
  const lo = -90, hi = 90, d = 100;
  const rows = [
    ["non-number", "7"],
    ["null", null],
    ["undefined", undefined],
    ["NaN", NaN],
    ["+Infinity", Infinity],
    ["-Infinity", -Infinity],
    ["in-range", 12.5],
    ["below", -100],
    ["above", 200],
  ];
  for (const [name, v] of rows) {
    const finite = typeof v === "number" && Number.isFinite(v);
    const clamped = finite ? Math.min(hi, Math.max(lo, v)) : null;
    assert.equal(Codec.num(v, lo, hi), finite ? clamped : 0, `num ${name}`);
    assert.equal(Page.clampN(v, lo, hi, d), finite ? clamped : d, `clampN ${name} default ${d}`);
    assert.equal(Page.clampN(v, lo, hi, 0), Codec.num(v, lo, hi), `default 0 matches num (${name})`);
  }
});

test("#9196 I5: an optional sample field set to undefined encodes exactly as one deleted", () => {
  const { Codec } = loadPhone();
  const base = { seq: 4, thr: 0.5, brk: 0.25, held: Codec.HELD.lookBack };
  const rows = [
    ["drive", { roll: 12.345 }, ["steer", "calibratedPedals", "driveEcho", "camera"]],
    ["drive + steer", { roll: 3, steer: 0.4 }, ["calibratedPedals", "driveEcho", "camera"]],
    ["drive + pedals + echo", { roll: -7, calibratedPedals: true, driveEcho: 9 }, ["steer", "camera"]],
    ["camera", { camera: { moveX: 0.5, moveY: -0.25, lookX: 1, lookY: 0, lift: -1 } }, ["roll", "steer", "calibratedPedals", "driveEcho"]],
  ];
  for (const [name, fields, absent] of rows) {
    const deleted = { ...base, ...fields };
    const undef = { ...base, ...fields };
    for (const k of absent) undef[k] = undefined;
    const wire = Codec.encodeSample(deleted);
    assert.equal(Codec.encodeSample(undef), wire, `${name}: same wire text`);
    assert.deepEqual(Codec.decodeSample(Codec.encodeSample(undef)), Codec.decodeSample(wire), `${name}: same decoded sample`);
  }
});

test("#11840 I1: touch steer goes on the wire with at most 3 decimals and round-trips within 0.0005", () => {
  const { Codec } = loadPhone();
  for (const steer of [0.123456789, -0.37142857142857144, 0.9999, -1, 1, 0.0004, -0.00049]) {
    const wire = Codec.encodeSample({ seq: 7, roll: 2, thr: 0.5, brk: 0, held: 0, steer });
    const slot = JSON.parse(wire)[6];
    assert.ok(Number.isFinite(slot), `steer slot is a number for ${steer}`);
    const dec = (String(slot).split(".")[1] || "").length;
    assert.ok(dec <= 3, `steer ${steer} → slot ${slot} has ${dec} decimals (max 3)`);
    const back = Codec.decodeSample(wire);
    assert.ok(Math.abs(back.steer - steer) <= 0.0005, `steer ${steer} round-trips to ${back.steer}`);
  }
  assert.equal(JSON.parse(Codec.encodeSample({ seq: 1, thr: 0, brk: 0, held: 0, steer: 0.123456789 }))[6], 0.123);
});

// #12883 (#12866 R2): the code comes from the same part of the link as the relay.
test("#12883: a query pad= never beats the fragment's code", () => {
  const { Codec } = loadPhone();
  assert.equal(Codec.pairingFromUrl("https://x/controller.html?pad=EVIL#pad=GOOD").code, "GOOD");
  assert.equal(Codec.pairingFromUrl("https://x/controller.html?x&pad=EVIL#pad=GOOD").code, "GOOD", "an &pad= in the query is not the fragment's");
  const relay = encodeURIComponent("https://relay.test/pair");
  const mixed = Codec.pairingFromUrl("https://x/controller.html?x&pad=EVIL&relay=" + relay + "#pad=GOOD");
  assert.deepEqual({ ...mixed }, { code: "GOOD", relay: null, invalid: false }, "code and relay both from the fragment");
  assert.equal(Codec.pairingFromUrl("https://x/controller.html?x&pad=EVIL#other=1"), null, "a fragment without pad= has no code");
  assert.equal(Codec.pairingFromUrl("https://x/controller.html?a=1&pad=ABC234").code, "ABC234", "no #: the whole link, as before");
});

/* #16099 P1: the paired phone's LCD shows the laptop's SPEED UNITS. The real pairing UI samples the car, the
 * real HudReadouts gives the laptop's digits, and the real encoder and painter carry them to the phone. */
test("#16099: the phone's speed and label match the laptop's in both units", () => {
  const { Codec, Page } = loadPhone();
  const KPH_PER_MPH = +read("js/ui/appearance-opts.js").match(/KPH_PER_MPH = ([\d.]+)/)[1];
  let units = "kmh";
  const AppearanceOpts = { KPH_PER_MPH, units: () => units, speed: (v) => Math.round(units === "mph" ? v / KPH_PER_MPH : v) };
  const ctx = vm.createContext({ AppearanceOpts, PhonePad: { DASH: Codec.DASH, teamHex: Codec.teamHex },
    PhysicsConsts: { MAX_RPM: 12000, IDLE_RPM: 4000 } });
  for (const f of ["js/ui/hud-readouts.js", "js/net/phone-pairing-ui.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const [Hud, UI] = vm.runInContext("[HudReadouts, PhonePairingUI]", ctx);
  const player = { gear: 3, speed: 0, rpm: 6000, lap: 1, rank: 1, energy: 0.5, team: null, lastLap: 0 };
  const G = { player, state: "race", cars: [], lapsTarget: 5, aeroZones: [1], raceAeroMode: "manual",
    recordControls: () => ({ gearsManual: true, autoThrottle: false }), dashKph: (v) => v, cautionLevel: () => 0 };
  const el = { speed: { textContent: "---", nextElementSibling: { textContent: "KM/H" } } };
  const wire = () => JSON.parse(Codec.encodeHud(UI.dash(G), true, true, 7));
  for (const u of ["kmh", "mph", "kmh"]) {   // the unit can change mid-race, both ways
    units = u;
    for (let kph = -30; kph <= 420; kph += 0.37) {
      player.speed = kph;
      const packet = wire();
      Page.paintHud(el, Codec.hudOf(packet));
      const at = `${kph.toFixed(2)} km/h in ${u}`;
      assert.equal(el.speed.textContent, String(Hud.spdDigits(Math.max(0, kph))), at);
      assert.equal(el.speed.nextElementSibling.textContent, u === "mph" ? "MPH" : "KM/H", at);
      // An older phone page reads the slot `num(v, 0, 999) | 0` and accepts no field past the 17th.
      assert.equal(Codec.num(packet[2], 0, 999) | 0, Math.max(0, Math.round(kph)), `${at}: an older page still reads km/h`);
      assert.equal(packet.length, 17);
    }
  }
  // No player yet (a menu before the first race): the label already follows the setting.
  units = "mph"; G.player = null;
  Page.paintHud(el, Codec.hudOf(wire()));
  assert.equal(el.speed.nextElementSibling.textContent, "MPH");
});

test("#16624: the phone's team accent is Teams.ink, not the body colour", () => {
  const { Codec } = loadPhone();
  const ctx = vm.createContext({ PhonePad: { DASH: Codec.DASH, teamHex: Codec.teamHex }, PhysicsConsts: { MAX_RPM: 12000, IDLE_RPM: 4000 } });
  for (const f of ["js/core/mat4.js", "js/data/teams.js", "js/net/phone-pairing-ui.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const [Teams, UI] = vm.runInContext("[Teams, PhonePairingUI]", ctx);
  const dashOf = (team) => UI.dash({ player: { gear: 3, speed: 0, rpm: 6000, lap: 1, rank: 1, energy: 0.5, team, lastLap: 0 }, state: "race",
    cars: [], lapsTarget: 5, aeroZones: [1], raceAeroMode: "manual", recordControls: () => ({}), dashKph: (v) => v, cautionLevel: () => 0 });
  for (const t of Teams.LIST) assert.equal(dashOf(t).team, Codec.teamHex(Teams.ink(t)), t.id);
  assert.equal(dashOf(Teams.byId("mercedes")).team, "#00b4ab");
  assert.equal(dashOf(Teams.byId("williams")).team, "#6e92ff");
  assert.equal(dashOf(null).team, "", "no team sends no colour");
});

test("#16099: a dash without a unit (an older game) reads as km/h", () => {
  const { Codec, Page } = loadPhone();
  const el = { speed: { textContent: "", nextElementSibling: { textContent: "MPH" } } };
  const h = Codec.hudOf(["H", 7, 241, 0.5, 1, 5, 1, 2, 0.5, 0, 0, 0, "race", ""]);
  assert.equal("mph" in h, false);
  Page.paintHud(el, h);
  assert.deepEqual([el.speed.textContent, el.speed.nextElementSibling.textContent], ["241", "KM/H"]);
  // paintHud finds the label as the element right after #h-speed.
  assert.match(read("controller.html"), /<span id="h-speed">[^<]*<\/span><small>KM\/H<\/small>/);
});
