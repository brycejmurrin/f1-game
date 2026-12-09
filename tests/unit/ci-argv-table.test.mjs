// #9578 m3: the argv → value table for every non-PROTECTED tools/ci/ CLI that hand-rolled a `flag` reader.
//
// The table was captured from the hand-rolled readers BEFORE they moved onto tools/lib/cli-args.mjs and must
// not change after the move: the carve is behaviour-neutral, so a drifted reader keeps its drift (recorded
// here, not unified). The test reads each file's `flag` definition from source and runs it in a VM with the
// row's argv, so the same rows check the old hand-rolled body and the new cli-args call.
//
// Two reader kinds: VALUE readers (`flag(name, dflt)` or `flag(argv, name, dflt)`) and BOOLEAN presence
// readers (`flag(name)` → argv.includes). What a row does NOT cover: whether the tool rejects an unknown flag
// before reading (bump-cache, deploy and sync-pr call strictFlags; spec-timings has its own allowlist). The
// `--bogus 1` column is the reader alone. tools/ci/fat-shard.mjs's `flag` is a test-list string, not argv.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import * as cliArgs from "../../tools/lib/cli-args.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const CI_DIR = new URL("../../tools/ci/", import.meta.url);

/** The first `const flag = …;` statement in `src` (every tools/ci reader is one), up to its top-level `;`. */
function extractFlagDef(src) {
  const m = /(?:^|\n)[ \t]*const flag\s*=/.exec(src);
  if (!m) return null;
  const start = m.index + m[0].indexOf("const");
  let depth = 0, quote = null;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (depth === 0 && c === ";") return src.slice(start, i + 1);
  }
  return null;
}

/** call: "argv" → flag(argv, name, "D"); "name" → flag(name, "D"); "bool" → flag(name). */
function readWith(file, code, argv, name, call) {
  try {
    const fn = vm.runInNewContext(`${code}\n;flag`, { argv, args: argv, ...cliArgs },
      { filename: absSrc(`tools/ci/${file}`) });
    const v = call === "argv" ? fn(argv, name, "D") : call === "bool" ? fn(name) : fn(name, "D");
    return v === undefined ? "<undefined>" : v === null ? "<null>" : v;
  } catch (e) {
    return `<throws ${e.message}>`;
  }
}

// Columns: the argv shape, with X standing for the file's flag spelled `--name`.
const SHAPES = [
  [],                    // absent
  ["X=1"],               // --x=1
  ["X", "1"],            // --x 1
  ["X"],                 // bare, last
  ["X", "--y"],          // followed by a flag
  ["X", "-5"],           // a dash value
  ["X="],                // empty = form
  ["X", ""],             // empty next token
  ["--no-NAME"],         // --no-x
  ["--bogus", "1"],      // unknown flag
];

// file → [call form, the name passed to flag(), one expected value per SHAPES column] (default "D").
const VALUE = ["D", "D", "1", "<undefined>", "--y", "-5", "D", "", "D", "D"];
const BOOL = [false, false, true, true, true, true, false, true, false, false];
const TABLE = {
  // flag(argv, name): no default argument, so an absent flag reads undefined.
  "brief.mjs": ["argv", "--issue", ["<undefined>", "<undefined>", "1", "<undefined>", "--y", "-5", "<undefined>", "", "<undefined>", "<undefined>"]],
  "cursor-agents.mjs": ["argv", "--limit", VALUE],
  "spec-staleness.mjs": ["name", "--days", ["D", "D", "1", "D", "--y", "-5", "D", "D", "D", "D"]],
  "spec-timings.mjs": ["name", "--into", ["D", "D", "1", "D", "--y", "-5", "D", "D", "D", "D"]],
  // flag(name): no default either; an absent flag reads null.
  "test-honesty.mjs": ["bool-null", "--root", ["<null>", "<null>", "1", "<undefined>", "--y", "-5", "<null>", "", "<null>", "<null>"]],
  "bump-cache.mjs": ["bool", "--apply", BOOL],
  "deploy.mjs": ["bool", "--pr", BOOL],
  "sync-pr.mjs": ["bool", "--push", BOOL],
  "verify-change.mjs": ["bool", "--json", BOOL],
};

for (const [file, [call, name, want]] of Object.entries(TABLE)) {
  test(`tools/ci/${file}: flag keeps its argv → value table`, () => {
    const code = extractFlagDef(readFileSync(new URL(file, CI_DIR), "utf8"));
    assert.ok(code, `${file}: no flag definition found`);
    const got = SHAPES.map((shape) => readWith(file, code,
      shape.map((a) => a.replace(/^X/, name).replace("NAME", name.slice(2))), name, call === "bool-null" ? "bool" : call));
    assert.deepEqual(got, want);
  });
}
