#!/usr/bin/env node
// scenery-shift.cjs — a circuit's sceneryStartFrac / _sceneryShift, and authored <-> racing frac conversion.
// @doc Print a circuit's sceneryStartFrac and _sceneryShift; convert a frac between scenery and racing frames.
// @skill scenery-dress
//
// Replaces the `node -e` one-liner in scenery-dress rules.md that agents re-type. A shifted circuit has two node
// frames: `circuits/scenery/<id>.js` literals and docs/tracks tables are AUTHORED; a frac read off a rendered lap or
// an __apex hook is RACING (engine). Engine ≈ (authored + _sceneryShift) mod 1. Numbers drift with the centreline:
// print them, never quote an old one.
//
//   node tools/track/scenery-shift.cjs spa
//   node tools/track/scenery-shift.cjs spa --racing 0.862     # -> authored frac
//   node tools/track/scenery-shift.cjs spa --authored 0.904   # -> racing frac
//   node tools/track/scenery-shift.cjs --all --json
"use strict";

const path = require("node:path");
const { operands, refuseExtra } = require("../lib/one-circuit.cjs");

const HELP = `scenery-shift — sceneryStartFrac / _sceneryShift and frac conversion (no browser)

  node tools/track/scenery-shift.cjs <id> [--racing f | --authored f] [--json]
  node tools/track/scenery-shift.cjs --all [--json]          # shifted circuits only

Owned by scenery-dress.`;

const wrap01 = (f) => ((f % 1) + 1) % 1;
const r4 = (f) => +f.toFixed(4);

/** Racing (engine) frac from an authored (scenery) frac. */
function toRacing(authored, shift) { return r4(wrap01(authored + (shift || 0))); }
/** Authored (scenery) frac from a racing (engine) frac. */
function toAuthored(racing, shift) { return r4(wrap01(racing - (shift || 0))); }

/** One built def -> the printed row. */
function rowOf(def) {
  const shift = Number.isFinite(def._sceneryShift) ? def._sceneryShift : 0;
  return { id: def.id, sceneryStartFrac: def.sceneryStartFrac == null ? null : def.sceneryStartFrac,
    reverse: !!def.reverse, shift: r4(shift), shifted: Math.abs(shift) > 1e-9 };
}

function numFlag(argv, name) {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return null;
  const v = Number(argv[i + 1]);
  if (!Number.isFinite(v)) throw new Error(`--${name} wants a frac, got ${argv[i + 1]}`);
  return v;
}

function main(argv) {
  if (!argv.length || argv.includes("--help") || argv.includes("-h")) { console.log(HELP); return; }
  const values = ["--racing", "--authored"];
  refuseExtra("scenery-shift", argv, { values });
  const T = require(path.join(__dirname, "verify-track.cjs")).buildContext();
  const all = argv.includes("--all");
  const id = all ? null : operands(argv, values)[0];
  const defs = all ? T.LIST : T.LIST.filter((d) => d.id === id);
  if (!defs.length) throw new Error(`scenery-shift: unknown circuit ${id}`);
  const rows = [];
  for (const d of defs) { T.buildCenterline(d, { line: false }); rows.push(rowOf(d)); }
  const out = all ? rows.filter((r) => r.shifted || r.sceneryStartFrac != null) : rows;
  const racing = numFlag(argv, "racing"), authored = numFlag(argv, "authored");
  if (!all && racing != null) out[0].authoredFromRacing = { racing, authored: toAuthored(racing, out[0].shift) };
  if (!all && authored != null) out[0].racingFromAuthored = { authored, racing: toRacing(authored, out[0].shift) };
  if (argv.includes("--json")) { console.log(JSON.stringify(all ? out : out[0], null, 2)); return; }
  for (const r of out) {
    console.log(`${r.id.padEnd(14)} sceneryStartFrac ${r.sceneryStartFrac == null ? "-" : r.sceneryStartFrac}  ` +
      `_sceneryShift ${r.shift}${r.reverse ? "  reverse" : ""}${r.shifted ? "" : "  (authored = racing)"}`);
    if (r.authoredFromRacing) console.log(`  racing ${r.authoredFromRacing.racing} -> authored ${r.authoredFromRacing.authored}`);
    if (r.racingFromAuthored) console.log(`  authored ${r.racingFromAuthored.authored} -> racing ${r.racingFromAuthored.racing}`);
  }
  if (all && !out.length) console.log("no circuit carries a scenery shift");
}

module.exports = { toRacing, toAuthored, rowOf };

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (e) { process.stderr.write(`${(e && e.message) || e}\n`); process.exitCode = 2; }
}
