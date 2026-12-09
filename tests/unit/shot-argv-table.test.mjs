// #9578 m2: the argv → value table for every tools/shot/ CLI that hand-rolled a `flag()` reader.
//
// The table was captured from the hand-rolled readers BEFORE they moved onto tools/lib/cli-args.mjs and must
// not change after the move: the carve is behaviour-neutral, so a drifted reader keeps its drift (recorded
// here, not unified). The test reads each file's `flag` definition from source and runs it in a VM with the
// row's argv, so the same rows check the old hand-rolled body and the new cli-args call.
//
// What a row does NOT cover: whether the tool rejects an unknown flag before reading (agent, garage-tap,
// repro-shot and track-session call parseFlags first; garage-angles rejects a bare unknown flag). The
// `--bogus 1` column is the reader alone.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import * as cliArgs from "../../tools/lib/cli-args.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const SHOT_DIR = new URL("../../tools/shot/", import.meta.url);

/** The `flag` definition in `src`: a `function flag(…) {…}` or a `const flag = …;` statement. */
export function extractFlagDef(src) {
  const m = /(?:^|\n)[ \t]*(?:export\s+)?(function flag\(|const flag\s*=)/.exec(src);
  if (!m) return null;
  const isFn = m[1].startsWith("function");
  const start = m.index + m[0].indexOf(m[1]);
  let depth = 0, quote = null, opened = false;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'" || c === "`") { quote = c; continue; }
    if ("([{".includes(c)) { depth++; if (c === "{") opened = true; }
    else if (")]}".includes(c)) {
      depth--;
      if (isFn && opened && depth === 0 && c === "}") return src.slice(start, i + 1);
    } else if (!isFn && depth === 0 && c === ";") return src.slice(start, i + 1);
  }
  return null;
}

function readWith(file, code, argv, name) {
  try {
    const fn = vm.runInNewContext(`${code}\n;flag`, { argv, args: argv, ...cliArgs },
      { filename: absSrc(`tools/shot/${file}`) });
    const v = fn.length >= 3 ? fn(argv, name, "D") : fn(name, "D");
    return v === undefined ? "<undefined>" : v;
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

// file → [the name the file passes to flag(), one expected value per SHAPES column] (default "D").
const TABLE = {
  "agent.mjs": ["seed", ["D", "1", "1", "D", "D", "-5", "", "D", "D", "D"]],
  "backend-compare.mjs": ["--tod", ["D", "D", "1", "D", "--y", "-5", "D", "", "D", "D"]],
  "garage-angles.mjs": ["--backend", ["D", "1", "1", "D", "D", "D", "D", "D", "D", "D"]],
  "garage-before.mjs": ["--out", ["D", "1", "1", "D", "D", "D", "", "D", "D", "D"]],
  "garage-frame.mjs": ["--viewport", ["D", "D", "1", "<throws --viewport needs a value>", "<throws --viewport needs a value>",
    "<throws --viewport needs a value>", "D", "<throws --viewport needs a value>", "D", "D"]],
  "garage-tap.mjs": ["--backend", ["D", "D", "1", "D", "D", "D", "D", "D", "D", "D"]],
  "pit-shots.mjs": ["--tod", ["D", "D", "1", "D", "--y", "-5", "D", "", "D", "D"]],
  "repro-shot.mjs": ["--w", ["D", "D", "1", "<undefined>", "--y", "-5", "D", "", "D", "D"]],
  "track-session.mjs": ["--out", ["D", "D", "1", "D", "--y", "-5", "D", "", "D", "D"]],
};

for (const [file, [name, want]] of Object.entries(TABLE)) {
  test(`tools/shot/${file}: flag() keeps its argv → value table`, () => {
    const code = extractFlagDef(readFileSync(new URL(file, SHOT_DIR), "utf8"));
    assert.ok(code, `${file}: no flag definition found`);
    const dashed = name.startsWith("--") ? name : `--${name}`;
    const got = SHAPES.map((shape) => readWith(file, code,
      shape.map((a) => a.replace(/^X/, dashed).replace("NAME", dashed.slice(2))), name));
    assert.deepEqual(got, want);
  });
}
