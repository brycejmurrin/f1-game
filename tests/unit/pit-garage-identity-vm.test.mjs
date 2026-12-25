/* pit-garage-identity-vm.test.mjs — #14964: the pit garage row follows a MY TEAM
 * edit on a re-race of the SAME circuit, in the Node VM (tools/lib/game-vm.cjs).
 *
 * TrackPit.row() copies the custom team's name, code and colours into the built
 * world, and builtWorldFits() reused that world after a MY TEAM SAVE, so the car
 * changed and its garage did not.
 *
 * The edit goes through the dialog's own SAVE. SAVE redraws the circuit picker,
 * which mounts its toolbar on #sel-tracks's parent (#sel-shelf in index.html):
 * the VM's stubs have no tree, so the test attaches that one pair.
 *
 * Run: node --test tests/unit/pit-garage-identity-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const ID = "monza";
let g = null;
const $ = (id) => g.sandbox.document.getElementById(id);
const plain = (v) => JSON.parse(JSON.stringify(v));
const race = () => g.race(ID, "day", "dry", { laps: 3 });

/** The MY TEAM garage in the built world. */
function garage() {
  const b = g.G.track.pit.row.boxes.find((x) => x.team === "custom");
  return plain({ name: b.name, short: b.short, col: b.col, col2: b.col2 });
}

/** Quit, fill the MY TEAM dialog's fields and press its SAVE. */
function edit(fields) {
  g.G.quitToMenu();
  for (const [id, v] of Object.entries(fields)) $(id).value = v;
  $("cz-save").onclick();
}

before(async () => {
  g = await createGame();
  $("sel-shelf").appendChild($("sel-tracks"));
});
after(() => { if (g) g.close(); });

test("race, quit, edit MY TEAM, race the same circuit: the garage shows the new identity", async () => {
  // On MY TEAM already: the first SAVE also changes the player's team, so the grid
  // size, and that alone rebuilds the world.
  edit({ "cz-name": "First Racing", "cz-short": "FST", "cz-color": "#00ff00", "cz-color2": "#ffffff" });
  await race();
  const first = g.G.track;
  assert.deepEqual(garage(), { name: "First Racing", short: "FST", col: [0, 1, 0], col2: [1, 1, 1] });

  edit({ "cz-name": "Nova Racing", "cz-short": "NOV", "cz-color": "#ff0000", "cz-color2": "#0000ff" });
  await race();
  assert.deepEqual(garage(), { name: "Nova Racing", short: "NOV", col: [1, 0, 0], col2: [0, 0, 1] });
  assert.notEqual(g.G.track, first, "the row is baked into the meshes, so the world was rebuilt");
});

test("no identity edit: the built world is reused, with a logo outline set too", async () => {
  $("cz-logo3").classList.remove("cz-off");
  edit({ "cz-logo3": "#00ff00" });
  await race();
  assert.deepEqual(plain(g.G.track.pit.row.boxes.find((x) => x.team === "custom").logo3), [0, 1, 0]);
  const built = g.G.track;
  g.G.quitToMenu();
  await race();
  assert.equal(g.G.track, built);
});
