// Wall-clock budgets for unit tests that spawn children or wait on a timer.
// Scale by 1-min loadavg per core (≥ 1×, cap 6×), matching track-randomise /
// car-shade. APEX_TEST_SLOWDOWN overrides the measured scale.
import os from "node:os";

export function loadScale() {
  const env = Number(process.env.APEX_TEST_SLOWDOWN);
  if (Number.isFinite(env) && env > 0) return env;
  return Math.min(6, Math.max(1, os.loadavg()[0] / Math.max(1, os.cpus().length)));
}

export function scaledMs(ms) {
  return Math.round(ms * loadScale());
}
