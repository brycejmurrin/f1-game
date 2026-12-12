#!/usr/bin/env node
// track-sweep.cjs — one __apex expression across many circuits, each in its own Node VM game.
// @doc Evaluate one __apex expression on listed circuits or --all in the Node VM; one line or JSON row each.
// @skill agent-view
//
// Replaces the shell `for id in …; do apex-eval.mjs "$id" … --vm; done` loops and the "parallel multi-track sweep"
// prose in agent-view debug-tracks-sweeps.md: one process, one game per circuit, closed in `finally`, a failing
// circuit reported as `{err}` instead of ending the sweep.
//
//   node tools/track/track-sweep.cjs "a.wallStats().minOverHw" --tracks monaco,singapore,vegas
//   node tools/track/track-sweep.cjs "(p=>Math.max(...p.map(q=>q.y))-Math.min(...p.map(q=>q.y)))(a.trackProfile(1000))" --all
//   node tools/track/track-sweep.cjs "a.corners().length" --all --json
//
// `a` is the VM's __apex, `g` the game handle (tools/lib/game-vm.cjs). The expr may be async. `--all` honours
// APEX_CIRCUITS (tools/lib/circuit-scope.cjs). Rasters and numLights are browser-only, as in apex-eval --vm.
"use strict";

const path = require("node:path");
const vm = require("node:vm");

const HELP = `track-sweep — one __apex expression over many circuits (Node VM, sequential)

  node tools/track/track-sweep.cjs "<expr>" (--tracks a,b,c | --all) [--json]

  <expr>    a JS expression; \`a\` is __apex, \`g\` the game-vm handle; may return a promise
  --tracks  comma list of circuit ids
  --all     every circuit in tools/manifest.cjs (APEX_CIRCUITS narrows it)
  --json    one JSON array of {id, ms, value|err}

Owned by agent-view.`;

/** The ids to sweep: --tracks list (validated against the roster) or --all through circuit-scope. */
function resolveTracks(argv, roster, scopeAll) {
  if (argv.includes("--all")) return scopeAll(roster, "track-sweep");
  const i = argv.indexOf("--tracks");
  const eq = argv.find((x) => x.startsWith("--tracks="));
  const list = eq ? eq.slice(9) : (i >= 0 ? argv[i + 1] : "");
  const ids = String(list || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!ids.length) throw new Error("track-sweep: pass --tracks a,b or --all");
  const unknown = ids.filter((id) => !roster.includes(id));
  if (unknown.length) throw new Error(`track-sweep: unknown circuit(s) ${unknown.join(", ")}`);
  return ids;
}

/** The expression: the first positional argument that is not a --tracks value. */
function exprFrom(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--tracks") { i++; continue; }
    if (!argv[i].startsWith("--")) return argv[i];
  }
  return null;
}

/** One compact line for a row: the value as JSON, cut at `width` characters. */
function rowLine(row, width = 100) {
  const body = row.err ? `ERR ${row.err}` : JSON.stringify(row.value);
  const text = body === undefined ? "undefined" : body;
  return `${row.id.padEnd(14)} ${text.length > width ? text.slice(0, width - 1) + "…" : text}`;
}

async function evalIn(g, expr) {
  const slot = "__trackSweepHandle";
  Object.defineProperty(g.ctx, slot, { value: g, configurable: true });
  const src = `(async () => { const g = globalThis.${slot}; delete globalThis.${slot};
    const v = await (async (a, g) => (${expr}\n))(globalThis.__apex, g);
    return JSON.stringify(v === undefined ? null : v); })()`;
  return JSON.parse(await vm.runInContext(src, g.ctx, { filename: "track-sweep:expr" }));
}

async function main(argv) {
  if (!argv.length || argv.includes("--help") || argv.includes("-h")) { console.log(HELP); return; }
  const expr = exprFrom(argv);
  if (!expr) throw new Error("track-sweep: give an expression (see --help)");
  const { CIRCUITS } = require(path.join(__dirname, "..", "manifest.cjs"));
  const { scopeAll } = require(path.join(__dirname, "..", "lib", "circuit-scope.cjs"));
  const ids = resolveTracks(argv, CIRCUITS, scopeAll);
  const { createGame } = require(path.join(__dirname, "..", "lib", "game-vm.cjs"));
  const json = argv.includes("--json");
  const rows = [];
  for (const id of ids) {
    const t0 = Date.now();
    let g, row;
    try { g = await createGame({ track: id }); row = { id, value: await evalIn(g, expr) }; }
    catch (e) { row = { id, err: String((e && e.message) || e) }; }
    finally { if (g) g.close(); }
    row.ms = Date.now() - t0;
    rows.push(row);
    if (!json) console.log(rowLine(row));
  }
  if (json) console.log(JSON.stringify(rows, null, 2));
  if (rows.some((r) => r.err)) process.exitCode = 1;
}

module.exports = { resolveTracks, exprFrom, rowLine };

if (require.main === module) {
  main(process.argv.slice(2)).catch((e) => { process.stderr.write(`${(e && e.message) || e}\n`); process.exitCode = 2; });
}
