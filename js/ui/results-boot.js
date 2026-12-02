/* Apex 26 — results sheet boot stub (FULL). The DOM builders live in
   GameResultsSheet (LAZY_RESULTS_SHEET); game.js still calls GameResults.create. */
const GameResults = (function () {
"use strict";

let _load = null;

function resultsReady() { return typeof GameResultsSheet !== "undefined"; }
function qualiReady() { return resultsReady() && typeof QualiSheet !== "undefined"; }

function ensureSheet(ready = resultsReady) {
  if (ready()) return Promise.resolve(true);
  if (!_load) {
    const files = (typeof ApexRoster !== "undefined" && ApexRoster.LAZY_RESULTS_SHEET) || [];
    const edges = (typeof ApexRoster !== "undefined" && ApexRoster.LAZY_RESULTS_SHEET_EDGES) || [];
    if (!files.length || typeof ScriptLoader === "undefined") {
      Log.warn("ui", "results sheet bundle is not in this build");
      return Promise.resolve(false);
    }
    _load = ScriptLoader.create().load(files, edges, { strict: true })
      .catch((e) => Log.warn("ui", "the results sheet bundle did not load: " + (e && e.message || e)))
      .finally(() => { _load = null; });
  }
  // A partially loaded bundle can already meet one consumer's requirements.
  return _load.then(() => ready());
}

function create(G) {
  Log.info("ui", "GameResults.create");
  let real = null, quali = null;
  function readyReal() {
    if (!real && resultsReady()) real = GameResultsSheet.create(G);
    return real;
  }
  // The #quali painter rides the same bundle: it only paints after a session ran.
  function readyQuali() {
    if (!quali && qualiReady()) quali = QualiSheet.create(G);
    return quali;
  }
  // Prefetch at boot (sync create): startRace awaits ensureLoaded; menu taps
  // usually hit a warm bundle.
  ensureSheet();
  function wrap(name, ready = readyReal, available = resultsReady) {
    return (...args) => {
      const r = ready();
      if (r) return r[name](...args);
      ensureSheet(available).then((ok) => { const impl = ok && ready(); if (impl) impl[name](...args); });
    };
  }
  return {
    buildResults: wrap("buildResults"),
    buildTTResults: wrap("buildTTResults"),
    buildStandings: wrap("buildStandings"),
    buildChampion: wrap("buildChampion"),
    quali: {
      ensureLoaded: () => ensureSheet(qualiReady),
      build: wrap("build", readyQuali, qualiReady),
      open: wrap("open", readyQuali, qualiReady),
      close: wrap("close", readyQuali, qualiReady),
    },
  };
}

return { create, ensureLoaded: () => ensureSheet() };
})();
Object.freeze(GameResults);
