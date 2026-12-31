/* Touch appearance and action gestures mount with the race HUD or the paired phone. */
const TouchButtonActions = (() => {
  "use strict";
  const activePresses = new Map();   // cancelPress -> strayLift, one entry per control mid-gesture
  const cancelAll = () => { for (const cancel of activePresses.keys()) cancel(); };
  if (typeof document !== "undefined" && document.addEventListener) {
    // WebKit can finish every contact without delivering pointerup or cancel.
    const noFingers = e => {
      if (e.touches?.length === 0) for (const cancel of activePresses.keys()) cancel(true);
    };
    document.addEventListener("touchend", noFingers, { capture: true, passive: true });
    document.addEventListener("touchcancel", e => { if (e.touches?.length === 0) cancelAll(); }, { capture: true, passive: true });
    document.addEventListener("visibilitychange", () => { if (document.hidden) cancelAll(); });
  }
  if (typeof window !== "undefined") {
    // A press whose capture was stolen can end off its button, where the control never hears it (#16091).
    const stray = e => { for (const lift of activePresses.values()) lift(e); };
    window.addEventListener?.("pointerup", stray, true);
    window.addEventListener?.("pointercancel", stray, true);
    window.addEventListener?.("blur", cancelAll);
    window.addEventListener?.("pagehide", cancelAll);
    window.addEventListener?.("resize", cancelAll);
    window.addEventListener?.("orientationchange", cancelAll);
    window.screen?.orientation?.addEventListener?.("change", cancelAll);
  }
  function bindControl(el, id) {
    if (!el) return;
    let mode, timingMs, customMs, pointer = null, began = 0, previous = -Infinity, touchClick = false;
    let ticks = null, picker = null, pickerGeneration;
    // Touch contacts down on this control (#9465): a mouse or pen press while one is held must not
    // clear touchClick, or that touch's trailing native click fires the gesture a second time.
    const touches = new Set();
    function cancelPress(onlyDown = false) {
      if (onlyDown && pointer === null) return;
      activePresses.delete(cancelPress);
      picker?.cancel(); picker = null;
      pointer = null; previous = -Infinity;
    }
    const gone = () => el.isConnected === false || el.hidden || el.checkVisibility?.({ visibilityProperty: true }) === false;
    function strayLift(e) {
      if (e.pointerId === pointer && e.target !== el && !el.contains?.(e.target)) cancel(e);
    }
    PedalTravel.watchButtonProfile(id, profile => {
      for (const [field, attribute] of [["idleColor", "idle"], ["pressedColor", "pressed"]]) {
        const color = profile[field], name = "--touch-custom-" + attribute;
        if (color) {
          el.style?.setProperty?.(name, "var(" + PedalTravel.colors[color] + ")");
          el.setAttribute("data-custom-" + attribute, id);
        } else {
          el.style?.removeProperty?.(name);
          el.removeAttribute?.("data-custom-" + attribute);
        }
      }
      if (profile.sliderEdge && profile.feedback && el.ownerDocument) {
        if (!ticks) {
          ticks = el.ownerDocument.createElement("span");
          ticks.setAttribute("data-pedal-ticks", "");
          ticks.setAttribute("aria-hidden", "true");
          el.appendChild(ticks);
        }
      } else if (ticks) { ticks.remove(); ticks = null; }
      const edge = profile.sliderEdge || profile.fullEdge;
      if (edge && profile.feedback) el.setAttribute("data-touch-edge", edge);
      else el.removeAttribute?.("data-touch-edge");
      if (profile.indicator && profile.feedback) el.setAttribute("data-touch-indicator", profile.indicator);
      else el.removeAttribute?.("data-touch-indicator");
      if (profile.indicator === "bar" && profile.feedback && profile.fillDirection) el.setAttribute("data-touch-fill-direction", profile.fillDirection);
      else el.removeAttribute?.("data-touch-fill-direction");
      // PRESS MODE HOLD (#6365, the phone's BOOST / OT / AERO) answers the finger, not a gesture.
      const hold = profile.latch === "hold", timing = !hold && profile.gestureTiming;
      const duration = timing && profile[timing.key];
      if (mode !== (hold ? undefined : profile.activation) || customMs !== duration) {
        mode = hold ? undefined : profile.activation;
        customMs = duration;
        timingMs = duration ?? timing?.defaultMs;
        cancelPress();
      }
    });
    if (["left", "right", "gas", "brake"].includes(id) || id === "look") return;
    const consume = e => { e.preventDefault(); e.stopImmediatePropagation(); };
    el.addEventListener("pointerdown", e => {
      if (e.pointerType !== "touch") {
        for (const id of touches) if (el.hasPointerCapture?.(id) === false) touches.delete(id);
        if (!touches.size) touchClick = false;
        return;
      }
      touchClick = !!mode;
      if (!touchClick) return;
      touches.add(e.pointerId);
      consume(e);
      // A stale contact (#6619): iOS can drop the pointerup while another thumb holds GAS, so
      // noFingers never runs. Reclaim it when the same id comes back or its capture is gone.
      if (pointer === e.pointerId || el.hasPointerCapture?.(pointer) === false) cancelPress(true);
      if (pointer !== null || el.disabled || el.getAttribute?.("aria-disabled") === "true") return;
      pointer = e.pointerId; began = e.timeStamp;
      activePresses.set(cancelPress, strayLift);
      if (id === "camera" && typeof CamPicker !== "undefined") {
        picker = CamPicker.touchHold(el);
        if (picker && picker.screenGeneration !== pickerGeneration) {
          // Pause and view changes retire a first tap even when it has already lifted.
          pickerGeneration = picker.screenGeneration;
          previous = -Infinity;
        }
        picker?.start(e, mode, timingMs, customMs != null);
      }
      try { el.setPointerCapture(pointer); } catch (_) { /* implicit touch capture still delivers a lift */ }
    }, true);
    el.addEventListener("pointerup", e => {
      if (e.pointerType === "touch") touches.delete(e.pointerId);
      if (!mode || e.pointerType !== "touch") return;
      consume(e);
      if (pointer !== e.pointerId) return;
      pointer = null; activePresses.delete(cancelPress);
      const r = el.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom ||
          el.disabled || gone() || el.getAttribute?.("aria-disabled") === "true") { cancelPress(); return; }
      if (picker) {
        const opened = picker.finish(e);
        picker = null;
        if (opened) { previous = -Infinity; return; }
      }
      const elapsed = e.timeStamp - began;
      const shortTap = mode === "double" && elapsed < timingMs;
      const fire = mode === "tap" || (mode === "quick" && elapsed <= timingMs) ||
        ((mode === "hold" || mode === "long") && elapsed >= timingMs) ||
        (shortTap && e.timeStamp - previous <= timingMs);
      previous = shortTap && !fire ? e.timeStamp : -Infinity;
      if (previous !== -Infinity) activePresses.set(cancelPress, strayLift);
      if (fire) el.click();
    }, true);
    function cancel(e) { touches.delete(e.pointerId); if (e.pointerId === pointer) cancelPress(); }
    el.addEventListener("pointercancel", cancel, true);
    // WebKit keeps one capture slot, so a second finger steals it: only a button that went away
    // loses its press. The CAM button's own listener would cancel the borrowed picker hold.
    el.addEventListener("lostpointercapture", e => {
      if (e.pointerId !== pointer || gone()) cancel(e);
      else if (picker) e.stopImmediatePropagation();
    }, true);
    el.addEventListener("click", e => { if (touchClick && e.detail > 0) consume(e); }, true);
    el.addEventListener("contextmenu", e => { if (touchClick && pointer !== null) consume(e); }, true);
  }

  if (typeof document !== "undefined" && document.getElementById?.("btn-throttle")) {
    const guide = document.getElementById("drag-anchor");
    if (guide && typeof GameStore !== "undefined") {
      const store = GameStore.store;
      const paint = () => {
        if (store.get("touchSteeringGuide", "ring") === "wheel") guide.dataset.steeringGuide = "wheel";
        else delete guide.dataset.steeringGuide;
      };
      paint();
      store.subscribe(change => { if (change.key === "touchSteeringGuide" || change.key === null) paint(); });
    }
    const byId = new Map(Object.entries(PedalTravel.raceButtons).map(([profile, id]) => [id, profile]));
    for (const button of document.querySelectorAll(".touchbtn, #pausebtn, #btn-cam, #hud-restore")) {
      const profile = byId.get(button.id);
      if (profile) bindControl(button, profile);
    }
  }
  return Object.freeze({ bindControl, cancelAll });
})();
