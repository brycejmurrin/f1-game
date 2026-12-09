#!/usr/bin/env node
// Generate screenshot targets from required, actually emitted scenery models.
// Camera stations use source viewpoints where possible, else the built road.
// @doc Regenerate/check the all-circuit emitted-scenery screenshot location catalog.
//
// The catalog carries NO input fingerprint (2026-11-10, tooling hunt row 2): a committed hash of every TRACK_VM
// file made any two garage/scenery/circuit PRs conflict on one line by construction. Staleness is `--check`
// (rebuild every circuit and compare, about a minute). A passed check or a write records
// `artifacts/cache/scenery-catalog.json` = { inputs: scenerySourceDigest, catalog: sha256 of the file }, and
// `--check --cached` answers from that receipt when both still match (the unit test's path).
//
// BUILT ON DEMAND, NOT COMMITTED (2026-11-11, issue #5427): the catalog is gitignored (ON_DEMAND_PATHS in
// tools/lib/generated-paths.mjs), so two PRs that each change a circuit no longer conflict in it. A reader calls
// `ensureCatalog()` (through tools/gen/ensure-built.mjs `ensureOnDemand`): the receipt answers in ~50 ms when
// inputs and bytes are unchanged; a missing, stale or hand-edited copy is rebuilt (~47 s); a throw fails the reader.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { buildContext } = require("../lib/track-build-vm.cjs");
const { createHash } = require("node:crypto");
const { scenerySourceDigest } = require("./scenery-source-hash.cjs");

const root = path.resolve(__dirname, "../..");
const dir = path.join(root, "tests/data/landmarks");
const outFile = path.join(__dirname, "scenery-locations.json");
const round = (v, digits) => Number(v.toFixed(digits));
// Rounding a station just before the timing line can produce 1, which is lap zero.
const catalogFrac = (frac) => round(frac, 6) % 1;
// A model can sit nearer a different road segment from the one it was authored
// to be seen from. These viewpoints are explicit in the current scenery source
// or circuit brief; "authored" values pass through the BUILT TrackSpace shift.
const VIEWPOINTS = {
  "baires-control-tower": { authored: .995, source: "js/circuits/scenery/buenos_aires.js anchor K(0.995)" },
  "donington-hollywood-stand": { authored: .188, source: "js/circuits/scenery/donington.js sHollywood" },
  "donington-ema-airliner": { authored: .640, source: "js/circuits/scenery/donington.js sAir" },
  "estoril-aldeia": { authored: .260, source: "js/circuits/scenery/estoril.js anchor K(0.26)" },
  "estoril-deposito": { authored: .620, source: "js/circuits/scenery/estoril.js anchor K(0.62)" },
  "estoril-moinho": { authored: .440, source: "js/circuits/scenery/estoril.js anchor K(0.44); geographic identity uncertain" },
  "fuji-speedway-hotel": { authored: .168, source: "js/circuits/scenery/fuji.js anchor K(0.168)" },
  "fuji-mount-fuji": { racing: .120, source: "docs/tracks/fuji.md §4 skyline viewing station" },
  "hockenheim-infield-compound": { authored: .890, source: "js/circuits/scenery/hockenheim.js anchor K(0.890)" },
  "imola-hill-villas": { racing: .355, source: "js/circuits/scenery/imola.js anchor R(0.355)" },
  "interlagos-guarapiranga": { authored: .420, source: "js/circuits/scenery/interlagos.js anchor K(0.42)" },
  "interlagos-guarapiranga-shore": { authored: .400, source: "js/circuits/scenery/interlagos.js anchor K(0.40)" },
  "jacarepagua-fishing-skiff": { authored: .448, source: "js/circuits/scenery/jacarepagua.js anchor K(0.448)" },
  "jacarepagua-sail-skiff-a": { authored: .478, source: "js/circuits/scenery/jacarepagua.js anchor K(0.478)" },
  "jacarepagua-sail-skiff-b": { authored: .508, source: "js/circuits/scenery/jacarepagua.js anchor K(0.508)" },
  "jeddah-blue-sail": { authored: .275, source: "js/circuits/scenery/jeddah.js anchor K(0.275)" },
  "jeddah-flagpole": { authored: .300, source: "js/circuits/scenery/jeddah.js anchor K(0.30)" },
  "jeddah-fountain": { authored: .200, source: "js/circuits/scenery/jeddah.js anchor K(0.20)" },
  "jerez-ovni": { racing: .002, source: "js/circuits/scenery/jerez.js anchor K(sl(0.002))" },
  "kyalami-headgear": { authored: .660, source: "js/circuits/scenery/kyalami.js anchor K(0.66)" },
  "magny-cours-ferme": { authored: .340, source: "js/circuits/scenery/magny_cours.js anchor K(0.34)" },
  "magny-cours-bourg": { authored: .620, source: "js/circuits/scenery/magny_cours.js anchor K(0.62)" },
  "mexico-peraltada-stand": { authored: .935, source: "js/circuits/scenery/mexico.js anchor K(0.935)" },
  "montreal-biosphere": { authored: .300, source: "js/circuits/scenery/montreal.js anchor K(0.30)" },
  "paul-ricard-cabanon": { authored: .235, source: "js/circuits/scenery/paul_ricard.js anchor K(0.235)" },
  "paul-ricard-drywall": { authored: .235, source: "js/circuits/scenery/paul_ricard.js anchor K(0.235)" },
  "portimao-moinho": { authored: .415, source: "js/circuits/scenery/portimao.js anchor K(0.415)" },
  "sepang-klia-skyline": { authored: .420, source: "js/circuits/scenery/sepang.js anchor K(0.42)" },
  "sochi-adler-arena": { authored: .225, source: "js/circuits/scenery/sochi.js anchor K(0.225)" },
  "sochi-flame-tower": { authored: .115, source: "js/circuits/scenery/sochi.js anchor K(0.115)" },
  "sochi-iceberg-palace": { authored: .290, source: "js/circuits/scenery/sochi.js anchor K(0.290)" },
  "sochi-olympic-rings": { authored: .062, source: "js/circuits/scenery/sochi.js anchor K(0.062)" },
  "sochi-shayba-arena": { authored: .245, source: "js/circuits/scenery/sochi.js anchor K(0.245)" },
  "spa-raidillon-gold-dual-jumbotron": { authored: .159, source: "js/circuits/scenery/spa.js anchor K(0.159)" },
  "spa-eau-rouge-brook-crossing": { racing: .1336, source: "js/circuits/scenery/spa.js anchor K(sl(0.1336))" },
  "spa-timing-tower": { authored: .985, source: "js/circuits/scenery/spa.js timingTower K(0.985)" },
  "zolder-sterrenwacht": { authored: .4338, source: "js/circuits/scenery/zolder.js anchor K(0.4338)" },
};
const DISPLAY_NAMES = {
  "albert-msac": "MSAC",
  "baires-terrace-curvon": "Curvón Terrace",
  "donington-ema-airliner": "EMA Airliner",
  "hockenheim-sued-tribune": "Süd Tribune",
  "jerez-ovni": "El Ovni",
  "madrid-sf-tribuna": "Start/Finish Tribuna",
  "miami-msc-yacht-club": "MSC Yacht Club",
  "miami-mia-sign": "MIA Sign",
  "qatar-t1-vvip-canopy": "Turn 1 VVIP Canopy",
  "sepang-klia-skyline": "KLIA Skyline",
  "zolder-sf-museum": "Start/Finish Museum",
};
const MODEL_PREFIXES = {
  brands_hatch: "brands-", buenos_aires: "baires-", indianapolis: "indy-",
  magny_cours: "magny-cours-", mont_tremblant: "tremblant-",
  paul_ricard: "paul-ricard-", watkins_glen: "glen-",
};

function bounds(pos) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let j = 0; j < 3; j++) {
    lo[j] = Math.min(lo[j], pos[i + j]);
    hi[j] = Math.max(hi[j], pos[i + j]);
  }
  if (!Number.isFinite(lo[0])) throw new Error("Empty model geometry");
  return { center: lo.map((v, j) => (v + hi[j]) / 2), groundY: lo[1] };
}

/**
 * Build the catalog rows. `tracks` limits the build to those circuits (a one-track listing, ~2 s, never written:
 * shot-survey --list-locations on a stale receipt); the all-circuit viewpoint check runs only on a full build.
 * @param {{ tracks?: string[] }} [opts]
 */
function generate({ tracks } = {}) {
  const context = buildContext();
  const rows = [], omitted = [];
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith(".json")).sort()) {
    const trackId = path.basename(file, ".json");
    if (tracks && !tracks.includes(trackId)) continue;
    const ids = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")).ids;
    const def = context.Tracks.LIST.find(d => d.id === trackId);
    if (!def) throw new Error(`Unknown landmark track ${trackId}`);
    const mark = context.mark();
    const track = context.Tracks.build(def);
    const blocks = track.propsGeo.__blocks || [];
    for (const id of ids) {
      const matches = blocks.filter(b => b.id === id);
      const localId = id.replace(new RegExp(`^${trackId}[-:]`), "");
      const prefix = MODEL_PREFIXES[trackId];
      const slug = (prefix && localId.startsWith(prefix) ? localId.slice(prefix.length) : localId)
        .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      if (!slug) throw new Error(`${id}: empty scenery slug`);
      if (!matches.length) {
        const diag = track.modelDiagnostics || {};
        const issue = [...(diag.suppressed || []), ...(diag.invalid || [])].find(d => d.id === id);
        omitted.push({ track: trackId, modelId: id, reason: issue?.reason || "model did not emit" });
        continue;
      }
      if (matches.length !== 1) throw new Error(`${trackId}/${id}: expected one emitted model group, got ${matches.length}`);
      const { center, groundY } = bounds(matches[0].from.pos);
      const projected = context.Tracks.project(track, center[0], center[2], null, groundY);
      if (!Number.isFinite(projected.s) || !Number.isFinite(projected.dist)) throw new Error(`${id}: non-finite projection`);
      const viewpoint = VIEWPOINTS[id];
      const frac = viewpoint ? (viewpoint.racing ?? context.sandbox.TrackSpace.sceneryFrac(def, viewpoint.authored)) : projected.s / track.total;
      const k = Math.round(frac * track.n) % track.n;
      rows.push({ id: `${trackId}/${slug}`, modelId: id, track: trackId,
        name: DISPLAY_NAMES[id] || slug.split("-").map(w => w[0].toUpperCase() + w.slice(1)).join(" "),
        nameSource: "authored model ID; real-world identity unverified",
        frac: catalogFrac(frac), target: center.map(v => round(v, 2)),
        stationMethod: viewpoint ? "source-viewpoint" : "nearest-road-projection",
        ...(viewpoint ? { viewpointSource: viewpoint.source, projectedFrac: catalogFrac(projected.s / track.total) } : {}),
        nearestRoadDistanceM: round(projected.dist, 1),
        viewDistanceM: round(Math.hypot(center[0] - track.px[k], center[2] - track.pz[k]), 1),
        source: `tests/data/landmarks/${trackId}.json; js/circuits/scenery/${trackId}.js`,
      });
    }
    context.release(track);
    context.trim(mark);
  }
  if (new Set(rows.map(r => r.id)).size !== rows.length) throw new Error("Duplicate scenery location IDs");
  if (!tracks) for (const id of Object.keys(VIEWPOINTS)) if (!rows.some(r => r.modelId === id)) throw new Error(`Viewpoint ${id} no longer emits`);
  return { schema: 3, method: "emitted model bounds plus source viewpoints where available; nearest built racing-road projection otherwise", locations: rows, omitted };
}

const cacheFile = path.join(root, "artifacts/cache/scenery-catalog.json");
const sha = (text) => createHash("sha256").update(text).digest("hex");
/** The receipt of the last passed check: the committed bytes were what these inputs generate. */
function receiptHolds() {
  try {
    const r = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    return r.inputs === scenerySourceDigest(root) && r.catalog === sha(fs.readFileSync(outFile, "utf8"));
  } catch { return false; }
}
function writeReceipt(text) {
  try {
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify({ inputs: scenerySourceDigest(root), catalog: sha(text) }) + "\n");
  } catch { /* a read-only tree: the next check rebuilds */ }
}

/**
 * Make the catalog exist and match this checkout's inputs. Returns "fresh" (receipt holds: unchanged inputs and
 * bytes), "missing" or "stale" (rebuilt and written). Throws when the generator does.
 * @returns {"fresh" | "missing" | "stale"}
 */
function ensureCatalog() {
  if (fs.existsSync(outFile) && receiptHolds()) return "fresh";
  const was = fs.existsSync(outFile) ? "stale" : "missing";
  const text = JSON.stringify(generate(), null, 2) + "\n";
  const tmp = `${outFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, outFile);
  writeReceipt(text);
  return was;
}

module.exports = { ensureCatalog, receiptHolds, generate, TARGET: "tools/shot/scenery-locations.json" };

if (require.main === module) {
  const { exitIfHelp } = require("../lib/cli-args.mjs");
  const argv = process.argv.slice(2);
  const USAGE = "usage: node tools/shot/gen-scenery-locations.cjs [--check [--cached]]   (no flag: WRITES tools/shot/scenery-locations.json)";
  exitIfHelp(argv, USAGE);
  // #6556: any argument other than --check (--help included) fell to the write branch.
  const bad = argv.filter((a) => a !== "--check" && a !== "--cached");
  if (bad.length) { console.error(`gen-scenery-locations: unknown argument ${bad.join(" ")}; nothing written\n\n${USAGE}`); process.exit(2); }
  const check = argv.includes("--check");
  if (check && process.argv.includes("--cached") && receiptHolds()) {
    console.log("OK scenery catalog: unchanged inputs and bytes since the last passed check (artifacts/cache/scenery-catalog.json)");
    process.exit(0);
  }
  const actual = JSON.stringify(generate(), null, 2) + "\n";
  if (check) {
    if (!fs.existsSync(outFile) || fs.readFileSync(outFile, "utf8") !== actual) {
      console.error("scenery location catalog is stale; run node tools/shot/gen-scenery-locations.cjs");
      process.exitCode = 1;
    } else {
      writeReceipt(actual);
      console.log(`OK scenery catalog: ${JSON.parse(actual).locations.length} emitted locations`);
    }
  } else {
    fs.writeFileSync(outFile, actual);
    writeReceipt(actual);
    console.log(`Wrote ${outFile}: ${JSON.parse(actual).locations.length} emitted locations`);
  }
}
