// Loading circuit after circuit must not keep the old ones in memory.
//
// The bug this pins (#773, docs/notes/TRACK-SWITCH-LEAKS-2026-10-02.md): on the
// default TLX backend every picker pick kept the previous circuit's chunk
// geometry resident — three's RenderObject leaves its cache only when its
// object dispatches "dispose", and TLX dropped pooled wrappers without it.
// Measured ~17 MB of JS heap per pick (monza→monaco→spa ×3: 100 → 151 → 203 MB
// on monza), the kind of growth that ends in an iOS jetsam kill.
//
// Three assertions, in order of strength:
//   1. EXACT: after a forced GC exactly one built track is reachable (a WeakRef
//      to every Tracks.build / buildPaced result, tools/lib/mem-census.mjs).
//      More than one is the "track pinned" class of leak, with no noise at all.
//   2. EXACT: no node-builder state sits in three's nodeBuilderCache at
//      usedTimes 0. Nodes.delete drops an entry the moment its count reaches 0,
//      so a zero entry is one three tried to delete under a different key and
//      kept forever — the 2026-10-04 leak (tlx.js getForRenderCacheKey keyed on
//      the CURRENT attachment state; +14 MB a round, 65 orphans after 3 rounds).
//      Measured: the unfixed tree has 2 orphans at the first monaco reading,
//      the fixed tree 0 at every reading.
//   3. SAMPLED BUDGET: across five visits the growth after visit 2 must stay
//      within GROWTH_MB: growthMB is the MEDIAN warmed interval, unless the
//      same-parity growth (visits two picks apart) is under GROWTH_MB / 2 a
//      pick: the Metal GC sawtooth of two alternating retained states (#7464).
//      The first interval is warm-up; one measured late warm-up step may land
//      at visit 3 on Metal. The sawtooth excuse clears nothing without a heap
//      drop. All recorded series still pass the unchanged 10 MiB bound; known
//      sustained leaks fail (tests/unit/mem-census-growth.test.mjs).
//      Passing this finite sequence does not prove absence of leaks.
//      Measured: docs/notes/TRACK-SWITCH-METAL-2026-10-17.md.
//
// TLX on purpose: the shared fixtures pin GLX (cheaper under SwiftShader), but
// the leak lived in TLX and TLX is what players run.
import { test, expect, BOOT_MS } from "../helpers/fixtures.js";
import { censusInitScript, censusAfterGc, pickTrack, sustainedGrowthMB, waitUntilDrawn } from "../../tools/lib/mem-census.mjs";
import { menuQuiet, MEMORY_CENSUS_MENU_QUIET_MS } from "../helpers/perf-session.mjs";
import { mkdirSync, writeFileSync } from "node:fs";

// Three CLI runs of the fixed tree (tools/gfx/mem-census.mjs, picker path, TLX,
// SwiftShader, 960×540) grew 0.4–1.0 MB per round once warm; the #773 tree
// grew ~17 MB a pick and the 2026-10-04 tree 14–26 MB a round. 10 MB sits far
// outside the noise and inside both leaks.
const GROWTH_MB = 10;
// The picker shows a still and draws the world only in warm frames, and how
// much of it draws depends on the sheet's layout: at the suite's 1280×720 the
// monza prop batches never drew, so the leak path (their shadow casters) was
// never exercised and the gate passed with the fix reverted. 960×540 is the
// viewport tools/gfx/mem-census.mjs measures at, where it reproduces.
test.use({ viewport: { width: 960, height: 540 } });
// Anti-vacuity: a reading taken before the world drew (or with the world
// hidden) cannot see a render-object leak. Every reading must have drawn at
// least this many render objects. Measured 54–312 on monza/monaco here: a
// revisit draws less than the first visit (monza 109–145, then 54 every run),
// so this floor only rules out an undrawn world; assertion 2 is the leak's.
// The floor is NOT lowered when the opening flyby `wide` shot is levelled at
// the horizon (39 ROs on llvmpipe at u=0): picker warm frames sit on
// turn-first (FlybySeq.warmProgress) so the leak path still draws.
// waitUntilDrawn waits for the "menu warm drawn <id>" Log record (not the
// render-object count — that can read the previous scene; run 37330132243).
const MIN_RENDER_OBJECTS = 40;
const VISITS = 5;
const CIRCUITS = ["monza", "monaco"];

async function awaitMenuQuiet(page) {
  const quiet = await menuQuiet(page, MEMORY_CENSUS_MENU_QUIET_MS, 120_000);
  expect(quiet.quiet, quiet.reason ?? "menu quiet before census").toBe(true);
}

test("loading circuits one after another keeps one world in memory and does not grow", async ({ page }) => {
  // Ten picker builds on software GL (six took 92-123 s, past the 120 s
  // default). The build wait itself is bounded by pickTrack's timeout.
  test.setTimeout(480000);
  await page.addInitScript(() => {
    try { localStorage.setItem("apex26.gfxBackend", "three"); } catch (_) {}
    // software GL on a busy runner: TLX init measured > 8 s (run 38660546141) — give it room so the pick is actually TLX
    try { localStorage.setItem("apex26.gfxBootStepMs", "45000"); } catch (_) {}
  });
  await page.addInitScript(censusInitScript);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("HeapProfiler.enable");
  await page.goto("/?three-devtools=1");   // TLX exposes window.renderer only behind this flag
  await page.waitForFunction(() => window.__apex != null && typeof Tracks !== "undefined", null, { polling: 100, timeout: BOOT_MS });
  const backend = await page.evaluate(() => (typeof GLX !== "undefined" ? GLX.backend : null));
  expect(backend, "this spec measures the shipped TLX backend").toBe("three");

  const heap = {}, readings = [];
  // The gfx runner launches several Playwright processes on one outputDir.
  // Keep the census outside it so later suites and retries preserve each attempt.
  const censusDir = "artifacts/test-results-track-switch-memory";
  mkdirSync(censusDir, { recursive: true });
  const censusPath = `${censusDir}/${test.info().project.name}-${test.info().repeatEachIndex}-retry${test.info().retry}.json`;

  for (let visit = 1; visit <= VISITS; visit++) {
    for (const id of CIRCUITS) {
      await pickTrack(page, id);
      // A stuck present fails inside the receipt poll with its stage, present() calls and rAF liveness
      // (tools/lib/presentation.mjs budgetMs, under waitUntilDrawn's wall deadline; #13813), not on that deadline.
      // voidedRead (#14352) records a pick whose previous world still had a soft-present readback in flight: menuQuiet
      // does not watch readbacks, and that one would have held back every warm present of this world.
      let drawn;
      try { drawn = await waitUntilDrawn(page, id); }
      catch (error) {
        await test.info().attach(`picker-presentation-${visit}-${id}`, {
          body: Buffer.from(JSON.stringify({ visit, id, error: String(error.message || error),
            presentation: error.presentation || null }, null, 2)), contentType: "application/json",
        });
        throw error;
      }
      await awaitMenuQuiet(page);
      const c = await censusAfterGc(page, cdp);
      const nbc = await page.evaluate(() => { const n = window.renderer && window.renderer._nodes; let zero = 0; if (n) for (const st of n.nodeBuilderCache.values()) if (st.usedTimes <= 0) zero++; return n ? { size: n.nodeBuilderCache.size, zero } : null; });
      readings.push({ visit, id, presentation: drawn?.timing ?? null, voidedRead: drawn?.voidedRead ?? null, ...c, renderObjects: c.three?.renderObjects, nodeBuilderCache: nbc });
      writeFileSync(censusPath, JSON.stringify(readings, null, 1));
      expect(c.aliveTracks, `visit ${visit} to ${id}: built tracks still reachable after GC`).toEqual([id]);
      expect(c.three && c.three.renderObjects, `visit ${visit} to ${id}: the world must have drawn for this reading to mean anything`)
        .toBeGreaterThanOrEqual(MIN_RENDER_OBJECTS);
      (heap[id] = heap[id] || [])[visit] = c.heapBytes / 1048576;
      expect(nbc, "three r186 keeps renderer._nodes.nodeBuilderCache; a three upgrade that moves it must move this read").not.toBeNull();
      expect(nbc.zero, `visit ${visit} to ${id}: node-builder states orphaned at usedTimes 0 (of ${nbc.size})`).toBe(0);
    }
  }
  for (const id of CIRCUITS) {
    const series = heap[id].slice(1);
    const { intervals, min, median, sameParityMB, growthMB, netAfterWarmupMB, policyReady } = sustainedGrowthMB(series, GROWTH_MB);
    expect(policyReady, "growth policy needs the existing five-visit browser sequence").toBe(true);
    expect(growthMB, `${id}: heap ${series.join(" → ")} MB across ${VISITS} visits; growth per visit after the second: ${intervals.join(", ")} (median ${median}, same-parity ${sameParityMB} a pick, min ${min}, net after warm-up ${netAfterWarmupMB}; the median, or same-parity on a sawtooth, must be within the bound)`)
      .toBeLessThanOrEqual(GROWTH_MB);
  }
});
