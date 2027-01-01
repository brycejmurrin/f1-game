// @doc Entry file tooling-fast runs each unit file through, so a file that throws while loading fails by name.
// unit-entry.mjs — not a command: tooling-fast.mjs starts `node --test --test-isolation=none` on this file and names
// the unit file in APEX_UNIT_FILE.
//
// WHY (#16409 r1, 2027-01-01): under isolation "none" Node 22 drops an error thrown while a test file loads once the
// file has registered a test. The run reports the tests registered so far and exits 0: puddles.test.mjs ran 8 of its
// 35 tests and read PASS on CI. Here the load is an import this file awaits, and its failure becomes a failing test.
import test from "node:test";
import path from "node:path";
import { pathToFileURL } from "node:url";

const file = process.env.APEX_UNIT_FILE;
delete process.env.APEX_UNIT_FILE;   // a runner nested in the unit file must not inherit it
if (!file) {
  // Loaded only here, so a unit file's process holds nothing but the file.
  const { strictFlags } = await import("../lib/cli-args.mjs");
  const usage = "usage: node tools/ci/tooling-fast.mjs <file>   (it starts tools/ci/unit-entry.mjs with APEX_UNIT_FILE set; not a command)";
  strictFlags(process.argv.slice(2), [], usage);
  console.error(usage);
  process.exit(2);
}
process.argv[1] = file;   // what the file sees when node is given it directly
try {
  await import(pathToFileURL(file).href);
} catch (error) {
  test(`${path.relative(process.cwd(), file).split(path.sep).join("/")} loads`, () => { throw error; });
}
