// @ts-check
// SwiftShader frame-time regression lane — fixed race, warm ~5 s, sample ~20 s.
// Soft by default (report via annotation); APEX_PERF_FRAMETIME_STRICT=1 fails on
// large deltas vs tests/data/perf-frametime-baseline.json, and on env drift (#10405).
// The baseline holds one entry per (adapter, cpu) environment; a runner class with no
// entry reports `no-baseline`, neither pass nor fail, until a CI bless records it (#10477).
// That leg stays green and says so (#10894): it prints a ::warning workflow command
// and writes an UNGATED job-summary line naming the environment key. It does not
// compare frame time.
//
// Measurement follows bench.html (rAF deltas in the live game loop + closed-loop
// driver) and agent-drive-bench boot patterns (fixtures, pinned GLX, landscape).
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test, expect, awaitTrackBuild, bootApex } from "../helpers/fixtures.js";
import { ROOT } from "../helpers/root.mjs";
import { pinFactorySeat } from "../helpers/factory-seat.js";
import {
  SCENARIO,
  BASELINE_PATH,
  STRICT,
  compareToBaseline,
  envOf,
  readPageEnv,
  writeArtifact,
  loadBaseline,
  runnerCpu,
  upsertBaselineEntry,
  ungatedNotice,
  readRenderCounts,
  assertBaselineUpdateAllowed,
  pickBaselineEntry,
} from "../helpers/perf-frametime.mjs";
import { blessing } from "../helpers/baseline-blessing.mjs";

const UPDATING = !!process.env.APEX_UPDATE_BASELINE;
const ARTIFACT_DIR = path.join(ROOT, "artifacts", "perf-frametime");

if (!UPDATING && !fs.existsSync(BASELINE_PATH)) {
  throw new Error(`missing baseline ${path.relative(ROOT, BASELINE_PATH)} — run once with APEX_UPDATE_BASELINE=1`);
}

test.describe("perf frametime — SwiftShader race regression", () => {
  test.use({ viewport: SCENARIO.viewport });

  test("records p50/p95/p99, long tasks, and heap vs baseline", async ({ page, browser }) => {
    test.setTimeout(600_000);

    await pinFactorySeat(page);
    await page.addInitScript((preset) => {
      try {
        localStorage.setItem("apex26.gfxPreset", JSON.stringify(preset));
      } catch (_) { /* private mode */ }
    }, SCENARIO.gfxPreset);

    await bootApex(page);
    await page.evaluate(({ track, tod, wx }) => window.__apex.race(track, tod, wx), {
      track: SCENARIO.track,
      tod: SCENARIO.tod,
      wx: SCENARIO.wx,
    });
    await awaitTrackBuild(page);
    await page.evaluate(() => window.__apex.go());

    await page.evaluate((cfg) => {
      const A = window.__apex;
      try {
        if (typeof GfxQuality !== "undefined" && GfxQuality.set) GfxQuality.set(cfg.gfxPreset, { noReload: true });
      } catch (_) { /* harness */ }
      A.safeMode(false);
      A.renderScale(cfg.renderScale);
      A.govHold(true);
      A.seed(cfg.seed);
      A.reset(cfg.startFrac, 55, 0, cfg.seed);
      A.aim(0);
      A.snapCam();

      const DISTS = [];
      for (let d = 5; d <= 160; d += 6) DISTS.push(d);
      const VMAX = 94;
      const A_BRAKE = 24;
      const A_LAT = 13;
      const KP = 2.4;
      let vHold = 30;
      let slow = 0;

      const tick = () => {
        let p;
        let pts;
        try {
          p = A.probe();
          if (!p) return;
          pts = A.scan(DISTS);
        } catch (_) {
          return;
        }
        let kSteer = p.k;
        const steerLook = Math.max(9, p.speed * 0.4);
        let vT = Math.abs(p.k) > 1e-4 ? Math.sqrt(A_LAT / Math.abs(p.k)) : VMAX;
        for (let j = 0; j < pts.length; j++) {
          const d = DISTS[j];
          const k = Math.abs(pts[j].k);
          if (d <= steerLook) kSteer = pts[j].k;
          const vCorner = k > 1e-4 ? Math.sqrt(A_LAT / k) : VMAX;
          const vAllow = Math.sqrt(vCorner * vCorner + 2 * A_BRAKE * d);
          if (vAllow < vT) vT = vAllow;
        }
        vT = Math.max(11, Math.min(VMAX, vT));
        vHold = Math.min(vT, vHold + 0.5);
        vT = vHold;
        const L = Math.max(8, Math.min(38, p.speed * 0.6));
        let steer = KP * (Math.atan2(kSteer * L * L * 0.5 - p.x, L) - p.angle);
        steer = Math.max(-1, Math.min(1, steer));
        let throttle = p.speed < vT;
        let brake = p.speed > vT * 1.04;
        if (p.speed < 3) slow++;
        else slow = 0;
        if (slow > 40) {
          steer = Math.max(-0.4, Math.min(0.4, steer));
          throttle = true;
          brake = false;
        } else if (Math.abs(p.x) - p.hw > 0.4) throttle = false;
        try {
          A.setInput({ steer, throttle, brake });
        } catch (_) { /* */ }
      };

      window.__apexPerfDriver = setInterval(tick, 16);
      requestAnimationFrame(() => tick());
    }, SCENARIO);

    await delay(SCENARIO.warmMs);
    await page.evaluate(() => window.__apex.frametimeBench("reset"));
    await delay(SCENARIO.sampleMs);
    const prep = await page.evaluate(() => {
      clearInterval(window.__apexPerfDriver);
      try {
        window.__apex.clearInput();
      } catch (_) { /* */ }
      const snap = window.__apex.frametimeBench("snapshot");
      const info = window.__apex.info() || {};
      const perf = window.__apex.perf() || {};
      const cars = (() => {
        try {
          const list = window.__apex.cars();
          return Array.isArray(list) ? list.length : null;
        } catch (_) {
          return null;
        }
      })();
      return {
        snap,
        cars,
        track: info.track,
        perf,
      };
    });

    expect(prep.snap, "frametimeBench snapshot").toBeTruthy();
    expect(prep.snap.frames, "PerfGov frame history (SwiftShader may be <1 fps)").toBeGreaterThan(4);

    const renderCounts = await page.evaluate(readRenderCounts);
    const measured = {
      p50: prep.snap.p50,
      p95: prep.snap.p95,
      p99: prep.snap.p99,
      max: prep.snap.max,
      frames: prep.snap.frames,
      longTasks: prep.snap.longTasks,
      heapUsedMB: prep.snap.heapUsedMB,
      heapTotalMB: prep.snap.heapTotalMB,
      ...renderCounts,
    };

    const env = await page.evaluate(readPageEnv);
    env.browser = browser.browserType().name();
    env.browserVersion = browser.version();
    env.cpu = runnerCpu();
    const compared = envOf(env);
    // Logged on every run, green included, so the job log names the runner class it measured (#5903).
    console.log(`[perf-frametime env] cpu=${compared.cpu} adapter=${compared.adapter} p50=${measured.p50} p95=${measured.p95} p99=${measured.p99}`);

    const payload = {
      at: new Date().toISOString(),
      scenario: { ...SCENARIO, cars: prep.cars, trackBuilt: prep.track },
      env,
      compared,
      metrics: measured,
      perfSnapshot: prep.perf,
    };

    const artifactFile = writeArtifact(ARTIFACT_DIR, payload);
    await test.info().attach("perf-frametime.json", {
      path: artifactFile,
      contentType: "application/json",
    });

    test.info().annotations.push({
      type: "perf-frametime",
      description: `p50=${measured.p50} p95=${measured.p95} p99=${measured.p99} longTasks=${measured.longTasks} heapMB=${measured.heapUsedMB}`,
    });

    if (UPDATING) {
      const reason = (process.env.APEX_BASELINE_REASON || "").trim();
      if (!reason) {
        throw new Error("APEX_UPDATE_BASELINE=1 requires APEX_BASELINE_REASON");
      }
      const loaded = loadBaseline();
      const prevEntry = pickBaselineEntry(loaded, compared) || (loaded && loaded.metrics ? loaded : null);
      const acceptedGrowth = prevEntry && prevEntry.acceptedGrowth;
      const gate = assertBaselineUpdateAllowed(prevEntry, measured, { acceptedGrowth });
      if (!gate.ok) {
        throw new Error(`baseline update rejected (set acceptedGrowth on the entry or document slower numbers): ${gate.regressions.join("; ")}`);
      }
      // Upsert this run's (adapter, cpu) entry; every other environment's numbers stay (#10477).
      const body = upsertBaselineEntry(loaded, { scenario: payload.scenario, env: compared, metrics: measured }, reason, blessing);
      body.counts = {
        draws: measured.draws ?? body.counts?.draws,
        passes: measured.passes ?? body.counts?.passes,
        shaderBuilds: measured.shaderBuilds ?? body.counts?.shaderBuilds,
      };
      fs.writeFileSync(BASELINE_PATH, JSON.stringify(body, null, 2) + "\n");
      test.info().annotations.push({ type: "baseline", description: `wrote ${BASELINE_PATH}` });
      return;
    }

    const baseline = loadBaseline();
    expect(baseline).toBeTruthy();
    const report = compareToBaseline(measured, baseline, compared, { strict: STRICT });
    if (report.regressions.length && (report.outcome === "no-baseline" || report.outcome === "not-comparable")) {
      const msg = report.regressions.join("; ");
      if (STRICT) expect(report.regressions, `perf-frametime exact-count regression: ${msg}`).toHaveLength(0);
      else test.info().annotations.push({ type: "perf-count-warning", description: msg });
    }
    if (report.outcome === "no-baseline" || report.outcome === "not-comparable" || report.outcome === "env-drift") {
      const msg = report.mismatches.join("; ");
      // no-baseline stays neither a pass nor a fail (#10477). The notice makes the ungated leg
      // greppable: a workflow warning plus a job-summary line that starts with UNGATED (#10894).
      const notice = report.outcome === "no-baseline" ? ungatedNotice(report) : null;
      // Workflow command on the test stdout (the same channel as the log line below).
      if (notice) console.log(notice.warning);
      // The drifted keys go to the job summary too, so a lane that never compares is visible without the junit (#10405).
      const summary = process.env.GITHUB_STEP_SUMMARY;
      if (summary) {
        try {
          const line = notice
            ? `${notice.summary}\n`
            : `perf-frametime ${report.outcome} (${report.mismatchKeys.join(", ") || report.environment}): ${msg}\n`;
          fs.appendFileSync(summary, line);
        } catch (_) { /* a summary write is a report, never the verdict */ }
      }
      if (report.outcome === "env-drift") {
        // STRICT: drift inside this environment's entry means a stale baseline or a blind read. Re-bless; never widen a tolerance.
        test.info().annotations.push({ type: "perf-env-drift", description: msg });
        expect(report.mismatches, `perf-frametime env drift outside the benign set (re-bless the baseline): ${msg}`).toHaveLength(0);
      }
      // A runner class the baseline has no entry for (no-baseline), or soft-lane drift: neither a pass nor a fail.
      test.info().annotations.push({ type: `perf-${report.outcome}`, description: msg });
      console.log(`[perf-frametime ${report.outcome}] ${msg}`);
      return;
    }
    test.info().annotations.push({
      type: "perf-regression-report",
      description: JSON.stringify(report.deltas),
    });

    if (report.regressions.length) {
      const msg = report.regressions.join("; ");
      if (STRICT) {
        expect(report.regressions, msg).toHaveLength(0);
      } else {
        test.info().annotations.push({ type: "perf-soft-warning", description: msg });
        console.log(`[perf-frametime soft] ${msg}`);
      }
    }
  });
});
