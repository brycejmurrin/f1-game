"use strict";
/* One owner for the asynchronous gap before a race or qualifying sheet commits.
 * The scenery request may outlive its menu, and a newer selection supersedes it.
 *
 * `recover` is the caller's way out of a start that will not happen. It runs when `valid()` fails
 * ("settings changed": the start no longer matches what was asked for) and when prepare/commit throws;
 * it does NOT run when the request is superseded — the newer start owns the screen. startRace passes
 * quitToMenu, so a start that is cancelled for changed settings ends on the title: nothing here hands a
 * previous race back, and the pause RESTART (which has already unpaused it) is no exception. */
const SessionEntry = (function () {
  function create() {
    let generation = 0, pending = null;
    function cancel() { generation++; pending = null; }
    function begin(kind, key, prepare, commit, valid, recover) {
      if (pending && pending.kind === kind && pending.key === key) return pending.promise;
      const mine = ++generation;
      const current = () => mine === generation;
      const canceled = (reason) => ({ kind: "canceled", generation: mine, reason });
      const outcome = (async () => {
        try {
          // Start after `pending` is installed. A synchronous prepare failure
          // otherwise runs catch/finally before the assignment below and leaves
          // its already-rejected promise latched as the pending request.
          // A quit or replacement can happen before this microtask starts.
          // Stale preparation must not mutate the newer session.
          await Promise.resolve().then(() => current() ? prepare() : undefined);
          if (!current()) return canceled("superseded");
          if (!valid()) {
            cancel();
            if (recover) recover();
            return canceled("settings changed");
          }
          // `current` lets a long commit re-check supersession after each of its own awaits.
          const value = await commit(current);
          if (!current()) return Object.assign(canceled("superseded"), { value });
          return { kind: value === false ? "failed" : "committed", generation: mine, value };
        } catch (e) {
          if (!current()) return canceled("superseded");
          if (recover) recover(e);
          return { kind: "failed", generation: mine, error: e };
        } finally {
          if (current()) pending = null;
        }
      })();
      // Preserve legacy await values and duplicate promise identity. Integrations
      // read one explicit outcome instead of interpreting void/false/canceled.
      const promise = outcome.then((r) => {
        if ("error" in r) throw r.error;
        return r.kind === "canceled" && !("value" in r) ? { kind: r.kind, reason: r.reason } : r.value;
      });
      promise.outcome = outcome;
      pending = { kind, key, promise };
      return promise;
    }
    const owns = (r) => !!r && r.generation === generation;
    return { begin, cancel, owns };
  }
  return { create };
})();
Object.freeze(SessionEntry);

/* GameModes (#9562 m1, #6545 P7): the one writer of G.flow / G.session. It shares this eager slot
 * (eagerScripts is exact; SessionKind in js/race/session-kind.js is LAZY_RACE_SESSION, and the
 * title doors fire before that bundle). enter(G, id, {practice, duel}) writes flow first — game.js's
 * setter engages Career and SeasonCal — then session; practice/duel only when passed.
 * tests/unit/game-modes.test.mjs pins each title door's writes and the direct-write count. */
var GameModes;
GameModes = Object.freeze((function () {
  const mode = (flow, session) => Object.freeze({ flow, session });
  const MODES = Object.freeze({
    race: mode("gp", "race"), tt: mode("gp", "tt"), season: mode("season", "race"), career: mode("career", "race"),
  });
  function enter(G, id, opts) {
    const m = MODES[id];
    if (!m) throw new Error("GameModes.enter: unknown mode " + id);
    G.flow = m.flow;
    G.session = m.session;
    if (opts && opts.practice !== undefined) G.practice = !!opts.practice;
    if (opts && opts.duel !== undefined) G.duel = !!opts.duel;
    return m;
  }
  // m2: the flow-only doors (session untouched) and the exact-pair restore of a saved {flow, session}.
  function setFlow(G, flow) { G.flow = flow; }
  function restore(G, p) {
    G.flow = p.flow;   // through the setter first, as enter does
    G.session = p.session;
  }
  // The circuit-picker tail: build it, show it over the title, optionally queue its flyby.
  function openPicker(G, opts) {
    G.buildSelect();
    Screens.go("select", { hide: ["overlay"] });
    if (opts && opts.flyby && G.scheduleFlybyTrack) G.scheduleFlybyTrack(true);
  }
  return { MODES, enter, setFlow, restore, openPicker };
})());
