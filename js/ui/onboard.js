/* Apex 26 — first-run COACH MARKS: four one-shot prompts (brake, overtake, active aero,
   energy harvest clip) shown through the existing #announce channel the first time each
   situation actually arises, worded for the control the player is really using.
   Ahead of them: HOLD GAS, until the throttle is first used.
   Onboard.create(G, lineApi). Read-only — it never touches the car. */
"use strict";

const Onboard = (function () {
  const KEY = "onboarded";      // store adds the apex26. prefix
  // The races the marks have had, persisted beside the bitmask: it was session
  // memory, so RACES_MAX "two races and the player has seen enough" restarted
  // at every page load and an unseen mark could still appear a month in.
  const RACES_KEY = "onboardRaces";
  // races at REPEAT CONTROL REMINDERS: re-armed marks get RACES_MAX more
  const RACES_BASE_KEY = "onboardRaceBase";
  const CONTROLS = 7;           // brake | ot | aero
  const MARKS = ["brake", "ot", "aero", "harvest"];
  const BIT = { brake: 1, ot: 2, aero: 4, harvest: 8 };
  const ALL = 15;
  // #13579 FIRST LAP: bit 16 of the same exported mask says the cold-start START DRIVING choice is settled
  // (js/ui/first-lap.js). It is no coach mark: done() masks it out, and both resets keep it.
  const FIRST_LAP = 16;
  // HOLD GAS: this player has pressed the throttle once, on any device. Not a one-shot mark: the line stays up
  // until the press, and done() ignores it (a player who has seen every other mark found the pedal long ago).
  const GAS = 32;
  // THE CONTROL EDITOR TIP (#16354), once, to a touch player who has finished a race. EDITOR_DUE is set at the first
  // race a profile starts, so a player with races behind them never owes it; EDITOR says it was shown. Neither is a
  // coach mark: done() ignores both, and REPEAT CONTROL REMINDERS leaves them alone.
  const EDITOR = 64, EDITOR_DUE = 128;
  // The button's own name on SETTINGS › CONTROLS (js/ui/dock-layout.js; pinned in tests/unit/onboard.test.mjs).
  const EDITOR_TIP = "MOVE YOUR BUTTONS — SETTINGS › CONTROLS › REPOSITION TOUCH CONTROLS";
  const PACK_FULL = 0.97;
  const GAP = 8;                // s between marks — never two at once
  const RETRY = 1;              // s before a mark the banner refused is offered again
  const RACES_MAX = 2;          // after two races the player has seen enough
  const URGENT = 0.35;          // 0..1: how late the braking is when the brake mark speaks
  const LEAD_S = 1;             // s ahead the brake mark reads the driving line, so the words land before the zone
  const TAIL = {
    brake: "into the corner",
    ot: "you are close enough to use it",
    aero: "you can open it now",
    harvest: "a full battery stops harvesting, so spend some",
  };

  /** Broadcast-only: mirrors the 2026 PU harvest clip gate in js/audio/engine.js
   * (pack full + part throttle or lift-and-coast at pace). Reads player reports. */
  function harvestClipCue(p, vTopFn) {
    if (!p || p.deploying || (p.otT > 0)) return false;
    const e = p.energy;
    if (!(e > PACK_FULL)) return false;
    const vT = vTopFn ? vTopFn() : PaceMath.V_FALLBACK;
    const v = p.speed || 0;
    if (v < vT * 0.35) return false;
    const thr = p.throttleDemand != null ? p.throttleDemand : 0;
    const brk = p.brakeDemand != null ? p.brakeDemand : 0;
    if (thr > 0.1 && thr < 0.72 && brk < 0.12) return true;
    if (thr <= 0.05 && brk < 0.12 && v > vT * 0.25) return true;
    return false;
  }

  /* THE PROMPT MUST NAME THE CONTROL THIS PLAYER ACTUALLY HAS, and until now
     it named the control the game shipped with — which is not the same thing,
     and was not even accurate: the aero mark read "ACTIVE AERO — A" for a
     control bound to Z, so the one prompt whose whole job is to teach a button
     taught the wrong one. Rebinding made all three wrong at once, because the
     strings were literals.
     Read the live map instead. HOW TO PLAY has been rewritten from
     Input.keyBindings() since the rebinding UI shipped (js/ui/key-binds.js);
     this is the same source, so the two can no longer disagree.
     A PAD is asked for by name too: its face buttons are not the keyboard's,
     and a player holding one is not looking for a letter. */
  const ACTION_OF = { brake: "brake", ot: "overtake", aero: "aero" };
  function codeFor(action) {
    if (typeof Input === "undefined" || !Input.keyBindings) return null;
    const row = Input.keyBindings().find((a) => a.id === action);
    if (!row) return null;
    const codes = row.codes.filter(Boolean).map((c) => Input.keyLabel(c));
    return codes.length ? codes.join(" OR ") : null;
  }
  function padFor(action) {
    if (typeof Input === "undefined" || !Input.padBindings) return null;
    const row = Input.padBindings().find((a) => a.id === action);
    if (!row) return null;
    const first = row.codes.find((c) => c != null);
    return first == null ? null : Input.padLabel(first);
  }
  function inputKind() {
    if (typeof Input !== "undefined" && Input.activeInputSource) return Input.activeInputSource();
    return typeof Input !== "undefined" && Input.touchControlsNeeded && Input.touchControlsNeeded() ? "touch" : "keyboard";
  }
  function verb(key) {
    if (key === "harvest") return "ENERGY FULL — DEPLOY ON STRAIGHTS";
    const gas = key === "gas", action = gas ? "throttle" : ACTION_OF[key];
    const touch = !!(typeof Input !== "undefined" && Input.touchControlsNeeded && Input.touchControlsNeeded());
    const NOUN = { brake: "BRAKE", ot: "OVERTAKE", aero: "ACTIVE AERO" }[key];
    const source = inputKind();
    if (source === "phone" || source === "touch" || (source !== "keyboard" && source !== "controller" && touch)) {
      if (gas) return "HOLD GAS";
      return key === "brake" ? "TAP AND HOLD BRAKE" : (key === "ot" ? "TAP OVERTAKE" : "TAP AERO");
    }
    const k = source === "controller" ? padFor(action) : codeFor(action);
    if (gas) return k ? `HOLD ${k} FOR GAS` : "HOLD GAS";
    return k ? `${NOUN} — ${k}` : NOUN;
  }

  let refresher = null, gasLine = () => "";
  /** The hand-over's words (js/race/flying-start.js): "HOLD GAS" for this device, or "" when there is nothing to teach. */
  function holdGas() { return gasLine(); }
  function resetControlsRefresher() {
    if (!refresher) return false;
    refresher();
    return true;
  }

  /** BRAKE CUE off (it ships off): the brake mark's own urgency, for the ONE-TIME mark only (#15213). The driving
   * line's braking profile LEAD_S ahead, and only where that profile is falling: a car quicker than the line out
   * of a corner is not braking late. A prompt: no sound, no vibration, nothing on the car (docs/PHYSICS.md
   * §Curvature channels, the brake-cue row). */
  function lineUrgency(p, lineApi) {
    if (!lineApi || !p.human) return 0;
    DrivingLine.prepare(lineApi());
    const v = Math.abs(p.speed || 0), at = p.s + v * LEAD_S;
    return DrivingLine.speedAt(at) < DrivingLine.speedAt(p.s) ? DrivingLine.cue(v, at) || 0 : 0;
  }

  /** lineApi(): what DrivingLine builds from for the circuit being raced (js/game.js drivingLineApi). */
  function create(G, lineApi) {
    Log.info("ui", "Onboard.create");
    const { store } = G;
    let shown = 0;          // bitmask, loaded lazily so a fresh store is not read at eval
    let loaded = false;
    let races = 0;
    let raceBase = 0;       // races at the last REPEAT CONTROL REMINDERS
    let cool = 0;           // s until the next mark may show (the brake mark waits only for a line still up)
    let retry = 0;          // s until a refused line is offered again
    let lastState = "";
    let finished = false;   // a race was finished this session: the editor tip may show
    let gasSaid = false;    // said aloud this session: from then on the card is only kept up, silently

    function load() {
      if (loaded) return;
      loaded = true;
      const v = store.get(KEY, 0);
      shown = Number.isInteger(v) ? v : 0;
      const r = store.get(RACES_KEY, 0);
      races = Number.isInteger(r) && r > 0 ? r : 0;
      const b = store.get(RACES_BASE_KEY, 0);
      raceBase = Number.isInteger(b) && b > 0 && b <= races ? b : 0;
    }
    function done() {
      load();
      return (shown & ALL) === ALL || races - raceBase > RACES_MAX;
    }

    function save(bit) {
      shown = store.get(KEY, shown) | bit;   // re-read: another tab may have set a bit
      store.set(KEY, shown);
    }

    const owesTip = () => (shown & (EDITOR | EDITOR_DUE)) === EDITOR_DUE;
    /** Offered in the wait after the flag. A banner still busy when the results come leaves it for the next race. */
    function editorTip() {
      if (!finished || !owesTip() || inputKind() !== "touch"
        || LazyBundles.live()?.wantAgentSurface()) return false;
      if (G.announce(EDITOR_TIP, 5, "coach") === false) { retry = RETRY; return false; }
      save(EDITOR);
      cool = GAP;
      Log.info("ui", "Onboard editor tip");
      return true;
    }

    function fire(key) {
      load();
      if (shown & BIT[key]) return false;
      // SEEN ONLY ONCE THE BANNER TOOK IT. announce() drops "coach" lines on
      // the TV cameras and on a full queue and says so (false); the bit used to
      // be saved first, so a first race watched on a TV camera spent the marks
      // unseen, for good. A refusal leaves the mark armed and retries after a
      // beat, not per frame.
      if (G.announce(`${verb(key)} — ${TAIL[key]}`, 2.5, "coach") === false) { retry = RETRY; return false; }
      save(BIT[key]);
      cool = GAP;
      Log.info("ui", `Onboard ${key}`);
      return true;
    }

    function gasFound() {
      if (!(shown & GAS) && Input.throttle()) save(GAS);
      return !!(shown & GAS);
    }
    // Not on a harness or dev page, as js/ui/title-flow.js does for the first-lap card: specs race with nobody on the pedals.
    const needsGas = () => !done() && !gasFound() && !G.recordControls().autoThrottle
      && !LazyBundles.live()?.wantAgentSurface();
    gasLine = () => {
      if (!needsGas()) return "";
      gasSaid = true;
      return verb("gas");
    };

    // One call per frame from the game loop, before the pause gate. Everything
    // it reads is a REPORT (brake-cue or driving-line urgency, the overtake arm flag the HUD
    // draws, the car's active-aero arm state), so nothing here can reach the
    // car (docs/PHYSICS.md: broadcast-only).
    function tick(dt) {
      if (G.state !== lastState) {
        // A red-flag grid restart also runs count -> race and must not
        // burn one of the two races these marks get. A genuine start has the
        // race clock at zero; a restart resumes the clock the flag stopped.
        if (G.state === "race" && lastState === "count" && !(G.raceT > 1) && !done()) {
          if (!races) save(EDITOR_DUE);
          races++; store.set(RACES_KEY, races);
        }
        lastState = G.state;
        gasSaid = false;
      }
      // PAUSED is not racing: a mark fired under the pause card is consumed unseen.
      if (G.state !== "race" || G.paused) return false;
      const p = G.player, over = done();
      if (G.session === "race" && p?.human && p.finished && !p.retired) finished = owesTip();
      if (over && !finished) return false;
      const found = gasFound();   // before the gates below: a short press under a race message still counts
      // Spend the gap and keep going in the SAME tick when it runs out — a
      // frame with a 9 s dt (a resumed tab) must not eat the mark as well.
      if (cool > 0) cool = Math.max(0, cool - (dt || 0));
      if (retry > 0) retry = Math.max(0, retry - (dt || 0));
      if (retry > 0) return false;
      if (!p || p.retired || G.announceBusy) return false;
      if (p.finished) return editorTip();
      if (over) return cool <= 0 && editorTip();
      // HOLD GAS holds every other mark back: none of them helps a car that is only coasting. While the AI drives
      // the run-up the demand is its own, so nothing is said until the hand-over.
      if (!found && !(p.human && p.throttleDemand > 0) && needsGas()) {
        if (!p.human || cool > 0) return false;
        if (G.announce(verb("gas"), 2.5, "coach", () => !gasFound(), gasSaid) === false) { retry = RETRY; return false; }
        return (gasSaid = true);
      }
      if (!(shown & BIT.brake)) {
        const bc = typeof BrakeCue !== "undefined" && BrakeCue.debug ? BrakeCue.debug() : null;
        if ((bc && bc.on ? bc.urgency : lineUrgency(p, lineApi)) > URGENT) return fire("brake");
      }
      // Below the brake mark: active aero arms on the run to Turn 1, and its gap would talk over the first zone.
      if (cool > 0) return false;
      if (!(shown & BIT.ot) && p.otArmed && !(p.otT > 0)) return fire("ot");
      // Wait for the ARM, not the distance: up to 250 m before the zone xArmed
      // is still false and game.js discards the toggle in the same frame (`if
      // (!c.xArmed) c.xOn = false`), so a distance trigger taught a press that
      // does nothing. Read aeroX, the flap's travel, never the xOn switch (the
      // flat rule in docs/PHYSICS.md), so a prompt cannot land while the flaps
      // are opening. In auto mode the game opens the wing itself and the
      // button is hidden, so naming a control there is worse than silence.
      if (!(shown & BIT.aero) && G.raceAeroMode !== "auto") {
        if (p.xArmed && !(p.aeroX > 0.02)) return fire("aero");
      }
      if (!(shown & BIT.harvest) && harvestClipCue(p, G.vTop)) return fire("harvest");
      return editorTip();
    }

    function reset() {
      const keep = store.get(KEY, 0);
      shown = Number.isInteger(keep) ? keep & FIRST_LAP : 0;
      races = 0;
      cool = retry = 0;
      raceBase = 0;
      loaded = true;
      store.set(KEY, shown);
      store.set(RACES_KEY, 0);
      store.set(RACES_BASE_KEY, 0);
    }
    /** REPEAT CONTROL REMINDERS: re-arm brake/ot/aero only; keep harvest and races. */
    function resetControls() {
      load();
      const cur = store.get(KEY, shown);   // re-read: FirstLap may have set its bit since load()
      shown = (Number.isInteger(cur) ? cur : shown) & ~CONTROLS;
      raceBase = races;
      cool = retry = 0;
      store.set(KEY, shown);
      store.set(RACES_BASE_KEY, raceBase);
    }
    function state() {
      load();
      return { shown, races, done: done() };
    }
    refresher = resetControls;
    return { tick, reset, resetControls, state, MARKS };
  }

  return { create, resetControlsRefresher, holdGas, harvestClipCue, prompt: verb, MARKS, BIT, ALL, FIRST_LAP, GAS, EDITOR, EDITOR_DUE, EDITOR_TIP };
})();
Object.freeze(Onboard);
