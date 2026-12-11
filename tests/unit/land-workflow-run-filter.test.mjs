// land-workflow-run-filter — resolve's early exit for a PR's CI completion that no PR asks to land (#10852;
// docs/notes/actions-api-burn-2026-12-09.md row 6). The GITHUB_TOKEN quota ran out 2026-12-11 05:27-06:00Z, and
// PR-CI `workflow_run` was most of resolve's runs. Runs the pick step under bash with `gh` stubbed; no network.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parse as parseYAML } from "yaml";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { ROOT } from "../helpers/root.mjs";

const LAND = parseYAML(fs.readFileSync(path.join(ROOT, ".github/workflows/land.yml"), "utf8"));
const DEPLOY = LAND.env.DEPLOY_BRANCH;
const pick = LAND.jobs.resolve.steps.find((s) => s.id === "pick");
const HEAD = "a".repeat(40);

/** A PR as `GET pulls/<n>` returns it. */
const pull = (number, o = {}) => ({
  number, state: "open", draft: false, base: { ref: DEPLOY }, created_at: "2026-12-11T05:00:00Z",
  head: { sha: HEAD, ref: o.ref || `claude/x-${number}`, repo: { full_name: "o/r" } },
  auto_merge: o.armed ? { merge_method: "merge" } : null, labels: (o.labels || []).map((name) => ({ name })),
});

/** Runs the pick step as a CI-completion `workflow_run` on PR #5 with gh stubbed: `pulls/<n>` answers PULL, every
 *  list answers [], `rate_limit` answers 4000 left. Returns the gh calls in order and the step outputs. */
function run(pr) {
  const stub = `gh() {
  echo "gh $*" >> "$GH_LOG"
  local q="" a data
  case " $* " in
    *" rate_limit "*) data='{"resources":{"core":{"remaining":4000,"used":1000}}}' ;;
    *"/pulls/"[0-9]*) data=$PULL ;;
    *"/statuses"*|*"/issues"*|*"/events"*|*"/pulls "*|*"/pulls"*) data='[]' ;;
    *) data='{}' ;;
  esac
  while [ $# -gt 0 ]; do a=$1; shift; [ "$a" = --jq ] && { q=$1; shift; }; done
  if [ -n "$q" ]; then jq -r "$q" <<<"$data"; else echo "$data"; fi
}
export -f gh`;
  fs.mkdirSync(path.join(ROOT, "artifacts"), { recursive: true });
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "land-wfrun-"));
  const logs = { GH_LOG: path.join(dir, "gh.log"), GITHUB_OUTPUT: path.join(dir, "out"), GITHUB_STEP_SUMMARY: path.join(dir, "summary") };
  for (const f of Object.values(logs)) fs.writeFileSync(f, "");
  const r = spawnSync("bash", ["-c", `${stub}\n${pick.run}`], { encoding: "utf8", cwd: dir,
    env: cleanEnv({ ...logs, GITHUB_REPOSITORY: "o/r", GITHUB_REPOSITORY_OWNER: "o", GITHUB_RUN_ID: "1", GITHUB_SERVER_URL: "https://github.com",
      DEPLOY_BRANCH: DEPLOY, RETRY_MAX: "3", EVENT: "workflow_run", RUN_NAME: "CI", RUN_CONCLUSION: "success",
      RUN_BRANCH: "claude/x-5", RUN_REPO: "o/r", RUN_SHA: HEAD, RUN_DONE: "",
      CANDIDATES: JSON.stringify([{ number: 5, base: { ref: DEPLOY } }]), PULL: JSON.stringify(pr) }) });
  const calls = fs.readFileSync(logs.GH_LOG, "utf8").split("\n").filter(Boolean);
  const out = Object.fromEntries(fs.readFileSync(logs.GITHUB_OUTPUT, "utf8").split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  fs.rmSync(dir, { recursive: true, force: true });
  return { ...r, calls, out };
}
const notices = (r) => r.stdout.split("\n").filter((l) => l.startsWith("::notice::"));

test("workflow_run filter: a PR-CI completion on a PR without `land` makes no REST read after the label check", () => {
  for (const labels of [[], ["lane:claude", "claimed"], ["hold"]]) {
    const r = run(pull(5, { labels }));
    assert.equal(r.status, 0, r.stderr);
    // The free rate_limit read (MEASURE), then the one pulls/<n> read whose labels decide; nothing after it.
    assert.deepEqual(r.calls.filter((c) => !c.includes(" rate_limit")), ["gh api repos/o/r/pulls/5"], `${labels}: ${r.calls.join("\n")}`);
    assert.deepEqual(notices(r), ["::notice::CI completion on PR(s) [#5]: none asks to land; nothing to re-gate"]);
    assert.equal(r.out.landable, "false");
    assert.equal(r.out.prs, "[]");
    assert.equal(r.out.notasked, "[]", "no post job");
    assert.equal(r.out.disarm, "[]");
    assert.equal(r.out.kick, "false");
  }
});

test("workflow_run filter: a PR that asks (land, armed, or a train head) keeps today's path", () => {
  for (const [why, pr] of [
    ["land", pull(5, { labels: ["land"] })],
    ["land + hold (post invalidates)", pull(5, { labels: ["land", "hold"] })],
    ["armed without land (disarm)", pull(5, { armed: true })],
    ["a train/ head", pull(5, { ref: "train/20261211T0500", labels: ["train"] })],
  ]) {
    const r = run(pr);
    assert.deepEqual(notices(r), [], why);
    if (pr.auto_merge) assert.deepEqual(JSON.parse(r.out.disarm), [5], `${why}: the armed PR is still disarmed`);
    else assert.ok(r.calls.filter((c) => !c.includes(" rate_limit")).length > 1, `${why}: reads past the label check\n${r.calls.join("\n")}`);
  }
});
