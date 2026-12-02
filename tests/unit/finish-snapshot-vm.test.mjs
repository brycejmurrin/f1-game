/* finish-snapshot-vm.test.mjs — PIN (#8139, #8147): what the results sheet publishes is judged AT THE FLAG.
 *  #8139  the race-level two-compound gate (FIA 2026 SR B6.3.6 is off on a wet road) is frozen at the first accepted
 *         chequered crossing; a road that crosses the 0.25 slick line between the flag and settlement changes nothing.
 *         Hunt repros: seeded Bahrain 10 laps, seed 26 (dry→rain, P1 kept instead of DSQ) and seed 119 (rain→dry,
 *         the reverse). Here the arc's crossing is driven directly through G.trackWetness, both directions, so the pin
 *         does not depend on where a seeded arc happens to land.
 *         No accepted crossing (a finish set by hand, a settlement without the flag): endRace reads the gate then.
 *  #8147  a set fitted in the cooldown after the flag is still fitted (the service happens) but is not a stint:
 *         the published strip ends at the flag (was "Hard 10–10").
 * Run: node --test tests/unit/finish-snapshot-vm.test.mjs   (~10 s, one boot)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

let g = null;
before(async () => { g = await createGame({ track: "bahrain", carMeshes: false, storage: { tyreWear: "real" } }); });
after(() => { if (g) g.close(); });

const WET = 0.9, DRY = 0;
let W = DRY;

/** A fresh 10-lap Bahrain race; the player on its grid slick only, 4 m short of the line on the final lap. */
async function lastLap(wetAtFlag) {
  await g.race("bahrain", "day", "dry", { laps: 10 });
  const { G } = g;
  W = wetAtFlag; G.trackWetness = () => W;
  const P = G.player;
  assert.equal(P.tyreLog.length, 1, "one dry compound so far");
  g.apex.jump(1 - 4 / G.track.total, 60, undefined, { keepLap: true });
  P.lap = G.lapsTarget;
  return { G, P };
}
async function takeFlag(P) {
  const r = await g.stepUntil(() => P.finished, { maxSteps: 60 });
  assert.ok(r.ok, "the player crossed the line and took the chequered flag");
}
function settle(G) {
  try { G.endRace(); } catch { /* buildResults' season stubs throw AFTER the classification this reads */ }
}

test("#8139 dry at the flag, wet at settlement: the one-compound finisher is still disqualified (seed 26 direction)", async () => {
  const { G, P } = await lastLap(DRY);
  await takeFlag(P);
  W = WET;
  assert.equal(G.pits.twoCompoundApplies(), false, "the live gate has flipped off by settlement");
  settle(G);
  assert.equal(P.dsq, "one dry compound", "classification uses the gate at the flag");
});

test("#8139 wet at the flag, dry at settlement: the rule stays off, no DSQ (seed 119 direction)", async () => {
  const { G, P } = await lastLap(WET);
  await takeFlag(P);
  W = DRY;
  assert.equal(G.pits.twoCompoundApplies(), true, "the live gate has flipped on by settlement");
  settle(G);
  assert.ok(!P.dsq, `no DSQ on a race that was wet at the flag (got ${P.dsq})`);
  assert.equal(P.finPos, 1, "the finisher keeps P1");
});

test("#8139 no accepted chequered crossing: endRace falls back to the gate at settlement", async () => {
  for (const [w, dsq] of [[DRY, "one dry compound"], [WET, undefined]]) {
    const { G, P } = await lastLap(w === DRY ? WET : DRY);   // the flag-time value must NOT be the one read
    P.finished = true; P.finishT = 100; P.compoundShortAtFinish = true;   // finished by hand: no line step saw it
    W = w;
    settle(G);
    assert.equal(P.dsq, dsq, `settlement wetness ${w}`);
  }
});

test("#8147 a set fitted after the flag is serviced but is not a published stint", async () => {
  const { G, P } = await lastLap(DRY);
  P.tyreLog[0].code = "M";   // raced on one set; the strip is what this pins
  await takeFlag(P);
  const flagLap = P.lap;
  G.tyres.fit(P, G.tyres.classRecord("hard"));   // the cooldown stop
  assert.equal(P.tyre.code, "H", "the physical service happens");
  settle(G);
  const strip = JSON.parse(JSON.stringify(G.tyres.stints(P).map((s) => [s.code, s.lap0, s.lap1])));   // out of the VM realm
  assert.deepEqual(strip, [["M", 0, G.lapsTarget]], "the strip ends at the flag, no Hard 10–10 stint");
  assert.equal(P.lap, flagLap, "no lap counted after the flag");
  assert.equal(P.tyre.code, "H", "the fitted set stays on the car");
});
