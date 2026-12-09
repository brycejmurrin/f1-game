/* check-argv-table.test.mjs — the argv → value table of every tools/check/ CLI (#9578 m1, #7151 tooling row 4).
 *
 * The tools/check instruments each hand-rolled a space-form `flag(name, dflt)`, and the copies drifted: most stop a
 * value at a `--` token and drop an empty one, ai-strategy-census takes ANY next token (`--laps --json` reads
 * "--json"), ai-tactics keeps an empty "" value, episode-diff keeps both. None reads `--x=1` (the default wins) and
 * none rejects an unknown flag. The move onto tools/lib/cli-args.mjs keeps every one of those behaviours: this table
 * was recorded from the hand-rolled copies BEFORE the move and must not change after it. Unifying the drift is a
 * behaviour change for its own PR, not this carve.
 * Pure node, reads source text only (the tools boot a game VM at import), < 0.1 s. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as cliArgs from "../../tools/lib/cli-args.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const D = "DFLT";

// Each probe: argv, then what flag("x", "DFLT") returns.
const PROBES = {
  eq: ["--x=1"],
  space: ["--x", "1"],
  bare: ["--x"],
  no: ["--no-x"],
  unknown: ["--bogus", "7"],
  nextFlag: ["--x", "--y"],
  empty: ["--x", ""],
  negative: ["--x", "-5"],
  positional: ["monza", "--x", "2"],
};

// Kind → the value each probe reads. Recorded from the hand-rolled parsers on tip 393a9e08.
const KINDS = {
  // `argv[i+1] && !argv[i+1].startsWith("--")`
  dash2: { eq: D, space: "1", bare: D, no: D, unknown: D, nextFlag: D, empty: D, negative: "-5", positional: "2" },
  // `argv[i+1]` (ai-strategy-census)
  any: { eq: D, space: "1", bare: D, no: D, unknown: D, nextFlag: "--y", empty: D, negative: "-5", positional: "2" },
  // `argv[i+1] != null && !argv[i+1].startsWith("--")` (ai-tactics)
  definedDash2: { eq: D, space: "1", bare: D, no: D, unknown: D, nextFlag: D, empty: "", negative: "-5", positional: "2" },
  // `argv[i+1] != null` (episode-diff; its own allow-list runs first)
  defined: { eq: D, space: "1", bare: D, no: D, unknown: D, nextFlag: "--y", empty: "", negative: "-5", positional: "2" },
};

const FILES = {
  "ai-band": "dash2", "ai-field": "dash2", "ai-human": "dash2", "ai-line": "dash2", "ai-pace": "dash2",
  "ai-solo": "dash2", "ai-spread": "dash2", "ai-stuck": "dash2", "corner-speeds": "dash2", "defend-duel": "dash2",
  "ai-strategy-census": "any", "ai-tactics": "definedDash2", "episode-diff": "defined",
};

/** The file's reader: the hand-rolled `const flag = …` evaluated as written, or the cli-args preset it names. */
function reader(file) {
  const src = fs.readFileSync(path.join(ROOT, "tools/check", `${file}.mjs`), "utf8");
  const preset = src.match(/makeFlags\(argv, null, LEGACY_ARGV\.(\w+)\)/);
  if (preset) {
    assert.ok(cliArgs.LEGACY_ARGV?.[preset[1]], `${file}: LEGACY_ARGV.${preset[1]} exists`);
    return { kind: preset[1], make: (argv) => cliArgs.makeFlags(argv, null, cliArgs.LEGACY_ARGV[preset[1]]) };
  }
  const def = src.match(/const flag = \([^)]*\) => \{[\s\S]*?\};/);
  assert.ok(def, `${file}: neither a LEGACY_ARGV preset nor a hand-rolled flag()`);
  // eslint-disable-next-line no-new-func
  return { kind: null, make: (argv) => ({ flag: new Function("argv", `${def[0]}\nreturn flag;`)(argv) }) };
}

for (const [file, kind] of Object.entries(FILES)) {
  test(`tools/check/${file}.mjs reads argv as recorded (${kind})`, () => {
    const r = reader(file);
    if (r.kind) assert.equal(r.kind, kind, `${file}: preset matches the recorded drift`);
    const got = Object.fromEntries(Object.entries(PROBES).map(([k, argv]) => [k, r.make(argv).flag("x", D)]));
    assert.deepEqual(got, KINDS[kind]);
  });
}

// has("x"): bare only, `--x=1` is not seen. ai-pace and episode-diff define one; the rest call argv.includes inline.
const HAS = { eq: false, space: true, bare: true, no: false, unknown: false };
for (const file of ["ai-pace", "episode-diff"]) {
  test(`tools/check/${file}.mjs has() reads argv as recorded`, () => {
    const src = fs.readFileSync(path.join(ROOT, "tools/check", `${file}.mjs`), "utf8");
    const def = src.match(/const has = \(name\) => argv\.includes\("--" \+ name\);/);
    const preset = src.match(/makeFlags\(argv, null, LEGACY_ARGV\.(\w+)\)/);
    assert.ok(def || /\bhas\b[^=]*\} = makeFlags\(argv, null, LEGACY_ARGV/.test(src), `${file}: has() from its own line or the preset`);
    // eslint-disable-next-line no-new-func
    const make = def ? (argv) => new Function("argv", `${def[0]}\nreturn has;`)(argv)
      : (argv) => cliArgs.makeFlags(argv, null, cliArgs.LEGACY_ARGV[preset[1]]).has;
    const got = Object.fromEntries(Object.keys(HAS).map((k) => [k, make(PROBES[k])("x")]));
    assert.deepEqual(got, HAS);
  });
}

test("every tools/check flag() parser is in the table", () => {
  const dir = path.join(ROOT, "tools/check");
  const withFlag = fs.readdirSync(dir).filter((f) => f.endsWith(".mjs"))
    .filter((f) => /const flag = |function flag\(|makeFlags\(argv, null, LEGACY_ARGV/.test(fs.readFileSync(path.join(dir, f), "utf8")))
    .map((f) => f.replace(/\.mjs$/, "")).sort();
  assert.deepEqual(withFlag, Object.keys(FILES).sort());
});
