/* tt-garage-door-flow-vm.test.mjs — #6443: the TT results GARAGE door (#res-garage and
 * data-esc-close on #results) is cleared by quitToMenu and startRace, so a normal race
 * after TT → garage → back → MAIN MENU does not inherit it. #14018: the door falls back to
 * res-menu (Back = MENU; the race is already saved), never to none.
 *
 * Run: node --test tests/unit/tt-garage-door-flow-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const ID = "bahrain";
let g = null;
before(async () => { g = await createGame({ track: ID }); });
after(() => { if (g) g.close(); });

const el = (id) => g.ctx.document.getElementById(id);
const back = () => el("cs-back").onclick();
const door = () => ({
  hidden: el("res-garage").hidden,
  esc: el("results").getAttribute("data-esc-close"),
});

test("TT results garage door does not outlive quitToMenu and startRace", async () => {
  const before0 = g.G.cars;
  assert.ok(g.apex.tt(ID, "day"), "tt() starts");
  assert.ok(await g.settle(() => g.G.cars !== before0 && g.G.timeTrial && g.G.player), "the time trial is built");
  g.G.openGarage("tt-results"); back();
  assert.deepEqual(door(), { hidden: false, esc: "res-garage" }, "precondition: garageBack opened the TT door");
  g.G.quitToMenu();
  assert.equal(door().hidden, true, "quitToMenu hides the TT garage door");
  assert.equal(door().esc, "res-menu", "quitToMenu restores the MENU door on #results (#14018), not res-garage");
  g.G.openGarage("tt-results"); back();
  assert.equal(door().hidden, false, "precondition: the door is up again");
  g.G.startRace();
  assert.equal(door().hidden, true, "startRace hides a stale TT garage door");
  assert.equal(door().esc, "res-menu", "startRace restores the MENU door, so Back on a normal race's results presses MENU (#14018)");
});
