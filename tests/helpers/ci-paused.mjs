// The jobs of a ci.yml attempt that ci-freeze only paused (#15689, #15704), shared by the tests of every reader of a
// re-run. The job list of run 52723814931 attempt 1 (PR #15675, head 14a0b723, started under `dispatch:ci-pause`):
// 25 jobs: ci-freeze succeeded with its paused step, CI failed only at "Not paused by ci-freeze", 23 skipped.
const PAUSED_SKIPPED = ["Golden menus on a runner (nightly)", "Parts option-resolution census", "Workflow and shader lints", "Structural guards (tooling D)", "Plan node unit slices", "Structural guards (tooling B)", "Structural guards (tooling C)", "Select specs for this change", "Structural guards (tooling A)", "Renderer specs on a real GPU (macos-latest, Metal)", "Staged build boots (minified _site, as Pages ships it)", "Pure-node unit suites (${{ matrix.slice }})", "Driving model (characterization traces)", "Changed circuits against their limits (draft)", "Selected specs (verdict)", "Smoke (page boots, __apex responds)", "Real WebRTC handshake (rtc:e2e)", "Emulated VR (IWER / xr-emulated)", "Per-circuit geometry sweeps", "VM twins on the train (dropped browser twins)", "Structural guards", "Per-circuit geometry sweeps (${{ matrix.shard }}of4)", "Selected specs (change-aware gate)"];
/** → { freeze, ci, skipped }: the two jobs that ran, and the 23 the pause skipped. */
export const pausedJobs = () => {
  const st = (name, conclusion) => ({ name, status: "completed", conclusion });
  const co = "Run actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1";
  const freeze = { id: 163175956442, name: "ci-freeze", conclusion: "success", run_attempt: 1, steps: [st("Set up job", "success"), st(co, "success"), st("Retry the checkout", "skipped"), st("Decide (run, paused-tip-red or paused-switch)", "success"), st("Paused: CI held (resumes automatically)", "success"), st(`Post ${co}`, "success"), st("Complete job", "success")] };
  const ci = { id: 163176119790, name: "CI", conclusion: "failure", run_attempt: 1, steps: [st("Set up job", "success"), st(co, "success"), st("Retry the checkout", "skipped"), st("Not paused by ci-freeze", "failure"), st("Aggregate job results", "skipped"), st(`Post ${co}`, "success"), st("Complete job", "success")] };
  return { freeze, ci, skipped: PAUSED_SKIPPED.map((name, i) => ({ id: 163176118000 + i, name, conclusion: "skipped", run_attempt: 1, steps: [] })) };
};

/** The whole attempt as one jobs API list; `aggregator` is the ci-verdict check name (the draft tier has its own). */
export const pausedList = (aggregator = "CI") => {
  const { freeze, ci, skipped } = pausedJobs();
  return [freeze, { ...ci, name: aggregator }, ...skipped];
};
