// ci-cancel-on-close — .github/workflows/ci-cancel-on-close.yml, run as bash against a stubbed `gh`:
//  - cancel-stragglers cancels only runs eligible for this close event, from ONE listing (#9382 row 10:
//    a close with no live CI makes <= 2 API calls, not a PR read plus five paginated listings);
//  - cancel-empty cancels old empty queued attempts, rechecks after a 409, fails loud with ::error::
//    when cancel and force-cancel both answer 409 (#9382 row 3), and stops retrying a run after 24 h,
//    listing it in the step summary instead.
// No network or browser.
//
// Run: node --test tests/unit/ci-cancel-on-close.test.mjs
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parse } from "yaml";
import assert from "node:assert/strict";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const wf = parse(fs.readFileSync(new URL("../../.github/workflows/ci-cancel-on-close.yml", import.meta.url), "utf8"));
const script = (job) => wf.jobs[job].steps[0].run;

/** Run a job's shell after `mock`; fd 3 is stdout so a stub can log its calls there. */
function bash(job, mock, env) {
  const r = spawnSync("bash", ["-c", `${mock}\nexec 3>&1\n${script(job)}`], {
    encoding: "utf8", env: { ...cleanEnv(), REPO: "owner/repo", ...env },
  });
  return { status: r.status, out: r.stdout, err: r.stderr, lines: r.stdout.split("\n") };
}

const annotations = (r) => r.lines.filter(l => l.startsWith("::error::") || l.startsWith("::warning::"));

const run = (o = {}) => ({ id: 1, status: "queued", conclusion: null, event: "pull_request", head_sha: "aaaa1111",
  run_attempt: 1, pull_requests: [{ number: 7 }], ...o });

// ---- cancel-stragglers ----

const straggler = (state, closed_at, runs, close, { competitors = [[]], reopen = false, advance = false } = {}) => bash("cancel-stragglers", `
    gh() {
      echo "CALL $*" >&3
      case "$*" in
        "api repos/owner/repo/pulls/7")
          if [[ "$REOPEN" == 1 ]] && ! read -r -u 4 first; then echo '{"state":"open"}'; else echo "$LIVE"; fi ;;
        "api --paginate --slurp -X GET repos/owner/repo/pulls -f state=open -f head=owner:topic -f per_page=100")
          [[ -n "$COMPETITORS" ]] && echo "$COMPETITORS" ;;
        "api repos/owner/repo/actions/runs/"*[0-9])
          jq --argjson id "\${2##*/}" --arg advance "$ADVANCE" '
            .workflow_runs[] | select(.id == $id)
            | if $advance == "1" then .run_attempt += 1 else . end
          ' <<<"$RUNS" ;;
        "api -X GET repos/owner/repo/actions/runs -f branch=topic -f event=pull_request -f per_page=100") echo "$RUNS" ;;
        "api -X POST repos/owner/repo/actions/runs/"*"/cancel") echo "$*" >&3 ;;
        *) return 1 ;;
      esac
    }
    exec 4<<<"first"`, { BRANCH: "topic", HEAD_REPO: "owner/repo", HEAD_SHA: "aaaa1111", PR: "7", CLOSED_AT: close,
  LIVE: JSON.stringify({ state, closed_at }), RUNS: JSON.stringify({ workflow_runs: runs }),
  COMPETITORS: competitors == null ? "" : JSON.stringify(competitors), REOPEN: reopen ? "1" : "0", ADVANCE: advance ? "1" : "0" });

test("replaying a close leaves reopened CI alone and a current close cleans up older runs", () => {
  assert.deepEqual(wf.on.pull_request_target.types, ["closed"]);
  const job = wf.jobs["cancel-stragglers"];
  assert.equal(wf.concurrency, undefined, "admitting a replay must not evict CI");
  assert.equal(job.concurrency, undefined);
  const before = "2026-11-21T11:59:59Z", close = "2026-11-21T12:00:00Z", after = "2026-11-21T12:00:01Z";
  const old = run({ created_at: before, head_repository: { full_name: "owner/repo" } });
  const runs = [
    old, { ...old, id: 2, created_at: after }, { ...old, id: 3, created_at: close },
    { ...old, id: 4, pull_requests: [{ number: 8 }] },
    { ...old, id: 5, run_attempt: 2, run_started_at: after },
    { ...old, id: 6, head_repository: { full_name: "other/repo" } },
    { ...old, id: 7, pull_requests: [] }, { ...old, id: 8, pull_requests: [], head_sha: "another" },
    { ...old, id: 9, status: "completed", conclusion: "success" },
    { ...old, id: 10, status: "in_progress" }, { ...old, id: 11, status: "waiting" },
  ];
  const cancelled = (state, closed_at) => {
    const r = straggler(state, closed_at, runs, close);
    assert.equal(r.status, 0, r.err);
    return r.lines.filter(line => line.startsWith("api -X POST")).map(line => Number(line.split("/").at(-2)));
  };
  assert.deepEqual(cancelled("open", null), []);
  assert.deepEqual(cancelled("closed", after), []);
  assert.deepEqual(cancelled("closed", close), [1, 7, 10, 11]);
});

test("an unlinked run stays live if another destination may own it or the inventory is unreadable", () => {
  const close = "2026-11-21T12:00:00Z";
  const linked = run({ created_at: "2026-11-21T11:59:59Z", head_repository: { full_name: "owner/repo" } });
  const unlinked = { ...linked, id: 2, pull_requests: [] };
  const other = { number: 8, base: { ref: "another-base" }, head: { repo: { full_name: "owner/repo" }, ref: "topic", sha: "aaaa1111" } };
  const cancel = (options) => {
    const r = straggler("closed", close, [unlinked, linked], close, options);
    assert.equal(r.status, 0, r.err);
    return r.lines.filter((line) => line.startsWith("api -X POST"));
  };
  for (const competitors of [[[], [other]], null, [[], [{}]]]) {
    assert.deepEqual(cancel({ competitors }), ["api -X POST repos/owner/repo/actions/runs/1/cancel"]);
  }
  assert.deepEqual(cancel({ competitors: [[{ ...other, head: { ...other.head, sha: "different" } }]] }),
    ["api -X POST repos/owner/repo/actions/runs/2/cancel", "api -X POST repos/owner/repo/actions/runs/1/cancel"]);
  assert.deepEqual(cancel({ reopen: true }), []);
  assert.deepEqual(cancel({ advance: true }), []);
});

test("a close on a PR with no live CI makes at most 2 API calls (#9382 row 10)", () => {
  const close = "2026-11-21T12:00:00Z";
  const done = run({ status: "completed", conclusion: "success", created_at: "2026-11-21T11:00:00Z",
    head_repository: { full_name: "owner/repo" } });
  const r = straggler("closed", close, [done, { ...done, id: 2 }], close);
  assert.equal(r.status, 0, r.err);
  const calls = r.lines.filter(line => line.startsWith("CALL "));
  assert.deepEqual(calls, ["CALL api repos/owner/repo/pulls/7",
    "CALL api -X GET repos/owner/repo/actions/runs -f branch=topic -f event=pull_request -f per_page=100"]);
});

// ---- cancel-empty ----

const CUTOFF = "2026-11-21T10:00:00Z", GIVEUP = "2026-11-20T12:00:00Z";
const DATE = `date() { case "$*" in *"24 hours ago"*) echo "${GIVEUP}" ;; *) echo "${CUTOFF}" ;; esac; }`;

test("scheduled cleanup cancels only old empty queued attempts and rechecks after a 409", () => {
  const job = wf.jobs["cancel-empty"];
  assert.equal(job.if, "github.event_name == 'schedule'");
  assert.deepEqual(job.permissions, { actions: "write" });
  const r = bash("cancel-empty", `${DATE}
    gh() {
      case "$*" in
        *"status=queued -f created=<${CUTOFF} "*)
          echo '{"workflow_runs":[{"id":1,"run_attempt":1},{"id":2,"run_attempt":1},{"id":3,"run_attempt":1},{"id":4,"run_attempt":1},{"id":5,"run_attempt":1},{"id":6,"run_attempt":1},{"id":7,"run_attempt":1}]}' ;;
        "api repos/owner/repo/actions/runs/3")
          echo '{"status":"queued","run_attempt":2,"run_started_at":"2026-11-21T09:00:00Z"}' ;;
        "api repos/owner/repo/actions/runs/5")
          echo '{"status":"queued","run_attempt":1,"run_started_at":"2026-11-21T11:00:00Z"}' ;;
        "api repos/owner/repo/actions/runs/6")
          echo '{"status":"completed","run_attempt":1,"run_started_at":"2026-11-21T09:00:00Z"}' ;;
        "api repos/owner/repo/actions/runs/"[1247])
          echo '{"status":"queued","run_attempt":1,"run_started_at":"2026-11-21T09:00:00Z"}' ;;
        "api repos/owner/repo/actions/runs/2/attempts/1/jobs?per_page=1")
          echo '{"total_count":1}' ;;
        "api repos/owner/repo/actions/runs/4/attempts/1/jobs?per_page=1")
          if read -r -t 1 -u 4 appeared; then echo '{"total_count":0}'; else echo '{"total_count":1}'; fi ;;
        "api repos/owner/repo/actions/runs/"[17]"/attempts/1/jobs?per_page=1")
          echo '{"total_count":0}' ;;
        "api --include -X POST repos/owner/repo/actions/runs/"[14]"/cancel")
          echo "$*" >&3
          echo "HTTP/2.0 409 Conflict"
          return 1 ;;
        "api --include -X POST repos/owner/repo/actions/runs/7/cancel")
          echo "$*" >&3 ;;
        "api --include -X POST repos/owner/repo/actions/runs/"*"/force-cancel")
          echo "$*" >&3 ;;
        *) return 1 ;;
      esac
    }
    exec 4<<<"first recheck"`, {});
  assert.equal(r.status, 0, r.err + r.out);
  assert.deepEqual(r.lines.filter((line) => line.startsWith("api ")), [
    "api --include -X POST repos/owner/repo/actions/runs/1/cancel",
    "api --include -X POST repos/owner/repo/actions/runs/1/force-cancel",
    "api --include -X POST repos/owner/repo/actions/runs/4/cancel",
    "api --include -X POST repos/owner/repo/actions/runs/7/cancel",
  ]);
  assert.deepEqual(annotations(r), ["::warning::GitHub did not accept cancel for run 4"]);
});

const ghost = (listing, summary) => bash("cancel-empty", `${DATE}
    gh() {
      echo "CALL $*" >&3
      case "$*" in
        *"status=queued -f created=<${CUTOFF} "*) echo '${JSON.stringify({ workflow_runs: listing })}' ;;
        "api repos/owner/repo/actions/runs/"*"/attempts/1/jobs?per_page=1") echo '{"total_count":0}' ;;
        "api repos/owner/repo/actions/runs/"*[0-9])
          echo '{"status":"queued","run_attempt":1,"created_at":"2026-11-21T08:00:00Z"}' ;;
        "api --include -X POST repos/owner/repo/actions/runs/"*"cancel") # cancel and force-cancel
          echo "HTTP/2.0 409 Conflict"; echo; echo '{"message":"Cannot cancel a workflow run that has not been queued yet."}'
          return 1 ;;
        *) return 1 ;;
      esac
    }`, { GITHUB_STEP_SUMMARY: summary });

test("cancel and force-cancel both 409: ::error:: names the run and the job fails (#9382 row 3)", () => {
  const summary = path.join(mkTmpDir("cancel-empty-"), "summary.md");
  {
    const r = ghost([{ id: 47587260652, run_attempt: 1, created_at: "2026-11-21T08:00:00Z" }], summary);
    assert.equal(r.status, 1, "a refused ghost cancel must fail the job, not end green");
    assert.deepEqual(annotations(r), ["::error::GitHub refused cancel and force-cancel (409) for run 47587260652"]);
    const posts = r.lines.filter(l => l.startsWith("CALL api --include -X POST"));
    assert.deepEqual(posts.map(l => l.split("/").at(-1)), ["cancel", "force-cancel"]);
    assert.equal(fs.existsSync(summary), false, "a run under 24 h is retried, not listed");
  }
});

test("a queued run older than 24 h is no longer retried and is listed in the step summary", () => {
  const summary = path.join(mkTmpDir("cancel-empty-"), "summary.md");
  {
    const r = ghost([{ id: 47000000001, run_attempt: 1, created_at: "2026-11-19T08:00:00Z" },
      { id: 47000000002, run_attempt: 1, created_at: "2026-11-20T11:59:59Z" }], summary);
    assert.equal(r.status, 0, r.err + r.out);
    const calls = r.lines.filter(l => l.startsWith("CALL "));
    assert.equal(calls.length, 1, `only the listing: ${calls.join(" | ")}`);
    assert.deepEqual(annotations(r),
      ["::warning::2 queued run(s) older than 24 h are no longer retried: 47000000001 47000000002"]);
    const listed = fs.readFileSync(summary, "utf8").split("\n").filter(l => l.startsWith("- "));
    assert.deepEqual(listed, ["- 47000000001", "- 47000000002"]);
  }
});
