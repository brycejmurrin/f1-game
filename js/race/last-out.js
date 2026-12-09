/* Apex 26 — LAST OUT: an elimination race (#9563 m1, #6884 LO1, decision D-048).
 *
 * A format, not a new race loop, like DUEL (js/race/duel.js): the ordinary race
 * runs and this file only decides WHO LEAVES IT. Every ELIM_S seconds of green
 * running, the last-placed car still running is retired through the one retire
 * path (G.retireCar: parked off the racing line, announced, the same as a DNF).
 * The clock stands still while race control neutralises the race (VSC, SC, red:
 * RaceControl.isNeutral), so a caution never costs a car a place it could not
 * fight for. One car left is the winner: the race ends there.
 *
 * Two layers so the rule is testable without the game: core(port) is pure (the
 * port hands it cars, a neutral flag, retire and end), create(G) is the adapter;
 * tick() returns true on the step the race is decided and game.js ends it there.
 * D-048 fixes the numbers: a 40 s timer and a 10-car field. */
var LastOut = (function () {
  "use strict";
  const ELIM_S = 40, FIELD = 10;

  const running = (c) => !!c && !c.retired && !c.finished;
  // Race order by distance run, the same `prog` the ranked field sorts on.
  function lastPlaced(cars) {
    let last = null;
    for (const c of cars) if (running(c) && (!last || (c.prog || 0) < (last.prog || 0))) last = c;
    return last;
  }

  /** @param {{cars: () => any[], neutral: () => boolean, retire: (c: any, why: string) => void, end: (survivor: any) => void}} port */
  function core(port) {
    let clock = ELIM_S, out = [], done = false;
    function reset() { clock = ELIM_S; out = []; done = false; }
    function alive() { let n = 0; for (const c of port.cars()) if (running(c)) n++; return n; }
    // The chequered flag outran the eliminations (a short race): the flag decides it, not this clock.
    function flagFell() { for (const c of port.cars()) if (c && c.finished) return true; return false; }
    // True once, on the tick the race is decided: the caller ends it there.
    function finish() {
      done = true;
      let s = null;
      for (const c of port.cars()) if (running(c)) { s = c; break; }
      port.end(s);
      return true;
    }
    /** @returns {boolean} true on the tick one car is left: the race is over */
    function tick(dt) {
      if (done || !(dt > 0)) return false;
      if (flagFell()) { done = true; return false; }   // the race's own finish path ends it
      if (alive() <= 1) return finish();   // a DNF can leave one car before the clock does
      if (port.neutral()) return false;    // VSC / SC / red: the clock waits
      clock -= dt;
      if (clock > 0) return false;
      clock += ELIM_S;
      const c = lastPlaced(port.cars());
      if (c) { out.push(c); port.retire(c, "eliminated"); }
      return alive() <= 1 ? finish() : false;
    }
    return {
      tick, reset,
      timeLeft: () => Math.max(0, clock),
      eliminated: () => out.slice(),
      alive, get done() { return done; },
      isLast: (c) => running(c) && lastPlaced(port.cars()) === c,
    };
  }

  /* The classification LAST OUT scores: the survivor first, then the cars in
   * REVERSE elimination order (the last one out is second), then anyone who left
   * another way (a DNF), as the race classification already ranks them. */
  function order(cars, eliminated) {
    const out = new Set(eliminated), rest = cars.filter((c) => !out.has(c));
    const alive = rest.filter(running), other = rest.filter((c) => !running(c));
    return alive.concat(eliminated.slice().reverse(), other);
  }

  /** @param {GameCtx} G */
  function create(G) {
    return core({
      cars: () => G.cars || [],
      neutral: () => RaceControl.isNeutral(G.cautionLevel()),   // VSC, SC and red; a yellow runs on
      retire: (c, why) => G.retireCar(c, why),
      end: () => {},   // game.js update() ends the race on tick()'s true, as it does at the flag (G.endRace, then return)
    });
  }

  /* WHEN IT APPLIES. G.lastOut is a sticky race SETTING like DUEL (js/game.js
   * lastOutMode); this is the gate: a one-off race the player drives, never a
   * championship round, qualifying, a time trial, a DUEL, a drill, a VS FRIEND
   * room or a watched real race. */
  /** @param {GameCtx} G */
  function on(G) {
    return !!G.lastOut && G.flow === "gp" && G.session === "race" && !G.timeTrial && !G.duel && !G.practice
      && !(G.netPlay && G.netPlay.active()) && !RealRace.watching(G);   // RealRace: the eager stub answers until the Data Hub bundle lands
  }
  // D-048's fixed field: the player and the first FIELD - 1 rivals, in the order given (startRace passes the
  // qualifying order when the race grids from it, so the top ten race).
  function trim(cars, player) {
    if (cars.length <= FIELD) return cars;
    const rest = cars.filter((c) => c !== player).slice(0, player ? FIELD - 1 : FIELD);
    return player ? [player].concat(rest) : rest;
  }
  /* The race's run. startRace calls start() once per race (it trims the field
   * and arms the clock, or clears a stale run when the format is off); the race
   * step calls tick(dt) after the retirements. */
  let current = null;
  /** @param {GameCtx} G */
  function start(G, cars, player, fromLobby = false) {
    // NetPlay takes ownership after the lobby has built the grid.
    current = !fromLobby && on(G) ? create(G) : null;
    return current ? trim(cars, player) : cars;
  }
  function tick(dt) { return !!current && current.tick(dt); }

  // The mode's results hook (GameModes, #9562 m3): a LAST OUT race ends in the
  // ordinary classification sheet, then a quick restart, like a one-off GP.
  GameModes.defineResults({   // GameModes is eager (js/race/session-entry.js); this file is LAZY_RACE_SESSION
    mode: "lastout",
    match: (G) => on(G),
    sheet: () => false,
    next: (G, n) => n.again(),
  });

  return { ELIM_S, FIELD, core, create, order, lastPlaced, on, trim, start, tick, get run() { return current; } };
})();
Object.freeze(LastOut);
