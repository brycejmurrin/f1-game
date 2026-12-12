#!/usr/bin/env node
// @doc Racing-lap frac of a circuit's turns by number or corner name (turns: + tools/track/corner-names).
// @skill playwright-probe
//
// playwright-probe step 2 ("frac from turns: in js/circuits/<id>.js, never from prose") was a manual read every
// session. turns[i] is official turn T(i+1) where the circuit's corner-names file says the def uses that numbering.
//
//   node tools/track/turn-frac.mjs <track> [T1 T7 Peraltada …] [--json]
//   no turn list: every turn. Prints `T<n> <frac> [corner name]`; pass the frac to apex-eval / backend-compare.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { strictFlags } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** The `turns: [..]` numeric literal of a circuit file, or null. */
export function parseTurns(src) {
  const m = /^\s*turns:\s*\[([0-9.,\s-]*)\]/m.exec(src || "");
  if (!m) return null;
  return m[1].split(",").map((s) => s.trim()).filter(Boolean).map(Number);
}

/** { turnNumber: name } from a corner-names JSON ({ names: { Name: n | [n, …] } }); both value forms ship
 *  (corner-frames.cjs documents them), so a scalar is one turn. */
export function nameMap(json) {
  const out = {};
  for (const [name, nums] of Object.entries((json && json.names) || {})) for (const n of [].concat(nums)) out[n] = name;
  return out;
}

/** Resolve query tokens (T3, 3, a corner name, case-insensitive) to rows { turn, frac, name }. */
export function pickTurns(turns, names, queries = []) {
  const all = turns.map((frac, i) => ({ turn: i + 1, frac, name: names[i + 1] || null }));
  if (!queries.length) return { rows: all, missing: [] };
  const rows = [], missing = [];
  for (const q of queries) {
    const m = /^t?(\d+)$/i.exec(q);
    const hit = m ? all.filter((r) => r.turn === +m[1]) : all.filter((r) => r.name && r.name.toLowerCase() === q.toLowerCase());
    if (hit.length) rows.push(...hit); else missing.push(q);
  }
  return { rows, missing };
}

export function readCircuit(track, root = ROOT) {
  if (!/^[a-z0-9_]+$/.test(track || "")) throw new Error(`track: a circuit id, not ${track}`);
  const file = path.join(root, "js/circuits", `${track}.js`);
  if (!fs.existsSync(file)) throw new Error(`no circuit js/circuits/${track}.js`);
  const turns = parseTurns(fs.readFileSync(file, "utf8"));
  if (!turns) throw new Error(`js/circuits/${track}.js has no numeric turns: [...] literal`);
  const namesFile = path.join(root, "tools/track/corner-names", `${track}.json`);
  const names = fs.existsSync(namesFile) ? nameMap(JSON.parse(fs.readFileSync(namesFile, "utf8"))) : {};
  return { turns, names };
}

const USAGE = `usage: node tools/track/turn-frac.mjs <track> [T1 7 "Corner name" …] [--json]
  Prints each turn's racing-lap frac from js/circuits/<track>.js turns: (T<n> = turns[n-1]).
  json keys: { track, rows, missing }`;

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  const f = strictFlags(argv, ["--json"], USAGE);
  const [track, ...queries] = argv.filter((a) => !a.startsWith("--"));
  try {
    if (!track) throw new Error(USAGE);
    const { turns, names } = readCircuit(track);
    const { rows, missing } = pickTurns(turns, names, queries);
    if (f.has("--json")) console.log(JSON.stringify({ track, rows, missing }, null, 2));
    else {
      for (const r of rows) console.log(`T${r.turn}`.padEnd(5) + ` ${r.frac.toFixed(4)}${r.name ? `  ${r.name}` : ""}`);
      if (missing.length) console.error(`not found: ${missing.join(", ")} (${turns.length} turns)`);
    }
    process.exitCode = missing.length ? 1 : 0;
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
