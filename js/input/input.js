/* Input: keyboard / gamepad / tilt / touch for Apex 26. Steering sources, by priority (see steer()): keyboard (held or still returning to center) > gamepad (a con… */
"use strict";

const Input = (function () {
  // Tilt mechanics ported verbatim from the driving-game (Neon Drift) build.
  let MAX_TILT = 36;          // degrees of tilt for full steering lock (higher = less sensitive)
  let DEADZONE = 2.5;         // degrees ignored around neutral — fixed small; not a player knob
  const TILT_SLEW = 8;        // fixed safety cap (steer units/s): a last guard so a hand jolt
  // 4, not 6, and the 6 was not wrong when it was written — it became wrong when
  // the ramp moved into SHAPED space (see digitalStep). At 6 raw-units/s the old
  // curve crossed 50 % of road-wheel angle at 125 ms; a LINEAR ramp at 6 crosses
  // it at 83 ms, so simply removing the lurch would have handed the player a
  // QUICKER car than before, which is the opposite of the report ("too snappy
  // and lightweight on the on-screen buttons"). 4.01/s reproduces that 125 ms
  // midpoint exactly, so the mid-corner timing a player already has in their
  // hands is preserved and only the lurch goes. Full lock now takes 250 ms
  // rather than 167 — a thumb cannot feather a hold, so the weight has to come
  // from the rate.
  let KEY_RAMP_IN = 4;        // steer units/s toward full lock (ROAD-WHEEL units)
  let KEY_RAMP_OUT = 8;       // legacy return for digital steering and canvas drag
  let digitalRampOut = null;  // null follows Steer Rate at the original 2:1 ratio
  let adaptiveMix = 0;
  // THE STEERING TUNABLES THIS FILE READS have one home: G.STEER_EXPO and
  // G.STEER_SPEED_REF, read through the source steer-tuning wires once
  // (setSteerTuneSource, the setSpeedProvider pattern). This local pair is the
  // source until then, and in VM tests: LINEARITY 5 and SPEED STEER 5 (they ship at 6 and 7).
  let steerTune = { expo: 2.3889, speedRef: 41.7 };
  let pinExpo = null, pinRef = null;   // harness pins, read first
  function steerSpeedRef() { const r = pinRef ?? steerTune.speedRef; return r > 1 ? r : 41.7; }
  function steerExpo() { const e = pinExpo ?? steerTune.expo; return Number.isFinite(e) && e > 0.05 ? e : 2.3889; }
  let speedStdOverride = null;
  let speedProvider = null;

  const heldKeys = new Set();
  let keyLeft = false;
  let keyRight = false;
  let keyBrake = false;
  let keyThrottle = false;
  let keySteerVal = 0;        // ramped -1..1
  let keySteerT = 0;          // last ramp timestamp, ms (0 = unset)
  let lastHeldSteer = 0;

  // One entry per BOOST edge (cap 8): the resume hold drains one per consumeBoostToggle(), so two taps stay two toggles (#8163).
  const boostTogglePending = [];
  const pushBoostToggle = () => { if (boostTogglePending.length < 8) boostTogglePending.push(1); };
  // Boolean edges shared by key, pad, remote and tap. camera is the cycle; cameraMenu is the hold.
  const edgeLatch = {
    overtake: false, aero: false,
    camera: false, cameraMenu: false, recover: false, radio: false, mirror: false,
  };
  // Gear taps in press order (cap 8): each tap is one gear, taken when the shift lock is clear (#14965 R4).
  const shiftPending = [];
  const clearShifts = () => { shiftPending.length = 0; };
  const fireEdge = (id) => {
    if (id !== "shiftUp" && id !== "shiftDown") edgeLatch[id] = true;
    else if (shiftPending.length < 8) shiftPending.push(id);
  };
  const fire = (id) => () => fireEdge(id);
  // Codes pressed since the last sample(), in press order: a press and release between two steps still drives one (#14965 R5).
  const keyTaps = new Set();
  const takeShift = (id) => shiftPending[0] === id && !!shiftPending.shift();
  const takeEdge = (id) => { const v = edgeLatch[id]; edgeLatch[id] = false; return v; };
  const clearEdge = (ids) => { for (let i = 0; i < ids.length; i++) edgeLatch[ids[i]] = false; };
  const DRIVE_EDGE_IDS = ["overtake", "aero", "recover", "mirror"];
  const VIEW_EDGE_IDS = ["camera", "cameraMenu", "radio"];   // clearEdges() runs every warming/paused frame: no per-call array
  const KEY_EDGE = { overtake: 1, aero: 1, shiftUp: 1, shiftDown: 1, camera: 1, recover: 1, radio: 1, mirror: 1 };
  const PAD_EDGE_IDS = ["boost", "overtake", "aero", "shiftUp", "shiftDown", "recover", "radio", "mirror"];
  // The contact whose press armed the GAS latch, until it lifts: a cancel before then undoes the latch (#8168).
  let latchArmPid = null;
  function undoLatchArm() { latchArmPid = null; if (throttleLatched) { throttleLatched = false; btnThrottle = false; paintLatch(); } }
  // HOLD CAM OPENS THE FULL PICKER (#6271): a pad's camera press cycles on RELEASE;
  // held CAM_MENU_HOLD_MS (mode-switch.js HOLD_MS's twin) it opens the grid instead.
  const CAM_MENU_HOLD_MS = 340;
  let padCamDownAt = -1, padCamIndex = -1;
  const camPickerOpen = () => typeof CamPicker !== "undefined" && CamPicker.visible();
  // Menus that are no UiLayers layer: the camera picker, and a LEARN drill's briefing, result card (#14759) or decision panel (#14838).
  const popupOpen = () => camPickerOpen() || !!padMenu.card();
  let keyLookBack = false;      // HELD or TOGGLE (apex26.holdMode): look-back mirror
  let padLookBack = false;
  let holdMode = InputBindings.holdModeDefaults();
  const TV = InputBindings.tv;   // Fire TV profile (#10261): remote codes, Back, GAS latch; docs/notes/FIRE-TV.md
  let keyThrottleToggle = false, keyLookBackToggle = false;
  let padThrottleToggle = false, padLookBackToggle = false, padThrottleAxisHigh = false;
  let _menuWasOpen = false, _wasInRace = false;
  const throttleIsToggle = () => holdMode.throttle === "toggle";
  // CAMERA FEEL's LOOK BACK LATCH is the one toggle while it is on: it counts presses, so give it the plain hold (#15798).
  const lookBackIsToggle = () => holdMode.lookBack === "toggle" && !(typeof CamFeel !== "undefined" && CamFeel.lookBackLatch());
  // Keyboard / pad TOGGLE state only — never the on-screen pedal latch (touch).
  function clearDriveToggles() {
    keyThrottleToggle = keyLookBackToggle = false;
    padThrottleToggle = padLookBackToggle = false;
    syncHeldKeys();
  }
  // FREE-LOOK axes (js/camera/feel.js): right stick + RMB-drag mouse deltas.
  // Stick is latched each poll; mouse deltas accumulate until consumeLookMouse().
  let lookStickX = 0, lookStickY = 0;
  let lookMouseDx = 0, lookMouseDy = 0;
  function lookMouseOff() { lookMouseDown = false; lookMouseDx = lookMouseDy = 0; }
  let lookMouseDown = false;
  const LOOK_STICK_DEAD = 0.18;

  // gamepad (W3C Gamepad API, "standard" mapping). Polled once per display
  // frame from poll(). Works on desktop browsers and iOS 14.5+ Safari with a
  // paired PS5 / Xbox / MFi controller — no secure-context or permission gate,
  // so it runs anywhere the game is served (GitHub Pages included).
  let padConnected = false;
  // Recovery re-probe timing (elapsed ms, not display frames). A missing
  // getGamepads() snapshot used to wait 60 polls (~1 s at 60 Hz, ~4 s at 15 Hz).
  // Brief absences poll every frame for PAD_PROBE_FAST_MS, then slow to ~1 s.
  const PAD_PROBE_FAST_MS = 250;
  const PAD_PROBE_SLOW_MS = 1000;
  let _padLostAt = 0;       // nowMs() when padConnected last went false; 0 = connected
  let _padNextProbeMs = 0;  // earliest nowMs() for the next disconnected re-probe
  let padPollWarned = false;
  let padMapWarned = false;
  let padSteer = 0;            // -1..1 from left stick / d-pad
  let padSteerAnalog = false;  // is padSteer a stick DEFLECTION (curve/speed-scale it) or the ramped d-pad?
  // THROTTLE LATCH (tap on, tap off). XAG 107's Duration guidance names our exact
  // case — holding accelerate for a whole race is a fatigue barrier — and lists
  // toggles as the fix, between HOLD and full AUTO. `throttleLatch` is the mode,
  // `throttleLatched` the state it keeps.
  let throttleLatch = false, throttleLatched = false;
  // PEDAL SLIDE (#5996): "instant" | "ease", read by hold-buttons.js slideEase.
  let pedalSlide = "instant";
  let padThrottle = false;
  let padBrake = false;
  let padThrottleVal = 0;
  let padBrakeVal = 0;
  let padPrevButtons = [];     // previous frame's pressed state, for rising edges — the ACTIVE pad's
  let padPrevKey = null;       // padKey of the pad padPrevButtons belongs to
  let padSnapshotLost = false; // recovery must observe held buttons before accepting new edges
  let padDpadTarget = 0;
  let padDpadVal = 0;          // ramped d-pad steer, -1..1 (see padDpadSteer)
  let padDpadT = 0;            // last d-pad ramp timestamp, ms
  let padDpadSeq = 0, padDpadLeftSeq = 0, padDpadRightSeq = 0;
  let padDpadLeftHeld = false, padDpadRightHeld = false;
  /* THE DRIVING DEAD ZONE IS A PLAYER KNOB WITH A SMALL DEFAULT, and the two
     halves of that sentence are both corrections.
     It was a fixed 0.14, which is between 3x and 7x what racing games ship:
     F1's own calibration defaults every axis to 0, ACC recommends 2-4 %, Forza
     5, and Rocket League's 0.30 default is the one its own players call a bad
     default. XInput's suggested 0.2395 is the outlier nobody uses for driving.
     Fourteen per cent of stick travel is exactly the small-correction band an
     F1 car lives in, and we were discarding it before the physics ever saw it.
     The other half: a fixed dead zone is the WRONG SHAPE of answer to stick
     drift. Nearly every pad shipped in the last decade uses a resistive
     potentiometer whose wiper grooves its track (Nintendo confirmed Switch 2
     Joy-Cons are still not Hall effect), so drift is wear, not a defect class
     — and one large constant punishes good hardware to accommodate worn
     hardware. The shape that works is a SMALL dead zone, a rest-offset
     captured per pad (calibratePad), and a SATURATION so a stick that can no
     longer reach 1.0 can still reach full lock. */
  const PAD_DZ_DEFAULT = 0.05;
  let padDeadzone = null;   // unset uses the current device's default
  let padSaturation = 0;       // outer: deflection treated as full lock
  let padRestOffset = 0;       // the DRIVING pad's captured resting position (drift compensation)
  // Rest offsets are PER DEVICE (pad id): one pad's drift must not pull another.
  // padRestLegacy is the pre-per-pad scalar, handed to the first pad that drives.
  const padRestMap = new Map();
  let padRestLegacy = null;
  let padIsWheel = false;      // the driving pad is a set-up wheel (non-standard mapping, saved axis map)
  const touches = new Map();
  let touchSeq = 0;
  let touchSteer = 0;      // the winning touch's drag, -1..1
  let activeTouch = null;  // winning steering contact; null while ramping back home
  let touchSteerVal = 0;   // what steer() emits: touchSteer while held, ramped on release
  let touchSteerT = 0;     // last ramp timestamp, ms

  // on-screen buttons (multi-pointer safe via per-button pointer sets)
  let btnThrottle = false;
  let btnBrake = false;
  let btnThrottleVal = 0;
  let btnBrakeVal = 0;
  let btnSteerLeft = false;
  let btnSteerRight = false;
  let leftCommand = 0, rightCommand = 0;  // Effective touch travel before the common steering ramp.
  let leftSpeedMix, rightSpeedMix; // Unset follows the global Adaptive Buttons setting.
  let btnSteerLeftVal = 0; // 0..1 analog travel (adaptive buttons; tap = 1)
  let btnSteerRightVal = 0;
  let btnSteerVal = 0;     // ramped -1..1 (the arrows are a keyboard with fat keys)
  let btnSteerT = 0;       // last ramp timestamp, ms
  // Press order for on-screen arrows — same last-press-wins contract as
  // keyboardSteer (a left→right thumb roll-over must not cancel to centre).
  let btnSteerSeq = 0, btnSteerLeftSeq = 0, btnSteerRightSeq = 0;

  let tiltRaw = 0;            // latest remapped tilt, degrees (raw, like Neon Drift)
  let tiltZero = 0;           // calibrated neutral
  let tiltSeen = false, tiltRemote = false; // seen data and ownership of the shared tilt sample
  let gyroAttached = false;
  let gyroRequestGeneration = 0;
  let gyroDenied = false;
  // HARD refusal only: the sensor API is absent, or requestPermission()
  // RESOLVED to something other than "granted" (the player said no in the
  // iOS sheet). `gyroDenied` also latches on the TRANSIENT path — the promise
  // REJECTING because the call had no user activation, which is what a
  // gamepad A press synthesised as .click() on RACE! produces — and iOS gives
  // both the same shape from the outside. game.js enableTilt() auto-switches
  // (and persists steerMode="buttons") only on THIS flag, so a refusal that was
  // never the player's persists nothing; the label's "(NO GYRO)" stays on
  // `gyroDenied`, which keeps its meaning for every existing reader.
  let gyroHardDenied = false;
  // single source of truth for how the player steers: "tilt" | "buttons" | "touch"
  // BUTTONS, not tilt, so this module's pre-boot value matches the shipped
  // default (js/game.js reads store "steerMode" defaulting to "buttons" and
  // pushes it here at boot). They disagreed, harmlessly — game.js always wins
  // before a player sees anything — but the disagreement made the file read as
  // though we default to a motion control, which WCAG 2.2 SC 2.5.4 would fail:
  // motion-operated functionality must also be operable by UI components. We
  // pass, and now the code says so without needing game.js to prove it.
  let steerMode = "buttons";
  let tiltSmoothed = 0;       // One-Euro-filtered tilt angle (deg)
  let lastOrientMs = 0;
  const LOCAL_TILT_STALE_MS = 1000; // live sensors normally deliver many samples per second
  let OE_MIN_CUTOFF = 1.2;    // Hz — THE smoothing knob (set by the SMOOTHING slider)
  let OE_BETA = 0.10;
  const OE_DCUTOFF = 1.0;     // Hz, cutoff for the derivative estimate
  let oePrev = 0, oeDPrev = 0, oeInit = false;
  let tiltSteerVal = 0;       // last steer command emitted (-1..1)
  let tiltSteerT = 0;         // timestamp of the last tiltSteering() call (ms)
  /* PHONE AS CONTROLLER (js/input/phone-pad.js). A paired phone streams its
     roll in degrees plus its pedals; the roll enters the SAME One-Euro filter,
     dead zone, MAX_TILT map and slew as the local sensor (remoteSample writes
     tiltRaw/tiltSmoothed exactly as onOrient does), so every TILT slider and
     RECALIBRATE act on the phone too. Freshness, not a mode: the source is
     live while samples keep arriving and simply falls out of steer() when
     they stop, so the keyboard or a pad still work with a phone paired. Edges
     (shift, overtake, …) come on the RELIABLE channel via remoteEvent; the
     held look-back bit rides the sample. */
  const REMOTE_STALE_MS = 700;   // the phone heartbeats every 100 ms; six misses = gone
  const REMOTE_PEDAL_ON = 0.1;   // raw remote travel below this is a resting thumb
  const REMOTE_HELD = Object.freeze({ lookBack: 1 });
  let remoteOwner = null;
  let remoteMs = 0;              // nowMs() of the last sample; 0 = never
  let remCamera = null;
  let remThr = 0, remBrk = 0;    // 0..1 pedal travel from the phone
  let remPedalDz = REMOTE_PEDAL_ON;  // Legacy phone/XR samples are raw travel.
  let remHeld = 0;               // REMOTE_HELD bits
  let remoteDriveReady = false;
  let remoteOwnsDrive = false;   // retained through neutral samples from the driving remote
  let remoteDriveGen = 0;        // bumped at each Resume: a link fences its in-flight samples on it (#6330)
  let remRoll = false;           // the last sample carried a roll: a phone with no sensor sends null
  let remStick = false, remSteer = 0;   // the last sample carried a STICK command (XR): -1..1, no tilt pipeline
  let remSeq = null;             // the last roll sample's seq (burst dt, below)
  // PhonePad sends at most every MIN_SAMPLE_GAP_MS (15 ms, js/input/phone-pad-page.js):
  // the least sender time a seq step can stand for.
  const REMOTE_SAMPLE_GAP_S = 0.015;
  let remoteHaptics = null;      // (ms) => void, forwards vibrate() to the phone

  let onPauseCb = null, replayPad = null;   // replayPad: a running WATCH replay's onPad (js/race/real-replay.js)
  /** @type {(() => void) | null} */
  let onPadLostCb = null;      // fired when the driving controller is lost and no other driver owns the car
  // Drive ownership survives a missing Gamepad API snapshot. The selected
  // pad and its button history can also belong to an idle or menu-only pad.
  let drivingPadKey = null;
  let drivingPadLostAt = null;
  let onPhoneTiltChange = null;

  // SIM TIME vs WALL TIME. The steering RAMPS (keyboard, and the tilt slew) are
  // control-loop stages: they belong to the same clock the car is integrated on,
  // not to the wall. Normally those are the same clock and this is 1.
  //
  // HIT-STOP is where they come apart. After a hard crash js/game.js runs the
  // simulation at 0.15x for a few frames so the impact reads, but the ramps were
  // still advancing on `performance.now()` — so for the length of the effect the
  // wheel travelled ~6.7x further per simulated second than it does at any other
  // moment, and the car came out of a crash with a steering command the driver
  // never had time to give. The game loop reports its scale here each frame and
  // the ramps run on the same time base the physics does.
  //
  // Deliberately NOT applied to the One-Euro filter in onOrient(): that is a
  // SENSOR filter running at the deviceorientation rate, and it must keep
  // tracking the real hand at real speed however slowly the world is moving.
  let timeScale = 1;
  function setTimeScale(s) {
    timeScale = (Number.isFinite(s) && s > 0) ? Math.min(s, 1) : 1;
  }

  function nowMs() {
    return (typeof performance !== "undefined" && performance.now)
      ? performance.now() : Date.now();
  }

  const clamp = M4.clamp;                     // shared scalar helper (js/core/mat4.js)

  // One-Euro filter: smoothing factor for a given cutoff frequency and timestep.
  function oeAlpha(cutoff, dt) {
    const r = 2 * Math.PI * cutoff * dt;
    return r / (r + 1);
  }
  // One pure step (dt > 0): writes the filtered value (x) and rate (d) into `out`, so the
  // tilt filter and the drag filter share it without allocating per sample.
  function oneEuroStep(prev, dPrev, x, dt, minCutoff, out) {
    const dx = (x - prev) / dt;                         // raw rate of change
    const d = dPrev + oeAlpha(OE_DCUTOFF, dt) * (dx - dPrev);
    out.x = prev + oeAlpha(minCutoff + OE_BETA * Math.abs(d), dt) * (x - prev);
    out.d = d;
    return out;
  }
  const oeOut = { x: 0, d: 0 };
  function oneEuro(x, dt) {
    if (!oeInit) { oePrev = x; oeDPrev = 0; oeInit = true; return x; }
    if (dt <= 0) return oePrev;
    oneEuroStep(oePrev, oeDPrev, x, dt, OE_MIN_CUTOFF, oeOut);
    oePrev = oeOut.x; oeDPrev = oeOut.d;
    return oePrev;
  }

  function onOrient(e) {
    // The roll math is TiltRoll.rollDeg (js/input/tilt-roll.js): the same
    // function the PHONE AS CONTROLLER page runs on the phone, so a remote
    // sample and a local reading agree by construction.
    const roll = TiltRoll.rollDeg(e.beta, e.gamma, TiltRoll.screenAngle());
    // A non-finite roll (Infinity angles from a broken sensor) would seed the One-Euro
    // state with NaN and every later reading would stay NaN: drop it like a no-sensor event.
    if (roll === null || !Number.isFinite(roll) || remoteSteers()) return; // a live phone owns the shared tilt pipeline
    localTiltFresh(); // a stalled stream restarts its filter on this reading
    tiltRaw = roll;
    const n = nowMs();
    // Floored: a same-tick pair gave odt 0 and oneEuro() dropped the newer roll.
    const odt = lastOrientMs ? Math.max(0.001, Math.min(0.1, (n - lastOrientMs) / 1000)) : 0.016;
    lastOrientMs = n;
    tiltSmoothed = oneEuro(tiltRaw, odt);
    tiltSeen = true; tiltRemote = false;
    if (calibPending) calibrate();
  }

  function attachGyro() {
    if (gyroAttached) return;
    gyroAttached = true;
    window.addEventListener("deviceorientation", onOrient);
  }
  // Leaving tilt stops the sensor stream (and the One-Euro filter) rather than
  // running it all session; attach is idempotent, so re-entering tilt costs nothing.
  function detachGyro() {
    if (!gyroAttached) return;
    gyroAttached = false;
    window.removeEventListener("deviceorientation", onOrient);
    tiltSeen = false;
    if (!tiltRemote) { oeInit = false; lastOrientMs = 0; }   // the next stint filters from its own first reading
  }

  // Must be called from a user gesture (iOS permission prompt).
  // Resolves true if tilt data can be expected.
  function requestGyro() {
    const generation = ++gyroRequestGeneration;
    if (typeof DeviceOrientationEvent === "undefined") {
      gyroDenied = gyroHardDenied = true;   // no sensor API at all: as final as a "denied"
      return Promise.resolve(false);
    }
    if (typeof DeviceOrientationEvent.requestPermission === "function") {
      try {
        return DeviceOrientationEvent.requestPermission()
          .then(res => {
            if (generation !== gyroRequestGeneration) return false;
            if (res === "granted") {
              // A grant clears an earlier refusal. The flag latched true on ANY
              // rejection — including the transient kind (a request outside a
              // user gesture, e.g. a gamepad A press synthesised as .click())
              // — and never came back, so a later prompt the player accepted
              // still labelled STEER "(NO GYRO)" while tilt was driving.
              gyroDenied = gyroHardDenied = false;
              attachGyro();
              return true;
            }
            gyroDenied = gyroHardDenied = true;   // resolved "denied": the player's answer
            return false;
          })
          .catch(() => {
            if (generation !== gyroRequestGeneration) return false;
            gyroDenied = true;   // rejected: no user activation, ask again from a real tap
            return false;
          });
      } catch (err) {
        gyroDenied = true;
        return Promise.resolve(false);
      }
    }
    attachGyro();
    return Promise.resolve(true);
  }

  /* A ZERO NEEDS A FRESH READING. detachGyro keeps tiltRaw, so switching back
     to TILT mid-session (enableTilt calibrates the moment requestGyro
     resolves, before any new deviceorientation) zeroed on the lean the player
     held when they LEFT tilt, and the car steered off-centre until RECALIBRATE
     or the next lamp 1. While the local sensor is attached but has not read
     yet, the calibration is taken on the first reading that arrives instead.
     (A phone controller's roll and a detached sensor keep the immediate zero.)
     A phone roll that no longer steers (older than REMOTE_STALE_MS, or a roll-less
     phone) is no reading either: localTiltFresh() never expires a remote sample, so a half-open link (no remoteLost yet) zeroed
     on the phone's last lean and the next local reading steered off-centre (#12629). */
  let calibPending = false;
  function calibrate() {
    if (gyroAttached && (tiltRemote || !localTiltFresh()) && !remoteSteers()) { calibPending = true; return; }
    calibPending = false;
    tiltZero = tiltRaw;
    oePrev = tiltRaw; oeDPrev = 0; oeInit = true;
    tiltSmoothed = tiltRaw;
    tiltSteerVal = 0;
    tiltSteerT = 0;
  }

  function tiltActive() {
    return steerMode === "tilt" && localTiltFresh() && (!tiltRemote || (remoteDriveReady && remoteSteers()));
  }
  function localTiltFresh() {
    if (tiltSeen && !tiltRemote && nowMs() - lastOrientMs >= LOCAL_TILT_STALE_MS) {
      tiltSeen = false;
      tiltFilterClear();
    }
    return tiltSeen;
  }

  function remoteActive() {
    return remoteMs > 0 && (nowMs() - remoteMs) < REMOTE_STALE_MS;
  }
  // STEERS, not merely active: a phone with no motion sensor (a tablet with
  // none, a permission refused) is pedals and buttons only, and must not sit
  // in steer() ahead of the on-screen arrows or a drag on the glass.
  function remoteSteers() { return remoteActive() && (remRoll || remStick); }
  // Settings follow the paired phone's steering mode across brief sample gaps.
  function phoneTiltAvailable() { return remoteOwner === "phone" && remRoll; }
  function phoneTouchSteerAvailable() { return remoteOwner === "phone" && remStick; }   // STICK CURVE shapes it
  // One sample from the phone: {roll (deg, may be null), thr, brk, held}.
  // Remote driving follows the physical pad's ownership: title/navigation,
  // settings and capture tools own the controls. Menu edges remain available.
  function remoteDrivingBlocked() {
    // An open camera picker is a menu for the pad and the phone: they steer its focus, not the car.
    return axisCaptureHeld() || !!padCaptureCb || !!window.UiLayers?.navOpen() || popupOpen();
  }
  function photoLayerOpen() {
    const id = window.UiLayers?.top()?.id;
    return id === "photo-studio" || id === "photo-controls" || id === "freecam";
  }
  function remoteControlContext() {
    if (document.body?.classList?.contains?.("photo-mode") && photoLayerOpen()) return "camera";
    const c = window.RaceCeremony?.get();
    return remoteDrivingBlocked() || !(window.UiLayers?.inRace?.() || c?.playerDrives()) ? "menu" : "drive";
  }
  function remoteCamera() {
    if (remCamera && (!remoteActive() || remoteControlContext() !== "camera")) remCamera = null;
    return remCamera;
  }
  function remoteSample(s) {
    if (!s) return false;
    const hadPhoneTilt = phoneTiltAvailable(), hadPhoneTouch = phoneTouchSteerAvailable();
    const owner = typeof s.source === "string" ? s.source.slice(0, 32) : "remote";
    if (owner !== remoteOwner) { remSeq = null; remoteOwnsDrive = false; }
    remoteOwner = owner;
    const n = nowMs();
    remCamera = owner === "phone" && s.camera && remoteControlContext() === "camera" ? s.camera : null;
    // A STICK (an XR thumbstick, js/xr/xr-input.js) is an analog steer
    // command, not a lean: it used to be dressed up as a roll (steerToTilt) and
    // ride the phone's One-Euro filter, tilt dead zone and 8/s slew, and lamp 1's
    // calibrate() captured whatever deflection was held as the race's zero.
    remStick = Number.isFinite(s.steer);
    remRoll = !remStick && Number.isFinite(s.roll);
    // FENCED: a drive sample the phone sent before it saw the drive surface
    // return (PhonePad.link's Resume fence). The link stays live; nothing it
    // carries drives, and the tilt filter starts fresh from the next sample.
    // It still says what the phone has: Pause's tilt rows and CALIBRATE keep it.
    if (s.driveFenced && !s.camera) clearRemoteControls(true, s);
    else {
      remSteer = remStick ? clamp(s.steer, -1, 1) : 0;
      if (remStick && tiltRemote) tiltFilterClear();   // else the next roll sample slews from the old lean
      if (remRoll) {
        tiltRaw = s.roll;
        let odt = lastOrientMs ? Math.min(0.1, (n - lastOrientMs) / 1000) : 0.016;
        // A BURST IS NOT A DUPLICATE. odt is HOST arrival time, so two samples
        // the network delivered in the same millisecond (Wi-Fi power save does
        // this routinely) gave odt 0 and oneEuro() dropped the newer roll. The
        // seq gap says how much SENDER time at least passed between them.
        const seqOk = Number.isInteger(s.seq);
        if (seqOk && remSeq != null) {
          const gap = s.seq - remSeq;
          if (gap >= 1 && gap < 30) odt = Math.max(odt, Math.min(0.1, gap * REMOTE_SAMPLE_GAP_S));
        }
        remSeq = seqOk ? s.seq : null;
        lastOrientMs = n;
        tiltSmoothed = oneEuro(tiltRaw, odt);
        tiltSeen = tiltRemote = true;
      }
      remPedalDz = owner === "phone" && s.calibratedPedals === true ? 0 : REMOTE_PEDAL_ON;
      remThr = clamp(+s.thr || 0, 0, 1);
      remBrk = clamp(+s.brk || 0, 0, 1);
      remHeld = s.held | 0;
      remoteDriveReady = !remoteDrivingBlocked();
    }
    remoteMs = n;
    if (hadPhoneTilt !== phoneTiltAvailable() || hadPhoneTouch !== phoneTouchSteerAvailable()) onPhoneTiltChange?.();
    if (remoteDriveReady && (remoteDriveEngaged() || remHeld)) {
      if (remoteDriveEngaged() && !localDriveEngaged()) remoteOwnsDrive = true;
      // Dock ownership: pedals clear a driving pad; a phone stick does not
      // while the pad stick is deflected.
      if (drivingPadKey !== null && remoteDriveEngaged(padSteerActive())) drivingPadKey = null;
      noteInputSource(owner === "phone" || !remStick ? "phone" : "controller");
    }
    return true;
  }
  // A button EDGE from the phone; the names are the pad's own action names.
  const REMOTE_EDGES = {
    shiftUp: fire("shiftUp"),
    shiftDown: fire("shiftDown"),
    overtake: fire("overtake"),
    boost: pushBoostToggle,
    aero: fire("aero"),
    camera: fire("camera"),
    cameraMenu: fire("cameraMenu"),   // the phone's long-pressed CAM (#6271)
    recover: fire("recover"),
    radio: fire("radio"),
    mirror: fire("mirror"),
    calib: () => { calibrate(); },
    pause: () => { const c = window.RaceCeremony?.get(); if (c?.playerDrives()) c.skip(); else if (onPauseCb) onPauseCb(); },
    // THE PHONE AS A MENU PAD. Its wheel shows arrows, SELECT and BACK while
    // the game is not racing (or is paused), and each press lands on the SAME
    // seam the gamepad's d-pad, A and B use while a menu is open: padNavKey /
    // padActivate / padEscape — synthetic keys at the focused control, one
    // mover, never a second focus model. A direction with nothing focused
    // yet seeds focus, exactly as the pad's first press does.
    navUp: () => padMenu.remoteNav("up"), navDown: () => padMenu.remoteNav("down"),
    navLeft: () => padMenu.remoteNav("left"), navRight: () => padMenu.remoteNav("right"),
    // A PHONE may not press RESET / DELETE / IMPORT (InputPadMenu.isDestructive):
    // those take a tap on this screen. The XR controllers (origin "xr") are the local player.
    navSelect: (o) => padMenu.activate((o || remoteOwner) !== "xr" && remoteGuard),
    navBack: () => { padMenu.escape(); },
  };
  function remoteGuard(el) {
    if (!InputPadMenu.isDestructive(el)) return false;
    Log.info("input", "phone SELECT refused on a destructive control: tap it on this screen");
    return true;
  }
  function remoteEvent(kind, o) {
    const fn = REMOTE_EDGES[kind];
    if (!fn) return false;
    const menuEdge = kind === "pause" || kind.startsWith("nav");
    if (!menuEdge && remoteDrivingBlocked()) return false;
    if (!menuEdge) noteInputSource(remoteOwner === "phone" || !remStick ? "phone" : "controller");
    return fn(o) !== false;
  }
  // Forget the current remote command without tearing down the paired transport.
  // reset() uses this on blur/visibility loss; the next fresh sample can take
  // control again, while a real link loss additionally clears remoteOwner below.
  function clearRemoteControls(clearSequence, k) {
    remoteDriveReady = false;
    const hadPhoneSteer = phoneTiltAvailable() || phoneTouchSteerAvailable();
    remoteMs = 0; remThr = remBrk = 0; remHeld = 0; remSteer = 0;
    if (!k) remRoll = remStick = false;   // k: a fenced sample, whose roll/stick remoteSample kept
    remCamera = null;
    if (clearSequence) remSeq = null;
    if (tiltRemote || !gyroAttached) { tiltSeen = remRoll; if (remRoll) { tiltRaw = k.roll; tiltRemote = true; } }   // a local gyro keeps its tilt
    if (tiltRemote) tiltFilterClear();
    if (hadPhoneSteer && !k) onPhoneTiltChange?.();
  }
  // Resume requires a new driving sample. Keep the live link and its sensor
  // capability available to the menu, but start the steering filter fresh.
  function invalidateRemoteDrive() {
    remoteDriveReady = false;
    remoteDriveGen++;
    if (tiltRemote) tiltFilterClear();
  }
  // The link dropped: pedals off at once, and a phone-fed tilt reading must not
  // keep steering a device whose own sensor is not attached.
  function remoteLost(source) {
    if (source != null && source !== remoteOwner) return false;
    clearRemoteControls(true);
    remoteOwner = null;
  }
  function setRemoteHaptics(fn) {
    const had = !!remoteHaptics;
    remoteHaptics = typeof fn === "function" ? fn : null;
    if (had !== !!remoteHaptics) window.dispatchEvent?.(new Event("apexhapticschange"));
  }

  // Drive the FULL tilt pipeline with an explicit timestep instead of wall-clock:
  // feed a raw tilt angle (deg) and dt (s), get back the steer command (-1..1)
  // after the real One-Euro filter, dead zone, MAX_TILT map and slew limiter. Lets
  // a headless harness "play via tilt" and measure how tilt settings actually drive.
  // (The live game still uses the wall-clock onOrient/tiltSteering path untouched.)
  function simTilt(rawDeg, dt) {
    const step = dt > 0 ? dt : 0.016;
    tiltSeen = true; tiltRemote = false;
    lastOrientMs = nowMs();
    tiltRaw = rawDeg;
    tiltSmoothed = oneEuro(rawDeg, step);
    // Same map and same slew the live path uses — deliberately WITHOUT
    // timeScale, because the caller supplies dt and a reproducible run must not
    // depend on whether the game happens to be in hit-stop.
    return tiltSlew(tiltTarget(), step);
  }
  // Reset the tilt filter/slew/zero state so a fresh emulation run starts clean.
  function simTiltReset() {
    oeInit = false; oePrev = 0; oeDPrev = 0; calibPending = false;
    tiltSmoothed = 0; tiltSteerVal = 0; tiltZero = 0; tiltRaw = 0;
  }
  function steerToTilt(cmd) {
    if (Math.abs(cmd) < 1e-4) return 0;
    return clamp(cmd, -1, 1) * (MAX_TILT - DEADZONE) + Math.sign(cmd) * DEADZONE;
  }

  // THE TILT MAP AND THE SLEW, factored out so the live path and the
  // deterministic harness cannot disagree about them.
  //
  // The only difference between the two callers is the one that is supposed
  // to differ: where dt comes from. The harness (simTilt) is handed an explicit
  // dt and takes no hit-stop `timeScale` — hit-stop is a live-loop idea, and
  // autopilot's tilt lap relies on the harness being reproducible.

  function tiltTarget() {
    let d = tiltSmoothed - tiltZero;
    if (Math.abs(d) < DEADZONE) return 0;
    d -= Math.sign(d) * DEADZONE;
    return clamp(d / (MAX_TILT - DEADZONE), -1, 1);
  }

  function tiltSlew(target, dt) {
    const releasing = Math.abs(target) < Math.abs(tiltSteerVal);
    tiltSteerVal = moveToward(tiltSteerVal, target, (releasing ? 1.6 : 1.0) * TILT_SLEW * dt);
    return tiltSteerVal;
  }

  /* RAMPS ADVANCE PER PHYSICS STEP. game.js calls sample(stepDt) once per
     fixed substep and that calls Input.steer(stepDt) once; every ramp below took its dt from the wall clock at call
     time instead, so in a frame with two substeps the first got the whole
     frame's ramp and the second ~0 ms, and a 0-substep frame deferred it —
     the input timeline was quantised to RENDER frames, and "handling
     identical at 30 / 120 fps" did not hold for keys, on-screen arrows, tilt
     or a drag. With a step dt the ramp spends exactly the sim time that step
     covers; hit-stop is already in it (fewer steps), so no timeScale. A call
     without one (a probe, a test) keeps the wall-clock behaviour. */
  let rampDt = null;
  function rampDtSince(lastT, t) {
    if (rampDt != null) return rampDt;
    // timeScale belongs to the LIVE path only — see its declaration.
    return (lastT ? Math.min(0.1, (t - lastT) / 1000) : 0) * timeScale;
  }
  function tiltSteering() {
    const t = nowMs();
    const dt = rampDtSince(tiltSteerT, t);
    tiltSteerT = t;
    return tiltSlew(tiltTarget(), dt);
  }

  function moveToward(v, target, step) {
    return v + clamp(target - v, -step, step);
  }

  function currentSpeedStd() {
    if (speedStdOverride != null) return speedStdOverride;
    if (typeof speedProvider === "function") {
      const v = speedProvider();
      if (Number.isFinite(v)) return Math.max(0, v);
    }
    return 0;
  }
  /* One ramp step for a DIGITAL source (arrows, on-screen buttons).
   *
   * UNWINDING IS NOT THE SAME ACT AS BUILDING LOCK. A single
   * `moveToward(val, target, (target !== 0 ? rateIn : RAMP_OUT))` uses the
   * BUILD rate for any non-zero target, so pressing the OPPOSITE arrow crosses
   * centre at the build rate. Measured at 41.7 m/s with ADAPTIVE BUTTONS on
   * (rateIn 3/s vs RAMP_OUT 8/s): full lock to centre took 0.33 s pressing the
   * other way and 0.125 s simply letting go — release, wait, press should never
   * be the fastest way through a chicane.
   *
   * Unwind at the release rate, build at the build rate, switch at centre. A
   * frame at 60 Hz can contain both halves, so the leftover time is spent at
   * the build rate rather than thrown away — otherwise the step quietly caps a
   * direction change at one rate per frame.
   */
  function digitalStep(val, target, dt, speedMix) {
    // Work in shaped (road-wheel) space, return raw so game.js's expo undoes it.
    const v = toShaped(val), t = target;   // target is -1 / 0 / +1; shaping is identity there
    const returnRate = digitalRampOut ?? KEY_RAMP_OUT;
    if (t === 0) return fromShaped(moveToward(v, 0, returnRate * dt));
    if (v * t < 0) {
      const toCentre = Math.abs(v);
      const unwind = returnRate * dt;
      if (unwind < toCentre) return fromShaped(moveToward(v, 0, unwind));
      const spare = (unwind - toCentre) / returnRate;   // seconds still unspent
      return fromShaped(moveToward(0, t, digitalRateIn(speedMix) * spare));
    }
    // Easing a held arrow back to partial lock keeps the existing global return rate.
    const buildMix = Math.abs(t) >= Math.abs(v) ? speedMix : undefined;
    return fromShaped(moveToward(v, t, digitalRateIn(buildMix) * dt));
  }

  function digitalRateIn(mix = adaptiveMix) {
    if (mix <= 0) return KEY_RAMP_IN;
    const ref = steerSpeedRef();
    const full = KEY_RAMP_IN / (1 + currentSpeedStd() / ref);
    return KEY_RAMP_IN + (full - KEY_RAMP_IN) * mix;
  }

  function keyboardSteer() {
    // Resting keys already at centre: digitalStep(0, 0) is two Math.pow and still 0,
    // and steer() asks this every physics step. Stamp the clock so the next press
    // is one frame, not a capped 100 ms jump on the wall-clock path.
    if (!keyLeft && !keyRight && keySteerVal === 0) { keySteerT = nowMs(); return 0; }
    const t = nowMs();
    const dt = rampDtSince(keySteerT, t);
    keySteerT = t;
    // LAST KEY WINS. right − left centred the wheel whenever both were down,
    // which is every left→right roll-over in a chicane (RIGHT pressed before
    // LEFT is released): the car went straight until LEFT came up. Opposite
    // directions held together resolve to the one pressed most recently.
    const target = keyLeft && keyRight ? lastHeldSteer
      : (keyRight ? 1 : 0) - (keyLeft ? 1 : 0);
    keySteerVal = digitalStep(keySteerVal, target, dt);
    return keySteerVal;
  }

  // A menu overlay being open is what hands the arrow keys to js/ui/menu-nav.js:
  // while the pause menu, the select screen or any sheet is up, Up/Down/Left/Right
  // move through the menu and must not also be steering and braking the car
  // underneath it. Asked per key event, never per tick — keys are rare and the
  // set of open overlays changes without notice.
  // THE LIST LIVES IN js/ui/layers.js.
  function menuOverlayOpen() {
    return !!window.UiLayers?.anyOpen();
  }

  let /** @type {ReturnType<typeof ControllerProfiles.create> | null} */ deviceProfiles = null;
  let legacyWheel = false;
  function profileChanged() { if (deviceProfiles) deviceProfiles.save(); }
  let refreshHudChromeTitlesFromKeys = () => {};
  const {
    keyAction, keyBindings, setKeyBinding, clearKeyBinding, setKeyMap, getKeyMap, resetKeys, keysAreDefault, keyLabel, loadLayoutMap,
    padBindings, setPadBinding, clearPadBinding, setPadMap, getPadMap, resetPad, padsAreDefault, padLabel, padReserved,
    setPadLabelMode, padLabelMode: padLabelModeOf, padButtons, padBrand,
  } = InputBindings.create({
    onKeysChanged() {
      heldKeys.clear();
      keyTaps.clear();
      keyThrottleToggle = keyLookBackToggle = false;
      syncHeldKeys();
      // KeyBinds.create loads saved keys after CamModes.create painted titles (#14951).
      refreshHudChromeTitlesFromKeys();
    },
    onPadBindingChanged() {
      padThrottle = padBrake = padLookBack = padThrottleToggle = padLookBackToggle = false;
      padThrottleVal = padBrakeVal = 0;
      profileChanged();
    },
    activePad,
  });
  function refreshPauseBtnTitle() {
    const pause = document.getElementById("pausebtn");
    if (!pause) return;
    const row = keyBindings().find((a) => a.id === "pause");
    const code = row && row.codes ? row.codes.find((c) => c != null) : null;
    const k = code ? keyLabel(code) : "";
    pause.title = k ? `Pause (${k})` : "Pause";
  }
  refreshHudChromeTitlesFromKeys = () => {
    refreshPauseBtnTitle();
    if (typeof CamModes !== "undefined" && typeof CamModes.refreshHudChromeTitles === "function") CamModes.refreshHudChromeTitles();
    if (typeof MirrorPass !== "undefined" && typeof MirrorPass.refreshMirrorTitle === "function") MirrorPass.refreshMirrorTitle();
  };
  let padCaptureCb = null;   // set while a CONTROLS slot waits for a button
  // While a callback is armed the next rising edge on ANY button goes to it
  // and nothing else that frame — no menu walk, no pause, no driving — so the
  // press that binds B cannot also back out of the sheet. `null` disarms.
  function padCapture(cb) { padCaptureCb = typeof cb === "function" ? cb : null; }
  function padPresent() { return padConnected || !!activePad(); }
  // A physical keyboard has been seen: any trusted key press outside a text
  // field. A phone's on-screen keyboard only fires while a field is focused, so
  // this never latches on one; a Bluetooth keyboard on a tablet does. The
  // CONTROLS page uses it to reveal the KEYBOARD table where pointer: coarse
  // hid it (Input.keyboardSeen), the twin of padPresent for the pad table.
  let kbSeen = false;
  function keyboardSeen() { return kbSeen; }
  // The Help sheet and first-run coach need the source the player is actually
  // using, rather than whichever devices happen to be connected. This is a
  // report of input activity only; it never participates in control priority.
  let inputSource = null; // "keyboard" | "controller" | "touch" | "phone"
  let defaultInputSource = null;
  function noteInputSource(source) {
    if (source === "keyboard" || source === "controller" || source === "touch" || source === "phone") inputSource = source;
  }
  // Device selection is separate from Help's activity hints. Touching a menu
  // still counts for Help, but must not restore the driving dock over a pad.
  /** @type {"keyboard" | "controller" | "touch" | null} */
  let localControlDevice = null;
  let physicalPadAvailable = false;
  /** @type {(() => void) | null} */
  let onControlDeviceChange = null;
  function controlDevice() {
    return localControlDevice || (touchControlsNeeded() ? "touch" : "keyboard");
  }
  function touchDrivingControls() { return controlDevice() === "touch"; }
  function releaseTouchDrivingControls(touchOnly = false) {
    holdReleaseAll(false, touchOnly);
    btnSteerVal = 0; btnSteerT = 0;
    clearCanvasSteering();
  }
  function releaseKeyLatches() {
    if (keyThrottleToggle) keyThrottle = false;
    if (keyLookBackToggle) keyLookBack = false;
    keyThrottleToggle = keyLookBackToggle = false;
  }
  function setLocalControlDevice(device, availabilityChanged = false) {
    if (!availabilityChanged && device !== "controller") { drivingPadKey = null; remoteOwnsDrive = false; }
    const before = controlDevice();
    localControlDevice = device;
    const after = controlDevice();
    if (before === after && !availabilityChanged) return;
    if (before === "touch" && after !== "touch") releaseTouchDrivingControls();
      if (before === "controller" && after !== "controller") releasePadDrive("toggles");
    if (before === "keyboard" && after !== "keyboard") releaseKeyLatches();
    onControlDeviceChange?.();
  }
  // "Press any button" hint: visible until a pad has connected (browsers only expose a pad after a press).
  function syncPadConnectHint() {
    try { const h = document.getElementById("pm-pad-connect-hint"); if (h) h.hidden = padPresent(); } catch (_) { /* no DOM */ }
  }
  function setPhysicalPadAvailable(available) {
    if (physicalPadAvailable === available) return;
    physicalPadAvailable = available;
    const device = available && touchControlsNeeded() ? "controller"
      : !available && localControlDevice === "controller" ? null : localControlDevice;
    setLocalControlDevice(device, true);
  }

  function activeInputSource() {
    if (inputSource) return inputSource;
    if (!defaultInputSource) defaultInputSource = touchControlsNeeded() ? "touch" : "keyboard";
    return defaultInputSource;
  }
  /* THE WHEEL WIZARD'S ONE PRIMITIVE. Arm it, ask the player to move the
     control we want, and the first axis that travels far enough from where it
     was resting when we armed is the answer. Comparing against a REST snapshot
     rather than against zero is what makes it work on a wheel at all: a pedal
     axis rests at -1, not 0, so "largest absolute value" would pick an
     untouched pedal every time. */
  /* EVERY connected device is watched, not just the driving one: the
     wizard used to snapshot activePad(), so with an idle standard pad also
     connected it listened to the pad and never saw the wheel being turned.
     Rests are per device (padKey); a device that appears mid-wizard is
     snapshotted on first sight. The answer comes from whichever device moved,
     and that movement is also USE (notePadUse), so the wheel drives after. */
  const AXIS_CAPTURE_MOVE = 0.45;
  const PEDAL_RELEASE_BAND = 0.12;
  const PEDAL_RELEASE_DRIFT = 0.025;
  const PEDAL_RELEASE_MS = 120;
  const PEDAL_CAPTURE_MS = 8000;
  let pedalCapture = null;
  let pedalCaptureStatus = null;
  /* THE WIZARD'S STEP GAP IS STILL THE WIZARD'S. A completed step disarms the
     capture and key-binds.js re-arms the next one 600 ms later (its stepTimer):
     in between, wheelFirst() fell false (pickPad could pick another pad) and a
     Start on the wheel paused the race behind the sheet. The hold fences that
     gap; any beginAxisCapture (re-arm, finish, cancel) ends it, and it lapses
     on its own past the gap if the wizard never comes back (#7322 A5). */
  const AXIS_HOLD_MS = 1000;
  let axisHoldUntil = 0;
  function axisCaptureHeld() { return !!axisCaptureCb || nowMs() < axisHoldUntil; }
  function snapshotRests(pads, into) {
    for (let i = 0; pads && i < pads.length; i++) {
      const p = pads[i];
      if (p && p.connected && p.axes && !into.has(padKey(p, i))) into.set(padKey(p, i), Array.prototype.slice.call(p.axes));
    }
    return into;
  }
  /* `opts.exclude` lists axes the wizard has already assigned. Step 2 snapshots
     its rest 600 ms after steering was captured, while the wheel is still held
     at full lock; when it springs back, axis 0 travels >= AXIS_CAPTURE_MOVE
     from that snapshot and would win as the THROTTLE. */
  function beginAxisCapture(cb, opts) {
    axisCaptureCb = typeof cb === "function" ? cb : null;
    axisHoldUntil = 0;
    axisCaptureRest = null;
    axisCaptureSkip = new Set((opts && opts.exclude) || []);
    axisCaptureOwner = opts && opts.ownerKey || null;
    pedalCapture = null;
    pedalCaptureStatus = opts?.pedalStatus || null;
    if (!axisCaptureCb) return;
    axisCaptureRest = snapshotRests(readPads(), new Map());
  }
  function completeAxisCapture(info) {
    const cb = axisCaptureCb;
    beginAxisCapture(null);
    axisHoldUntil = nowMs() + AXIS_HOLD_MS;
    cb(info.axis, Math.sign(info.far - info.rest) || 1, info);
  }
  function pollPedalCapture(pads) {
    const capture = pedalCapture;
    const pad = Array.prototype.find.call(pads, (p, i) => p?.connected && padKey(p, i) === capture.key);
    const value = pad?.axes?.[capture.axis], now = nowMs();
    if (!Number.isFinite(value) || now >= capture.deadline) { abortPedalCapture(); return; }
    const { initial, direction } = capture;
    const offset = direction * (value - initial);
    capture.outward = Math.max(capture.outward, offset);
    capture.inward = Math.max(capture.inward, -offset);
    // Until a zero-rest axis visits both sides, its first movement can be a
    // genuine press. Visiting the opposite side makes the first endpoint a
    // candidate for rest, as when a browser reports startup zero.
    const startupZero = initial === 0 && capture.inward >= AXIS_CAPTURE_MOVE / 2;
    const rest = startupZero ? initial + direction * capture.outward : initial;
    const far = startupZero ? initial - direction * capture.inward : initial + direction * capture.outward;
    if (Math.abs(value - rest) > PEDAL_RELEASE_BAND) {
      capture.releasedAt = null;
      return;
    }
    if (capture.releasedAt === null || Math.abs(value - capture.releaseValue) > PEDAL_RELEASE_DRIFT) {
      capture.releasedAt = now;
      capture.releaseValue = value;
    }
    if (now - capture.releasedAt >= PEDAL_RELEASE_MS && Math.abs(far - value) >= AXIS_CAPTURE_MOVE) {
      completeAxisCapture({ key: capture.key, axis: capture.axis, rest: value, far });
    }
  }
  function abortPedalCapture() {
    const notify = pedalCaptureStatus;
    beginAxisCapture(null);
    notify("retry");
  }
  /* A pedal step's deadline runs while the pad is gone too. pollGamepad returns
     early with no pad, so pollPedalCapture never saw the clock: a wheel that came
     back after the deadline aborted the wizard on its first frame, and one that
     never came back left the sheet on "Press all the way…" (#7322 A4). */
  function expirePedalCapture() {
    if (axisCaptureCb && pedalCapture && nowMs() >= pedalCapture.deadline) abortPedalCapture();
  }
  function pollAxisCapture(pads) {
    if (!axisCaptureCb || !pads) return;
    if (pedalCapture) { pollPedalCapture(pads); return; }
    if (!axisCaptureRest) { axisCaptureRest = snapshotRests(pads, new Map()); return; }
    let best = -1, bestI = -1, bestRest = 0, bestV = 0, bestKey = "";
    for (let j = 0; j < pads.length; j++) {
      const p = pads[j];
      if (!p || !p.connected) continue;
      if (axisCaptureOwner && padKey(p, j) !== axisCaptureOwner) continue;
      const rests = axisCaptureRest.get(padKey(p, j));
      if (!rests) { snapshotRests([p], axisCaptureRest); continue; }
      const axes = p.axes || [];
      for (let i = 0; i < axes.length; i++) {
        if (axisCaptureSkip.has(i)) continue;
        const rest = typeof rests[i] === "number" ? rests[i] : 0;
        const d = Math.abs((axes[i] || 0) - rest);
        if (d > best) { best = d; bestI = i; bestRest = rest; bestV = axes[i] || 0; bestKey = padKey(p, j); }
      }
    }
    if (bestI < 0 || best < AXIS_CAPTURE_MOVE) return;
    if (pedalCaptureStatus) {
      pedalCapture = { key: bestKey, axis: bestI, initial: bestRest, direction: Math.sign(bestV - bestRest),
        outward: best, inward: 0, releaseValue: 0, releasedAt: null, deadline: nowMs() + PEDAL_CAPTURE_MS };
      pedalCaptureStatus("release");
    } else completeAxisCapture({ key: bestKey, axis: bestI, rest: bestRest, far: bestV });
  }
  function setPadAxisMap(saved, ownerKey) {
    let owner = null;
    if (ownerKey != null) {
      const pads = readPads();
      if (!pads) return null;   // #9464
      owner = Array.prototype.find.call(pads, (p, i) => p && p.connected && padKey(p, i) === ownerKey);
      if (!owner) return null;   // a disconnected wizard cannot change another device
      const profiles = ensureDeviceProfiles();
      if (profiles) profiles.activate(owner);
    }
    const previous = getPadAxisMap();
    padAxisMap = Object.assign({}, PAD_AXIS_DEF);
    if (saved && typeof saved === "object") {
      for (const k of ["steer", "throttle", "brake"]) {
        const v = saved[k] === null ? null : InputBindings.padIndex(saved[k]);
        if (saved[k] === null || v !== null) padAxisMap[k] = v;
      }
      for (const k of ["steerInvert", "pedalInvert"]) {
        if (saved[k] === -1 || saved[k] === 1) padAxisMap[k] = saved[k];
      }
      for (const k of ["throttleRest", "throttleFar", "brakeRest", "brakeFar"]) {
        if (typeof saved[k] === "number" && Math.abs(saved[k]) <= 1.5) padAxisMap[k] = saved[k];
      }
      // One axis cannot be both pedals: a combined axis reads brake AND throttle at rest.
      if (padAxisMap.brake != null && padAxisMap.brake === padAxisMap.throttle) padAxisMap.brake = padAxisMap.brakeRest = padAxisMap.brakeFar = null;
    }
    padPedalSignature = JSON.stringify(padAxisMap);
    padMapIsDefault = padPedalSignature === defaultPadAxisSignature;
    if (owner) invalidateAxisRest(padIdOf(owner), previous);
    profileChanged();
    return getPadAxisMap();
  }
  function getPadAxisMap() { return Object.assign({}, padAxisMap); }
  let profilePad;
  function ensureDeviceProfiles() {
    if (deviceProfiles || typeof ControllerProfiles === "undefined" || typeof GameStore === "undefined" || !GameStore.store) return deviceProfiles;
    const { store } = GameStore;
    if (!ControllerProfiles.clean(store.get(ControllerProfiles.KEY, null)).legacyClaimed) {
      const axes = store.get("padAxes", null), buttons = store.get("pad", null);
      if (axes) setPadAxisMap(axes);
      // A pending wheel map must not lose buttons 14/15 to the first pad's D-pad.
      // Activation below validates the snapshot again against its actual owner.
      if (buttons) setPadMap(buttons, padAxesAreDefault() ? undefined : { mapping: "" });
    }
    legacyWheel = !padAxesAreDefault();
    deviceProfiles = ControllerProfiles.create({
      legacyMatches: (pad) => !legacyWheel || pad.mapping !== "standard",
      store,
      snapshot: () => ({ axes: getPadAxisMap(), buttons: getPadMap() }),
      apply: (row) => { setPadAxisMap(row.axes); setPadMap(row.buttons, profilePad); },
      defaults: () => ({ axes: null, buttons: null }),
      changed: () => { window.dispatchEvent?.(new Event("apexcontrollerprofilechange")); },
    });
    // A saved map is judged by its own pad's layout (#11562).
    const activate = deviceProfiles.activate;
    deviceProfiles.activate = (pad) => { profilePad = pad; try { activate(pad); } finally { profilePad = undefined; } };
    return deviceProfiles;
  }

  // Rest belongs to the device AND its steering axis/sign. Profile resets and
  // completed captures must not reuse an offset measured on a different axis.
  function invalidateAxisRest(id, previous) {
    if (previous && previous.steer === padAxisMap.steer && previous.steerInvert === padAxisMap.steerInvert) return;
    padRestMap.delete(id);
    if (!legacyWheelPending()) padRestLegacy = null;
    padRestOffset = 0;
    if (typeof GameStore !== "undefined" && GameStore.store) GameStore.store.set("padRest", padRestStore());
  }
  function legacyWheelPending() {
    return legacyWheel && !deviceProfiles?.legacyClaimed();
  }
  function resetControllerProfile(clearRest = false) {
    if (clearRest) {
      const profiles = ensureDeviceProfiles();
      if (!profiles) return null; // Legacy Input has no per-device reset.
      const pad = activePad();
      if (!pad) return false;
      const selected = profiles.current();
      // During a swap, wait for polling to update the displayed bindings.
      if (selected && selected.id !== padIdOf(pad)) return false;
      if (!selected) profiles.activate(pad);
    }
    const current = deviceProfiles && deviceProfiles.current();
    if (!current) return false;
    const previous = clearRest ? null : getPadAxisMap();
    if (!deviceProfiles.reset()) return false;
    invalidateAxisRest(current.id, previous);
    return true;
  }

  function padAxesAreDefault() { return padMapIsDefault; }
  /* Capture where the steering axis RESTS and subtract it forever after. This
     is the honest answer to stick drift: a worn potentiometer's wiper no longer
     reads zero at centre, and the alternative — one big dead zone for everyone
     — makes every good pad worse to spare one bad one. */
  const padIdOf = (p) => String((p && p.id) || "").slice(0, 120);
  const PAD_REST_BOUND = 0.3; // #7091 row 5: was 0.5. Steady 0.27 saves; 0.4 refuses.
  const calTrail = [];
  let calArmed = false;
  const restOk = (v) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= PAD_REST_BOUND;
  function restFor(p, claim = true) {
    if (!p) return 0;
    const id = padIdOf(p);
    if (padRestLegacy !== null && !legacyWheelPending()) {
      if (!claim) return padRestMap.get(id) ?? padRestLegacy;
      if (!padRestMap.has(id)) padRestMap.set(id, padRestLegacy);
      padRestLegacy = null;
    }
    return padRestMap.get(id) || 0;
  }
  function padCalibrationOwner() {
    const pads = readPads(), pad = pickPad(pads, null, wheelFirst());
    return pad ? padKey(pad, Array.prototype.indexOf.call(pads, pad)) : null;
  }
  function steerRestSample(pad) {
    const raw = pad && pad.axes ? pad.axes[padAxisMap.steer] : undefined;
    return Number.isFinite(raw) ? raw * padAxisMap.steerInvert : null;
  }
  // Click arms a 300 ms trail (poll keeps running through the let-go wait).
  // No trail: four reads on this call, so the boolean stays synchronous.
  function armPadCalibration() { calArmed = true; calTrail.length = 0; }
  function noteCalTrail(pad) {
    if (!calArmed) return;
    const v = steerRestSample(pad);
    if (v == null) return;
    const t = nowMs(), id = padIdOf(pad);
    for (let i = calTrail.length - 1; i >= 0; i--) if (calTrail[i].id === id) {
      if (t - calTrail[i].t < 75) return;
      break;
    }
    calTrail.push({ t, id, v });
    const cut = t - 300;
    while (calTrail.length && calTrail[0].t < cut) calTrail.shift();
    if (calTrail.length > 32) calTrail.splice(0, calTrail.length - 32);
  }
  function calibratePad(expectedOwner) {
    const pads = readPads(), pad = pickPad(pads, null, wheelFirst());
    if (!pad || !pad.axes || (expectedOwner !== undefined && expectedOwner !== padKey(pad, Array.prototype.indexOf.call(pads, pad)))) return false;
    const rows = calArmed ? [] : null;
    if (rows) {
      const now = nowMs(), id = padIdOf(pad);
      for (let i = 0; i < calTrail.length; i++) {
        const s = calTrail[i];
        if (s.id === id && s.t >= now - 300 && s.t <= now) rows.push(s);
      }
      if (rows.length > 4) rows.splice(0, rows.length - 4);
    }
    calArmed = false;
    const samples = [];
    const matured = rows && rows.length >= 3 && rows[rows.length - 1].t - rows[0].t >= 200;
    if (matured) for (let i = 0; i < rows.length; i++) samples.push(rows[i].v);
    for (let i = 0, n = matured ? 1 : 4; i < n; i++) {
      const v = steerRestSample(pad);
      if (v == null) return false;
      samples.push(v);
    }
    let lo = samples[0], hi = lo;
    for (let i = 1; i < samples.length; i++) {
      if (samples[i] < lo) lo = samples[i];
      if (samples[i] > hi) hi = samples[i];
    }
    const v = samples[samples.length - 1];
    if (!(samples.length >= 3 && samples.length <= 5) || hi - lo >= 0.03 || Math.abs(v) > PAD_REST_BOUND) return false;
    padRestLegacy = null;
    padRestMap.delete(padIdOf(pad));   // re-insert at the newest slot, or the cap evicts a just-recalibrated pad
    if (v) { padRestMap.set(padIdOf(pad), v); if (padRestMap.size > 16) padRestMap.delete(padRestMap.keys().next().value); }
    padRestOffset = v;
    Log.info?.("input", `pad calibrated, rest offset ${v.toFixed(3)}`);
    return true;
  }
  // The driving pad's offset (before any pad is seen, a pending legacy scalar).
  function padRest() {
    const p = activePad();
    return p ? restFor(p, false) : (padRestLegacy !== null ? padRestLegacy : padRestOffset);
  }
  // What KeyBinds persists as apex26.padRest: {[padId]: offset}, 0 when none.
  // Axis-map / profile resets clear rest via invalidateAxisRest (no clearPadRest export).
  function padRestStore() {
    if (padRestLegacy !== null) return padRestLegacy;
    return padRestMap.size ? Object.fromEntries(padRestMap) : 0;
  }
  // The persisted half, handed back at boot: a number (the old single offset) or
  // a {[padId]: offset} map. Anything but a finite number inside calibratePad's
  // own ±0.3 refusal bound is not a rest position, so it is ignored (0).
  function setPadRest(v) {
    padRestMap.clear(); padRestLegacy = null; padRestOffset = 0;
    if (restOk(v)) { if (v) padRestLegacy = v; }
    else if (v && typeof v === "object" && !Array.isArray(v)) {
      for (const k of Object.keys(v).slice(-16)) if (restOk(v[k]) && v[k]) padRestMap.set(k.slice(0, 120), v[k]);
    }
    return padRestLegacy !== null ? padRestLegacy : 0;   // no claim here: the pad that DRIVES takes a legacy scalar
  }
  /* AXIS MAP — the wheel story. A G29/G923/T300/Fanatec enumerates as a
     Gamepad with `mapping: ""`, because the only standard layout the spec
     defines is the Xbox-style pad. Its steering axis IS usually axis 0, which
     is why steering "worked" here by accident; its pedals are NOT buttons 6/7,
     so throttle and brake did not. Nothing in the Gamepad API says which axis
     is which, so the only honest answer is to let the player show us —
     `beginAxisCapture` below is the wizard's one primitive.
     `steerInvert` exists because half the wheels on the market report the
     opposite sign, and a game that cannot be told so is unusable on them. */
  const PAD_AXIS_DEF = { steer: 0, steerInvert: 1, throttle: null, brake: null, pedalInvert: 1,
    throttleRest: null, throttleFar: null, brakeRest: null, brakeFar: null };   // pedal travel ends, measured by the wizard
  let padAxisMap = Object.assign({}, PAD_AXIS_DEF);
  const defaultPadAxisSignature = JSON.stringify(PAD_AXIS_DEF);
  let padPedalSignature = defaultPadAxisSignature;
  let padMapIsDefault = true;
  let axisCaptureCb = null;      // armed while the wizard waits for a moved axis
  let axisCaptureOwner = null;   // after first wheel answer, ignore other physical devices
  let axisCaptureSkip = new Set(); // axes the wizard already assigned; capture ignores them
  let axisCaptureRest = null;    // resting snapshot taken when the wizard armed
  function readPadAxis(axes, i) {
    if (i == null) return 0;
    const v = axes[i];
    return (Number.isFinite(v)) ? v : 0;
  }
  function padStick(axes, rest = padRestOffset, wheel = padIsWheel) {
    const raw = axes[padAxisMap.steer];
    return Number.isFinite(raw) ? padAxisShape(raw * padAxisMap.steerInvert, rest, wheel) : 0;
  }
  // A wheel can assign either right-stick slot to a pedal or steering. Those
  // axes belong to driving, including a pedal's -1 rest position.
  function readLookAxis(axes, i) {
    return i === padAxisMap.steer || i === padAxisMap.throttle || i === padAxisMap.brake ? 0 : readPadAxis(axes, i);
  }
  /* Scaled-radial shaping, which on a single axis degenerates to scaled-axial
     — but the RESCALE is the part that matters and the part we lacked. A bare
     `if (|x| < dz) x = 0` leaves a step at the boundary: output jumps from 0
     to dz. Subtracting the dead zone and dividing by the surviving range gives
     a continuous ramp from 0 at the boundary to 1 at full deflection, and
     folding saturation into the same divisor means a worn stick that tops out
     at 0.85 still reaches full lock. */
  /* The rest offset is rescaled PER SIDE before any of that: subtracting it
     and clamping left a stick calibrated at rest 0.15 topping out at 0.85
     toward the drift side (66 % road-wheel lock after STEER_EXPO), while the
     other side still reached 1. Dividing each half by the travel it actually
     has puts both full deflections at exactly ±1. |rest| <= 0.3
     (calibratePad / setPadRest refuse more), so neither divisor is below 0.7. */
  function effectivePadDeadzone(wheel) {
    return padDeadzone ?? (wheel ? 0 : PAD_DZ_DEFAULT);
  }
  function getPadDeadzone() {
    const pad = activePad();
    return effectivePadDeadzone(!!pad && !padStd(pad) && !padAxesAreDefault());
  }
  function padAxisShape(raw, rest = padRestOffset, wheel = padIsWheel) {
    const d = raw - rest;
    const v = clamp(d >= 0 ? d / (1 - rest) : d / (1 + rest), -1, 1);
    const a = Math.abs(v);
    // A set-up wheel is a full-range axis, not a thumbstick: 5 % of 900 degrees
    // is ~22 of dead rotation. It defaults to none; a DEAD ZONE row change wins.
    const dz = effectivePadDeadzone(wheel);
    if (a <= dz) return 0;
    const span = Math.max(0.05, 1 - dz - padSaturation);
    return clamp(Math.sign(v) * (a - dz) / span, -1, 1);
  }
  // A wheel's pedal axis rests at -1 and travels to +1 (the common convention),
  // so map it to 0..1. Unmapped pedals return 0 and the trigger path wins.
  // Chromium reports an axis as exactly 0 until it has once been seen near
  // rest, so a pedal resting at -1 read 0 -> half throttle AND half brake on a
  // fresh page. Until a pedal reports anything but exactly 0, it is at rest.
  let padPedalSeen = { throttle: false, brake: false };
  // Initial axis zero is unknown per physical device AND mapping, never a shared reading.
  const padPedalSeenByDevice = new Map();
  function selectPedalState(key) {
    const signature = padPedalSignature;
    let row = padPedalSeenByDevice.get(key);
    if (!row || row.signature !== signature) {
      row = { signature, seen: { throttle: false, brake: false } };
      padPedalSeenByDevice.set(key, row);
    }
    padPedalSeen = row.seen;
  }
  function padPedalAxis(axes, which, seen = padPedalSeen) {
    const i = padAxisMap[which];
    if (i == null) return 0;
    const raw = axes[i];
    if (!Number.isFinite(raw)) { seen[which] = false; return 0; }
    if (raw !== 0) seen[which] = true;
    if (!seen[which]) return 0;
    // The wizard's measured travel ends (a pedal that rests at 0, or a
    // combined-looking axis, is not the -1..+1 the fallback assumes).
    const rest = padAxisMap[which + "Rest"], far = padAxisMap[which + "Far"];
    if (rest != null && far != null && Math.abs(far - rest) >= 0.3) return clamp((raw - rest) / (far - rest), 0, 1);
    const v = raw * padAxisMap.pedalInvert;
    return clamp((v + 1) / 2, 0, 1);
  }
  /* TRIGGER / PEDAL TRAVEL IS A RESCALED DEAD ZONE, NOT A GATE. `v > 0.12 ? v : 0`
     jumped from 0 to 12 % throttle at the threshold (and game.js floored any
     brake at 15 %), removing exactly the light-pressure band trail braking and
     a throttle pick-up live in. The 0.12 still swallows a trigger's resting
     slop; above it travel ramps continuously from 0 to 1. A face button (1)
     and a full pedal stay exactly 1. */
  const TRIGGER_DEADZONE = 0.12;
  const padPedalDeadzone = { throttle: TRIGGER_DEADZONE, brake: TRIGGER_DEADZONE };
  function pedalLevel(v, dz = TRIGGER_DEADZONE) { return v > dz ? clamp((v - dz) / (1 - dz), 0, 1) : 0; }
  // One release for the sites that drop pad drive. Subsets stay different: capture keeps a
  // throttle toggle, the d-pad seq and the look stick; takeover clears only the bookkeeping
  // the rest of that poll rewrites; "toggles" is the keyboard taking the car. Default is loss.
  function releasePadDrive(kind) {
    if (kind === "toggles") {
      if (padThrottleToggle) { padThrottle = false; padThrottleVal = 0; }
      if (padLookBackToggle) padLookBack = false;
      padThrottleToggle = padLookBackToggle = false;
      return;
    }
    const take = kind === "takeover", cap = kind === "capture";
    if (!take) {
      padSteer = 0; padThrottle = padBrake = padSteerAnalog = padLookBack = false;
      padThrottleVal = padBrakeVal = 0;
      padDpadTarget = padDpadVal = 0;
    }
    if (!take && !cap) { lookStickX = lookStickY = 0; padCamDownAt = -1; }
    if (take || !kind || kind === "loss") {
      padThrottleToggle = padLookBackToggle = false;
      padDpadTarget = padDpadVal = padDpadT = 0;
      padDpadLeftHeld = padDpadRightHeld = false;
      padDpadSeq = padDpadLeftSeq = padDpadRightSeq = 0;
      padCamDownAt = -1;   // a lost pad's CAM press is neither a tap nor a hold
    }
  }
  function padDpadSteer(pad) {
    // LAST PRESS WINS — same contract as keyboardSteer / buttonSteering.
    // Worn pads and some maps briefly report both left+right; right−left
    // cancelled to centre and the ramp unwound mid-corner.
    // 14/15 are the d-pad only on the standard layout; a wheel's are its own buttons.
    const dp = padStd(pad);
    const left = dp && btnDown(pad, 14), right = dp && btnDown(pad, 15);
    if (left && !padDpadLeftHeld) padDpadLeftSeq = ++padDpadSeq;
    if (right && !padDpadRightHeld) padDpadRightSeq = ++padDpadSeq;
    padDpadLeftHeld = left; padDpadRightHeld = right;
    padDpadTarget = left && right ? (padDpadRightSeq > padDpadLeftSeq ? 1 : -1)
      : (right ? 1 : 0) - (left ? 1 : 0);
    return padDpadVal;
  }
  // Poll samples directions; only steering reads spend simulation time on the ramp.
  function advanceDpad() {
    const t = nowMs();
    // Centred and untouched: the shaped-space ramp is Math.pow twice and still 0.
    if (padDpadTarget === 0 && padDpadVal === 0) { padDpadT = t; }
    else {
      const dt = rampDtSince(padDpadT, t);
      padDpadT = t;
      padDpadVal = digitalStep(padDpadVal, padDpadTarget, dt);
    }
    if (!padSteerAnalog) padSteer = padDpadVal;
  }
  // The largest value across an action's bound buttons (a trigger is analog,
  // a face button reads 0/1) and any rising edge across them.
  function padActVal(pad, id, consumed = null) {
    let v = 0;
    for (const b of padButtons(id)) {
      if (b != null && !consumed?.has(b)) v = Math.max(v, clamp(btnVal(pad, b), 0, 1));
    }
    return v;
  }
  // Read-only Controls diagnostic: share shaping/travel math with the driving
  // path, but never write latches, ramp clocks, captures or saved calibration.
  function parkedPadPreview() {
    const pads = readPads();
    const pad = pickPad(pads, null, wheelFirst());
    if (!pad) return null;
    const axes = pad.axes || [];
    const rest = restFor(pad, false);
    const wheel = !padStd(pad) && !padAxesAreDefault();
    const stick = padStick(axes, rest, wheel);
    // THIS pad's pedal row, not the last driving pad's (#9205 I3); a pad never polled under
    // the current mapping is unseen, exactly as selectPedalState would start it.
    const row = padPedalSeenByDevice.get(padKey(pad, Array.prototype.indexOf.call(pads, pad)));
    const seen = row && row.signature === padPedalSignature ? Object.assign({}, row.seen) : { throttle: false, brake: false };
    return {
      steer: analogShape(stick, wheel ? "wheel" : "pad"),
      throttle: pedalLevel(Math.max(padActVal(pad, "throttle"), padPedalAxis(axes, "throttle", seen)), padPedalDeadzone.throttle),
      brake: pedalLevel(Math.max(padActVal(pad, "brake"), padPedalAxis(axes, "brake", seen)), padPedalDeadzone.brake),
    };
  }
  function padActEdge(pad, id) {
    for (const b of padButtons(id)) if (b != null && btnEdge(pad, b)) return true;
    return false;
  }

  function syncHeldKeys() {
    // Set iteration preserves press order, even across repeated keydowns. Releasing
    // one of two LEFT bindings must not give its priority to the older LEFT key.
    const on = {};
    for (const code of heldKeys) {
      const act = keyAction(code);
      on[act] = true;
      if (act === "left") lastHeldSteer = -1;
      if (act === "right") lastHeldSteer = 1;
    }
    keyLeft = !!on.left; keyRight = !!on.right; keyBrake = !!on.brake;
    keyThrottle = throttleIsToggle() ? keyThrottleToggle : !!on.throttle;
    keyLookBack = lookBackIsToggle() ? keyLookBackToggle : !!on.lookBack;
  }
  function setHeldKeys(codes) { heldKeys.clear(); for (const c of codes) heldKeys.add(c); syncHeldKeys(); }
  // A remote press whose e.code is empty or an alias, re-presented under the code the bindings know.
  function remoteKey(e, code) {
    return /** @type {KeyboardEvent} */ (/** @type {unknown} */ ({ code, key: e.key, repeat: e.repeat, isTrusted: e.isTrusted,
      target: e.target, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey,
      get defaultPrevented() { return e.defaultPrevented; }, preventDefault() { e.preventDefault(); } }));
  }
  // Keep the debug readout and the live key gate on the same focus rules.
  function isInteractive(tag, active) {
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" ||
      tag === "BUTTON" || tag === "A" || !!active?.isContentEditable;
  }
  function isHudControl(active) {
    return !!active?.matches?.("#btn-cam, #pausebtn, #hud-restore, #pc-restore, .touchbtn");
  }
  function onKey(e, down) {
    if (TV.on) { const c = TV.remoteCode(e); if (c && c !== e.code) e = remoteKey(e, c); }
    const active = document.activeElement;
    const tag = (active && active.tagName) || (e.target && e.target.tagName) || "";
    const interactive = isInteractive(tag, active);
    const hudControl = isHudControl(active);
    // Guard key PRESSES only: typing in a field or activating a control must not
    // also drive the car. RELEASES are still processed — if a movement key went
    // down with the game focused and focus then moved to a button (e.g. a control
    // tapped during an off-track scramble), swallowing its keyup here would latch
    // that key ON with no way to clear it. A stuck-on throttle then keeps
    // re-tripping the auto-rescue (it fires when throttle is held but the car
    // isn't moving), so the car floors itself off the track and gets reset again
    // and again — the "throttle stuck on after a reset" bug. Clearing a key that
    // was never registered as down is a harmless no-op.
    // While an interactive element has focus, a release must ONLY clear the
    // held-key latches — never fall through to the main switch: its Space case
    // calls preventDefault unconditionally, and preventDefault on Space KEYUP
    // cancels the focused button's activation click (buttons activate on Space
    // keyup), which broke every Space/keyboard press of a menu button.
    // The menu check is deliberately OUTSIDE the hudControl escape hatch: #pausebtn
    // keeps focus after it opens the pause menu, and letting that focus fall
    // through to the switch below is exactly how an arrow key ended up steering a
    // paused car.
    const typing = interactive && !hudControl;
    // The keyboard latch: any trusted press that is not text entry. A focused
    // BUTTON still counts (the menus keep one focused, and a key on it is a
    // keyboard); a field does not, because a phone's on-screen keyboard fires
    // there too.
    if (down && e.isTrusted !== false && !(tag === "INPUT" || tag === "TEXTAREA" || (active && active.isContentEditable))) {
      kbSeen = true;
      noteInputSource("keyboard");
    }
    // Buttons and disclosures own their native activation keys even when Space is bound to Pause.
    // Releases still clear keys held before focus moved here.
    const nativeActivation = (tag === "BUTTON" || tag === "SUMMARY") &&
      (e.code === "Space" || e.code === "Enter" || e.code === "NumpadEnter");
    if (nativeActivation) {
      if (!down) { heldKeys.delete(e.code); syncHeldKeys(); }
      return;
    }
    /* COMMAND EATS THE KEY-UP, so Command going down is a release-all.
       On macOS the OS does not deliver key-up to an application while Command
       is held: press W, tap Cmd, let go of W, and NO keyup ever arrives. The
       key is then latched on with nothing to clear it — reproduced in Chrome,
       Firefox and Safari alike, so it is the platform, not an engine bug we
       can wait out. A stuck throttle is the worst version of this: game.js
       re-trips the off-track auto-rescue whenever throttle is held and the car
       is not moving, so the car floors itself off the track and is reset, over
       and over (the same failure shape the hold-button ghost-pointer nets
       exist to stop).
       Meta is in KEY_RESERVED so it can never be a binding, which makes
       treating it as "let go of everything" free of side effects. Alt gets the
       same treatment for Alt+Tab on Windows, for the same reason. */
    if (down && /^(Meta|Alt)(Left|Right)$/.test(e.code)) {
      heldKeys.clear();
      keyTaps.clear();
      clearDriveToggles();
    }
    /* PAUSE AND BACK ARE COMMANDS, NOT DRIVING CONTROLS, so they sit ABOVE the
       driving gate — but still below a TEXT-FIELD check, because P in a field
       is a letter. BUTTON / SELECT / A focus must NOT block them: after
       SETTINGS → BACK → RESUME (or Escape through that stack), focus often
       stays on a door inside the now-hidden dialog, and the wider `typing`
       flag then refused Escape so the race could not be paused again
       (menu-traversal "DISPLAY page under" pause, 2026-10-01). Driving still
       uses `typing` below so a focused button does not steer. Inside the
       switch below these would be swallowed by the gate's screen list
       (js/ui/layers.js) in the LIGHTING TUNER and free camera — the one place
       their documented all-the-way-out behaviour matters most. */
    const act = keyAction(e.code);
    // A focused <select> takes letters for type-ahead (P → PLAYSTATION/PRO/PULL),
    // so a printable PAUSE key is text entry there; Escape still goes through.
    const printable = (e.key && e.key.length === 1) || /^(Key|Digit)/.test(e.code || "");
    const inTextField = tag === "INPUT" || tag === "TEXTAREA" || !!(active && active.isContentEditable) ||
      (tag === "SELECT" && act === "pause" && printable);
    // Ctrl/Cmd/Alt+P is the browser's, not PAUSE (#11002).
    const chord = e.metaKey || e.ctrlKey || e.altKey;
    if (down && !e.repeat && ((act === "pause" && !chord) || e.code === "Escape") && !inTextField) {
      if (act === "pause" && !chord) {
        // A menu spent it (an arrow PAUSE moved focus): not also pause (#6282).
        if (e.defaultPrevented) return;
        clearDriveToggles();
        if (onPauseCb) onPauseCb();
        return;
      }
      /* ESCAPE IS "BACK", AND ONLY PAUSE WHEN THERE IS NOTHING TO GO BACK FROM.
         It was a bare alias for KeyP with no state check, which read wrong on a
         desktop keyboard everywhere the answer to Escape was obviously "close
         this" — and was actively wrong with a tuner open, where it resumed the
         race instead of stepping back to SETTINGS. An open layer belongs to the
         Escape handler in js/ui/modal.js, which runs first (capture) and
         presses that screen's own back control; by the time one is open this
         key normally never even arrives. */
      if (onPauseCb && window.UiLayers?.inRace() && !window.UiLayers.anyOpen()) {
        onPauseCb();
        /* AND THE KEY IS SPENT — without this, Escape could not pause at all.
           #pausemenu is a <dialog> (js/ui/modal.js), so opening it here
           hands Chrome a fresh close-watcher MID-KEYPRESS, and the watcher
           takes the KEYUP of the very Escape that opened it: the menu appeared
           and vanished within one press, measured keydown→shown, keyup→hidden.
           preventDefault on the keydown suppresses the close request, and it is
           honest besides — we consumed the key. Only in this branch:
           preventDefault on an Escape we did NOT handle would stop every dialog
           on the screen from closing. */
        e.preventDefault();
      }
      return;
    }
    /* A COMMAND CHORD IS NOT DRIVING. Cmd+D / Cmd+S / Cmd+Left belong to the
       browser, and on macOS the key-up of the letter never arrives while Command
       is held, so latching it would leave the car steering or braking until the
       key is pressed again. Placed BELOW the pause/Escape block (a chorded
       PAUSE falls through to here) and above the gate, so releases still clear their latches. */
    if (down && (e.metaKey || e.ctrlKey || e.altKey)) return;
    if (menuOverlayOpen() || typing) {
      if (down) return;
      heldKeys.delete(e.code); syncHeldKeys();
      return;
    }
    if (down && !e.repeat && e.isTrusted !== false && !window.UiLayers?.navOpen() && act &&
        (act !== "shiftDown" || !/^Shift/.test(e.code))) setLocalControlDevice("keyboard");
    if (["left", "right", "throttle", "brake", "lookBack"].includes(act)) {
      const toggle = (act === "throttle" && throttleIsToggle()) || (act === "lookBack" && lookBackIsToggle());
      if (toggle) {
        if (down && !e.repeat) {
          if (act === "throttle") keyThrottleToggle = !keyThrottleToggle;
          else keyLookBackToggle = !keyLookBackToggle;
          e.preventDefault();
        }
        syncHeldKeys();
        return;
      }
      // TV: BRAKE (D-pad down) lets go of the latched GAS, so the remote can stop and go again on UP.
      if (down && act === "brake" && TV.on) keyThrottleToggle = false;
      if (down) {
        // Only a fresh press latches: a repeat must not revive a hold a menu refused or a blur cleared (#14904).
        if (!e.repeat) {
          heldKeys.add(e.code);
          keyTaps.delete(e.code); keyTaps.add(e.code);
        }
        e.preventDefault();
      } else heldKeys.delete(e.code);
      syncHeldKeys();
      return;
    }
    const edge = down && !e.repeat;
    // preventDefault on both edges: the default BOOST key is Space, which
    // otherwise scrolls the page (and activates a focused button on keyup).
    // PAUSE and Escape are handled ABOVE the driving gate. A menu must not swallow them.
    if (act === "boost") { if (edge) pushBoostToggle(); e.preventDefault(); }
    else if (edge && KEY_EDGE[act]) fireEdge(act);
  }

  const TOUCH_RANGE_FRAC = 0.12;   // LONG-edge fractions of drag for full lock
  const TOUCH_DEAD_PX = 5;         // slop around the anchor: a tap is not a steer
  let touchRangeFrac = TOUCH_RANGE_FRAC;
  // DRAG AT SPEED. 1 = the drag takes the whole ADAPTIVE BUTTONS shed
  // (digitalRateIn / KEY_RAMP_IN). 0 is the fixed fraction every player has
  // today, and the shipped default: the speed-sensitive range is OPT-IN
  // (orchestrator decision 2026-10-15) so nobody's drag feel moves under them.
  let touchSpeedMix = 0;
  // Safety only. The digital rate may approach 0; a drag that approaches 0
  // cannot turn the car. 5 % of static lock is the floor, and the default
  // assist (mix 4/9) never reaches it.
  const TOUCH_SPEED_FLOOR = 0.05;

  function touchSpeedScale() {
    if (touchSpeedMix <= 0 || adaptiveMix <= 0) return 1;
    const ratio = digitalRateIn() / KEY_RAMP_IN;   // 1 at rest, sheds with speed
    const scale = 1 - touchSpeedMix * (1 - ratio);
    return scale < TOUCH_SPEED_FLOOR ? TOUCH_SPEED_FLOOR : scale;
  }

  function touchRangePx() {
    // The LONG edge, not innerWidth. Off the short edge a 393x852 phone gets
    // 47px of drag for full lock against 101px landscape — the identical
    // gesture, twice as twitchy, because the phone turned. Landscape is
    // unchanged (its long edge IS innerWidth). PERF-FINDINGS 5a.
    // Speed widens that range by 1/touchSpeedScale(), so the same finger
    // travel is less lock. At rest the scale is 1 and the range is the
    // static fraction, whatever the mixes.
    return Math.max(40, viewLong() * touchRangeFrac) / touchSpeedScale();
  }
  // innerWidth/innerHeight force a synchronous style + layout when the tree is dirty, and this ran on
  // every touchmove (touchCmd and updateDragAnchor) before the frame (B·H11 trace). The long edge only
  // changes on resize / rotation, so read it then. A 0×0 (hidden) frame's fallback is never cached (#7368).
  let _viewLong = 0;
  function viewLong() {
    if (!_viewLong) {
      const win = typeof window !== "undefined" ? window : null, w = win && win.innerWidth, h = win && win.innerHeight;
      if (!(w && h)) return Math.max(w || 844, h || 390);
      _viewLong = Math.max(w, h);
    }
    return _viewLong;
  }
  if (typeof window !== "undefined" && window.addEventListener) window.addEventListener("resize", () => { _viewLong = 0; });

  function touchCmd(rec) {
    if (steerMode !== "touch") return 0;
    const dx = rec.x - rec.anchorX;
    const a = Math.abs(dx);
    if (a <= TOUCH_DEAD_PX) return 0;
    return clamp(Math.sign(dx) * (a - TOUCH_DEAD_PX) / touchRangePx(), -1, 1);
  }

  /* SUB-FRAME TOUCH SAMPLES. Since Chrome 60 the browser holds continuous
     input events and dispatches them immediately before the rAF callback, so
     a page sees roughly ONE move event per frame however fast the digitizer
     actually is — 120 Hz ProMotion included. getCoalescedEvents() hands back
     the samples that were merged into the one we got.
     Used narrowly and on purpose: only the freshest position, and only while
     exactly one finger is down, because a Touch identifier and a pointerId are
     not the same namespace and correlating them under multi-touch would be
     guesswork. Two fingers on the glass simply falls back to the touch path,
     which has always worked. Chromium since 58 and Safari since 18.2 (MDN
     compat), so an iPhone on iOS 18.2+ takes this path too; a browser without
     it fails the typeof test below and keeps the touch path alone. */
  function onCanvasPointerMove(e) {
    if (steerMode !== "touch" || touches.size !== 1) return;
    // A mouse or pen moving on a touch laptop is not the finger: its coalesced
    // samples overwrote the one touch's x and jumped the drag steering.
    if (e.pointerType !== "touch" || e.isPrimary === false) return;
    if (!canvasTouchIsDriving()) return;
    if (typeof e.getCoalescedEvents !== "function") return;
    let list;
    try { list = e.getCoalescedEvents(); } catch (_) { return; }
    if (!list || list.length < 2) return;   // nothing the touch path did not already have
    const last = list[list.length - 1];
    if (!last || typeof last.clientX !== "number") return;
    for (const rec of touches.values()) { rec.x = last.clientX; rec.seq = ++touchSeq; }
    recomputeTouchSteer();
  }

  /* A FINGER ON GLASS HAS TREMOR, and the drag mode handed it straight to the
     steering. Tilt has run through a One-Euro filter since it shipped for
     exactly this reason; the drag axis never did, so on a straight the car
     wandered with the thumb. Same filter, its own state, and a gentler beta:
     a drag is a deliberate gesture and must not feel laggy, so the cutoff sits
     high enough to pass a flick untouched and only removes the micro-wobble.
     Zero smoothing (level 0) bypasses it entirely and is bit-identical to what
     shipped, which is what keeps the default honest. */
  let dragMinCutoff = 0;          // 0 = filter OFF (shipped behaviour)
  let dragOePrev = 0, dragOeDPrev = 0, dragOeInit = false;
  function setDragSmoothing(hz) {
    if (typeof hz !== "number" || !isFinite(hz)) return;
    dragMinCutoff = clamp(hz, 0, 8);
    if (dragMinCutoff <= 0) dragOeInit = false;
  }
  // The phone-fed tilt pipeline restarts from its next reading (a re-pair, or the phone leaving TILT for sticks).
  function tiltFilterClear() { oeInit = false; oePrev = 0; oeDPrev = 0; tiltSteerVal = 0; tiltSteerT = 0; lastOrientMs = 0; }
  function dragFilterClear() { dragOeInit = false; dragOePrev = 0; dragOeDPrev = 0; }
  function dragFilter(x, dt) {
    if (dragMinCutoff <= 0) return x;
    if (!dragOeInit) { dragOePrev = x; dragOeDPrev = 0; dragOeInit = true; return x; }
    if (dt <= 0) return dragOePrev;
    oneEuroStep(dragOePrev, dragOeDPrev, x, dt, dragMinCutoff, oeOut);   // derivative cutoff OE_DCUTOFF, 1 Hz like the tilt's
    dragOePrev = oeOut.x; dragOeDPrev = oeOut.d;
    return dragOePrev;
  }

  // Steering and its indicator follow the same finger: the latest horizontal
  // drag outside its dead zone, or the first resting touch before any drag.
  function recomputeTouchSteer() {
    const rec = steeringTouchRec();
    if (!rec) dragFilterClear();
    activeTouch = rec;
    touchSteer = rec ? touchCmd(rec) : 0;
    updateDragAnchor(rec);
  }

  function canvasTouchIsDriving() { return !menuOverlayOpen(); }

  /* Drag-anchor ring + offset dot: optional DOM (#drag-anchor), cached lookups
     only, transform/left/top updates on the touch path — must never throw. */
  let dragMark = undefined;
  let dragDotEl = null, paintedDrag = null, paintedOffset = NaN, paintedTurn = NaN;
  const DRAG_DOT_CSS = "position:absolute;left:50%;top:50%;width:10px;height:10px;margin:-5px 0 0 -5px;border-radius:50%;pointer-events:none;background:rgba(255,255,255,0.65);box-shadow:0 0 0 2px rgba(0,0,0,0.5)";
  function dragMarkEl() {
    if (dragMark === undefined) dragMark = document.getElementById("drag-anchor") || null;
    return dragMark;
  }
  function dragDot(mark) {
    if (dragDotEl && dragDotEl.parentNode === mark) return dragDotEl;
    dragDotEl = null; paintedOffset = NaN;
    if (typeof mark.appendChild === "function" && typeof document.createElement === "function") {
      dragDotEl = document.createElement("span");
      dragDotEl.setAttribute("aria-hidden", "true");
      if (dragDotEl.style) dragDotEl.style.cssText = DRAG_DOT_CSS;
      mark.appendChild(dragDotEl);
    }
    return dragDotEl;
  }
  function steeringTouchRec() {
    let best = -1, pick = null;
    for (const rec of touches.values()) {
      if (rec.seq > best) { best = rec.seq; pick = rec; }
    }
    return pick;
  }
  function hideDragAnchor() {
    const mark = dragMarkEl();
    if (mark) mark.classList.remove("on");
    paintedDrag = null;
  }
  function updateDragAnchor(rec) {
    if (steerMode !== "touch" || !canvasTouchIsDriving()) { hideDragAnchor(); return; }
    if (!rec) { hideDragAnchor(); return; }
    const mark = dragMarkEl();
    if (!mark) return;
    // Only picking a different contact changes the ring's touchdown position.
    if (paintedDrag !== rec) {
      mark.style.left = rec.anchorX + "px";
      mark.style.top = rec.anchorY + "px";
      mark.classList.add("on");
      paintedDrag = rec;
    }
    if (mark.dataset?.steeringGuide === "wheel") {
      const turn = touchSteer * 120;
      if (paintedTurn !== turn) {
        mark.style.setProperty("--drag-turn", turn + "deg");
        paintedTurn = turn;
      }
      return;
    }
    const dx = rec.x - rec.anchorX;
    const adx = Math.abs(dx);
    const range = touchRangePx();
    const offPx = adx <= TOUCH_DEAD_PX ? 0 : Math.sign(dx) * Math.min(adx - TOUCH_DEAD_PX, range);
    const dot = dragDot(mark);
    if (dot && dot.style && paintedOffset !== offPx) {
      dot.style.transform = "translateX(" + offPx + "px)";
      paintedOffset = offPx;
    }
  }

  function onTouchStart(e) {
    if (!canvasTouchIsDriving()) return;
    noteInputSource("touch");
    if (e.isTrusted !== false) setLocalControlDevice("touch");
    if (touchControlsNeeded() && !touchDrivingControls()) return;
    e.preventDefault();
    for (const t of e.changedTouches) {
      touches.set(t.identifier, {
        // seq 0 until it moves past the dead zone: a resting finger never steals steering.
        anchorX: t.clientX, anchorY: t.clientY, x: t.clientX, seq: 0, el: t.target,
      });
    }
    recomputeTouchSteer();
  }

  function onTouchMove(e) {
    // A held canvas touch still moves under Pause. Track it for Resume; the menu gates driving.
    if (!touches.size) return;
    e.preventDefault();
    for (const t of e.changedTouches) {
      const rec = touches.get(t.identifier);
      if (!rec) continue;
      if (rec.x !== t.clientX && Math.abs(t.clientX - rec.anchorX) > TOUCH_DEAD_PX) rec.seq = ++touchSeq;
      rec.x = t.clientX;
    }
    recomputeTouchSteer();
  }

  function onTouchEnd(e) {
    if (e.cancelable) e.preventDefault();
    for (const t of e.changedTouches) {
      touches.delete(t.identifier);
    }
    recomputeTouchSteer();
  }

  // A lost lift leaves its record steering while a pedal is held (#14564). TouchEvent.touches lists every finger on the
  // glass: a record it lacks lets go. The landing element is checked too, as Chromium reuses a freed identifier.
  function dropLostDrags(e) {
    if (e.touches) for (const [id, rec] of touches) if (![...e.touches].some((t) => t.identifier === id && t.target === rec.el)) { touches.delete(id); recomputeTouchSteer(); }
  }

  // Physics does not unwind the ramps under Pause or its Resume countdown.
  // Centre released steering at hand-back while keeping any live contact.
  function clearReleasedSteering() {
    keyTaps.clear();   // a tap made under the menu or the countdown is not a press on the track
    if (keySteerVal === 0 || (keySteerVal < 0 ? !keyLeft : !keyRight)) { keySteerVal = 0; keySteerT = 0; }
    if (!activeTouch) { touchSteerVal = 0; touchSteerT = 0; }
    if (!btnSteerLeft && !btnSteerRight) { btnSteerVal = 0; btnSteerT = 0; }
  }

  function touchSteering() {
    const t = nowMs();
    const dt = rampDtSince(touchSteerT, t);
    touchSteerT = t;
    if (activeTouch) {
      const command = touchCmd(activeTouch);
      if (command !== touchSteer) { touchSteer = command; updateDragAnchor(activeTouch); }
      touchSteerVal = dragFilter(command, dt > 0 ? dt : 0.016);
      return touchSteerVal;
    }
    touchSteerVal = moveToward(touchSteerVal, 0, KEY_RAMP_OUT * dt);
    return touchSteerVal;
  }

  function buttonSteering() {
    // Resting arrows at centre: the keyboardSteer short-circuit. This runs per physics substep on the phone path.
    if (!btnSteerLeft && !btnSteerRight && btnSteerVal === 0) { btnSteerT = nowMs(); return 0; }
    const t = nowMs();
    const dt = rampDtSince(btnSteerT, t);
    btnSteerT = t;
    const left = btnSteerLeft ? leftCommand : 0;
    const right = btnSteerRight ? rightCommand : 0;
    // LAST PRESS WINS — mirrors keyboardSteer. right − left centred the wheel
    // whenever both arrows were down, which is every capacitive left→right
    // roll-over in a chicane (RIGHT down before LEFT comes up).
    const target = btnSteerLeft && btnSteerRight
      ? (btnSteerRightSeq > btnSteerLeftSeq ? right : -left)
      : right - left;
    btnSteerVal = digitalStep(btnSteerVal, target, dt, target < 0 ? leftSpeedMix : rightSpeedMix);
    return btnSteerVal;
  }

  // The pedal's pressed look is `#btn-throttle:active`, which follows the THUMB.
  // A latch outlives the thumb, so the class carries it instead; aria-pressed
  // exists only in latch mode, where the pedal really is a toggle button.
  function paintLatch() {
    const el = typeof document !== "undefined" && document.getElementById("btn-throttle");
    if (!el) return;
    el.classList.toggle("on", throttleLatched);
    if (throttleLatch) el.setAttribute("aria-pressed", throttleLatched ? "true" : "false");
    else el.removeAttribute("aria-pressed");
  }
  // Explicit touch response must reach the wheel even with ADAPTIVE BUTTONS off.
  const arrowSpeedMix = profile => profile?.adaptive == null ? undefined : (profile.adaptive - 1) / 9;
  function steerButtonCommand(travel, profile) {
    if (profile.sliderEdge || profile.press === "progressive" || profile.travel !== PedalTravel.TRAVEL_PX || profile.direction ||
        profile.slideCurve || ((profile.start ?? profile.end) != null && !(profile.end === 100 && PedalTravel.flatSlide(profile))) ||
        (profile.buildMs && profile.holdEnd != null)) return travel;
    return 1 + (travel - 1) * adaptiveMix;
  }
  const holdButtons = InputHoldButtons.create({
    beforeReleaseAll(keepLatch) { if (!keepLatch) { throttleLatched = false; latchArmPid = null; paintLatch(); } },
    slideEase: () => pedalSlide === "ease",
  });
  const { wireHold, wireTap, holdReleasePointer, holdReleaseAll, holdTouchSeen, holdLostTouches, holdTargetGone, lostCaptureShouldRelease } = holdButtons;

  // getGamepads(), or null when the API is absent or throws (warned once).
  function readPads() {
    if (typeof navigator === "undefined" || !navigator.getGamepads) return null;
    try { return navigator.getGamepads(); } catch (e) {
      if (!padPollWarned) {
        padPollWarned = true;
        Log.warn("input", `gamepad poll failed: ${(e && e.message) || e}`);
      }
      return null;
    }
  }
  // The pad that drives, or null. (getGamepads() can return holes / stale slots.)
  function activePad() { return pickPad(readPads(), null, wheelFirst()); }
  // ONE getGamepads() PER POLL (#11286 H7): the rumble mixer's flush() and every rumble()
  // between two polls share the poll's read and the pad it picked, instead of a fresh
  // read per call. The next poll or a connect/disconnect event drops both.
  let framePads = null, framePadsFresh = false, hapticFramePad = null, hapticFrameFresh = false;
  function readFramePads() {
    if (!framePadsFresh) { framePads = readPads(); framePadsFresh = true; }
    return framePads;
  }
  function hapticPad() {
    if (!hapticFrameFresh) { hapticFramePad = pickPad(readFramePads(), null, wheelFirst()); hapticFrameFresh = true; }
    return hapticFramePad;
  }
  function stashHapticPad(pad) {
    hapticFramePad = pad || null; hapticFrameFresh = pad !== undefined;
    if (pad === undefined) framePadsFresh = false;
  }
  // A set-up wheel (a saved non-default axis map) or its wizard capturing:
  // between never-used pads the non-standard one ranks first (below).
  function wheelFirst() { return axisCaptureHeld() || !padAxesAreDefault(); }
  /* WHICH PAD DRIVES: THE ONE BEING USED. getGamepads() lists pads in
     connection-slot order, so first-connected-wins let a wheel base, a flight
     stick or an idle second controller in slot 0 ignore the pad in the
     player's hands. The fix that shipped next ranked a "standard" mapping
     first, and that was wrong the other way: a wheel enumerates with mapping
     "" (see AXIS MAP), so an Xbox pad left on its dongle or a DualSense
     charging over USB silently took the car — and the wheel wizard, which
     snapshots the driving pad — away from the wheel being turned.
     So USE ranks first: notePadUse() stamps a pad when a button goes down or
     an axis travels PAD_WAKE from where it last rested, and the most recently
     used pad drives. That is the hysteresis: the driving pad keeps the car
     until another pad is actually USED, so a wheel's pot jitter or a pad
     being picked up off the desk does not flip it. Gamepad.timestamp is not
     the signal — it advances on every noisy reading. Only when no pad has
     been used yet (a fresh page) does the old order decide: standard first,
     then the newest timestamp, then slot order so an idle pair stays stable —
     EXCEPT once a WHEEL is set up (a saved non-default axis map) or its wizard
     is capturing, when the non-standard device ranks first in that tie-break.
     https://developer.mozilla.org/en-US/docs/Web/API/Gamepad/mapping
     https://developer.mozilla.org/en-US/docs/Web/API/Gamepad/timestamp */
  const PAD_WAKE = 0.3;
  const padUse = new Map();    // padKey -> { axes, btn, prev, usedAt }; prev = btn one poll earlier
  const PAD_MENU_RELEASE = 0.12; // independent of the driving pedal calibration
  const menuHeld = new Map(); // consumed presses survive missing Gamepad snapshots
  const padUseLive = new Set(); // reused each poll; a fresh Set here was one alloc per frame
  // The W3C standard layout (d-pad on 12-15, right stick on 2/3). Gamepad.mapping is
  // always a string in a browser; a missing one is a bare harness pad, read as standard.
  const padStd = (p) => p.mapping == null || p.mapping === "standard";
  // index+":"+id was rebuilt 3-4 times a frame per pad (#9205 I2): keep the last key per slot,
  // reused while that slot still reports the same id. No string is built on the hot path.
  const PAD_KEY_SLOTS = 16, padKeyCache = [];   // slot -> { id, key }
  function padKey(p, slot) {
    const ix = Number.isInteger(p.index) ? p.index : slot;
    const cacheable = Number.isInteger(ix) && ix >= 0 && ix < PAD_KEY_SLOTS;
    const hit = cacheable ? padKeyCache[ix] : null;
    if (hit && hit.id === p.id) return hit.key;
    const key = ix + ":" + p.id;
    if (cacheable) padKeyCache[ix] = { id: p.id, key };
    return key;
  }
  function notePadUse(pads, t) {
    if (!pads) return;
    padUseLive.clear();
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (!p || !p.connected) continue;
      const k = padKey(p, i), axes = p.axes || [], nb = p.buttons ? p.buttons.length : 0;
      padUseLive.add(k);
      let rec = padUse.get(k), used = false;
      const first = !rec;
      if (first) { rec = { axes: [], idleAxes: null, btn: [], prev: [], usedAt: 0 }; padUse.set(k, rec); }
      else {
        for (let a = 0; a < axes.length; a++) {
          if (typeof rec.axes[a] === "number" && Math.abs(readPadAxis(axes, a) - rec.axes[a]) >= PAD_WAKE) used = true;
        }
      }
      for (let b = 0; b < nb; b++) {
        const down = btnDown(p, b);
        if (!first && down && !rec.btn[b]) used = true;
        rec.prev[b] = first ? !!padPrevKey && down : !!rec.btn[b];   // initial connection can wake with a press
        rec.btn[b] = down;
      }
      rec.prev.length = rec.btn.length = nb;
      const consumed = menuHeld.get(k);
      if (consumed) {
        for (const b of consumed) if (btnVal(p, b) <= PAD_MENU_RELEASE) consumed.delete(b);
        if (!consumed.size) menuHeld.delete(k);
      }
      // The rest reference moves only on use (or first sight), so a slow drift
      // cannot creep past PAD_WAKE a frame at a time without ever counting.
      if (used || !rec.axes.length) for (let a = 0; a < axes.length; a++) rec.axes[a] = readPadAxis(axes, a);
      if (used) rec.usedAt = t > 0 ? t : 1;
    }
    for (const k of padUse.keys()) if (!padUseLive.has(k)) padUse.delete(k);
    for (const k of padPedalSeenByDevice.keys()) if (!padUseLive.has(k)) padPedalSeenByDevice.delete(k);
  }
  // `lastUse(pad, slot)` -> ms of its last use, 0 = never. Defaults to the
  // module's own record; the unit test passes its own. `pickPad(pads, true)`
  // still means "prefer the wheel" with the module's own use record.
  // Hoisted: pollGamepad runs pickPad every frame (#10295).
  function padLastUsed(p, i) { return padUse.get(padKey(p, i))?.usedAt || 0; }
  function pickPad(pads, lastUse, preferWheel) {
    if (typeof lastUse === "boolean") { preferWheel = lastUse; lastUse = null; }
    if (!pads) return null;
    const useOf = typeof lastUse === "function" ? lastUse : padLastUsed;
    let best = null, bestU = 0, bestStd = false, bestT = -Infinity;
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (!p || !p.connected) continue;
      const u = +useOf(p, i) || 0;
      const std = (p.mapping === "standard") !== !!preferWheel;   // "ranks first", flipped for a wheel
      const t = Number.isFinite(p.timestamp) ? p.timestamp : 0;
      const better = !best || u > bestU ||
        (u === bestU && ((std && !bestStd) || (std === bestStd && t > bestT)));
      if (better) { best = p; bestU = u; bestStd = std; bestT = t; }
    }
    return best;
  }

  // Buttons may be GamepadButton objects or bare numbers depending on browser.
  function btnVal(pad, i) {
    const b = pad.buttons && pad.buttons[i];
    if (b == null) return 0;
    const v = typeof b === "object" ? b.value : b;
    return Number.isFinite(v) ? v : 0;   // NaN kept a menu press consumed (#8343)
  }
  function btnDown(pad, i) {
    const b = pad.buttons && pad.buttons[i];
    if (b == null) return false;
    return typeof b === "object" ? b.pressed : b > 0.5;
  }
  function btnEdge(pad, i) {            // rising edge since last poll
    return btnDown(pad, i) && !padPrevButtons[i];
  }
  function padLogId(e) {
    const raw = (e && e.gamepad && e.gamepad.id) || "";
    return String(raw).replace(/[\x00-\x1f\x7f]/g, "").slice(0, 80);
  }

  // Poll the active gamepad once per frame. The Gamepad API has no events for
  // button/axis changes — you must read a fresh snapshot each frame — so this is
  // called at the top of the game loop, before the physics step, to keep input
  // latency to a single frame. Standard mapping WHILE DRIVING (UiLayers.navOpen()
  // false — note the TITLE overlay counts as a nav layer, so a freshly loaded
  // page routes pad buttons to menu-nav, not these latches). The buttons are
  // the DEFAULTS in InputBindings — SETTINGS › CONTROLS › CONTROLLER
  // rebinds them; the stick, d-pad steer and Start are fixed:
  //   axis 0  left-stick X (steer)      btn 7 RT / btn 0 A  throttle
  //   btn 14/15 d-pad left/right        btn 6 LT / btn 1 B  brake
  //   btn 2 X  boost toggle             btn 3 Y  overtake
  //   btn 4 LB shift down               btn 5 RB shift up
  //   btn 12 d-pad up  active aero (X-mode) toggle
  //   btn 8 View/Back  camera           btn 9 Menu/Start  pause
  //
  // Standard mapping WHILE A MENU IS OPEN (UiLayers.navOpen() true) — the UWP
  // gamepad/keyboard-parity mapping settled in
  // docs/research/PLATFORM-INPUT-NOTES.md §8, now shipped:
  //   d-pad (12-15) AND left stick   arrow keys (with OS-style hold-repeat,
  //                                  see InputPadMenu — the pad has none)
  //   btn 0 A                        Enter/Space: click the focused control
  //   btn 1 B                        Escape: back/close the top layer
  //   btn 6 LT / btn 7 RT            PageUp / PageDown
  //   btn 4 LB / btn 5 RB            page horizontally (ArrowLeft/ArrowRight) —
  //                                  no distinct horizontal-pane concept exists
  //   btn 9 Menu/Start               pause toggle, same as always (KeyP parity)
  // Everything above is a SYNTHETIC KeyboardEvent (or, for a real <dialog>, the
  // `cancel` Event TopModal already listens for) dispatched at `document` —
  // never a second focus-mover. See padDispatchKey/padActivate/padEscape below
  // and their header comment for why B needs its own branch.
  let remoteWas = false;        // the phone was live on the previous poll
  function reportControllerLoss(source) {
    const localDriving = localDriveEngaged() || btnSteerLeft || btnSteerRight || btnThrottle || btnBrake;
    const anotherDriver = source === "remote"
      ? padConnected && (inputSource === "controller" || padSteerActive() || padThrottle || padBrake)
      : remoteActive() && remoteDriveEngaged();
    if (localDriving || anotherDriver) return;
    try { onPadLostCb?.(); } catch (_) { /* the game's handler must not break input teardown */ }
  }
  let photoCamera = null;
  const cameraHeldPads = new Set(); // holds stay with the pad that used the camera
  function photoAxis(axes, index) {
    const axis = axes[index];
    if (!Number.isFinite(axis) || index === padAxisMap.throttle || index === padAxisMap.brake) return 0;
    const rest = index === padAxisMap.steer ? padRestOffset * padAxisMap.steerInvert : 0;
    const delta = axis - rest;
    const value = delta / (delta >= 0 ? 1 - rest : 1 + rest);
    const mag = Math.abs(value);
    return mag <= LOOK_STICK_DEAD ? 0 : Math.sign(value) * (Math.min(1, mag) - LOOK_STICK_DEAD) / (1 - LOOK_STICK_DEAD);
  }
  function pollGamepad() {
    const camera = photoCamera?.isActive() ? photoCamera : null;
    stashHapticPad(undefined);   // a new frame: the stash is read again on first use
    haptics.flush();   // opens the frame for the rumble mixer: one effect per frame (js/input/haptics.js)
    expirePedalCapture();   // before the no-pad early returns below
    // A PHONE CONTROLLER GOING QUIET is the same interruption as an unplugged
    // pad (a call, an app switch, a flat battery): its pedals already zero at
    // REMOTE_STALE_MS, but the race ran on with the car coasting into a wall.
    const rAct = remoteActive();
    if (remoteWas && !rAct) {
      const lostDriver = remoteOwnsDrive;
      remoteOwnsDrive = false;
      if (lostDriver) reportControllerLoss("remote");
    }
    remoteWas = rAct;
    if (!padConnected) {
      // Recovery re-probe on a monotonic deadline. gamepadconnected fires only
      // on connection / first input (MDN) — it never re-fires for a pad that is
      // still plugged in, so a transient getGamepads() hole (focus loss, a
      // SECOND pad's unplug, a stale slot) would kill gamepad input for the
      // rest of the session. Polling is the only recovery path. Brief absences
      // re-probe every frame; long absences keep the ~1 s throttle so
      // getGamepads()'s per-call array allocation stays off the frame budget.
      const t = nowMs();
      if (t < _padNextProbeMs) { camera?.setPadInput(); return; }
      if (!_padLostAt) _padLostAt = t;
      if (!pickPad(readFramePads(), null, wheelFirst())) {
        const age = t - _padLostAt;
        _padNextProbeMs = t + (age < PAD_PROBE_FAST_MS ? 0 : PAD_PROBE_SLOW_MS);
        camera?.setPadInput();
        return;
      }
      padConnected = true;
      _padLostAt = 0;
      _padNextProbeMs = 0;
      // fall through and read it this frame
    }
    const pads = readFramePads();
    notePadUse(pads, nowMs());
    const pad = pickPad(pads, null, wheelFirst());
    stashHapticPad(pad);
    if (!pad) {
      const lostNow = nowMs();
      if (padConnected || !_padLostAt) _padLostAt = lostNow;
      padConnected = false;
      _padNextProbeMs = 0;   // next poll may re-probe immediately (fast window)
      releasePadDrive();
      padIsWheel = false;
      camera?.setPadInput();
      // A missing browser snapshot is not a release. Reseed on recovery:
      // even a button pressed during the gap needs
      // a witnessed release before it can trigger an action.
      if (padPrevKey !== null) padSnapshotLost = true;
      padPrevKey = null;
      // The hardware is still "available" for PAD_PROBE_FAST_MS (poll() below):
      // drop the held direction but keep the focus ring until that grace ends (#6269).
      padMenu.releaseDirection();
      if (inputSource === "controller") inputSource = null;
      return;
    }
    padConnected = true;
    // Like buttons, a mapped pedal must show a fresh edge after a gap.
    if (padSnapshotLost) padThrottleAxisHigh = true;
    const navMenu = window.UiLayers?.navOpen();
    let menuOpen = navMenu || popupOpen(), paused;
    setPhysicalPadAvailable(true);
    // Reuse the per-device button history from notePadUse. A different
    // controller can take over on a fresh press (#6255), but a missing
    // snapshot seeds from now, so held buttons stay held.
    const key = padKey(pad, Array.prototype.indexOf.call(pads, pad));
    const takeover = !padSnapshotLost && padPrevKey && key !== padPrevKey;
    if (padSnapshotLost || takeover) releasePadDrive("takeover");
    const history = padUse.get(key);
    padPrevButtons = padSnapshotLost ? history.btn : history.prev;
    padSnapshotLost = false;
    padPrevKey = key;
    const consumed = menuHeld.get(key);
    const profiles = ensureDeviceProfiles();
    if (profiles) profiles.activate(pad);
    selectPedalState(key);
    // The idle pad's pedal mapping is known only after profile activation. Its
    // wake reference can be many polls old, so keep the last raw axes apart.
    if (takeover) {
      const prior = history.idleAxes || pad.axes || [];
      padThrottleAxisHigh = pedalLevel(padPedalAxis(prior, "throttle"), padPedalDeadzone.throttle) > 0.5;
    }
    if (padUseLive.size > 1) for (let i = 0; i < pads.length; i++) {
      const other = pads[i];
      if (!other?.connected || other === pad) continue;
      const rec = padUse.get(padKey(other, i)), raw = other.axes;
      const idle = rec.idleAxes ||= [];
      idle.length = raw?.length || 0;
      for (let j = 0; j < idle.length; j++) idle[j] = raw[j];
    }
    padRestOffset = restFor(pad);
    noteCalTrail(pad);
    padIsWheel = !padStd(pad) && !padAxesAreDefault();
    // The indices below are the W3C "standard" layout and nothing here remaps.
    // A pad the browser could not map reports mapping "" and shuffles them —
    // log it once so a "throttle is on LB" report has its cause on record.
    if (!padMapWarned && pad.mapping !== "standard") {
      padMapWarned = true;
      Log.warn("input", `gamepad mapping "${pad.mapping}" is not "standard": button/axis indices may not match`);
    }
    const axes = pad.axes || [];
    const cameraPad = !!camera && padStd(pad) && photoLayerOpen() &&
      !axisCaptureHeld() && !padCaptureCb && !document.hidden;
    let padCameraHeld = cameraHeldPads.has(key);
    if (cameraPad || padCameraHeld) {
      const moveX = photoAxis(axes, 0), moveY = photoAxis(axes, 1);
      const lookX = photoAxis(axes, 2), lookY = photoAxis(axes, 3);
      const up = pedalLevel(btnVal(pad, 7));
      const down = pedalLevel(btnVal(pad, 6));
      padCameraHeld = !!(moveX || moveY || lookX || lookY || up || down);
      if (padCameraHeld) cameraHeldPads.add(key);
      else cameraHeldPads.delete(key);
      if (cameraPad) camera.setPadInput(moveX, moveY, lookX, lookY, up - down);
    }
    if (!cameraPad) camera?.setPadInput();
    const stick = padStick(axes);
    // Right stick (standard mapping axes 2/3) → free-look. Menu nav still uses
    // both sticks via padNavDir; free-look is only consumed in-race by CamFeel.
    // ONLY ON A STANDARD PAD, and never an axis the wheel wizard took: a wheel
    // (mapping "") puts whatever its maker chose on 2/3 — usually a pedal that
    // RESTS at -1, which held the cockpit camera at full yaw — and a mapped
    // throttle/brake/steer axis is a control, not a stick (pad-menu's
    // padNavDirOf skips the mapped pedals for the same reason).
    {
      const std = pad.mapping === "standard";
      const rx = std ? readLookAxis(axes, 2) : 0, ry = std ? readLookAxis(axes, 3) : 0;
      const mag = Math.hypot(rx, ry);
      if (mag < LOOK_STICK_DEAD) { lookStickX = 0; lookStickY = 0; }
      else {
        const t = (Math.min(1, mag) - LOOK_STICK_DEAD) / (1 - LOOK_STICK_DEAD);
        lookStickX = (rx / mag) * t;
        lookStickY = (ry / mag) * t;
      }
    }
    // THE D-PAD IS A DIGITAL SOURCE AND MUST RAMP LIKE ONE: `ax = ±1` outright
    // is a teleport to full lock (at 300 km/h, undriveable), and XAG 107
    // requires the digital path to WORK. It shares the arrows' digitalStep ramp
    // exactly, so ADAPTIVE BUTTONS reaches it too.
    const dpad = padDpadSteer(pad);
    padSteerAnalog = Math.abs(stick) > 0.001;
    padSteer = padSteerAnalog ? stick : dpad;
    // Capture/menu presses still enter padPrevButtons below, but cannot arm a
    // driving toggle — even if their callback closes that owner this poll.
    const padOwnsDrive = !cameraPad && !padCameraHeld && !axisCaptureHeld() && !padCaptureCb && !menuOpen;
    // pedals: analog triggers, a wheel's pedal AXES, or the A/B face buttons.
    const gas = padActVal(pad, "throttle", consumed), pedal = padPedalAxis(axes, "throttle");
    const throttleInput = pedalLevel(Math.max(gas, pedal), padPedalDeadzone.throttle);
    // A throttle AXIS toggles past half travel; a push that is button and axis flips once (#11002).
    const axisWasHigh = padThrottleAxisHigh;
    padThrottleAxisHigh = pedalLevel(pedal, padPedalDeadzone.throttle) > 0.5;
    if (throttleIsToggle()) {
      if (padOwnsDrive && !axisWasHigh && (padActEdge(pad, "throttle") ||
          (padThrottleAxisHigh && !gas))) padThrottleToggle = !padThrottleToggle;
      padThrottle = padThrottleToggle;
      padThrottleVal = padThrottleToggle ? 1 : 0;
    } else {
      padThrottleVal = throttleInput;
      padThrottle = padThrottleVal > 0;
    }
    padBrakeVal = pedalLevel(Math.max(padActVal(pad, "brake", consumed), padPedalAxis(axes, "brake")), padPedalDeadzone.brake);
    padBrake = padBrakeVal > 0;
    // A connected pad is not active input. Record only a real deflection or a
    // newly pressed button, so an idle Bluetooth pad cannot steal Help/coach
    // wording from the keyboard or touch player.
    const padDriveActive = Math.abs(stick) > 0.05 || Math.abs(dpad) > 0.05 ||
      throttleInput > 0 || padBrakeVal > 0;
    let padActive = padDriveActive;
    if (!padActive && pad.buttons) {
      for (let i = 0; i < pad.buttons.length; i++) {
        if (btnDown(pad, i) && !padPrevButtons[i]) { padActive = true; break; }
      }
    }
    if (padActive) {
      noteInputSource("controller");
      if (padOwnsDrive) {
        if (padDriveActive && !localDriveEngaged()) { drivingPadKey = key; remoteOwnsDrive = false; }
        setLocalControlDevice("controller");
      }
    }
    if (axisCaptureHeld()) {
      // The wheel wizard owns the frame: turning the wheel to answer "which
      // axis steers?" must not also steer the car sitting behind the sheet.
      // Its step gap too (axisHoldUntil): no pause, menu or drive edge.
      releasePadDrive("capture"); padMenu.releaseDirection();
      if (axisCaptureCb) pollAxisCapture(pads);
    } else if (padCaptureCb) {
      // A CONTROLS slot is waiting for a button: the first rising edge is its
      // answer and the frame ends here — the press must not also walk the
      // menu, pause, or drive. Pedals and steer were latched above; unlatch.
      releasePadDrive("capture");
      padMenu.releaseDirection();
      const nb = pad.buttons ? pad.buttons.length : 0;
      for (let i = 0; i < nb; i++) if (btnEdge(pad, i)) { padCaptureCb(i); break; }
    } else {
      // Start opens the menu after menuOpen was read: re-read it; a menu it opened makes
      // poll() latch _navLatch again (#7708).
      if (padActEdge(pad, "pause")) { clearDriveToggles(); if (onPauseCb) { onPauseCb(); paused = menuOpen = window.UiLayers?.navOpen() || popupOpen(); } }
      // A MENU OPEN MEANS THE PAD DRIVES THE MENU, NOT THE CAR — mirroring
      // menuOverlayOpen() gating the keyboard's own driving keys elsewhere in
      // this file. Only ONE of the two branches below ever fires per poll, so a
      // held LB/RB/trigger can never also queue a gear shift or camera cycle
      // that fires the instant the menu closes (see docs/research note above
      // clearEdges() for the bug class this avoids).
      if (cameraPad || menuOpen || padCameraHeld) {
        // Pedals, stick and look go with the menu. They were latched above, so a
        // pad kept driving the car through pause (the keyboard is gated by
        // menuOverlayOpen()). A throttle toggle and the d-pad seq stay.
        releasePadDrive("pause");
        // Pause may share OK or Back. Its opening edge belongs to the race.
        if (paused && !navMenu) for (const b of padButtons("pause")) if (b != null && btnEdge(pad, b)) consumeButton(b);
        if (cameraPad || menuOpen) padMenu.poll(pad, !!(cameraPad || padCameraHeld));   // a boolean: no literal per poll (#11286)
        else padMenu.reset();
      } else {
        padMenu.reset();   // fresh hold-timer the next time a menu opens
        if (!replayPadPoll(pad)) for (let i = 0; i < PAD_EDGE_IDS.length; i++) {
          const id = PAD_EDGE_IDS[i];
          if (padActEdge(pad, id)) id === "boost" ? pushBoostToggle() : fireEdge(id);
        }
        if (padActEdge(pad, "camera")) { padCamDownAt = nowMs(); padCamIndex = pad.index; }
        if (padCamDownAt >= 0 && pad.index !== padCamIndex) padCamDownAt = -1;   // another pad took over mid-press
        if (padCamDownAt >= 0) {
          if (!(padActVal(pad, "camera") > 0.5)) { fireEdge("camera"); padCamDownAt = -1; }
          else if (nowMs() - padCamDownAt >= CAM_MENU_HOLD_MS) { fireEdge("cameraMenu"); padCamDownAt = -1; }
        }
        if (lookBackIsToggle()) {
          if (padOwnsDrive && padActEdge(pad, "lookBack")) padLookBackToggle = !padLookBackToggle;
          padLookBack = padLookBackToggle;
        } else padLookBack = padActVal(pad, "lookBack", consumed) > 0.5;
      }
    }
    return paused;
  }

  // A WATCH replay takes its presses first (js/race/real-replay.js onPad, #14759): true when it did, so the button
  // fires no driving edge. CAMERA, LOOK BACK and PAUSE keep their buttons; a wheel offers OK and its bound shift paddles.
  function replayPadPoll(pad) {
    if (!replayPad) return false;
    for (let b = 0; b < pad.buttons?.length; b++) {
      if (!btnEdge(pad, b) || menuHeld.get(padPrevKey)?.has(b) || ["camera", "lookBack", "pause"].some((id) => padButtons(id).includes(b))) continue;
      const std = padStd(pad), paddle = std ? -1 : padButtons("shiftDown").includes(b) ? 4 : padButtons("shiftUp").includes(b) ? 5 : -1;
      const at = paddle < 0 && b === (padBrand(pad) === "nintendo" ? 1 : 0) ? "ok" : std ? b : paddle;
      if (replayPad(at)) return true;
    }
    return false;
  }

  function consumeButton(b) {
    if (!menuHeld.has(padPrevKey)) menuHeld.set(padPrevKey, new Set());
    menuHeld.get(padPrevKey).add(b);
  }
  function menuDown(p, b) { return btnDown(p, b) && !menuHeld.get(padPrevKey)?.has(b); }
  const padMenu = InputPadMenu.create({ btnDown: menuDown, btnEdge: (p, b) => !padPrevButtons[b] && menuDown(p, b),
    nowMs, getPadAxisMap: () => padAxisMap, padRest: () => padRestOffset,
    padButtons, padBrand, consumeButton });

  // A connected pad only "wins" steering when its stick is actually deflected,
  // so an idle controller never overrides tilt / touch / on-screen buttons.
  function padSteerActive() {
    return padConnected && Math.abs(padSteer) > 0.001;
  }

  /* ONE VOLUME KNOB FOR EVERY HAPTIC. The Game Accessibility Guidelines list
     "include toggle/slider for any haptics" as a BASIC item, not an advanced
     one, and we shipped four rumble sites and four navigator.vibrate calls
     with no way to turn any of them down. Both channels route through here so
     the slider cannot drift out of sync with one of them.
     0 is a true off: callers do not have to check. */
  const haptics = InputHaptics.create({
    clamp, activePad: hapticPad, padConnected: () => padConnected, remoteActive,
    remoteHaptics: () => remoteHaptics, now: nowMs,
  });
  const { setHaptics, setTriggerHaptics, hapticsSupported,
    triggerRumbleSupported, primeHaptics, vibrate, rumble: rumbleHap } = haptics;
  function rumble(intensity, ms, channel) {
    rumbleHap(intensity, ms, channel);
    if (typeof VisualShiftCues !== "undefined" && VisualShiftCues.onRumble) VisualShiftCues.onRumble(intensity, ms, channel);
  }

  /* ONE CURVE FOR EVERY DEVICE WAS THE DEFECT, and it is worth being exact
     about what was wrong, because the curve itself was not.
     js/game.js raises the unified steer command to STEER_EXPO (the LINEARITY
     slider, shipped at ~2.4) — which sits at the top of the gamma band ACC
     recommends for a pad, so the VALUE was defensible. What was not is that
     tilt, a drag on the glass and a thumbstick all received it, so a player
     who tuned LINEARITY for their phone had, by the same act, re-tuned their
     gamepad. digitalStep already had to invert the whole thing every frame
     just to keep a held button linear in the space that matters.
     A TRIM, not a second curve: game.js computes |s|^STEER_EXPO, so a source
     that returns |raw|^t lands at |raw|^(t·STEER_EXPO). t = 1 is the identity
     and is the default for all three, so nothing moves for anyone who never
     opens the row. The DIGITAL sources deliberately get no trim — their ramp
     is linear in road-wheel space by construction, which is the point of
     digitalStep, and a trim there would mean ramping crookedly on purpose. */
  const analogTrim = { tilt: 1, touch: 1, pad: 1 };
  /* Speed-sensitive steering for the ANALOG sources — the half ADAPTIVE
     BUTTONS never covered. That assist scales the digital RATE, so keys and
     on-screen arrows got it and a thumb drag at 320 km/h did not, which is
     where it matters most: the same flick that places the car in a hairpin is
     a spin at the end of a straight. Pad sim-racers describe this as what
     makes a thumbstick viable at all, ~20 mm of travel standing in for 900° of
     rotation, and ACC's own recommended range is 70-80 %.
     The floor is the guard the same sources warn about: taken too far, speed
     sensitivity develops a large on-centre dead zone and almost no lock at
     speed. At full mix this keeps 40 % of road-wheel lock: game.js raises the
     command to STEER_EXPO, so the gain goes in as gain^(1/expo) (#10160 J1).
     Ships OFF (mix 0). It changes how the car answers, so it is the player's
     to turn on — a new default that silently re-steers an existing save is the
     act this file's migration ladder exists to prevent. */
  const ANALOG_SPEED_FLOOR = 0.40;
  let analogSpeedMix = 0;
  function analogSpeedGain() {
    if (analogSpeedMix <= 0) return 1;
    const ref = steerSpeedRef();
    const v = currentSpeedStd();
    return 1 - analogSpeedMix * (1 - ANALOG_SPEED_FLOOR) * (v / (v + ref));
  }
  function analogShape(v, src) {
    // "wheel": the pad trim on a LINEAR base (cancel STEER_EXPO), so a set-up wheel is 1:1 by default.
    const t = (analogTrim[src === "wheel" ? "pad" : src] || 1) / (src === "wheel" ? steerExpo() : 1);
    const shaped = t === 1 ? v : Math.sign(v) * Math.pow(Math.abs(v), t);
    const g = analogSpeedGain();   // g 1 (mix 0) skips the pow: idle steer runs none (digital-steer)
    return clamp(g === 1 ? shaped : shaped * Math.pow(g, 1 / steerExpo()), -1, 1);
  }

  function steer(stepDt) {
    rampDt = (typeof stepDt === "number" && stepDt > 0 && isFinite(stepDt)) ? Math.min(0.1, stepDt) : null;
    try { return steerNow(); } finally { rampDt = null; }
  }

  // One ordered device list (#7928 m1L, #7509 Ph7, D3 A). Earlier wins: a held
  // key (full travel), then the on-screen pedal ("screen", where it already sat),
  // then an engaged phone, then the pad. Steer skips "screen" and falls through
  // to buttons, tilt and touch. undefined = not claiming; booleans return true,
  // never false, so a quiet source cannot hide a later one.
  const DEVICE_SOURCES = ["key", "screen", "phone", "pad"];
  // Per-channel flags, built once: readDevice runs 5-6 times a physics step and
  // re-deriving them from the channel id was ~60 endsWith/startsWith a sample (#9205 I1).
  const channelFlags = (id) => Object.freeze({ id, steer: id === "steer", look: id === "look", level: id.endsWith("Level"),
    pedal: id.startsWith("throttle") ? "thr" : id.startsWith("brake") ? "brk" : "" });
  const DEVICE_CHANNELS = Object.freeze({ steer: channelFlags("steer"), throttle: channelFlags("throttle"), brake: channelFlags("brake"),
    throttleLevel: channelFlags("throttleLevel"), brakeLevel: channelFlags("brakeLevel"), look: channelFlags("look") });

  function deviceSource(ch, source, steerKey, keyHeld) {
    const level = ch.level, pedal = ch.pedal;
    if (source === "key") {
      if (ch.steer) {
        if (keyHeld) return steerKey;
        // Release ramp still beats a phone while the pad is quiet. It yields
        // only to a deflected pad, so an engaged phone (now above the pad) takes that slot.
        if (Math.abs(steerKey) > 0.001 && !padSteerActive()) return steerKey;
        return undefined;
      }
      if (pedal) return keyDrive(pedal === "thr" ? keyThrottle : keyBrake) ? (level ? 1 : true) : undefined;
      return ch.look && keyDrive(keyLookBack) ? true : undefined;
    }
    if (source === "screen") {
      if (pedal === "thr") {
        const touch = touchThrottleLevel();
        if (touch > 0 && !navBlocksTouch()) return level ? touch : true;
      } else if (pedal === "brk" && btnBrake && btnBrakeVal > 0 && !navBlocksTouch()) return level ? btnBrakeVal : true;
      return undefined;
    }
    if (source === "phone") {
      if (ch.steer) {
        // A paired phone WITH a sensor: the tilt pipeline fed by remoteSample,
        // whatever the local mode. Pedals-only phones fall through to it.
        // A centered stick, a level tilt, or a blocked phone still claims the
        // wheel when the pad is quiet (on-screen arrows must not steer under
        // it) but must not hide a deflected pad. Only an engaged phone outranks the pad.
        if (!(remoteDriveReady && remoteSteers())) return undefined;
        const blocked = remoteDrivingBlocked();
        if (padSteerActive() && (blocked || !remoteSteerEngaged())) return undefined;
        return blocked ? 0 : remStick ? analogShape(remSteer, "pad") : analogShape(tiltSteering(), "tilt");
      }
      if (pedal === "thr") return remoteThrottle() ? (level ? pedalLevel(remThr, remPedalDz) : true) : undefined;
      if (pedal === "brk") return remoteBrake() ? (level ? pedalLevel(remBrk, remPedalDz) : true) : undefined;
      return ch.look && remoteDriveActive() && !!(remHeld & REMOTE_HELD.lookBack) ? true : undefined;
    }
    if (source !== "pad") return undefined;
    if (ch.steer) {
      if (!padSteerActive()) return undefined;
      // The d-pad half of padSteer is digital and already ramped — it must not
      // also be curved and speed-scaled as if it were a deflection.
      return padSteerAnalog ? analogShape(padSteer, padIsWheel ? "wheel" : "pad") : padSteer;
    }
    if (pedal === "thr") return level ? padThrottleVal : (padThrottle ? true : undefined);
    if (pedal === "brk") return level ? padBrakeVal : (padBrake ? true : undefined);
    return ch.look && padLookBack ? true : undefined;
  }

  function readDevice(ch, steerKey = 0, keyHeld = false) {
    for (let i = 0; i < DEVICE_SOURCES.length; i++) {
      const v = deviceSource(ch, DEVICE_SOURCES[i], steerKey, keyHeld);
      if (v !== undefined) return v;
    }
    return undefined;
  }

  function steerNow() {
    if (padConnected) advanceDpad();
    // A key HELD when a menu opened (Pause in a friend race, which keeps
    // simulating) is the menu's: the wheel centres and the ramp restarts from 0
    // on Resume instead of carrying the angle it had under the card (#6268).
    const keyHeld = keyLeft || keyRight;
    if (keyHeld && navBlocksTouch()) { keySteerVal = 0; keySteerT = nowMs(); return 0; }
    const picked = readDevice(DEVICE_CHANNELS.steer, keyboardSteer(), keyHeld);
    if (picked !== undefined) return picked;
    // On-screen buttons and the drag wheel. A friend race keeps simulating
    // under the pause menu; the pad already zeroes itself while a menu is open.
    // Gate on anyOpen(), NOT navOpen(): navOpen() is also true on the title
    // #overlay (gate:false) so the pad can walk the doors — that must not
    // mute the on-screen GAS / drag wheel on a freshly loaded page (steering
    // latch + touch-pedals specs). Do not clear the finger — the hold should
    // still be there when the menu closes. Keyboard, tilt and the pad are
    // unchanged.
    if (touchControlsNeeded() && !touchDrivingControls()) return 0;
    if (steerMode === "buttons") return navBlocksTouch() ? 0 : buttonSteering();
    if (tiltActive()) return analogShape(tiltSteering(), "tilt");
    return navBlocksTouch() ? 0 : analogShape(touchSteering(), "touch");
  }

  // Most sessions have no active remote, so check the sample before walking UI layers.
  function remoteDriveActive() { return remoteDriveReady && remoteActive() && !remoteDrivingBlocked(); }
  function remoteThrottle() { return remoteDriveActive() && remThr > remPedalDz; }
  function remoteBrake() { return remoteDriveActive() && remBrk > remPedalDz; }
  function remoteSteerEngaged() {
    return remStick ? Math.abs(remSteer) > 0.05 : !!(remRoll && Math.abs(tiltRaw - tiltZero) > 2);
  }
  function remoteDriveEngaged(steeringBlocked = false) {
    return remThr > remPedalDz || remBrk > remPedalDz || (!steeringBlocked && remoteSteerEngaged());
  }
  // anyOpen() = pause/settings/sheets. navOpen() also covers title #overlay.
  // LATCHED ONCE PER FRAME, at the start of poll() (PERF-HUNT-2 S5): updateCar asks
  // throttle/braking/steer/…Level 3-6 times per physics step and each anyOpen() walks
  // every gated layer twice (isConnected, hidden) — ~64 DOM getters a call. A layer
  // only opens or closes in an event handler or in poll() itself (a menu pad Start
  // opens latches again, #7708), so the latch holds for the frame's step loop. -1 =
  // never polled (a harness stepping with no frame loop): ask live, as before.
  // debugState() always asks live (it is a readout, not the drive path).
  let _navLatch = -1;
  function navBlocksTouchLive() { return !!window.UiLayers?.anyOpen(); }
  function navBlocksTouch() { return _navLatch < 0 ? navBlocksTouchLive() : _navLatch === 1; }
  function poll() {
    const wasMenu = _navLatch === 1;
    const menu = !!(_navLatch = window.UiLayers?.anyOpen()?1:0);
    if (menu !== _menuWasOpen && activeTouch) { dragFilterClear(); updateDragAnchor(activeTouch); }
    if (menu && !_menuWasOpen) { clearDriveToggles(); clearShifts(); }   // an online pause never reaches the paused gate
    _menuWasOpen = menu;
    const inRace = !!window.UiLayers?.inRace?.();
    if (_wasInRace && !inRace) clearDriveToggles();
    _wasInRace = inRace;
    if (pollGamepad()) _navLatch = window.UiLayers?.anyOpen()?1:0;
    if ((wasMenu || menu) && !_navLatch) clearReleasedSteering();
    if (physicalPadAvailable && !padConnected && nowMs() - _padLostAt >= PAD_PROBE_FAST_MS) {
      // Preserve consumed presses through short gaps. After the grace no pad can release them (#11286 H8).
      menuHeld.clear();
      setPhysicalPadAvailable(false);
      padMenu.reset();   // the grace is over: the controller's focus ring goes with it
    }
    // An idle spare keeps the hardware available even when the driving pad
    // vanishes. Give the driver its own snapshot grace, cancelled by return or takeover.
    if (drivingPadKey === null || (padConnected && padUseLive.has(drivingPadKey))) drivingPadLostAt = null;
    else {
      const now = nowMs();
      drivingPadLostAt ??= now;
      if (now - drivingPadLostAt >= PAD_PROBE_FAST_MS) {
        menuHeld.delete(drivingPadKey);
        drivingPadKey = drivingPadLostAt = null;
        reportControllerLoss("physical");
      }
    }
    if (photoCamera?.isActive()) {
      const remote = remoteCamera();
      if (remote) photoCamera.setRemoteCameraInput(remote.moveX, remote.moveY, remote.lookX, remote.lookY, remote.lift);
      else photoCamera.setRemoteCameraInput();
    } else remCamera = null;
  }

  // Held keys stay held for Resume, but an open menu owns them: like the
  // on-screen pedals, they do not drive under it (#6268).
  function keyDrive(held) { return held && !navBlocksTouch(); }
  function throttle() { return readDevice(DEVICE_CHANNELS.throttle) === true; }

  function braking() { return readDevice(DEVICE_CHANNELS.brake) === true; }

  // 0..1 pedal travel. A key is digital, so it is full travel; a trigger and an
  // on-screen pedal report how far they actually are. Who wins is DEVICE_SOURCES.
  function touchThrottleLevel() { return btnThrottle ? (throttleLatched ? 1 : btnThrottleVal) : 0; }
  function localDriveEngaged() {
    return keyLeft || keyRight || keyThrottle || keyBrake ||
      touchThrottleLevel() > 0 || btnBrakeVal > 0 || btnSteerLeftVal > 0 || btnSteerRightVal > 0 || !!activeTouch;
  }
  function noteTouchDrive(level) {
    if (level > 0 && !menuOverlayOpen()) { drivingPadKey = null; remoteOwnsDrive = false; }
  }
  function throttleLevel() {
    const v = readDevice(DEVICE_CHANNELS.throttleLevel);
    return v === undefined ? 0 : v;
  }
  function brakeLevel() {
    const v = readDevice(DEVICE_CHANNELS.brakeLevel);
    return v === undefined ? 0 : v;
  }

  // Live device, NEUTRAL_INPUT's shape plus pedal levels. Readers are the exported
  // Input methods, so a replaced throttle or steer (a tape, a harness) is what the car sees. steer(dt) runs once here.
  // ONE reused record (#9205 I1): each call overwrites it, so a caller reads it within the step and never keeps
  // it across calls (game.js updateCar re-assigns S.drive every step; cooldownDrive reads it locally).
  const _sample = { steer: 0, throttle: false, brake: false, throttleLevel: 0, brakeLevel: 0 };
  function sample(stepDt) {
    // Taps count as held for this one sample, newest last; then back to the keys that are really down.
    const held = keyTaps.size ? [...heldKeys] : null;
    if (held) { setHeldKeys([...held.filter((c) => !keyTaps.has(c)), ...keyTaps]); keyTaps.clear(); }
    const thr = Input.throttleLevel();
    _sample.steer = Input.steer(stepDt); _sample.throttle = Input.throttle(); _sample.brake = Input.braking();
    _sample.throttleLevel = clamp(thr, 0, 1); _sample.brakeLevel = clamp(Input.brakeLevel(), 0, 1);
    if (held) setHeldKeys(held);
    return _sample;
  }


  /* HELD, not edged: the mirror is only up while the control is down.
     KEY AND PAD ONLY. There was an on-screen LOOK button in the tap column too;
     it was removed on request — the dock had grown to five buttons in one thumb
     column once PIT landed beside it, and a glance over the shoulder is the
     control that least deserves a permanent seat there. */
  function lookingBack() { return readDevice(DEVICE_CHANNELS.look) === true; }

  /* FREE-LOOK inputs for CamFeel. lookStick() is the latest right-stick sample
     (−1..1); consumeLookMouse() returns and clears RMB-drag pixel deltas.
     Both return a REUSED object (CamFeel calls them every race frame): read it
     before the next call. */
  const _lookStickOut = { x: 0, y: 0 }, _lookMouseOut = { dx: 0, dy: 0 };
  function lookStick() { _lookStickOut.x = lookStickX; _lookStickOut.y = lookStickY; return _lookStickOut; }
  // RMB is DOWN: a glance held still is still a glance (CamFeel holds the
  // angle instead of recentring on a frame with no mouse delta).
  function lookMouseHeld() { return lookMouseDown; }
  function consumeLookMouse() {
    const o = _lookMouseOut;
    o.dx = lookMouseDx; o.dy = lookMouseDy;
    lookMouseDx = 0; lookMouseDy = 0;
    return o;
  }

  /* ESCAPE IS SPENT ON LEAVING FULLSCREEN unless we ask for it. In fullscreen
     the UA takes Escape to exit, so our pause handler never sees the key —
     which is why PAUSE became a binding (a player can move it), but the key
     they actually reach for should still work. navigator.keyboard.lock() is
     the sanctioned way to claim it; the escape hatch is a 2-second Escape
     hold, so a page cannot trap anyone.
     Chrome 80+ / Chromium only. Firefox and Safari ship no Keyboard Lock at
     all, so there Escape keeps exiting fullscreen and the bound PAUSE key is
     the only way out — exactly the reason it stopped being reserved.
     (The permission prompt Chrome announced for 131 was cancelled, so this
     needs no gesture beyond the fullscreen request that precedes it.) */
  function lockEscape() {
    const kb = globalThis.navigator?.keyboard;
    if (typeof kb?.lock !== "function") return Promise.resolve(false);
    return Promise.resolve(kb.lock(["Escape"])).then(() => true).catch(() => false);
  }
  function unlockEscape() {
    const kb = globalThis.navigator?.keyboard;
    try { kb?.unlock?.(); } catch (_) { /* not locked */ }
  }
  /* LANDSCAPE LOCK, the touch half of the same fullscreen request. Android
     Chrome honours screen.orientation.lock() only while the document is in
     fullscreen (or an installed fullscreen PWA), so a race entered through the
     pause menu's FULLSCREEN row stops rotating into portrait when the phone
     tilts — tilt steering tips the device exactly that way. Touch-only: a
     desktop has no orientation to lock. iPhone Safari has neither element
     fullscreen nor lock() and keeps its rotate prompt; the rejection there (and
     anywhere unsupported) is swallowed.
     https://developer.mozilla.org/en-US/docs/Web/API/ScreenOrientation/lock */
  // WANTED, not locked: an unlock (quit) that lands before lock() resolves must still win, or the menu
  // stayed pinned to landscape until the next race (B·H11 hunt).
  let _landscapeLocked = false, _landscapeWanted = false;
  function landscapeUnlockNow() {
    const o = globalThis.screen?.orientation;
    try { o?.unlock?.(); } catch (_) { /* not locked */ }
  }
  function lockLandscape() {
    const o = globalThis.screen?.orientation;
    if (typeof o?.lock !== "function" || !touchControlsNeeded() || globalThis.document?.body?.dataset?.watchReplay !== undefined) return Promise.resolve(false);
    _landscapeWanted = true;
    return Promise.resolve(o.lock("landscape")).then(() => {
      if (!_landscapeWanted) { landscapeUnlockNow(); return false; }   // unlocked while the lock was pending
      return (_landscapeLocked = true);
    }).catch(() => false);
  }
  function unlockLandscape() {
    _landscapeWanted = false;   // a pending lock unlocks itself when it resolves
    if (!_landscapeLocked) return;
    _landscapeLocked = false;
    landscapeUnlockNow();
  }

  function clearCanvasSteering() {
    hideDragAnchor();
    touches.clear();
    touchSteer = 0; activeTouch = null; touchSteerVal = 0; touchSteerT = 0;
    dragFilterClear();
  }

  function setSteerMode(m) {
    // Unknown / foreign values → BUTTONS (not tilt): matches game.js STEER_MODES
    // and WCAG 2.2 SC 2.5.4. M40: Input used to default unknown to "tilt" with no
    // motion permission, so a bad store/API call left a phone unable to steer.
    steerMode = (m === "tilt" || m === "touch") ? m : "buttons";
    Log.info?.("input", `steerMode ${steerMode}`);
    if (steerMode !== "buttons") {
      btnSteerLeft = btnSteerRight = false;   // drop held buttons
      btnSteerLeftVal = btnSteerRightVal = 0;
      btnSteerVal = 0; btnSteerT = 0;
      btnSteerSeq = btnSteerLeftSeq = btnSteerRightSeq = 0;
    }
    if (steerMode !== "touch") clearCanvasSteering();
    if (steerMode !== "tilt") { ++gyroRequestGeneration; detachGyro(); }
  }

  // TOUCH SENSITIVITY: the drag mode's touchRangeFrac (read by touchRangePx()),
  // exposed as a slider per docs/research/DRIVING-CONTROLS-RESEARCH.md. Bounds:
  // 6 % of the long edge is a flick, 24 % is a deliberate sweep; 12 % is the
  // default.
  function setTouchRange(frac) {
    if (Number.isFinite(frac)) touchRangeFrac = clamp(frac, 0.06, 0.24);
  }
  function setTouchSpeedMix(v) {
    if (Number.isFinite(v)) touchSpeedMix = clamp(v, 0, 1);
  }
  function setAnalogTrim(src, t) {
    if (!Object.hasOwn(analogTrim, src)) return;   // own keys only: "toString" is not a trim (#7322 A3)
    if (Number.isFinite(t)) analogTrim[src] = clamp(t, 0.4, 2.2);
  }
  function setAnalogSpeedMix(v) {
    if (Number.isFinite(v)) analogSpeedMix = clamp(v, 0, 1);
  }
  function setPadDeadzone(v) {
    if (v === null) padDeadzone = null;
    else if (Number.isFinite(v)) padDeadzone = clamp(v, 0, 0.30);
  }
  function setPadPedalDeadzone(pedal, v) {
    if ((pedal === "throttle" || pedal === "brake") && Number.isFinite(v)) padPedalDeadzone[pedal] = clamp(v, 0, 0.30);
  }
  function setPadSaturation(v) {
    if (Number.isFinite(v)) padSaturation = clamp(v, 0, 0.30);
  }
  // The digital ramp rate — the knob every comparable racer exposes and we did
  // not. Unity's legacy default is 333 ms to full lock; ours is 250 ms, and the
  // AC Advanced Gamepad Assist author's note is that a KEYBOARD wants a lower
  // rate than a controller for stability. The default return rate follows its
  // original 2:1 ratio, including for an existing stored build rate.
  function setKeyRampIn(rate) {
    if (typeof rate !== "number" || !isFinite(rate)) return;
    KEY_RAMP_IN = clamp(rate, 1.5, 10);
    KEY_RAMP_OUT = KEY_RAMP_IN * 2;
  }
  function setKeyRampOut(rate) {
    if (rate === null) digitalRampOut = null;
    else if (Number.isFinite(rate)) digitalRampOut = clamp(rate, 2.5, 14);
  }
  function setAdaptiveButtons(v) {
    if (typeof v === "boolean") v = Number(v);
    if (typeof v !== "number" || !isFinite(v)) return;
    adaptiveMix = clamp(v, 0, 1);
    holdButtons.refreshLevels();
  }
  /* RAMP IN SHAPED SPACE — the road-wheel angle, not the raw stick value.
   *
   * js/game.js applies `shaped = sign(s)*|s|^STEER_EXPO` to whatever this
   * returns, and digitalStep was ramping `s` LINEARLY in time. So the angle the
   * car actually gets rose as t^2.389 at the shipped LINEARITY: a hold of 25 ms
   * bought 1.1 % of final lock, 100 ms bought 29.5 %, 150 ms bought 77.7 %.
   * Nothing, then everything — which is exactly the "too snappy on buttons"
   * report, and it is worst on the on-screen arrows because a thumb cannot
   * feather a hold the way a stick feathers a deflection.
   *
   * The ramp exists to make a digital source feel analog. The expo undid it.
   *
   * So ramp the SHAPED value linearly and hand back its exact inverse: game.js
   * raises it to STEER_EXPO and gets the linear ramp we intended. Analog sources
   * are untouched — they never enter digitalStep — and no physics constant
   * moves, so the characterization baseline is unaffected (it drives through
   * __apex.setInput, which bypasses this file entirely).
   */
  const toShaped = (v) => (v < 0 ? -1 : 1) * Math.pow(Math.abs(v), steerExpo());
  const fromShaped = (v) => (v < 0 ? -1 : 1) * Math.pow(Math.abs(v), 1 / steerExpo());

  // src: { expo, speedRef } read live (getters onto G). The setters below pin a
  // value read ahead of it (VM tests, harnesses; js/ tunes G); null unpins (#10160 J2).
  function setSteerTuneSource(src) { if (src && typeof src === "object") steerTune = src; }
  function setSteerExpo(e) {
    if (e === null || Number.isFinite(e) && e > 0.05) pinExpo = e;
  }
  function setSteerSpeedRef(ref) {
    if (ref === null || Number.isFinite(ref) && ref > 1) pinRef = ref;
  }
  function setSpeedStd(v) {
    if (v == null) { speedStdOverride = null; return; }
    if (Number.isFinite(v)) speedStdOverride = Math.max(0, v);
  }
  function setSpeedProvider(fn) { speedProvider = typeof fn === "function" ? fn : null; }

  // DEADZONE < MAX_TILT is an invariant of the steer formula d/(MAX_TILT-DEADZONE),
  // and setTiltDeadzone enforced it only at ITS call: setTiltSensitivity could
  // then lower MAX_TILT beneath a deadzone already set (deadzone 12, then
  // maxTilt 8 -> divisor -4) and every tilt past the deadzone steered the WRONG
  // WAY at full lock. Both setters go through one clamp.
  function clampDeadzone() { DEADZONE = Math.max(0, Math.min(Math.min(15, MAX_TILT - 1), DEADZONE)); }
  function setTiltSensitivity(deg) {
    if (Number.isFinite(deg)) { MAX_TILT = Math.max(8, Math.min(60, deg)); clampDeadzone(); }
  }
  function setTiltSmoothing(cutoff) {
    if (Number.isFinite(cutoff)) OE_MIN_CUTOFF = Math.max(0.3, Math.min(4, cutoff));
  }
  function setTiltDeadzone(deg) {
    // Clamp DEADZONE strictly below MAX_TILT so the steering formula d/(MAX_TILT-DEADZONE) never divides by zero or inverts.
    if (Number.isFinite(deg)) { DEADZONE = deg; clampDeadzone(); }
  }

  let _coarseMql = null;
  const _coarseCbs = [];
  /* REMOTE BACK (TV only, #10261). Back reaches the page as a key (GoBack / BrowserBack / keyCode 4) and/or as the
     web view's history back, which deep-link.js already turns into the same answer. The key path answers first
     (capture) and spends the key; a popstate the platform fires anyway for that same press is swallowed, so one
     press never closes two layers. On the bare title nothing takes it and the platform's back leaves the app. */
  function wireRemoteBack() {
    let tookAt = -1e9, tookDown = false;
    const modal = () => (typeof TopModal !== "undefined" ? TopModal : null);
    window.addEventListener("keydown", (e) => {
      if (!TV.isBackKey(e)) return;
      if (e.repeat) { if (tookDown) e.preventDefault(); return; }
      tookDown = !!TV.remoteBack({
        escapeFirst: () => !!modal()?.escapeFirst?.(), escapeTop: () => !!modal()?.escapeTop?.(),
        inRace: () => !!window.UiLayers?.inRace(),
        pause: () => { const p = document.getElementById("pausebtn"); if (!p) return false; p.click(); return true; },
      });
      if (tookDown) { tookAt = nowMs(); e.preventDefault(); e.stopPropagation(); }
      // The title's Back must LEAVE: stop deep-link.js's keydown re-arm (registered after Input.init, game.js order),
      // else each press would pop a freshly pushed sentinel and never exit the app.
      else e.stopImmediatePropagation();
    }, true);
    window.addEventListener("keyup", (e) => { if (TV.isBackKey(e) && tookDown) { tookDown = false; e.preventDefault(); e.stopPropagation(); } }, true);
    window.addEventListener("popstate", (e) => { if (nowMs() - tookAt < 800) { tookAt = -1e9; e.stopImmediatePropagation(); } }, true);
  }
  function touchControlsNeeded() {
    if (_coarseMql === null && typeof window !== "undefined" && window.matchMedia) {
      try { _coarseMql = window.matchMedia("(pointer: coarse)"); } catch (_) { _coarseMql = false; }
      if (_coarseMql && _coarseMql.addEventListener) {
        _coarseMql.addEventListener("change", () => {
          const touch = touchControlsNeeded();
          if (touch) {
            // The pointer-kind subscribers may hide the dock while a thumb is
            // still down. Retire its input before they update visibility.
            if (physicalPadAvailable && touchDrivingControls()) releaseTouchDrivingControls(true);
            if (controlDevice() === "keyboard") releaseKeyLatches();   // #6447
            localControlDevice = physicalPadAvailable ? "controller" : null;
          }
          for (const cb of _coarseCbs) { try { cb(touch); } catch (_) { /* one bad subscriber must not stop the rest */ } }
        });
      }
    }
    return !TV.on && !!(_coarseMql && _coarseMql.matches);   // a TV has no thumbs on the glass: no touch HUD
  }
  /* THE ANSWER CHANGES WHILE THE GAME IS RUNNING. The query stays live, but
     `body.desktop` was computed once at boot, and the dock's tap targets and
     `pointer-events: auto` hang off `body:not(.desktop)`: undock an iPad from
     its keyboard and GAS/BRAKE/BOOST appear but do nothing, with #pm-steer and
     #pm-calib still hidden (css/responsive.css). Subscribe instead. */
  function onPointerKindChange(cb) {
    touchControlsNeeded();            // make sure the MQL (and its listener) exists
    if (typeof cb === "function" && !_coarseCbs.includes(cb)) _coarseCbs.push(cb);
    return () => {
      const idx = _coarseCbs.indexOf(cb);
      if (idx >= 0) _coarseCbs.splice(idx, 1);
    };
  }

  // A ROTATION KEEPS THE ZERO. onOrient already remaps into screen space by
  // angle, so the stored neutral is still right; re-sampling it 300 ms later
  // made whatever lean the player held mid-hairpin the new "straight". Only the
  // filter restarts, so the new axis does not ease in from the old one's value.
  function onScreenRotate() {
    oeInit = false; tiltSteerVal = 0;
    // A drag's anchor is in the old screen space; the next move would read W - 2x as a steer.
    // Zero the ramp state too (setSteerMode / reset already do): leaving touchSteerVal
    // at full lock made steer() unwind via KEY_RAMP_OUT after the fingers were cleared.
    clearCanvasSteering();
    // viewLong() caches the long edge "on resize / rotation" — resize clears it; so must we.
    _viewLong = 0;
    // The dock re-lays out under a held thumb: every hold lets go (a latch is kept, as on a lift).
    holdReleaseAll(true);
  }

  // Specs must wait for ready() — NOT for Input.steer / Input.simTilt existing.
  // Those are on the IIFE return value the moment input.js evaluates, which is
  // BEFORE game.js reaches Input.init() (and the boot Input.setSteerMode that
  // follows it in the same sync stretch). Waiting only for the API object is
  // how tilt-pipeline's live path and touch-buttons' pointerdown presses read
  // as 0 on a loaded CI runner: the test set tilt / pressed a hold button, then
  // boot finished and stomped the mode / wired the listeners after the fact.
  // CI run 36638762096 (#6199) failed three assertions with exactly that shape
  // (live-vs-sim diff = the default map at 12°, button pumps at 0). ready flips
  // at the END of init; by the time a Playwright poll can observe it, the sync
  // boot setSteerMode after init has also run. Exported as ready() (a function,
  // not a getter) so a bare `Input.ready` truthiness check cannot pass on the
  // unbound method before init — same contract as the concurrent touch-pedals fix.
  let ready = false;
  let wired = false;

  function init(canvas, opts) {
    Log.info("input", "Input.init");
    onPauseCb = (opts && opts.onPause) || null;
    onPadLostCb = (opts && opts.onPadLost) || null;
    onPhoneTiltChange = opts?.onPhoneTiltChange || null;
    onControlDeviceChange = opts?.onControlDeviceChange || null;
    // One page load, one wire-up. A second init (hot reload, a harness that
    // boots twice, a future re-entry) must not stack keydown/blur/gamepad
    // listeners: a toggle GAS key would flip twice per press, and blur would
    // reset twice. Callbacks above still refresh so a re-init can rebind them.
    // `wired`, not `ready`: ready flips at the END, so a throw mid-wire let a re-init stack keydown.
    if (wired) return;
    wired = true;

    loadLayoutMap();
    if (TV.on) wireRemoteBack();
    window.addEventListener("keydown", function (e) { onKey(e, true); });
    window.addEventListener("keyup", function (e) { onKey(e, false); });
    window.addEventListener("pointerdown", function (e) {
      if (e.isTrusted !== false && (e.pointerType === "touch" || e.pointerType === "pen")) noteInputSource("touch");
    }, true);
    // FREE-LOOK mouse: hold right button over the game canvas and drag.
    // Button 2 only — left click is UI / no look; avoids fighting menus.
    if (canvas && canvas.addEventListener) {
      canvas.addEventListener("contextmenu", function (e) { e.preventDefault(); });
      canvas.addEventListener("pointerdown", function (e) {
        if (e.button === 2) {
          lookMouseDown = true;
          try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* already gone */ }
          e.preventDefault();
        }
      });
      canvas.addEventListener("pointermove", function (e) {
        if (!lookMouseDown) return;
        lookMouseDx += e.movementX || 0;
        lookMouseDy += e.movementY || 0;
      });
      const lookUp = function (e) {
        if (e.button === 2) lookMouseOff();
      };
      canvas.addEventListener("pointerup", lookUp);
      canvas.addEventListener("pointercancel", lookMouseOff);
      canvas.addEventListener("lostpointercapture", function () {
        lookMouseDown = false;
      });
      // Touch steering lives in this guard too: unguarded, a null canvas threw before the pad wiring (#12884).
      // Passive: it only READS positions and never calls preventDefault (the
      // touch listeners below own that), so the compositor need not wait on it.
      canvas.addEventListener("pointermove", onCanvasPointerMove, { passive: true });
      const active = { passive: false };
      canvas.addEventListener("touchstart", onTouchStart, active);
      canvas.addEventListener("touchmove", onTouchMove, active);
      canvas.addEventListener("touchend", onTouchEnd, active);
      canvas.addEventListener("touchcancel", onTouchEnd, active);
    }
    window.addEventListener("blur", reset);
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) reset();
    });
    // Safety net for the hold buttons (see InputHoldButtons): any pointer that lifts or
    // cancels ANYWHERE on the page stops holding every button, even when the
    // button element itself never receives the event. Capture phase, so an
    // overlay or stopPropagation between here and the button can't swallow it.
    window.addEventListener("pointerup", function (e) { if (e.pointerId === latchArmPid) latchArmPid = null; holdReleasePointer(e.pointerId); }, true);
    window.addEventListener("pointercancel", function (e) { if (e.pointerId === latchArmPid) undoLatchArm(); holdReleasePointer(e.pointerId); }, true);
    document.addEventListener("lostpointercapture", function (e) {
      if (e.target && e.target !== document && !lostCaptureShouldRelease(e.target, e.pointerId)) return;
      holdReleasePointer(e.pointerId);
    }, true);
    // Net #4, and the only one that is not built on pointer events: WebKit under
    // heavy multi-touch can drop both pointerup and pointercancel (w3c/pointerevents#407)
    // while still delivering the touch-event lift. The ghost id then sits in a hold set,
    // and a fresh press+release cannot clear it: the set never empties, so apply(false)
    // never runs ("throttle stays on no matter what I press", after an off-track rescue).
    // TouchEvent.touches is ground truth: zero touches on the glass means nothing is held.
    // With a finger still down, only contacts whose landing button has no touch left let go (#14483).
    // Passive: these only READ the lists, so the compositor need not wait on them. Capture stays.
    // The same net frees a ghost steering finger: a lost canvas touchend left `touches` pinned at its last offset.
    const readOnly = { capture: true, passive: true };
    const noFingers = function (e) {
      dropLostDrags(e);
      if (e.touches.length) {
        for (const id of holdLostTouches(e.touches)) {
          if (id === latchArmPid && e.type === "touchcancel") undoLatchArm();
          holdReleasePointer(id);
        }
        return;
      }
      if (e.type === "touchcancel" && latchArmPid !== null) undoLatchArm(); else latchArmPid = null;
      holdReleaseAll(true, true);
    };
    window.addEventListener("touchstart", (e) => { holdTouchSeen(e.changedTouches); dropLostDrags(e); }, readOnly);
    // The held pedal's own thumb is what still sends events after a lost lift, and it sends moves.
    window.addEventListener("touchmove", dropLostDrags, readOnly);
    window.addEventListener("touchend", noFingers, readOnly);
    window.addEventListener("touchcancel", noFingers, readOnly);

    wireHold("btn-throttle", function (v, arrived, pid) {
      // Toggle on the DOWN edge only: the matching up-edge must not undo it, and
      // holdReleaseAll()'s apply(false) must not either — that path CLEARS the
      // latch outright rather than toggling it (see holdReleaseAll). A thumb that SLID
      // onto GAS (arrived) holds throttle while it stays and never flips the latch (#6618).
      if (throttleLatch && v && !arrived) { throttleLatched = !throttleLatched; latchArmPid = throttleLatched ? pid ?? null : null; paintLatch(); }
      if (!v) latchArmPid = null;   // the contact let go (lift or slide-off): the latch is committed
      btnThrottle = throttleLatch ? throttleLatched || !!arrived : v;
    }, function (l) { btnThrottleVal = l; noteTouchDrive(l); }, { button: "gas", sibling: "btn-brake" });
    wireHold("btn-brake", function (v) { btnBrake = v; }, function (l) { btnBrakeVal = l; noteTouchDrive(l); }, { button: "brake", sibling: "btn-throttle" });
    wireTap("btn-boost", pushBoostToggle);
    wireTap("btn-ot", fire("overtake"));
    wireTap("btn-aero", fire("aero"));
    wireTap("shift-up", fire("shiftUp"));
    wireTap("shift-down", fire("shiftDown"));
    InputHoldButtons.hudTouchTap(document.getElementById("hud-restore"));
    wireHold("btn-steer-left", function (v) {
      if (v && !btnSteerLeft) btnSteerLeftSeq = ++btnSteerSeq;
      btnSteerLeft = v; if (!v) btnSteerLeftVal = 0;
    }, function (l, command, p) { btnSteerLeftVal = l; noteTouchDrive(l); leftCommand = command; leftSpeedMix = arrowSpeedMix(p); }, { button: "left", command: steerButtonCommand, axis: "x", dir: -1, sibling: "btn-steer-right" });
    wireHold("btn-steer-right", function (v) {
      if (v && !btnSteerRight) btnSteerRightSeq = ++btnSteerSeq;
      btnSteerRight = v; if (!v) btnSteerRightVal = 0;
    }, function (l, command, p) { btnSteerRightVal = l; noteTouchDrive(l); rightCommand = command; rightSpeedMix = arrowSpeedMix(p); }, { button: "right", command: steerButtonCommand, axis: "x", dir: 1, sibling: "btn-steer-left" });

    // LIVE INPUT-SOURCE READOUT, for a bug that only reproduces on a real
    // phone: a player reported the throttle behaving always-on after an
    // off-track rescue in BUTTONS mode, and four instrumented emulation runs
    // could not reproduce it — every latch net held. debugState() names which
    // source (key/btn/pad) is asserting throttle at any moment, but a phone
    // has no console, so this puts that answer ON SCREEN. Opt-in only:
    // ?inputdebug=1 in the URL, or localStorage apex26.inputDebug = "1".
    try {
      const want = typeof DevFlags !== "undefined"
        ? !!DevFlags.get("inputdebug")
        : (/[?&]inputdebug=1/.test(location.search) ||
          localStorage.getItem("apex26.inputDebug") === "1");
      if (want) {
        const d = document.createElement("div");
        d.id = "input-debug";
        d.style.cssText = "position:fixed;left:8px;bottom:8px;z-index:9998;" +
          "background:rgba(0,0,0,.65);color:#9f9;padding:4px 8px;border-radius:6px;" +
          "font:11px/1.4 ui-monospace,Menlo,Consolas,monospace;pointer-events:none;" +
          "white-space:pre";
        document.body.appendChild(d);
        const debugTimer = setInterval(function () {
          if (d.isConnected === false) { clearInterval(debugTimer); return; }  // overlay removed: stop
          const s = debugState();
          d.textContent =
            `THR ${s.throttle ? "ON " : "off"}` +
            `  key:${+s.key.throttle} btn:${+s.btn.throttle} pad:${+s.pad.throttle} remote:${s.remote.active ? s.remote.thr : 0}` +
            `\nBRK ${s.braking ? "ON " : "off"}` +
            `  key:${+s.key.brake} btn:${+s.btn.brake} pad:${+s.pad.brake} remote:${s.remote.active ? s.remote.brk : 0}` +
            `\nremote:${s.remote.active ? "live" : "stale"} age:${s.remote.ageMs == null ? "none" : s.remote.ageMs + "ms"} steer:${s.remote.steers ? "remote" : "local"}` +
            `\nheld ptrs [${s.holdPointers.join(",")}]` +
            `\nmode:${s.steerMode}` +
            `  auto:${(touchControlsNeeded() && s.steerMode === "touch") ? "ON" : "off"}`;
        }, 250);
      }
    } catch (_) { /* opt-in dev overlay only; blocked localStorage or a detached document must not break input init */ }

    if (typeof globalThis.screen?.orientation?.addEventListener === "function") {
      screen.orientation.addEventListener("change", onScreenRotate);
    } else {
      window.addEventListener("orientationchange", onScreenRotate);
    }

    syncPadConnectHint();
    window.addEventListener("gamepadconnected", function (e) {
      stashHapticPad(undefined);
      padConnected = true;
      syncPadConnectHint();
      _padLostAt = 0;
      _padNextProbeMs = 0;
      if (e.gamepad) padPedalSeenByDevice.delete(padKey(e.gamepad, e.gamepad.index));
      // A new connection re-reads its own pedals from rest.
      setPhysicalPadAvailable(true);
      Log.info?.("input", `gamepad connected ${padLogId(e)}`);
    });
    window.addEventListener("gamepaddisconnected", function (e) {
      stashHapticPad(undefined);
      haptics.disconnect(e.gamepad);
      // Another pad (a wheel + a controller, a hub re-enumerating) may still be
      // there: read the live list instead of assuming the last one just left.
      let still = false;
      try { const gps = navigator.getGamepads ? navigator.getGamepads() : []; for (let i = 0; i < gps.length; i++) if (gps[i] && gps[i].connected && gps[i].index !== (e.gamepad && e.gamepad.index)) still = true; } catch (_) { /* no API */ }
      if (!still) { _padLostAt = nowMs(); _padNextProbeMs = 0; } else { _padLostAt = 0; _padNextProbeMs = 0; }
      padConnected = still;
      syncPadConnectHint();
      const lostKey = e.gamepad && padKey(e.gamepad, e.gamepad.index);
      const lostActive = lostKey && lostKey === padPrevKey;
      const lostDrivingPad = drivingPadKey !== null &&
        (lostKey ? drivingPadKey === lostKey : !still);
      if (lostDrivingPad) drivingPadKey = null;
      if (!still || lostActive) {
        releasePadDrive();
        padIsWheel = false;
        padMenu.reset();
        // A replacement pad starts with its current buttons as the edge baseline.
        // A spare leaving preserves both held buttons and the active menu repeat.
        if (padPrevKey !== null) padSnapshotLost = true;
      }
      if (lostKey) menuHeld.delete(lostKey);
      setPhysicalPadAvailable(still);
      Log.info?.("input", `gamepad disconnected ${padLogId(e)}`);
      /* A PAD LEAVING MID-RACE IS AN EVENT, not just a state change. Zeroing
         the inputs (above) stops a stale axis snapshot pinning the throttle,
         but the race carried on regardless, so a flat battery at 300 km/h
         meant watching the car coast into a wall. Only the DRIVING pad counts:
         an idle spare leaving, or a spare left behind, is not an interruption,
         and another input that is driving keeps the race running. */
      if (lostKey) cameraHeldPads.delete(lostKey);
      if (lostDrivingPad) reportControllerLoss("physical");
    });
    ready = true;
  }

  function reset() {
    drivingPadKey = null;
    remoteOwnsDrive = false;
    heldKeys.clear();
    clearCanvasSteering();   // drag filter too, else a press right after a blur/reset blends from the last drag
    timeScale = 1;   // the loop re-reports it next frame; never leave it stalled slow
    // Clear the hold buttons THROUGH their closures (ghost-pointer purge), not
    // just the exported booleans — see InputHoldButtons for why both must happen.
    holdReleaseAll();
    btnThrottle = btnBrake = false;
    btnThrottleVal = btnBrakeVal = 0;
    btnSteerLeft = btnSteerRight = false;
    btnSteerLeftVal = btnSteerRightVal = 0;
    btnSteerVal = 0; btnSteerT = 0;
    btnSteerSeq = btnSteerLeftSeq = btnSteerRightSeq = 0;
    // speedStdOverride stays: only setSpeedStd(null) unpins (#12884).
    keySteerVal = 0;
    keySteerT = 0;
    tiltSteerVal = 0;
    tiltSteerT = 0;
    tiltSeen = false; lastOrientMs = 0; // interruption releases local sensor ownership; keep tiltZero
    oeInit = false; oePrev = 0; oeDPrev = 0;
    clearEdges();
    releasePadDrive();
    clearDriveToggles();   // syncs the key flags to the emptied heldKeys
    haptics.stop();   // else rumble runs on up to 5 s (#11002)
    lookMouseOff();
    clearRemoteControls();   // paired remotes may take control again with their next fresh sample
    remoteWas = false;       // a blur is not a link loss: no onPadLost edge for a phone that is still sending
    // padPrevButtons is deliberately KEPT: emptying it on a window blur made
    // every button merely held across the blur a rising edge on the next poll
    // (boost toggled, a gear grabbed, the camera cycled). The next poll
    // re-seeds it from the pad as it always has.
    padMenu.reset();
  }

  /* THE EDGE LATCHES NEED EMPTYING WHILE NOBODY IS READING THEM.
     poll() runs BEFORE the paused gate in the game loop, deliberately, so the
     pad's Start button can un-pause — but every other edge it records
     (boost/overtake/aero/shift/camera) is written with nothing on the other end
     to consume it. Mash a pad in the pause menu or the standings and the whole
     handful fires at once on the first frame after RESUME: boost spent, a gear
     grabbed, the camera somewhere else. Clearing is right rather than
     not-recording, because the pad is polled, not evented — skipping the read
     would also skip the edge bookkeeping and turn a button HELD across the
     pause into a fresh press on resume. */
  /* THE DRIVE EDGES ALONE, at lights-out (game.js). Every consumer of these
     runs only once the car steps, so a press during the countdown stayed latched
     and fired on the first green frame: RECOVER re-placed the car at rescue
     speed, a shift-up started it in 2nd. Camera and radio are left alone —
     those work on the grid and are consumed there. The mirror is NOT one of them:
     it is only consumed in state "race", so a grid press waited for green. */
  function clearDriveEdges() {
    boostTogglePending.length = 0;
    clearShifts();
    keyTaps.clear();
    // Mirror is only consumed once the race is running, so a grid press would toggle it at green.
    clearEdge(DRIVE_EDGE_IDS);
  }
  function clearEdges() {
    clearDriveEdges();
    clearEdge(VIEW_EDGE_IDS);
    padCamDownAt = -1;
  }

  function debugState() {
    const latched = _navLatch;
    _navLatch = -1;   // the readout asks the layers live (see navBlocksTouch)
    try { return debugStateNow(); } finally { _navLatch = latched; }
  }
  function debugStateNow() {
    const active = document.activeElement;
    const tag = active && active.tagName || "";
    const interactive = isInteractive(tag, active);
    const hudControl = isHudControl(active);
    return {
      steerMode,
      gate: { anyOpen: !!menuOverlayOpen(), typing: interactive && !hudControl, hudControl,
              focus: { id: active && active.id || null, tag, editable: !!(active && active.isContentEditable) } },
      key: { left: keyLeft, right: keyRight, throttle: keyThrottle, brake: keyBrake },
      btn: { throttle: btnThrottle, brake: btnBrake, left: btnSteerLeft, right: btnSteerRight,
             throttleVal: btnThrottleVal, brakeVal: btnBrakeVal, steerVal: btnSteerVal,
             leftVal: btnSteerLeftVal, rightVal: btnSteerRightVal },
      adaptiveButtons: adaptiveMix,
      adaptiveMix,
      speedStd: currentSpeedStd(),
      steerSpeedRef: steerSpeedRef(),
      rateIn: digitalRateIn(),
      rateOut: digitalRampOut ?? KEY_RAMP_OUT,
      pad: { connected: padConnected, steer: padSteer, throttle: padThrottle, brake: padBrake },
      touchSteer,
      touchActive: !!activeTouch,
      touchRangePx: touchRangePx(),
      touchRangeFrac,
      touchSpeedMix,
      touchSpeedScale: touchSpeedScale(),
      dragMinCutoff,
      analogTrim: Object.assign({}, analogTrim),
      analogSpeedMix,
      analogSpeedGain: analogSpeedGain(),
      padDeadzone: effectivePadDeadzone(padIsWheel),
      padSaturation,
      padRestOffset,
      padSteerAnalog,
      padAxisMap: getPadAxisMap(),
      hapticScale: haptics.scale(),
      lookingBack: lookingBack(),
      remote: { owner: remoteOwner, active: remoteActive(), steers: remoteSteers(), roll: tiltRaw, stick: remStick ? remSteer : null,
                thr: remThr, brk: remBrk, held: remHeld,
                ageMs: remoteMs ? Math.round(nowMs() - remoteMs) : null },
      canvasTouches: touches.size,
      holdPointers: holdButtons.pointerCounts(),   // pressed-pointer count per hold button
      throttle: throttle(),
      braking: braking(),
      throttleLevel: throttleLevel(),
      brakeLevel: brakeLevel(),
    };
  }

  return {
    init,
    reset,
    invalidateRemoteDrive,
    remoteDriveGeneration: () => remoteDriveGen,
    keyAction, keyBindings, setKeyBinding, clearKeyBinding, setKeyMap, getKeyMap, resetKeys, keysAreDefault, keyLabel, refreshPauseBtnTitle, keyboardSeen, activeInputSource,
    padBindings, setPadBinding, clearPadBinding, setPadMap, getPadMap, resetPad, padsAreDefault, padLabel, padReserved, padCapture, padPresent,
    debugState,
    poll,
    clearReleasedSteering,
    rumble,
    requestGyro,
    gyroRequestId: () => gyroRequestGeneration,
    calibrate,
    steer,
    sample,
    throttle,
    braking,
    throttleLevel,
    brakeLevel,
    // Raw on-screen button levels, ungated by menus: the LEARN thumb trainer reads the race buttons over its own layer.
    touchLevels: () => ({ brake: btnBrake ? btnBrakeVal : 0, gas: touchThrottleLevel(), left: btnSteerLeft ? btnSteerLeftVal : 0, right: btnSteerRight ? btnSteerRightVal : 0 }),
    consumeBoostToggle: () => boostTogglePending.shift() === 1,
    consumeOvertake: () => takeEdge("overtake"),
    consumeAeroToggle: () => takeEdge("aero"),
    consumeShiftUp: () => takeShift("shiftUp"),
    consumeShiftDown: () => takeShift("shiftDown"),
    consumeCameraCycle: () => takeEdge("camera"),
    consumeCameraMenu: () => takeEdge("cameraMenu"),
    consumeRecover: () => takeEdge("recover"),
    requestRecover: fire("recover"),   // pause card RECOVER CAR: touch has no R key
    consumeRadio: () => takeEdge("radio"),
    consumeMirror: () => takeEdge("mirror"),
    lookingBack,
    lookStick,
    lookMouseHeld,
    consumeLookMouse,
    lockEscape, unlockEscape, lockLandscape, unlockLandscape,
    tiltActive,
    REMOTE_EDGE_NAMES: Object.freeze(Object.keys(REMOTE_EDGES)), REMOTE_HELD, DEVICE_CHANNELS,
    // remoteCamera is a TEST SEAM (no production reader; poll() feeds photoCamera.setRemoteCameraInput itself):
    // tests/unit/phone-pad.test.mjs reads the held camera contacts through it (#12629).
    remoteSample, remoteEvent, remoteLost, remoteActive, remoteSteers, remoteCamera, remoteControlContext, phoneTiltAvailable, phoneTouchSteerAvailable, setRemoteHaptics,
    bindPhotoCamera: (camera) => { photoCamera = camera; },
    simTilt,
    simTiltReset,
    oneEuroStep,                // pure One-Euro step behind the tilt and drag filters (tests/unit/digital-steer.test.mjs)
    steerToTilt,
    setSteerMode,
    setAdaptiveButtons,
    setSteerSpeedRef,
    setSteerExpo,
    setSteerTuneSource,
    setSpeedStd,
    setSpeedProvider,
    setTimeScale,
    setTiltSensitivity,
    setTiltSmoothing,
    setTiltDeadzone,
    setTouchRange,
    setTouchSpeedMix,
    setDragSmoothing,
    setAnalogTrim,
    setAnalogSpeedMix,
    setPadDeadzone,
    setPadPedalDeadzone,
    setPadSaturation,
    setKeyRampIn,
    setKeyRampOut,
    setReplayPad(fn) { replayPad = fn; },
    setHaptics,
    setTriggerHaptics,
    triggerRumbleSupported,
    vibrate,
    hapticsSupported,
    setPedalSlide(m) { pedalSlide = m === "ease" ? "ease" : "instant"; return pedalSlide; },
    pedalSlide: () => pedalSlide,
    setThrottleLatch(on) {
      throttleLatch = !!on;
      // Touch GAS latch is a pedal switch; keyboard/pad use holdMode TOGGLE instead (#14957).
      if (!touchDrivingControls()) {
        holdMode = InputBindings.parseHoldMode({ ...holdMode, throttle: on ? "toggle" : "hold" });
        clearDriveToggles();
      }
      throttleLatched = false; latchArmPid = null; btnThrottle = false; paintLatch();
    },
    setHoldMode(m) {
      holdMode = InputBindings.parseHoldMode(m); clearDriveToggles();
      window.dispatchEvent?.(new Event("apexholdmodechange"));   // Help wording
    },
    getHoldMode: () => InputBindings.parseHoldMode(holdMode),
    // Every race starts OFF: touch latch + keyboard/pad toggles from the last race.
    dropLatch() {
      clearDriveToggles();
      undoLatchArm();
    },
    // GAS stays on after a lift: the touch latch, or a keyboard/pad TOGGLE (#14564). Only another press ends it.
    throttleLatched: () => throttleLatched || keyThrottleToggle || padThrottleToggle,
    primeHaptics,
    setPadLabelMode, padLabelMode: padLabelModeOf,
    controllerProfile: () => deviceProfiles ? deviceProfiles.current() : null,
    resetControllerProfile,
    setPadAxisMap, getPadAxisMap, padAxesAreDefault, beginAxisCapture, armPadCalibration, calibratePad, padCalibrationOwner, parkedPadPreview, padRest, setPadRest, padRestStore,
    getPadDeadzone,
    touchControlsNeeded, controlDevice, touchDrivingControls,
    physicalPadAvailable: () => physicalPadAvailable,
    pickPad,
    onPointerKindChange,
    clearEdges, clearDriveEdges, clearShifts,
    get padConnected() { return padConnected; },
    get gyroSeen() { return localTiltFresh(); },
    get gyroDenied() { return gyroDenied; },
    get gyroHardDenied() { return gyroHardDenied; },
    // True once init() has finished wiring listeners. Specs wait on ready() —
    // see the ready declaration. Not cleared by reset(); a page load is one init.
    ready: () => ready,
    // Exported for js/camera/photo-cam.js, whose hold buttons capture the pointer
    // the same way and need the same "was the button taken away?" test.
    holdTargetGone,
    // Read-only tilt-tuning state (for tests / diagnostics).
    get maxTilt() { return MAX_TILT; },
    get deadzone() { return DEADZONE; },
    get minCutoff() { return OE_MIN_CUTOFF; },
  };
})();
