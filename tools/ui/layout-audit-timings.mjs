// @doc Records layout audit phase timings and in-flight state in an atomic per-run receipt.
import { randomUUID } from "node:crypto";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

export function createLayoutAuditTimings(outDir, {
  now = () => performance.now(), runId = randomUUID(), log = process.stderr.write.bind(process.stderr),
} = {}) {
  const origin = now();
  const elapsed = () => Math.round(now() - origin);
  const file = path.join(outDir, `timings-${runId}.json`);
  const temporary = file + ".tmp";
  const active = new Set();
  const stats = {};
  const seenPhases = new Set();
  let lastStarted = null, lastCompleted = null, lastFailure = null, warned = false;

  function persist() {
    const snapshot = { runId, elapsedMs: elapsed(), lastStarted, lastCompleted, lastFailure, active: [...active], phases: stats };
    try {
      writeFileSync(temporary, JSON.stringify(snapshot) + "\n", { mode: 0o600 });
      renameSync(temporary, file);
    } catch (error) {
      try { rmSync(temporary, { force: true }); } catch { /* best-effort diagnostics */ }
      if (!warned) {
        warned = true;
        log(`[layout-audit] timing receipt unavailable (${error.code || "write failed"})\n`);
      }
    }
  }

  function start(phase, scope) {
    const entry = { phase, scope, startedMs: elapsed() };
    active.add(entry);
    lastStarted = entry;
    if (!seenPhases.has(phase)) {
      seenPhases.add(phase);
      log(`[layout-audit] +${entry.startedMs}ms ${phase} started (${path.basename(file)})\n`);
    }
    persist();
    return entry;
  }

  function finish(entry, error) {
    if (!entry) return;
    active.delete(entry);
    const durationMs = elapsed() - entry.startedMs;
    const summary = stats[entry.phase] ??= { completed: 0, failed: 0, totalMs: 0, maxMs: 0 };
    summary.totalMs += durationMs;
    summary.maxMs = Math.max(summary.maxMs, durationMs);
    if (error === undefined) {
      summary.completed++;
      lastCompleted = { ...entry, durationMs };
    } else {
      summary.failed++;
      lastFailure = { ...entry, durationMs, error: String(error?.message ?? error).slice(0, 160) };
    }
    persist();
  }

  // A viewport or cell can advance independently of the other matrix workers.
  function sequence(scope) {
    let entry;
    function complete(error) {
      finish(entry, error);
      entry = undefined;
    }
    return { start(phase) { complete(); entry = start(phase, scope); }, complete };
  }

  return { sequence };
}
