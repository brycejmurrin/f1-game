// #11507 m4: author-departure's mode flags conflict loudly and `--help` writes
// nothing. Checked by source: the script needs Blender's `bpy` to run.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const src = fs.readFileSync(new URL("../../tools/garage/author-departure.py", import.meta.url), "utf8");

test("--export-existing and --polish share a mutually exclusive group", () => {
  const m = /^(\w+)\s*=\s*args\.add_mutually_exclusive_group\(\)/m.exec(src);
  assert.ok(m, "an add_mutually_exclusive_group() on the parser");
  for (const flag of ["--export-existing", "--polish"])
    assert.match(src, new RegExp(`^${m[1]}\\.add_argument\\('${flag}'`, "m"), `${flag} is in the group`);
});

test("the output dir is created only after argparse has parsed (so --help writes nothing)", () => {
  const parse = src.indexOf("args.parse_args(");
  const mkdirs = [...src.matchAll(/OUT\.mkdir\(/g)].map((m) => m.index);
  assert.ok(parse > 0, "parse_args call");
  assert.ok(mkdirs.length > 0, "an OUT.mkdir call");
  for (const i of mkdirs) assert.ok(i > parse, "every OUT.mkdir follows parse_args");
});
