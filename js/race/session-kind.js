/* Apex 26 — SESSION KIND (#7930 member 2, #7506 phase 2, decision D1 A): one pure answer to "what kind of session
   is this, and which session-level rules apply", derived from the flags game.js already keeps. `G.session` stays
   "race" | "tt" | "quali" (saves, share codes and the lobby wire carry it); nothing stored changes.
     of(flags)  pure: { session, timeTrial, practice, duel, sprint, championship } -> the record below
     flags(G)   reads the façade (SeasonCal for a sprint leg, the staged real race's script) at call time
     read(G)    of(flags(G))
   Record: kind  "tt" | "quali" | "practice" | "duel" | "sprint" | "season" | "race" (first match wins)
           duel  game.js duelOn(): the sticky VS setting outside a championship, in a race session
           sprint  the sprint leg of a championship weekend (SeasonCal.stage), or a real Sprint from the Data Hub (#14471)
           scored  a classified Grand Prix finish: a race session that is not practice or a duel
           compoundRule  the session half of FIA 2026 SR B6.3.6 (two dry compounds); PitLane adds laps and weather.
   tests/unit/session-kind.test.mjs is the table; tests/unit/session-rules-vm.test.mjs pins the game's verdicts. */
"use strict";

var SessionKind = (function () {
  const KINDS = Object.freeze(["tt", "quali", "practice", "duel", "sprint", "season", "race"]);

  /** A timing script's session name (OpenF1 session_name): "Sprint", never "Sprint Qualifying". */
  const isSprint = (name) => /^sprint$/i.test(name || "");

  function of(f) {
    f = f || {};
    const session = f.timeTrial ? "tt" : f.session;
    const practice = !!f.practice || session === "tt";   // game.js isPractice(): armed practice or a time trial
    const championship = !!f.championship;
    const sprint = (championship && f.stage === "sprint") || !!f.realSprint;
    const duel = !!f.duel && !championship && session === "race";
    const kind = session === "tt" || session === "quali" ? session
      : practice ? "practice" : duel ? "duel" : sprint ? "sprint" : championship ? "season" : "race";
    return {
      kind, session, practice, duel, sprint, championship,
      scored: session === "race" && !practice && !duel,
      compoundRule: !practice && !duel && !sprint,
    };
  }

  function flags(G) {
    const championship = !!(G && G.seasonMode);
    const real = G && G.realRace && G.realRace.current ? G.realRace.current() : null;   // the staged script, or null
    return {
      session: G && G.session, timeTrial: !!(G && G.timeTrial), practice: !!(G && G.practice),
      duel: !!(G && G.duel), championship,
      stage: championship && typeof SeasonCal !== "undefined" ? SeasonCal.stage(G.season) : null,
      realSprint: !!real && isSprint(real.session),
    };
  }

  return Object.freeze({ KINDS, of, flags, read: (G) => of(flags(G)) });
})();
