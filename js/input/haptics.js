/* InputHaptics: device/remote vibration, controller rumble and capability checks. Factory instances own their state. */
"use strict";

const InputHaptics = (function () {
  // Touch motor and the guarded buzz. Desktop Chrome has navigator.vibrate and
  // nothing to buzz, so a touch point is required. Chrome throws if the page
  // has never been interacted with; iOS Safari has no vibrate. One definition:
  // the phone page calls these. A miss is silence.
  function nav() { return typeof navigator !== "undefined" ? navigator : null; }
  function navCanVibrate() {
    const n = nav();
    return typeof n?.vibrate === "function" && n.maxTouchPoints > 0;
  }
  // Before the page's first activation Chromium drops the call and logs an [Intervention] (#10996): skip it.
  function buzz(ms) {
    const n = nav();
    if (n?.userActivation && !n.userActivation.hasBeenActive) return;
    try { n?.vibrate?.(ms); } catch (_) { /* advisory */ }
  }
  function create({ clamp, activePad, padConnected, remoteActive, remoteHaptics, now }) {
    let hapticScale = 1;
    function setHaptics(v) {
      if (!Number.isFinite(v)) return;
      const next = clamp(v, 0, 1);
      if (next === hapticScale) return;
      hapticScale = next;
      if (!next) clearMix();
      else if (pulses.length) mixDirty = true;
    }
    // TRIGGER HAPTICS (L2/R2 motors via "trigger-rumble"): a separate on/off from
    // the strength slider. Off forces every channel back to dual-rumble grips.
    // Adaptive-trigger RESISTANCE is NOT this — Gamepad API cannot set it (needs
    // WebHID, Chromium only); that path is out of scope. See PLATFORM-INPUT-NOTES.
    let triggerHapticsOn = true;
    function setTriggerHaptics(on) {
      if (triggerHapticsOn === !!on) return;
      triggerHapticsOn = !!on;
      if (pulses.length) mixDirty = true;
    }
    function actuatorHas(a, effect) {
      const effects = a?.effects;
      return typeof effects?.includes === "function" && !!effects.includes(effect);
    }
    // Device vibration, scaled. The try/catch is not optional: Chrome throws if
    // the page has never been interacted with, and iOS Safari has no vibrate at
    // all (WebKit has never shipped it and formally opposes it), so every caller
    // must already survive this doing nothing.
    // Can this device produce ANY haptic? navigator.vibrate is absent from every
    // WebKit (so every iOS browser), and Gamepad.vibrationActuator is false there
    // too — an iPhone can do neither from a web page. The HAPTICS slider says so
    // in its help text, but a control that cannot do anything is better hidden
    // than explained, so steer-tuning.js gates the row on this. Re-read on
    // gamepadconnected and apexhapticschange: a pad or phone can arrive later.
    // polled: take Input.poll()'s last word on a pad instead of a look of our own, for the HUD's
    // per-frame shift cues (#15258). A connect or disconnect event updates padConnected at once.
    function hapticsSupported(polled) {
      // A paired phone can advertise its vibrator. A local vibrator only
      // counts on a touch device, since desktop Chrome has nothing to buzz.
      if (remoteHaptics() || navCanVibrate()) return true;
      if (polled && !padConnected()) return false;
      const pad = activePad();
      return !!(pad?.vibrationActuator || pad?.hapticActuators?.length);   // the Firefox fallback rumble() uses too
    }
    // L2/R2 trigger motors: Chrome/Edge 126+, Opera, Samsung Internet on Win/macOS
    // and Bluetooth Linux/ChromeOS. Not USB-on-Linux, not Android-native, not
    // Safari, not Firefox. Gate the TRIGGER HAPTICS row on this.
    function triggerRumbleSupported() {
      return actuatorHas(activePad()?.vibrationActuator, "trigger-rumble");
    }

    // PRIME the vibrator from a real click. Chromium requires user activation for
    // navigator.vibrate and no longer counts `touchstart` as one — so the first
    // in-race buzz of a session is dropped with a console intervention and every
    // later one works, which reads as "haptics are flaky" rather than "haptics
    // were never armed". One zero-length call from the GO/START click arms it for
    // the frame's lifetime. Safe everywhere: a no-op where vibrate is absent.
    let hapticPrimed = false;
    function primeHaptics() {
      if (hapticPrimed) return;
      hapticPrimed = true;
      buzz(1);
    }

    function vibrate(ms) {
      if (hapticScale <= 0) return;
      const d = Math.round(ms * hapticScale);
      if (!(d > 0)) return;   // NaN (a non-number ms) is not a buzz either
      // The phone that is steering feels the kerb, not the desk the laptop sits on:
      // the host itself stays still while a remote pad owns the buzz.
      const remote = remoteHaptics();
      if (remote && remoteActive()) { try { remote(d); } catch (_) { /* the link's problem */ } return; }
      buzz(d);
    }
    // A one-shot race button's answer where nothing can vibrate (every iPhone): the quiet menu tick (#16354).
    // GameAudio owns the mutes, so a press is silent whenever game sound is.
    function pressClick() {
      if (typeof GameAudio !== "undefined" && !hapticsSupported()) GameAudio.uiTick();
    }
    /* ONE EFFECT PER FRAME PER ACTUATOR — A MIXER, NOT A QUEUE OF RIVALS.
       An actuator plays one effect at a time and a new playEffect() PREEMPTS
       the running one (its promise resolves "preempted"). rumble() used to
       call playEffect directly, and the callers overlap on purpose: a lock-up
       pulses the left trigger every 0.14 s while a kerb pulses the grips every
       0.12 s, so each cut the other short and a braking-zone lock-up on a kerb
       felt like neither. The "trigger-rumble" params carry all four motors
       (strongMagnitude, weakMagnitude, leftTrigger, rightTrigger), so every
       channel can ride ONE effect.
       rumble() records a PULSE (channel motor, magnitude, end time). The first
       pulse of a frame plays at once (no added latency); later ones that frame
       mark the mix dirty and flush() — run by Input.poll() at the top of every
       frame — plays the SUM: the strongest live pulse per motor, for as long as
       the longest lasts, re-emitted when a shorter one ends. So at most one
       playEffect per frame, and nothing is cut short by its neighbour.
       The promise: "preempted" by our OWN newer effect is the design; one
       preempted by anything else (another page, a reset) with pulses still
       live re-plays them next frame. A rejection is always caught — an
       unhandled one paints index.html's full-screen overlay — and
       NotSupportedError on trigger-rumble folds the triggers into the grips
       for that actuator from then on.
       https://developer.mozilla.org/en-US/docs/Web/API/GamepadHapticActuator/playEffect
       https://w3c.github.io/gamepad/#dom-gamepadhapticactuator-playeffect
       (the spec RECOMMENDS a 5 s ceiling on duration: MIX_MAX_MS). */
    const MIX_MAX_MS = 5000;
    const pulses = [];             // { motor: "strong"|"weak"|"left"|"right", mag, until }
    let mixDirty = false, frameEmitted = false, nextChange = 0, mixSeq = 0;
    let noTrigActuator = null;     // the actuator that refused trigger-rumble
    const clockMs = typeof now === "function" ? now : () => 0;
    let lastActuator = null, lastPadId = null, padIndex = null, kerbPhase = false;
    let gapSince = null;   // a null pad snapshot holds the mix 250 ms (#10473)
    // Trigger motors are felt weakly below ~0.2: lift the floor so the onset of a lock-up or wheelspin registers.
    const trigFeel = (m) => (m > 0 ? Math.min(1, 0.2 + 0.8 * m) : 0);
    function clearMix() {
      pulses.length = 0;
      mixDirty = false;
      nextChange = 0;
      padIndex = null;
      gapSince = null;
      ++mixSeq; // an older effect resolving "preempted" cannot resurrect it
      const a = lastActuator;
      lastActuator = null; lastPadId = null;
      if (!a) return;
      try {
        const p = typeof a.reset === "function" ? a.reset() : typeof a.playEffect === "function"
          ? a.playEffect("dual-rumble", { duration: 0, strongMagnitude: 0, weakMagnitude: 0 }) : a.pulse(0, 0);
        p?.catch?.(() => {});
      } catch (_) { /* stopping an unavailable actuator is best-effort */ }
    }
    // A spare may keep padConnected true. Only the pad that owns this mix can clear it.
    function disconnect(pad) {
      if (pad && pad.index === padIndex) clearMix();
    }
    // Another device at the same index (a swap inside the null-snapshot gap): lastActuator is not this pad's (#10500).
    // The id must differ too, so an engine that re-wraps one pad's actuator per snapshot never reads as a swap.
    const swapped = (pad) => !!lastActuator && pad.id !== lastPadId &&
      lastActuator !== pad.vibrationActuator && lastActuator !== pad.hapticActuators?.[0];
    function addPulse(motor, mag, until) { if (mag > 0) pulses.push({ motor, mag, until }); }
    // Best-effort rumble on the active pad. channel:
    //   "brake"    → left trigger (lock-up) when trigger-rumble is available
    //   "throttle" → right trigger (wheelspin / rear slide)
    //   "kerb"     → grips, alternating heavy/light strikes (textured)
    //   "handles" / omitted → dual-rumble grip motors (kerbs, contact, wall)
    // Unsupported trigger-rumble, or TRIGGER HAPTICS off, falls back to the grips.
    // Silently no-ops where unsupported — note this is EVERY iOS browser:
    // Gamepad.vibrationActuator is false on Safari iOS, so a paired DualSense
    // cannot rumble from a web page and never will. Callers fire vibrate()
    // alongside, so haptics degrade to nothing rather than to an error.
    function rumble(intensity, ms, channel) {
      if (!hapticScale || !padConnected()) return;
      const mag = clamp(intensity, 0, 1); // scale at emission so pending effects follow Settings
      const dur = Math.min(MIX_MAX_MS, Math.max(0, ms | 0));
      if (!(mag > 0) || !dur) return;
      const pad = activePad();
      if (!pad) return;
      // Bind even deferred pulses to their pad before they enter the mix.
      if (padIndex !== null && (padIndex !== pad.index || swapped(pad))) clearMix();
      padIndex = pad.index;
      const t = clockMs(), until = t + dur;
      if (channel === "brake") addPulse("left", mag, until);
      else if (channel === "throttle") addPulse("right", mag, until);
      else if (channel === "kerb") {
        // KERB TEXTURE: the two grip motors trade the lead each strike (heavy, light, heavy...) so a
        // run over a kerb reads as ribbed, not as the flat buzz of "handles".
        kerbPhase = !kerbPhase;
        addPulse("strong", mag * (kerbPhase ? 1 : 0.4), until); addPulse("weak", mag * (kerbPhase ? 0.35 : 1), until);
      } else { addPulse("strong", mag, until); addPulse("weak", mag * 0.7, until); }
      if (frameEmitted) { mixDirty = true; return; }
      emit(t, pad);
    }
    // Once per frame, from Input.poll(): open the frame and play what changed.
    function flush() {
      frameEmitted = false;
      const t = clockMs();
      prune(t);
      // An unplug clears in disconnect(); a snapshot hole goes through emit's grace.
      const gone = !padConnected();
      if (gone || mixDirty || (nextChange && t >= nextChange)) emit(t, gone ? null : activePad());
    }
    function prune(t) {
      for (let i = pulses.length - 1; i >= 0; i--) if (pulses[i].until <= t) pulses.splice(i, 1);
    }
    // One motor record reused by every emit(): it runs per rumble, so a literal here was one alloc each (#11286 H7).
    const mixMotors = { strong: 0, weak: 0, left: 0, right: 0 };
    function emit(t, pad) {
      mixDirty = false; nextChange = 0;
      prune(t);
      if (!hapticScale || !pulses.length) { gapSince = null; return; }     // the last effect simply runs out
      if (!pad) {
        gapSince ??= t;
        if (t - gapSince < 250) mixDirty = true; else clearMix();
        return;
      }
      // The active snapshot can switch before its disconnect event arrives.
      if (pad.index !== padIndex || swapped(pad)) { clearMix(); return; }
      gapSince = null;
      frameEmitted = true;
      const m = mixMotors;
      m.strong = m.weak = m.left = m.right = 0;
      let first = Infinity, last = 0;
      for (const p of pulses) {
        m[p.motor] = Math.max(m[p.motor], p.mag * hapticScale);
        first = Math.min(first, p.until);
        last = Math.max(last, p.until);
      }
      const duration = Math.max(1, Math.round(last - t));
      if (first < last) nextChange = first;   // a shorter pulse ends: re-mix then
      const a = pad.vibrationActuator;
      const trig = triggerHapticsOn && (m.left > 0 || m.right > 0) && a && a !== noTrigActuator && actuatorHas(a, "trigger-rumble");
      if (!trig && (m.left > 0 || m.right > 0)) {
        // No trigger motors here (or TRIGGER HAPTICS was on when queued and the
        // pad cannot): the grips carry it, as the per-call path always did.
        const tm = Math.max(m.left, m.right);
        m.strong = Math.max(m.strong, tm); m.weak = Math.max(m.weak, tm * 0.7);
        m.left = m.right = 0;
      }
      if (typeof a?.playEffect === "function") {
        lastActuator = a; lastPadId = pad.id;
        const seq = ++mixSeq;
        try {
          const p = trig
            ? a.playEffect("trigger-rumble", { duration, strongMagnitude: m.strong, weakMagnitude: m.weak,
              leftTrigger: trigFeel(m.left), rightTrigger: trigFeel(m.right) })
            : a.playEffect("dual-rumble", { duration, strongMagnitude: m.strong, weakMagnitude: m.weak });
          if (typeof p?.then === "function") {
            p.then((r) => { if (r === "preempted" && seq === mixSeq) mixDirty = true; },
              (e) => { if (trig && a === lastActuator && e?.name === "NotSupportedError") { noTrigActuator = a; mixDirty = true; } });
          }
        } catch (e) { /* a bad receiver can still throw synchronously */ }
        return;
      }
      // Firefox never shipped playEffect and exposes the older, non-standard
      // hapticActuators[].pulse() instead — so without this branch every Firefox
      // player had silent controllers while the code looked like it supported them.
      // It returns a Promise in Gecko too: the try only sees a synchronous throw.
      const legacy = pad.hapticActuators?.[0];
      if (typeof legacy?.pulse === "function") {
        lastActuator = legacy; lastPadId = pad.id;
        try {
          const p = legacy.pulse(Math.max(m.strong, m.weak, m.left, m.right), duration);
          p?.catch?.(() => {});
        } catch (e) { /* same */ }
      }
    }

    return { setHaptics, setTriggerHaptics, hapticsSupported,
      triggerRumbleSupported, primeHaptics, vibrate, pressClick, rumble, flush, disconnect, stop: clearMix, scale: () => hapticScale };
  }

  return { create, navCanVibrate, buzz };
})();
Object.freeze(InputHaptics);
