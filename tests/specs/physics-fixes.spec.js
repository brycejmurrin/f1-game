// @ts-check
// Regression tests for the physics/collision robustness pass:
//  - lap-distance continuity: a car running wide near a hairpin must not teleport
//    its lap distance onto the other leg of the corner.
//  - wall slide: a glancing scrape costs far less speed than burying the nose in.
// Imports from ./fixtures.js, NOT from @playwright/test, so a failure attaches
// apex-state / apex-logs / page-console — a bare "expected 43 to be greater than
// 50" arrives with the car's state and the retained log ring beside it.
import { test, expect, BOOT_MS, bootApex } from "../helpers/fixtures.js";

async function start(page, circuit) {
  // BOOT_MS, not a hand-rolled 8 s: a SwiftShader boot here measures 11-33 s (2026-09-01).
  await bootApex(page);
  await page.evaluate((c) => window.__apex.race(c, "day", "dry"), circuit);
  await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
  await page.evaluate(() => window.__apex.go());
}

// MEASURED COST, DECLARED so tools/ci/select-specs.mjs EXCLUDES this spec
// rather than selecting it into a gate its BOOT alone cannot clear. An
// undeclared budget is UNKNOWN, not safe.
//
// Pages runs 2019/2020/2022/2024 all failed the change-aware gate on this
// file, and the cost is the boot, not the assertions: on CI the page log shows
// `4505ms build mclaren` then `164677ms build mercedes` — a 160-SECOND gap
// while parallel race fixtures share one runner. Same file on an idle box:
// 110.1 s, green. Raising the gate 120 -> 180 s did not help, because the
// fixture's inner `waitForFunction` carries its own BOOT_MS = 45000 and
// expires first (see docs/notes/TESTING-FIELD-NOTES.md, "BOOT_MS is an
// IDLE-box number"). The blocked deploy is the reason this is declared now;
// the real fix is deriving BOOT_MS from test.info().timeout, which is an
// 88-import change wanting its own measurement on a LOADED runner.
// 300 s matches the other over-cap specs on this tree.
test.describe("Apex 26 — physics robustness", () => {
  test.describe.configure({ timeout: 300_000 });
  // Monaco's hairpins put the inbound and outbound legs metres apart — the
  // geometry that could flip a world→(s) reading onto the wrong leg and teleport
  // lap distance. This drives wide through the whole lap and asserts lap distance
  // never jumps backwards. The player's s comes from trackFrom() in js/game.js, so
  // that is what this guards. It does NOT cover Tracks.project(), which
  // tests/unit/track-project-hints.test.mjs does (#14043).
  test("lap distance stays continuous driving wide through Monaco", async ({ page }) => {
    await start(page, "monaco");
    const r = await page.evaluate(() => {
      // THE CAUTION LAYER IS OFF FOR THIS MEASUREMENT, and that is not a
      // tolerance being widened — the 5 m ceiling below is untouched. This test
      // measures ONE thing: whether the player's world->(s) reading stays continuous
      // at Monaco's hairpins. A red flag's STANDING RESTART re-grids all 22
      // cars, which repositions the player by design, and a reposition is not
      // a teleport: it read as a 253 m "backwards jump" and failed this test
      // for a reason it does not test. Driving deliberately wide for 4500 steps
      // now scrapes the pit wall that `d402fd7` made solid (it had been
      // scenery a car drove through), and the settled debris crosses race
      // control's RED_MIN of 16 — 11 hazards before that commit, 17 after.
      // Full reproduction and the bisect: docs/notes/DEFECT-LEDGER.md,
      // 2026-09-16. Race control keeps its own coverage in race-control.spec.js
      // and pit-lane.spec.js; this file owns lap distance.
      window.__apex.caution(false);
      const L = window.__apex.info().total;
      let maxBackJump = 0, finite = true;
      for (const steer of [0.3, -0.3, 0.6]) {     // run wide both ways through every corner
        window.__apex.setPhysics({ drift: 0, roadFollow: 0.7 });
        window.__apex.jump(0.0, 50, 0);
        window.__apex.setInput({ steer, throttle: true });
        let prev = window.__apex.probe().s;
        for (let i = 0; i < 1500; i++) {           // ~25 s, several laps
          window.__apex.step(1 / 60, 1);
          const s = window.__apex.probe().s;
          if (!Number.isFinite(s)) { finite = false; break; }
          let d = s - prev;                        // unwrap across the start/finish seam
          if (d > L / 2) d -= L; else if (d < -L / 2) d += L;
          if (d < 0) maxBackJump = Math.max(maxBackJump, -d);
          prev = s;
        }
        window.__apex.clearInput();
      }
      return { maxBackJump: +maxBackJump.toFixed(2), finite, L: Math.round(L),
               cautionLevel: window.__apex.caution().level };
    });
    expect(r.finite).toBe(true);
    // The guard on the guard: if a flag flew anyway, something repositioned the
    // car and maxBackJump below is measuring that, not trackFrom().
    expect(r.cautionLevel).toBe(0);
    expect(r.L).toBeGreaterThan(100);              // sanity: real length, not a null
    // A genuine wrong-leg teleport jumps tens of metres; normal motion + tiny
    // numerical wobble stays well under a couple of metres.
    expect(r.maxBackJump).toBeLessThan(5);
  });

  // Both cars start pinned against the same barrier for the same number of
  // frames; the ONLY difference is how hard they steer into it. The old flat
  // 38 m/s² scrub ignored that, so both lost the same speed. The angle-aware
  // wall now scrubs in proportion to how hard you drive into it, so a gentle
  // lean keeps far more speed than burying the wheel.
  test("wall scrub scales with how hard you steer into it (not a flat stop)", async ({ page }) => {
    await start(page, "monaco");
    const run = (steer) => page.evaluate((st) => {
      window.__apex.setPhysics({ drift: 0 });
      window.__apex.jump(0.2, 60, 4.5);   // already against the right barrier
      window.__apex.setInput({ steer: st, throttle: false });
      // The comparison means nothing unless BOTH runs ride the barrier (#13158 m2):
      // count the frames wall-clamp.js marks the player as on the wall.
      const me = () => window.__apex.carState().find((c) => c.isPlayer);
      let wallFrames = 0;
      for (let i = 0; i < 50; i++) {
        window.__apex.step(1 / 60, 1);
        if (me().wasOnWall) wallFrames++;
      }
      const v = window.__apex.probe().speed;
      const wallT = me().wallT;   // 0.35 while the steer-into-wall scrub fires
      window.__apex.clearInput();
      return { v, wallFrames, wallT };
    }, steer);
    // 0.3, not 0.1: wall-clamp.js scrubs only past a 0.02 push-in on the FILTERED
    // steer, and at 60 m/s an input of 0.15 or less never crosses it (vm-page
    // trace 2026-12-17: 0.1 pinned 36/50 frames, wallT 0 throughout, 54.5 m/s;
    // 0.2 is the first input that scrubs). 0.3 scrubs all 41 pinned frames and
    // ends at 53.5 m/s against full lock's 38.6, so both runs scrub and the
    // comparison measures how hard, not whether.
    const gentle = await run(0.3);   // a light lean on the wall
    const hard = await run(1.0);     // full wheel into the wall
    for (const [name, r] of [["gentle", gentle], ["hard", hard]]) {
      expect(r.wallFrames, name + " run never pinned to the barrier").toBeGreaterThanOrEqual(25);
      expect(r.wallT, name + " run never scrubbed against the barrier").toBeGreaterThan(0);
    }
    expect(gentle.v).toBeGreaterThan(hard.v + 8);
  });
});
