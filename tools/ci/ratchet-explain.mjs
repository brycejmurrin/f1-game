#!/usr/bin/env node
// ratchet-explain.mjs — ratchet deltas, CEILING-HISTORY need, carve candidates; never edits ratchets.mjs (#13524 PR 4).
// @doc Ratchet triage: --changed prints deltas, CEILING-HISTORY need, and carve candidates; writes nothing.
// @section runner
// @skill check-changes
//
//   node tools/ci/ratchet-explain.mjs [--changed] [--json]
//
// Imports tools/check/ratchets.mjs; does not edit it. Exit: 0 explained, 1 a row is over, 2 usage.
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  measure, relativize, verdict, explain, changedFiles, mergeBase, compareToBase,
  historyEntry, ceilingHistoryReasoned, HISTORY_REL, load,
} from "../check/ratchets.mjs";
import { CliArgError, makeFlags } from "../lib/cli-args.mjs";
import { formatUnknownArgument, usageLine } from "./lib/arg-hint.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const KNOWN_FLAGS = ["--changed", "--json", "--help", "-h"];
const USAGE = `${usageLine("node tools/ci/ratchet-explain.mjs", ["[--changed]", "[--json]"])}
  --changed  limit rows to files this branch touched vs the deploy merge-base
  --json     json keys: ok, deltas, historyNeed, carve, lines
exit: 0 explained, 1 a row is over, 2 usage`;

function scopeRows(rows, changed) {
  if (!changed) return rows;
  return rows.filter((r) => r.tree || changed.has(r.file));
}

function carveCandidates(rows) {
  return rows.filter((r) => r.over > 0 && r.file !== "(tree)").map((r) => ({
    file: r.file,
    metric: r.metric,
    over: r.over,
    hint: r.metric === "topLets"
      ? `carve column-0 lets out of ${r.file}`
      : `extract from ${r.file} (${r.metric} ${r.value} > ceiling ${r.ceiling})`,
  }));
}

/** Explain current ratchet state. Inject measure/changed in tests. */
export async function explainChanged({
  changedOnly = false,
  measureFn = measure,
  relativizeFn = relativize,
  changedFn = changedFiles,
  base = mergeBase(),
  data = load(),
} = {}) {
  const measured = await relativizeFn(await measureFn(data), { data });
  const v = verdict(measured);
  const touched = changedFn();
  const rows = scopeRows(v.rows, changedOnly ? touched : null);
  const scoped = verdict(rows);
  const deltas = rows.filter((r) => r.over > 0 || r.slack > r.slackMax).map((r) => ({
    file: r.file, metric: r.metric, value: r.value, ceiling: r.ceiling, over: r.over, slack: r.slack,
    delta: r.value - r.ceiling,
  }));
  const historyNeed = [];
  if (base) {
    const printed = [];
    compareToBase(base, { print: (l) => printed.push(l), historyReasoned: (r) => ceilingHistoryReasoned(base, r.file, r.metric) });
    for (const line of printed) {
      if (/CEILING-HISTORY|add an entry/.test(line)) historyNeed.push(line);
    }
    for (const r of scoped.over) {
      if (r.file !== "(tree)" && !ceilingHistoryReasoned(base, r.file, r.metric) && r.over > 40) {
        historyNeed.push(`needs ${HISTORY_REL} entry for ${r.file} ${r.metric}`);
      }
    }
  }
  const carve = carveCandidates(scoped.over);
  const lines = [
    ...explain(scoped),
    ...deltas.map((d) => `DELTA ${d.file} ${d.metric}: ceiling ${d.ceiling} -> measured ${d.value} (${d.delta >= 0 ? "+" : ""}${d.delta})`),
    ...(historyNeed.length ? historyNeed : [`${HISTORY_REL}: no new entry required`]),
    ...(carve.length ? carve.map((c) => `CARVE ${c.file} ${c.metric}: ${c.hint}`) : ["CARVE: none"]),
    historyNeed.length ? historyEntry({ rows: scoped.over.filter((r) => r.file !== "(tree)").map((r) => ({ file: r.file, metric: r.metric, base: r.ceiling, now: r.value })) }) : "",
  ].filter(Boolean);
  return { ok: scoped.ok, deltas, historyNeed, carve, lines, rows: scoped.rows };
}

export async function main(argv, deps = {}) {
  const log = deps.log || console.log;
  const err = deps.err || console.error;
  let changed = false, json = false;
  try { makeFlags(argv, KNOWN_FLAGS); } catch (e) {
    if (!(e instanceof CliArgError)) throw e;
    const unk = argv.find((a) => a.startsWith("-") && !KNOWN_FLAGS.includes(a.split("=")[0]));
    err(`${unk ? formatUnknownArgument(unk, { known: KNOWN_FLAGS, usage: USAGE.split("\n")[0], kind: "option" }) : e.message}\n${USAGE}`);
    return 2;
  }
  for (const a of argv) {
    if (a === "--help" || a === "-h") { log(USAGE); return 0; }
    if (a === "--changed") changed = true;
    else if (a === "--json") json = true;
    else if (a.startsWith("-")) { err(`${formatUnknownArgument(a, { known: KNOWN_FLAGS, usage: USAGE.split("\n")[0], kind: "option" })}\n${USAGE}`); return 2; }
    else { err(`unexpected argument ${a}\n${USAGE}`); return 2; }
  }
  const doc = await explainChanged({ changedOnly: changed, ...deps });
  if (json) log(JSON.stringify({ ok: doc.ok, deltas: doc.deltas, historyNeed: doc.historyNeed, carve: doc.carve, lines: doc.lines }, null, 2));
  else for (const l of doc.lines) log(l);
  return doc.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
