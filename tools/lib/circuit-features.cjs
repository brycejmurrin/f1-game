"use strict";
// Game circuit id → reference-trace feature id: the one owner (#7408 row 11).
// @doc Game circuit id → reference-trace feature id: the one map the track tools and the accuracy tests read.
// @skill survey-track
// Read by tests/helpers/track-accuracy-map.mjs (the accuracy spec and its node
// port), tools/track/import-circuit-path.mjs and tools/track/startline-snap.cjs.
// tools/gen/bake-elevation.mjs keeps its own deliberate subset.

// The first import set from bacinger/f1-circuits (import-circuit-path calls it
// COMMITTED). Group names are import sets, not the live calendar: a def's own
// `classic` flag is the picker's truth (imola is classic, istanbul is back).
const CALENDAR = {
  abudhabi: "ae-2009", albert_park: "au-1953", bahrain: "bh-2002",
  baku: "az-2016", cota: "us-2012", hungaroring: "hu-1986",
  imola: "it-1953", interlagos: "br-1940", jeddah: "sa-2021",
  madrid: "es-2026", mexico: "mx-1962", miami: "us-2022",
  monaco: "mc-1929", monza: "it-1922", montreal: "ca-1978",
  qatar: "qa-2004", redbull: "at-1969", shanghai: "cn-2004",
  silverstone: "gb-1948", singapore: "sg-2008", spa: "be-1925",
  suzuka: "jp-1962", vegas: "us-2023", zandvoort: "nl-1948",
};

// The second import set: circuits that were retired when imported — same
// upstream dataset, so they are held to the same shape and direction bar.
const CLASSICS = {
  hockenheim: "de-1932", nurburgring: "de-1927", catalunya: "es-1991",
  sepang: "my-1999", istanbul: "tr-2005", paul_ricard: "fr-1969",
  portimao: "pt-2008", sochi: "ru-2014", mugello: "it-1914",
  magny_cours: "fr-1960", estoril: "pt-1972", kyalami: "za-1961",
  watkins_glen: "us-1956", indianapolis: "us-1909", buenos_aires: "ar-1952",
  jacarepagua: "br-1977",
};

// Recovered from OpenStreetMap (tools/track/osm-circuits.json) because the
// bacinger file carries exactly 40 features and the game had all of them, so
// the feature id is just the circuit id. READ THE VERDICT DIFFERENTLY for
// these: the other 40 are compared against a survey made independently of
// this game's traces, which is real agreement; these share an OSM extract
// with the def they are compared to, so a pass only proves the build pipeline
// (Catmull-Rom, startFrac, reverse) did not distort the ring it was handed.
// The accuracy evidence for them is the stitched-vs-researched length delta
// recorded in each def's header. A NEW OSM circuit adds its id here AND its
// feature to tests/data/f1-circuit-reference.geojson, written by
// `node tools/track/stitch-osm-ring.mjs <id> --out tests/data/f1-circuit-reference.geojson`
// (nothing else writes one there; refresh-f1-circuit-reference.mjs is bacinger-only).
const OSM = {
  fuji: "fuji", okayama: "okayama", korea: "korea", jerez: "jerez",
  donington: "donington", anderstorp: "anderstorp", brands_hatch: "brands_hatch",
  zolder: "zolder", dijon: "dijon", buddh: "buddh", mont_tremblant: "mont_tremblant",
  mosport: "mosport",
};

const CIRCUIT_MAP = { ...CALENDAR, ...CLASSICS, ...OSM };

module.exports = { CALENDAR, CLASSICS, OSM, CIRCUIT_MAP };
