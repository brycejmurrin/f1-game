/* career-economy-vm.test.mjs — `tools/car/career-economy.mjs --vm` measures each
 * starter team's OWN car in the Node VM (no Chromium, so a subagent can run it).
 *
 * WHY. The VM's hub buttons are inert stubs, so the browser route's staging
 * clicks (#cr-go → #rs-go → #q-go) never re-grid the field there: careerSim then
 * settled every team on the boot grid's McLaren, and all driver teams printed the
 * same "avg finish P3.8" (measured 2026-12-14). seat() re-grids monza with the
 * starter as the stored free-play team before the career starts; two teams of
 * different pace must then finish differently.
 *
 * Run: node --test tests/unit/career-economy-vm.test.mjs   (one VM boot, ~10 s on a quiet box)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { nodeRun } from "../helpers/node-run.mjs";

const ROW = /^(\S+)\s+tier \d \| avg finish P\s*([\d.]+) \| earned\s+([\d,]+) cr/;

test("career-economy --vm seats each starter in its own car and settles a season through careerSim", () => {
  const r = nodeRun("tools/car/career-economy.mjs", ["--vm", "--teams", "haas,alpine"],
    { APEX_SUBAGENT: "1" }, { timeout: 240000 });
  assert.equal(r.status, 0, r.stderr);
  const rows = r.stdout.split("\n").map((l) => ROW.exec(l)).filter(Boolean)
    .map((m) => ({ id: m[1], avg: +m[2], earned: +m[3].replace(/,/g, "") }));
  assert.deepEqual(rows.map((x) => x.id), ["alpine", "haas"]);
  assert.equal(rows.every((x) => x.earned > 0), true, r.stdout);
  assert.notEqual(rows[0].avg, rows[1].avg, `both teams raced one car:\n${r.stdout}`);
});
