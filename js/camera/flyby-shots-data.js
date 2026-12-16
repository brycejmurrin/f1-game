"use strict";
/* Apex 26 — FLYBY SHOT TABLE: the shipped pre-race flyby sequence.
 *
 * Algebra lives in js/camera/flyby-seq.js (FlybySeq). This file holds the
 * shots. bake-flyby.mjs rewrites the two-space `const DEFAULT` literal;
 * the header is not the data:
 *   { at: "start"|"pole"|"grid"|"corner", n, off, x, y }
 */
const FlybyShotsData = (function () {
  /* ONE SHOT PER ROW; durations are fractions of the flyby (planned against
     FlybySeq.REF_S, the loading screen's FLY_MS), so retuning the budget
     rebalances all of them rather than truncating the last.

     PANS ARE SLOW AND SHORT. The first cut swung 0.45 rad in 1.2 s and read as a
     camera being yanked; the same 0.2 rad over 3 s reads as a crane.

     EVERY SHOT HAS A SUBJECT, and the bearings/sides are the relative ones the
     header describes, so the subject is the same thing on every circuit:
       wide        the start straight in the foreground, the lap behind it
       wide2       the far side of the lap, lower and closer
       landmark1/2 this circuit's own buildings, from the TRACK side, low,
                   looking UP so they stand against the sky with the circuit
                   in front of them (looking DOWN from above their centre
                   gives towers against grass, no horizon, no track)
       turn-*      from the OUTSIDE of the turn, raised like a trackside stand
       grid-crane  up behind the back row: the whole field, long lens
       grid        up the aisle between the columns, ending among the front
                   rows with the start gantry ahead */
  const DEFAULT = [
    // RACE START (#4745 C): the player's menu car rolls out of the pit lane (rollHero), broadcast-only.
    {
      id: "pit-exit", dur: 0.07, ease: "out", roll: "pitexit",
      eye: [{ at: "pitexit", off: -34, x: 0, y: 1.5 }, { at: "pitexit", off: -20, x: 0, y: 1.3 }],
      look: [{ at: "pitexit", off: 6, x: 0, y: 0.8 }, { at: "pitexit", off: 26, x: 0, y: 0.8 }],
      fov: [44, 38],
    },
    // ---- establish: where are we -------------------------------------------
    {
      id: "wide", dur: 0.07, ease: "inOut", sway: 0.35,
      eye: [{ at: "centre", bear: -0.30, distR: 1.10, yR: 0.36 },
            { at: "centre", bear: -0.12, distR: 1.00, yR: 0.32 }],
      look: [{ at: "centre", distR: 0, yR: 0 }, { at: "centre", distR: 0, yR: 0 }],
      fov: [36, 38],
    },
    {
      id: "wide2", dur: 0.06, ease: "inOut", sway: 0.25,
      eye: [{ at: "centre", bear: 2.35, distR: 0.80, yR: 0.30 },
            { at: "centre", bear: 2.55, distR: 0.70, yR: 0.25 }],
      look: [{ at: "centre", distR: 0, yR: 0 }, { at: "centre", distR: 0, yR: 0 }],
      fov: [36, 39],
    },
    // ---- this circuit in particular ----------------------------------------
    {
      id: "landmark1", dur: 0.08, ease: "inOut",
      eye: [{ at: "landmark", rank: 0, bear: -0.28, distK: 1.7, yK: -0.15, y: 12 },
            { at: "landmark", rank: 0, bear: -0.08, distK: 1.5, yK: -0.1, y: 12 }],
      look: [{ at: "landmark", rank: 0, distK: 0, yK: 0.2 }, { at: "landmark", rank: 0, distK: 0, yK: 0.25 }],
      fov: [38, 40],
    },
    {
      id: "landmark2", dur: 0.07, ease: "inOut",
      eye: [{ at: "landmark", rank: 1, bear: 0.30, distK: 1.8, yK: -0.1, y: 12 },
            { at: "landmark", rank: 1, bear: 0.10, distK: 1.6, yK: -0.05, y: 12 }],
      look: [{ at: "landmark", rank: 1, distK: 0, yK: 0.15 }, { at: "landmark", rank: 1, distK: 0, yK: 0.2 }],
      fov: [38, 41],
    },
    // ---- the corners you will actually drive --------------------------------
    {
      id: "turn-first", dur: 0.09, ease: "inOut",
      eye: [{ at: "corner", n: "first", off: -60, x: 16, y: 9 },
            { at: "corner", n: "first", off: 0, x: 18, y: 8 }],
      look: [{ at: "corner", n: "first", off: -12, x: 0, y: 0.6 },
             { at: "corner", n: "first", off: 30, x: 0, y: 0.6 }],
      fov: [38, 42],
    },
    {
      id: "turn-mid", dur: 0.09, ease: "inOut",
      eye: [{ at: "corner", n: "lore", off: -35, x: 16, y: 9 },
            { at: "corner", n: "lore", off: 0, x: 18, y: 8 }],
      // Held on the APEX and 20 m past it, not 15-55 m down the road: the lore
      // corner is often the slowest one, and past a 10 m hairpin that aim swung
      // behind the camera (frame-report, 16 circuits: 40 -> 52; renders agree).
      // An apex aim once filmed a kerb from above from a fence-line camera;
      // 16-18 m out and 8-9 m up, this one keeps the whole bend and its exit.
      look: [{ at: "corner", n: "lore", off: 0, x: 0, y: 0.6 },
             { at: "corner", n: "lore", off: 20, x: 0, y: 0.6 }],
      fov: [42, 44],
    },
    {
      id: "turn-late", dur: 0.09, ease: "inOut",
      eye: [{ at: "corner", n: "fastest", off: -35, x: 13, y: 6 },
            { at: "corner", n: "fastest", off: 20, x: 14, y: 5 }],
      look: [{ at: "corner", n: "fastest", off: 5, x: 0, y: 0.6 },
             { at: "corner", n: "fastest", off: 45, x: 0, y: 0.6 }],
      fov: [40, 43],
    },
    // ---- and then the grid you start from ------------------------------------
    // The road draws without slope-scaled depth bias (PR #248), so the grid can
    // be filmed from ahead of pole.
    {
      id: "grid-walk", dur: 0.07, ease: "inOut",
      // THE GRID WALK: head height, a slow dolly up the aisle (the pole anchor
      // is the centreline); a grid too small for the numbered slots (time trial,
      // duel) leaves it out. From the BACK half: from rows 5-6 only 20-26 % of
      // the grid stayed in frame (frame report, 2026-10-04); behind row 14,
      // 14-15 of 22 are ahead. The look stays on ONE column (slots 4 and 2):
      // 4 -> 3 crossed the aisle, a 6 m swing no squeeze can slow.
      eye: [{ at: "pole", off: -118, x: 0, y: 1.7 }, { at: "pole", off: -110, x: 0, y: 1.7 }],
      look: [{ at: "slot", n: 4, off: 0, x: 0, y: 0.6 }, { at: "slot", n: 2, off: 0, x: 0, y: 0.6 }],
      fov: [50, 46],
    },
    {
      id: "grid-crane", dur: 0.09, ease: "inOut",
      // A slow crane behind the back row, long lens, on the aisle's line and tight
      // behind the last row (from 6 m left, 38 m back Bahrain's crane filmed its
      // trackside hoarding across two thirds of the frame).
      eye: [{ at: "grid", off: -16, x: -1, y: 2.2 }, { at: "grid", off: -8, x: 0, y: 5.8 }],
      // Aimed at MID-GRID, not at pole: a grid that runs out of the final bend
      // (Bahrain's) puts pole round the corner, and the sightline to it crossed
      // the grandstand on the inside of the curve.
      look: [{ at: "grid", off: 45, x: 0, y: 0.8 }, { at: "grid", off: 85, x: 0, y: 0.8 }],
      fov: [30, 32],
    },
    {
      id: "grid-front", dur: 0.10, ease: "inOut",
      // THE FRONT ROW, FROM THE START LINE, looking back down the grid: pole big,
      // the field behind. Close and a little off the aisle: 40+ m out on a long
      // lens left the cars at 1-2 % of the frame and the eye inside Bahrain's and
      // Istanbul's grandstands (frame-report, eight circuits).
      eye: [{ at: "pole", off: 14, x: 3.5, y: 2.2 }, { at: "pole", off: 10, x: 2.5, y: 1.8 }],
      look: [{ at: "pole", off: -12, x: 0, y: 0.6 }, { at: "pole", off: -12, x: 0, y: 0.6 }],
      fov: [40, 40],
    },
    {
      id: "grid-mine", dur: 0.12, ease: "out",
      // YOUR CAR, in the slot the race starts you from (menuGridCars tells
      // FlybySeq which): a low push-in from two rows back, looking past it at the
      // lights — the frame the race's own camera takes over from.
      eye: [{ at: "slot", n: "player", off: -22, x: 0, y: 1.9 }, { at: "slot", n: "player", off: -9, x: 0, y: 1.5 }],
      look: [{ at: "slot", n: "player", off: 6, x: 0, y: 0.9 }, { at: "start", off: 30, x: 0, y: 1.2 }],
      fov: [36, 40],
    },
  ];
  return { DEFAULT };
})();
Object.freeze(FlybyShotsData);
