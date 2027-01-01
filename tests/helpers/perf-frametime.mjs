/* perf-frametime.mjs — shared scenario, percentile math, and baseline compare
 * for tests/specs/perf-frametime.spec.js (SwiftShader frame-cost regression lane).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BASELINE_PATH = path.join(HERE, "..", "data", "perf-frametime-baseline.json");

/** Fixed scenario — every run must match this or the baseline is not comparable. */
export const SCENARIO = {
  track: "monza",
  tod: "night",
  wx: "clear",
  seed: 4242,
  startFrac: 0.002,
  gfxPreset: "high",
  viewport: { width: 844, height: 390 },
  warmMs: 5000,
  sampleMs: 20000,
  renderScale: 1,
};

/** Soft report vs strict fail: only large swings trip strict mode. */
export const REGRESSION = {
  p50Ratio: 1.2,
  p95Ratio: 1.25,
  p99Ratio: 1.35,
  longTasksDelta: 8,
  heapRatio: 1.3,
};

/** Below this frame count, p50/p95/p99 are reported only — not regression verdicts (#16440 m1). */
export const MIN_PERCENTILE_FRAMES = 200;

/** Exact integer caps compared on every runner (counts do not depend on the CPU; #16440 m1–m2). */
export const EXACT_COUNT_KEYS = Object.freeze(["draws", "passes", "shaderBuilds"]);

export const STRICT = process.env.APEX_PERF_FRAMETIME_STRICT === "1"
  || process.env.APEX_PERF_STRICT === "1";

export function quantile(sorted, p) {
  if (!sorted.length) return null;
  const i = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return +sorted[i].toFixed(3);
}

export function summariseFrameMs(samples) {
  const s = samples.filter((x) => x > 0 && x < 2000).sort((a, b) => a - b);
  if (s.length < 5) {
    return { ok: false, reason: "insufficient_frames", frames: s.length };
  }
  return {
    ok: true,
    frames: s.length,
    p50: quantile(s, 0.5),
    p95: quantile(s, 0.95),
    p99: quantile(s, 0.99),
    max: quantile(s, 1),
  };
}

/** What a frame time depends on beyond the scenario: two runs that differ in
 *  any of these measure different machines, so a ratio between them is noise.
 *  `cpu` (#5903): llvmpipe rasterises on the CPU, so the runner's CPU class IS
 *  the measurement. GitHub hands this lane VMs of two speeds: the same sha
 *  8bb193ac read p50 1.84x in one VM and green in another, alone and one worker
 *  each, and the adapter string ("llvmpipe ... 256 bits") is the same on both. */
export const ENV_KEYS = ["renderer", "api", "adapter", "browser", "viewport", "cpu"];

/** The machine the browser runs on, as "<model> x<logical cores>" (Playwright
 *  drives a local browser, so the Node host is that machine). Null when the
 *  platform reports no model. `cpus` is injectable for the unit test. */
export function runnerCpu(cpus = os.cpus()) {
  const list = Array.isArray(cpus) ? cpus : [];
  const model = list.length && typeof list[0].model === "string" ? list[0].model.replace(/\s+/g, " ").trim() : "";
  return model ? `${model} x${list.length}` : null;
}

/** The page-side env read, run as `page.evaluate(readPageEnv)`: self-contained
 *  (Playwright ships its source text, so it may not touch this module's scope).
 *  `api` is the BOUND backend's own account via `__apex.lifecycle().api`; the
 *  bare `gfx` this used to read is not a page global (the module is `Gfx`, the
 *  picker; the bound backend lives on G), so every CI run recorded `api: null`
 *  and no baseline could ever match on it. `w` is the window; a unit test
 *  passes a fake. The adapter comes from a throwaway canvas: a GL sniff on
 *  #game would bind it (__apex.diag's trap). */
export function readPageEnv(w = globalThis) {
  const safe = (fn) => { try { return fn(); } catch (_) { return null; } };
  const meta = (name) => safe(() => (w.document.querySelector(`meta[name="${name}"]`) || {}).content || null);
  // A script-level `const` is a global binding, not a window property: read it bare in the page, from `w` in a test.
  // eslint-disable-next-line no-undef
  const rp = w.RendererPicker || safe(() => (typeof RendererPicker !== "undefined" ? RendererPicker : null));
  const life = safe(() => (w.__apex && typeof w.__apex.lifecycle === "function" ? w.__apex.lifecycle() : null));
  const adapter = safe(() => {
    const gl = w.document.createElement("canvas").getContext("webgl2");
    if (!gl) return null;
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    const name = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    const lose = gl.getExtension("WEBGL_lose_context");
    if (lose) lose.loseContext();
    return name;
  });
  return {
    build: meta("apex-build"),
    sha: meta("apex-sha"),
    renderer: safe(() => (rp && rp.liveBackend && rp.liveBackend()) || w.sessionStorage.getItem("apex26.gfxBound")),
    api: life && typeof life.api === "string" ? life.api : null,
    adapter,
    userAgent: safe(() => w.navigator.userAgent),
    viewport: { width: w.innerWidth, height: w.innerHeight, dpr: w.devicePixelRatio },
  };
}

/** The run's environment in the compared shape: browser by name and major
 *  version, viewport as "WxH@dpr"; a field the page could not read is null. */
export function envOf(raw) {
  const r = raw || {};
  const str = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const m = str(r.browserVersion) && /^(\d+)/.exec(r.browserVersion);
  const vp = r.viewport && r.viewport.width > 0 && r.viewport.height > 0
    ? `${r.viewport.width}x${r.viewport.height}@${r.viewport.dpr || 1}` : str(r.viewport);
  return {
    renderer: str(r.renderer), api: str(r.api), adapter: str(r.adapter),
    browser: str(r.browser) ? str(r.browser) + (m ? " " + m[1] : "") : null, viewport: vp,
    cpu: str(r.cpu),
  };
}

/** The fields that name a baseline ENVIRONMENT (#10477): llvmpipe rasterises on the CPU, so
 *  the runner's CPU class and the llvmpipe build in the adapter string ARE the measurement.
 *  GitHub hands this lane VMs of several classes (Xeon 6975P-C, EPYC 7763, EPYC 9V74 with
 *  LLVM 20 or 21; #5905, train #10790), so the baseline holds one entry per (adapter, cpu)
 *  and each leg compares against its own environment's numbers. */
export const ENV_ID_KEYS = Object.freeze(["adapter", "cpu"]);

const envKeyOf = (env) => (env && ENV_ID_KEYS.every((k) => env[k] != null) ? ENV_ID_KEYS.map((k) => env[k]).join(" | ") : null);

/** Every environment the baseline file records, as { env, metrics, blessed }. The top level
 *  is the first (the entry tools/perf/session-budgets.mjs quotes); `environments` holds the rest. */
export function baselineEntries(baseline) {
  if (!baseline) return [];
  const first = { env: baseline.env, metrics: baseline.metrics, blessed: baseline.blessed || baseline._blessed || null };
  const rest = Array.isArray(baseline.environments) ? baseline.environments : [];
  return [first, ...rest.filter((e) => e && e.env && e.metrics)];
}

/** The entry whose (adapter, cpu) is this run's, or null. */
export function pickBaselineEntry(baseline, env) {
  const key = envKeyOf(env);
  return key ? baselineEntries(baseline).find((e) => envKeyOf(e.env) === key) || null : null;
}

/** Field-by-field mismatches between this run's env and the baseline's; a
 *  field missing on either side is a mismatch (unknown is not "the same"). */
export function envMismatches(env, baselineEnv) {
  return envMismatchRows(env, baselineEnv).map((r) => r.text);
}

/** The same mismatches as rows: { key, recorded (both sides hold a value), text }. */
export function envMismatchRows(env, baselineEnv) {
  const out = [];
  for (const k of ENV_KEYS) {
    const a = env && env[k], b = baselineEnv && baselineEnv[k];
    if (a == null) out.push({ key: k, recorded: false, text: `${k}: this run records none` });
    else if (b == null) out.push({ key: k, recorded: false, text: `${k}: the baseline records none` });
    else if (a !== b) out.push({ key: k, recorded: true, text: `${k}: ${a} vs baseline ${b}` });
  }
  return out;
}

/** The shared count caps every leg judges against (file-level `counts`, else the first entry's metrics). */
export function referenceCounts(baseline) {
  if (!baseline) return {};
  if (baseline.counts && typeof baseline.counts === "object") return { ...baseline.counts };
  const out = {};
  for (const e of baselineEntries(baseline)) {
    const m = e.metrics || {};
    for (const k of EXACT_COUNT_KEYS) if (m[k] != null && out[k] == null) out[k] = m[k];
  }
  return out;
}

export function growthAccepted(acceptedGrowth, key) {
  if (acceptedGrowth === true) return true;
  if (acceptedGrowth && typeof acceptedGrowth === "object") return !!acceptedGrowth[key];
  return false;
}

/** Integer count regressions only (measured must not exceed the reference). */
export function countRegressions(measured, reference) {
  const regressions = [];
  for (const key of EXACT_COUNT_KEYS) {
    const cap = reference[key];
    const m = measured[key];
    if (cap == null || m == null) continue;
    if (m > cap) regressions.push(`${key} ${m} > cap ${cap} (exact count)`);
  }
  return regressions;
}

/** Block a bless that grows numbers beyond the band unless the entry documents acceptance (#16440 m3). */
export function assertBaselineUpdateAllowed(prevEntry, newMetrics, { acceptedGrowth = null, baseline = null } = {}) {
  const regressions = [];
  const prev = prevEntry && prevEntry.metrics ? prevEntry.metrics : null;
  const growth = acceptedGrowth ?? (prevEntry && prevEntry.acceptedGrowth) ?? null;
  const refCounts = referenceCounts(baseline || (prevEntry ? { metrics: prev, counts: prevEntry.counts } : null));
  regressions.push(...countRegressions(newMetrics, refCounts).map((t) => t.replace("cap", "previous")));
  if (!prev) return { ok: regressions.length === 0, regressions };
  for (const key of EXACT_COUNT_KEYS) {
    const b = prev[key];
    const m = newMetrics[key];
    if (b == null || m == null) continue;
    if (m > b && !growthAccepted(growth, key)) {
      regressions.push(`${key} ${m} > previous ${b} without acceptedGrowth`);
    }
  }
  const frames = newMetrics.frames ?? prev.frames ?? 0;
  for (const key of ["p50", "p95", "p99"]) {
    const b = prev[key];
    const m = newMetrics[key];
    if (b == null || m == null || !(b > 0)) continue;
    const overBand = frames >= MIN_PERCENTILE_FRAMES
      ? (m / b) > REGRESSION[`${key}Ratio`]
      : m > b;
    if (overBand && !growthAccepted(growth, key)) {
      regressions.push(`${key} ${m}ms worsened vs previous ${b}ms without acceptedGrowth`);
    }
  }
  if (prev.longTasks != null && newMetrics.longTasks != null) {
    const d = newMetrics.longTasks - prev.longTasks;
    if (d > REGRESSION.longTasksDelta && !growthAccepted(growth, "longTasks")) {
      regressions.push(`longTasks +${d} vs previous ${prev.longTasks} without acceptedGrowth`);
    }
  }
  if (prev.heapUsedMB != null && newMetrics.heapUsedMB != null && prev.heapUsedMB > 0) {
    const r = newMetrics.heapUsedMB / prev.heapUsedMB;
    if (r > REGRESSION.heapRatio && !growthAccepted(growth, "heapUsedMB")) {
      regressions.push(`heap ${newMetrics.heapUsedMB}MB > ${(REGRESSION.heapRatio * 100 - 100).toFixed(0)}% vs previous ${prev.heapUsedMB}MB without acceptedGrowth`);
    }
  }
  return { ok: regressions.length === 0, regressions };
}

/** Page-side read for tests/specs/perf-frametime.spec.js (self-contained for page.evaluate). */
export function readRenderCounts(w = globalThis) {
  const safe = (fn) => { try { return fn(); } catch (_) { return null; } };
  const ms = safe(() => w.GLX && w.GLX.__tlx && w.GLX.__tlx.memState && w.GLX.__tlx.memState());
  if (!ms) return { draws: null, passes: null, shaderBuilds: null };
  const churn = ms.churn || {};
  const passKeys = ms.passMs && typeof ms.passMs === "object" ? Object.keys(ms.passMs).length : null;
  return {
    draws: typeof ms.drawCallsPerFrame === "number" ? ms.drawCallsPerFrame
      : (typeof ms.draws === "number" ? ms.draws : null),
    passes: passKeys != null ? passKeys : (typeof ms.renderCallsTotal === "number" ? ms.renderCallsTotal : null),
    shaderBuilds: typeof churn.streamNew === "number" ? churn.streamNew
      : (typeof ms.progs === "number" ? ms.progs : null),
  };
}

/** outcome: "pass" | "regressed" | "no-baseline" | "not-comparable" | "env-drift".
 *  The run picks the baseline entry recorded for its own (adapter, cpu) environment
 *  (ENV_ID_KEYS). A recorded environment the file has no entry for is "no-baseline":
 *  neither a pass nor a fail, under STRICT too, cured by a CI bless run on that runner
 *  class. When this run cannot name its environment (adapter or cpu unread), or no entry
 *  names one, it is compared to the first entry. Any env mismatch against the entry it
 *  compares to (renderer, api, browser, viewport, or a field either side cannot record)
 *  compares nothing: "not-comparable" on soft lanes, a failing "env-drift" under `strict`
 *  (#10405): a stale baseline or a blind read, cured by a re-bless.
 *  `mismatchKeys` names the drifted fields for the job summary; `environment` the entry's key.
 *  @returns {{ outcome: string, mismatches: string[], mismatchKeys: string[], regressions: string[], deltas: object, environment: string|null }} */
export function compareToBaseline(measured, baseline, env, { strict = false } = {}) {
  const regressions = [];
  const countRegs = countRegressions(measured, referenceCounts(baseline));
  if (countRegs.length) regressions.push(...countRegs);

  const key = envKeyOf(env);
  const keyed = baselineEntries(baseline).some((e) => envKeyOf(e.env));
  const entry = pickBaselineEntry(baseline, env);
  if (key && keyed && !entry) {
    return {
      scenario: SCENARIO, measured, baseline: null, env: env || null, baselineEnv: null, deltas: {},
      mismatches: [`no baseline entry for this environment (${key}); bless one from a CI run on this runner class`],
      mismatchKeys: [], environment: key, regressions,
      outcome: regressions.length ? "regressed" : "no-baseline",
    };
  }
  const base = entry || baselineEntries(baseline)[0] || { env: null, metrics: {} };
  const rows = envMismatchRows(env, base.env);
  const mismatches = rows.map((r) => r.text);
  const report = { scenario: SCENARIO, measured, baseline: base.metrics, env: env || null, baselineEnv: base.env || null, deltas: {}, mismatches, mismatchKeys: rows.map((r) => r.key), environment: envKeyOf(base.env) };
  if (rows.length) {
    report.outcome = countRegs.length ? "regressed" : (strict ? "env-drift" : "not-comparable");
    report.regressions = regressions;
    return report;
  }
  const bm = base.metrics || {};
  const frameN = measured.frames ?? bm.frames ?? 0;
  report.trendOnly = frameN > 0 && frameN < MIN_PERCENTILE_FRAMES;

  const ratio = (key) => {
    const b = bm[key];
    const m = measured[key];
    if (b == null || m == null || !(b > 0)) return null;
    return m / b;
  };

  const percentileKeys = frameN >= MIN_PERCENTILE_FRAMES ? ["p50", "p95", "p99"] : [];
  for (const key of ["p50", "p95", "p99"]) {
    const r = ratio(key);
    if (r != null) {
      report.deltas[key] = +r.toFixed(4);
      if (percentileKeys.includes(key)) {
        const cap = REGRESSION[`${key}Ratio`];
        if (r > cap) regressions.push(`${key} ${measured[key]}ms > ${(cap * 100 - 100).toFixed(0)}% vs baseline ${bm[key]}ms (ratio ${r.toFixed(3)})`);
      }
    }
  }

  if (bm.longTasks != null && measured.longTasks != null) {
    const d = measured.longTasks - bm.longTasks;
    report.deltas.longTasks = d;
    if (d > REGRESSION.longTasksDelta) {
      regressions.push(`longTasks +${d} vs baseline ${bm.longTasks} (cap +${REGRESSION.longTasksDelta})`);
    }
  }

  if (bm.heapUsedMB != null && measured.heapUsedMB != null && bm.heapUsedMB > 0) {
    const r = measured.heapUsedMB / bm.heapUsedMB;
    report.deltas.heapUsedMB = +r.toFixed(4);
    if (r > REGRESSION.heapRatio) {
      regressions.push(`heap ${measured.heapUsedMB}MB > ${(REGRESSION.heapRatio * 100 - 100).toFixed(0)}% vs baseline ${bm.heapUsedMB}MB`);
    }
  }

  report.regressions = regressions;
  report.outcome = regressions.length ? "regressed" : "pass";
  return report;
}

/** Visibility lines for a `no-baseline` report (#10894). Null for every other
 *  outcome, including "pass" and "regressed": this wording is never a verdict
 *  and never a ratio. `warning` is a GitHub Actions workflow command; `summary`
 *  is the job-summary line and starts with UNGATED so a green leg that compared
 *  nothing is greppable. The cure is the existing CI `bless` job
 *  (browser-group.yml), which records the runner class.
 *  @returns {{ warning: string, summary: string } | null} */
export function ungatedNotice(report) {
  if (!report || report.outcome !== "no-baseline") return null;
  const key = typeof report.environment === "string" && report.environment
    ? report.environment
    : "(unnamed environment)";
  const body = `${key}: no baseline entry; frame time NOT compared; bless this runner class (the existing CI bless job)`;
  return {
    warning: `::warning title=perf-frametime ungated::${body}`,
    summary: `UNGATED ${body}`,
  };
}

export function writeArtifact(dir, payload) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "perf-frametime.json");
  fs.writeFileSync(file, JSON.stringify(payload, null, 2) + "\n");
  return file;
}

/** The baseline file after a bless run on `env`: the entry for this run's (adapter, cpu)
 *  is replaced, or appended to `environments` when the file has none for it; every other
 *  environment's numbers are kept as they are. The top-level `_blessed` stamps the file
 *  (bless-artifacts reads its reason) and hashes all its data; each entry keeps its own
 *  `blessed` { sha, reason, at }. `stamp(data, reason)` is baseline-blessing's `blessing`. */
export function upsertBaselineEntry(prev, { scenario, env, metrics }, reason, stamp) {
  const prov = (b) => (b ? { sha: b.sha, reason: b.reason, at: b.at } : null);
  const doc = prev ? JSON.parse(JSON.stringify(prev)) : null;
  delete (doc || {})._blessed;
  const key = envKeyOf(env);
  const s = stamp({}, reason);
  const mine = { sha: s.sha, reason: s.reason, at: s.at };
  const prevEntry = !doc ? null : (key && envKeyOf(doc.env) !== key
    ? (Array.isArray(doc.environments) ? doc.environments.find((e) => e && envKeyOf(e.env) === key) : null)
    : doc);
  const previous = prevEntry && prevEntry.metrics ? prevEntry.metrics : null;
  let out;
  if (!doc || !doc.env || !envKeyOf(doc.env) || envKeyOf(doc.env) === key || !key) {
    out = { scenario, env, metrics, blessed: mine };
    if (previous) out.previous = previous;
    if (doc && Array.isArray(doc.environments) && doc.environments.length) out.environments = doc.environments;
  } else {
    out = { ...doc, blessed: doc.blessed || prov(prev._blessed) };
    const list = Array.isArray(doc.environments) ? doc.environments.slice() : [];
    const i = list.findIndex((e) => e && envKeyOf(e.env) === key);
    const row = { env, metrics, blessed: mine };
    if (previous) row.previous = previous;
    if (i >= 0) list[i] = row; else list.push(row);
    out.environments = list;
  }
  if (doc && doc.counts) out.counts = doc.counts;
  // One sha and time for the entry and the file stamp; the hash covers every entry.
  return { ...out, _blessed: { ...stamp(out, reason), sha: s.sha, at: s.at } };
}

export function loadBaseline() {
  if (!fs.existsSync(BASELINE_PATH)) return null;
  return JSON.parse(fs.readFileSync(BASELINE_PATH, "utf8"));
}
