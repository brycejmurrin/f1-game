/* Apex 26 — LapRecord: time-trial record and sector-clock state moved out of game.js.
   The bag is mutable; game.js reads and writes the same fields it used to own.
   current() is the newest bag (game.js makes one at eval): SimState's sectorValid
   part reads it there, so sector validity needs no G member (#7931). */
const LapRecord = (function () {
  "use strict";

  let live = null;   // the newest bag: current()
  function create() {
    return live = {
      ttRecord: Infinity,
      ttNewRecord: false,
      ttLaps: [],
      ttSessionTs: 0,
      sectorStartT: 0,
      sectorIdx: 0,
      sectorValid: true,
      sectorBests: [Infinity, Infinity, Infinity],
      fieldSectorBests: [Infinity, Infinity, Infinity],
      sectorLast: [null, null, null],
    };
  }

  return { create, current: () => live };
})();
Object.freeze(LapRecord);
