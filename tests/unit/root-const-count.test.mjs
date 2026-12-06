// #7925 m4: tests/helpers/root.mjs owns the repo root. The count of tests/unit files that still spell their own root
// constant only falls (shrink-only): migrate a file with `import { ROOT } from "../helpers/root.mjs"`. Pure, < 0.1 s.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const UNIT = path.join(ROOT, "tests", "unit");
// Built from parts so this file is not one of the files it counts.
// Any spacing, the compact spelling with no blanks too: a reformat can neither hide one nor pass for a migration.
const OWN_ROOT = new RegExp(["const", "\\s+", "ROOT", "\\s*", "="].join(""));
// Lower this number when a batch migrates; never raise it (573 after share-card-data.test.mjs on cursor/share-lap-ghost-daily-bb81a5; 574 after the a/b/d/e/f/g/j batch on 075c1c18).
const OWN_ROOT_CEILING = 573;

test("tests/unit files that declare their own ROOT only get fewer (shrink-only)", () => {
  const own = fs.readdirSync(UNIT).filter((f) => /\.(m?js|cjs)$/.test(f))
    .filter((f) => OWN_ROOT.test(fs.readFileSync(path.join(UNIT, f), "utf8")));
  assert.ok(own.length <= OWN_ROOT_CEILING,
    `${own.length} > ${OWN_ROOT_CEILING}: import { ROOT } from "../helpers/root.mjs" instead of a local constant`);
});
