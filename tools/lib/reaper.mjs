// reaper.mjs — re-run a long CLI under tools/env/with-subreaper.py when PID 1 never reaps orphans.
// @doc Auto subreaper for tooling-fast/sync-pr where PID 1 is not an init (Codex: `tail`); CI-vs-local Node major check.
//
// In a Codex cloud container PID 1 is `tail`, which never calls wait(): every orphaned node --test / git child
// becomes a zombie reparented to it. >30,000 of them exhausted the PID table ("cannot fork", os error 11) and red'd
// whole floors. with-subreaper.py (PR_SET_CHILD_SUBREAPER) collects them, but it was opt-in and agents never typed
// it. ensureSubreaper() makes it automatic: a known init as PID 1, CI, a non-Linux host, no /proc, or
// APEX_SUBREAPER already set (the loop guard; `APEX_SUBREAPER=0` opts out) all run in place.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { argv } from "node:process"; // the named import keeps tools-help-ratchet from reading this lib as a CLI
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const SUBREAPER_SCRIPT = path.join(ROOT, "tools/env/with-subreaper.py");
export const SUBREAPER_ENV = "APEX_SUBREAPER";

/** /proc/1/comm values that reap orphans (an init or a supervisor). `process_api` is the Claude Code container's. */
export const KNOWN_REAPERS = new Set([
  "tini", "docker-init", "dumb-init", "systemd", "init", "s6-svscan", "catatonit", "runit", "runsvdir",
  "openrc-init", "supervisord", "process_api",
]);

/** True when PID 1's comm is a known reaper. Unknown names (tail, sleep, sh, node…) count as non-reaping. */
export function pid1Reaps(comm) {
  const name = String(comm || "").trim();
  return KNOWN_REAPERS.has(name) || /^tini(-static)?$/.test(name) || /^systemd\b/.test(name);
}

/**
 * Pure decision: should this process re-exec itself under the subreaper?
 * @param {{ platform?: string, env?: Record<string,string|undefined>, comm?: string|null }} o
 * @returns {{ wrap: boolean, why: string }}
 */
export function subreaperPlan({ platform = process.platform, env = process.env, comm = null } = {}) {
  if (platform !== "linux") return { wrap: false, why: `platform ${platform}` };
  const guard = env[SUBREAPER_ENV];
  if (guard === "0") return { wrap: false, why: `${SUBREAPER_ENV}=0 (opt-out)` };
  if (guard) return { wrap: false, why: "already under the subreaper" };
  if (env.CI || env.GITHUB_ACTIONS) return { wrap: false, why: "CI" };
  if (comm == null) return { wrap: false, why: "no /proc/1/comm" };
  const name = String(comm).trim();
  if (pid1Reaps(name)) return { wrap: false, why: `PID 1 is ${name} (reaps)` };
  return { wrap: true, why: `PID 1 is '${name || "?"}', which does not reap orphans` };
}

/** /proc/1/comm, or null where /proc is missing or unreadable. */
export function readPid1Comm(read = (p) => fs.readFileSync(p, "utf8")) {
  try { return read("/proc/1/comm").trim(); } catch { return null; }
}

/** The argv that re-runs `node <execArgv> <script> <args>` under the wrapper. */
export function subreaperArgv(script, args, { execPath = process.execPath, execArgv = process.execArgv } = {}) {
  return [SUBREAPER_SCRIPT, execPath, ...execArgv, script, ...args];
}

/** The probe ensureSubreaper runs before the re-exec: the same prctl with-subreaper.py makes, in a throwaway python3. */
export const ARM_PROBE = "import ctypes,sys\nsys.exit(0 if ctypes.CDLL(None,use_errno=True).prctl(36,1,0,0,0)==0 else 3)";

/**
 * Can with-subreaper.py arm here? A missing python3, a missing ctypes or a seccomp-blocked prctl all say no, so the
 * caller runs in place instead of exiting with the wrapper's failure (shepherd review #12769, finding 1).
 * @returns {{ ok: boolean, why: string }}
 */
export function canArmSubreaper(run = (cmd, a) => spawnSync(cmd, a, { encoding: "utf8", timeout: 10000 })) {
  const r = run("python3", ["-c", ARM_PROBE]);
  if (r.error) return { ok: false, why: `python3 unavailable (${r.error.code || r.error.message})` };
  if (r.status !== 0) return { ok: false, why: `cannot arm PR_SET_CHILD_SUBREAPER (probe exit ${r.status ?? r.signal})` };
  return { ok: true, why: "armed" };
}

/**
 * Re-exec the running script under with-subreaper.py when subreaperPlan says so and the arm probe passes. When it
 * does, this process only forwards TERM/INT/HUP and exits with the child's status: the returned promise never
 * settles. Otherwise (no wrap needed, python3 missing, prctl refused) it resolves `{ wrapped: false, why }` and the
 * caller runs in place.
 */
export function ensureSubreaper(label, { script = argv[1], args = argv.slice(2), env = process.env,
  comm = readPid1Comm(), platform = process.platform, log = (l) => console.error(l), probe = canArmSubreaper } = {}) {
  const plan = subreaperPlan({ platform, env, comm });
  if (!plan.wrap || !fs.existsSync(SUBREAPER_SCRIPT)) return Promise.resolve({ wrapped: false, why: plan.why });
  const armed = probe();
  if (!armed.ok) {
    log(`[${label}] subreaper: ${armed.why}; running without it`);
    return Promise.resolve({ wrapped: false, why: armed.why });
  }
  return new Promise((resolve) => {
    const child = spawn("python3", subreaperArgv(script, args), { stdio: "inherit", env: { ...env, [SUBREAPER_ENV]: "1" } });
    const fwd = ["SIGTERM", "SIGINT", "SIGHUP"].map((sig) => {
      const h = () => { try { child.kill(sig); } catch { /* gone */ } };
      process.on(sig, h);
      return [sig, h];
    });
    child.once("error", (e) => {
      for (const [sig, h] of fwd) process.off(sig, h);
      log(`[${label}] subreaper: python3 unavailable (${e.code || e.message}); running without it`);
      resolve({ wrapped: false, why: "python3 unavailable" });
    });
    child.once("spawn", () => log(`[${label}] subreaper: ${plan.why}; re-running under tools/env/with-subreaper.py`));
    child.once("exit", (code, signal) => process.exit(code ?? 128 + (os.constants.signals[signal] || 15)));
  });
}

/** The CI Node major: setup-apex's `node-version`, else 22. Pure over the action's text. */
export function ciNodeMajor(actionYml) {
  const m = /node-version:\s*["']?(\d+)/.exec(String(actionYml || ""));
  return m ? Number(m[1]) : 22;
}

export function readCiNodeMajor(read = (p) => fs.readFileSync(p, "utf8")) {
  try { return ciNodeMajor(read(path.join(ROOT, ".github/actions/setup-apex/action.yml"))); } catch { return 22; }
}

/**
 * The local-vs-CI Node major check. `strict` (APEX_NODE_STRICT=1) turns the warning into a refusal.
 * @returns {{ ok: boolean, line: string|null, fail: boolean }}
 */
export function nodeMajorCheck(localVersion, ciMajor, { strict = false } = {}) {
  const local = Number(String(localVersion).replace(/^v/, "").split(".")[0]);
  if (local === ciMajor) return { ok: true, line: null, fail: false };
  const line = `WARN node v${local} ≠ CI ${ciMajor}: snapshot pins will differ${strict ? " (strict: refusing)" : " (APEX_NODE_STRICT=1 refuses)"}`;
  return { ok: false, line, fail: Boolean(strict) };
}
