/* Apex 26 — RaceCeremony: post-flag ceremony state machine (cooldown → parc
 * fermé → podium → results). Classifies/awards stay in endRace; this module
 * only gates sheet visibility, phase, and harness seeks. Slice 1 of
 * docs/plans/2026-10-27-cooldown-podium.md (#4067 / #1584). Escape presses
 * the visible beat's door; __apex.ceremony("…") is the harness path. */
"use strict";
var RaceCeremony = (function () {
  const PHASES = Object.freeze(["classified", "cooldown", "parcFerme", "podium", "results"]);
  const SEEKABLE = Object.freeze(["cooldown", "parcFerme", "podium", "results"]);
  // Wall-clock auto-advance (seconds). Each beat owns its length (CooldownLap.WALL_S,
  // ParcFerme.PARC_S, RacePodium.PODIUM_S), read at call time (a beat may load later,
  // #7321; one number per beat, #11263 D3). The podium clock is only a backstop
  // PODIUM_GUARD_S past its own exit. BARE: the beat's module is not loaded.
  const PODIUM_GUARD_S = 0.5, PODIUM_BARE_S = 6, COOLDOWN_BARE_S = 45, PARC_BARE_S = 8;
  // Most wall time one frame may hand a beat, as StartLights' CATCHUP_S: a tab hidden for 10 s must not skip parc
  // fermé or the podium (#14652). A frame under 1 s still counts in full.
  const CATCHUP_S = 1;
  // A tap this soon after a beat came up was aimed at the last beat's SKIP, which sat in the same place (#16039).
  const DOUBLE_TAP_MS = 400;
  const NOTE_S = 6;   // how long the speed plate shows the lost-controller note
  // An unloaded beat is a ReferenceError here, read as BARE.
  const own = (mod, bare) => { let s = NaN; try { s = Number(mod()); } catch (_) { /* not loaded */ } return s > 0 ? s : bare; };
  const DUR = Object.freeze({
    get cooldown() { return own(() => CooldownLap.WALL_S, COOLDOWN_BARE_S); },
    get parcFerme() { return own(() => ParcFerme.PARC_S, PARC_BARE_S); },
    get podium() { return own(() => RacePodium.PODIUM_S + PODIUM_GUARD_S, PODIUM_BARE_S); },
  });

  let _api = null;
  let _want = false;   // armed by finishRace({ceremony:true}) before endRace

  /** Pure eligibility: solo GP / sprint / season / career race; off for TT,
   *  quali, practice, duel, friend/netplay, WATCH. */
  function eligible(G, meta) {
    if (!G || G.session !== "race") return false;
    if (G.practice) return false;
    const m = meta || {};
    if (m.duel) return false;
    if (m.watch) return false;
    if (G.netPlay && typeof G.netPlay.active === "function" && G.netPlay.active()) return false;
    return true;
  }

  function podiumCount(order, meta) {
    if (typeof ResultsStory !== "undefined" && ResultsStory.summary) {
      return ResultsStory.summary(order || [], meta || {}).podium.length;
    }
    // Career.scored is the one classified-and-not-DSQ predicate (#10580). Career is
    // a lazy bundle, so a quick race before it lands keeps the same rule inline.
    const scored = typeof Career !== "undefined" ? Career.scored
      : (c) => !c.dsq && (c.classified != null ? !!c.classified : !c.retired);
    return (order || []).filter((c) => c && scored(c)).slice(0, 3).length;
  }

  // THE CEREMONY RUNS IN THE RACE'S WEATHER (#14474). endRace classifies and paints the sheet on the chip's pick
  // (holdWeather), then puts the flag's sky, road and rain back in the same task (showWeather); the sheet, or
  // whatever cuts the ceremony short, ends them (endWeather). No frame is drawn between hold and show.
  let _held = null, _shown = false, _hushed = false;
  /** @returns {boolean} held: an armed, eligible ceremony follows. False: endRace clears the weather itself. */
  function holdWeather(G, meta) {
    if (!_want || !_api || !eligible(G, meta)) return false;
    _held = G.wxArc.swapLive(); _shown = _hushed = false;
    G.wxArc.plan = null;   // the plan ends at the flag: one set later is the next race's
    return true;
  }
  function showWeather(G) {
    if (_held && !_shown) { G.wxArc.swapLive(_held); _shown = true; }
    if (!_api || !_api.live()) endWeather(G);
  }
  /** A STILL parc fermé frame draws no rain and plays none: its streaks would hang in the air for the whole beat
   *  (#14529). The next moving beat brings both back if it still rains. */
  function hushRain(G, still) {
    if (!_held || still === _hushed) return;
    _hushed = still;
    const on = !still && G.wxArc.viewRainfall() > 0.01;
    Particles.rainShow(on);
    if (!on) GameAudio.stopRain(); else if (G.soundOn) GameAudio.startRain();
  }
  /** @returns {boolean} the picture changed: the rain left it, or the starting weather came back. */
  function endWeather(G) {
    if (!_held) return false;
    const wx = G.wxArc, frame = G.frame;
    if (!_shown) wx.swapLive(_held);
    _held = null; _hushed = false;
    const was = G.raceWeather, rain = wx.viewRainfall() > 0.01;
    wx.endSession(true);
    const back = G.raceWeather !== was;
    // The sheet may freeze the next frame: the road and its ripples cut with the sky.
    if (back && frame) { wx.syncWetness(0, true); frame.rain = Math.min(1, wx.viewRainfall()); }
    Particles.rainShow(false); GameAudio.stopRain();
    return back || rain;
  }

  function get() { return _api; }
  function want(v) {
    if (v === undefined) return _want;
    _want = !!v;
    return _want;
  }
  // …and DISARMS: a natural flag arms `_want` (game.js update), but endRace returns before afterClassify
  // in qualifying and time trial, so the arm outlived the session and the next race's SKIP TO RESULTS
  // (endRace with no arm of its own) played the cooldown lap and podium it was pressed to skip.
  function resetLive() { _want = false; if (_api) _api.reset(); }
  /** __apex.ceremony(arg) — status, seek, or skip. */
  function apexCall(arg) {
    if (!_api) return arg === undefined ? { phase: "idle", age: 0, eligible: false, skipped: false } : false;
    if (arg === undefined) return _api.status();
    if (arg === "skip" || arg === "next") return _api.skip() ? _api.status() : false;
    return _api.seek(arg) ? _api.status() : false;
  }
  /** __apex.finishRace(opts) body: mark finishers, arm ceremony, call endRace. */
  function finishThrough(G, endRace, raceOrder, opts) {
    const ran = Number.isFinite(G.raceT) ? G.raceT : 0;
    const clock = ran > 0.5 ? ran : 0;
    G.cars.forEach((c) => { if (!c.finished && !c.retired) { c.finished = true; c.finishT = clock; } });
    want(!!(opts && typeof opts === "object" && opts.ceremony));
    endRace(raceOrder(G.cars));
    return { state: G.state };
  }

  /** After endRace classifies: start ceremony when armed+eligible, else show #results. */
  function afterClassify(G, order, meta) {
    const go = _want && _api && _api.start(order, meta || {});
    _want = false;
    if (go) return true;
    resetLive();
    if (G && G.els && G.els.results) Screens.go("results");
    return false;
  }

  function create(G, deps) {
    const duelOn = (deps && deps.duelOn) || (() => false);
    const isWatch = (deps && deps.isWatch) || (() => false);
    // The beat modules (slices 2-4) are optional lazies: a missing one degrades to a timer-only phase.
    const cool = typeof CooldownLap !== "undefined" ? CooldownLap.create(G) : null;
    const parc = typeof ParcFerme !== "undefined" ? ParcFerme.create(G) : null;
    const resultsCamera = () => deps?.resultsCam?.();
    const podium = typeof RacePodium !== "undefined" ? RacePodium.create(G, {
      resultsCam: {
        startPodium: () => {
          const camera = resultsCamera();
          return !!(camera && camera.startPodium && camera.startPodium());
        },
        startOrbit: () => {
          const camera = resultsCamera();
          return !!(camera && (camera.live() || camera.onFlag()) && camera.startOrbit());
        },
      },
    }) : null;
    let phase = "idle";
    let age = 0;
    let skipped = false;
    let order = null;
    let meta = null;
    let sessionEligible = false, parkPainted = false, speedEl = null, noteUntil = 0;
    let enteredAt = -Infinity;
    // Caught before the button: its handler is one-shot, so a press it saw and ignored would leave a dead button.
    // Only a real press; Escape and __apex use click() and skip as fast as they like.
    if (typeof document !== "undefined") document.addEventListener?.("click", (ev) => {
      if (!ev.isTrusted || !(ev.timeStamp - enteredAt < DOUBLE_TAP_MS) || !live()) return;
      if (!ev.target?.closest?.("#ceremony-parc-skip, #ceremony-continue")) return;
      ev.stopImmediatePropagation(); ev.preventDefault();
    }, true);
    let lastFrame = false;   // one more world frame before the sheet freezes it

    function liveMeta() {
      return meta || { duel: !!duelOn(), watch: !!isWatch() };
    }
    function host() {
      if (typeof document === "undefined") return null;
      return document.getElementById("results");
    }
    function publish() {
      const el = host();
      if (!el || !el.dataset) return;
      if (phase === "idle") delete el.dataset.ceremonyPhase;
      else el.dataset.ceremonyPhase = phase;
      const body = document.body;
      if (body?.dataset) {
        if (phase === "idle" || phase === "results") delete body.dataset.raceCeremony;
        else body.dataset.raceCeremony = phase;
      }
    }
    function showSheet() {
      if (G.els && G.els.results) Screens.go("results");
    }
    const cameraPhase = () => phase === "cooldown" || phase === "parcFerme" ? phase : null;
    const needsWorldFrame = () => lastFrame || phase === "cooldown" || phase === "podium" || (phase === "parcFerme" && (!parkPainted || (parc && !parc.staticView())));
    const worldPresented = () => {
      parkPainted = true;
      if (!lastFrame) return;
      lastFrame = false;
      const camera = resultsCamera();
      if (camera?.enabled?.() === false) camera.reset();
    };
    const playerDrives = () => phase === "cooldown" && cool?.driveAllowed();
    function stepResultsField(cars, dt, updateCar, feedAudio) {
      if (!playerDrives()) return;
      for (let i = 0; i < cars.length; i++) {
        const car = cars[i];
        if (car.finished || car.retired) updateCar(car, dt, cars);
        else car.speed = car.rpm = car.throttleDemand = car.brakeDemand = car.skidIntensity = 0;   // it stands where the flag froze it: no racing note (#14756)
      }
      feedAudio?.();
    }
    function status() {
      const elig = phase === "idle" ? eligible(G, liveMeta()) : sessionEligible;
      const cooling = phase === "cooldown";
      return {
        phase, age, eligible: elig, skipped, live: phase !== "idle" && phase !== "results",
        inputOwner: playerDrives() ? "player" : "none",
        cameraOwner: cooling ? "chase" : (phase === "parcFerme" || phase === "podium" ? "ceremony" : "none"),
      };
    }
    function cooldownHost() {
      if (typeof document === "undefined") return null;
      let h = document.getElementById("ceremony-cooldown");
      if (h) return h;
      h = document.createElement("div");
      h.id = "ceremony-cooldown";
      h.hidden = true;
      h.setAttribute("role", "region");
      h.setAttribute("aria-label", "Cooldown lap");
      h.setAttribute("data-esc-close", "ceremony-cooldown-skip");
      h.style.cssText = "position:fixed;inset:var(--cooldown-inset, auto 0 0 0);z-index:40;display:flex;justify-content:center;padding:calc(var(--gap, 8px) * 1.5);padding-bottom:max(calc(var(--gap, 8px) * 1.5), env(safe-area-inset-bottom, 0px));pointer-events:none";
      (document.body || document.documentElement).appendChild(h);
      return h;
    }
    // The engine under the driven cooldown lap: endRace stopped it, js/game.js driveAudio feeds it (#14756).
    let engineOn = false;
    function cooldownEngine(on) {
      if (on === engineOn || (on && !G.soundOn)) return;
      engineOn = on;
      if (!on) { GameAudio.stopEngine(); GameAudio.setSkid(0); return; }
      // Nothing updates these after the flag: the slide or grass the car crossed the line on would sound all lap.
      const p = G.player;
      p.axEstSm = p.frontUtil = 0; p.slipFactor = 1; p.onKerb = p.offroad = false;
      GameAudio.startEngine();
    }
    function endBeats() {
      if (phase === "cooldown" && deps?.cooldownControls) deps.cooldownControls(false);
      cooldownEngine(false);
      if (cool) cool.reset();
      const h = document.getElementById("ceremony-cooldown");
      if (h) Screens.go("ceremony-cooldown", true);
      speedEl?.remove();
      speedEl = null; noteUntil = 0;
      if (parc) parc.reset();
      if (podium) podium.reset();
    }
    function enter(next) {
      let p = next;
      if (p === "podium" && podiumCount(order, meta) < 3) p = "results";
      lastFrame = false;
      endBeats();
      if (p !== "results" && G.els && G.els.results) Screens.go("results", true);   // a seek back from the sheet re-runs a beat over a clear screen (G332)
      phase = p; enteredAt = performance.now();
      age = 0; parkPainted = false;
      publish();
      const camera = resultsCamera();
      if (cameraPhase()) camera?.reset();
      if (p === "cooldown") deps?.snapCooldown?.();
      if (p === "cooldown" && cool) {
        const h = cooldownHost();
        if (cool.start({ force: true }) && h) {
          Screens.go("ceremony-cooldown");
          if (cool.driveAllowed() && deps?.cooldownControls) deps.cooldownControls(true);
          if (cool.driveAllowed()) cooldownEngine(true);
          if (cool.driveAllowed() && typeof HudReadouts !== "undefined" && G.dashKph) {
            speedEl = document.createElement("span");
            speedEl.id = "ceremony-speed";
            speedEl.setAttribute("aria-label", "Cooldown speed");
            h.appendChild(speedEl);
            paintSpeed();
          }
          const b = cool.mountSkip(h, () => skip());
          if (b) b.style.pointerEvents = "auto";
        }
      } else if (p === "parcFerme" && parc) parc.start({ onSkip: () => skip() });
      else if (p === "podium" && podium) podium.start(order, meta, () => { if (phase === "podium") enter("results"); });
      if (p !== "results") hushRain(G, p === "parcFerme" && !!parc?.staticView());
      if (p === "results") {
        // The podium camera runs on phones; the orbit behind the sheet does not. Left live it redrew the world
        // every frame until the player left (#14453): release it and the last podium frame stays up.
        const cleared = endWeather(G);   // the race's weather ends with the ceremony (#14474)
        const off = camera?.enabled?.() === false;
        if (camera && !camera.live()) camera.onFlag();
        else if (camera && !off) camera.ensureHighlightsButton();   // the podium shot carries on; onFlag would have offered HIGHLIGHTS (#14773)
        // Rain or a wet sky in that last frame would stay behind the sheet: draw one clean frame, then freeze.
        if (cleared && (off || !camera?.live())) lastFrame = true;
        else if (off) camera.reset();
        showSheet();
      }
      captionStage();
      return p;
    }
    /** The announcer's read over the result shows on the beat on screen, clear of its block, then on the sheet (#16576). */
    function captionStage() {
      if (typeof Captions === "undefined") return;
      if (phase === "cooldown") Captions.stage(cooldownHost(), cool?.skipEl());
      else if (phase === "parcFerme") { const h = document.getElementById("ceremony-parc"); Captions.stage(h, h); }
      else if (phase === "podium") { const h = podium?.host(); Captions.stage(h, h?.firstElementChild); }
      else Captions.stage(phase === "results" ? G.els?.results : null);
    }
    function paintSpeed() {
      if (!speedEl || !G.player || age < noteUntil) return;
      const plate = HudReadouts.spdPlate(Math.max(0, G.dashKph(G.player.speed)));
      const value = "COOLDOWN · " + plate.n + " " + plate.unit;
      if (speedEl.textContent !== value) speedEl.textContent = value;
    }
    /** The driving pad went on the cooldown lap (#14652). There is no pause to open, so the speed plate says it for
     *  NOTE_S: css/hud.css hides the #announce card on this beat. Touch or keys drive on (syncControlDevice).
     *  @returns {boolean} handled: the player is on the cooldown lap. */
    function padLost() {
      if (!playerDrives()) return false;
      const text = "CONTROLLER LOST · DRIVE ON WITH TOUCH OR KEYS";
      noteUntil = age + NOTE_S;
      if (speedEl) speedEl.textContent = text;
      LiveRegion.say(text, "save");   // "save": ahead of the flag's queued radio lines
      Log.info("input", "cooldown: driving controller lost");
      return true;
    }
    function nextAfter(p) {
      if (p === "classified") return "cooldown";
      if (p === "cooldown") return "parcFerme";
      if (p === "parcFerme") return podiumCount(order, meta) >= 3 ? "podium" : "results";
      return "results";
    }
    function start(ord, opts) {
      order = ord || G.cars || [];
      meta = Object.assign({ duel: !!duelOn(), watch: !!isWatch() }, opts || {});
      sessionEligible = eligible(G, meta);
      skipped = false;
      age = 0;
      if (!sessionEligible) {
        phase = "idle";
        publish();
        return false;
      }
      phase = "classified";
      publish();
      const pl = G.player;
      // The race time limit can end it with the player still on the road: a frozen car has no lap to drive (#15457).
      // LAST OUT's winner is marked `finished` only after settlement, so it is not one of those.
      const unfinished = pl?.finished === false && !(typeof LastOut !== "undefined" && LastOut.run?.survivor() === pl);
      const skipCool = !!(pl && (pl.retired || pl.dsq || unfinished));
      if (skipCool) skipped = true;
      enter(skipCool ? "parcFerme" : "cooldown");
      return true;
    }
    function seek(target) {
      if (phase === "idle" || !sessionEligible) return false;
      if (SEEKABLE.indexOf(target) < 0) return false;
      skipped = true;
      enter(target);
      return true;
    }
    function skip() {
      if (phase === "idle" || phase === "results") return false;
      skipped = true;
      enter(nextAfter(phase));
      return true;
    }
    function tick(wallS) {
      if (phase === "idle" || phase === "results" || phase === "classified") return;
      const dt = Math.min(CATCHUP_S, wallS > 0 ? wallS : 0);
      age += dt;
      if (phase === "cooldown") paintSpeed();
      if (phase === "cooldown" && cool && cool.live() && cool.tick(dt)) { skip(); return; }
      if (phase === "parcFerme" && parc) parc.tick(dt);
      if (phase === "podium" && podium) podium.tick(dt);
      if (phase === "idle" || phase === "results") return;   // a beat's own exit may have ended the ceremony
      const lim = DUR[phase];
      if (lim > 0 && age >= lim) skip();
    }
    function reset() {
      endBeats();
      lastFrame = false;
      endWeather(G);
      phase = "idle";
      age = 0;
      skipped = false;
      order = null;
      meta = null;
      sessionEligible = false;
      publish();
      captionStage();
    }
    function live() { return phase !== "idle" && phase !== "results"; }

    _api = { start, status, cameraPhase, needsWorldFrame, worldPresented, playerDrives, padLost, stepResultsField, seek, skip, tick, reset, live, eligible: () => eligible(G, liveMeta()) };
    return _api;
  }

  return { create, get, want, holdWeather, showWeather, afterClassify, resetLive, apexCall, finishThrough, eligible, PHASES, SEEKABLE, DUR, podiumCount };
})();
Object.freeze(RaceCeremony);
