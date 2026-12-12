#!/usr/bin/env node
/**
 * @doc Two-compound rule probe (VM): race N laps, optional second compound, finishRace(); DSQ/penalty lines + stints.
 * @skill race-weekend
 *
 * compound-rule-probe.mjs — the race-weekend SKILL.md "No hook reads the two-compound state. Probe it" paragraph as
 * one command. It re-stages the race with `race(id, …, {laps})` (so lapsTarget follows), `tyres({level:"real"})`, optionally
 * `tyres({fit})` for a second compound (as a pit stop would, writing the stint log), steps a few seconds, calls
 * `finishRace()`, and reads back `pits.twoCompoundApplies()` at the flag, the field's `dsq` (every car) and the player's `penalty` /
 * `penaltyWhy` (plus any `DSQ car=` console line; endRace's `Log.info` is often under the VM log level).
 *
 *   node tools/check/compound-rule-probe.mjs                         # monza, 8 laps, one compound: expect DSQ
 *   node tools/check/compound-rule-probe.mjs --fit hard              # two compounds: expect no player DSQ
 *   node tools/check/compound-rule-probe.mjs --laps 5                # under TWO_COMPOUND_MIN_LAPS: rule off
 *   node tools/check/compound-rule-probe.mjs --track spa --json
 *
 * finishRace() classifies the field without driving every lap (RaceCeremony.finishThrough); the AI cars' plans are
 * whatever the planner gave them. A suspended (red-flag) race is a time penalty, not a DSQ: not covered here.
 */
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { isMain } from "../lib/is-main.mjs";

const HELP = `compound-rule-probe — does the two-compound rule fire at the flag? (Node VM)

  node tools/check/compound-rule-probe.mjs [--track monza] [--laps 8] [--fit soft|medium|hard] [--seconds 5] [--json]

Owned by race-weekend.`;

/** The DSQ rows after the flag: every car's `dsq` field (the truth; endRace's `Log.info` DSQ line is under the VM's
 *  log level, so it is often absent), plus any `DSQ car=… why=…` console line for a car the field scan missed. */
export function dsqRows(cars, consoleRecords) {
  const out = (cars || []).filter((c) => c && c.dsq).map((c) => ({ code: c.code, why: String(c.dsq) }));
  for (const rec of consoleRecords || []) {
    const m = /DSQ car=(\S+) why=(.*)$/.exec(Array.isArray(rec) ? String(rec[1]) : String(rec));
    if (m && !out.some((d) => d.code === m[1])) out.push({ code: m[1], why: m[2].trim() });
  }
  return out;
}

/** The verdict line from the probe facts. */
export function verdict({ applies, playerCode, dsq, compounds }) {
  const hit = dsq.some((d) => d.code === playerCode);
  if (!applies) return `rule OFF at the flag (lanes/wear off, laps under the minimum, or wet): ${hit ? "UNEXPECTED player DSQ" : "no player DSQ"}`;
  if (compounds >= 2) return hit ? "BUG? player ran 2 compounds and was DSQ'd" : "ok: 2 compounds, no player DSQ";
  return hit ? "ok: 1 compound, player DSQ'd" : "NOT ENFORCED: 1 compound and no player DSQ";
}

function flag(argv, name, dflt) { const i = argv.indexOf(`--${name}`); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : dflt; }

async function main(argv) {
  if (argv.includes("--help") || argv.includes("-h")) { console.log(HELP); return; }
  const track = flag(argv, "track", "monza"), laps = Math.max(1, +flag(argv, "laps", 8) || 8);
  const fit = flag(argv, "fit", null), seconds = Math.max(1, +flag(argv, "seconds", 5) || 5);
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const { createGame } = createRequire(import.meta.url)(path.join(ROOT, "tools/lib/game-vm.cjs"));
  const g = await createGame({ track, carMeshes: false, storage: { tyreWear: "real" } });
  try {
    const a = g.apex;
    await g.race(track, undefined, undefined, { laps });   // __apex.race opts.laps sets raceLaps (createGame's race() is 3)
    if (a.info().lapsTarget !== laps) throw new Error(`lapsTarget is ${a.info().lapsTarget}, asked ${laps} (agent laps are capped)`);
    a.tyres({ level: "real" });
    if (fit) { const r = a.tyres({ fit }); if (r && r.error) throw new Error(`tyres({fit:${fit}}): ${JSON.stringify(r)}`); }
    if (typeof a.go === "function") a.go();
    g.step(Math.round(seconds * 60), 1 / 60);
    const applies = !!(g.G.pits && g.G.pits.twoCompoundApplies());
    const mark = g.record.console.length;
    a.finishRace();
    const dsq = dsqRows(g.G.cars, g.record.console.slice(mark));
    const p = g.G.player || {};
    const log = (p.tyreLog || []).map((s) => s.code);
    const out = { track, laps, fit, appliesAtFlag: applies, player: { code: p.code, stints: log, dsq: p.dsq || null, penalty: p.penalty || 0, penaltyWhy: p.penaltyWhy || null }, dsq };
    out.verdict = verdict({ applies, playerCode: p.code, dsq, compounds: new Set(log).size });
    if (argv.includes("--json")) { console.log(JSON.stringify(out, null, 2)); return; }
    console.log(`${track} ${laps} laps, wear real${fit ? `, fitted ${fit}` : ""}: twoCompoundApplies ${applies}; player ${p.code} stints [${log.join(",")}]`);
    console.log(`  ${out.verdict}; ${dsq.length} car(s) DSQ'd`);
    for (const d of dsq.slice(0, 6)) console.log(`  DSQ ${d.code}: ${d.why}`);
  } finally { g.close(); }
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => { console.error((e && e.stack) || e); process.exitCode = 1; });
