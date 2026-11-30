// @doc Corner run-off (#7769): a corner named in def.kit.runoff loses the engine's 2.2 m tyre box and its hw+1.1 m driving limit.
// The generic corner pass in js/track/scenery/build-props.js stood a ~1 m box
// 2.2 m off every permanent-circuit corner's outside and marked the driving
// limit there, inside real asphalt run-off. A def row now moves it: `depthM`
// stands a def.kit.tyre stack at the back of the run-off (the limit follows),
// `stack: "scenery"` leaves the stack and the limit to the circuit's scenery.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { buildContext } = require("../../tools/track/verify-track.cjs");
const Tracks = buildContext(null, { quiet: true });

const WALL_CLEAR = 1.1;   // build-props.js: a barrier at gap g limits the car at hw + g - 1.1
const OLD_BOX = 2.2;
const defOf = (id) => Tracks.LIST.find((d) => d.id === id);
const apexK = (def, track, turn) => Math.round(def.turns[turn - 1] * track.hw.length) % track.hw.length;
// Every corner below is a right-hander: its outside is the LEFT (-1) side (+k = LEFT turn).
const leftRoom = (track, k) => track.barL[k] - track.hw[k];

for (const [id, turns, atLeast] of [["redbull", [1, 3, 4], 3.2 - WALL_CLEAR], ["hungaroring", [1], 6 - WALL_CLEAR]]) {
  test(`${id}: T${turns.join("/T")} outside limit is the circuit's barrier line, not the 2.2 m corner box`, () => {
    const def = defOf(id);
    assert.ok(Array.isArray(def.kit.runoff) && def.kit.runoff.length, "kit.runoff survives fromRaw");
    const track = Tracks.build(def);
    for (const turn of turns) {
      const k = apexK(def, track, turn);
      const room = leftRoom(track, k);
      // On the base tree each of these read hw + 1.10 (the box at 2.2 m).
      assert.ok(room > OLD_BOX - WALL_CLEAR + 0.5, `T${turn}: limit hw+${room.toFixed(2)} m is still the corner box's`);
      assert.ok(room >= atLeast - 0.01, `T${turn}: limit hw+${room.toFixed(2)} m, the scenery barrier allows hw+${atLeast.toFixed(2)}`);
    }
  });
}

test("a depthM row stands a def.kit.tyre stack at the run-off depth and the limit follows it", () => {
  const base = defOf("hungaroring");
  const plain = Tracks.build(base);
  const k = apexK(base, plain, 3);
  // The control: with no row, T3's outside is limited by the generic box.
  assert.ok(Math.abs(leftRoom(plain, k) - (OLD_BOX - WALL_CLEAR)) < 0.01, `control T3 limit hw+${leftRoom(plain, k).toFixed(2)}`);

  const def = { ...base, kit: { ...base.kit, tyre: "tecpro", runoff: [{ turn: 3, depthM: 5 }] } };
  const track = Tracks.build(def);
  assert.ok(Math.abs(leftRoom(track, k) - (5 - WALL_CLEAR)) < 0.01, `T3 limit hw+${leftRoom(track, k).toFixed(2)}, want hw+${(5 - WALL_CLEAR).toFixed(2)}`);
  const span = track.props.spans.find((s) => s.kind === "tyreWall" && s.gap === 5 && s.side === -1);
  assert.ok(span, "a tyreWall span at gap 5 on the outside");
  const stacks = track.graph.nodes.filter((nd) => nd.meta && nd.meta.kind === "tyreWall" && nd.meta.side === -1
    && Math.abs(nd.meta.k - k) < 20 && String(nd.model).startsWith("tyre-stack|"));
  assert.ok(stacks.length, "stack models at T3");
  assert.ok(stacks.every((nd) => String(nd.model).startsWith("tyre-stack|tecpro|")), `kit.tyre picks the style: ${stacks.map((nd) => nd.model)}`);
});
