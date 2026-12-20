#!/usr/bin/env node
// ratchet-fix-hint.mjs — FIX-HINT per over-ceiling row: the delta and the top 3 carve candidates (#13994, #13767 FixC).
// @doc Ratchet fix hint: per over-ceiling file prints FIX-HINT, the delta and the top 3 carve candidates; writes nothing.
// @section runner
//
//   node tools/ci/ratchet-fix-hint.mjs [--changed] [--json]
//
// Why: ratchet-explain says WHICH row is over; picking WHAT to carve meant a second extract-module --rank call per
// file. This joins the two (explainChanged + rankFunctions). Never edits ratchets.mjs or a ceiling.
// Exit: 0 nothing over, 1 a row is over (hints printed), 2 usage.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { explainChanged } from "./ratchet-explain.mjs";
import { rankFunctions } from "../lib/function-crossings.mjs";
import { CliArgError, makeFlags } from "../lib/cli-args.mjs";
import { formatUnknownArgument, usageLine } from "./lib/arg-hint.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const KNOWN_FLAGS = ["--changed", "--json", "--help", "-h"];
export const TOP_N = 3;
const USAGE = `${usageLine("node tools/ci/ratchet-fix-hint.mjs", ["[--changed]", "[--json]"])}
  --changed  limit rows to files this branch touched vs the deploy merge-base
  --json     json keys: ok, hints[{file, metric, value, ceiling, delta, candidates[{name, line, endLine, lines, crossings}]}]
exit: 0 nothing over, 1 a row is over, 2 usage`;

/** Repo-relative path → its source, or null when unreadable. */
function readSource(file) {
  try { return readFileSync(path.join(ROOT, file), "utf8"); } catch { return null; }
}

/** Source → the TOP_N cheapest whole functions to carve (fewest crossings first); [] when it cannot parse. */
export function topCandidates(src, n = TOP_N) {
  if (!src) return [];
  try {
    return rankFunctions(src).slice(0, n).map(({ name, line, endLine, lines, crossings }) => ({ name, line, endLine, lines, crossings }));
  } catch { return []; }
}

/** explainChanged deltas → one hint per over-ceiling file row. Inject explainFn/readFn in tests. */
export async function fixHints({ changedOnly = false, explainFn = explainChanged, readFn = readSource, ...deps } = {}) {
  const doc = await explainFn({ changedOnly, ...deps });
  const hints = doc.deltas.filter((d) => d.over > 0 && d.file !== "(tree)").map((d) => ({
    file: d.file, metric: d.metric, value: d.value, ceiling: d.ceiling, delta: d.delta,
    candidates: /\.(m?js|cjs)$/.test(d.file) ? topCandidates(readFn(d.file)) : [],
  }));
  const lines = [];
  for (const h of hints) {
    lines.push(`FIX-HINT ${h.file} ${h.metric}: ${h.value} > ceiling ${h.ceiling} (+${h.delta})`);
    if (!h.candidates.length) lines.push("  carve: no ranked function (not JS or no top-level function)");
    for (const c of h.candidates) {
      lines.push(`  carve ${c.name} L${c.line}-${c.endLine} (${c.lines} lines, ${c.crossings} crossings)`);
    }
  }
  if (!hints.length) lines.push("FIX-HINT: nothing over its ceiling");
  return { ok: doc.ok, hints, lines };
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
  const { log: _l, err: _e, ...rest } = deps;
  const doc = await fixHints({ changedOnly: changed, ...rest });
  if (json) log(JSON.stringify({ ok: doc.ok, hints: doc.hints }, null, 2));
  else for (const l of doc.lines) log(l);
  return doc.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
