/* Apex 26 — FALSE START (FIA 2026 SR B5.11.1; js/race/sporting-regs.js): throttle
   at green or a launch faster than the minimum reaction window. Grid physics stay
   locked until lights-out — detection runs at green and in the first REACT_S of
   the race. One `create(G, deps)`; the module never reaches into game.js. */
"use strict";

var JumpStartPenalty = (function () {
  /** deps: autoThrottle, inputOf, launchT0, soundOn, isQuali, isTimeTrial */
  function create(G, deps) {
    const autoThrottle = deps.autoThrottle;
    const inputOf = deps.inputOf;
    const launchT0 = deps.launchT0;
    const soundOn = deps.soundOn;
    const isQuali = deps.isQuali;
    const isTimeTrial = deps.isTimeTrial;

    // The car on this screen. `local` is the field (game.js setCarRole); `isPlayer`
    // is its alias. A remote human is `human` without either, and the host's
    // auto-throttle must not fine or exempt that rival (VS FRIEND, #10867).
    function localHuman(c) {
      return !!(c && c.human && (c.local || c.isPlayer));
    }

    function standingRace() {
      // An armed PRACTICE session is unscored (#6612): no false-start fine, no grid cue.
      return G.session === "race" && !G.practice && !isQuali() && !isTimeTrial();
    }

    function throttleLevel(c) {
      if (!localHuman(c)) return 0;
      if (autoThrottle()) return 0;
      const inp = inputOf(c);
      if (inp) return inp.throttle ? (inp.throttleLevel ?? 1) : 0;
      return Math.max(0, Input.throttleLevel());
    }

    function fine(c) {
      if (!c || c.jumpStartFined || c.retired || c.finished || !standingRace()) return;
      c.jumpStartFined = true;
      const penS = SportingRegs.JUMP_START_PEN_S;
      SportingRegs.addPenalty(c, "false-start", penS, SportingRegs.JUMP_START_WHY);
      Log[c.isPlayer ? "info" : "debug"]("game", "Jump start car=" + c.code + " +" + penS + "s total=" + c.penalty + "s");
      if (!c.isPlayer) return;
      G.resultT = 0;
      G.announce("+" + penS + "s FALSE START", 2.5, "penalty-hit");
      if (soundOn()) GameAudio.penalty();
    }

    function tickAtGreen(c) {
      const track = G.track;
      if (!track || !c || c.jumpStartFined || c.retired || c.finished || !standingRace()) return;
      if (localHuman(c) && SportingRegs.jumpStartEarlyThrottle(throttleLevel(c), autoThrottle())) fine(c);
    }

    function tickReaction(c) {
      const track = G.track;
      if (!track || !c || c.jumpStartFined || c.retired || c.finished || !standingRace()) return;
      const t = G.raceT - launchT0();
      if (t > SportingRegs.JUMP_START_REACT_S) return;
      const vRef = G.vTop();
      if (c.human && !localHuman(c)) return;
      if (localHuman(c)) {
        // The assist launches at green itself; a fast build must not fine it.
        if (!autoThrottle() && SportingRegs.jumpStartFastLaunch(t, c.speed || 0, vRef)) fine(c);
      }
      // No AI branch (#14176): AiStart.launchMul is 0 before the car's own react, so an AI
      // can never launch early; speed inside the window is contact, not a false start.
    }

    // THE GRID CUE (#5775 R7). The fine is for throttle held AT lights-out while the
    // car is locked on the grid, and nothing on the grid said so: the player found out
    // from the +5 s. While the lights count and the throttle that WOULD be fined is
    // held, the engineer says lift — once per hold, the card dropped from the queue
    // once it is released. cueUp() reports (and forgets) that it was shown, so the
    // caller can clear it off the screen at lights-out instead of holding LIGHTS OUT!
    // behind the card's 3 s floor.
    const GRID_CUE = "LIFT — WAIT FOR LIGHTS";
    // THROTTLE = LATCH (touch) and TOGGLE (keyboard, pad) hold the gas with nothing pressed, so "lift" fixes nothing:
    // only a second tap does (#14483, #14564).
    const LATCH_CUE = "TAP GAS OFF — WAIT FOR LIGHTS";
    const gridCue = (c) => (!inputOf(c) && Input.throttleLatched?.() ? LATCH_CUE : GRID_CUE);
    // Both latches hold the CAR, not a flag (#11846 R2): this instance outlives a race, and a quit or restart
    // mid-countdown with the throttle still held never released them. makeCars() builds new cars each race,
    // so a latch from the last grid never matches this one's player and the cue is offered again.
    let cueHold = null, cueShown = null;
    function heldOnGrid(c) {
      return !!c && c.human && !c.jumpStartFined && !c.retired && standingRace()
        && SportingRegs.jumpStartEarlyThrottle(throttleLevel(c), autoThrottle());
    }
    function tickGrid(c) {
      if (cueShown && cueShown !== c) cueShown = null;
      if (!heldOnGrid(c)) { cueHold = null; return; }
      if (cueHold === c || !c.isPlayer) return;
      cueHold = G.announce(gridCue(c), 1.5, "penalty-warn", () => heldOnGrid(c)) ? c : null;
      // A refused offer (full banner queue) leaves an earlier card of this hold on screen: keep it shown (#11971 R1).
      if (cueHold) cueShown = cueHold;
    }
    function cueUp() { const u = !!cueShown; cueShown = null; cueHold = null; return u; }

    function reactWindowOpen() {
      return G.raceT - launchT0() <= SportingRegs.JUMP_START_REACT_S;
    }

    return { tickAtGreen, tickReaction, reactWindowOpen, tickGrid, cueUp, GRID_CUE };
  }

  return { create };
})();
Object.freeze(JumpStartPenalty);
