/* boot-marks.test.mjs — __apex.bootMarks() reports title:shown, backend:bound and menuWarm:done (#7918 member 1, #6609 step 2).
 * @doc Boots the game VM; asserts the hook's shape and that backend:bound is set at boot.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");
const NAMES = ["title:shown", "backend:bound", "menuWarm:done"];
let g = null;
before(async () => { g = await createGame({ storage: { trackId: "monza" } }); });
after(() => { if (g) g.close(); });

test("bootMarks() lists exactly the three boot marks", () => {
  const m = g.apex.bootMarks();
  assert.deepEqual(Object.keys(m).sort(), [...NAMES].sort());
  for (const v of Object.values(m)) assert.ok(v === null || (typeof v === "number" && v >= 0), "ms since navigation or null");
});

test("backend:bound is set once the VM boots", () => {
  assert.equal(typeof g.apex.bootMarks()["backend:bound"], "number");
});
