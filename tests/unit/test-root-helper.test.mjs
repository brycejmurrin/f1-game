// #7607 (#7404 row 4): tests/helpers/root.mjs is the one owner of the repo root for test helpers. The helpers that
// export a ROOT re-export it, and the count of helpers that still spell their own `const ROOT =` only falls. Pure, < 0.1 s.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT, read } from "../helpers/root.mjs";

const HELPERS = path.join(ROOT, "tests", "helpers");
// Helpers that still declare their own ROOT (mostly the `new URL("../../")` spelling, which keeps a trailing slash and
// is concatenated as `ROOT + "rel"`): a later batch moves them. Lower this number when one moves; never raise it.
const OWN_ROOT_CEILING = 11;

test("ROOT is the repo root with no trailing slash, and read() reads repo-relative and absolute paths", () => {
  assert.ok(fs.existsSync(path.join(ROOT, "AGENTS.md")));
  assert.ok(fs.existsSync(path.join(ROOT, "tests", "helpers", "root.mjs")));
  assert.equal(ROOT.endsWith(path.sep), false);
  assert.equal(ROOT, path.resolve(ROOT));
  assert.equal(read("AGENTS.md"), fs.readFileSync(path.join(ROOT, "AGENTS.md"), "utf8"));
  assert.equal(read(path.join(ROOT, "AGENTS.md")), read("AGENTS.md"), "an absolute path passes through");
});

test("the seven helpers that export ROOT re-export root.mjs's", async () => {
  const exporters = ["tools-tree", "validation-cli", "apex-tools-mcp", "real-replay-fixtures", "store-key-scan",
    "key-binds-rig", "camera-rig"];
  for (const name of exporters) {
    const mod = await import(path.join(HELPERS, `${name}.mjs`));
    assert.equal(mod.ROOT, ROOT, `${name}.mjs ROOT`);
  }
});

test("helpers that spell their own ROOT only get fewer (shrink-only)", () => {
  const own = fs.readdirSync(HELPERS).filter((f) => f !== "root.mjs" && /\.(m?js|cjs)$/.test(f))
    .filter((f) => /^\s*(export )?const ROOT = /m.test(fs.readFileSync(path.join(HELPERS, f), "utf8")));
  assert.ok(own.length <= OWN_ROOT_CEILING, `${own.length} > ${OWN_ROOT_CEILING}: import { ROOT } from "./root.mjs" (${own.join(", ")})`);
});
