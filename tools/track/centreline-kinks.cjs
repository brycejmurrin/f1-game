#!/usr/bin/env node
// @doc Lists single-node centreline kinks (node radius < half-width) per circuit; `--gate` pins counts, `--update` lowers.
"use strict";
//   node tools/track/centreline-kinks.cjs [id…]      # table: circuit, node, frac, R, hw, nearest turn
//   node tools/track/centreline-kinks.cjs --gate     # exit 1 when any circuit exceeds tests/data/centreline-kinks.json
//   node tools/track/centreline-kinks.cjs --update   # lower the pinned counts to the measured ones (never raises)
if (require.main === module && process.argv.slice(2).some((a) => a === "--help" || a === "-h" || a === "help")) {
  console.log("Usage: node tools/track/centreline-kinks.cjs [options]\nLists single-node centreline kinks (node radius < half-width) per circuit; `--gate` pins counts, `--update` lowers.\n--help prints this and exits 0.");
  process.exit(0);
}
// An unknown flag (`--gat`) used to be dropped from the ids and the run exited 0 unchecked (#11423).
if (require.main === module) {
  const bad = process.argv.slice(2).filter((a) => a.startsWith("--") && !["--gate", "--update"].includes(a));
  if (bad.length) { console.error(`centreline-kinks: unknown flag(s) ${bad.join(" ")}`); process.exit(2); }
}
const fs = require("fs");
const path = require("path");
const { buildContext } = require("./verify-track.cjs");
const { kinkNodes, nearestTurn } = require("../lib/centreline-kinks.cjs");
const { overCaps, lowerCaps } = require("../lib/cap-ratchet.cjs");

const FILE = path.join(__dirname, "../../tests/data/centreline-kinks.json");
const args = process.argv.slice(2);
const gate = args.includes("--gate"), update = args.includes("--update");
const ids = args.filter((a) => !a.startsWith("--"));

const Tracks = buildContext(null, { quiet: true });
// A named id that is no circuit used to measure nothing and pass (`nosuch --gate` exited 0).
try { require("../lib/circuit-scope.cjs").requireKnown(ids, Tracks.LIST.map((d) => d.id), "centreline-kinks"); }
catch (e) { console.error(e.message); process.exit(2); }
const doc = JSON.parse(fs.readFileSync(FILE, "utf8"));
const measured = {};
for (const def of Tracks.LIST) {
  if (ids.length && !ids.includes(def.id)) continue;
  const kinks = kinkNodes(Tracks.build(def));
  measured[def.id] = kinks.length;
  if (!gate && !update) for (const x of kinks)
    console.log(`${def.id.padEnd(14)} node ${String(x.k).padStart(5)}  frac ${x.frac.toFixed(3)}  R ${x.R.toFixed(1)} m < hw ${x.hw.toFixed(1)} m  turn #${nearestTurn(def, x.frac)}`);
}
const total = Object.values(measured).reduce((a, b) => a + b, 0);
const over = overCaps(measured, doc.counts).map((o) => `${o.id}: ${o.n} > pinned ${o.cap}`);
if (update) {
  const lowered = lowerCaps(doc.counts, measured, { dropZero: true }).length;
  fs.writeFileSync(FILE, JSON.stringify(doc, null, 2) + "\n");
  console.log(`centreline-kinks: lowered ${lowered} circuit(s)`);
}
console.log(`centreline-kinks: ${total} kink node(s) over ${Object.keys(measured).length} circuit(s)` + (over.length ? `; OVER: ${over.join("; ")}` : ""));
process.exit(gate && over.length ? 1 : 0);
