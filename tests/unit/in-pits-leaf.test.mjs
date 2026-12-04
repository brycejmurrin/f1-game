// #7930 m9 (#8333 row 1): ONE "car is in the pits" predicate, SportingRegs.inPit(c), which RaceFacts and
// RaceRadio now call instead of their own `pitState !== "none"` copies. It lives in SportingRegs, not PitLane:
// SportingRegs is in the eager shell and already used it (caution-pass exemption, blue flags), while PitLane
// loads with the race session. Pins the four pitState answers, a missing car, and that a RaceFacts car in the
// lane reads as pitting through the shared predicate.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const load = (ctx, rel) => vm.runInContext(readFileSync(join(ROOT, rel), "utf8"), ctx, { filename: absSrc(rel) });
const ctx = vm.createContext({ console });
load(ctx, "js/race/sporting-regs.js");
const inPit = vm.runInContext("SportingRegs.inPit", ctx);

test("SportingRegs.inPit: the four pitState values and a missing car", () => {
  assert.equal(inPit({}), false, "undefined pitState: on track");
  assert.equal(inPit({ pitState: undefined }), false);
  assert.equal(inPit({ pitState: "none" }), false);
  assert.equal(inPit({ pitState: "entry" }), true);
  assert.equal(inPit({ pitState: "box" }), true);
  assert.equal(inPit(null), false);
  assert.equal(inPit(undefined), false);
});

test("RaceFacts reads the shared predicate (no local copy left)", () => {
  // Without SportingRegs in the context a pit check throws: the modules no longer carry their own copy.
  const bare = vm.createContext({ console });
  load(bare, "js/race/race-facts.js");
  const facts = vm.runInContext("RaceFacts.create()", bare);
  const G = { cars: [{ s: 0, lap: 1, pitState: "box" }], player: null, raceT: 0, state: "race", track: { total: 5000 } };
  G.player = G.cars[0];
  assert.throws(() => facts.observe(G, 0.1), /SportingRegs is not defined/);
  load(bare, "js/race/sporting-regs.js");
  const live = vm.runInContext("RaceFacts.create()", bare);
  assert.equal(live.observe(G, 0.1).f.pitting, true, "a player in the box reads as pitting");
  G.player.pitState = "none";
  assert.equal(live.observe(G, 0.1).f.pitting, false, "back on track");
});
