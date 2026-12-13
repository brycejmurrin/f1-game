/* apex-reset-rival-laps-vm.test.mjs — #11757: after __apex.reset() near the line, no rival's first crossing is
 * logged as a valid lap in fieldLaps(), and each rival's next full lap is.
 *
 * Why it holds (measured on 965ada39): reset() re-grids the field through gridUp(), so every rival restarts on lap 0
 * BEHIND the line (prog = -(14 + 8·slot)) whatever the player's frac. Its first crossing is the 0 → 1 start
 * crossing, which the apex-lobby lap log never banks; its next crossing closes a full lap (~117 s on monza). The
 * player alone starts mid-lap (lap 1) and carries the untimed-partial flags (#11753). This pins that contract.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

let g = null;
before(async () => { g = await createGame({ storage: { trackId: "monza" } }); });
after(() => { if (g) g.close(); });

test("reset(0.97): no rival's first crossing is logged valid; each rival's next full lap is", async () => {
  await g.race("monza", "day", "dry", { laps: 8 }); g.apex.go();
  const p = g.G.player, human = p.human;
  p.human = false;
  try {
    // a previous episode with laps on every car, so the reset has real state to clear
    for (let i = 0; i < 40000 && p.lap < 3; i++) g.apex.act(null, 1 / 60, 1);
    assert.equal(p.lap, 3, "episode 1 ran two laps");
    assert.ok(g.apex.reset(0.97, 60, 0, 42), "reset(0.97)");
    const rivals = g.G.cars.filter((c) => c !== p);
    for (const c of rivals) assert.ok(c.lap === 0 && c.prog < 0, `${c.code} restarts behind the line: lap ${c.lap} prog ${c.prog}`);
    const byCode = () => new Map(g.apex.fieldLaps().map((r) => [r.code, r]));
    const live = (c) => !c.retired && !c.dnf && !c.finished;

    // first crossing (0 → 1): the log banks nothing for it, valid or not
    for (let i = 0; i < 20000 && rivals.some((c) => live(c) && c.lap < 1); i++) g.apex.act(null, 1 / 60, 1);
    let rows = byCode();
    for (const c of rivals.filter(live)) {
      assert.equal(c.lap, 1, `${c.code} made its first crossing`);
      assert.equal(rows.get(c.code).laps.length, 0,`${c.code}: first crossing after reset() logged ${JSON.stringify(rows.get(c.code).laps)}`);
    }

    // next crossing (1 → 2): one full lap, logged valid, equal to the game's lastLap
    for (let i = 0; i < 40000 && rivals.some((c) => live(c) && c.lap < 2); i++) g.apex.act(null, 1 / 60, 1);
    rows = byCode();
    let checked = 0;
    for (const c of rivals.filter(live)) {
      const laps = rows.get(c.code).laps;
      assert.equal(laps.length, 1, `${c.code}: ${JSON.stringify(laps)}`);
      assert.equal(laps[0].lap, 1);
      assert.equal(laps[0].valid, true, `${c.code}: the full lap is valid`);
      assert.ok(laps[0].time > 60, `${c.code}: a full lap, not a fragment (${laps[0].time} s)`);
      assert.equal(laps[0].time, +c.lastLap.toFixed(3), `${c.code}: the logged lap is the game's lastLap`);
      checked++;
    }
    assert.ok(checked >= 15, `most of the field checked (${checked})`);
  } finally { p.human = human; }
});
