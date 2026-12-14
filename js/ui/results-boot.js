/* Apex 26 — results sheet boot stub (FULL). The DOM builders live in
   GameResultsSheet (LAZY_RESULTS_SHEET); game.js still calls GameResults.create. */
const GameResults = (function () {
"use strict";

let _load = null, _qualiLoad = null;

function qualiResident() {
  // QualiSheet paints with GameResultsSheet.row. Either file can 404 alone.
  return typeof QualiSheet !== "undefined" && typeof GameResultsSheet !== "undefined" && typeof GameResultsSheet.row === "function";
}

function ensureSheet() {
  if (typeof GameResultsSheet !== "undefined") return Promise.resolve(true);
  if (_load) return _load;
  const files = (typeof ApexRoster !== "undefined" && ApexRoster.LAZY_RESULTS_SHEET) || [];
  const edges = (typeof ApexRoster !== "undefined" && ApexRoster.LAZY_RESULTS_SHEET_EDGES) || [];
  if (!files.length || typeof ScriptLoader === "undefined") {
    Log.warn("ui", "results sheet bundle is not in this build");
    return Promise.resolve(false);
  }
  _load = ScriptLoader.create().load(files, edges, { strict: true }).then((ok) => {
    if (!ok || typeof GameResultsSheet === "undefined") {
      _load = null;
      Log.warn("ui", "the results sheet bundle did not load");
      return false;
    }
    return true;
  }).catch((e) => {
    _load = null;
    Log.warn("ui", "the results sheet bundle did not load: " + (e && e.message || e));
    return false;
  });
  return _load;
}

// openQualiBody awaits this before setState / loadTrack / dismissing the cover.
// Unlike ensureSheet, a resident Results sheet does not skip a missing QualiSheet.
function ensureQuali() {
  if (qualiResident()) return Promise.resolve(true);
  if (_qualiLoad) return _qualiLoad;
  const files = (typeof ApexRoster !== "undefined" && ApexRoster.LAZY_RESULTS_SHEET) || [];
  const edges = (typeof ApexRoster !== "undefined" && ApexRoster.LAZY_RESULTS_SHEET_EDGES) || [];
  if (!files.length || typeof ScriptLoader === "undefined") {
    Log.warn("ui", "qualifying sheet bundle is not in this build");
    return Promise.resolve(false);
  }
  _qualiLoad = ScriptLoader.create().load(files, edges, { strict: true }).then(() => {
    _qualiLoad = null;
    if (!qualiResident()) {
      Log.warn("ui", "the qualifying sheet bundle did not load");
      return false;
    }
    return true;
  }).catch((e) => {
    _qualiLoad = null;
    Log.warn("ui", "the qualifying sheet bundle did not load: " + (e && e.message || e));
    return false;
  });
  return _qualiLoad;
}

function create(G) {
  Log.info("ui", "GameResults.create");
  let real = null, quali = null;
  function readyReal() {
    if (!real && typeof GameResultsSheet !== "undefined") real = GameResultsSheet.create(G);
    return real;
  }
  // The #quali painter rides the same bundle: it only paints after a session ran.
  function readyQuali() {
    if (!quali && typeof QualiSheet !== "undefined") quali = QualiSheet.create(G);
    return quali;
  }
  // Prefetch at boot (sync create): startRace awaits ensureLoaded; menu taps
  // usually hit a warm bundle.
  ensureSheet();
  // A cold call replays when its own bundle lands, else logs.
  function wrap(name, ready = readyReal, ensure = ensureSheet) {
    return (...args) => {
      const r = ready();
      if (r) return r[name](...args);
      ensure().then(() => { const f = /** @type {any} */ (ready()); if (f) f[name](...args); else Log.warn("ui", name + " dropped"); });
    };
  }
  const q = (name) => wrap(name, readyQuali, ensureQuali);
  return {
    buildResults: wrap("buildResults"),
    buildTTResults: wrap("buildTTResults"),
    buildStandings: wrap("buildStandings"),
    buildChampion: wrap("buildChampion"),
    quali: { build: q("build"), open: q("open"), close: q("close") },
  };
}

return { create, ensureLoaded: ensureSheet, ensureQuali };
})();
Object.freeze(GameResults);
