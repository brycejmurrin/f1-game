"use strict";
// @doc Shared refusal for the one-circuit track tools: a second circuit exits 2 and is named, never dropped.
//
// Each tool took the first operand and ignored the rest, so a second circuit was
// never checked and the run passed on the first alone (#16719, #16736, #16744).

/** The operands of `argv`: every token that is neither a flag nor the value of a
 *  flag listed in `values` (the flags that take the NEXT token). */
function operands(argv, values = []) {
  return argv.filter((a, i) => (a === "-" || !a.startsWith("-")) && !values.includes(argv[i - 1]));
}

/** The refusal line, or null when argv names at most one circuit. With `--all`
 *  the tool takes none, unless `all: false` says it has no such mode. */
function extraOperands(tool, argv, { values = [], all = true } = {}) {
  const extra = operands(argv, values).slice(all && argv.includes("--all") ? 0 : 1);
  if (!extra.length) return null;
  return `${tool}: takes one <trackId>${all ? " or --all" : ""}; extra: ${extra.map((a) => JSON.stringify(a)).join(" ")}`;
}

/** Print the refusal and exit 2; return when there is none. */
function refuseExtra(tool, argv, opts) {
  const line = extraOperands(tool, argv, opts);
  if (line) { console.error(line); process.exit(2); }
}

module.exports = { operands, extraOperands, refuseExtra };
