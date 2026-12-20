// codex-launch.mjs (#12915, D-083): stub `gh` and `codex` binaries record every call; nothing reaches GitHub or Codex.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import path from "node:path";
import { main, launchRefusal, taskIdOf, taskUrlOf, admitFromBoard, branchFor, parseJson, claimBody, receiptBody, releaseBody, defaultBrief, calls as CALLS, shellLine, spawnRun } from "../../tools/ci/codex-launch.mjs";

const URL = "https://chatgpt.com/codex/tasks/task_e_abc123";
// The stub gh answers by path and method; the stub codex prints $STUB_CODEX_OUT or fails with $STUB_CODEX_EXIT.
const GH_STUB = `#!/usr/bin/env node
const fs = require("node:fs");
const a = process.argv.slice(2);
fs.appendFileSync(process.env.STUB_LOG, JSON.stringify(["gh", ...a]) + "\\n");
const fx = JSON.parse(fs.readFileSync(process.env.STUB_FIXTURE, "utf8"));
const m = a.includes("-X") ? a[a.indexOf("-X") + 1] : "GET";
const p = a.find((x) => x.startsWith("repos/"));
const out = (j) => process.stdout.write(JSON.stringify(j) + "\\n");
if (m === "GET" && /\\/issues\\/\\d+$/.test(p)) out(fx.issue);
else if (m === "GET" && /\\/comments/.test(p)) for (const c of fx.comments) out(c);
else if (m === "GET" && /\\/pulls/.test(p)) for (const x of fx.prs) out(x);
else if (m === "POST" && /\\/comments$/.test(p) && fx.claimEmpty) process.stdout.write("");
else if (m === "POST" && /\\/comments$/.test(p)) out({ id: 777, html_url: "https://github.com/x/issues/5#issuecomment-777" });
else out({});
`;
const CODEX_STUB = `#!/usr/bin/env node
const fs = require("node:fs");
fs.appendFileSync(process.env.STUB_LOG, JSON.stringify(["codex", ...process.argv.slice(2)]) + "\\n");
if (process.argv[3] === "list") { process.stdout.write(JSON.stringify({ tasks: [{ id: "task_e_abc123", url: process.env.STUB_CODEX_OUT, status: "ready", environment_id: "env_1" }] }) + "\\n"); process.exit(0); }
if (process.env.STUB_CODEX_EXIT) { process.stderr.write("error: environment not found\\n"); process.exit(Number(process.env.STUB_CODEX_EXIT)); }
process.stdout.write(process.env.STUB_CODEX_OUT + "\\n");
`;

function rig({ issue = {}, comments = [], prs = [], codexExit = "", claimEmpty = false } = {}) {
  const dir = mkTmpDir("codex-launch-");
  fs.writeFileSync(path.join(dir, "package.json"), "{\"type\": \"commonjs\"}\n"); // the repo is type:module; the extensionless stubs are CommonJS
  const gh = path.join(dir, "gh"), codex = path.join(dir, "codex");
  fs.writeFileSync(gh, GH_STUB, { mode: 0o755 });
  fs.writeFileSync(codex, CODEX_STUB, { mode: 0o755 });
  const fixture = path.join(dir, "fx.json"), log = path.join(dir, "calls.log");
  fs.writeFileSync(fixture, JSON.stringify({ issue: { number: 5, title: "Fix the thing", state: "open", labels: [{ name: "ready" }], ...issue }, comments, prs, claimEmpty }));
  fs.writeFileSync(log, "");
  const env = cleanEnv({ GH_BIN: gh, CODEX_BIN: codex, STUB_LOG: log, STUB_FIXTURE: fixture, STUB_CODEX_OUT: URL, STUB_CODEX_EXIT: codexExit });
  const lines = [];
  return {
    env,
    run: (argv, run = spawnRun) => main(argv, { env, run, log: (s) => lines.push(String(s)) }),
    calls: () => fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)),
    out: () => lines.join("\n"),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}
const R = "repos/brycejmurrin/f1-game";
const ISSUE = { number: 5, title: "Fix the thing", state: "open", labels: [{ name: "ready" }] };
const READS = [
  ["gh", "api", `${R}/issues/5`],
  ["gh", "api", "--paginate", `${R}/issues/5/comments?per_page=100`, "--jq", ".[]"],
  ["gh", "api", "--paginate", `${R}/pulls?state=open&per_page=100`, "--jq", ".[] | {number, body}"],
];
const CLAIM = [["gh", "api", "-X", "POST", `${R}/issues/5/comments`, "-f", `body=${claimBody(5)}`], ["gh", "api", "-X", "POST", `${R}/issues/5/labels`, "-f", "labels[]=claimed"]];

test("launch: claim, label, codex cloud exec, then the task URL edited into the claim", () => {
  const r = rig();
  try {
    assert.equal(r.run(["--issue", "5", "--env", "env_1", "--base", "main", "--admit", "2"]), 0, r.out());
    assert.deepEqual(r.calls(), [
      ...READS, ...CLAIM,
      ["codex", "cloud", "exec", "--env", "env_1", "--branch", "main", defaultBrief(ISSUE)],
      ["gh", "api", "-X", "PATCH", `${R}/issues/comments/777`, "-f", `body=${receiptBody(5, URL)}`],
    ]);
    assert.equal(receiptBody(5, URL).split("\n")[0], "claims #5 — codex:task_e_abc123");
    assert.equal(defaultBrief(ISSUE).split("\n")[2].split(".")[0], "Branch: codex/5-fix-the-thing");
  } finally { r.cleanup(); }
});

test("admit 0 refuses before any call", () => {
  const r = rig();
  try {
    assert.equal(r.run(["--issue", "5", "--env", "env_1", "--admit", "0"]), 1);
    assert.equal(r.out(), "codex-launch refused: admit 0 — no new PR-owning worker this checkpoint (status-board.mjs)");
    assert.deepEqual(r.calls(), []);
  } finally { r.cleanup(); }
});

test("a live claim refuses after the reads: no write, no codex call", () => {
  const r = rig({ comments: [{ body: "claims #5 — cloud:session_01ABC", html_url: "https://github.com/x#c1", created_at: "2026-12-17T00:00:00Z" }], issue: { labels: [{ name: "ready" }, { name: "claimed" }] } });
  try {
    assert.equal(r.run(["--issue", "5", "--env", "env_1", "--admit", "1"]), 1);
    assert.equal(r.out(), "codex-launch refused: #5 has a live claim by cloud:session_01ABC (https://github.com/x#c1)");
    assert.deepEqual(r.calls(), READS);
  } finally { r.cleanup(); }
});

test("a released claim and a label-only `claimed` do not refuse", () => {
  const r = rig({ comments: [{ body: "claims #5 — cloud:session_01ABC" }, { body: "releases #5 — cloud:session_01ABC" }], issue: { labels: [{ name: "ready" }, { name: "claimed" }] } });
  try { assert.equal(r.run(["--issue", "5", "--env", "env_1", "--admit", "1"]), 0, r.out()); } finally { r.cleanup(); }
});

test("a claim POST with no comment id stops before codex runs, with a StepError line", () => {
  const r = rig({ claimEmpty: true });
  try {
    assert.equal(r.run(["--issue", "5", "--env", "env_1", "--admit", "1"]), 3);
    assert.equal(r.calls().filter((c) => c[0] === "codex").length, 0);
    assert.equal(r.out().split("\n").pop(), "codex-launch: claim on #5 returned no comment id: check #5 for a stray claim");
  } finally { r.cleanup(); }
});

test("a failed codex launch posts the release and removes `claimed`", () => {
  const r = rig({ codexExit: "1" });
  try {
    assert.equal(r.run(["--issue", "5", "--env", "env_bad", "--admit", "1"]), 3);
    const why = "codex cloud exec exit 1: error: environment not found";
    assert.deepEqual(r.calls().slice(5), [
      ["codex", "cloud", "exec", "--env", "env_bad", "--branch", "claude/f1-game-project-26h3ng", defaultBrief(ISSUE)],
      ["gh", "api", "-X", "POST", `${R}/issues/5/comments`, "-f", `body=${releaseBody(5, why)}`],
      ["gh", "api", "-X", "DELETE", `${R}/issues/5/labels/claimed`],
    ]);
    assert.equal(releaseBody(5, why).split("\n")[0], "releases #5 — codex:pending");
    assert.equal(r.out().split("\n").pop(), "released #5");
  } finally { r.cleanup(); }
});

test("--dry-run prints the exact gh and codex calls and runs none", () => {
  const r = rig();
  try {
    assert.equal(r.run(["--issue", "5", "--env", "env_1", "--base", "main", "--dry-run"]), 0);
    assert.deepEqual(r.calls(), []);
    const gh = (a) => shellLine(r.env.GH_BIN, a);
    assert.equal(r.out(), [
      shellLine(process.execPath, ["tools/ci/status-board.mjs"]),
      gh(CALLS.issue(5)), gh(CALLS.comments(5)), gh(CALLS.prs()), gh(CALLS.post(5, claimBody(5))), gh(CALLS.addLabel(5)),
      `${r.env.CODEX_BIN} cloud exec --env env_1 --branch main '<default brief for #5>'`,
      gh(CALLS.edit("<claim comment id>", receiptBody(5, "<task url>"))),
      "# on a launch error instead:", gh(CALLS.post(5, releaseBody(5, "<why>"))), `${r.env.GH_BIN} api -X DELETE ${R}/issues/5/labels/claimed`,
    ].join("\n"));
  } finally { r.cleanup(); }
});

test("--status maps the issue's codex claims to codex cloud list", () => {
  const r = rig({ comments: [{ body: "claims #5 — codex:task_e_abc123" }, { body: "claims #5 — codex:pending" }] });
  try {
    assert.equal(r.run(["--status", "--issue", "5"]), 0, r.out());
    assert.deepEqual(r.out().split("\n"), [`#5 codex:task_e_abc123 ready ${URL}`, "#5 codex:pending launch not yet receipted", "= codex-launch --status #5: 2 live codex claims"]);
    assert.deepEqual(r.calls(), [["codex", "cloud", "list", "--json"], READS[1]]);
  } finally { r.cleanup(); }
});

test("launchRefusal: the launch rule rows", () => {
  const issue = { number: 9, state: "open", labels: [{ name: "ready" }] };
  const why = (o) => launchRefusal({ admit: 1, issue, ...o });
  const lab = (...l) => ({ ...issue, labels: [{ name: "ready" }, ...l.map((name) => ({ name }))] });
  assert.equal(why({}), null);
  assert.equal(why({ issue: lab("lane:codex") }), null);
  assert.equal(why({ admit: NaN }), "codex-launch refused: admit unreadable (pass --admit N, or fix status-board.mjs's `admit N` line)");
  assert.equal(why({ issue: { ...issue, labels: [] } }), "codex-launch refused: #9 is not `ready`");
  assert.equal(why({ issue: lab("blocked") }), "codex-launch refused: #9 carries `blocked` (the launch rule)");
  assert.equal(why({ issue: lab("lane:cursor") }), "codex-launch refused: #9 is reserved for lane:cursor");
  assert.equal(why({ prs: [{ number: 40, body: "Closes #9" }] }), "codex-launch refused: open PR #40 already names #9");
  assert.equal(why({ issue: { ...issue, state: "closed" } }), "codex-launch refused: #9 is closed");
});

test("pure helpers", () => {
  assert.equal(taskIdOf(URL), "task_e_abc123");
  assert.equal(taskUrlOf(`note\n${URL}\n`), URL);
  assert.equal(taskUrlOf("no url"), "");
  assert.equal(admitFromBoard("x: 3 PRs\nadmit 2 (1.1 merges/h over 6 h, 0 landing, 1 active drafts)\n"), 2);
  assert.equal(admitFromBoard(""), NaN);
  assert.equal(branchFor(12, "Hello, World! (x)"), "codex/12-hello-world-x");
  assert.deepEqual(parseJson('{"a":1}\n{"a":2}'), [{ a: 1 }, { a: 2 }]);
});

const THREAD = "6b277325-7010-83e8-a18c-bfc9e4f7f0f0";
const GATEWAY_URL = "https://chatgpt.com/local/" + THREAD;
const SAVED_ENV = "38513877-5eca-419a-81da-62ff971ca45a~asenvcfg_fixture";

function gatewayRig(t, options = {}) {
  const r = rig(options);
  t.after(r.cleanup);
  r.env.APEX_GATEWAY_HOST = "100.64.0.10";
  r.env.APEX_CODEX_CLOUD_ENV_ID = SAVED_ENV;
  return r;
}

test("default environment applies to the legacy stub even when a gateway is configured", (t) => {
  const r = gatewayRig(t);
  assert.equal(r.run(["--issue", "5", "--admit", "1"]), 0, r.out());
  assert.deepEqual(r.calls()[5].slice(0, 5), ["codex", "cloud", "exec", "--env", SAVED_ENV]);
});

test("gateway dry-run carries the base in the brief and does not pass legacy flags", (t) => {
  const r = gatewayRig(t);
  delete r.env.CODEX_BIN;
  assert.equal(r.run(["--issue", "5", "--base", "main", "--attempts", "2", "--dry-run"]), 0, r.out());
  const lines = r.out().split("\n");
  const index = lines.findIndex((line) => line.startsWith("python3 "));
  assert.equal(lines[index - 1], "# gateway: the brief carries the target base; modern Cloud exec has no --branch or --attempts");
  assert.equal(lines[index], shellLine("python3", ["tools/env/codex-cloud-gateway.py", "exec", "--env", SAVED_ENV,
    "--detach", "--json", "--prompt",
    "Target base branch: main. Verify your checkout is based on origin/main before starting work, and use main as the PR base.\n\n<default brief for #5>"]).split("\n")[0]);
  assert.deepEqual(r.calls(), []);
});

test("explicit gateway transport overrides CODEX_BIN and edits the claim with the thread URL", (t) => {
  const r = gatewayRig(t);
  let gatewayCalls = 0;
  const run = (bin, argv, env) => {
    if (bin !== "python3") return spawnRun(bin, argv, env);
    gatewayCalls += 1;
    assert.deepEqual(argv.slice(0, -1), ["tools/env/codex-cloud-gateway.py", "exec", "--env", SAVED_ENV, "--detach", "--json", "--prompt"]);
    assert.equal(argv.at(-1), "Target base branch: main. Verify your checkout is based on origin/main before starting work, and use main as the PR base.\n\n" + defaultBrief(ISSUE));
    return { status: 0, stdout: JSON.stringify({ thread_id: THREAD, url: GATEWAY_URL, status: "started" }), stderr: "" };
  };
  assert.equal(r.run(["--transport", "gateway", "--issue", "5", "--base", "main", "--admit", "1"], run), 0, r.out());
  assert.equal(gatewayCalls, 1);
  assert.deepEqual(r.calls().at(-1), ["gh", "api", "-X", "PATCH", R + "/issues/comments/777", "-f", "body=" + receiptBody(5, GATEWAY_URL)]);
  assert.equal(r.out().split("\n").at(-1), "launched #5: " + GATEWAY_URL + " (claim https://github.com/x/issues/5#issuecomment-777 now names codex:" + THREAD + ")");
});

test("gateway launch failure releases the pending claim", (t) => {
  const r = gatewayRig(t);
  delete r.env.CODEX_BIN;
  const run = (bin, argv, env) => bin === "python3"
    ? { status: 1, stdout: "", stderr: "gateway unavailable" } : spawnRun(bin, argv, env);
  assert.equal(r.run(["--issue", "5", "--admit", "1"], run), 3);
  const why = "codex-cloud-gateway exec exit 1: gateway unavailable";
  assert.deepEqual(r.calls().slice(-2), [
    ["gh", "api", "-X", "POST", R + "/issues/5/comments", "-f", "body=" + releaseBody(5, why)],
    ["gh", "api", "-X", "DELETE", R + "/issues/5/labels/claimed"],
  ]);
  assert.equal(r.out().split("\n").at(-1), "released #5");
});

test("gateway status maps a UUID claim using the normalized tasks array", (t) => {
  const r = gatewayRig(t, { comments: [{ body: "claims #5 — codex:" + THREAD }] });
  const run = (bin, argv, env) => {
    if (bin !== "python3") return spawnRun(bin, argv, env);
    assert.deepEqual(argv, ["tools/env/codex-cloud-gateway.py", "list", "--json"]);
    return { status: 0, stdout: JSON.stringify({ tasks: [{ id: THREAD, status: "active", url: GATEWAY_URL }] }), stderr: "" };
  };
  assert.equal(r.run(["--transport", "gateway", "--status", "--issue", "5"], run), 0, r.out());
  assert.deepEqual(r.out().split("\n"), [
    "#5 codex:" + THREAD + " active " + GATEWAY_URL,
    "= codex-launch --status #5: 1 live codex claim",
  ]);
});
