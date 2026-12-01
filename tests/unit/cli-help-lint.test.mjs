// cli-help-lint — every tools/** CLI's `--help` tells the truth about its flags (#8055 S5; census #8046 A11, A12, C10).
// Agents read a tool's source to learn its flags (`sed -n 1,60p … | grep -- "--"`) and guess its `--json` shape in
// `node -e` because the help omits them. The rule, for every tools/** ENTRY POINT (a shebang, `require.main ===
// module` or a `process.argv[1]` check) that DECLARES a flag list (the list passed to makeFlags / strictFlags /
// parseFlags, or a `KNOWN_FLAGS` constant):
//   1. it handles --help (the file says `--help`, strictFlags or exitIfHelp) — otherwise it is never executed here;
//   2. `node <file> --help` prints every declared flag;
//   3. a CLI that declares --json names its top-level keys in that help (`json keys: …` or `{ a, b, … }`).
// Offenders on the day this landed sit in tests/data/cli-help-allowlist.json, a RATCHET: an entry that now passes or
// no longer exists fails the test (remove it), and the list never grows past CEILING. Runs ~40 `--help`s, ~5 s.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ALLOW_FILE = path.join(ROOT, "tests/data/cli-help-allowlist.json");
/** The offender count when the lint landed (#8055). Never raise it: fix the CLI's help instead. */
const CEILING = 22;

const lits = (s) => [...s.matchAll(/["'`](--[a-z0-9][a-z0-9-]*)["'`]/gi)].map((m) => m[1]);

/** The flags a source declares: the list given to makeFlags/strictFlags/parseFlags (literal, or a const it names,
 *  following one level of `...SPREAD`), plus a `KNOWN_FLAGS` constant. Pure over the text. */
export function declaredFlags(src) {
  const flags = new Set(), seen = new Set();
  const addFrom = (body) => { lits(body).forEach((f) => flags.add(f)); for (const s of body.matchAll(/\.\.\.([A-Za-z_$][\w$]*)/g)) resolve(s[1]); };
  function resolve(id) {
    if (seen.has(id)) return;
    seen.add(id);
    const m = new RegExp(`(?:const|let|var)\\s+${id.replace(/\$/g, "\\$")}\\s*=\\s*(?:Object\\.freeze\\()?(?:new Set\\()?\\[([^\\]]*)\\]`).exec(src);
    if (m) addFrom(m[1]);
  }
  for (const m of src.matchAll(/\b(?:makeFlags|strictFlags|parseFlags)\(\s*[^,()]+,\s*(\[[^\]]*\]|[A-Za-z_$][\w$]*)/g))
    m[1].startsWith("[") ? addFrom(m[1]) : resolve(m[1]);
  resolve("KNOWN_FLAGS");
  flags.delete("--help");
  return flags;
}

const isEntry = (src) => /^#!|require\.main === module|process\.argv\[1\]/m.test(src);
const handlesHelp = (src) => /--help|strictFlags|exitIfHelp/.test(src);
const namesJsonKeys = (text) => /json[^\n]*(?:keys?:|\{\s*"?[A-Za-z_]+"?\s*[,:}])/i.test(text);

/** The problems one CLI's help has → string[] (empty = honest). */
export function helpProblems(file, src, run = (f) => spawnSync(process.execPath, [f, "--help"], { cwd: ROOT, encoding: "utf8", timeout: 30000 })) {
  const flags = declaredFlags(src);
  if (!flags.size || !isEntry(src)) return [];
  if (!handlesHelp(src)) return [`no --help (declares ${flags.size} flag(s))`];
  const r = run(file), text = `${r.stdout || ""}${r.stderr || ""}`;
  if (r.error || r.signal) return [`--help did not exit (${r.error?.code || r.signal})`];
  const p = [];
  const missing = [...flags].filter((k) => !new RegExp(`${k}(?![a-z0-9-])`).test(text));
  if (missing.length) p.push(`--help omits ${missing.join(" ")}`);
  if (flags.has("--json") && !namesJsonKeys(text)) p.push("--help does not name the --json top-level keys");
  return p;
}

test("declaredFlags reads literal lists, named consts, spreads and KNOWN_FLAGS (pure)", () => {
  assert.deepEqual([...declaredFlags('makeFlags(argv, ["--a", "--help"])')], ["--a"]);
  assert.deepEqual([...declaredFlags('const B = ["--b"];\nconst K = Object.freeze([...B, "--c"]);\nstrictFlags(argv, K, USAGE)')].sort(), ["--b", "--c"]);
  assert.deepEqual([...declaredFlags('const KNOWN_FLAGS = new Set(["--x",\n "--y"]);')].sort(), ["--x", "--y"]);
  assert.equal(declaredFlags('const MEGA_VALUE_FLAGS = new Set(["--grep"]);').size, 0, "a passthrough table is not the CLI's own list");
});

test("helpProblems: missing flags, missing --json keys, no --help (fake runner)", () => {
  const src = '#!/usr/bin/env node\nif (argv.includes("--help")) {}\nmakeFlags(argv, ["--json", "--out"]);';
  const run = (text) => () => ({ stdout: text, status: 0 });
  assert.deepEqual(helpProblems("f", src, run("usage: f --out <p> --json")), ["--help does not name the --json top-level keys"]);
  assert.deepEqual(helpProblems("f", src, run("usage: f --json   json keys: { id, rows }")), ["--help omits --out"]);
  assert.deepEqual(helpProblems("f", src, run("f --out x --json; json keys: id, rows")), []);
  assert.deepEqual(helpProblems("f", '#!/usr/bin/env node\nmakeFlags(argv, ["--a"]);', run("")), ["no --help (declares 1 flag(s))"]);
  assert.deepEqual(helpProblems("f", 'makeFlags(argv, ["--a"]);', run("")), [], "a helper module (no entry point) is not a CLI");
});

test("every tools/** CLI's --help names its declared flags and --json keys; the allowlist only shrinks", { timeout: 300000 }, () => {
  const allow = JSON.parse(fs.readFileSync(ALLOW_FILE, "utf8"));
  const listed = new Map(allow.entries.map((e) => [e.file, e]));
  assert.ok(allow.entries.length <= CEILING, `cli-help-allowlist has ${allow.entries.length} entries > ceiling ${CEILING}: fix the CLI's --help instead of listing it`);
  const files = spawnSync("git", ["ls-files", "tools"], { cwd: ROOT, encoding: "utf8" }).stdout.split("\n")
    .filter((f) => /\.(mjs|cjs)$/.test(f));
  const fresh = [], healed = [];
  for (const f of files) {
    const p = helpProblems(f, fs.readFileSync(path.join(ROOT, f), "utf8"));
    if (p.length && !listed.has(f)) fresh.push(`${f}: ${p.join("; ")}`);
    if (!p.length && listed.has(f)) healed.push(f);
  }
  const gone = [...listed.keys()].filter((f) => !files.includes(f));
  assert.deepEqual(fresh, [], "a CLI whose --help hides a declared flag or its --json keys: list them in its usage text");
  assert.deepEqual([...healed, ...gone], [], "tests/data/cli-help-allowlist.json lists a CLI that now passes (or is gone): remove it, the list only shrinks");
});
