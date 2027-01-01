/* Apex 26 — RacePodium: ceremony podium beat + results handoff (#4070 slice 4).
 * After parc fermé, aim ResultsCam at the winner, show PodiumBeat, then on
 * CONTINUE / timer call buildResults (if supplied) and unhide #results.
 * Does not re-score; career/season sheet buttons stay as GameResults wired them.
 * RaceCeremony (slice 1) owns when to start(); this module owns the beat itself. */
const RacePodium = (function () {
  "use strict";

  const PODIUM_S = 6.5;

  function eligible(order, options) {
    return typeof PodiumBeat !== "undefined" && PodiumBeat.eligible(order, options);
  }

  /**
   * @param {object} G
   * @param {{ resultsCam?: { startOrbit?: function, subject?: function, status?: function },
   *           buildResults?: function, els?: { results?: HTMLElement },
   *           getResultsEl?: function }} deps
   */
  function create(G, deps) {
    const d = deps || {};
    let live = false;
    let mounted = null;   // PodiumBeat.mount's { host }: the announcer's caption stands in it (RaceCeremony)
    let age = 0;
    let order = null;
    let options = null;
    let doneCb = null;
    let built = false;
    let celebLive = false;
    let celebAge = 0;
    let celebShots = 0;
    let celebPlan = null;

    function resultsEl() {
      if (d.els && d.els.results) return d.els.results;
      if (typeof d.getResultsEl === "function") return d.getResultsEl();
      // querySelector: mini-dom getElementById auto-creates empty shells.
      if (typeof document !== "undefined") return document.querySelector("#results");
      return null;
    }

    function aimWinner() {
      const cam = d.resultsCam;
      if (!cam) return false;
      // Podium camera first: it stays live on phones, where ResultsCam's finish cut is off.
      if (cam.startPodium) return !!cam.startPodium();
      // subject() already prefers lowest finPos (winner); orbit keeps that framing.
      if (cam.startOrbit) return !!cam.startOrbit();
      return false;
    }

    function motionReduced() {
      try {
        if (typeof TitleFx !== "undefined" && TitleFx.mode) return TitleFx.mode() === "reduce";
      } catch (_) { /* unit boot */ }
      try {
        return !!(globalThis.matchMedia && globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches);
      } catch (_) { return false; }
    }
    function nightRace() {
      if (typeof M4 !== "undefined" && M4.isNight) return !!M4.isNight(G && G.raceTimeOfDay, G && G.track && G.track.def);
      return !!(G && (G.raceTimeOfDay === "night" || (G.raceTimeOfDay === "default" && G.track && G.track.def && G.track.def.night)));
    }
    function teamColours(classification) {
      const cols = [];
      const list = classification || [];
      for (let i = 0; i < list.length && cols.length < 3; i++) {
        const c = list[i];
        if (c && c.team && c.team.color) cols.push(c.team.color);
      }
      return cols;
    }
    function winnerPose(classification) {
      const list = classification || (G && G.cars) || [];
      let best = (G && G.player) || list[0] || null;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (!c || c.retired) continue;
        if (!best || (c.finPos > 0 && (!best.finPos || c.finPos < best.finPos))) best = c;
      }
      return best;
    }
    function stopCelebration() {
      // Race start/finish/quit call RaceCeremony.resetLive() even when the
      // podium never ran. Clearing the shared pool there would wipe tyre
      // smoke and spray and rewrite the transition-order golden. Skip and
      // CONTINUE still clear, because those paths stop a live celebration.
      const had = celebLive;
      celebLive = false;
      celebAge = 0;
      celebShots = 0;
      celebPlan = null;
      if (had && typeof Particles !== "undefined" && Particles.clear) Particles.clear();
    }
    function startCelebration() {
      if (typeof Particles === "undefined" || !Particles.celebratePlan) return;
      const mobile = !!(G && G.gfx && (G.gfx.isMobile || G.gfx.mobileTier));
      celebPlan = Particles.celebratePlan({ mobile, reducedMotion: motionReduced(), night: nightRace() });
      celebLive = true;
      celebAge = 0;
      celebShots = 0;
      fireCelebration(true);
      if (typeof CrowdAudio !== "undefined" && CrowdAudio.swell) CrowdAudio.swell(0.1, 2.6);
    }
    function fireCelebration(opening) {
      if (typeof Particles === "undefined" || !celebPlan || celebPlan.reduce) return;
      const car = winnerPose(order);
      const x = car && car.px != null ? car.px : 0;
      const y = car && car.py != null ? car.py : 0;
      const z = car && car.pz != null ? car.pz : 0;
      const hx = car && car.head != null ? Math.sin(car.head) : 0;
      const hz = car && car.head != null ? Math.cos(car.head) : 1;
      if (Particles.confetti) Particles.confetti(x, y, z, teamColours(order), celebPlan.confetti);
      if (Particles.champagne) Particles.champagne(x, y, z, hx, hz, celebPlan.champagne);
      if (opening && celebPlan.fireworks > 0 && Particles.firework) {
        Particles.firework(x, y + 18, z, celebPlan.burst);
        celebShots = 1;
      }
    }

    function showResults() {
      if (d.buildResults && order && !built) {
        d.buildResults(order, options || {});
        built = true;
      }
      const sheet = resultsEl();
      if (sheet) sheet.hidden = false;
    }

    function finish(reason) {
      if (!live) return false;
      live = false;
      stopCelebration();
      if (typeof PodiumBeat !== "undefined") PodiumBeat.dismount();
      showResults();
      const cb = doneCb;
      doneCb = null;
      if (cb) cb({ phase: "results", reason: reason || "continue", age });
      return true;
    }

    function start(classification, opts, done) {
      reset();
      order = classification || null;
      options = opts || null;
      doneCb = typeof done === "function" ? done : null;
      built = false;
      if (!eligible(order, options)) {
        // No three-car podium → hand off straight to the results sheet.
        showResults();
        if (doneCb) {
          const cb = doneCb;
          doneCb = null;
          cb({ phase: "results", reason: "skip-no-podium", age: 0 });
        }
        return false;
      }
      aimWinner();
      age = 0;
      live = true;
      mounted = PodiumBeat.mount(G, order, options, { onContinue: () => finish("continue") });
      startCelebration();
      return true;
    }

    function tick(dt) {
      if (!live) return;
      const step = dt > 0 ? dt : 0;
      age += step;
      if (celebLive && celebPlan && !celebPlan.reduce) {
        celebAge += step;
        if (celebAge >= 0.45) {
          celebAge = 0;
          fireCelebration(false);
        }
        if (celebPlan.fireworks > celebShots && age >= celebShots * 1.15) {
          const car = winnerPose(order);
          if (typeof Particles !== "undefined" && Particles.firework) {
            Particles.firework((car && car.px) || 0, ((car && car.py) || 0) + 18, (car && car.pz) || 0, celebPlan.burst);
          }
          celebShots++;
        }
      }
      if (age >= PODIUM_S) finish("timer");
    }

    function status() {
      return {
        live,
        age,
        phase: live ? "podium" : "idle",
        eligible: order ? eligible(order, options) : false,
      };
    }

    function reset() {
      live = false;
      age = 0;
      order = null;
      options = null;
      doneCb = null;
      built = false;
      stopCelebration();
      if (typeof PodiumBeat !== "undefined") PodiumBeat.dismount();
    }

    return {
      start, tick, finish, status, reset, aimWinner, showResults, host: () => (live && mounted ? mounted.host : null),
      celebration: () => ({ live: celebLive, plan: celebPlan, shots: celebShots }),
      get PODIUM_S() { return PODIUM_S; },
    };
  }

  return { create, eligible, PODIUM_S };
})();
Object.freeze(RacePodium);
