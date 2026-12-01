/* p0-census.test.mjs — tests/data/p0-census.json is the shrink-only P0 move list (#7918 member 2, #6609 step 3).
 * @doc Boots the game VM under V8 precise coverage (tools/perf/p0-census.mjs); every definition-only eager file must already be on the committed list, and every listed file must still be eager.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { census, summarize } from "../../tools/perf/p0-census.mjs";

const manifest = createRequire(import.meta.url)("../../tools/manifest.cjs");
const data = JSON.parse(fs.readFileSync(new URL("../data/p0-census.json", import.meta.url), "utf8"));

test("summarize counts functions that ran beyond the script root", () => {
  const root = "/r";
  const cov = [{ url: "file:///r/" + "js/a" + ".js", functions: [
    { ranges: [{ count: 1 }] }, { ranges: [{ count: 1 }] }, { ranges: [{ count: 0 }] }, { ranges: [{ count: 3 }] }] },
    { url: "file:///elsewhere/x.js", functions: [] }];
  assert.deepEqual(summarize(cov, root), { ["js/a" + ".js"]: { ran: 2, fns: 4 } });
});

test("the committed list is sorted, unique and every file is eager and exists", () => {
  assert.deepEqual(data.files, [...new Set(data.files)].sort());
  const eager = new Set(manifest.FULL);
  for (const f of data.files) assert.ok(eager.has(f), `${f} is no longer eager: delete it from tests/data/p0-census.json`);
});

test("shrink-only: no eager file the title never ran may join the list", async () => {
  const { definitionOnly } = await census();
  const listed = new Set(data.files);
  assert.deepEqual(definitionOnly.filter((f) => !listed.has(f)), [],
    "a new eager file is definition-only at the title: make the title use it, or load it lazily (do not add it to the list)");
});
