// #11517 m4: tools/agent/process.mjs `alive()` (ownedAlive) must not take a reused PID for ours. A `start: null`
// stamp (/proc unreadable when sampled) used to match any live process with that PID.
import test from "node:test";
import assert from "node:assert/strict";
import { ownedAlive, cmdlineOf } from "../../tools/agent/process.mjs";

const live = (start, state = "S") => () => ({ state, start });

test("a reused PID recorded with start:null and no command line is not ours", () => {
  const owned = new Map([[4242, null]]);
  assert.equal(ownedAlive(4242, { owned, infoOf: live(null, "?"), cmdOf: () => "some other process" }), false);
  assert.equal(ownedAlive(4242, { owned, infoOf: live("99999"), cmdOf: () => "some other process" }), false);
});

test("a reused PID recorded with start:null and a command line that no longer matches is not ours", () => {
  const owned = new Map([[4242, null]]);
  const cmds = new Map([[4242, "node worker.js --job a"]]);
  assert.equal(ownedAlive(4242, { owned, cmds, infoOf: live(null, "?"), cmdOf: () => "sleep 600" }), false);
  assert.equal(ownedAlive(4242, { owned, cmds, infoOf: live(null, "?"), cmdOf: () => null }), false, "an unreadable command line proves nothing");
  assert.equal(ownedAlive(4242, { owned, cmds, infoOf: live(null, "?"), cmdOf: () => "node worker.js --job a" }), true);
});

test("a recorded start time decides on its own; zombies, gone and unowned PIDs are not alive", () => {
  const owned = new Map([[7, "100"]]);
  const never = () => { throw new Error("the command line is not consulted when the start is known"); };
  assert.equal(ownedAlive(7, { owned, infoOf: live("100"), cmdOf: never }), true);
  assert.equal(ownedAlive(7, { owned, infoOf: live("200"), cmdOf: never }), false, "a reused PID has a new start");
  assert.equal(ownedAlive(7, { owned, infoOf: live("100", "Z"), cmdOf: never }), false);
  assert.equal(ownedAlive(7, { owned, infoOf: () => null, cmdOf: never }), false);
  assert.equal(ownedAlive(8, { owned, infoOf: live("100"), cmdOf: never }), false);
});

test("cmdlineOf reads this process's own command line", () => {
  const c = cmdlineOf(process.pid);
  assert.equal(typeof c, "string");
  assert.equal(c.split(" ")[0], process.argv0, c);
});
