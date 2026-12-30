/* The coach's lap-loss tracker (CoachLapTracker, LAZY_RACE_SESSION, #9661 m2): where a lap lost time, corner by
   corner. A leaf of DrivingCoachBody's create() closure (js/race/driving-coach.js, which loads after it and creates one
   per coach). It reads the façade (g.track, g.raceT, g.cautionLevel()) and the Ghost; it writes only its own state,
   and hands a closed lap's worst segment to the body's onLap, which owns the announcement. Pinned by
   tests/unit/coach-lap-tracker-characterization.test.mjs.

   The coach's tips answer "is the car at its limit"; they cannot answer
   "where am I slow", which is the question that actually moves lap times.
   This does, by differencing your elapsed time against the ghost's at the
   same ARC POSITION — the game knows where the car is on the road, so it
   sidesteps the distance-alignment error that GPS-based tools correct for
   (a tighter line reads as less distance driven and the deltas stop summing). */
"use strict";
const CoachLapTracker = (function () {
  function create(g, { onLap } = {}) {
    let bounds = null, boundId = "", boundTotal = 0, boundTurns = 0, prevS = null, lastMark = null, lines = 0;
    let segs = [], lapReport = null;
    // Segment i runs from turn i's apex to the NEXT apex, so it carries the
    // corner AND the straight after it. That is deliberate: exit speed
    // propagates down the following straight, so attributing that straight to
    // the corner that caused it is the only honest split. Naive apex-to-apex
    // windows credit the straight and hide the exit that paid for it.
    function cornerBounds() {
      const t = g.track, turns = t && t.def && t.def.turns;
      if (!turns || turns.length < 2 || !(t.total > 0)) return null;
      const id = t.def.id || "";
      if (boundTotal !== t.total || boundTurns !== turns.length || boundId !== id) {
        boundId = id; boundTotal = t.total; boundTurns = turns.length;
        bounds = turns.map((f, i) => ({ turn: i + 1, s: ((((f % 1) + 1) % 1)) * t.total }));
      }
      return bounds;
    }
    // Did the car pass `x` going forwards between `a` and `b`? Wrap-safe.
    const crossed = (a, b, x) => b >= a ? (x > a && x <= b) : (x > a || x <= b);
    function closeLapReport() {
      const rows = segs; segs = [];
      if (rows.length < 2) return;
      const worst = rows.reduce((m, r) => r.lost > m.lost ? r : m);
      lapReport = { total: rows.reduce((n, r) => n + r.lost, 0), worst: { ...worst },
        segments: rows.slice().sort((a, b) => b.lost - a.lost).map(r => ({ ...r })) };
      if (onLap) onLap(worst);
    }
    function track(c) {
      const bs = cornerBounds();
      if (!bs || !c || !Ghost.timeAt) { prevS = c ? c.s : null; return; }
      const s = c.s, a = prevS, total = g.track.total;
      prevS = s;
      if (a == null || !Number.isFinite(s)) return;
      if (s < a) lines++;   // a forward frame that wraps crossed the line (a teleport back returns below)
      // A practice retry, a rescue or an incident takeover moves the car along
      // the arc without driving it. Forward-of-half-a-lap in one frame is that,
      // not a lap: measuring across it would invent a segment worth minutes.
      if ((((s - a) % total) + total) % total > total * 0.5) { lastMark = null; segs = []; return; }
      // A lap with a caution, a pit stop or a red-flag hold in it is not a
      // lap to coach: its "loss" is the neutralisation, charged to one corner.
      if (g.cautionLevel() > 0 || (c.pitState && c.pitState !== "none")) { lastMark = null; segs = []; return; }
      for (const b of bs) {
        if (!crossed(a, s, b.s)) continue;
        // The reference is always the player's OWN personal-best Ghost, never a loaded
        // rival (GhostShare guest) that the ghost car / DELTA chip may be racing.
        // Each mark carries the best lap its ghost time was read against (#11261 C1).
        const gt = Ghost.timeAt(b.s), now = { turn: b.turn, t: g.raceT, g: gt, best: Ghost.bestTime ? Ghost.bestTime() : 0, line: lines };
        if (lastMark && lastMark.g != null && gt != null && now.t > lastMark.t) {
          // The ghost's clock restarts at the line, so a segment spanning it
          // reads negative until the reference lap is added back: the lap the
          // EARLIER mark was read on. A personal best swaps the ghost at that
          // line, so the old ghost runs mark→line and the new one line→now;
          // the new best would charge this corner the whole PB gain. A swap
          // anywhere but that one line mixes two laps: no segment.
          let ref = gt - lastMark.g;
          if (ref < 0) ref += lastMark.best;
          if (now.best !== lastMark.best && now.line !== lastMark.line + 1) ref = 0;
          if (ref > 0) segs.push({ turn: lastMark.turn, lost: (now.t - lastMark.t) - ref });
        }
        lastMark = now;
        // A lap is turn 1 to turn 1, NOT line to line: anchoring on the first
        // apex is what keeps the segment that spans the start line — usually
        // the last corner's exit onto the main straight — in the report.
        if (b.turn === 1) closeLapReport();
      }
    }
    return {
      cornerBounds, track,
      clearPrev() { prevS = null; },   // a frame that is not a measured lap: the next one starts no segment
      reset() { prevS = null; lastMark = null; segs = []; lapReport = null; },
      report: () => lapReport,   // the live report (callers copy it before handing it out)
    };
  }
  return { create };
})();
Object.freeze(CoachLapTracker);
