// codex-launch.mjs (#12915, D-083): stub `gh` and `codex` binaries record every call; nothing reaches GitHub or Codex.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import path from "node:path";
import { main, launchRefusal, pendingOwner, failedWhy, receiptedWhy, unknownLine, lateLine, neverStarted, GATEWAY_PRESTART, taskIdOf, taskUrlOf, admitFromBoard, branchFor, parseJson, claimBody, receiptBody, releaseBody, defaultBrief, calls as CALLS, shellLine, spawnRun } from "../../tools/ci/codex-launch.mjs";

const URL = "https://chatgpt.com/codex/tasks/task_e_abc123";
const UID = "0b9f5a3e-6c1d-4f7a-9e55-0123456789ab", OTHER = "ffffffff-6c1d-4f7a-9e55-0123456789ab";
// The stub gh answers by path and method, and keeps posted comments in the fixture so a re-read sees them; the stub codex prints $STUB_CODEX_OUT or fails with $STUB_CODEX_EXIT.
const GH_STUB = `#!/usr/bin/env node
const fs = require("node:fs");
const a = process.argv.slice(2);
fs.appendFileSync(process.env.STUB_LOG, JSON.stringify(["gh", ...a]) + "\\n");
const fx = JSON.parse(fs.readFileSync(process.env.STUB_FIXTURE, "utf8"));
const m = a.includes("-X") ? a[a.indexOf("-X") + 1] : "GET";
const p = a.find((x) => x.startsWith("repos/"));
const out = (j) => process.stdout.write(JSON.stringify(j) + "\\n");
if (m === "GET" && /\\/issues\\/\\d+$/.test(p)) out(fx.issue);
else if (m === "GET" && /\\/comments/.test(p)) {
  const mine = fx.comments.some((c) => c.body.includes("0b9f5a3e"));
  if (mine && fx.rereadFails) { process.stderr.write("HTTP 502\\n"); process.exit(1); }
  for (const c of [...fx.comments, ...(mine && fx.late || [])]) out(c);
}
else if (m === "GET" && /\\/pulls/.test(p)) for (const x of fx.prs) out(x);
else if (m === "POST" && /\\/comments$/.test(p)) {
  const body = a[a.indexOf("-f") + 1].slice("body=".length), is = (k) => fx[k] && body.startsWith(fx[k]);
  const lost = is("postLost"); // fails, nothing stored; postHidden: fails but is stored; claimEmpty: an empty answer, nothing stored
  if (!lost && !fx.claimEmpty) {
    if (fx.racer && body.startsWith("claims")) { fx.comments.push(fx.racer); fx.racer = null; }
    fx.comments.push({ body, html_url: "https://github.com/x/issues/5#issuecomment-777" });
    fs.writeFileSync(process.env.STUB_FIXTURE, JSON.stringify(fx));
  }
  if (lost || is("postHidden")) { process.stderr.write("HTTP 502\\n"); process.exit(1); }
  if (!fx.claimEmpty) out({ id: 777, html_url: "https://github.com/x/issues/5#issuecomment-777" });
}
else if (m === "POST" && /\\/labels$/.test(p) && fx.labelFails) { process.stderr.write("HTTP 502\\n"); process.exit(1); }
else out({});
`;
const CODEX_STUB = `#!/usr/bin/env node
const fs = require("node:fs");
fs.appendFileSync(process.env.STUB_LOG, JSON.stringify(["codex", ...process.argv.slice(2)]) + "\\n");
if (process.argv[3] === "list") { process.stdout.write(JSON.stringify({ tasks: [{ id: "task_e_abc123", url: process.env.STUB_CODEX_OUT, status: "ready", environment_id: "env_1" }] }) + "\\n"); process.exit(0); }
if (process.env.STUB_CODEX_EXIT) { process.stderr.write("error: environment not found\\n"); process.exit(Number(process.env.STUB_CODEX_EXIT)); }
process.stdout.write(process.env.STUB_CODEX_OUT + "\\n");
`;

function rig({ issue = {}, comments = [], prs = [], codexExit = "", board = "admit 2 (1 merges/h over 6 h, 0 landing, 0 active drafts)", ...stub } = {}) {
  const dir = mkTmpDir("codex-launch-");
  fs.writeFileSync(path.join(dir, "package.json"), "{\"type\": \"commonjs\"}\n"); // the repo is type:module; the extensionless stubs are CommonJS
  const gh = path.join(dir, "gh"), codex = path.join(dir, "codex");
  fs.writeFileSync(gh, GH_STUB, { mode: 0o755 });
  fs.writeFileSync(codex, CODEX_STUB, { mode: 0o755 });
  const fixture = path.join(dir, "fx.json"), log = path.join(dir, "calls.log");
  fs.writeFileSync(fixture, JSON.stringify({ issue: { number: 5, title: "Fix the thing", state: "open", labels: [{ name: "ready" }], ...issue }, comments, prs, ...stub }));
  fs.writeFileSync(log, "");
  const env = cleanEnv({ GH_BIN: gh, CODEX_BIN: codex, STUB_LOG: log, STUB_FIXTURE: fixture, STUB_CODEX_OUT: URL, STUB_CODEX_EXIT: codexExit });
  const lines = [];
  // status-board.mjs is never run for real: it answers `board` and is logged like the stubs.
  const boarded = (run) => (bin, argv, e) => {
    if (argv[0] !== "tools/ci/status-board.mjs") return run(bin, argv, e);
    fs.appendFileSync(log, JSON.stringify(["board"]) + "\n");
    return { status: 0, stdout: `${board}\n`, stderr: "" };
  };
  return {
    env,
    run: (argv, run = spawnRun, uuid = UID) => main(argv, { env, run: boarded(run), uuid, log: (s) => lines.push(String(s)) }),
    comments: () => JSON.parse(fs.readFileSync(fixture, "utf8")).comments.map((c) => c.body.split("\n")[0]),
    calls: () => fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)),
    out: () => lines.join("\n"),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}
const R = "repos/brycejmurrin/f1-game";
const ISSUE = { number: 5, title: "Fix the thing", state: "open", labels: [{ name: "ready" }] };
const COMMENTS = ["gh", "api", "--paginate", `${R}/issues/5/comments?per_page=100`, "--jq", ".[]"];
const POST = (body) => ["gh", "api", "-X", "POST", `${R}/issues/5/comments`, "-f", `body=${body}`];
const UNLABEL = ["gh", "api", "-X", "DELETE", `${R}/issues/5/labels/claimed`];
const PEND = pendingOwner(UID);
const READS = [
  ["board"],
  ["gh", "api", `${R}/issues/5`],
  COMMENTS,
  ["gh", "api", "--paginate", `${R}/pulls?state=open&per_page=100`, "--jq", ".[] | {number, body}"],
];
const CLAIM = [POST(claimBody(5, UID)), COMMENTS, ["gh", "api", "-X", "POST", `${R}/issues/5/labels`, "-f", "labels[]=claimed"]];

test("launch: claim, label, codex cloud exec, then the real claim, then the exact pending release", () => {
  const r = rig();
  try {
    assert.equal(r.run(["--issue", "5", "--env", "env_1", "--base", "main", "--admit", "2"]), 0, r.out());
    assert.deepEqual(r.calls(), [
      ...READS, ...CLAIM,
      ["codex", "cloud", "exec", "--env", "env_1", "--branch", "main", defaultBrief(ISSUE)],
      POST(receiptBody(5, URL)), POST(releaseBody(5, UID, receiptedWhy(URL))),
    ]);
    assert.deepEqual(r.comments(), [`claims #5 — ${PEND}`, "claims #5 — codex:task_e_abc123", `releases #5 — ${PEND}`]);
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

test("a claim POST that answers empty and is not on the issue stops before codex runs", () => {
  const r = rig({ claimEmpty: true });
  try {
    assert.equal(r.run(["--issue", "5", "--env", "env_1"]), 3);
    assert.deepEqual(r.calls(), [...READS, ...CLAIM.slice(0, 2)], "one POST, one re-read, no second POST");
    assert.equal(r.out(), `codex-launch: no claim by ${PEND} on #5; nothing was launched. ${lateLine(5, PEND)}`);
  } finally { r.cleanup(); }
});

test("a claim POST that failed is looked up by its UUID: found, the launch goes on; absent, it stops; never re-sent", () => {
  for (const [stub, code, execs] of [[{ postHidden: "claims #5 — codex:pending" }, 0, 1], [{ postLost: "claims" }, 3, 0]]) {
    const r = rig(stub);
    try {
      assert.equal(r.run(["--issue", "5", "--env", "env_1"]), code);
      assert.equal(r.calls().filter((c) => c[0] === "codex").length, execs);
      assert.equal(r.calls().filter((c) => c.at(-1) === `body=${claimBody(5, UID)}`).length, 1);
    } finally { r.cleanup(); }
  }
});

test("two launchers on one issue: the later claim releases only itself, starts nothing and leaves the label", () => {
  const other = `claims #5 — ${pendingOwner(OTHER)}`;
  const r = rig({ racer: { body: other, html_url: "https://github.com/x#c9" } }); // lands after the first read, before our claim
  try {
    assert.equal(r.run(["--issue", "5", "--env", "env_1"]), 1);
    assert.deepEqual(r.calls(), [...READS, ...CLAIM.slice(0, 2), POST(releaseBody(5, UID, `Stood down: ${pendingOwner(OTHER)} holds the issue. Nothing was launched.`))]);
    assert.equal(r.out().split("\n")[0], `codex-launch: stood down on #5: ${pendingOwner(OTHER)} holds it (https://github.com/x#c9)`);
    // The winner's claim still blocks a third launcher.
    assert.equal(r.run(["--issue", "5", "--env", "env_1"], spawnRun, "aaaaaaaa-6c1d-4f7a-9e55-0123456789ab"), 1);
    assert.equal(r.out().split("\n").pop(), `codex-launch refused: #5 has a live claim by ${pendingOwner(OTHER)} (https://github.com/x#c9)`);
  } finally { r.cleanup(); }
});

test("a rival that was first and has already receipted still wins over our older-looking pending claim", () => {
  const first = `codex:pending-${OTHER}`;
  const r = rig({ racer: { body: `claims #5 — ${first}` }, late: [{ body: "claims #5 — codex:task_A" }, { body: `releases #5 — ${first}` }] });
  try {
    assert.equal(r.run(["--issue", "5", "--env", "env_1"]), 1);
    assert.deepEqual(r.calls(), [...READS, ...CLAIM.slice(0, 2), POST(releaseBody(5, UID, "Stood down: codex:task_A holds the issue. Nothing was launched."))]);
  } finally { r.cleanup(); }
});

test("a failed re-read launches nothing: a known claim is released, a claim that only may exist names its release line", () => {
  for (const hidden of [false, true]) {
    const r = rig({ rereadFails: true, ...(hidden ? { postHidden: "claims" } : {}) });
    try {
      assert.equal(r.run(["--issue", "5", "--env", "env_1"]), 3);
      assert.equal(r.calls().filter((c) => c[0] === "codex").length, 0);
      assert.deepEqual(r.comments(), [`claims #5 — ${PEND}`, ...(hidden ? [] : [`releases #5 — ${PEND}`])]);
      assert.equal(r.out().split("\n").pop(), hidden ? `codex-launch: nothing was launched. ${lateLine(5, PEND)}` : `released #5 (${PEND})`);
    } finally { r.cleanup(); }
  }
});

test("an unknown outcome keeps the claim and the label: exit 1, no URL, a failed status with a URL", () => {
  const failed = JSON.stringify({ thread_id: "x", url: URL, status: "failed" });
  for (const res of [{ status: 1, stdout: "", stderr: "error: environment not found" }, { status: 0, stdout: "ok\n", stderr: "" }, { status: null, stdout: "", stderr: "" },
    { status: 1, stdout: failed, stderr: "" }, { status: 0, stdout: failed, stderr: "" }, { status: 127, started: true, stdout: "", stderr: "spawnSync codex ETIMEDOUT" }]) {
    const r = rig();
    try {
      let execs = 0;
      const run = (bin, argv, env) => (bin === r.env.CODEX_BIN ? (execs++, res) : spawnRun(bin, argv, env));
      assert.equal(r.run(["--issue", "5", "--env", "env_1"], run), 3);
      assert.deepEqual([execs, r.calls(), r.comments()], [1, [...READS, ...CLAIM], [`claims #5 — ${PEND}`]], JSON.stringify(res));
      assert.equal(r.out().split("\n").pop(), unknownLine(5, PEND));
      assert.equal(r.out().split("\n").filter((l) => l === `codex task for #5: ${URL}`).length, res.stdout === failed ? 1 : 0, "a returned task URL is printed");
      // The next tick refuses instead of starting a second worker.
      assert.equal(r.run(["--issue", "5", "--env", "env_1"], run, OTHER), 1);
      assert.equal(execs, 1);
    } finally { r.cleanup(); }
  }
});

test("a launch that provably never started drops the label, then releases exactly its own claim", () => {
  const r = rig();
  try {
    r.env.CODEX_BIN = `${r.env.CODEX_BIN}-absent`;
    assert.equal(r.run(["--issue", "5", "--env", "env_1"]), 3);
    const why = `codex cloud exec exit 127: spawnSync ${r.env.CODEX_BIN} ENOENT`;
    assert.deepEqual(r.calls(), [...READS, ...CLAIM, UNLABEL, POST(releaseBody(5, UID, failedWhy(why)))]);
    assert.equal(r.out().split("\n").pop(), `released #5 (${PEND})`);
  } finally { r.cleanup(); }
  const l = rig({ labelFails: true });
  try {
    assert.equal(l.run(["--issue", "5", "--env", "env_1"]), 3);
    assert.equal(l.calls().filter((c) => c[0] === "codex").length, 0);
    assert.deepEqual(l.comments(), [`claims #5 — ${PEND}`, `releases #5 — ${PEND}`], "a failure before the exec releases too");
  } finally { l.cleanup(); }
});

test("neverStarted: a missing binary and the gateway's own pre-SSH refusals only", () => {
  assert.equal(spawnRun("/nonexistent/codex", []).started, false);
  assert.equal(spawnRun(process.execPath, ["-e", "process.exit(1)"]).started, true);
  const src = fs.readFileSync(new globalThis.URL("../../tools/env/codex-cloud-gateway.py", import.meta.url), "utf8");
  const raised = new Set([...src.matchAll(/GatewayError\("([^"]+)"\)/g)].map((x) => x[1]));
  assert.deepEqual(GATEWAY_PRESTART.filter((text) => !raised.has(text)), [], "the gateway still raises each message");
  for (const text of GATEWAY_PRESTART) {
    const res = { status: 1, stdout: "", stderr: `codex-cloud-gateway: ${text}\n` };
    assert.deepEqual([neverStarted(res, true), neverStarted(res, false)], [true, false]);
  }
  for (const text of ["gateway transport failed", "gateway Codex operation failed", "gateway SSH returned no structured receipt", "no thread acknowledgment from the gateway; check list before retrying"])
    assert.equal(neverStarted({ status: 1, stdout: "", stderr: `codex-cloud-gateway: ${text}\n` }, true), false, text);
});

test("a failed receipt write still prints the task URL and keeps the pending claim", () => {
  const r = rig({ postLost: "claims #5 — codex:task_e" });
  try {
    assert.equal(r.run(["--issue", "5", "--env", "env_1"]), 3);
    assert.deepEqual(r.comments(), [`claims #5 — ${PEND}`]);
    assert.deepEqual(r.out().split("\n").slice(-3), [`codex task for #5: ${URL}`, "codex-launch: receipt on #5 failed (exit 1): HTTP 502", unknownLine(5, PEND)]);
  } finally { r.cleanup(); }
});

test("admission: missing board data refuses, and --admit or $APEX_ADMIT only lowers the board's number", () => {
  const go = (board, argv = [], admitEnv) => {
    const r = rig({ board });
    try {
      if (admitEnv) r.env.APEX_ADMIT = admitEnv;
      const code = r.run(["--issue", "5", "--env", "env_1", ...argv]);
      return [code, r.calls().length, r.out().split("\n").pop()];
    } finally { r.cleanup(); }
  };
  const unread = "codex-launch refused: admit unreadable: status-board.mjs printed no `admit N` (node tools/ci/orch-restore.mjs writes the board data it needs)";
  assert.deepEqual(go("admit ? (scratch/orch/pr-board.json is missing or unreadable)"), [1, 1, unread]);
  assert.deepEqual(go("admit ? (missing)", ["--admit", "3"]), [1, 1, unread], "--admit does not stand in for the board");
  const above = "codex-launch refused: --admit 5 is above the board's admit 1; it may lower that number, never raise it";
  assert.deepEqual(go("admit 1 (x)", ["--admit", "5"]), [1, 1, above]);
  assert.deepEqual(go("admit 1 (x)", [], "5"), [1, 1, above]);
  assert.equal(go("admit 0 (x)", ["--admit", "0"])[1], 0);
  assert.equal(go("admit 0 (x)")[2], "codex-launch refused: admit 0 — no new PR-owning worker this checkpoint (status-board.mjs)");
  assert.equal(go("admit 3 (x)", ["--admit", "1"])[0], 0);
  assert.equal(go("admit 3 (x)", ["--admit", "x"])[2], "codex-launch refused: --admit (or $APEX_ADMIT) is not a number");
});

test("--dry-run prints the exact gh and codex calls and runs none", () => {
  const r = rig();
  try {
    assert.equal(r.run(["--issue", "5", "--env", "env_1", "--base", "main", "--dry-run"]), 0);
    assert.deepEqual(r.calls(), []);
    const gh = (a) => shellLine(r.env.GH_BIN, a);
    assert.equal(r.out(), [
      shellLine(process.execPath, ["tools/ci/status-board.mjs"]),
      gh(CALLS.issue(5)), gh(CALLS.comments(5)), gh(CALLS.prs()), gh(CALLS.post(5, claimBody(5, "<launch uuid>"))), gh(CALLS.comments(5)), gh(CALLS.addLabel(5)),
      `${r.env.CODEX_BIN} cloud exec --env env_1 --branch main '<default brief for #5>'`,
      gh(CALLS.post(5, receiptBody(5, "<task url>"))), gh(CALLS.post(5, releaseBody(5, "<launch uuid>", receiptedWhy("<task url>")))),
      "# if the launch provably never started, instead of both:", `${r.env.GH_BIN} api -X DELETE ${R}/issues/5/labels/claimed`, gh(CALLS.post(5, releaseBody(5, "<launch uuid>", failedWhy("<why>")))),
      "# if its outcome is unknown: no write, the claim stays",
    ].join("\n"));
  } finally { r.cleanup(); }
});

test("--status maps the issue's codex claims to codex cloud list", () => {
  const r = rig({ comments: [{ body: "claims #5 — codex:task_e_abc123" }, { body: `claims #5 — ${PEND}` }] });
  try {
    assert.equal(r.run(["--status", "--issue", "5"]), 0, r.out());
    assert.deepEqual(r.out().split("\n"), [`#5 codex:task_e_abc123 ready ${URL}`, `#5 ${PEND} launch not yet receipted`, "= codex-launch --status #5: 2 live codex claims"]);
    assert.deepEqual(r.calls(), [["codex", "cloud", "list", "--json"], COMMENTS]);
  } finally { r.cleanup(); }
});

test("launchRefusal: the launch rule rows", () => {
  const issue = { number: 9, state: "open", labels: [{ name: "ready" }] };
  const why = (o) => launchRefusal({ admit: 1, issue, ...o });
  const lab = (...l) => ({ ...issue, labels: [{ name: "ready" }, ...l.map((name) => ({ name }))] });
  assert.equal(why({}), null);
  assert.equal(why({ issue: lab("lane:codex") }), null);
  assert.equal(why({ admit: NaN }), "codex-launch refused: admit unreadable: status-board.mjs printed no `admit N` (node tools/ci/orch-restore.mjs writes the board data it needs)");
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
  assert.equal(admitFromBoard("admit ? (2 missing)"), NaN);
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
  assert.deepEqual(r.calls().find((c) => c[0] === "codex").slice(0, 5), ["codex", "cloud", "exec", "--env", SAVED_ENV]);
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

test("explicit gateway transport overrides CODEX_BIN and posts the real claim with the thread URL", (t) => {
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
  assert.deepEqual(r.calls().slice(-2), [POST(receiptBody(5, GATEWAY_URL)), POST(releaseBody(5, UID, receiptedWhy(GATEWAY_URL)))]);
  assert.equal(r.out().split("\n").at(-1), "launched #5: " + GATEWAY_URL + " (the claim is now codex:" + THREAD + ")");
});

test("a gateway refusal before SSH releases; a gateway failure after it keeps the claim", (t) => {
  const go = (stderr) => {
    const r = gatewayRig(t);
    delete r.env.CODEX_BIN;
    const run = (bin, argv, env) => bin === "python3" ? { status: 1, stdout: "", stderr } : spawnRun(bin, argv, env);
    assert.equal(r.run(["--issue", "5"], run), 3);
    return r.comments();
  };
  assert.deepEqual(go("codex-cloud-gateway: gateway host key unavailable over managed Tailscale\n"), [`claims #5 — ${PEND}`, `releases #5 — ${PEND}`]);
  assert.deepEqual(go("codex-cloud-gateway: no thread acknowledgment from the gateway; check list before retrying\n"), [`claims #5 — ${PEND}`]);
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
