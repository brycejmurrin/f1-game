/* Apex 26 — LAP RETRY: a solo Time Trial (the Daily included) goes back to the
 * flying-start drop-in AT ONCE (#6965, #6920 U4.5, #6884 A1). No loading card, no
 * track rebuild, no startRace, no countdown: the pause menu's RETRY LAP restores
 * the world captured the moment FlyingStart dropped the car in (arm() calls
 * capture()), then FlyingStart.rearm() runs the same HANDOVER_S run-up and "YOU
 * HAVE CONTROL". FlyingStart.create() creates this module's instance (one per
 * flying start), so game.js — eager, at its byte budget — holds none of it.
 *
 * WHAT COMES BACK is SimState's (js/core/sim-state.js): the player car (a TT grid
 * is the player alone), the sim RNG stream position, the race clock and sectors,
 * sector validity (game.js lapRec.sectorValid, #7397 D2 A), the FINAL LAP latch
 * (game.js lapRec.finalLap, #14962), and the incident,
 * debris and damage RESETS. Race control is NOT rewound (D2 A: a retry must not
 * un-deploy a safety car; a time trial flies none). So a retried lap is the same lap a
 * fresh flying start on that seed drives. WHAT STAYS is the session: the TT lap
 * list (game.js lapRec.ttLaps), the player's best and the session sector bests —
 * the retried lap is real and scored (records.begin, never records.invalidate).
 *
 * This is the session-start drop-in, not a mid-lap world checkpoint: practice
 * checkpoints stay the coach's (js/race/driving-coach.js TRY AGAIN), which calls
 * LapRetry.invalidate() when it moves the world. Leaving for MENU drops it too
 * (FlyingStart.stop(), #15098): it holds the track and the grid. The weather arc needs no re-arm:
 * WeatherArc.startChangeable() returns null in a time trial.
 *
 * Read only on the player's explicit press (pause menu, or RETRY after a spoiled lap): nothing here reaches the
 * physics step, and nothing derived from curvature or the racing line (AGENTS.md
 * §Physics). One `create(G, deps)`; the module never reaches into game.js.
 *
 * A SPOILED LAP SAYS WHY (#16327): spoiled(cause) is called once, by the code that
 * voided the lap. It names the cause, keeps it for the FIRST LAP card (cause()) and
 * shows the same retry as one RETRY button on the driving screen for OFFER_MS.
 *
 * deps: flyingStart (the instance that created this one), setPaused(p, why),
 * recompute() — the fitted setup, after the snapshot restore and before rearm (#8159).
 * G.records is read live (re-created when the race-session bundle lands). A real
 * race and a setup trial never get a flying start (FlyingStart's realRace dep),
 * so they never hold a drop-in to retry.
 */
"use strict";

var LapRetry = (function () {
  const WHY = Object.freeze({ off: "OFF TRACK", rescue: "RESCUED", crash: "CRASH", pit: "PIT LANE" });
  const OFFER_MS = 4000;   // the driving-screen RETRY goes away on its own
  let live = null;   // the newest instance: LapRetry.invalidate() is called from modules that hold no reference

  function create(G, deps) {
    deps = deps || {};
    let snap = null;   // { world, cars, track }: the drop-in, tied to THIS session's grid and circuit
    let why = null;    // { text, lap }: the first thing that voided that lap
    const call = (f, ...a) => (typeof f === "function" ? f(...a) : undefined);

    /** FlyingStart's onDrop: the car is placed, the clock is green, the AI holds the run-up. */
    function capture() {
      snap = why = null; hideOffer();
      if (!G.timeTrial || !G.player || typeof SimState === "undefined") return false;
      snap = { world: SimState.capture(G), cars: G.cars, track: G.track };
      return true;
    }
    function invalidate() { snap = why = null; hideOffer(); sync(); }   // a rewind's lap says its next fault again

    function canRetry() {
      return !!(snap && G.timeTrial && G.state === "race" && G.player
        && snap.cars === G.cars && snap.track === G.track   // makeCars() replaced the grid: a new session
        && !(G.netPlay && G.netPlay.active()) && !(G.realRace && G.realRace.isActive()));
    }

    function retry() {
      if (!canRetry()) return false;
      const fs = deps.flyingStart;
      if (!fs || typeof fs.rearm !== "function") return false;
      const p = G.player;
      // The session's bests and last lap/splits are kept forward (the HUD's LAST): the drop-in held none yet.
      const keep = { best: p.best, lastLap: p.lastLap, sectorBests: G.sectorBests && G.sectorBests.slice(),
        fieldSectorBests: G.fieldSectorBests && G.fieldSectorBests.slice(), sectorLast: Array.isArray(G.sectorLast) ? G.sectorLast.slice() : null };
      SimState.restore(snap.world, G);
      why = null; hideOffer();
      EnergyPlan.rewound(p);   // as the coach's rewind (#11261 C4, #11699 R8)
      p.best = keep.best; p.lastLap = keep.lastLap;
      if (keep.sectorLast) { G.sectorLast.length = 0; G.sectorLast.push(...keep.sectorLast); }   // no setter: in place, as SimState's clock part does
      if (keep.sectorBests) G.sectorBests = keep.sectorBests;
      if (keep.fieldSectorBests && G.fieldSectorBests) G.fieldSectorBests.splice(0, G.fieldSectorBests.length, ...keep.fieldSectorBests);
      // The drop-in snapshot is the car from before WORK ON CAR. Recompute the
      // fitted sheet onto it before rearm and records.begin, so bias, roll, ERS
      // and the timing class are the setup just fitted (#8159). SimState's
      // capture is unchanged: the sheet lives in the garage, not the snapshot.
      call(deps.recompute);
      fs.rearm();
      // startRace's TT arm: records.begin() restarts InputGhost, Ghost.startLap() the pose ghost.
      if (G.records && G.records.begin) G.records.begin();
      if (typeof Ghost !== "undefined" && Ghost.startLap) Ghost.startLap();
      if (G.snapGameCam) G.snapGameCam();
      Log.info("game", "LapRetry.retry raceT=" + (+G.raceT || 0).toFixed(2));
      return true;
    }

    // ---- the driving-screen RETRY ----
    let offer = null, offerT = 0;
    function hideOffer() {
      if (offerT) { clearTimeout(offerT); offerT = 0; }
      if (offer) { offer.hidden = true; document.body?.removeAttribute("data-retry"); }
    }
    function tapOffer() {
      if (!offer || offer.hidden) return;   // touch acts on pointerup; the click after it finds the button gone
      hideOffer(); retry();
    }
    function showOffer() {
      const hud = G.els && G.els.hud;
      if (!hud || !canRetry()) return;
      offer = hud.querySelector("#hud-retry");
      if (!offer) {
        offer = document.createElement("button");
        offer.id = "hud-retry"; offer.type = "button"; offer.textContent = "RETRY"; offer.hidden = true;
        offer.setAttribute("aria-label", "RETRY LAP");
        hud.appendChild(offer);
      }
      offer.onclick = tapOffer;   // re-bound: the instance is re-created per bundle landing
      // iOS sends no click for a tap made while another thumb holds the steering or the gas.
      offer.onpointerup = (e) => { if (e.pointerType === "touch") tapOffer(); };
      if (offerT) clearTimeout(offerT);
      offer.hidden = false;
      document.body?.setAttribute("data-retry", "");   // the radio card and the flag step below it (css/hud.css)
      offerT = setTimeout(hideOffer, OFFER_MS);
    }
    /** The player's lap was just voided by `cause` (a WHY key). False: not a time trial, the caller speaks. */
    function spoiled(cause) {
      const p = G.player, text = WHY[cause];
      if (!text || !p || !G.timeTrial) return false;
      if (!(p.lap >= 1)) {   // the run-up: the line clears it, so the lap still counts
        if (cause === "off" && G.announce) G.announce(text, 1.2, "penalty-warn");
        return true;
      }
      if (!why || why.lap !== p.lap) {   // one reason a lap: an off that ends in a rescue is an off
        const fault = why = { text, lap: p.lap };
        // Behind another card it waits its turn, and is dropped once a retry or the line made it untrue.
        if (G.announce) G.announce(text + ": LAP WON'T COUNT", 2.5, "penalty-warn", () => why === fault && p.lap === fault.lap);
      }
      showOffer();
      return true;
    }

    // RETRY LAP is a RACE TOOLS tile, built in JS like REPLAY and RECOVER CAR (a
    // static shell button would raise the shellNodes ratchet). A TILE, not a door
    // beside RESTART: the phone card is a grid of named areas, and a full-width row
    // outside them gets an auto row of its own: 89 px of scroll at 852x283
    // (ui-resize.spec.js pause cells). HIDDEN outside a time trial, so a race's
    // card is exactly what it was; disabled in a TT with no drop-in to go back
    // to (only after a coach rewind: setting-deps' why-practice row links the
    // coach's practice line, never a reason line of its own, which would be a
    // tile in the tray).
    // NOT in pause-opts GUARDED: a retry is cheap and loses at most one lap.
    let btn = null;
    if (typeof document !== "undefined" && document.getElementById) {
      btn = document.getElementById("pm-retry-lap");
      const tray = document.getElementById("pm-quick-doors");
      if (!btn && tray) {
        btn = document.createElement("button");
        btn.id = "pm-retry-lap"; btn.type = "button"; btn.textContent = "RETRY CURRENT LAP"; btn.hidden = true;
        btn.title = "Retry current lap · keeps saved laps";
        btn.setAttribute("aria-label", btn.title);
        tray.insertBefore(btn, tray.firstChild);
      }
      // "restart": setPaused's no-3-2-1 resume (the run-up is the countdown)
      if (btn) btn.onclick = () => { if (retry()) call(deps.setPaused, false, "restart"); };
    }
    // Disabled ONLY inside a TT: setting-deps explains a disabled control whether or
    // not it is hidden, and a hidden-but-disabled tile would grow a reason line in a
    // race's tray (ui-resize 852x283: a door outgrew RESUME).
    function sync() { if (btn) { btn.hidden = !G.timeTrial; btn.disabled = !!G.timeTrial && !canRetry(); } }

    live = { canRetry, capture, retry, invalidate, sync, spoiled, cause: () => (why ? why.text : null), hasSnapshot: () => !!snap };
    watchPause();
    return live;
  }
  // The button paints itself when the pause card opens: one observer for the
  // module (instances are re-created per bundle landing), always the newest.
  let watching = false;
  function watchPause() {
    if (watching || typeof MutationObserver === "undefined" || typeof document === "undefined" || !document.getElementById) return;
    const card = document.getElementById("pausemenu");
    if (!card) return;
    watching = true;
    new MutationObserver(() => { if (live && !card.hidden) live.sync(); }).observe(card, { attributes: true, attributeFilter: ["hidden"] });
  }

  // current(): the live instance (game.js holds it privately; the VM test reads it here).
  return { create, invalidate: () => { if (live) live.invalidate(); }, current: () => live };
})();
Object.freeze(LapRetry);
