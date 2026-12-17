/* Share the game palette and Appearance Studio layout with standalone lessons. */
const LearnAppearance = (function () {
  "use strict";

  const tokens = ["--red", "--bg", "--text", "--dim", "--surf-1", "--surf-3",
    "--plate", "--plate-hover", "--card-line", "--plate-line", "--edge", "--focus",
    "--r-lg", "--r-sm", "--r-md", "--pad", "--gap", "--tap", "--fs-2", "--fs-3",
    "--fs-5", "--font-ui", "--font-hud"];

  function mount(onChange) {
    const host = window.frameElement;
    const hostRoot = host?.ownerDocument.documentElement;
    const root = document.documentElement;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const scheme = matchMedia("(prefers-color-scheme: light)");
    const lessonStyle = document.querySelector('link[rel="stylesheet"]');

    function sync() {
      if (hostRoot) {
        const style = getComputedStyle(host);
        for (const token of tokens) root.style.setProperty(token, style.getPropertyValue(token));
        root.style.colorScheme = style.colorScheme;
      } else {
        root.dataset.uiTheme = "system";
      }
      onChange?.(hostRoot ? hostRoot.dataset.motion === "reduce" : motion.matches);
    }

    if (host) document.getElementById("lessonTitle").hidden = true;
    // Preserve the host's versioned asset URLs for offline lessons.
    for (const name of ["tokens", "fonts-hud", "appearance-studio"]) {
      const sheet = document.createElement("link");
      sheet.rel = "stylesheet";
      const parentSheet = host?.ownerDocument.querySelector(
        'link[rel="stylesheet"][href*="css/' + name + '.css"]');
      sheet.href = parentSheet?.href || "../../css/" + name + ".css";
      sheet.addEventListener("load", sync);
      document.head.insertBefore(sheet, lessonStyle);
    }

    motion.addEventListener("change", sync);
    scheme.addEventListener("change", sync);
    if (hostRoot) {
      const observer = new MutationObserver(sync);
      observer.observe(hostRoot, {
        attributeFilter: ["style", "class", "data-ui-theme", "data-menu-accent", "data-team",
          "data-ui-contrast", "data-text-size", "data-cvd", "data-motion", "data-look-popups-corners"],
      });
      window.addEventListener("pagehide", () => observer.disconnect(), {once: true});
    }
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && host) {
        window.parent.postMessage({type: "apex-learn-close"}, window.location.origin);
      }
    });
    sync();
  }

  /** TRY IT IN THE CAR: a drill's launch button and its last-run line, only inside the game's LEARN frame. The
   *  game launches the drill (js/ui/learn-door.js, apex-learn-scenario) and posts its result back on BACK TO
   *  LESSON (apex-learn-result). tests/unit/learn-drill-reach.test.mjs pins every registered drill to one, and
   *  this as the only page source of the scenario message.
   *  opts: an Element (the parent) or {parent, launch, result: the page's own hidden button and status line to use,
   *  text: the button's label, prefix/suffix around the value ("BOOST bought", "calls right"), dp: fixed precision,
   *  value: false to print the medal and verdict only}. */
  function drill(id, label, opts) {
    if (window.frameElement?.id !== "learn-lab") return null;
    const o = opts && opts.nodeType ? {parent: opts} : opts || {};
    let launch = o.launch, result = o.result;
    if (!launch) {
      launch = document.createElement("button");
      launch.type = "button";
      launch.id = "launch-" + id + "-drill";
      launch.className = "drill-launch";
      launch.textContent = o.text || "Try it in the car: " + label;
    }
    if (!result) {
      result = document.createElement("p");
      result.id = id + "-drill-result";
      result.setAttribute("role", "status");
      result.hidden = true;
    }
    const place = [launch, result].filter(el => !el.parentNode);
    if (place.length) (o.parent || document.getElementById("lab") || document.querySelector("main") || document.body).append(...place);
    launch.hidden = false;
    const idleText = launch.textContent;
    const d = {id, launch, label: idleText, timer: 0, onResult: null};
    launch.setAttribute("data-drill-state", "idle");
    launch.addEventListener("click", () => {
      if (launch.getAttribute("data-drill-state") === "starting") return;   // one start in flight
      setState(d, "starting", "Starting the drill…");
      window.parent.postMessage({type: "apex-learn-scenario", id}, window.location.origin);
      // A started drill unloads this page (learn-door.js leaveLesson), so a page still here after the wait means the
      // game dropped or refused the tap (#12914, #13004): say so on the button instead of leaving a dead tap.
      if (typeof setTimeout === "function") d.timer = setTimeout(() => fail(d, NO_ANSWER), START_WAIT_MS);
    });
    drills.set(id, d);
    listen();
    d.onResult = data => {
      const r = data.result, k = r.display?.k ?? 1, unit = r.display?.unit ?? r.unit ?? "";
      // One precision per result: whole numbers (the Lines stage, "2 / 3") stay whole; a scaled or fractional one keeps 1 dp.
      const dp = o.dp ?? (k === 1 && [r.value, r.best].every(v => v == null || Number.isInteger(Number(v))) ? 0 : 1);
      const num = v => (Number(v) * k).toFixed(dp) + (unit ? " " + unit : "");
      const medal = r.medal ? r.medal.toUpperCase() : "No medal";
      const value = o.value === false ? "" : " · " + (o.prefix ? o.prefix + " " : "") + num(r.value) + (o.suffix ? " " + o.suffix : "")
        + (Number.isFinite(r.best) ? " (best " + num(r.best) + ")" : "");
      result.textContent = "Your last drill: " + medal + value + ". " + (r.verdict || "");
      result.hidden = false;
    };
    return launch;
  }

  /** How long a TRY IT IN THE CAR tap waits for the game before it says why it did not start (#13004). */
  const START_WAIT_MS = 4000;
  const NO_ANSWER = "The game did not answer. Close any other screen and try again.";
  const drills = new Map();
  let listening = false;

  function setState(d, state, text) {
    if (d.timer && typeof clearTimeout === "function") clearTimeout(d.timer);
    d.timer = 0;
    d.launch.setAttribute("data-drill-state", state);
    d.launch.setAttribute("aria-busy", String(state === "starting"));
    d.launch.textContent = state === "idle" ? d.label : state === "failed" ? "Retry: " + d.label.replace(/^Try it (in the car|in a race|on track): /i, "") : text;
    d.launch.title = state === "failed" ? text : "";
    // The shell's one status line is shared by every drill in its bar (pit-duel, brake-blend): a drill clears only
    // the reason it wrote, so starting drill B keeps drill A's failure on screen.
    const status = d.launch.parentNode?.querySelector?.(".shell-drill-status");
    if (status && (state === "failed" || status.getAttribute("data-drill") === d.id)) {
      status.textContent = state === "failed" ? text : "";
      status.hidden = state !== "failed";
      status.setAttribute("data-drill", state === "failed" ? d.id : "");
    }
  }
  function fail(d, why) { setState(d, "failed", why || NO_ANSWER); }

  /** One message listener for every drill on the page (#12956 R1: each drill() call used to add its own). The game
   *  posts apex-learn-result after a run; apex-learn-refused {id, reason} when it will not start one (#13004). */
  function listen() {
    if (listening) return;
    listening = true;
    window.addEventListener("message", event => {
      const data = event.data;
      if (event.origin !== window.location.origin || event.source !== window.parent) return;
      const d = drills.get(data?.id);
      if (!d) return;
      if (data.type === "apex-learn-refused") fail(d, typeof data.reason === "string" && data.reason ? data.reason : NO_ANSWER);
      if (data.type === "apex-learn-result" && data.result) {
        // The game answered: a start still waiting is over, so its NO_ANSWER timer must not fire beside the result,
        // and a result that lands after that timer already said "Retry" clears the stale Retry too.
        if (d.launch.getAttribute("data-drill-state") !== "idle") setState(d, "idle");
        d.onResult(data);
      }
    });
    window.addEventListener("pagehide", () => { for (const d of drills.values()) if (d.timer) clearTimeout(d.timer); });
    // A page restored from the back-forward cache comes back with its timers cleared above: a button left on
    // "Starting…" would ignore every tap, so it returns to idle.
    window.addEventListener("pageshow", event => {
      if (!event.persisted) return;
      for (const d of drills.values()) if (d.launch.getAttribute("data-drill-state") === "starting") setState(d, "idle");
    });
  }

  return Object.freeze({mount, drill, START_WAIT_MS});
})();
