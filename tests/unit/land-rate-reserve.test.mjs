// land-rate-reserve — Land's optional work yields the last RATE_RESERVE GITHUB_TOKEN calls of the hour (#10852;
// docs/notes/actions-api-burn-2026-12-09.md row 2). The quota ran out 2026-12-11 05:27-06:00Z and every Land run
// failed. Runs the steps under bash with `gh` stubbed; no network.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parse as parseYAML } from "yaml";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { ROOT } from "../helpers/root.mjs";

const LAND = parseYAML(fs.readFileSync(path.join(ROOT, ".github/workflows/land.yml"), "utf8"));
const RESERVE = LAND.env.RATE_RESERVE;
const NOTICE = `::notice::rate reserve: ${RESERVE - 1} GITHUB_TOKEN calls left (reserve ${RESERVE}); `;
/** The reserve notices a step printed. */
const reserveNotices = (r) => r.stdout.split("\n").filter((l) => l.startsWith("::notice::rate reserve"));

/** Runs `script` with gh stubbed: `rate_limit` answers LEFT remaining (or fails when LEFT is "fail"), every other
 *  call answers {} (a list read [] is not needed: every step tolerates it). GH_LOG records `token=<GH_TOKEN> gh …`. */
function run(script, left, env = {}) {
  const stub = `gh() {
  echo "token=\${GH_TOKEN:-} gh $*" >> "$GH_LOG"
  local q="" a data='{}'
  if [[ " $* " == *" rate_limit "* ]]; then
    [ "$LEFT" != fail ] || { echo "gh: Bad Gateway (HTTP 502)" >&2; return 1; }
    data='{"resources":{"core":{"remaining":'"$LEFT"',"used":1}}}'
  fi
  while [ $# -gt 0 ]; do a=$1; shift; [ "$a" = --jq ] && { q=$1; shift; }; done
  if [ -n "$q" ]; then jq -r "$q" <<<"$data"; else echo "$data"; fi
}
export -f gh
sleep() { :; }
export -f sleep`;
  fs.mkdirSync(path.join(ROOT, "artifacts"), { recursive: true });
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "land-reserve-"));
  const logs = { GH_LOG: path.join(dir, "gh.log"), GITHUB_OUTPUT: path.join(dir, "out"), GITHUB_STEP_SUMMARY: path.join(dir, "summary") };
  for (const f of Object.values(logs)) fs.writeFileSync(f, "");
  const r = spawnSync("bash", ["-c", `${stub}\n${script}`], { encoding: "utf8", cwd: dir,
    env: cleanEnv({ ...logs, GITHUB_REPOSITORY: "o/r", GITHUB_REPOSITORY_OWNER: "o", GITHUB_RUN_ID: "1", DEPLOY_BRANCH: LAND.env.DEPLOY_BRANCH,
      RETRY_MAX: String(LAND.env.RETRY_MAX), RATE_RESERVE: String(RESERVE), LEFT: String(left), GH_TOKEN: "job-token", CONFIRM_S: "0", ...env }) });
  const calls = fs.readFileSync(logs.GH_LOG, "utf8").split("\n").filter(Boolean);
  const out = fs.readFileSync(logs.GITHUB_OUTPUT, "utf8");
  fs.rmSync(dir, { recursive: true, force: true });
  return { ...r, calls, out };
}
const rest = (r) => r.calls.filter((c) => !c.includes(" rate_limit"));

test("rate reserve: 300 calls, one workflow-level number", () => {
  assert.equal(RESERVE, 300);
});

test("rate reserve: retry skips the per-PR re-gate dispatches below the reserve, and keeps the train kick", () => {
  const step = LAND.jobs.retry.steps.find((s) => s.name === "Dispatch a fresh gate for each requested retry");
  assert.equal(step.env.RESERVE_TOKEN, "${{ github.token }}", "the reserve is GITHUB_TOKEN's, whatever token dispatches");
  const env = { RESERVE_TOKEN: "reserve-token", ATTEMPT: "0", POST_RETRY: JSON.stringify([{ number: 7, head: "b".repeat(40) }]), ARM_RETRY: "", KICK: "true", RED: "" };
  const kicks = (r) => r.calls.filter((c) => c.includes("/dispatches") && c.includes("inputs[stale]=true"));
  const regates = (r) => r.calls.filter((c) => c.includes("/dispatches") && c.includes("inputs[pr]=7"));

  const low = run(step.run, RESERVE - 1, env);
  assert.equal(low.status, 0, low.stderr);
  assert.deepEqual(reserveNotices(low), [`${NOTICE}re-gate dispatches skipped, the next train or sweep re-gates`]);
  assert.equal(kicks(low).length, 1, "the train build kick keeps the reserve");
  assert.equal(regates(low).length, 0);
  assert.ok(!low.calls.some((c) => c.includes("graphql")), "no land-queue read either");
  assert.ok(low.calls.some((c) => c.startsWith("token=reserve-token gh api rate_limit")), low.calls.join("\n"));

  for (const left of [RESERVE, "fail"]) {
    const ok = run(step.run, left, env);
    assert.equal(ok.status, 0, ok.stderr);
    assert.deepEqual(reserveNotices(ok), [], `${left}: dispatches as before`);
    assert.equal(regates(ok).length, 1, `${left}: ${ok.calls.join("\n")}`);
  }
});

test("rate reserve: the stale sweep waits for the next cron below the reserve", () => {
  const steps = LAND.jobs.sweep.steps;
  const rate = steps.find((s) => s.id === "rate");
  const sweep = steps.find((s) => s.name === "Re-gate the land PRs whose gate is older than their last green CI");
  for (const step of [rate, sweep]) {
    assert.equal(step.env.RESERVE_TOKEN, "${{ github.token }}", `${step.name}: the reserve is GITHUB_TOKEN's`);
    const env = { RESERVE_TOKEN: "reserve-token", SWEEP_GAP_MIN: "20", RUN_ID: "1" };
    const low = run(step.run, RESERVE - 1, env);
    assert.equal(low.status, 0, low.stderr);
    assert.deepEqual(reserveNotices(low), [`${NOTICE}stale sweep skipped until the next cron`], step.name);
    assert.deepEqual(rest(low), [], `${step.name}: no history or PR reads`);
    assert.equal(low.out, step === rate ? "skip=true\n" : "", step.name);
    for (const left of [RESERVE, "fail"]) {
      const ok = run(step.run, left, env);
      assert.deepEqual(reserveNotices(ok), [], `${step.name} ${left}: sweeps`);
      assert.notDeepEqual(rest(ok), [], `${step.name} ${left}: reads on`);
    }
  }
});

test("rate reserve: the train screen's settle poll is skipped below the reserve (it screens at once)", () => {
  const settle = LAND.jobs["train-screen"].steps.find((s) => s.id === "settle");
  assert.equal(settle.env.GH_TOKEN, "${{ github.token }}");
  const low = run(settle.run, RESERVE - 1, { RUN_ID: "1" });
  assert.equal(low.status, 0, low.stderr);
  assert.deepEqual(reserveNotices(low), [`${NOTICE}settle poll skipped, screening at once`]);
  assert.deepEqual(rest(low), [], "no run or jobs read");
  for (const left of [RESERVE, "fail"]) {
    const ok = run(settle.run, left, { RUN_ID: "1" });
    assert.equal(ok.status, 0, ok.stderr);
    assert.deepEqual(reserveNotices(ok), []);
    assert.ok(rest(ok).some((c) => c.includes("actions/workflows/land.yml/runs")), `${left}: polls as before`);
  }
});
