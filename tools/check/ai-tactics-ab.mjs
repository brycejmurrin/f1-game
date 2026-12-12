#!/usr/bin/env node
/**
 * @doc AI racecraft A/B: ai-tactics on N circuits x seeds vs a saved baseline; median deltas of contact, swaps, stuck.
 * @skill ai-racecraft
 *
 * ai-tactics-ab.mjs — the tactics.md "measure BEFORE and after, same seeds" loop as one command. Run `--save` on the
 * tree before the edit, make the edit, then `--against` the saved file: the same tracks, laps, runs and seeds are
 * re-run and every headline metric prints as base -> now (delta), median over runs. `--compare a.json b.json` diffs
 * two saved files without running anything. Field-wide rules: confirm on a second circuit (no per-track constant).
 *
 *   node tools/check/ai-tactics-ab.mjs --save artifacts/ai-ab/base.json --track monza,spa --laps 3 --runs 5
 *   node tools/check/ai-tactics-ab.mjs --against artifacts/ai-ab/base.json
 *   node tools/check/ai-tactics-ab.mjs --compare artifacts/ai-ab/base.json artifacts/ai-ab/now.json --json
 *
 * Minutes of wall per circuit (ai-tactics is ~1-3 min per 8 laps per run): run it in the background with a log in
 * artifacts/logs/ (AGENTS.md rule 4).
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isMain } from "../lib/is-main.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const HELP = `ai-tactics-ab — before/after AI racecraft deltas over the same circuits and seeds (Node VM)

  node tools/check/ai-tactics-ab.mjs --save <file> [--track monza,spa] [--laps 3] [--runs 5] [--seed 1] [--wear off]
  node tools/check/ai-tactics-ab.mjs --against <file> [--out <file>] [--json]
  node tools/check/ai-tactics-ab.mjs --compare <before.json> <after.json> [--json]

Owned by ai-racecraft.`;

/** The headline metrics, path -> label. `lower` = a fall is the improvement direction (shown, never judged). */
export const METRICS = [
  ["contact.aiAiEpisodes", "AI-AI contact episodes", "lower"],
  ["passes.swapBackPct", "swap-back %", "lower"],
  ["byLap.0.within05", "lap-1 intervals < 0.5 s", "info"],
  ["attacks.successPct", "attack conversion %", "info"],
  ["passes.settledAI", "settled AI passes", "info"],
  ["stuck.episodesOver10s", "stuck episodes > 10 s", "lower"],
  ["sideBySide.over3s", "side-by-side > 3 s", "info"],
];

const pick = (o, p) => p.split(".").reduce((v, k) => (v == null ? v : v[k]), o);
const median = (a) => { const q = a.filter((x) => typeof x === "number" && Number.isFinite(x)).sort((x, y) => x - y); if (!q.length) return null; const m = q.length >> 1; return q.length % 2 ? q[m] : (q[m - 1] + q[m]) / 2; };

/** One ai-tactics --json output -> {metric: median over its rows}. */
export function medians(tacticsOut) {
  const rows = (tacticsOut && tacticsOut.rows) || [];
  const out = {};
  for (const [p] of METRICS) out[p] = median(rows.map((r) => pick(r, p)));
  return out;
}

/** Two saved A/B files ({config, tracks:{id: tacticsOut}}) -> [{track, metric, label, dir, base, now, delta}]. */
export function diffSaved(before, after) {
  const out = [];
  for (const id of Object.keys(before.tracks || {})) {
    if (!after.tracks || !after.tracks[id]) continue;
    const b = medians(before.tracks[id]), a = medians(after.tracks[id]);
    for (const [p, label, dir] of METRICS) {
      const delta = b[p] == null || a[p] == null ? null : +(a[p] - b[p]).toFixed(3);
      out.push({ track: id, metric: p, label, dir, base: b[p], now: a[p], delta });
    }
  }
  return out;
}

function runTactics(cfg) {
  const tracks = {};
  for (const track of cfg.tracks) {
    process.stderr.write(`ai-tactics-ab: ${track} ${cfg.laps} laps x ${cfg.runs} runs from seed ${cfg.seed}\n`);
    const text = execFileSync(process.execPath, [path.join(ROOT, "tools/check/ai-tactics.mjs"), "--track", track, "--laps", String(cfg.laps),
      "--runs", String(cfg.runs), "--seed", String(cfg.seed), "--wear", cfg.wear, "--json"], { cwd: ROOT, encoding: "utf8", maxBuffer: 256 << 20, stdio: ["ignore", "pipe", "inherit"] });
    tracks[track] = JSON.parse(text.slice(text.indexOf("{")));
  }
  return { config: cfg, tracks };
}

function print(rows, json) {
  if (json) { console.log(JSON.stringify(rows, null, 2)); return; }
  let last = null;
  for (const r of rows) {
    if (r.track !== last) { console.log(`${r.track}  (median over runs: base -> now, delta)`); last = r.track; }
    const d = r.delta == null ? "n/a" : (r.delta > 0 ? "+" : "") + r.delta;
    console.log(`  ${r.label.padEnd(26)} ${String(r.base).padStart(8)} -> ${String(r.now).padEnd(8)} ${d}${r.dir === "lower" ? "  (lower is better)" : ""}`);
  }
}

function flag(argv, name, dflt) { const i = argv.indexOf(`--${name}`); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : dflt; }
const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
function writeJson(f, v) { fs.mkdirSync(path.dirname(path.resolve(f)), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 1)); }

function main(argv) {
  if (!argv.length || argv.includes("--help") || argv.includes("-h")) { console.log(HELP); return; }
  const json = argv.includes("--json");
  const cmp = argv.indexOf("--compare");
  if (cmp >= 0) { print(diffSaved(readJson(argv[cmp + 1]), readJson(argv[cmp + 2])), json); return; }
  const save = flag(argv, "save", null), against = flag(argv, "against", null);
  if (save) {
    const cfg = { tracks: flag(argv, "track", "monza,spa").split(",").filter(Boolean), laps: +flag(argv, "laps", 3), runs: +flag(argv, "runs", 5),
      seed: +flag(argv, "seed", 1), wear: flag(argv, "wear", "off") };
    writeJson(save, runTactics(cfg));
    console.log(`ai-tactics-ab: baseline saved to ${save} (${cfg.tracks.join(",")}, ${cfg.laps} laps x ${cfg.runs} runs); edit, then --against ${save}`);
    return;
  }
  if (!against) throw new Error("ai-tactics-ab: pass --save, --against or --compare (see --help)");
  const base = readJson(against);
  const now = runTactics(base.config);
  const out = flag(argv, "out", null);
  if (out) writeJson(out, now);
  print(diffSaved(base, now), json);
}

if (isMain(import.meta.url)) { try { main(process.argv.slice(2)); } catch (e) { console.error((e && e.message) || e); process.exitCode = 1; } }
