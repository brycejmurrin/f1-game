// codex-launch.mjs (#12915, D-083): stub `gh` and `codex` binaries record every call; nothing reaches GitHub or Codex.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { withFooter } from "../../tools/ci/lib/write-guard.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import path from "node:path";
import { fold, transact } from "../../tools/ci/codex-admission.mjs";
import { parking, observed, threadIds, main, launchRefusal, pendingOwner, failedWhy, receiptedWhy, unknownLine, lateLine, neverStarted, GATEWAY_PRESTART, taskIdOf, taskUrlOf, admitFromBoard, branchFor, parseJson, claimBody, receiptBody, releaseBody, defaultBrief, calls as CALLS, shellLine, spawnRun } from "../../tools/ci/codex-launch.mjs";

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
const one = m === "GET" && /\\/issues\\/(\\d+)$/.exec(p);
if (one) { // an open row reads open, a \`hidden\` one too though no list page holds it; any other number is closed
  const n = Number(one[1]), open = [...(fx.open || []), ...(fx.hidden || [])].find((x) => x.number === n);
  if (n !== fx.issue.number && fx.depFails) { process.stderr.write("HTTP 502\\n"); process.exit(1); }
  out(n === fx.issue.number ? fx.issue : { number: n, state: open ? "open" : "closed" });
}
else if (m === "GET" && /\\/comments/.test(p)) {
  const mine = fx.comments.some((c) => c.body.includes("0b9f5a3e"));
  if (mine && fx.rereadFails) { process.stderr.write("HTTP 502\\n"); process.exit(1); }
  for (const c of [...fx.comments, ...(mine && fx.late || [])]) out(c);
}
else if (m === "GET" && /\\/issues\\?state=open&/.test(p)) {
  if (fx.openFails) { process.stderr.write("HTTP 502\\n"); process.exit(1); }
  const rows = [...(fx.open || []), fx.issue], page = Number(/[?&]page=(\\d+)/.exec(p)[1]); // the issue itself is the oldest row
  if (page === fx.openEmptyPage) process.exit(0);
  out(rows.slice((page - 1) * 100, page * 100));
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
if (process.argv[3] === "list") { process.stdout.write(JSON.stringify({ tasks: [{ id: "task_e_abc123", url: "${URL}", status: "ready", environment_id: "env_1" }] }) + "\\n"); process.exit(0); }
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
  fs.writeFileSync(fixture, JSON.stringify({ issue: { number: 5, title: "Fix the thing", state: "open", labels: [{ name: "ready" }, { name: "lane:codex" }], ...issue }, comments, prs, ...stub }));
  fs.writeFileSync(log, "");
  const env = cleanEnv({ GH_BIN: gh, CODEX_BIN: codex, STUB_LOG: log, STUB_FIXTURE: fixture, STUB_CODEX_OUT: URL, STUB_CODEX_EXIT: codexExit });
  for (const key of Object.keys(env)) if (/^(APEX_SSH|APEX_GATEWAY|GH_TOKEN|GITHUB_TOKEN)/.test(key)) delete env[key];
  const lines = [];
  let tip = "a".repeat(40), text = '{"type":"init","v":1,"txn":"0"}', next;
  const repo = {
    tip: () => tip, text: () => text + "\n",
    commit: (_, value) => { next = value.trim(); return String(next.length).padStart(40, "0"); },
    push: sha => { text = next; tip = sha; return { ok: true }; },
  };
  const append = c => {
    const fx = JSON.parse(fs.readFileSync(fixture));
    fx.comments.push(c);
    fs.writeFileSync(fixture, JSON.stringify(fx));
  };
  env.CODEX_THREAD_ID = OTHER;
  const bus = [seat(OTHER, "ACTIVE", 60)];
  env.STUB_CODEX_OUT = JSON.stringify({ status: "started", url: GATEWAY_URL, thread_id: THREAD });
  // status-board.mjs is never run for real: it answers `board` and is logged like the stubs.
  const boarded = (run) => (bin, argv, e) => {
    if (argv.includes(R + "/issues/8679/comments?per_page=100"))
      return { status: 0, stdout: bus.map((c) => JSON.stringify(c)).join("\n") };
    if (bin === "python3" && run === spawnRun) return run(e.CODEX_BIN, argv, e);
    if (argv[0] !== "tools/ci/status-board.mjs") return run(bin, argv, e);
    fs.appendFileSync(log, JSON.stringify(["board"]) + "\n");
    return { status: 0, stdout: `${repo.tip() ? `ledger ${repo.tip()}\n` : ""}${board}\n`, stderr: "" };
  };
  return {
    env, repo, append, bus,
    launch: () => fold(repo.text()).launches.get(UID),
    setFixture: (patch) => fs.writeFileSync(fixture, JSON.stringify({ ...JSON.parse(fs.readFileSync(fixture)), ...patch })),
    setIssue: (patch) => { const fx = JSON.parse(fs.readFileSync(fixture)); Object.assign(fx.issue, patch); fs.writeFileSync(fixture, JSON.stringify(fx)); },
    run: (argv, run = spawnRun, uuid = UID) => main(argv, { repo, env, run: boarded(run), uuid, log: (s) => lines.push(String(s)) }),
    comments: () => JSON.parse(fs.readFileSync(fixture, "utf8")).comments.map((c) => c.body.split("\n")[0]),
    calls: () => fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)),
    out: () => lines.join("\n"),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}
const connector = (id, body) => ({ id, body, created_at: new Date().toISOString(),
  html_url: "https://github.com/brycejmurrin/f1-game/issues/5#issuecomment-" + id,
  user: { login: "brycejmurrin" }, performed_via_github_app: { slug: "chatgpt-codex-connector" } });
const seat = (id, kind, secondsAgo, extra = {}) => ({ ...connector(3, "```bus\nFROM: codex:" + id + "\nKIND: " + kind + "\n```"),
  created_at: new Date(Date.now() - secondsAgo * 1000).toISOString(), ...extra });
const parked = () => connector(8, "parked " + UID + " codex:" + THREAD);
const later = cmd => [cmd, "--issue", "5", "--launch", UID, "--task", THREAD];
const GATEWAY = "tools/env/codex-cloud-gateway.py";
const LAUNCH = ["--transport", "gateway", "--issue", "5", "--env", "38513877-5eca-419a-81da-62ff971ca45a~asenvcfg_fixture"];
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
  ["gh", "api", `${R}/issues?state=open&per_page=100&page=1`, "--jq", "[.[] | {number, body, labels, pull_request}]"],
];
const CLAIM = [POST(claimBody(5, UID)), COMMENTS, ["gh", "api", "-X", "POST", `${R}/issues/5/labels`, "-f", "labels[]=claimed"]];

test("launch: claim, label, gateway exec with only a parking instruction", () => {
  const r = rig();
  try {
    assert.equal(r.run([...LAUNCH, "--base", "main", "--admit", "2"]), 0, r.out());
    assert.deepEqual(r.calls(), [
      ...READS, ...CLAIM,
      ["codex", GATEWAY, "exec", "--env", SAVED_ENV, "--detach", "--json", "--prompt", BASE + parking(5, UID)],
    ]);
    assert.deepEqual(r.comments(), [`claims #5 — ${PEND}`]);
    assert.equal(receiptBody(5, URL).split("\n")[0], "claims #5 — codex:task_e_abc123");
    assert.equal(defaultBrief(ISSUE).split("\n")[2].split(".")[0], "Branch: codex/5-fix-the-thing");
  } finally { r.cleanup(); }
});

test("admit 0 refuses before any call", () => {
  const r = rig();
  try {
    assert.equal(r.run([...LAUNCH, "--admit", "0"]), 1);
    assert.equal(r.out(), "codex-launch refused: admit 0 — no new PR-owning worker this checkpoint (status-board.mjs)");
    assert.deepEqual(r.calls(), []);
  } finally { r.cleanup(); }
});

test("a live claim refuses after the reads: no write, no codex call", () => {
  const r = rig({ comments: [{ body: "claims #5 — cloud:session_01ABC", html_url: "https://github.com/x#c1", created_at: "2026-12-17T00:00:00Z" }], issue: { labels: [{ name: "ready" }, { name: "lane:codex" }, { name: "claimed" }] } });
  try {
    assert.equal(r.run([...LAUNCH, "--admit", "1"]), 1);
    assert.equal(r.out(), "codex-launch refused: #5 has a live claim by cloud:session_01ABC (https://github.com/x#c1)");
    assert.deepEqual(r.calls(), READS);
  } finally { r.cleanup(); }
});

test("a released claim and a label-only `claimed` do not refuse", () => {
  const r = rig({ comments: [{ body: "claims #5 — cloud:session_01ABC" }, { body: "releases #5 — cloud:session_01ABC" }], issue: { labels: [{ name: "ready" }, { name: "lane:codex" }, { name: "claimed" }] } });
  try { assert.equal(r.run([...LAUNCH, "--admit", "1"]), 0, r.out()); } finally { r.cleanup(); }
});

test("a claim POST that answers empty and is not on the issue stops before codex runs", () => {
  const r = rig({ claimEmpty: true });
  try {
    assert.equal(r.run(LAUNCH), 3);
    assert.deepEqual(r.calls(), [...READS, ...CLAIM.slice(0, 2)], "one POST, one re-read, no second POST");
    assert.equal(r.out().split("\n").at(-1), `codex-launch: no claim by ${PEND} on #5; nothing was launched. ${lateLine(5, PEND)}`);
  } finally { r.cleanup(); }
});

test("a claim POST that failed is looked up by its UUID: found, the launch goes on; absent, it stops; never re-sent", () => {
  for (const [stub, code, execs] of [[{ postHidden: "claims #5 — codex:pending" }, 0, 1], [{ postLost: "claims" }, 3, 0]]) {
    const r = rig(stub);
    try {
      assert.equal(r.run(LAUNCH), code);
      assert.equal(r.calls().filter((c) => c[0] === "codex").length, execs);
      assert.equal(r.calls().filter((c) => c.at(-1) === `body=${claimBody(5, UID)}`).length, 1);
    } finally { r.cleanup(); }
  }
});

test("two launchers on one issue: the later claim releases only itself, starts nothing and leaves the label", () => {
  const other = `claims #5 — ${pendingOwner(OTHER)}`;
  const r = rig({ racer: { body: other, html_url: "https://github.com/x#c9" } }); // lands after the first read, before our claim
  try {
    assert.equal(r.run(LAUNCH), 1);
    assert.deepEqual(r.calls(), [...READS, ...CLAIM.slice(0, 2), POST(releaseBody(5, UID, `Stood down: ${pendingOwner(OTHER)} holds the issue. Nothing was launched.`))]);
    assert.equal(r.out().split("\n")[1], `codex-launch: stood down on #5: ${pendingOwner(OTHER)} holds it (https://github.com/x#c9)`);
    // The winner's claim still blocks a third launcher.
    assert.equal(r.run(LAUNCH, spawnRun, "aaaaaaaa-6c1d-4f7a-9e55-0123456789ab"), 1);
    assert.equal(r.out().split("\n").pop(), `codex-launch refused: #5 has a live claim by ${pendingOwner(OTHER)} (https://github.com/x#c9)`);
  } finally { r.cleanup(); }
});

test("a rival that was first and has already receipted still wins over our older-looking pending claim", () => {
  const first = `codex:pending-${OTHER}`;
  const r = rig({ racer: { body: `claims #5 — ${first}` }, late: [{ body: "claims #5 — codex:task_A" }, { body: `releases #5 — ${first}` }] });
  try {
    assert.equal(r.run(LAUNCH), 1);
    assert.deepEqual(r.calls(), [...READS, ...CLAIM.slice(0, 2), POST(releaseBody(5, UID, "Stood down: codex:task_A holds the issue. Nothing was launched."))]);
  } finally { r.cleanup(); }
});

test("a failed re-read launches nothing: a known claim is released, a claim that only may exist names its release line", () => {
  for (const hidden of [false, true]) {
    const r = rig({ rereadFails: true, ...(hidden ? { postHidden: "claims" } : {}) });
    try {
      assert.equal(r.run(LAUNCH), 3);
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
      const run = (bin, argv, env) => (bin === "python3" ? (execs++, res) : spawnRun(bin, argv, env));
      assert.equal(r.run(LAUNCH, run), 3);
      assert.deepEqual([execs, r.calls(), r.comments()], [1, [...READS, ...CLAIM], [`claims #5 — ${PEND}`]], JSON.stringify(res));
      assert.equal(r.out().split("\n").pop(), unknownLine(5, PEND));
      assert.equal(r.out().split("\n").filter((l) => l === `codex task for #5: ${URL}`).length, res.stdout === failed ? 1 : 0, "a returned task URL is printed");
      // The next tick refuses instead of starting a second worker.
      assert.equal(r.run(LAUNCH, run, OTHER), 1);
      assert.equal(execs, 1);
    } finally { r.cleanup(); }
  }
});

test("a launch that provably never started drops the label, then releases exactly its own claim", () => {
  const r = rig();
  try {
    r.env.CODEX_BIN = `${r.env.CODEX_BIN}-absent`;
    assert.equal(r.run(LAUNCH), 3);
    const why = `codex-cloud-gateway exec exit 127: spawnSync ${r.env.CODEX_BIN} ENOENT`;
    assert.deepEqual(r.calls(), [...READS, ...CLAIM, UNLABEL, POST(releaseBody(5, UID, failedWhy(why)))]);
    assert.equal(r.out().split("\n").pop(), `released #5 (${PEND})`);
  } finally { r.cleanup(); }
  const l = rig({ labelFails: true });
  try {
    assert.equal(l.run(LAUNCH), 3);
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
  const r = rig({ postLost: "claims #5 — codex:" + THREAD });
  try {
    assert.equal(r.run(LAUNCH), 0);
    r.append(parked());
    assert.equal(r.run(later("bind")), 3);
    assert.deepEqual(r.comments(), [`claims #5 — ${PEND}`, parked().body]);
    assert.deepEqual(r.out().split("\n").slice(-3), ["codex task for #5: " + GATEWAY_URL,
      `Await parked receipt for launch ${UID} task ${THREAD}`, "codex-launch stopped: receipt failed (exit 1): HTTP 502"]);
    assert.equal(r.run(later("deliver")), 3);
  } finally { r.cleanup(); }
});

test("admission: missing board data refuses, and --admit or $APEX_ADMIT only lowers the board's number", () => {
  const go = (board, argv = [], admitEnv) => {
    const r = rig({ board });
    try {
      if (admitEnv) r.env.APEX_ADMIT = admitEnv;
      const code = r.run([...LAUNCH, ...argv]);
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
    assert.equal(r.run([...LAUNCH, "--base", "main", "--dry-run"]), 0);
    assert.deepEqual(r.calls(), []);
    const gh = (a) => shellLine(r.env.GH_BIN, a);
    assert.equal(r.out(), [
      shellLine(process.execPath, CALLS.board()),
      gh(CALLS.issue(5)), gh(CALLS.comments(5)), gh(CALLS.prs()), gh(READS.at(-1).slice(1)), gh(CALLS.post(5, claimBody(5, "<launch uuid>"))), gh(CALLS.comments(5)), gh(CALLS.addLabel(5)),
      "# gateway: the brief carries the target base; modern Cloud exec has no --branch or --attempts",
      shellLine("python3", [GATEWAY, "exec", "--env", SAVED_ENV, "--detach", "--json", "--prompt", BASE + parking(5, "<launch uuid>")]),
      "# bind only after matching the parked receipt, then deliver once",
      "# if the launch provably never started, instead of both:", `${r.env.GH_BIN} api -X DELETE ${R}/issues/5/labels/claimed`, gh(CALLS.post(5, releaseBody(5, "<launch uuid>", failedWhy("<why>")))),
      "# if its outcome is unknown: no write, the claim stays",
    ].join("\n"));
  } finally { r.cleanup(); }
});

test("--status maps the issue's codex claims to gateway list", () => {
  const r = rig({ comments: [{ body: "claims #5 — codex:task_e_abc123" }, { body: `claims #5 — ${PEND}` }] });
  try {
    assert.equal(r.run(["--transport", "gateway", "--status", "--issue", "5"]), 0, r.out());
    assert.deepEqual(r.out().split("\n"), [`#5 codex:task_e_abc123 ready ${URL}`, `#5 ${PEND} launch not yet receipted`, "= codex-launch --status #5: 2 live codex claims"]);
    assert.deepEqual(r.calls(), [["codex", GATEWAY, "list", "--json"], COMMENTS]);
  } finally { r.cleanup(); }
});

test("launchRefusal: the launch rule rows", () => {
  const issue = { number: 9, state: "open", labels: [{ name: "ready" }, { name: "lane:codex" }] };
  const why = (o) => launchRefusal({ admit: 1, issue, open: [issue], ...o });
  const lab = (...l) => ({ ...issue, labels: [{ name: "ready" }, ...l.map((name) => ({ name }))] });
  const laned = "codex-launch refused: #9 must carry `lane:codex` and no other lane";
  assert.equal(why({ issue: lab() }), laned, "a ready issue with no lane is not Codex's");
  assert.equal(why({ issue: lab("lane:codex", "lane:claude") }), laned);
  assert.equal(why({ issue: lab("lane:codex", "lane:cursor") }), laned);
  assert.equal(why({}), null);
  assert.equal(why({ issue: lab("lane:codex") }), null);
  assert.equal(why({ admit: NaN }), "codex-launch refused: admit unreadable: status-board.mjs printed no `admit N` (node tools/ci/orch-restore.mjs writes the board data it needs)");
  assert.equal(why({ issue: { ...issue, labels: [] } }), "codex-launch refused: #9 is not `ready`");
  assert.equal(why({ issue: lab("blocked") }), "codex-launch refused: #9 carries `blocked` (the launch rule)");
  assert.equal(why({ issue: lab("lane:cursor") }), "codex-launch refused: #9 is reserved for lane:cursor");
  assert.equal(why({ prs: [{ number: 40, body: "Closes #9" }] }), "codex-launch refused: open PR #40 already names #9");
  const holder = { ...lab("lane:codex", "batch"), body: "## Members\n- #11 a\n- #12 b" };
  assert.equal(why({ issue: holder, prs: [{ number: 40, body: "Refs #13" }, { number: 41, body: "Refs #12" }] }), "codex-launch refused: open PR #41 already names #12, a member of batch #9");
  assert.equal(why({ issue: holder, prs: [{ number: 40, body: "Refs #13" }] }), null, "no member is named");
  assert.equal(why({ issue: { ...holder, labels: issue.labels }, prs: [{ number: 41, body: "Refs #12" }] }), null, "only a batch issue holds members");
  assert.equal(why({ issue: { ...issue, state: "closed" } }), "codex-launch refused: #9 is closed");
  const on = { ...issue, body: "**dependsOn:** #7, #8" }, pr = { number: 8, pull_request: {} };
  assert.equal(why({ issue: on }), null, "every dependency is closed");
  assert.equal(why({ issue: on, open: [on, { number: 7 }, pr] }), "codex-launch refused: #9 depends on #7, #8, still open");
  const batch = { number: 30, labels: ["batch"], body: "## Members\n- #9 the thing" };
  assert.equal(why({ open: [issue, batch] }), "codex-launch refused: #9 is a member of open batch #30");
  assert.equal(why({ open: [issue, { ...batch, labels: [] }] }), null, "only a batch issue holds members");
  for (const open of [undefined, [], [batch]])
    assert.equal(why({ open }), "codex-launch refused: the open-issue list does not hold #9, so its dependencies and batch are unread");
});

const DEPENDENT = { body: "dependsOn: #7" };
const BATCH = { number: 30, labels: [{ name: "batch" }], body: "## Members\n- #5 fix the thing" };
const HOLDER = { labels: [{ name: "ready" }, { name: "lane:codex" }, { name: "batch" }], body: "## Members\n- #11 a\n- #12 b" };
const FULL_PAGE = Array.from({ length: 100 }, (_, i) => ({ number: 1000 + i, labels: [], body: "" }));

test("reserve refuses an open dependency or an open batch by name, and an unread list, with no write", (t) => {
  for (const [stub, code, why] of [
    [{ issue: DEPENDENT, open: [{ number: 7, labels: [] }] }, 1, "codex-launch refused: #5 depends on #7, still open"],
    [{ issue: DEPENDENT, open: [...FULL_PAGE, { number: 7, labels: [] }] }, 1, "codex-launch refused: #5 depends on #7, still open"],
    [{ issue: DEPENDENT, hidden: [{ number: 7 }] }, 1, "codex-launch refused: #5 depends on #7, still open"], // a short page that lacks it
    [{ issue: DEPENDENT, depFails: true }, 3, "codex-launch: read dependency #7 failed (exit 1): HTTP 502"],
    [{ issue: HOLDER, prs: [{ number: 41, body: "Refs #12" }] }, 1, "codex-launch refused: open PR #41 already names #12, a member of batch #5"],
    [{ open: [BATCH] }, 1, "codex-launch refused: #5 is a member of open batch #30"],
    [{ openFails: true }, 3, "codex-launch: read open issues failed (exit 1): HTTP 502"],
    [{ open: FULL_PAGE, openEmptyPage: 2 }, 3, "codex-launch: read open issues returned no list"],
  ]) {
    const r = gatewayRig(t, stub);
    assert.equal(r.run(["reserve", ...LAUNCH]), code, r.out());
    assert.equal(r.out(), why);
    assert.deepEqual([r.comments(), r.launch(), r.calls().filter((c) => c.includes("POST"))], [[], undefined, []]);
  }
});

test("reserve accepts an issue whose dependencies are all closed", (t) => {
  const r = gatewayRig(t, { issue: DEPENDENT, open: [{ number: 8, labels: [] }] });
  assert.equal(r.run(["reserve", ...LAUNCH]), 0, r.out());
  assert.equal(r.launch().state, "creating");
  assert.deepEqual(r.calls().slice(0, READS.length), READS, "accepted on the open list, not on silence");
});

test("deliver re-checks the dependencies and the batch, and the refusal keeps the one delivery", (t) => {
  const r = bound(t);
  r.setIssue(DEPENDENT);
  for (const row of [{ number: 7, labels: [] }, BATCH]) {
    r.setFixture({ open: [row] });
    assert.equal(r.run(later("deliver")), 3);
    assert.ok(r.out().endsWith(row === BATCH ? "open batch #30" : "#7, still open"), r.out());
    assert.equal(r.launch().state, "bound");
  }
  r.setFixture({ open: [], hidden: [{ number: 7 }] });
  assert.equal(r.run(later("deliver")), 3);
  assert.ok(r.out().endsWith("#7, still open"), r.out());
  assert.equal(r.launch().state, "bound");
  r.setFixture({ hidden: [] });
  assert.equal(r.run(later("deliver")), 0, r.out());
});

test("deliver stops on an unreadable open list and keeps the one delivery", (t) => {
  const r = bound(t);
  r.setFixture({ openFails: true });
  assert.equal(r.run(later("deliver")), 3);
  assert.ok(r.out().endsWith("codex-launch stopped: read open issues failed (exit 1): HTTP 502"), r.out());
  assert.equal(r.launch().state, "bound");
  r.setFixture({ openFails: false });
  assert.equal(r.run(later("deliver")), 0, r.out());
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
const SAVED_ENV = LAUNCH.at(-1);

function gatewayRig(t, options = {}) {
  const r = rig(options);
  t.after(r.cleanup);
  r.env.APEX_GATEWAY_HOST = "100.64.0.10";
  r.env.APEX_CODEX_CLOUD_ENV_ID = SAVED_ENV;
  return r;
}

const BASE = "Target base branch: main. Verify your checkout is based on origin/main before starting work, and use main as the PR base.\n\n";
test("CLI override previews the saved environment and verified base without a claim", (t) => {
  const r = gatewayRig(t);
  assert.equal(r.run(["--issue", "5", "--base", "main", "--dry-run"]), 0);
  const args = ["exec", "--cloud", "--env", SAVED_ENV, "--json", BASE + parking(5, "<launch uuid>")];
  assert.equal(r.out(), "# Preview only. No claim or receipt.\n" + shellLine(r.env.CODEX_BIN, args));
  assert.deepEqual(r.calls(), []);
});

test("CLI preflight never claims, even with local capability and login", (t) => {
  const help = { status: 0, stdout: "  --cloud\n  --env <ENV_ID>\n  --json" };
  for (const [probe, login, ok] of [[null], [{ status: 1 }], [{ status: 0, stdout: "--cloudy --env --json" }],
    [help, { status: null }], [help, { status: 1 }], [help, { status: 0 }, true]]) {
    const r = gatewayRig(t), seen = [];
    const run = (bin, args) => {
      assert.equal(bin, r.env.CODEX_BIN);
      seen.push(args);
      return args[0] === "exec" ? probe : { ...login, stderr: "sensitive" };
    };
    assert.equal(r.run(["--transport", "cli", "--preflight"], run), ok ? 0 : 1);
    assert.equal(r.run(["--issue", "5"], run), 1);
    const expected = [["exec", "--help"], ...(login ? [["login", "status"]] : [])];
    assert.deepEqual(seen, [...expected, ...expected]);
    const message = ok ? "CLI flags and local login detected. Environment access and admission unverified.\n"
      + "Nothing launched. To launch: reserve --transport cli (D-#14153)."
      : "codex-launch refused: cannot confirm " + (login ? "Codex login" : "codex exec --cloud --env --json support");
    assert.equal(r.out(), [message, message].join("\n"), "no raw probe output");
    assert.deepEqual(r.comments(), []);
  }
});

test("unsupported options, runtime IDs and CLI status stop before any calls", (t) => {
  const r = gatewayRig(t);
  for (const args of [["--attempts", "2"], ["--detach"], ["--branch", "x"], ["--env", "ccarenv_x"], ["--status"], ["--base", "--detach"]])
    assert.equal(r.run(["--issue", "5", ...args], () => assert.fail("unexpected call")), 1);
});

test("JSONL IDs are evidence only, retained exactly across late failure and conflicts", () => {
  const started = (thread_id) => JSON.stringify({ type: "thread.started", thread_id });
  const id = THREAD.toUpperCase();
  const failed = [started(id), started(id), '{"type":"turn.failed"}', "{"].join("\n");
  assert.deepEqual(threadIds(failed), [id]);
  assert.deepEqual(threadIds(failed + "\n" + started(OTHER)), [id, OTHER]);
  assert.deepEqual(threadIds([URL, JSON.stringify({ thread_id: THREAD }), started(null), started([THREAD]),
    started(" " + THREAD), started("invalid")].join("\n")), []);
});

test("gateway dry-run carries the base in the brief and does not pass legacy flags", (t) => {
  const r = gatewayRig(t);
  delete r.env.CODEX_BIN;
  assert.equal(r.run(["--issue", "5", "--base", "main", "--dry-run"]), 0, r.out());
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
    assert.equal(argv.at(-1), "Target base branch: main. Verify your checkout is based on origin/main before starting work, and use main as the PR base.\n\n" + parking(5, UID));
    return { status: 0, stdout: JSON.stringify({ thread_id: THREAD, url: GATEWAY_URL, status: "started" }), stderr: "" };
  };
  assert.equal(r.run(["--transport", "gateway", "--issue", "5", "--base", "main", "--admit", "1"], run), 0, r.out());
  assert.equal(gatewayCalls, 1);
  assert.deepEqual(r.comments(), [`claims #5 — ${PEND}`]);
  assert.equal(r.run(later("bind")), 3);
  assert.equal(r.run(later("deliver")), 3);
  r.append(parked());
  assert.equal(r.run(later("bind")), 0, r.out());
  assert.deepEqual(r.comments().slice(-2), ["claims #5 — codex:" + THREAD, "releases #5 — " + PEND]);
  assert.equal(r.run(later("deliver")), 0, r.out());
  assert.equal(r.out().split("\n").at(-5),
    `Only task ${THREAD}. Before first edit and every push run node tools/ci/codex-launch.mjs verify --issue 5 --launch ${UID} --task ${THREAD} and stop on failure.`);
  assert.equal(r.run(later("deliver")), 3);
  assert.equal(r.run(later("verify")), 3);
  r.env.CODEX_THREAD_ID = THREAD;
  assert.equal(r.run(later("verify")), 0);
  r.append({ body: "releases #5 — codex:" + THREAD });
  assert.equal(r.run(later("verify")), 3);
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

test("conflicting gateway identities keep exactly the pending owner without retry", (t) => {
  const good = { thread_id: THREAD, url: GATEWAY_URL, status: "started" };
  for (const rows of [[{ ...good, thread_id: OTHER }], [good, { type: "thread.started", thread_id: OTHER }],
    [{ url: "https://chatgpt.com/local/" + OTHER }, good], [good, { task_id: OTHER }]]) {
    const r = gatewayRig(t);
    let starts = 0;
    const run = (bin, args, env) => bin === "python3"
      ? { status: 0, stdout: (++starts, rows.map(x => JSON.stringify(x)).join("\n")) } : spawnRun(bin, args, env);
    assert.equal(r.run(LAUNCH, run), 3, r.out());
    assert.deepEqual(r.comments(), [`claims #5 — ${PEND}`]);
    assert.equal(r.run(LAUNCH, run, OTHER), 1);
    assert.equal(starts, 1);
  }
});

test("all transports share admission, connector proof and retirement fences", (t) => {
  for (const transport of ["dot", "gateway", "cli"]) {
    const r = gatewayRig(t);
    const run = (bin, args, env) => bin === "python3" ? { status: 0, stdout: env.STUB_CODEX_OUT } : bin === env.CODEX_BIN
      ? { status: 0, stdout: "--cloud\n--env\n--json" } : spawnRun(bin, args, env);
    const reserve = ["reserve", "--issue", "5", "--transport", transport];
    assert.equal(r.run(reserve, run), 0, r.out());
    assert.equal(fold(r.repo.text()).launches.get(UID).state, "creating");
    assert.ok(!r.out().includes(defaultBrief(ISSUE)));
    assert.equal(r.run(reserve, run, OTHER), 1);
    r.append(parked());
    const bind = later("bind");
    if (transport === "cli") {
      const file = path.join(path.dirname(r.env.GH_BIN), "receipt");
      bind.push("--receipt-file", file);
      const line = task => JSON.stringify({ type: "thread.started", thread_id: task }) + "\n";
      assert.equal(observed(line(THREAD) + line(OTHER), false), null);
      fs.writeFileSync(file, line(THREAD).repeat(2));
    }
    assert.equal(r.run(bind), 0, r.out());
    const evidence = connector(99, "retire " + UID + " parked reviewed");
    const retire = [...later("retire"), "--evidence", evidence.html_url];
    assert.equal(r.run(retire), 3);
    r.append(evidence);
    assert.equal(r.run(retire), 0, r.out());
    assert.equal(r.run(later("deliver")), 3);
    r.env.CODEX_THREAD_ID = THREAD;
    assert.equal(r.run(later("verify")), 3);
    assert.equal(fold(r.repo.text()).launches.get(UID).state, "retired");
    assert.deepEqual(r.out().split("\n").slice(-2), Array(2).fill("codex-launch stopped: inactive launch or wrong state"));
  }
});

test("missing ledger, wrong caller or mismatched parked proof cannot authorize work", (t) => {
  for (const bad of [{ user: { login: "other" } }, { performed_via_github_app: null },
    { body: "parked " + UID + " codex:" + OTHER }, { html_url: "https://example.org/" }]) {
    const r = gatewayRig(t);
    assert.equal(r.run(LAUNCH), 0);
    r.append({ ...parked(), ...bad });
    assert.equal(r.run(later("bind")), 3);
    assert.equal(r.comments().length, 2);
  }
  for (const [mutate, code, why] of [
    [r => { r.repo.tip = () => null; }, 1, "codex-launch refused: the admission ledger is missing or unread; no Codex launch (status-board.mjs)"],
    [r => { r.env.CODEX_THREAD_ID = THREAD; }, 3, `codex-launch: codex:${OTHER} holds the newest Codex seat, not codex:${THREAD}`]]) {
    const r = gatewayRig(t);
    mutate(r);
    assert.equal(r.run(LAUNCH), code);
    assert.equal(r.out(), why);
    assert.deepEqual(r.comments(), []);
  }
  assert.equal(observed('{"type":"thread.started","thread_id":"' + THREAD + '"}\n{', false), null);
});

test("a newer Codex seat, a HANDBACK, an edited or expired seat stops reserve and deliver", (t) => {
  const none = "no live Codex orchestrator";
  const fences = [
    [[seat(THREAD, "ACTIVE", 5)], `codex:${THREAD} holds the newest Codex seat, not codex:${OTHER}`],
    [[seat(OTHER, "HANDBACK", 5)], none],
    [[seat(OTHER, "HANDBACK", -30)], none],   // GitHub's clock ahead of this one
    [[seat(OTHER, "HANDBACK", 5, { updated_at: new Date().toISOString() })], none],
    [[seat(OTHER, "FALLBACK", 5, { updated_at: new Date().toISOString() })], "the Codex seat comment was edited"],
    [null, none],
  ];
  for (const [rows, why] of fences) {
    const fence = (r) => { if (rows) r.bus.push(...rows); else r.bus.splice(0, 1, seat(OTHER, "ACTIVE", 13 * 3600)); };
    const fresh = gatewayRig(t);
    fence(fresh);
    assert.equal(fresh.run(LAUNCH), 3);
    assert.ok(fresh.out().startsWith("codex-launch: " + why), fresh.out());
    assert.deepEqual([fresh.comments(), fresh.launch()], [[], undefined]);
    const r = bound(t);
    fence(r);
    assert.equal(r.run(later("deliver")), 3);
    assert.ok(r.out().split("\n").pop().startsWith("codex-launch stopped: " + why), r.out());
    assert.equal(r.launch().state, "bound", "the one delivery is not spent");
  }
  // Another host's or an unproven seat fences nothing.
  const r = bound(t);
  r.bus.push(seat(THREAD, "ACTIVE", 5, { performed_via_github_app: { slug: "claude" } }));
  assert.equal(r.run(later("deliver")), 0, r.out());
});

function bound(t) {
  const r = gatewayRig(t);
  assert.equal(r.run(LAUNCH), 0, r.out());
  r.append(parked());
  assert.equal(r.run(later("bind")), 0, r.out());
  return r;
}

test("deliver re-checks the Codex lane, and the refusal keeps the one delivery", (t) => {
  const r = bound(t);
  for (const labels of [["ready"], ["ready", "lane:cursor"], ["ready", "lane:codex", "blocked"]]) {
    r.setIssue({ labels: labels.map((name) => ({ name })) });
    assert.equal(r.run(later("deliver")), 3);
    assert.equal(r.launch().state, "bound");
  }
  r.setIssue({ labels: [{ name: "ready" }, { name: "lane:codex" }, { name: "claimed" }] });
  assert.equal(r.run(later("deliver")), 0, r.out());
  assert.equal(r.run(later("deliver")), 3);
  assert.equal(r.out().split("\n").filter((l) => l.startsWith("Only task ")).length, 1);
});

test("a proven pre-start failure keeps its slot until evidence retires it, then the issue can launch again", (t) => {
  const r = gatewayRig(t);
  const run = (bin, argv, env) => bin === "python3" ? { status: 1, stdout: "", stderr: "codex-cloud-gateway: " + GATEWAY_PRESTART[0] } : spawnRun(bin, argv, env);
  assert.equal(r.run(LAUNCH, run), 3);
  assert.deepEqual([r.comments(), r.launch().state], [[`claims #5 — ${PEND}`, `releases #5 — ${PEND}`], "creating"]);
  assert.equal(r.run(LAUNCH, spawnRun, OTHER), 3, "no relaunch before the retirement");
  const evidence = connector(99, `retire ${UID} never-started gateway refused before SSH`);
  const retire = ["retire", "--issue", "5", "--launch", UID, "--evidence", evidence.html_url];
  assert.equal(r.run(retire), 3);
  r.append(evidence);
  assert.equal(r.run(retire), 0, r.out());
  assert.equal(r.launch().state, "retired");
  assert.equal(r.comments().length, 3, "the claim was already released: nothing is posted");
  assert.equal(r.run(LAUNCH, spawnRun, OTHER), 0, r.out());
  assert.equal(r.run(retire), 3, "the old launch cannot speak for the issue any more");
});

test("a retirement whose release failed finishes on the same evidence only", (t) => {
  const r = gatewayRig(t, { postLost: "releases #5" });
  assert.equal(r.run(LAUNCH), 0, r.out());
  const evidence = connector(99, `retire ${UID} parked reviewed`), other = connector(98, `retire ${UID} parked again`);
  r.append(evidence);
  r.append(other);
  const retire = (c) => r.run(["retire", "--issue", "5", "--launch", UID, "--evidence", c.html_url]);
  assert.deepEqual([retire(evidence), r.launch().state], [3, "retired"]);
  r.setFixture({ postLost: null });
  assert.equal(retire(other), 3);
  assert.equal(retire(evidence), 0, r.out());
  assert.equal(r.comments().pop(), `releases #5 — ${PEND}`);
});

test("verify still passes once the open PR closed the reservation, and stops when the claim moves on", (t) => {
  const r = bound(t);
  assert.equal(r.run(later("deliver")), 0, r.out());
  r.env.CODEX_THREAD_ID = THREAD;
  assert.equal(transact(r.repo, { cmd: "move", by: "codex:" + OTHER, issue: 5, launch: UID, to: "done", pr: 77 }).status, "written");
  assert.equal(r.run(later("verify")), 0, r.out());
  r.env.CODEX_THREAD_ID = OTHER;
  assert.equal(r.run(later("verify")), 3, "another runtime");
  assert.equal(r.run(later("deliver")), 3, "done delivers nothing");
  r.env.CODEX_THREAD_ID = THREAD;
  assert.equal(transact(r.repo, { cmd: "reserve", by: "codex:" + OTHER, issue: 5, launch: OTHER, admit: 1 }).status, "written");
  assert.equal(r.run(later("verify")), 3, "a newer launch holds the issue");
});

test("the parked receipt may carry the one standard Codex footer, and nothing else", (t) => {
  const { body } = parked(), footed = withFooter(body, "codex");
  assert.equal(footed, body + "\n\n---\n_Generated by Codex_");
  for (const [text, code] of [[footed, 0], [body + "\nstarting work", 3], [footed + "\nstarting work", 3], [withFooter(body, "claude"), 3], [`${body} extra`, 3]]) {
    const r = gatewayRig(t);
    assert.equal(r.run(LAUNCH), 0, r.out());
    r.append({ ...parked(), body: text });
    assert.equal(r.run(later("bind")), code, text);
    if (code) continue;
    assert.equal(r.run(later("deliver")), 0, r.out());
    r.env.CODEX_THREAD_ID = THREAD;
    assert.equal(r.run(later("verify")), 0, r.out());
  }
});

test("a stray parked comment from anyone but the connector stops nothing; a second connector one does", (t) => {
  const r = gatewayRig(t);
  assert.equal(r.run(LAUNCH), 0, r.out());
  const stray = { ...connector(9, "parked " + UID + " codex:" + OTHER), performed_via_github_app: null };
  r.append(stray);
  r.append(parked());
  assert.equal(r.run(later("bind")), 0, r.out());
  assert.equal(r.run(later("deliver")), 0, r.out());
  r.append(stray);
  r.env.CODEX_THREAD_ID = THREAD;
  assert.equal(r.run(later("verify")), 0, r.out());
  r.append(connector(10, parked().body));
  assert.equal(r.run(later("verify")), 3);
});

test("a CLI bind: a mistyped task writes nothing, an ambiguous receipt freezes and names retire", (t) => {
  const r = gatewayRig(t), file = path.join(path.dirname(r.env.GH_BIN), "receipt");
  const run = (bin, args, env) => bin === env.CODEX_BIN ? { status: 0, stdout: "--cloud\n--env\n--json" } : spawnRun(bin, args, env);
  const line = (id) => JSON.stringify({ type: "thread.started", thread_id: id }) + "\n";
  assert.equal(r.run(["reserve", "--issue", "5", "--transport", "cli"], run), 0, r.out());
  r.append(parked());
  fs.writeFileSync(file, line(THREAD));
  assert.equal(r.run(["bind", "--issue", "5", "--launch", UID, "--task", OTHER, "--receipt-file", file]), 3);
  assert.equal(r.out().split("\n").pop(), `codex-launch stopped: the CLI receipt names ${THREAD}, not ${OTHER}; nothing was written`);
  assert.equal(r.launch().state, "creating");
  fs.writeFileSync(file, line(THREAD) + line(OTHER));
  assert.equal(r.run([...later("bind"), "--receipt-file", file]), 3);
  assert.equal(r.launch().state, "frozen");
  assert.ok(r.out().endsWith("only retire with evidence ends it"), r.out());
});

test("a delivered launch retires only on evidence newer than its delivery, and the label goes with the last claim", (t) => {
  const r = bound(t);
  const old = { ...connector(97, `retire ${UID} parked before delivery`), created_at: new Date(Date.now() - 60_000).toISOString() };
  r.append(old);
  assert.equal(r.run(later("deliver")), 0, r.out());
  const retire = (c) => r.run([...later("retire"), "--evidence", c.html_url]);
  assert.equal(retire(old), 3);
  assert.equal(r.launch().state, "delivered");
  const now = { ...connector(98, `retire ${UID} parked stopped by the orchestrator`), created_at: new Date(Date.now() + 1000).toISOString() };
  r.append(now);
  assert.equal(retire(now), 0, r.out());
  assert.deepEqual(r.calls().at(-1), UNLABEL);
});

test("retiring one launch keeps `claimed` while another live claim holds the issue", (t) => {
  const r = bound(t);
  assert.equal(r.run(later("deliver")), 0, r.out());
  r.append({ body: "claims #5 — cloud:session_01OTHER", html_url: "https://github.com/x#c2", created_at: new Date().toISOString() });
  const evidence = { ...connector(98, `retire ${UID} parked stopped by the orchestrator`), created_at: new Date(Date.now() + 1000).toISOString() };
  r.append(evidence);
  assert.equal(r.run([...later("retire"), "--evidence", evidence.html_url]), 0, r.out());
  assert.equal(r.launch().state, "retired");
  assert.ok(r.comments().some((c) => c.startsWith(`releases #5 — codex:${THREAD}`)), "its own claim is released");
  assert.ok(!r.calls().some((c) => c.join(" ") === UNLABEL.join(" ")), "the other claim keeps the label");
});
