import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { api, DEPLOY, quotaWaiter, REPO } from "../../tools/ci/github-api.mjs";
import { relay } from "../../tools/ci/pr-ci-relay.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);
const NOW = Date.parse("2026-12-02T00:00:00Z");
const inbox = "issues/7854/comments";
const marker = "<!-- pr-ci-relay:20:1 -->";
const repo = { full_name: REPO };
const run = {
  id: 20, run_attempt: 1, name: "CI", path: ".github/workflows/ci.yml", event: "pull_request", repository: repo,
  head_sha: HEAD, head_branch: "cursor/example", head_repository: repo, pull_requests: [{ number: 42 }],
  status: "completed", conclusion: "failure", updated_at: "2026-12-01T23:55:00Z",
};
const body = (owner = "codex:thread", until = "2026-12-02T03:30:00Z", head = HEAD) =>
  `\`\`\`handoff\r\nhead: ${head}\r\nowner: ${owner} until ${until}\r\nnext: repair\r\n\`\`\``;
const pull = {
  number: 42, state: "open", draft: true, base: { ref: DEPLOY, repo }, head: { sha: HEAD, ref: run.head_branch, repo },
  body: body(), labels: [],
};
const botComment = (text) => ({ body: text, user: { login: "github-actions[bot]" } });

test("only eligible jobs share the issue writer's concurrency group", () => {
  const workflow = parse(readFileSync(new URL("../../.github/workflows/pr-ci-relay.yml", import.meta.url), "utf8"));
  assert.equal(workflow.concurrency, undefined);
  const job = workflow.jobs.relay;
  assert.match(job.if, /workflow_run\.event == 'pull_request'/);
  assert.match(job.if, /\["failure","cancelled"\]/);
  assert.deepEqual(job.concurrency, { group: "pr-ci-relay", "cancel-in-progress": false });
  // #9633: one sweep an hour, off Land's :07/:37 cron, and it yields the last 150 calls of the shared budget.
  assert.deepEqual(workflow.on.schedule, [{ cron: "29 * * * *" }]);
  const sweep = job.steps.find((step) => step.name === "Recover missed notices");
  const dir = mkTmpDir("relay-reserve-");
  try {
    const ran = (left) => {
      writeFileSync(join(dir, "gh"), `#!/bin/sh\necho ${left}\n`, { mode: 0o755 });
      writeFileSync(join(dir, "node"), "#!/bin/sh\necho SWEPT\n", { mode: 0o755 });
      return execFileSync("bash", ["-eo", "pipefail", "-c", sweep.run], { env: { PATH: `${dir}:/usr/bin:/bin` } }).toString().includes("SWEPT");
    };
    assert.equal(ran(149), false, "under the 150-call reserve the sweep waits for the next hour");
    assert.equal(ran(150), true, "at the reserve it sweeps");
    assert.equal(ran("unknown"), true, "an unreadable budget fails open");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

function fixture({ event = run, pr = pull, refresh, comments = [], history = [], related = [], events = { 20: event },
  onHistoryRead = () => {}, onInboxRead = () => {} } = {}) {
  const posted = [];
  let pullReads = 0;
  const get = (path, options) => {
    if (options?.method === "POST") {
      assert.equal(path, inbox);
      assert.deepEqual(options.retries, []);
      posted.push(options.body.body);
      comments.push(botComment(options.body.body));
      return { id: 999 };
    }
    if (/^actions\/runs\/\d+$/.test(path)) return events[path.split("/").at(-1)];
    if (path.startsWith("actions/workflows/ci.yml/runs?")) {
      assert.match(path, new RegExp(`head_sha=${HEAD}&event=pull_request&per_page=30`));
      return { workflow_runs: related };
    }
    if (path === "pulls/42") { pullReads++; return (pullReads > 1 && refresh) || pr; }
    if (path.startsWith("pulls?")) return [pr];
    if (path.startsWith(`${inbox}?`)) {
      onInboxRead();
      const page = Number(new URLSearchParams(path.split("?")[1]).get("page"));
      return comments.slice((page - 1) * 100, page * 100);
    }
    if (path === "issues/42/comments?per_page=100&page=1") {
      onHistoryRead();
      return history;
    }
    throw new Error(`Unhandled fixture read ${path}`);
  };
  const check = (args) => relay({ runId: 20, attempt: 1, get, clock: () => NOW, ...args });
  return { check, posted };
}

test("exact leased PR failure previews then posts one attributed receipt across pagination and replay", () => {
  // An outside comment with the marker is insufficient to suppress a real receipt.
  const comments = Array.from({ length: 100 }, () => ({ body: marker, user: { login: "someone" } }));
  const { check, posted } = fixture({ comments });
  const [preview] = check();
  assert.equal(preview.action, "would-post");
  assert.match(preview.body, /^GitHub Actions → Codex: PR CI relay for #42/m);
  assert.match(preview.body, new RegExp(HEAD));
  assert.match(preview.body, /\*\*failure\*\* \(attempt 1\)/);
  assert.match(preview.body, /https:\/\/github\.com\/brycejmurrin\/f1-game\/actions\/runs\/20/);
  assert.equal(posted.length, 0);
  assert.equal(check({ apply: true })[0].comment, 999);
  assert.equal(check({ apply: true })[0].reason, "receipt already posted");
  assert.deepEqual(posted, [preview.body]);
});

test("refuses moved heads, closed or held PRs, expired or wrong leases, and unleased adoptions", () => {
  const unsuitable = [
    { pr: { ...pull, head: { ...pull.head, sha: OLD } } },
    { pr: { ...pull, body: body(undefined, undefined, OLD) } },
    { pr: { ...pull, state: "closed" } },
    { pr: { ...pull, labels: [{ name: "hold" }] } },
    { pr: { ...pull, body: body("codex:thread", "2026-12-01T23:59:00Z") } },
    { pr: { ...pull, body: body("cloud:thread") } },
    { history: [{ body: "adopts PR #42 — codex:new-thread", created_at: run.updated_at }] },
    { history: [{ body: "releases PR #42", created_at: run.updated_at }] },
  ];
  for (const options of unsuitable) assert.equal(fixture(options).check({ apply: true })[0].action, "skip");
  const { check, posted } = fixture({ refresh: { ...pull, body: body("cursor:new-owner") } });
  assert.match(check({ apply: true })[0].reason, /lease changed before posting/);
  assert.equal(posted.length, 0);
});

test("live Cursor custody is addressed to DAD", () => {
  const { check } = fixture({ pr: { ...pull, body: body("cursor:worker") } });
  assert.match(check()[0].body, /^GitHub Actions → Grok\/DAD:/);
});

test("live Antigravity and Grok custody are addressed by name (#15967)", () => {
  for (const [owner, name] of [["antigravity:e7", "Antigravity"], ["grok:DAD", "Grok/DAD"]]) {
    const { check } = fixture({ pr: { ...pull, body: body(owner) } });
    assert.ok(check()[0].body.startsWith(`GitHub Actions → ${name}: `), owner);
  }
});

test("lease expiry during the final lookup prevents posting", () => {
  let now = NOW - 1;
  let reads = 0;
  const { check, posted } = fixture({
    pr: { ...pull, body: body("codex:thread", new Date(NOW).toISOString()) },
    onHistoryRead: () => { if (++reads === 2) now = NOW + 1; },
  });
  assert.match(check({ apply: true, clock: () => now })[0].reason, /lease changed before posting/);
  assert.equal(posted.length, 0);
});

test("ignores ambiguous events, attempts that moved, successful runs and designed cancellations", () => {
  for (const event of [
    { ...run, pull_requests: [] }, { ...run, pull_requests: [{ number: 42 }, { number: 43 }] },
    { ...run, run_attempt: 2 }, { ...run, conclusion: "success" }, { ...run, event: "push" },
  ]) assert.equal(fixture({ event }).check()[0].action, "skip");
  const event = { ...run, conclusion: "cancelled" };
  const related = [{ ...run, id: 21, status: "queued", conclusion: null }];
  assert.match(fixture({ event, related }).check()[0].reason, /superseded/);
  assert.equal(fixture({ event, related: [{ ...related[0], pull_requests: [{ number: 43 }] }] }).check()[0].action, "would-post");
});

test("catch-up filters by current head and recent completion time", () => {
  const related = [
    { ...run, id: 19, updated_at: "2026-12-01T20:59:59Z" },
    run,
    { ...run, id: 21, head_sha: OLD },
    { ...run, id: 22, updated_at: "2026-12-02T00:00:01Z" },
    { ...run, id: 23, conclusion: "success" },
  ];
  const { check, posted } = fixture({ related });
  assert.deepEqual(check({ sweep: true }).map(({ action, run }) => [action, run]), [["would-post", 20]]);
  assert.equal(posted.length, 0);
});

test("the relay recovers a missed notice after a skipped hourly sweep and a delayed start", () => {
  const event = { ...run, updated_at: "2026-12-02T01:29:10Z" };
  const clock = () => Date.parse("2026-12-02T03:30:00Z");
  const livePull = { ...pull, body: body("codex:thread", "2026-12-02T04:00:00Z") };
  const sweep = (pr) => fixture({ event, pr, related: [event] }).check({ sweep: true, clock });
  assert.equal(sweep(livePull)[0].action, "would-post");
  assert.deepEqual(sweep({ ...livePull, head: { ...livePull.head, sha: OLD } }), []);
  assert.deepEqual(sweep({ ...livePull, body: body("codex:thread", "2026-12-02T03:29:59Z") }), []);
});

function scriptedTransport(responses) {
  const calls = [], waits = [];
  const sleep = (ms) => waits.push(ms);
  const quotaWait = quotaWaiter({ budgetMs: 60_000, now: () => NOW, sleep });
  const run = (_cmd, args) => {
    const response = responses[calls.length];
    assert.ok(response, "unexpected HTTP request");
    const [path, status, json, method = "GET"] = response;
    calls.push(path);
    assert.equal(args.at(-1), `https://api.github.com/repos/${REPO}/${path}`);
    assert.equal(args.includes("-X") ? args[args.indexOf("-X") + 1] : "GET", method);
    return { status: 0, stdout: `${JSON.stringify(json)}\n${status}    ` };
  };
  const transport = {
    quotaWait,
    request: (path, opts) => api(path, { ...opts, run, sleepSync: sleep, token: "fixture" }),
  };
  return { transport, calls, waits };
}

test("relay GETs wait a minute for a headerless 429 and share the bounded wait budget", () => {
  const path = "actions/runs/20";
  const limited = { message: "secondary rate limit" };
  const { transport, calls, waits } = scriptedTransport([
    [path, 429, limited], [path, 200, run], ["pulls/42", 429, limited],
  ]);
  assert.throws(() => relay({ runId: 20, attempt: 1, transport }), /pulls\/42: HTTP 429/);
  assert.deepEqual(calls, [path, path, "pulls/42"]);
  assert.deepEqual(waits, [60_000]);
});

test("relay GETs preserve permission errors and ordinary transient retries", () => {
  const path = "actions/runs/20";
  const forbidden = scriptedTransport([[path, 403, { message: "Resource not accessible by integration" }]]);
  assert.throws(() => relay({ runId: 20, transport: forbidden.transport }), /HTTP 403/);
  assert.deepEqual(forbidden.calls, [path]);
  assert.deepEqual(forbidden.waits, []);

  const transient = scriptedTransport([[path, 502, {}], [path, 200, { ...run, conclusion: "success" }]]);
  assert.equal(relay({ runId: 20, transport: transient.transport })[0].action, "skip");
  assert.deepEqual(transient.calls, [path, path]);
  assert.deepEqual(transient.waits, [1000]);
});

test("the quota waiter never retries an ambiguous relay POST", () => {
  const path = "actions/runs/20", history = "issues/42/comments?per_page=100&page=1";
  const { transport, calls, waits } = scriptedTransport([
    [path, 200, run], ["pulls/42", 200, pull], [history, 200, []],
    [`${inbox}?per_page=100&page=1`, 200, []],
    [path, 200, run], [history, 200, []], ["pulls/42", 200, pull],
    [inbox, 429, { message: "secondary rate limit" }, "POST"],
  ]);
  assert.throws(() => relay({ runId: 20, apply: true, clock: () => NOW, transport }), /HTTP 429/);
  assert.equal(calls.filter((call) => call === inbox).length, 1);
  assert.deepEqual(waits, []);
});

test("a sweep reads the receipt inbox once per relay() call, however many candidates", () => {
  const related = [run, { ...run, id: 24 }, { ...run, id: 25 }];
  const events = Object.fromEntries(related.map((r) => [r.id, r]));
  let inboxReads = 0;
  const { check, posted } = fixture({ related, events, onInboxRead: () => inboxReads++ });
  assert.deepEqual(check({ sweep: true }).map(({ action, run }) => [action, run]),
    [["would-post", 20], ["would-post", 24], ["would-post", 25]]);
  assert.equal(inboxReads, 1);
  inboxReads = 0;
  assert.deepEqual(check({ sweep: true, apply: true }).map(({ action }) => action), ["posted", "posted", "posted"]);
  assert.equal(inboxReads, 1);
  assert.equal(posted.length, 3);
  inboxReads = 0;
  assert.deepEqual(check({ sweep: true, apply: true }).map(({ reason }) => reason), Array(3).fill("receipt already posted"));
  assert.equal(inboxReads, 1);
});
