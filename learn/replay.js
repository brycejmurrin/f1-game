/* User-started playback for the lesson diagrams. Reduced motion keeps manual scrubbing. */
const LearnReplay = (() => {
  "use strict";

  function mount(parent, {label, draw, duration = 7000, rewind = false, steps = 1000, first = 0, realTime = false,
    rates = [.5, 1, 2], rate: startRate = 1, describe = value => Math.round(value * 100) + "%"}) {
    const controls = document.createElement("div");
    controls.className = "lesson-replay";
    const button = document.createElement("button");
    button.type = "button";
    const slider = document.createElement("input");
    slider.type = "range";
    slider.min = String(first);
    slider.max = String(first + steps);
    slider.step = "1";
    const name = () => typeof label === "function" ? label() : label;
    const modelClock = () => typeof realTime === "function" ? realTime() : realTime;
    const position = document.createElement("span");
    position.setAttribute("aria-hidden", "true");
    const rate = document.createElement("select");
    for (const value of rates) {
      const option = document.createElement("option");
      option.value = String(value);
      option.textContent = value + "×";
      rate.appendChild(option);
    }
    rate.value = String(startRate);
    controls.append(button, slider, position, rate);
    if (rewind) {
      const reset = document.createElement("button");
      reset.type = "button";
      reset.textContent = "Rewind";
      reset.addEventListener("click", () => { stop(); seek(0); });
      controls.appendChild(reset);
    }
    parent.appendChild(controls);

    let value = 0;
    let frame = 0;
    let last = null;
    let reduced = false;

    function seek(next, paint = true) {
      value = Math.max(0, Math.min(1, next));
      slider.value = String(first + Math.round(value * steps));
      position.textContent = (paint ? draw(value) : undefined) ?? describe(value);
      slider.setAttribute("aria-valuetext", position.textContent);
    }

    function stop() {
      cancelAnimationFrame(frame);
      frame = 0;
      last = null;
      button.textContent = "Play " + name();
      slider.setAttribute("aria-label", name() + " progress");
      rate.setAttribute("aria-label", modelClock() ? "Playback speed" : "Diagram playback rate");
    }

    function tick(now) {
      if (document.hidden) return stop();
      const delta = last === null ? 0 : now - last;
      last = now;
      const span = typeof duration === "function" ? duration() : duration;
      const elapsed = modelClock() ? delta : Math.min(delta, 100);
      seek(value + elapsed * Number(rate.value) / span);
      if (value < 1) frame = requestAnimationFrame(tick);
      else stop();
    }

    button.addEventListener("click", () => {
      if (frame) return stop();
      if (reduced || document.hidden) return;
      if (value === 1) seek(0);
      button.textContent = "Pause " + name();
      frame = requestAnimationFrame(tick);
    });
    slider.addEventListener("input", () => {
      stop();
      seek((Number(slider.value) - first) / steps);
    });
    // Page-level listeners outlive the lesson DOM, so dispose() must remove them before a remount (#13079).
    const onVisibility = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", stop);
    stop();
    return {
      seek, stop, controls,
      dispose() {
        stop();
        document.removeEventListener("visibilitychange", onVisibility);
        window.removeEventListener("pagehide", stop);
      },
      manual(visible) { slider.hidden = position.hidden = !visible; },
      reduced(value) {
        reduced = value;
        if (reduced) stop();
        button.hidden = rate.hidden = reduced;
      },
    };
  }

  return Object.freeze({mount});
})();
