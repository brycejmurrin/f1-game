/* GameAudioCues: the assist-gated one-shot cues (brake click train, drive brake tone, corner call). create(host) reads the live blip, sfxOk and now service functions; reset() drops the clock stamps of a closed context. */
"use strict";

var GameAudioCues = (function () {
  function create(host) {
    const { blip, sfxOk, now } = host;
    let cueT = 0, cueFired = 0, cueU = 0; // braking-cue: next blip due, blips emitted, live urgency
    // BRAKE CUE: same click every time — the SIGNAL is the pulse rate, not pitch
    // (docs/research/DRIVING-CONTROLS-RESEARCH.md, Forza BDA). `urgency` drives
    // the RATE, so every level shares the voice: one 520 Hz click, whatever the
    // urgency.
    //
    // Forza's wording is the spec — "at its fastest speed, players may need to
    // fully engage the brakes, while a slower rate may mean you only need to let
    // up on the throttle a little" — so the interval closes from 0.4 s at the
    // foot of the ramp to 0.07 s at the top, where it stops reading as separate
    // clicks. A pitch ramp is what that research explicitly warns against,
    // because it conflates "a corner is coming" with "how much car you need".
    //
    // Built as a blip train and not a held tone: a sustained node has to be torn
    // down on pause, on rebuildCtx() and on every mode change, and all three
    // failures are silent. A train that simply stops being scheduled cannot leak
    // a stuck tone into a paused game.
    //
    // u <= 0 stands the layer down AND resets the clock, so no backlog is banked
    // while the player is on the pace — the overrun crackle above learned that
    // the hard way (`if (t > overrunT) overrunT = t`).
    function assistPlaybackQuiet() {
      return typeof RealRace !== "undefined" && RealRace.isWatch && RealRace.isWatch();
    }
    function brakeCue(urgency) {
      cueU = urgency > 0 ? Math.min(urgency, 1) : 0;
      if (!cueU || !sfxOk() || assistPlaybackQuiet()) { cueT = now(); return; }
      const t = now();
      if (t < cueT) return;
      blip(520, "square", 0.07, 0.003, 0.045);
      cueFired++;
      cueT = t + (0.4 + (0.07 - 0.4) * cueU);
    }

    // Assist-gated AUDIO DRIVING CUES (js/audio/driving-cues.js). Distinct from
    // brakeCue's 520 Hz square train — a softer triangle so two assists on at
    // once do not read as one confused beep. Own clock (driveCueT).
    let driveCueT = 0, driveCueFired = 0, cornerCallFired = 0;
    function driveBrakeTone(urgency) {
      const u = urgency > 0 ? Math.min(urgency, 1) : 0;
      if (!u || !sfxOk() || assistPlaybackQuiet()) { driveCueT = now(); return; }
      const t = now();
      if (t < driveCueT) return;
      blip(380, "triangle", 0.09, 0.004, 0.06);
      driveCueFired++;
      driveCueT = t + (0.45 + (0.09 - 0.45) * u);
    }
    // +k = LEFT turn (AGENTS.md). Two pitches, never speech / announce.
    function cornerCall(side) {
      if (!sfxOk() || assistPlaybackQuiet()) return;
      const left = side === "L" || side === 1 || side === "left";
      blip(left ? 620 : 480, "sine", 0.11, 0.005, 0.10);
      cornerCallFired++;
    }

    // The gates hold now() stamps from a closed context's clock; left in place the
    // new near-0 clock stays under them and the cues are mute (#6886 row 3).
    function reset() { cueT = 0; driveCueT = 0; }
    function brakeCueState() { return { fired: cueFired, urgency: +cueU.toFixed(3), nextAt: +cueT.toFixed(3), now: +now().toFixed(3) }; }
    function driveCueState() {
      return {
        brakeFired: driveCueFired, callFired: cornerCallFired,
        nextAt: +driveCueT.toFixed(3), now: +now().toFixed(3),
      };
    }
    return { brakeCue, assistPlaybackQuiet, driveBrakeTone, cornerCall, reset, brakeCueState, driveCueState };
  }
  return { create };
})();
Object.freeze(GameAudioCues);
