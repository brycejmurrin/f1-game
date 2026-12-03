// track-accuracy-map.mjs — the game ↔ bacinger/f1-circuits mapping and the
// race-direction overrides, shared by the browser spec
// (tests/specs/f1-track-accuracy.spec.js) and its node port
// (tests/unit/track-accuracy-circuits.test.mjs) so the two cannot drift.
// Pure data; the circuit map is re-exported from its tools/lib owner.

// GeoJSON line order is not a race-direction guarantee. Where the source line
// runs opposite the real Grand Prix lap, orient the reference explicitly — the
// matching circuit def then carries `reverse: true` so the game drives it the
// right way round and the two still agree here.
export const RACE_DIRECTION_OVERRIDES = {
  "mc-1929": "CW",   // Monaco
  "fr-1969": "CW",   // Paul Ricard
  // Kyalami races ANTI-clockwise (SRO/IGTC 2023 Kyalami 9 Hour briefing notes
  // p. 8; Crowthorne a left). This row said "CW" until #5316 CIRC2-05 and so
  // agreed with the game's backwards lap; pinned now so neither can drift back.
  "za-1961": "CCW",  // Kyalami
  // Marina Bay races ANTI-clockwise, and this reference line does not: of the
  // eleven circuits here that are anti-clockwise in reality, ten compute
  // anti-clockwise and sg-2008 alone computes clockwise. Sourced away from the
  // upstream dataset — Pirelli ("cars are driving anti-clockwise"), Singapore's
  // National Library Board ("the cars would run anti-clockwise"), and Turn 1 is
  // a left. Without this the test still PASSED, because it compares the game
  // against the reference and both were backwards together.
  "sg-2008": "CCW",  // Singapore
};

// game circuit id → reference feature id. One owner, tools/lib/circuit-features.cjs
// (#7408 row 11), which also says how to read the OSM-recovered rows.
export { CIRCUIT_MAP } from "../../tools/lib/circuit-features.cjs";
