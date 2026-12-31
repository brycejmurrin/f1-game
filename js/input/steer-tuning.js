/* Apex 26 — steering-tuning sliders, presets and macro levels for the ADVANCED
   pause-menu page. SteerTuning.create(G) writes the live physics tunables
   through the game.js façade (store, clamp, $). */
const SteerTuning = (function () {
  "use strict";

const PACE_MIN = 1, PACE_MAX = 19, PACE_REF = 14, PACE_DEF = 11, PACE_STEP = 1.06;
function paceFromSlider(v)   { return Math.pow(PACE_STEP, v - PACE_REF); }   // 0.469..1.338, v14 = 1.0
//
// This is the only code in the game that OVERWRITES a setting the player chose,
// which is why it is written as a ladder and not as a flag. `st.get(k, d)`
// returns the stored value whenever the key exists, so changing a DEFAULT reaches
// a fresh install and nobody else; a migration is the only way to reach a store
// that already has the key. Two different acts, and doing only one of them
// reaches either nobody who has played or nobody at all.
//
// A single `st.get("steerSchema", 1) >= STEER_SCHEMA` gate is correct with
// exactly one version to migrate to and becomes DATA LOSS with two: a store already at 2 falls straight through it on the way to 3
// and receives V2'S RESET A SECOND TIME, silently discarding a drivingHelp or
// raceLine the player deliberately set AFTER v2 ran. Hence the ladder — each step
// declares the schema it brings the store UP TO, and a store at N runs only the
// steps above N. Same shape as CAREER_MIGRATIONS (save-migrate.js).
//
// Every key a step rewrites goes through migSet(), so the rewrite lands in the
// Log ring buffer whether or not anyone was watching. A migration that quietly
// changes a player's stored settings and leaves no record is indistinguishable
// from a bug, both to them and to us.
const STEER_SCHEMA = 5;

// The v2 pace grid. Kept for ONE reader — v3's regrid, which has to know what a
// stored notch used to mean. Nothing else may call it.
function paceFromSliderV2(v) { return v <= 5 ? 0.5 + (v - 1) * 0.125 : 1.0 + (v - 5) * 0.06; }

// old notch (1..10) -> the new notch whose pace is nearest in ABSOLUTE
// ground-speed terms. Derived from the two mappings rather than typed out, so it
// cannot drift from either: {1:2, 2:6, 3:9, 4:12, 5:14, 6:15, 7:16, 8:17, 9:18,
// 10:18}. Worst error is -2.89 % at old 10, under half a new notch, so nobody's
// car changes character (docs/research/PHASE-C-SLIDER-DESIGN.md has the table).
// Old 9 and old 10 BOTH land on 18: the top of the v2 range was finer than the
// even 6 % grid, which is the asymmetry being removed and the one lossy pair.
// NEAREST IN LOG SPACE, not in absolute pace, and that is not a detail. The new
// grid is geometric BECAUSE pace is a multiplicative scale on ground speed, so
// the distance between two settings is the RATIO between them — |ln(a/b)| — and
// measuring it in absolute m/s would be using the very unit the regrid exists to
// stop using. Measured, it changes exactly one row and removes the only defect
// in the table: old notch 10 (1.300) sits 0.0007 of pace nearer to notch 18 than
// to 19, so absolute distance sends it to 18 where old 9 already is — two
// settings collapsed into one. In log terms 1.300 is +2.94 % from 18 and −2.86 %
// from 19, so it lands on 19, the map is INJECTIVE, and no player loses the
// distinction between the two fastest settings they could previously pick. The
// price is that the worst-case error over all ten notches goes from 2.89 % to
// 2.94 % — five hundredths of a percentage point, against a slider whose steps
// are 6 %.
const PACE_V2_TO_V3 = (() => {
  const m = Object.create(null); // no inherited keys: "constructor" is no v2 pace (#12883)
  for (let o = 1; o <= 10; o++) {
    let best = PACE_MIN, bd = Infinity;
    for (let n = PACE_MIN; n <= PACE_MAX; n++) {
      const d = Math.abs(Math.log(paceFromSlider(n) / paceFromSliderV2(o)));
      if (d < bd) { bd = d; best = n; }
    }
    m[o] = best;
  }
  return m;
})();

function migSet(st, to, key, value, why) {
  const had = st.get(key, null);
  if (st.has && !st.has(key)) return;   // #9466: a file lacking the key
  st.set(key, value);
  if (had === value) return;
  Log.info("game", `steer schema v${to}: ${key} ${had === null ? "(unset)" : had} -> ${value}${why ? " — " + why : ""}`);
}

const STEER_MIGRATIONS = [
  //
  // Changing the drivingHelp default from 6 to 1 only reached a FRESH install, so
  // every player who had ever opened the settings kept the old always-on assist —
  // the exact behaviour the rescale was meant to remove, still steering ~0.39 of
  // every corner for them.
  //
  // The slider's MEANING changed too (it used to bottom out at 0.25 and now
  // bottoms out at a true 0), so an old stored number does not carry over: 6 no
  // longer denotes what it denoted when it was written. That makes a reset the
  // honest migration rather than an attempt to rescale the number.
  //
  // raceLine is reset for the same reason. It is the other thing that steers the
  // car toward a line, its mechanism changed too (a positional shove on c.x
  // became a pure-pursuit steer angle), and the RELAX preset writes raceLine: 2 —
  // so every player who so much as tried RELAX has a 0.4 line-pull saved and
  // would keep it forever.
  //
  // Both grew with SPEED, which is why the old build felt like holding the gas
  // made the car adjust itself onto the line: ROAD_FOLLOW carries an
  // ASSIST_KUS*v^2 term (2.6x stronger at 80 m/s than at rest) and the old racing
  // line pull scaled by latFac = |speed|/18. Off by default now means off.
  { to: 2, apply(st) {
      migSet(st, 2, "drivingHelp", 1, "assist OFF: the rescale gave the slider a true zero, so the old number no longer denotes what it did");
      migSet(st, 2, "raceLine", 0, "no line pull by default: the mechanism changed with it");
  } },

  //
  // The notch numbers stopped meaning what they meant: 1..10 on a piecewise-linear
  // 0.50..1.30 grid became 1..19 on an even 6 %/notch geometric one. A stored 3
  // meant 0.750 and now means 0.527, so leaving it alone would hand a quarter of
  // the player's ground speed away without saying anything.
  //
  // A store with NO pace key is left alone on purpose: it has never been chosen,
  // so the current default applies through st.get() and there is nothing to
  // migrate. Writing a notch here would be indistinguishable on disk from a
  // deliberate choice and would pin that player to today's default forever.
  //
  // steerSmooth is deliberately NOT touched: SMOOTHING keeps its 1..10 notches and
  // only what each notch MEANS moved (Hz-linear -> lag-linear), with the default
  // preserved to a rounding error. A number that still denotes the same position
  // on the same slider needs no migration.
  { to: 3, apply(st) {
      const from = st.get("pace", null);
      if (from === null) return;                 // never chosen -> the new default stands
      const to = PACE_V2_TO_V3[from];
      if (to === undefined) return;              // outside the v2 grid: not ours to reinterpret
      const err = (paceFromSlider(to) / paceFromSliderV2(from) - 1) * 100;
      migSet(st, 3, "pace", to,
        `RACE PACE regrid 1..10 -> 1..19: ${paceFromSliderV2(from).toFixed(3)} -> ${paceFromSlider(to).toFixed(3)} (${err >= 0 ? "+" : ""}${err.toFixed(2)} %)`);
      // A collision, named rather than swallowed — a clamp nobody can see is how
      // a player's settings get quietly changed. With log-nearest above there is
      // no such pair today and this never fires; it stays because the guard is
      // cheap and the next person to re-derive the grid may reintroduce one.
      const shared = Object.keys(PACE_V2_TO_V3).filter((o) => PACE_V2_TO_V3[o] === to);
      if (shared.length > 1) {
        Log.warn("game", `steer schema v3: old pace notches ${shared.join(" and ")} both land on ${to} — the top of the old grid was finer than the new even-6 % one, so those two settings are no longer distinguishable (this one moved ${err >= 0 ? "+" : ""}${err.toFixed(2)} %)`);
      }
  } },

  { to: 4, apply(st) {
      const from = st.get("adaptiveButtons", null);
      if (from === 0) migSet(st, 4, "adaptiveButtons", 1, "OFF stays OFF on the 1..10 strength slider");
      else if (from === 1) migSet(st, 4, "adaptiveButtons", 6, "old ON becomes mid strength");
  } },

  // Grip steer is new. Unset stores get OFF (1) via store.get default; a store
  // that somehow carried a non-number is reset so applySteerTuning never feeds
  // NaN into GripSteer.assistK. Existing players stay OFF unless they pick
  // ROOKIE / RELAX (which write 8 / 6).
  { to: 5, apply(st) {
      const from = st.get("gripSteer", null);
      if (from !== null && !(typeof from === "number" && isFinite(from)))
        migSet(st, 5, "gripSteer", 1, "grip steer OFF: non-number store cleared");
  } },
];


// Boot and LOAD SETTINGS read a stamp alike: "5" is schema 5 (#10473, #10500).
const numericStamp = (raw) => (typeof raw === "string" && /^\s*\d+\s*$/.test(raw) ? Number(raw) : raw);
// LOAD SETTINGS (js/ui/settings-export.js) runs the same ladder over a FILE's steering values (#5004): a file saved
// at schema 2 carries a v2 PACE notch that means 0.750 there and 0.527 on today's grid. Pure: the input is copied,
// only keys the file carries are rewritten, and a file at (or past) STEER_SCHEMA comes back unchanged.
function migrateValues(from, values) {
  const out = Object.assign({}, values);
  from = from === undefined ? 1 : numericStamp(from); // absent = v1, as boot (#12633)
  if (!(Number.isInteger(from) && from >= 1 && from < STEER_SCHEMA)) return out;
  const has = (k) => Object.prototype.hasOwnProperty.call(out, k) && out[k] !== null && out[k] !== undefined;
  const st = { get: (k, d) => (has(k) ? out[k] : d), set: (k, v) => { if (has(k)) out[k] = v; }, has };
  for (const step of STEER_MIGRATIONS) if (from < step.to) step.apply(st);
  return out;
}

function create(G) {
Log.info("input", "SteerTuning.create");
// Stable helpers from the game.js closure.
const { $, store, clamp } = G;
// The store, read as numbers: a stored notch counts only as a finite number,
// else its default, since clamp lets a string through to a NaN car (#6620).
const numStore = { get(k, d) { const v = store.get(k, d); return typeof v === "number" && isFinite(v) ? v : d; } };
// tiltDeg reads via Number() ("5" is notch 5, #5900); car, fold and chip share it (#8343).
const storedTiltDeg = () => clamp(+store.get("tiltDeg", 8) || 8, SLIDER_MIN, SLIDER_MAX);
if ((typeof BrakeCue !== "undefined") && BrakeCue.create) BrakeCue.create(G);
if ((typeof DrivingCues !== "undefined") && DrivingCues.create) DrivingCues.create(G);

// GRIP STEER row is injected (not baked into index.html) so shellNodes stays
// inside its ceiling — same ADVANCED CAR HANDLING group as DRIVING HELP.
(function ensureGripSteerRow() {
  if ($("pm-gripsteer")) return;
  const help = $("pm-help");
  const host = help && help.closest ? help.closest(".adv-item") : null;
  if (!host || typeof document === "undefined") return;
  const row = document.createElement("label");
  row.className = "tune-row";
  row.innerHTML = '<span class="tune-label">GRIP STEER <b id="pm-gripsteer-v">OFF</b></span>'
    + '<input id="pm-gripsteer" type="range" min="1" max="10" step="1" value="1" aria-label="Grip steer assist">';
  const tipEl = host.querySelector(".adv-help");
  if (tipEl) host.insertBefore(row, tipEl);
  else host.appendChild(row);
})();

// DRAG AT SPEED sits under TOUCH SENSITIVITY. Injected, like GRIP STEER, so
// the shell node ceiling does not move. Notch 1 (OFF) is the shipped default.
(function ensureTouchDragSpeedRow() {
  if ($("pm-touchdragspeed")) return;
  const sens = $("pm-touchrange");
  const host = sens && sens.closest ? sens.closest(".adv-item") : null;
  if (!host || !host.parentNode || typeof document === "undefined") return;
  const item = document.createElement("div");
  item.className = "adv-item";
  item.innerHTML = '<label class="tune-row"><span class="tune-label">DRAG AT SPEED <b id="pm-touchdragspeed-v">OFF</b></span>'
    + '<input id="pm-touchdragspeed" type="range" min="1" max="10" step="1" value="1" aria-label="Drag at speed"></label>'
    + '<p class="adv-help">Widens the drag as you go faster, by the same fraction ADAPTIVE BUTTONS slows keys and arrows. The travel that is full lock at a standstill is less lock at speed. 1 is OFF, the fixed range (the default). 10 matches that assist in full. Low speed is unchanged.</p>';
  host.parentNode.insertBefore(item, host.nextSibling);
})();

(function ensureSteerReturnRow() {
  if ($("pm-steerreturn")) return;
  const host = $("pm-steerrate")?.closest?.(".adv-item");
  if (!host?.parentNode || typeof document === "undefined") return;
  const buildHelp = host.querySelector(".adv-help");
  if (buildHelp) buildHelp.textContent = "How fast a held key, D-pad direction or on-screen arrow winds on lock. Higher reaches full lock faster.";
  const item = document.createElement("div");
  item.className = "adv-item";
  item.innerHTML = '<label class="tune-row"><span class="tune-label">STEERING RETURN RATE <b id="pm-steerreturn-v">FOLLOW</b></span>'
    + '<input id="pm-steerreturn" type="range" min="0" max="10" step="1" value="0" aria-label="Steering return rate" aria-describedby="pm-steerreturn-help"></label>'
    + '<p class="adv-help" id="pm-steerreturn-help">How fast digital steering moves back to center when you let go or turn the other way. At 0, Follow uses twice the Steer Rate.</p>';
  host.parentNode.insertBefore(item, host.nextSibling);
})();

let hapRepaintWired = false;   // device capability repaint is wired once
let trigHapWired = false;      // TRIGGER HAPTICS row paint + gamepadconnected
let visualShiftWired = false;
const SLIDER_MIN = 1, SLIDER_MAX = 10;
const LINE_MIN = -5, LINE_MAX = 5;               // index.html #pm-line min/max

// Every slider is an integer 1..10 (racing line is -5..5) that maps to a
// physical value. Each maps so the DEFAULT value reproduces the original
// hand-tuned feel. Higher slider = the direction named in the label.
//
//  pm-rate     RESPONSE       WHEELBASE m (inverted) — high slider = shorter
//                             wheelbase = less yaw inertia = snappier turn-in.
//  pm-expo     LINEARITY      STEER_EXPO — high slider = more linear/direct,
//                             low = gentle near centre. Applied to the UNIFIED
//                             steer command in updateCar, so it shapes EVERY
//                             source alike — pad and canvas touch as much as
//                             tilt and keys.
//  pm-smooth   STEER SMOOTHING One-Euro min-cutoff, set as LAG in ms — higher
//                             slider = more lag = steadier/smoother tilt.
//  pm-tiltsimple TILT SENSITIVITY (FEEL) MAX_TILT — degrees of tilt for full lock
//                             (the one tilt-sensitivity knob, key tiltDeg; dead zone
//                             fixed at 2.5°). ADVANCED's old TILT RANGE copy is now a
//                             jump link to it (#pm-tiltdeg-jump).
//  pm-lock     STEER LOCK     STEER_MAX_SLIP — max road-wheel steer angle (rad).
//  pm-speedsteer SPEED STEER  STEER_SPEED_REF — high slider = keeps more steering
//                             at speed (sharper); low = calmer/stabler at speed.
//  pm-weight   WEIGHT         YAW_INERTIA + YAW_DAMP — high slider = a heavier,
//                             more planted car; low = snappier. Notch 5 is the
//                             mouse default; a touch device starts at 10.
//  pm-adaptbtn ADAPTIVE BUTTONS 1..10 mix of the digital-steer rate half of
//                             SPEED STEER + analog travel. v1 = OFF, default 6.
//  pm-brakecue BRAKE CUE      1 = OFF; 2..10 = pulse-rate cue + lookahead.
//  pm-gripsteer GRIP STEER    1 = OFF; own-state peak-slip cap (js/physics/grip-steer.js).
//  pm-audiocues AUDIO DRIVING CUES  1 = OFF; 2..10 = braking tone + L/R
//                             corner calls (js/audio/driving-cues.js). Injected.
//  pm-line     RACING LINE    assist: 0 off, +pull to line, -push wide.
// The car is planted (understeer-only): DRIFT defaults to 0 so the rear never
// steps out — overcooking a corner washes the front wide, it never snaps round.
// The simplified default-view controls (STEERING / TILT / DRIVING HELP / RACING
// LINE) bundle these for players who don't want the detail — see refreshMacros().
// TILT SENSITIVITY: the phone angle that means full lock, so sensitivity is 1/deg.
// XAG 107 asks for at least ±50 % of the DEFAULT, in BOTH directions. Solved
// for f(8) = 25 exactly (the shipped default), with f(10) = 16 (+56 %) and
// f(1) = 57 (-56 %): 56.5 - 4.5(v-1).
function tiltDegFromRange(v) { return Math.round(56.5 - 4.5 * (v - 1)); }
const SMOOTH_LAG_LO = 55, SMOOTH_LAG_HI = 195;   // ms of lag at notch 1 / notch 10
function lagFromSmooth(v) { return SMOOTH_LAG_LO + (SMOOTH_LAG_HI - SMOOTH_LAG_LO) * (v - 1) / 9; }
function cutoffFromSmooth(v) { return 1000 / (2 * Math.PI * lagFromSmooth(v)); }
// RESPONSE -> WHEELBASE m (inverted; high slider = shorter = snappier turn-in).
// 4.4..2.6 m, centred on a REAL car: a 2026 F1 car is ~3.6 m between the axles,
// so v5 is exactly 3.60 m and no notch reaches go-kart geometry below 2.6 m.
// See docs/research/PHASE-C-SLIDER-DESIGN.md §3.
function wheelbaseFromSlider(v) { return 4.4 + (2.6 - 4.4) * (v - 1) / 9; } // 4.4..2.6, v5=3.60
function expoFromSlider(v)   { return 3.5 + (1.0 - 3.5) * (v - 1) / 9; } // 3.5..1.0
// WEIGHT -> YAW_INERTIA (+ YAW_DAMP, which rides with it). The car's rotational
// inertia: <1 is snappier, higher is lazier and more planted.
//
// PIECEWISE, with the knee AT THE DEFAULT NOTCH, and that is the whole point:
// notch 5 returns 0.58 exactly — the mouse default (a touch device starts at
// notch 10) — so that boot is bit-identical and tests/specs/physics-characterization.spec.js needs no
// re-baseline (it never touches a slider, so it runs at notch 5). A straight
// line through 0.58 at notch 5 could only reach ~0.73 at notch 10, which is not
// far enough to feel planted; the knee buys the whole 0.58..1.00 range above
// centre while keeping a little travel below for anyone who liked it lighter.
//
// A slider rather than a new constant: YAW_INERTIA 0.58 is a deliberate
// "snappier turn-in", which some players read as "way too snappy and
// lightweight" in cockpit. Which of those a player wants is taste.
function weightFromSlider(v) {
  return v <= 5 ? 0.50 + (0.58 - 0.50) * (v - 1) / 4
                : 0.58 + (1.00 - 0.58) * (v - 5) / 5;
}
// Damping is what stops a heavy car FLOATING — inertia alone makes it lazy AND
// wallowy. Same knee, same reason: notch 5 is the shipped 1.0.
function yawDampFromSlider(v) {
  return v <= 5 ? 0.90 + (1.00 - 0.90) * (v - 1) / 4
                : 1.00 + (1.40 - 1.00) * (v - 5) / 5;
}
function lockFromSlider(v)   { return 0.18 + (0.435 - 0.18) * (v - 1) / 9; } // rad, .18..0.435, v5≈0.293, v7=0.35
// SPEED STEER -> STEER_SPEED_REF, the reference speed for the lock taper in
// js/game.js. Low speed (vStd≤15) holds a 1.06× plateau on that lock (so notch 7
// applies ≈0.371 rad at hairpins); 15→30 blends onto the hyperbolic
// `1/(1+v/ref)`, and vs≥30 is raw so high-speed lock stays bit-identical. Ref
// only needs to be in the same NEIGHBOURHOOD as real speeds. 15..75 m/s is the
// hyperbolic-law range: every notch does something at every speed. See
// docs/research/PHASE-C-SLIDER-DESIGN.md §2.
function speedRefFromSlider(v) { return 15 + (75 - 15) * (v - 1) / 9; } // 15..75, v5≈41.7
// RACE PACE -> the ground-speed scale G.PACE. GEOMETRIC: a fixed 6.0 % per notch
// over 19 notches. Pace is a MULTIPLIER on ground speed, so a ratio is its
// natural unit; a piecewise-linear grid gives the calmer half of the range
// (the half a player who wants a calmer car has to use) almost no resolution.
//
// PACE_REF = 14 is the anchor and 1.06^0 is EXACTLY 1.0 there. That is not a
// tidy round number by accident: it is the reference scale vTop()/vStd() are
// defined against, several specs pin it, and __apex.setPhysics({pace:1}) must
// keep meaning what it means. An anchored grid gets that for free.
// The DEFAULT is notch 11 = 0.840, independent of the grid's shape.
// PACE_MIN..PACE_STEP and paceFromSlider live at module scope (the import migration below needs them).
// The readout is a PERCENTAGE OF REFERENCE PACE, and deliberately NOT km/h:
// dashKph divides PACE back out on purpose, so the dial reads 0 -> ~259 km/h at
// EVERY setting and a km/h label here would contradict the instrument beside it.
// A bare notch number is no better — "some sliders I don't even understand" is
// what a unitless 1..19 buys you. 100 % is the reference, 84 % is the default.
function paceLabel(v) { return Math.round(paceFromSlider(v) * 100) + "%"; }
// DRIVING HELP = ROAD_FOLLOW: how much of each corner the car tracks for you.
// v1 is a true ZERO — the car does exactly, and only, what the driver asks.
// A floor above zero means the assist always steers part of every corner with
// no way to switch it off — the "forced" feel. So it is opt-IN: the default is
// v1 (off), and the range runs 0 .. 0.70.
function helpFromSlider(v)   { return (v - 1) / 9 * 0.70; }            // 0..0.70 assist gain, v1 = OFF
function lineLabel(v) { return v === 0 ? "OFF" : (v > 0 ? "PULL " + v : "PUSH " + (-v)); }
function adaptMixFromSlider(v) { return (v - 1) / 9; }   // 0..1, v1 = OFF
function adaptLabel(v) { return v <= 1 ? "OFF" : String(v); }

/* PER-DEVICE CURVE TRIMS. LINEARITY (pm-expo) is a single exponent applied to
 * the UNIFIED steer command in game.js, so one number had to serve tilt, a
 * drag on the glass and a thumbstick at once — tune it for your phone and you
 * have just re-tuned your gamepad. These three trim it per source.
 *
 * MULTIPLICATIVE, and notch 5 is EXACTLY 1.0 by construction: game.js computes
 * |s|^STEER_EXPO, so a source handing back |raw|^t lands at |raw|^(t·EXPO).
 * t = 1 is the identity, which is why a player who never opens these rows sees
 * no change at all and why no physics baseline moves. Same knee-at-the-default
 * shape as WEIGHT, for the same reason.
 */
function curveTrimFromSlider(v) {
  return v <= 5 ? 0.6 + (1.0 - 0.6) * (v - 1) / 4
                : 1.0 + (1.7 - 1.0) * (v - 5) / 5;
}
// TOUCH SENSITIVITY -> the fraction of the LONG screen edge that is full lock.
// Inverted: a high slider means a SHORTER drag does more. 0.12 (notch 5) is
// what the drag mode has always used (input.js TOUCH_RANGE_FRAC), so the default
// is a no-op; the range brackets it either side, 0.24 at notch 1 and 0.06 at 10.
// Knee at the default like WEIGHT / STEER RATE: one straight line has no 0.12 at 5.
// Real Racing 3's own players cluster low-to-medium on the equivalent slider,
// so the travel below centre is the half that gets used.
function touchRangeFromSlider(v) {
  return v <= 5 ? 0.24 + (0.12 - 0.24) * (v - 1) / 4
                : 0.12 + (0.06 - 0.12) * (v - 5) / 5;
}
// DRAG AT SPEED -> how much of ADAPTIVE BUTTONS' speed shed the drag range
// takes. Notch 1 is OFF (the fixed long-edge fraction, today's feel). Notch
// 10 is the full digital ratio, so the same finger travel sheds lock exactly
// as a held arrow sheds rate. Default 1: opt-in, so an existing player's drag
// is unchanged at every speed. Every notch is exactly the static range at rest.
function touchSpeedFromSlider(v) { return (v - 1) / 9; }   // 0..1, v1 = OFF, v10 = 1
// DRAG SMOOTHING -> One-Euro min cutoff in Hz. 1 = OFF (bypasses the filter
// outright, bit-identical to what shipped). Lower Hz = more smoothing, so the
// slider runs the cutoff DOWN as it goes up.
function dragCutoffFromSlider(v) { return v <= 1 ? 0 : 6.5 + (1.2 - 6.5) * (v - 2) / 8; }
function dragSmoothLabel(v) { return v <= 1 ? "OFF" : String(v); }
// STEER RATE -> KEY_RAMP_IN, steer units/s toward full lock. Notch 5 is the
// shipped 4/s (250 ms to lock); the range runs 2.5..7/s, i.e. 400 ms to 143 ms.
// Unity's legacy digital default is 333 ms and the AC gamepad-assist author's
// note is that a keyboard wants a LOWER rate than a pad, so the slow half is
// the useful half and gets the room.
function steerRateFromSlider(v) {
  return v <= 5 ? 2.5 + (4.0 - 2.5) * (v - 1) / 4
                : 4.0 + (7.0 - 4.0) * (v - 5) / 5;
}
function steerReturnRateFromSlider(v) {
  if (v === 0) return null;
  return v <= 5 ? 2.5 + (8 - 2.5) * (v - 1) / 4 : 8 + (14 - 8) * (v - 5) / 5;
}
function steerReturnLabel(v) { return v === 0 ? "FOLLOW" : String(v); }
function analogSpeedFromSlider(v) { return (v - 1) / 9; }   // 0..1, v1 = OFF
function pctLabel(v) { return v + "%"; }
function storedPadDeadzone() {
  const raw = store.getStored ? store.getStored("padDeadzone") : store.get("padDeadzone");
  return Number.isFinite(raw) ? clamp(raw, 0, 30) : null;
}
function paintPadDeadzone() {
  const effective = Input.getPadDeadzone?.();
  const pct = Number.isFinite(effective) ? Math.round(effective * 100) : storedPadDeadzone() ?? 5;
  paintRow("pm-paddz", pct, pctLabel(pct));
}

// Three named bundles drive all the handling sliders at once so a player never
// has to understand the underlying knobs. STANDARD reproduces the original
// hand-tuned defaults; RELAX stacks every forgiveness lever (on-rails grip,
// heavy corner help, racing-line pull, smooth/wide tilt) without maxing any one;
// PRO sharpens response and frees up the slide for skilled play. PACE is left
// out — it's a race-wide setting, not a handling feel.
const PRESETS = {
  /* ROOKIE — the named beginner mode, and it is a BUNDLE of things we already
     shipped rather than a new mechanic. Every ingredient existed (road-follow
     help, racing-line pull, the brake cue, auto-throttle) as four separate
     sliders buried in ADVANCED, which is the same as not existing for the
     player who needs them. Asphalt's TouchDrive is the category's default
     precisely because one named choice beats four correct knobs nobody finds.
     It is NOT silent about the trade: applyPreset announces the ceiling, the
     way Asphalt players wish theirs had. The one thing it adds beyond RELAX is
     auto-throttle (js/game.js owns that key), which is XAG 107's answer to a
     held accelerator over a long race. */
  // steerSpeed 5, not 4: ROOKIE is "RELAX plus auto-throttle" by its own note
  // above, and it was derived from the PRE-fix RELAX — the rate was updated to
  // the new calm rack and the speed taper was not. One field off STEER_LEVELS.easy
  // is enough for matchSteerLevel() to return null, so picking ROOKIE painted
  // CUSTOM in the STEERING row: the exact defect the block below this one
  // exists to explain, reintroduced by the preset added in the same pass.
  // tests/unit/steer-presets.test.mjs now asserts it over EVERY bundle rather
  // than the three that were named, which is what caught this.
  rookie:   { tiltDeg: 4, steerSmooth: 9, steerRate: 2,
              steerExpo: 4, steerLock: 5, steerSpeed: 5, drivingHelp: 9, raceLine: 4,
              adaptiveButtons: 9, brakeCue: 9, audioCues: 7, gripSteer: 8 },
  /* RELAX IS STEER_LEVELS.easy EXACTLY: the same calm rack STANDARD uses, with
     less lock and an earlier speed taper. Off a named FEEL level, clicking RELAX
     leaves the STEERING row reading CUSTOM (sliders.spec.js), and a quicker
     rack than STANDARD's breaks the RELAX < STANDARD < PRO ladder
     (presets.spec.js). */
  relax:    { tiltDeg: 4, steerSmooth: 8, steerRate: 2,
              steerExpo: 4, steerLock: 5, steerSpeed: 5, drivingHelp: 8, raceLine: 2,
              adaptiveButtons: 8, brakeCue: 8, audioCues: 6, gripSteer: 6 },
  // STANDARD is the SHIPPED car, so it must equal the store fallbacks in
  // applySteerTuning() exactly — activePreset() compares the two and a fresh
  // install reads CUSTOM the moment they disagree. The shipped profile is a
  // long, lazy rack (RATE 2) with little smoothing, more lock and a later speed
  // taper.
  // brakeCue 1 is the shipped fallback in applySteerTuning(). Keep the
  // STANDARD bundle aligned with that effective value: SAVE ALL materializes
  // missing keys, and an explicit default must still read as STANDARD.
  standard: { tiltDeg: 8, steerSmooth: 3, steerRate: 2,
              steerExpo: 6, steerLock: 7, steerSpeed: 7, drivingHelp: 1, raceLine: 0,
              adaptiveButtons: 6, brakeCue: 1, audioCues: 1, gripSteer: 1 },
  pro:      { tiltDeg: 7, steerSmooth: 3, steerRate: 7,
              steerExpo: 6, steerLock: 7, steerSpeed: 7, drivingHelp: 1, raceLine: 0,
              adaptiveButtons: 4, brakeCue: 4, audioCues: 1, gripSteer: 1 },
};
const PRESET_STORE = {  // slider store-key  ->  preset field
  tiltDeg: "tiltDeg", steerSmooth: "steerSmooth",
  steerRate: "steerRate", steerExpo: "steerExpo", steerLock: "steerLock",
  steerSpeed: "steerSpeed", drivingHelp: "drivingHelp", raceLine: "raceLine",
  adaptiveButtons: "adaptiveButtons", brakeCue: "brakeCue", audioCues: "audioCues", gripSteer: "gripSteer",
};

// FEEL. NORMAL must be the shipped car for the same reason STANDARD must be:
// matchSteerLevel() compares the live sliders against these, so a fresh install
// whose values are in none of them reads CUSTOM out of the box. The ladder
// differentiates on LOCK and the speed taper over one calm rack, and SIM is the
// one step that also quickens the rack.
const STEER_LEVELS = {
  easy:   { steerRate: 2, steerExpo: 4, steerLock: 5, steerSpeed: 5 },
  assist: { steerRate: 2, steerExpo: 5, steerLock: 6, steerSpeed: 6 },
  normal: { steerRate: 2, steerExpo: 6, steerLock: 7, steerSpeed: 7 },
  sim:    { steerRate: 7, steerExpo: 6, steerLock: 7, steerSpeed: 7 },
};
const STEER_LEVEL_ORDER = ["easy", "assist", "normal", "sim"];
const STEER_LEVEL_LABEL = { easy: "SUPER EASY", assist: "ASSISTED", normal: "NORMAL", sim: "SIM" };
// The FEEL fallbacks applySteerTuning reads and matchSteerLevel detects against.
const STEER_DEFAULTS = { steerRate: 2, steerExpo: 6, steerLock: 7, steerSpeed: 7 };
const HELP_LEVELS = { low: 1, med: 5, high: 9 };   // low = OFF (see helpFromSlider)
// OFF, not LOW: the fold summary and the DRIVING HELP row must name the same
// state. "LOW is off" in the How to Play copy was the old compromise; the row
// then said LOW while AIDS · OFF painted red for the same notch.
// OFF means OFF: only notch 1 has helpFromSlider === 0. Notches 2-3 (the FINE
// slider in ADVANCED) steer the car from the road's curvature at 0.08 / 0.16,
// so they read CUSTOM, never OFF (#5783 J1).
const HELP_LABEL = { low: "OFF", med: "MEDIUM", high: "HIGH", custom: "CUSTOM" };
const LINE_LEVELS = { off: 0, corner: 3, full: 5 };
// "STEER OFF" (not "LINE OFF"): the setting is STEER ASSIST — Race Settings owns
// the visual DRIVING LINE. Fold tokens must match the live help/line bands.
const LINE_FOLD = { off: "STEER OFF", corner: "CORNERS", full: "FULL", custom: "CUSTOM" };
// The three FEEL / AIDS setting rows (js/ui/setting-row.js). CUSTOM is a shown
// but unpickable option: the state the ADVANCED sliders leave behind.
const FEEL_VALUES = STEER_LEVEL_ORDER.map((n) => [n, STEER_LEVEL_LABEL[n]]).concat([["custom", "CUSTOM", true]]);
const HELP_VALUES = ["low", "med", "high"].map((n) => [n, HELP_LABEL[n]]).concat([["custom", HELP_LABEL.custom, true]]);
// CUSTOM is display-only (like FEEL's CUSTOM): PUSH notches (-5..-1) and any
// non-named PULL value must not fold into CORNERS, or a later LINE STEERING
// sync can write PULL 3 over a deliberate PUSH.
const LINE_VALUES = [["off", "OFF"], ["corner", "CORNERS"], ["full", "FULL"], ["custom", "CUSTOM", true]];
function helpBand() {
  const dh = clamp(numStore.get("drivingHelp", 1), SLIDER_MIN, SLIDER_MAX);   // numStore: the row reads what applySteerTuning runs (#7322 C1)
  return dh <= 1 ? "low" : dh <= 3 ? "custom" : dh <= 7 ? "med" : "high";
}
function lineBand() {
  const rl = clamp(numStore.get("raceLine", 0), LINE_MIN, LINE_MAX);
  if (rl === LINE_LEVELS.off) return "off";
  if (rl === LINE_LEVELS.full) return "full";
  if (rl === LINE_LEVELS.corner) return "corner";
  return "custom";
}

// Slider + its readout, the pair every row in this panel repeats.
function tuneReadout(id) { return $(id + "-v"); }
function paintRow(id, v, label) {
  const el = $(id), out = tuneReadout(id);
  if (el) el.value = v;
  if (out) out.textContent = label === undefined ? String(v) : label;
}
// During input, these sliders already own their thumb position.
function paintTuneReadout(id, v, label = v) { tuneReadout(id).textContent = label; }
function paintPace(v) {
  // An online room rules the speed (#16043 N1): show its value, not the player's own, which the store keeps.
  const input = $("pm-pace"), label = _roomPace ? Math.round(_roomPace * 100) + "%" : paceLabel(v);
  input.value = _roomPace ? clamp(Math.round(PACE_REF + Math.log(_roomPace) / Math.log(PACE_STEP)), PACE_MIN, PACE_MAX) : v;
  input.disabled = !!_roomPace;
  input.setAttribute("aria-valuetext", label);
  $("pm-pace-v").textContent = label;
}

function applyPreset(name) {
  const p = PRESETS[name];
  if (!p) return;
  for (const storeKey of Object.keys(PRESET_STORE)) store.set(storeKey, p[storeKey]);
  store.set("preset", name);
  manualAssistOverride();
  applySteerTuning();      // pushes the new values into both the live sim and the UI
  refreshPresetButtons();
}
// A manual slider edit means the settings no longer match a named preset.
function clearPreset() { store.set("preset", "custom"); refreshPresetButtons(); }
// …but only a PRESET-OWNED row can break the match. A row no preset writes
// (haptics, the per-device curves, pad dead zone, WEIGHT) leaves the chip alone:
// PRO with a softer rumble is still exactly PRO on every key PRO sets.
function clearPresetFor(key) { if (Object.prototype.hasOwnProperty.call(PRESET_STORE, key)) clearPreset(); }
// Which named bundle (if any) the live PRESET_STORE keys still equal. The chip
// used to trust store.preset alone — a steerSchema migration that reset
// drivingHelp/raceLine left preset:"rookie" painted while AIDS read OFF.
function matchPreset() {
  for (const name of ["rookie", "relax", "standard", "pro"]) {
    const p = PRESETS[name];
    // An UNSET key is its effective value (applySteerTuning's fallback = PRESETS.standard), never
    // the candidate's own: on a fresh install FEEL › SIM matched PRO on four keys and lit the
    // PRO chip over STANDARD assists (B·H11 hunt).
    if (Object.keys(PRESET_STORE).every((k) => (k === "tiltDeg" ? storedTiltDeg() : numStore.get(k, PRESETS.standard[k])) === p[k])) return name;
  }
  return null;
}
function refreshPresetButtons() {
  const matched = matchPreset();
  const claimed = store.get("preset", "standard");
  // Reconcile the stored name with the values: a stale ROOKIE chip over OFF
  // assists is the defect the AIDS summary cannot paper over.
  if (matched) {
    if (claimed !== matched) store.set("preset", matched);
  } else if (claimed !== "custom") {
    store.set("preset", "custom");
  }
  const active = matched;
  for (const name of ["rookie", "relax", "standard", "pro"]) {
    const btn = $("pm-preset-" + name);
    if (btn) btn.classList.toggle("active", name === active);
  }
}

// Which named steering step (if any) the current granular values correspond to.
function matchSteerLevel() {
  for (const n of STEER_LEVEL_ORDER) {
    const L = STEER_LEVELS[n];
    if (Object.keys(L).every((k) => numStore.get(k, STEER_DEFAULTS[k]) === L[k])) return n;
  }
  return null;
}
// Mirror the granular store values back onto the simplified controls so the two
// views never disagree (presets, Advanced edits and macros all stay in sync).
function refreshMacros() {
  const ts = storedTiltDeg();
  if ($("pm-tiltsimple")) { $("pm-tiltsimple").value = ts; $("pm-tiltsimple-v").textContent = ts; }
  const lvl = matchSteerLevel();
  SettingRow.paint($("pm-feel"), lvl || "custom", FEEL_VALUES);
  const hb = helpBand();
  SettingRow.paint($("pm-helplevel"), hb, HELP_VALUES);
  const lb = lineBand();
  SettingRow.paint($("pm-linemode"), lb, LINE_VALUES);
  Dom.paintFold($("adv-feel-sum"), [
    ["k", "FEEL"],
    ["val", STEER_LEVEL_LABEL[lvl] || "CUSTOM"],
    ["val", "TILT " + ts],
  ]);
  Dom.paintFold($("adv-aids-sum"), [
    ["k", "AIDS"],
    // Same tokens as pm-helplevel / pm-linemode — never OFF in the fold and
    // LOW in the row (or the reverse) for one stored notch.
    [hb === "low" ? "off" : "val", HELP_LABEL[hb]],
    [lb === "off" ? "off" : "val", LINE_FOLD[lb]],
  ]);
}

function migrateSteerStore() {
  // Another non-integer stamp runs the ladder from v1 (#10226).
  const raw = numericStamp(store.get("steerSchema", 1));
  const from = Number.isInteger(raw) ? raw : 1;
  if (from >= STEER_SCHEMA) return;
  for (const step of STEER_MIGRATIONS) if (from < step.to) step.apply(store);
  store.set("steerSchema", STEER_SCHEMA);
}

function firstTouchTilt() {
  const mode = store.get("steerMode", "buttons");
  if (mode === "tilt" || mode === "touch") return true;
  try { if (typeof Input !== "undefined" && Input.touchControlsNeeded && Input.touchControlsNeeded()) return true; } catch (_) { /* no Input in a store-only rig */ }
  try { if (typeof window !== "undefined" && window.matchMedia && window.matchMedia("(pointer: coarse)").matches) return true; } catch (_) { /* matchMedia missing */ }
  return false;
}
// First-time touch/tilt installs start on ADAPTIVE at MEDIUM driving help.
// A store that already holds drivingHelp is a returning player: leave it.
function playerStored(k) {
  if (store.getStored && store.getStored(k) !== undefined) return true;
  if (store.hasOnDisk && store.hasOnDisk(k)) return true;
  return false;
}
function seedAdaptiveDefault() {
  if (playerStored("assistsAdaptive")) return false;
  if (playerStored("drivingHelp")) return false; // returning player: do not re-seed
  if (!firstTouchTilt()) return false;
  store.set("assistsAdaptive", true);
  store.set("drivingHelp", HELP_LEVELS.med);
  return true;
}
function paintAdaptiveAssistRow() {
  const row = $("pm-assists");
  if (!row || typeof SettingRow === "undefined") return;
  const VALUES = [["adaptive", "ADAPTIVE"], ["manual", "MANUAL"]];
  SettingRow.paint(row, store.get("assistsAdaptive", false) === true ? "adaptive" : "manual", VALUES);
}
function manualAssistOverride() {
  if (store.get("assistsAdaptive", false) === true) store.set("assistsAdaptive", false);
  if (typeof AdaptiveAssists !== "undefined" && AdaptiveAssists.manual) AdaptiveAssists.manual();
}

function applySteerTuning() {
  // Seed before the schema ladder: v2 writes drivingHelp on a store with no
  // `has()`, which would otherwise look like a returning player.
  const seededAdaptive = seedAdaptiveDefault();
  migrateSteerStore();
  if (seededAdaptive) {
    store.set("assistsAdaptive", true);
    store.set("drivingHelp", HELP_LEVELS.med);
  }
  // Clamped on the way OUT of storage, not just on the way in from a slider —
  // wheelbaseFromSlider/lockFromSlider/speedRefFromSlider/etc. are plain linear
  // interpolations with no floor or ceiling of their own, and this function
  // feeds them straight into G.WHEELBASE/G.STEER_MAX_SLIP/G.PACE. A store value
  // outside a knob's range (an edited apex26.steerRate, a downgrade from a build
  // with a wider range) would EXTRAPOLATE rather than clamp — a steerRate of 50
  // computes a negative wheelbase, not an error. Live slider handlers
  // clamp their own range values and never take this path;
  // this is the one that runs on every boot, reading whatever localStorage holds.
  const rate    = clamp(numStore.get("steerRate", STEER_DEFAULTS.steerRate), SLIDER_MIN, SLIDER_MAX);
  const expo    = clamp(numStore.get("steerExpo", STEER_DEFAULTS.steerExpo), SLIDER_MIN, SLIDER_MAX);
  const smooth  = clamp(numStore.get("steerSmooth", 3), SLIDER_MIN, SLIDER_MAX);
  const tiltdeg = storedTiltDeg();   // 8→25° for full lock (tiltDegFromRange: 56.5 - 4.5*(v-1))
  const lock    = clamp(numStore.get("steerLock", STEER_DEFAULTS.steerLock), SLIDER_MIN, SLIDER_MAX);
  const spdsteer = clamp(numStore.get("steerSpeed", STEER_DEFAULTS.steerSpeed), SLIDER_MIN, SLIDER_MAX);
  const help    = clamp(numStore.get("drivingHelp", 1), SLIDER_MIN, SLIDER_MAX);   // default: assist OFF
  const pace    = clamp(numStore.get("pace", PACE_DEF), PACE_MIN, PACE_MAX);   // 11 -> 0.840 (14 is the 1.0 reference)
  const line    = clamp(numStore.get("raceLine",   0), LINE_MIN, LINE_MAX);
  const adapt   = clamp(numStore.get("adaptiveButtons", PRESETS.standard.adaptiveButtons), SLIDER_MIN, SLIDER_MAX);
  // CAR WEIGHT is the ONE slider of the shipped profile that is device-aware,
  // and it is device-aware because it collides with a measurement rather than
  // with a taste. 10 (YAW_INERTIA 1.0) is what they drive on a PHONE, where the
  // steering is two thumb buttons and a heavy car is easier to place. On a
  // pointer device it costs 22 % of turn-in response against the deliberate
  // 0.58, and 12 % against 0.7 (measured: heading change over 0.5 s of full lock from 40 m/s is
  // 0.4728 / 0.4185 / 0.3684 at 0.58 / 0.7 / 1.0). So a phone keeps the heavy
  // car and a desktop keeps the snappier one. Safe to split: carWeight is in
  // neither PRESET_STORE nor STEER_DEFAULTS, so no preset or FEEL row reads
  // CUSTOM because of it.
  const heavyDefault = (function () {
    try { return (typeof window !== "undefined" && window.matchMedia &&
                  window.matchMedia("(pointer: coarse)").matches) ? 10 : 5; }
    catch (_) { return 5; }
  })();
  const weight  = clamp(numStore.get("carWeight", heavyDefault), SLIDER_MIN, SLIDER_MAX);   // default 5 mouse, 10 touch
  G.PACE           = paceFromSlider(pace);
  G.WHEELBASE      = wheelbaseFromSlider(rate);
  G.STEER_EXPO     = expoFromSlider(expo);
  G.STEER_MAX_SLIP = lockFromSlider(lock);
  G.STEER_SPEED_REF = speedRefFromSlider(spdsteer);
  G.ROAD_FOLLOW    = helpFromSlider(help);
  const grip = clamp(numStore.get("gripSteer", 1), SLIDER_MIN, SLIDER_MAX);
  if ((typeof GripSteer !== "undefined") && GripSteer.setLevel) GripSteer.setLevel(grip);
  G.YAW_INERTIA    = weightFromSlider(weight);
  G.YAW_DAMP       = yawDampFromSlider(weight);
  Input.setTiltSmoothing(cutoffFromSmooth(smooth));
  Input.setTiltSensitivity(tiltDegFromRange(tiltdeg));
  Input.setAdaptiveButtons(adaptMixFromSlider(adapt));
  // G.STEER_EXPO / G.STEER_SPEED_REF reach the digital ramp through the source
  // wired below (Input.setSteerTuneSource): nothing to push.
  /* THE NEW DEVICE ROWS. Every one of these defaults to the notch that
     reproduces exactly what shipped, so applySteerTuning() on a store that has
     never seen them is a no-op by construction — the rule this file's schema
     ladder exists to enforce (changing a DEFAULT reaches a fresh install and
     nobody else; only a migration reaches a store that already has the key,
     and none of these keys existed before, so no migration is owed).
     DRAG AT SPEED follows the same rule: its default is notch 1 (OFF), the
     fixed range every player already has, so an absent key reproduces today's
     drag at every speed and no schema step is owed. Notch 10 opts in to
     ADAPTIVE BUTTONS' shed in full. */
  const tiltCurve   = clamp(numStore.get("tiltCurve", 5), SLIDER_MIN, SLIDER_MAX);
  const touchCurve  = clamp(numStore.get("touchCurve", 5), SLIDER_MIN, SLIDER_MAX);
  const padCurve    = clamp(numStore.get("padCurve", 5), SLIDER_MIN, SLIDER_MAX);
  const touchRange  = clamp(numStore.get("touchRange", 5), SLIDER_MIN, SLIDER_MAX);
  const touchDrag   = clamp(numStore.get("touchDragSpeed", 1), SLIDER_MIN, SLIDER_MAX);
  const dragSmooth  = clamp(numStore.get("dragSmooth", 1), SLIDER_MIN, SLIDER_MAX);
  const steerRate2  = clamp(numStore.get("digitalRate", 5), SLIDER_MIN, SLIDER_MAX);
  const returnRaw = store.get("digitalRecenterRate", 0);
  // "6" is notch 6, not FOLLOW (#8343)
  const returnN = typeof returnRaw == "string" ? +returnRaw : returnRaw;
  const returnRate = Number.isInteger(returnN) ? clamp(returnN, 0, SLIDER_MAX) : 0;
  const analogSpd   = clamp(numStore.get("analogSpeedSteer", 1), SLIDER_MIN, SLIDER_MAX);
  const haptics     = clamp(numStore.get("haptics", 6), SLIDER_MIN, SLIDER_MAX);
  const padDz       = storedPadDeadzone();
  const padSat      = clamp(numStore.get("padSaturation", 0), 0, 30);
  const gasDz       = clamp(numStore.get("padGasDeadzone", 12), 0, 30);
  const brakeDz     = clamp(numStore.get("padBrakeDeadzone", 12), 0, 30);
  Input.setAnalogTrim("tilt", curveTrimFromSlider(tiltCurve));
  Input.setAnalogTrim("touch", curveTrimFromSlider(touchCurve));
  Input.setAnalogTrim("pad", curveTrimFromSlider(padCurve));
  Input.setTouchRange(touchRangeFromSlider(touchRange));
  if (Input.setTouchSpeedMix) Input.setTouchSpeedMix(touchSpeedFromSlider(touchDrag));
  Input.setDragSmoothing(dragCutoffFromSlider(dragSmooth));
  Input.setKeyRampIn(steerRateFromSlider(steerRate2));
  Input.setKeyRampOut?.(steerReturnRateFromSlider(returnRate));
  Input.setAnalogSpeedMix(analogSpeedFromSlider(analogSpd));
  Input.setHaptics(haptics <= 1 ? 0 : (haptics - 1) / 9);
  // TRIGGER HAPTICS defaults ON. Absent key = fresh install; no STEER_SCHEMA
  // step owed (changing a default reaches fresh installs only).
  const trigHap = store.get("triggerHaptics", true) !== false;
  if (Input.setTriggerHaptics) Input.setTriggerHaptics(trigHap);
  Input.setPadDeadzone(padDz === null ? null : padDz / 100);
  Input.setPadSaturation(padSat / 100);
  Input.setPadPedalDeadzone?.("throttle", gasDz / 100);
  Input.setPadPedalDeadzone?.("brake", brakeDz / 100);
  G.raceLineAssist = line / 5;
  // The stored value is only trusted when it is a NUMBER. clamp compares, and
  // both `v < lo` and `v > hi` are false for a string, so a non-number walks
  // straight through it — which is how a "on"/"off" left by the driving-line
  // panel (it shared this key until the rename to lineBrakeCue) reached
  // setLevel, failed its `typeof v === "number"` guard, and left the slider
  // unrestored with nothing logged. A number is the only thing this ever meant.
  const cue = clamp(numStore.get("brakeCue", 1), SLIDER_MIN, SLIDER_MAX);
  if ((typeof BrakeCue !== "undefined")) BrakeCue.setLevel(cue);
  const audioCues = clamp(numStore.get("audioCues", 1), SLIDER_MIN, SLIDER_MAX);
  if ((typeof DrivingCues !== "undefined")) DrivingCues.setLevel(audioCues);
  $("pm-rate").value    = rate;    $("pm-rate-v").textContent    = rate;
  $("pm-expo").value    = expo;    $("pm-expo-v").textContent    = expo;
  $("pm-smooth").value  = smooth;  $("pm-smooth-v").textContent  = smooth;
  $("pm-lock").value    = lock;    $("pm-lock-v").textContent    = lock;
  $("pm-speedsteer").value = spdsteer; $("pm-speedsteer-v").textContent = spdsteer;
  if ($("pm-weight")) { $("pm-weight").value = weight; $("pm-weight-v").textContent = weight; }
  if ($("pm-adaptbtn")) { $("pm-adaptbtn").value = adapt; $("pm-adaptbtn-v").textContent = adaptLabel(adapt); }
  if ($("pm-brakecue")) { $("pm-brakecue").value = cue; $("pm-brakecue-v").textContent = ((typeof BrakeCue !== "undefined") && BrakeCue.labelOf) ? BrakeCue.labelOf(cue) : (cue <= 1 ? "OFF" : "CUE " + cue); }
  if ($("pm-gripsteer")) {
    $("pm-gripsteer").value = grip;
    $("pm-gripsteer-v").textContent = ((typeof GripSteer !== "undefined") && GripSteer.labelOf) ? GripSteer.labelOf(grip) : (grip <= 1 ? "OFF" : "GRIP " + grip);
  }
  if ($("pm-audiocues")) {
    $("pm-audiocues").value = audioCues;
    $("pm-audiocues-v").textContent = ((typeof DrivingCues !== "undefined") && DrivingCues.labelOf)
      ? DrivingCues.labelOf(audioCues) : (audioCues <= 1 ? "OFF" : "CUES " + audioCues);
  }
  $("pm-help").value    = help;    $("pm-help-v").textContent    = help;
  paintPace(pace);
  $("pm-line").value    = line;    $("pm-line-v").textContent    = lineLabel(line);
  paintRow("pm-tiltcurve", tiltCurve);
  paintRow("pm-touchcurve", touchCurve);
  paintRow("pm-padcurve", padCurve);
  paintRow("pm-touchrange", touchRange);
  paintRow("pm-touchdragspeed", touchDrag, adaptLabel(touchDrag));
  paintRow("pm-dragsmooth", dragSmooth, dragSmoothLabel(dragSmooth));
  paintRow("pm-steerrate", steerRate2);
  paintRow("pm-steerreturn", returnRate, steerReturnLabel(returnRate));
  paintRow("pm-analogspeed", analogSpd, adaptLabel(analogSpd));
  paintRow("pm-haptics", haptics, adaptLabel(haptics));
  // HIDE the row outright where no haptic is possible. The help text already
  // says iPhone and iPad can do neither — but a slider you can drag that cannot
  // change anything is worse than an absent one, and navigator.vibrate has never
  // shipped in any WebKit. A pad with an actuator can arrive later, so this is
  // re-run rather than decided once (see the gamepadconnected repaint below).
  const hapItem = $("pm-haptics-item");
  if (hapItem && (typeof Input !== "undefined") && Input.hapticsSupported) {
    hapItem.hidden = !Input.hapticsSupported();
    if (!hapRepaintWired && typeof window.addEventListener === "function") {
      hapRepaintWired = true;
      const repaintHaptics = () => {
        hapItem.hidden = !Input.hapticsSupported();
        paintTriggerHapRow();
      };
      for (const event of ["gamepadconnected", "gamepaddisconnected", "apexhapticschange"]) window.addEventListener(event, repaintHaptics);
    }
  }
  paintTriggerHapRow();
  paintVisualShiftRow();
  paintPadDeadzone();
  paintRow("pm-padsat", padSat, pctLabel(padSat));
  paintRow("pm-padgasdz", gasDz, pctLabel(gasDz));
  paintRow("pm-padbrakedz", brakeDz, pctLabel(brakeDz));
  refreshPresetButtons();
  refreshMacros();
  paintAdaptiveAssistRow();
}
for (const [id, key, push, label] of [
  ["pm-rate", "steerRate", (v) => { G.WHEELBASE = wheelbaseFromSlider(v); }],
  // The digital ramp reads the same shaped-space LINEARITY gain live.
  ["pm-expo", "steerExpo", (v) => { G.STEER_EXPO = expoFromSlider(v); }],
  ["pm-smooth", "steerSmooth", (v) => Input.setTiltSmoothing(cutoffFromSmooth(v))],
  ["pm-lock", "steerLock", (v) => { G.STEER_MAX_SLIP = lockFromSlider(v); }],
  ["pm-speedsteer", "steerSpeed", (v) => { G.STEER_SPEED_REF = speedRefFromSlider(v); }],
  ["pm-weight", "carWeight", (v) => {
    G.YAW_INERTIA = weightFromSlider(v);
    G.YAW_DAMP = yawDampFromSlider(v);
  }],
  ["pm-adaptbtn", "adaptiveButtons", (v) => Input.setAdaptiveButtons(adaptMixFromSlider(v)), adaptLabel],
  ["pm-brakecue", "brakeCue", (v) => {
    if (typeof BrakeCue !== "undefined") BrakeCue.setLevel(v);
  }, (v) => (typeof BrakeCue !== "undefined" && BrakeCue.labelOf) ? BrakeCue.labelOf(v) : (v <= 1 ? "OFF" : "CUE " + v)],
  ["pm-gripsteer", "gripSteer", (v) => {
    if (typeof GripSteer !== "undefined" && GripSteer.setLevel) GripSteer.setLevel(v);
  }, (v) => (typeof GripSteer !== "undefined" && GripSteer.labelOf) ? GripSteer.labelOf(v) : (v <= 1 ? "OFF" : "GRIP " + v)],
  ["pm-help", "drivingHelp", (v) => { G.ROAD_FOLLOW = helpFromSlider(v); manualAssistOverride(); }],
]) {
  wireTune(id, key, SLIDER_MIN, SLIDER_MAX, push, label, paintTuneReadout);
}
// The AUDIO DRIVING CUES row is injected by js/audio/driving-cues.js, which under
// LAZY_AUDIO runs after this boot wiring: the row stores, sets its level and paints
// itself (its own oninput); this delegated listener only drops the preset chip.
// It fires after the row's own handler, so the store already holds the new value.
$("advanced-inner").addEventListener("input", (e) => {
  if (e.target && e.target.id === "pm-audiocues") clearPresetFor("audioCues");
});
wireTune("pm-pace", "pace", PACE_MIN, PACE_MAX, (v) => { G.PACE = paceFromSlider(v); }, paceLabel, (id, v) => paintPace(v));
wireTune("pm-line", "raceLine", LINE_MIN, LINE_MAX, (v) => { G.raceLineAssist = v / 5; manualAssistOverride(); }, lineLabel, paintTuneReadout);
// ROOKIE also turns the throttle over to the car; that key lives in game.js,
// so set it here and let its setting row read it back.
if ($("pm-preset-rookie")) $("pm-preset-rookie").onclick = () => {
  store.set("autoThrottle", true);
  applyPreset("rookie");
  if (G.onAssistBundle) G.onAssistBundle();
  if (G.soundOn) GameAudio.uiSelect();
};
// …and every other bundle hands it back: leaving ROOKIE used to keep THROTTLE on
// AUTO with the GAS pedal hidden under a chip reading STANDARD (#5575).
const handBackPreset = (name) => () => {
  const handBack = store.get("autoThrottle", false) === true;
  if (handBack) store.set("autoThrottle", false);
  applyPreset(name);
  if (handBack && G.onAssistBundle) G.onAssistBundle();
  if (G.soundOn) GameAudio.uiSelect();
};
$("pm-preset-relax").onclick = handBackPreset("relax");
$("pm-preset-standard").onclick = handBackPreset("standard");
$("pm-preset-pro").onclick = handBackPreset("pro");

/* One shape for every new row: clamp, store, push to Input, repaint, and drop
   the preset chip IF the row is preset-owned — the same acts each existing
   handler performs by hand. None of the rows below is in PRESET_STORE today, so
   moving HAPTICS or the pad DEAD ZONE keeps the chip on PRO; it used to call
   clearPreset() unconditionally and read CUSTOM for settings no preset writes
   (tests/unit/steer-presets.test.mjs pins both directions). */
function wireTune(id, key, lo, hi, push, label, paint = paintRow) {
  const el = $(id);
  if (!el) return;
  el.oninput = (e) => {
    const v = clamp(+e.target.value, lo, hi);
    store.set(key, v);
    push(v);
    paint(id, v, label ? label(v) : undefined);
    clearPresetFor(key);
  };
}
wireTune("pm-tiltcurve", "tiltCurve", SLIDER_MIN, SLIDER_MAX, (v) => Input.setAnalogTrim("tilt", curveTrimFromSlider(v)));
wireTune("pm-touchcurve", "touchCurve", SLIDER_MIN, SLIDER_MAX, (v) => Input.setAnalogTrim("touch", curveTrimFromSlider(v)));
wireTune("pm-padcurve", "padCurve", SLIDER_MIN, SLIDER_MAX, (v) => Input.setAnalogTrim("pad", curveTrimFromSlider(v)));
wireTune("pm-touchrange", "touchRange", SLIDER_MIN, SLIDER_MAX, (v) => Input.setTouchRange(touchRangeFromSlider(v)));
wireTune("pm-touchdragspeed", "touchDragSpeed", SLIDER_MIN, SLIDER_MAX, (v) => {
  if (Input.setTouchSpeedMix) Input.setTouchSpeedMix(touchSpeedFromSlider(v));
}, adaptLabel);
wireTune("pm-dragsmooth", "dragSmooth", SLIDER_MIN, SLIDER_MAX, (v) => Input.setDragSmoothing(dragCutoffFromSlider(v)), dragSmoothLabel);
wireTune("pm-steerrate", "digitalRate", SLIDER_MIN, SLIDER_MAX, (v) => Input.setKeyRampIn(steerRateFromSlider(v)));
wireTune("pm-steerreturn", "digitalRecenterRate", 0, SLIDER_MAX, (v) => Input.setKeyRampOut?.(steerReturnRateFromSlider(v)), steerReturnLabel);
wireTune("pm-analogspeed", "analogSpeedSteer", SLIDER_MIN, SLIDER_MAX, (v) => Input.setAnalogSpeedMix(analogSpeedFromSlider(v)), adaptLabel);
wireTune("pm-haptics", "haptics", SLIDER_MIN, SLIDER_MAX, (v) => Input.setHaptics(v <= 1 ? 0 : (v - 1) / 9), adaptLabel);
wireTune("pm-paddz", "padDeadzone", 0, 30, (v) => Input.setPadDeadzone(v / 100), pctLabel);
wireTune("pm-padsat", "padSaturation", 0, 30, (v) => Input.setPadSaturation(v / 100), pctLabel);
(function ensurePedalDeadzoneRows() {
  if ($("pm-padgasdz") || typeof document === "undefined") return;
  const host = $("pm-padsat")?.closest?.(".adv-item");
  if (!host?.parentNode) return;
  const next = host.nextSibling;
  for (const [id, name] of [["pm-padgasdz", "Gas"], ["pm-padbrakedz", "Brake"]]) {
    const row = document.createElement("div");
    const label = document.createElement("label");
    const title = document.createElement("span");
    const reading = document.createElement("b");
    const input = document.createElement("input");
    const help = document.createElement("p");
    row.className = "adv-item";
    label.className = "tune-row";
    title.className = "tune-label";
    title.textContent = name.toUpperCase() + " DEAD ZONE ";
    reading.id = id + "-v";
    reading.textContent = "12%";
    Object.assign(input, { id, type: "range", min: "0", max: "30", step: "1", value: "12" });
    input.setAttribute("aria-label", "Controller " + name.toLowerCase() + " dead zone");
    help.className = "adv-help";
    help.textContent = "Ignore light trigger or pedal movement below this percentage. Lower it for finer control.";
    title.append(reading);
    label.append(title, input);
    row.append(label, help);
    host.parentNode.insertBefore(row, next);
  }
})();
wireTune("pm-padgasdz", "padGasDeadzone", 0, 30, (v) => Input.setPadPedalDeadzone("throttle", v / 100), pctLabel);
wireTune("pm-padbrakedz", "padBrakeDeadzone", 0, 30, (v) => Input.setPadPedalDeadzone("brake", v / 100), pctLabel);

function paintTriggerHapRow() {
  const item = $("pm-triggerhap-item");
  if (!item || typeof Input === "undefined") return;
  const ok = !!(Input.triggerRumbleSupported && Input.triggerRumbleSupported());
  item.hidden = !ok;
  if (!ok || typeof SettingRow === "undefined") return;
  const on = store.get("triggerHaptics", true) !== false;
  SettingRow.paint($("pm-triggerhap"), on ? "on" : "off", SettingRow.labels(["off", "on"]));
  if (!trigHapWired) {
    trigHapWired = true;
    SettingRow.wire("pm-triggerhap", {
      values: SettingRow.labels(["off", "on"]),
      read: () => (store.get("triggerHaptics", true) !== false ? "on" : "off"),
      write: (v) => {
        const want = v === "on";
        store.set("triggerHaptics", want);
        if (Input.setTriggerHaptics) Input.setTriggerHaptics(want);
        if (G.soundOn) GameAudio.uiSelect();
      },
    });
  }
}

function paintVisualShiftRow() {
  if (typeof VisualShiftCues === "undefined" || typeof SettingRow === "undefined") return;
  const row = $("pm-visualshift");
  if (!row) return;
  const on = VisualShiftCues.enabled();
  SettingRow.paint(row, on ? "on" : "off", SettingRow.labels(["off", "on"]));
  if (!visualShiftWired) {
    visualShiftWired = true;
    SettingRow.wire("pm-visualshift", {
      values: SettingRow.labels(["off", "on"]),
      read: () => (VisualShiftCues.enabled() ? "on" : "off"),
      write: (v) => {
        VisualShiftCues.setEnabled(v === "on");
        if (typeof VisualShiftCues.tick === "function") VisualShiftCues.tick();
        if (G.soundOn) GameAudio.uiSelect();
      },
    });
  }
}

// WHEEL LOCK & ABS (#3983): built at runtime, so the static shell (shellNodes ratchet) does not grow.
const wheelAnchor = typeof WheelState !== "undefined" && $("pm-linemode-jump");
if (wheelAnchor && wheelAnchor.parentNode && wheelAnchor.parentNode.parentNode && typeof document !== "undefined") {
  const WHEEL_VALUES = [["off", "OFF"], ["on", "WHEELS"], ["medium", "ABS/TC MED"], ["full", "ABS/TC FULL"]];
  const built = SettingRow.build("pm-wheelmodel", "WHEEL LOCK & ABS", WHEEL_VALUES);
  const item = document.createElement("div"), help = document.createElement("p");
  item.className = "adv-item"; help.className = "adv-help";
  help.textContent = "OFF is the classic feel. WHEELS models each axle\u2019s wheel speed, so slicks in the wet really lock or spin; dry driving feels the same. ABS/TC MED and FULL add brake and traction control: FULL keeps the wheels turning most.";
  item.append(built.row, help);
  wheelAnchor.parentNode.after(item);
  SettingRow.wire("pm-wheelmodel", { values: WHEEL_VALUES, read: WheelState.mode, write: (m) => { WheelState.setMode(m); if (G.soundOn) GameAudio.uiSelect(); } });
  SettingRow.paint(built.row, WheelState.mode(), WHEEL_VALUES);
}
// The input mode applies from boot; Controls mounts the pedal and response rows on first open.
if (typeof Input !== "undefined" && Input.setPedalSlide) Input.setPedalSlide(store.get("pedalSlide", "instant"));
wireTune("pm-tiltsimple", "tiltDeg", SLIDER_MIN, SLIDER_MAX, () => applySteerTuning());
function applySteerLevel(name) {
  const L = STEER_LEVELS[name]; if (!L) return;
  for (const k in L) store.set(k, L[k]);
  clearPreset(); applySteerTuning();
  if (G.soundOn) GameAudio.uiSelect();
}
SettingRow.wire("pm-feel", { values: FEEL_VALUES, read: () => matchSteerLevel() || "custom", write: applySteerLevel });
SettingRow.wire("pm-helplevel", { values: HELP_VALUES, read: helpBand, write: (n) => {
  if (HELP_LEVELS[n] == null) return;   // CUSTOM is display-only
  store.set("drivingHelp", HELP_LEVELS[n]); manualAssistOverride(); clearPreset(); applySteerTuning();
  if (G.soundOn) GameAudio.uiSelect();
} });
SettingRow.wire("pm-linemode", { values: LINE_VALUES, read: lineBand, write: (n) => {
  if (n === "custom" || LINE_LEVELS[n] == null) return;
  store.set("raceLine", LINE_LEVELS[n]); manualAssistOverride(); clearPreset(); applySteerTuning();
  if (G.soundOn) GameAudio.uiSelect();
} });
// ASSISTS: ADAPTIVE is injected so the shell node ceiling stays put.
(function ensureAdaptiveAssistRow() {
  const jump = $("pm-helplevel-jump");
  if (!jump || !jump.parentNode || typeof SettingRow === "undefined" || typeof document === "undefined") return;
  if ($("pm-assists")) return;
  const VALUES = [["adaptive", "ADAPTIVE"], ["manual", "MANUAL"]];
  const built = SettingRow.build("pm-assists", "ASSISTS", VALUES);
  const item = document.createElement("div"), help = document.createElement("p");
  item.className = "adv-item"; help.className = "adv-help";
  help.textContent = "ADAPTIVE starts at MEDIUM driving help and steps down after three clean laps, or back up after two incidents in a lap. MANUAL keeps the DRIVING HELP you pick.";
  item.append(built.row, help);
  jump.parentNode.after(item);
  SettingRow.wire("pm-assists", {
    values: VALUES,
    read: () => (store.get("assistsAdaptive", false) === true ? "adaptive" : "manual"),
    write: (v) => {
      const on = v === "adaptive";
      store.set("assistsAdaptive", on);
      if (on && helpBand() !== "med" && helpBand() !== "high") store.set("drivingHelp", HELP_LEVELS.med);
      applySteerTuning();
      if (G.soundOn) GameAudio.uiSelect();
    },
  });
  SettingRow.paint(built.row, store.get("assistsAdaptive", false) === true ? "adaptive" : "manual", VALUES);
})();
// vStd(v) = v * VMAX / vTop() = v / max(PACE, 0.05). Same identity, no
// game.js growth — adaptive digital rate must track the pace-5 scale the
// SPEED STEER reference is written on.
// The one home of LINEARITY and SPEED STEER is G: Input reads them live (#7400 item 4).
Input.setSteerTuneSource?.({ get expo() { return G.STEER_EXPO; }, get speedRef() { return G.STEER_SPEED_REF; } });
Input.setSpeedProvider(function () {
  const p = G.player;
  if (!p) return 0;
  return Math.abs(p.speed || 0) / Math.max(G.PACE || 1, 0.05);
});
const advDetails = $("adv-details");
advDetails.addEventListener("toggle", () => {
  $("adv-more").setAttribute("aria-expanded", advDetails.open ? "true" : "false");
  if (G.soundOn) GameAudio.uiSelect();
});
// Any granular Advanced edit refreshes the simplified controls (events bubble up).
$("advanced-inner").addEventListener("input", refreshMacros);
for (const event of ["gamepadconnected", "gamepaddisconnected", "apexcontrollerprofilechange"]) {
  window.addEventListener(event, paintPadDeadzone);
}
applySteerTuning();
return { applySteerTuning, paintPace: () => paintPace(clamp(numStore.get("pace", PACE_DEF), PACE_MIN, PACE_MAX)) };
}

let liveApply = function () {}, livePace = function () {}, _roomPace = 0;
const createAndBind = create;
function createBound(G) {
  const out = createAndBind(G);
  if (out && typeof out.applySteerTuning === "function") { liveApply = out.applySteerTuning; livePace = out.paintPace; }
  return out;
}
return { create: createBound, migrateValues, STEER_SCHEMA, defaultPace: paceFromSlider(PACE_DEF), apply() { liveApply(); },
  /** js/net/lobby.js: the room's pace takes the OVERALL SPEED slider; 0 hands it back. */
  roomPace(v) { _roomPace = v; livePace(); } };
})();
Object.freeze(SteerTuning);
