/* Apex 26 — SceneryCellGrid: the XZ spatial hash of TrackBuildProps' mass and barrier indexes.
   create(cell) buckets an id in every `cell`-metre cell its rect touches; forRect visits a query
   rect's cells in x-then-z order and each bucket in insertion order, and stops at the first id
   `hit` returns true for. Hot path: no allocation per query. Carved out of build-props.js
   buildSteps (#9285 m1, #6640 C11). LAZY_TRACK_BUILD and TRACK_VM, before build-props.js. */
const SceneryCellGrid = (function () {
  "use strict";

  function create(cell) {
    const m = new Map(), key = (cx, cz) => cx * 100003 + cz;
    return {
      get size() { return m.size; },
      insertRect(x0, z0, x1, z1, id) {
        const cx0 = Math.floor(x0 / cell), cx1 = Math.floor(x1 / cell);
        const cz0 = Math.floor(z0 / cell), cz1 = Math.floor(z1 / cell);
        for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
          const k = key(cx, cz);
          let b = m.get(k); if (!b) m.set(k, b = []);
          b.push(id);
        }
      },
      forRect(x0, z0, x1, z1, hit) {
        const cx0 = Math.floor(x0 / cell), cx1 = Math.floor(x1 / cell);
        const cz0 = Math.floor(z0 / cell), cz1 = Math.floor(z1 / cell);
        for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
          const b = m.get(key(cx, cz)); if (!b) continue;
          for (let j = 0; j < b.length; j++) if (hit(b[j])) return true;
        }
        return false;
      },
    };
  }

  return { create };
})();
Object.freeze(SceneryCellGrid);
