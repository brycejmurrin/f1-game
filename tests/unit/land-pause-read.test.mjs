// land-pause-read — the merge train's dispatch:merge-pause read (land runs 47071453494 and 47072232102, 2026-12-03
// 09:03Z/09:04Z: LAND_TOKEN's user quota was spent, the read failed "API rate limit exceeded … HTTP 403", and the summary
// said "set by the owner (or unreadable: unreadable)" while no pause was set) and the train screen's no-op skip
// (#8353 row 9). Runs the steps under bash with `gh` stubbed; no network.
import "../helpers/git-fixture-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parse as parseYAML } from "yaml";
import { readScreen } from "../../tools/ci/merge-train.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { ROOT } from "../helpers/root.mjs";

const LAND = parseYAML(fs.readFileSync(path.join(ROOT, ".github/workflows/land.yml"), "utf8"));
const DEPLOY = LAND.env.DEPLOY_BRANCH;
const PAUSE_EV = JSON.stringify([{ event: "labeled", label: { name: "dispatch:merge-pause" }, actor: { login: "o" }, performed_via_github_app: null }]);

/** Runs `script` with gh stubbed. ISSUES / EVENTS / PULLS / STACKS answer by path; FAIL_<KIND> (one message per line)
 *  fails that kind's calls in order with the message on stderr, then answers. GH_LOG records `token=<GH_TOKEN> gh …`. */
function run(script, env = {}) {
  const stub = `gh() {
  echo "token=\${GH_TOKEN:-} gh $*" >> "$GH_LOG"
  local kind q="" a args=("$@")
  case " $* " in *"/events"*) kind=EVENTS ;; *"/issues"*) kind=ISSUES ;; *"matching-refs"*) kind=STACKS ;; *"/pulls"*) kind=PULLS ;; *"/branches/"*) kind=BRANCH ;; *) kind=OTHER ;; esac
  local f="$WORK/fail-$kind" n="$WORK/n-$kind"; local i; i=$(( $(cat "$n" 2>/dev/null || echo 0) + 1 )); echo "$i" > "$n"
  if [ -s "$f" ] && [ "$(wc -l < "$f")" -ge "$i" ]; then sed -n "\${i}p" "$f" >&2; return 1; fi
  while [ $# -gt 0 ]; do a=$1; shift; [ "$a" = --jq ] && { q=$1; shift; }; done
  local data; case $kind in EVENTS) data=$EVENTS ;; ISSUES) data=$ISSUES ;; STACKS) data=$STACKS ;; PULLS) data=$PULLS ;; BRANCH) data='{"commit":{"sha":"'"$TIP"'"}}' ;; *) data='{}' ;; esac
  if [ -n "$q" ]; then jq -r "$q" <<<"$data"; else echo "$data"; fi
}
export -f gh`;
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "land-pause-"));
  const logs = { GH_LOG: path.join(dir, "gh.log"), GITHUB_OUTPUT: path.join(dir, "out"), GITHUB_STEP_SUMMARY: path.join(dir, "summary") };
  for (const f of Object.values(logs)) fs.writeFileSync(f, "");
  for (const [k, v] of Object.entries(env)) if (k.startsWith("FAIL_")) fs.writeFileSync(path.join(dir, `fail-${k.slice(5)}`), `${v}\n`);
  const r = spawnSync("bash", ["-c", `${stub}\nnode() { echo "node $*" >> "$GH_LOG"; }\nexport -f node\n${script}`], { encoding: "utf8", cwd: dir,
    env: { ...cleanEnv(), WORK: dir, GITHUB_REPOSITORY: "o/r", GITHUB_REPOSITORY_OWNER: "o", DEPLOY_BRANCH: DEPLOY, PAUSE_REREAD_S: "0",
      GITHUB_TOKEN: "job-token", LAND_TOKEN: "land-token", ISSUES: "[]", EVENTS: PAUSE_EV, PULLS: "[]", STACKS: "[]", TIP: "d".repeat(40), ...logs, ...env } });
  const calls = fs.readFileSync(logs.GH_LOG, "utf8").split("\n").filter(Boolean);
  const summary = fs.readFileSync(logs.GITHUB_STEP_SUMMARY, "utf8").split("\n").filter(Boolean);
  const out = fs.readFileSync(logs.GITHUB_OUTPUT, "utf8");
  let screen = null;
  try { screen = fs.readFileSync(path.join(dir, "screen/screen.json"), "utf8"); } catch { /* none written */ }
  fs.rmSync(dir, { recursive: true, force: true });
  return { ...r, calls, summary, out, screen };
}
fs.mkdirSync(path.join(ROOT, "artifacts"), { recursive: true });

const build = LAND.jobs.train.steps.find((s) => s.name === "merge-train --build");
const DISPATCH = JSON.stringify([{ number: 12, title: "Dispatch" }]);
const built = (r) => r.calls.filter((c) => c.startsWith("node tools/ci/merge-train.mjs --build")).length;

test("train pause read: GITHUB_TOKEN, not LAND_TOKEN's shared user quota; no pause builds", () => {
  // APP TOKEN (#9633): the apex26-ci app token when it mints, else the job token; never LAND_TOKEN.
  assert.equal(build.env.GITHUB_TOKEN, "${{ steps.app.outputs.token || github.token }}");
  assert.equal(LAND.jobs.train.permissions.issues, "read", "the job token may read the Dispatch issue and its events");
  const r = run(build.run);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(built(r), 1);
  const reads = r.calls.filter((c) => c.includes("dispatch:merge-pause"));
  assert.ok(reads.length >= 1 && reads.every((c) => c.startsWith("token=job-token ")), reads.join("\n"));
});

test("train pause read: the owner's confirmed pause stops the train with a plain line", () => {
  const r = run(build.run, { ISSUES: DISPATCH });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(built(r), 0);
  assert.deepEqual(r.summary, ["merge train skipped: dispatch:merge-pause is set by the owner"]);
});

test("train pause read: a 5xx or an empty answer is re-read once; a pass on the re-read builds", () => {
  for (const msg of ["gh: Bad Gateway (HTTP 502)", "unexpected end of JSON input", "gh: You have exceeded a secondary rate limit (HTTP 403)"]) {
    const r = run(build.run, { FAIL_ISSUES: msg });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(built(r), 1, `${msg}: re-read once, then built`);
    assert.equal(r.calls.filter((c) => c.includes("labels=dispatch:merge-pause")).length, 2);
  }
});

test("train pause read: a hard failure is not re-read and the summary names its error (fail-safe skip)", () => {
  const rl = "gh: API rate limit exceeded for user ID 37964036. (HTTP 403)";
  const r = run(build.run, { FAIL_ISSUES: rl });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(built(r), 0, "an unread pause never builds");
  assert.equal(r.calls.filter((c) => c.includes("labels=dispatch:merge-pause")).length, 1, "a spent primary quota does not recover in seconds");
  assert.deepEqual(r.summary, [`::warning::merge train skipped (fail-safe): the dispatch:merge-pause read failed — unreadable (exit 1): ${rl}`]);
  assert.ok(!r.summary.some((l) => l.includes("set by the owner")), "never claims an owner's pause it did not read");
  // Transient twice: still skipped, with the second error.
  const twice = run(build.run, { FAIL_EVENTS: "gh: Bad Gateway (HTTP 502)\ngh: Service Unavailable (HTTP 503)", ISSUES: DISPATCH });
  assert.equal(built(twice), 0);
  assert.deepEqual(twice.summary, ["::warning::merge train skipped (fail-safe): the dispatch:merge-pause read failed — unreadable (exit 1): gh: Service Unavailable (HTTP 503)"]);
});

const screenJob = LAND.jobs["train-screen"];
const noop = screenJob.steps.find((s) => s.id === "noop");
const pull = (number, o = {}) => ({ number, draft: false, head: { ref: o.ref || `claude/x-${number}` }, labels: (o.labels || ["land"]).map((name) => ({ name })) });

test("train screen (#8353 row 9): no boardable land PR and no stacked ref skips before checkout and npm ci", () => {
  const checkout = screenJob.steps.find((s) => String(s.uses || "").startsWith("actions/checkout@"));
  assert.equal(checkout.if, "steps.dedupe.outputs.skip != 'true' && steps.noop.outputs.skip != 'true'");
  const none = run(noop.run, { PULLS: JSON.stringify([pull(1, { labels: [] }), pull(2, { labels: ["land", "hold"] }), { ...pull(3), draft: true },
    pull(4, { ref: "train/20261203-0900", labels: ["land", "train"] })]) });
  assert.equal(none.status, 0, none.stderr);
  assert.equal(none.out, "skip=true\n");
  assert.deepEqual(readScreen(none.screen), { tip: "d".repeat(40), skip: "no land PR to board and no stacked train", cars: [] }, "the build reads it as idle");
});

test("train screen (#8353 row 9): a boardable car, a stacked ref or any unreadable read screens (fail open)", () => {
  for (const [why, env] of [
    ["a boardable land PR", { PULLS: JSON.stringify([pull(7)]) }],
    ["a stacked train-next ref", { STACKS: JSON.stringify([{ ref: "refs/heads/train-next/x" }]) }],
    ["unreadable pulls", { FAIL_PULLS: "gh: Bad Gateway (HTTP 502)" }],
    ["unreadable refs", { FAIL_STACKS: "gh: Bad Gateway (HTTP 502)" }],
  ]) {
    const r = run(noop.run, env);
    assert.equal(r.status, 0, `${why}: ${r.stderr}`);
    assert.equal(r.out, "", `${why}: screens`);
    assert.equal(r.screen, null, `${why}: no verdict written`);
  }
});

test("land.yml (#8353 row 9): the five full-history checkouts are blobless", () => {
  const checkouts = Object.entries(LAND.jobs).flatMap(([job, j]) => (j.steps || []).filter((s) => String(s.uses || "").startsWith("actions/checkout@")).map((s) => [job, s.with || {}]));
  const fullHistory = checkouts.filter(([job]) => job !== "post");
  // Each one twice: the checkout and its retry (#15298, tests/unit/checkout-limits.test.mjs).
  assert.deepEqual(fullHistory.map(([job]) => job), ["resolve", "land-gate", "land-prewarm", "train-screen", "train"].flatMap((job) => [job, job]));
  for (const [job, w] of fullHistory) {
    assert.equal(w["fetch-depth"], 0, job);
    assert.equal(w.filter, "blob:none", `${job}: blobless`);
    assert.equal(w["persist-credentials"], false, job);
  }
  const reader = ["post", {
    ref: "${{ github.workflow_sha }}", path: ".land-ci", "sparse-checkout": "tools/ci/lib/land-ci-evidence.mjs",
    "sparse-checkout-cone-mode": false, "persist-credentials": false,
  }];
  assert.deepEqual(checkouts.filter(([job]) => job === "post"), [reader, reader]);
});
