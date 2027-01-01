/* Solo post-finish shortcut. Use the pause menu’s handler for settlement. */
var RetiredCard = (function () {
  "use strict";
  const STALE_MS = 400;   // no tick for this long: not in a running race any more
  let shown = false, previewing = false, lastTick = 0, watch = 0, title = null, game = null, seen = false;

  // The pure rule. A solo Grand Prix (not a room, not WATCH, not a lone lap)
  // whose player can leave the remaining field to the classification rules.
  // A LEARN medal card has the screen to itself: its buttons decide what follows (#14490).
  function wanted(v) {
    if (!v || v.drillCard || v.state !== "race" || v.session !== "race" || v.net || v.watch || v.timeTrial) return false;
    const p = v.player;
    return !!(p && RaceControl.isOut(p) && !v.pending);
  }

  // LAST OUT: out on the clock, not broken down (#14779).
  const knockedOut = (c) => !!c && c.dnf === "eliminated";
  /** The banner retireCar (js/game.js) announces for a car that is out. */
  const banner = (c) => (knockedOut(c) ? "ELIMINATED — " : "RETIREMENT — ") + c.code;
  /** What retireCar passes to announce(): text, seconds, kind. A stall says WHY in this ONE banner (#6634 F7). */
  const notice = (c, reason) => (reason === "stationary" ? ["RETIRED — CAR STATIONARY FOR 60 s", 3, "penalty-hit"] : [banner(c), 2, "info"]);

  // Built on first show, not shipped in index.html: the shell-node ratchet
  // (tests/data/ratchets.json shellNodes) is shrink-only without the owner's label.
  function els() {
    if (typeof document === "undefined") return null;
    let card = document.getElementById("retired-card");
    if (card || !document.body) return card;
    card = document.createElement("div");
    card.id = "retired-card"; card.hidden = true;
    card.setAttribute("role", "status"); card.setAttribute("aria-live", "polite");
    title = document.createElement("b");
    const sub = document.createElement("span"); sub.textContent = "The race runs on to the flag.";
    const btn = Dom.skipButton({ id: "retired-skip", label: "SKIP TO RESULTS", onClick: () => {
      if (previewing || document.body.hasAttribute?.("data-hud-arrange")) return;
      const skip = document.getElementById("pm-skip-results");
      if (skip) skip.click();   // the pause menu's handler: one path to the results
    } });
    card.append(title, sub, btn);
    document.body.appendChild(card);
    if (typeof HudLayout !== "undefined") HudLayout.apply();
    return card;
  }

  function show(on, player) {
    if (on === shown) return;
    const card = els();
    if (!card) return;
    if (on && title) title.textContent = player?.finished ? "FINISHED" : knockedOut(player) ? "ELIMINATED" : "RETIRED";
    shown = on;
    card.hidden = !on && !previewing;
    document.body.toggleAttribute("data-retired-wait", on);
    Log.info("ui", "RetiredCard " + (on ? "shown" : "hidden"));
    if (on) arm();
  }

  // A HUD editor sample uses the real button and its saved geometry. It
  // never marks a live finish or hides the driving controls.
  function preview(on) {
    if (previewing === on) return;
    const card = els();
    if (!card) return;
    previewing = on;
    card.hidden = !(on || shown);
    if (on && !shown) title.textContent = "FINISHED";
    if (on) card.setAttribute("data-hl-arr", "");
  }

  function arm() {
    if (watch || typeof requestAnimationFrame !== "function") return;
    if (!seen && typeof document.addEventListener === "function") {
      seen = true;   // a hidden tab runs no frame (an auto-pause on hide is never seen): coming back restarts the clock
      document.addEventListener("visibilitychange", () => { if (!document.hidden) lastTick = performance.now(); });
    }
    const check = () => {
      watch = 0;
      if (!shown) return;
      // Pause stops RaceControl (game.js returns before it), not the race: the card holds, and the clock it is
      // judged by restarts on resume, so opening the pause menu neither hides it nor logs a hide/show pair.
      if (game && game.paused && game.state === "race") lastTick = performance.now();
      else if (performance.now() - lastTick > STALE_MS) { show(false); return; }
      watch = requestAnimationFrame(check);
    };
    watch = requestAnimationFrame(check);
  }

  function tick(v) {
    lastTick = performance.now();
    show(wanted(v), v.player);
  }

  // RaceControl's adapter: the view off the façade, one reused object per frame.
  const view = { state: "", session: "", timeTrial: false, net: false, watch: false, player: null };
  function tickG(G) {
    game = G;
    view.state = G.state; view.session = G.session; view.timeTrial = !!G.timeTrial;
    view.net = !!(G.netPlay && G.netPlay.active()); view.watch = RealRace.watching(G); view.player = G.player;
    view.pending = !!(G.player && (G.player.finished || G.player.retired) && G.cars && RaceControl.finishPending(G.cars, G.raceT, G.lapsTarget, G.realRace.raceT0()));
    view.drillCard = typeof DrillRegistry !== "undefined" && DrillRegistry.cardUp();   // LAZY_LEARN; never G.drills(), which would make the host
    tick(view);
  }

  return { wanted, banner, notice, tick, tickG, preview, hide: () => show(false), get shown() { return shown; } };
})();
Object.freeze(RetiredCard);
