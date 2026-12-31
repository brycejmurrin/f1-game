// orch-restore + brief lint --routine + status-board's playbook warning: the orchestrator's durable state (#8019 D1, D2).
// Fixture comments are hand-built in the shapes measured on #1780 / #7148 on 2026-12-01; the CLI runs --offline into a
// scratch/ dir, so there is no network.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  ORCH_WRITES, MIRROR_MAX_BYTES, findMirror, findNeeds, findHandoff, parseNeeds, newestRotation, routinesOf, sessionRows, restoreState, restoreBus, main, ALL_KINDS_SINCE,
  compactionCountFromBlock, compactionCountFromEvents, compactionsLabel, busHistory, startBoard,
} from "../../tools/ci/orch-restore.mjs";
import { lintRoutine, scratchPaths, expandBraces, main as briefMain } from "../../tools/ci/brief.mjs";
import { playbookWarning, PLAYBOOK_MAX_BYTES } from "../../tools/ci/status-board.mjs";
import { busSelf } from "../../tools/ci/orch-restore.mjs";
import { resolveRecipient, codexReach } from "../../tools/ci/brief.mjs";
import { parseOrchestratorBlocks, routableBlocks, newestBlock, sessionHost, lineageOrchestrators, reapActs } from "../../tools/ci/lib/roles.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
// Hermetic: restore picks an account from APEX_ACCOUNT / APEX_ORCH_ENV (lib/roles.mjs blockScope), which an
// orchestrator container sets; the fixtures are the default account's. Each test file is its own process.
delete process.env.APEX_ACCOUNT;
delete process.env.APEX_ORCH_ENV;
import { ROOT } from "../helpers/root.mjs";

const url = (id) => `https://github.com/brycejmurrin/f1-game/issues/1780#issuecomment-${id}`;
const c = (id, at, body) => ({ id, html_url: url(id), created_at: at, updated_at: at, body });
const block = (session, at, triggers) => "```orchestrator\nsession: " + session + "\naccount: brycejmurrin\nenv-role: orchestrator\ntriggers: " + triggers + "\nat: " + at + "\n```";

const BOARD = [
  c(1, "2026-12-01T18:02:46Z", "## Living playbook (orchestrator session_017Old → successor)\n\nStatus page: https://claude.ai/artifact/K32L5ZG7pRNYhCyw5RKQSu\n## Standing state\n- 18:05Z ROTATION"),
  c(2, "2026-12-01T16:21:00Z", "## Orchestrator hand-off: session_A → successor (2026-12-01 ~16:22Z)\nbody"),
  c(3, "2026-12-01T16:24:03Z", block("session_017AAAAAAA", "2026-12-01T16:24:00Z", "trig_01Aaaa, trig_01Bbbb")),
  c(4, "2026-12-01T18:02:40Z", "## Orchestrator hand-off: session_B → successor (2026-12-01 ~18:05Z)\nbody"),
  c(5, "2026-12-01T18:04:15Z", block("session_017BBBBBBB", "2026-12-01T18:04:00Z", "trig_013buc (:34 FULL), trig_01JDW (:04 LIGHT)")),
  c(6, "2026-12-01T17:34:55Z", "tip-red: ci.yml run 1 on 336ed60d failure"),
];
const NEEDS = [
  c(10, "2026-11-30T10:00:00Z", "unrelated comment"),
  c(11, "2026-12-01T17:40:00Z", "Needs Bryce (orchestrator session_017BBBBBBB, refreshed 2026-12-01 17:15Z).\n\n- [#7351 C8 slug twin: A or B.](https://github.com/brycejmurrin/f1-game/issues/7148) — comment `decision: 7351 C8 <A|B>` on #7148\n- [#7886 member 2 is PROTECTED.](https://github.com/brycejmurrin/f1-game/issues/7886) — config-ok on that PR\nnot a need line"),
];

test("finders pick the newest mirror, Needs and hand-off comments", () => {
  assert.equal(findMirror(BOARD).id, 1);
  assert.equal(findHandoff(BOARD).id, 4);
  assert.equal(findNeeds(NEEDS).id, 11);
  assert.equal(findMirror([]), null);
});

test("parseNeeds reads `- [what](link) — decision` lines only", () => {
  const n = parseNeeds(NEEDS[1].body);
  assert.equal(n.length, 2);
  assert.deepEqual(n[0], { what: "#7351 C8 slug twin: A or B.", link: "https://github.com/brycejmurrin/f1-game/issues/7148", decision: "comment `decision: 7351 C8 <A|B>` on #7148" });
});

test("newestRotation and routinesOf read the newest block and its FULL/LIGHT notes", () => {
  const r = newestRotation(BOARD);
  assert.equal(r.block.session, "session_017BBBBBBB");
  assert.equal(r.comment.id, 5);
  assert.deepEqual(routinesOf(BOARD[4].body), [{ what: "FULL", when: ":34", id: "trig_013buc" }, { what: "LIGHT", when: ":04", id: "trig_01JDW" }]);
  assert.deepEqual(routinesOf("triggers: trig_01Aaaa, trig_01Bbbb").map((x) => x.what), ["routine", "routine"]);
});

test("sessionRows drops archived rows and keeps status-board's fields", () => {
  const rows = sessionRows([
    { id: "session_live", title: "w", session_status: "SESSION_STATUS_RUNNING", status_bucket: "SESSION_STATUS_BUCKET_WORKING", task_summary: "doing x", tags: ["apex:issue-1"] },
    { id: "session_gone", title: "old", session_status: "SESSION_STATUS_ARCHIVED" },
    { id: "session_gone2", status: "archived" },
  ]);
  assert.deepEqual(rows.map((r) => r.id), ["session_live"]);
  assert.equal(rows[0].doing, "doing x");
});

test("restoreState rebuilds state.json and keeps the orchestrator's own screens and notes", () => {
  const prev = { screens: { url: "https://x", note: "n" }, notes: ["mine"], orchestrator: "session_stale" };
  const { state, problems, mirrorBytes } = restoreState({ boardComments: BOARD, needsComments: NEEDS, prev, now: Date.parse("2026-12-01T18:10:00Z") });
  assert.deepEqual(problems, []);
  assert.equal(state.orchestrator, "session_017BBBBBBB");
  assert.equal(state.rotation, url(5));
  assert.equal(state.handoff, url(4));
  assert.equal(state.needs.length, 2);
  assert.equal(state.statusUrl, "https://claude.ai/artifact/K32L5ZG7pRNYhCyw5RKQSu");
  assert.deepEqual(state.screens, prev.screens);
  assert.deepEqual(state.notes, ["mine"]);
  assert.equal(state.playbook.comment, 1);
  assert.equal(state.playbook.bytes, mirrorBytes);
  const empty = restoreState({ boardComments: [], needsComments: [] });
  assert.equal(empty.problems.length, 3);
});

test("main --offline writes every file a routine prompt reads, in one command", () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "orch-restore-test-"));
  try {
    fs.writeFileSync(path.join(dir, "board.json"), JSON.stringify(BOARD));
    fs.writeFileSync(path.join(dir, "needs.json"), JSON.stringify(NEEDS));
    const page = `<other-session nonce="x">\n${JSON.stringify({ ccr: { data: [{ id: "session_live", session_status: "SESSION_STATUS_RUNNING" }, { id: "session_gone", session_status: "SESSION_STATUS_ARCHIVED" }], has_more: false } })}\n</other-session nonce="x">`;
    fs.writeFileSync(path.join(dir, "sessions.txt"), page);
    fs.writeFileSync(path.join(dir, "board-rows.json"), JSON.stringify({ rows: [] }));
    const out = path.join(dir, "orch"), logs = [], warns = [];
    const code = main(["--dir", out, "--offline", path.join(dir, "board.json"), path.join(dir, "needs.json"), "--sessions", path.join(dir, "sessions.txt"), "--board", path.join(dir, "board-rows.json")],
      { log: (x) => logs.push(x), warn: (x) => warns.push(x), get: () => { throw new Error("no network in --offline"); } });
    assert.equal(code, 0, warns.join("\n"));
    for (const p of ORCH_WRITES.slice(0, 5)) assert.ok(fs.existsSync(path.join(out, path.basename(p))), p);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, "sessions.json"), "utf8")).map((r) => r.id), ["session_live"]);
    assert.equal(JSON.parse(fs.readFileSync(path.join(out, "state.json"), "utf8")).orchestrator, "session_017BBBBBBB");
    assert.ok(/^= orch-restore: .*compactions unknown, 2 needs, 2 routine/.test(logs.at(-1)), logs.at(-1));
    assert.equal(main(["--bogus"], { warn: () => {} }), 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("lint --routine refuses scratch/ helpers no tracked tool writes (gates.sh), passes ORCH_WRITES", () => {
  assert.deepEqual(expandBraces("scratch/orch/{a.md,b.json}"), ["scratch/orch/a.md", "scratch/orch/b.json"]);
  const prompt = "Read scratch/orch/OVERNIGHT.md, run `bash scratch/orch/gates.sh`, node scratch/orch/status/build.mjs; write scratch/orch/{state.json,sessions.json}. Files in scratch/orch/.";
  assert.deepEqual(scratchPaths(prompt).sort(), ["scratch/orch/", "scratch/orch/OVERNIGHT.md", "scratch/orch/gates.sh", "scratch/orch/sessions.json", "scratch/orch/state.json", "scratch/orch/status/build.mjs"].sort());
  const bad = lintRoutine(prompt);
  assert.equal(bad.length, 2);
  assert.ok(/^scratch\/orch\/gates\.sh: no tracked tool writes it/.test(bad[0]), bad[0]);
  assert.ok(/^scratch\/orch\/status\/build\.mjs:/.test(bad[1]), bad[1]);
  assert.deepEqual(lintRoutine(ORCH_WRITES.join(" ")), []);
  const logs = [];
  assert.equal(briefMain(["lint", "--routine", "p.txt"], { log: (x) => logs.push(x), read: () => prompt }), 1);
  assert.ok(/lint-refused — 2 untracked/.test(logs.at(-1)), logs.at(-1));
  assert.equal(briefMain(["lint", "--routine", "p.txt"], { log: () => {}, read: () => "node tools/ci/orch-restore.mjs; read scratch/orch/state.json" }), 0);
});

test("the playbook warning fires over 8 KB only", () => {
  assert.equal(PLAYBOOK_MAX_BYTES, MIRROR_MAX_BYTES);
  assert.equal(playbookWarning(null), "");
  assert.equal(playbookWarning({ bytes: 8192 }), "");
  assert.ok(/^Playbook mirror is 35 KB, over 8 KB/.test(playbookWarning({ bytes: 35860 })), playbookWarning({ bytes: 35860 }));
});

test("cold bus restore recovers exact ACKs and same-second pending requests", () => {
  const at = "2026-12-01T19:00:00Z";
  const msg = (id, from, to, kind, body) =>
    c(id, at, ["```bus", `FROM: ${from}`, `TO: ${to}`, `KIND: ${kind}`, "```", body].join("\n"));
  const a = msg(101, "codex:task-a", "claude", "ASK", "First request");
  const b = msg(102, "grok:DAD", "all", "REPORT", "Second request");
  const wrong = msg(103, "grok:DAD", "codex", "ACK", "ACK-ID: 101");
  const ack = msg(104, "claude:session_017BBBBBBB", "codex:task-a", "ACK", "ACK-ID: 101");
  assert.deepEqual(restoreBus([wrong, b, a], "session_017BBBBBBB").pending.map(({ id }) => id), [101, 102]);
  const restored = restoreBus([ack, b, wrong, a, ack], "session_017BBBBBBB");
  assert.deepEqual(restored.cursor, { createdAt: at, commentId: 104 });
  assert.deepEqual(restored.pending.map(({ id }) => id), [102]);
});

/** Body copied read-only from https://github.com/brycejmurrin/f1-game/issues/8679#issuecomment-7694195064 */
const SENTINEL_BUS_7694195064 = "```bus\nFROM: grok:Apex PR Sentinel\nTO:   claude\nKIND: REPORT\nRE:   #11903\n```\n"
  + "CONFIG-WAIT (tools/ci/land-stall.mjs, 2026-12-14 1:41 AM PT), once per head: #11903 head 4c417fe "
  + "(ready+land, ci=success, merge gate refused config=FAIL, 52m) is waiting on Bryce's config-ok. #11904 head 9835788 "
  + "(51m) has a config-ok that is void: its own config change moved since c59bf262, so it needs a fresh config-ok. "
  + "Also #11920 head 82b703f gate is STALE 53m. Deploy tip CI passed; no red PRs or trains. I took no act. "
  + "Only Bryce can add config-ok.\n";

test("bus restore parses the live Sentinel REPORT fence (#8679 comment 7694195064)", () => {
  const comment = { id: 7694195064, created_at: "2026-12-14T09:41:52Z", body: SENTINEL_BUS_7694195064 };
  const restored = restoreBus([comment], "session_017BBBBBBB");
  assert.equal(restored.pending.length, 1);
  assert.equal(restored.pending[0].id, 7694195064);
  assert.equal(restored.pending[0].from, "grok:Apex PR Sentinel");
  assert.equal(restored.pending[0].to, "claude");
  assert.equal(restored.pending[0].kind, "REPORT");
});

test("bus restore rejects an empty harness name and illegal name characters", () => {
  const at = "2026-12-14T17:00:00Z";
  const pendingCount = (from) => {
    const body = ["```bus", `FROM: ${from}`, "TO: claude", "KIND: ASK", "```", "x"].join("\n");
    return restoreBus([c(880010, at, body)], "session_017BBBBBBB").pending.length;
  };
  assert.equal(pendingCount("grok:"), 0);
  assert.equal(pendingCount("grok:Apex`PR"), 0);
  assert.equal(pendingCount("grok:Apex  PR"), 0);
  assert.equal(pendingCount("grok:Apex(orchestrator)"), 0);
});

test("a broadcast ACK clears its request only with an exact ACK-ID line", () => {
  const at = "2026-12-08T17:25:00Z";
  const msg = (id, from, to, kind, body, re = "") =>
    c(id, at, ["```bus", `FROM: ${from}`, `TO: ${to}`, `KIND: ${kind}`, ...(re ? [`RE: ${re}`] : []), "```", body].join("\n"));
  const ask = msg(7424916042, "grok:DAD", "all", "ASK", "Old request");
  const other = msg(7426727216, "codex:cloud-setup-8708", "claude", "HANDOFF", "Take #8712");
  const link = `https://github.com/brycejmurrin/f1-game/issues/8679#issuecomment-${7424916042}`;
  const legacy = msg(7500000001, "claude:session_017BBBBBBB", "all", "ACK", `Seen ${link}`);
  assert.deepEqual(restoreBus([ask, other, legacy], "session_017BBBBBBB").pending.map(({ id }) => id), [7424916042, 7426727216]);
  const acks = [msg(7500000002, "claude:session_017BBBBBBB", "all", "ACK", "ACK-ID: 7424916042\nNo action."),
    msg(7500000003, "claude:session_017BBBBBBB", "all", "ACK", "ACK-ID: 7426727216\n#8712 merged.", "#8712")];
  assert.deepEqual(restoreBus([ask, other, ...acks], "session_017BBBBBBB").pending, []);
});

test("one ACK with several ACK-ID lines clears every request it names (#12827 T2)", () => {
  const at = "2026-12-16T20:00:00Z";
  const msg = (id, from, to, kind, body) =>
    c(id, at, ["```bus", `FROM: ${from}`, `TO: ${to}`, `KIND: ${kind}`, "```", body].join("\n"));
  const asks = [msg(9101, "grok:DAD", "all", "ASK", "one"), msg(9102, "codex:task-a", "claude", "REPORT", "two"),
    msg(9103, "grok:DAD", "claude", "DONE", "three")];
  const ack = msg(9200, "claude:session_017BBBBBBB", "all", "ACK", "ACK-ID: 9101\nACK-ID: 9102\n  ACK-ID: 9103  \nAll seen.");
  assert.deepEqual(restoreBus([...asks, ack], "session_017BBBBBBB").pending, []);
  const partial = msg(9201, "claude:session_017BBBBBBB", "all", "ACK", "ACK-ID: 9101\nACK-ID: 9103");
  assert.deepEqual(restoreBus([...asks, partial], "session_017BBBBBBB").pending.map(({ id }) => id), [9102]);
});

test("an ACK-ID inside the fence clears its request, alone or beside one in the body (#15580)", () => {
  const at = "2026-12-29T20:00:00Z";
  const msg = (id, from, to, kind, body, ...fence) =>
    c(id, at, ["```bus", `FROM: ${from}`, `TO: ${to}`, `KIND: ${kind}`, ...fence, "```", body].join("\n"));
  const asks = [msg(9301, "grok:DAD", "all", "ASK", "one"), msg(9302, "codex:task-a", "claude", "STATUS", "two")];
  const pending = (...acks) => restoreBus([...asks, ...acks], "session_017BBBBBBB").pending.map(({ id }) => id);
  const me = "claude:session_017BBBBBBB";
  assert.deepEqual(pending(msg(9303, me, "grok:DAD", "ACK", "Seen.", "RE: #42", "ACK-ID: 9301")), [9302]);
  assert.deepEqual(pending(msg(9304, me, "all", "ACK", "ACK-ID: 9302", "ACK-ID: 9301")), []);
  assert.deepEqual(pending(msg(9305, me, "all", "ACK", "Seen.", "RE: ACK-ID: 9301")), [9301, 9302], "only a line of its own counts");
});

test("the retired legacy startup flag is a usage error with no Board read (#10731)", () => {
  for (const self of ["cse_017AAAAAAA", ""]) {
    const logs = [];
    const code = briefMain(["orchestrator", "--assert-current"], {
      env: { CLAUDE_CODE_REMOTE_SESSION_ID: self },
      api: () => assert.fail("a usage error must not read the Board"),
      log: (line) => logs.push(line),
    });
    assert.equal(code, 2);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].startsWith("usage: node tools/ci/brief.mjs "), true);
    assert.equal(logs[0].indexOf("assert-current"), -1, "the retired flag is gone from USAGE");
  }
});

test("parallel orchestrators: restore reads this account's newest block only (2026-12-12)", () => {
  const j = JSON.parse(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), "../data/fleet-roles.json"), "utf8"));
  const other = Object.keys(j.accounts).find((k) => k !== j.default);
  const blk = (session, account, at) => `\`\`\`orchestrator\nsession: ${session}\naccount: ${account}\nenv-role: orchestrator\ntriggers: none\nat: ${at}\n\`\`\``;
  const user = { login: "brycejmurrin" };
  const comments = [{ id: 1, user, body: blk("session_mine", other, "2026-12-12T01:00:00Z") }, { id: 2, user, body: blk("session_theirs", "brycejmurrin", "2026-12-12T02:00:00Z") }];
  assert.equal(newestRotation(comments).block.session, "session_theirs", "no scope: the newest of all");
  assert.equal(newestRotation(comments, { key: other, json: j }).block.session, "session_mine");
  assert.equal(newestRotation(comments, { key: j.default, json: j }).block.session, "session_theirs");
});

// #12072 row 4: routines.md §REQUESTS 1 makes a `TO: claude|all` block a request "whatever its KIND"; the restore listed
// only six KINDs, so HELLO, DONE, ROTATE and the live bus's FYI/NOTICE/QUESTION/REQUEST blocks never appeared.
test("#12072: every KIND but ACK awaits an ACK from ALL_KINDS_SINCE; older blocks keep the six", () => {
  const msg = (id, at, kind, from = "grok:DAD", to = "claude", body = "x") =>
    c(id, at, ["```bus", `FROM: ${from}`, `TO: ${to}`, `KIND: ${kind}`, "```", body].join("\n"));
  const after = "2026-12-15T18:00:00Z";
  const kinds = ["HELLO", "DONE", "ROTATE", "FYI", "NOTICE", "QUESTION", "REQUEST", "ASK", "REPORT"];
  const asks = kinds.map((k, i) => msg(900 + i, after, k));
  assert.deepEqual(restoreBus(asks, "session_017BBBBBBB").pending.map((m) => m.kind), kinds);
  assert.deepEqual(restoreBus([msg(950, after, "ACK")], "session_017BBBBBBB").pending, [], "an ACK is never a request");
  const ack = msg(951, after, "ACK", "claude:session_017BBBBBBB", "grok:DAD", "ACK-ID: 901");
  assert.deepEqual(restoreBus([...asks, ack], "session_017BBBBBBB").pending.map((m) => m.id).includes(901), false, "an ACK-ID clears a DONE");
  const before = new Date(Date.parse(ALL_KINDS_SINCE) - 1000).toISOString();
  // 7632501862 (2026-12-11 DONE grok:DAD -> claude) is one of the ten never-listed blocks that stay history.
  const old = [msg(7632501862, before, "DONE"), msg(961, before, "HELLO", "codex:t", "all"), msg(962, before, "ASK")];
  assert.deepEqual(restoreBus(old, "session_017BBBBBBB").pending.map((m) => m.id), [962]);
});

// D-083 (#12917): a Codex orchestrator's ```orchestrator block names `session: codex:<thread-or-task-id>`. It is read and
// listed, never routed a send_message, and never makes the Claude orchestrator's routines read as stale.
const cblock = (session, at, extra = []) => ["```orchestrator", `session: ${session}`, "account: brycejmurrin", "env-role: orchestrator",
  ...extra, `at: ${at}`, "```"].join("\n");
const CLAUDE_B = cblock("session_017AAAAAAA", "2026-12-17T01:00:00Z", ["triggers: trig_01FULL (:34 FULL)", "lineage: 3/8"]);
const CODEX_B = cblock("codex:thread-9f3a", "2026-12-17T02:00:00Z"); // newer, and no triggers: line
const bc = (id, body, login = "brycejmurrin") => ({ ...c(id, "2026-12-17T02:00:00Z", body), user: { login } });

test("codex block: parses clean with host codex and no triggers line; a bad codex id is a problem", () => {
  const { blocks, problems } = parseOrchestratorBlocks([CODEX_B]);
  assert.deepEqual(problems, []);
  assert.deepEqual([blocks[0].session, blocks[0].host, blocks[0].triggers], ["codex:thread-9f3a", "codex", []]);
  assert.deepEqual([sessionHost("codex:task-1"), sessionHost("session_017AAAAAAA"), sessionHost("")], ["codex", "claude", "claude"]);
  const claude = parseOrchestratorBlocks([CLAUDE_B]);
  assert.deepEqual([claude.problems, "host" in claude.blocks[0]], [[], false], "a Claude block keeps its old shape");
  assert.deepEqual(parseOrchestratorBlocks([cblock("codex:bad id!", "2026-12-17T02:00:00Z")]).problems,
    ['block 0: session "codex:bad id!" is not a codex:<thread-or-task-id> id']);
  assert.deepEqual(parseOrchestratorBlocks([cblock("session_017AAAAAAA", "2026-12-17T02:00:00Z")]).problems, ["block 0: missing triggers:"]);
});

test("codex block routing: newestBlock keeps the Claude orchestrator; a codex id is never a lineage, reap or send target", () => {
  const { blocks, skipped } = routableBlocks([CLAUDE_B, CODEX_B]);
  assert.deepEqual([blocks.length, skipped], [2, []]);
  assert.deepEqual([newestBlock(blocks).session, newestBlock(blocks, { host: "codex" }).session, newestBlock(blocks, { host: "any" }).session],
    ["session_017AAAAAAA", "codex:thread-9f3a", "codex:thread-9f3a"]);
  assert.deepEqual([...lineageOrchestrators(blocks)], ["session_017AAAAAAA"]);
  const triggers = [{ id: "trig_01FULL", enabled: true, persistent_session_id: "session_017AAAAAAA", cron_expression: "34 * * * *" }];
  assert.deepEqual(reapActs({ blocks, triggers, sessions: [] }), [], "a newer Codex block does not stale the Claude FULL routine");
  assert.deepEqual(resolveRecipient("orchestrator", blocks).session, "session_017AAAAAAA");
  assert.deepEqual(resolveRecipient("codex:thread-9f3a", blocks), { error: codexReach("codex:thread-9f3a"), code: "codex-orchestrator" });
  assert.deepEqual(resolveRecipient("orchestrator", routableBlocks([CODEX_B]).blocks),
    { error: `the only orchestrator on #1780 is Codex: ${codexReach("codex:thread-9f3a")}`, code: "codex-orchestrator" });
});

test("brief orchestrator / send with a codex block: Claude id first plus a codex: line; Codex-only prints its id; send refuses", () => {
  const run = (argv, text) => {
    const out = [];
    return { code: briefMain(argv, { log: (m) => out.push(String(m)), read: () => JSON.stringify([text]), env: {} }), out };
  };
  const reach = codexReach("codex:thread-9f3a");
  assert.deepEqual(run(["orchestrator", "--blocks", "b.json"], `${CLAUDE_B}\n\n${CODEX_B}`), { code: 0, out: [
    "session_017AAAAAAA", "= brief orchestrator session_017AAAAAAA — block at 2026-12-17T01:00:00Z; lineage 3/8",
    `codex: codex:thread-9f3a — block at 2026-12-17T02:00:00Z; ${reach}`] });
  assert.deepEqual(run(["orchestrator", "--blocks", "b.json"], CODEX_B), { code: 0, out: [
    "codex:thread-9f3a", `= brief orchestrator codex:thread-9f3a — block at 2026-12-17T02:00:00Z; host codex: ${reach}`] });
  assert.deepEqual(run(["send", "orchestrator", "hello", "--blocks", "b.json"], CODEX_B),
    { code: 1, out: [`= brief codex-orchestrator — the only orchestrator on #1780 is Codex: ${reach}`] });
});

test("orch-restore with a codex block: state.json keeps the Claude orchestrator and names the Codex one", () => {
  const board = [bc(11, CLAUDE_B), bc(12, CODEX_B), bc(13, cblock("codex:forged", "2026-12-17T03:00:00Z"), "someone-else")];
  assert.deepEqual([newestRotation(board).block.session, newestRotation(board, null, { host: "codex" }).block.session],
    ["session_017AAAAAAA", "codex:thread-9f3a"], "an untrusted author never counts");
  const { state, problems } = restoreState({ boardComments: board, needsComments: [] });
  assert.deepEqual([state.orchestrator, state.codex, state.routines.map((r) => r.id)], ["session_017AAAAAAA", "codex:thread-9f3a", ["trig_01FULL"]]);
  assert.deepEqual(problems.filter((p) => /orchestrator block/.test(p)), []);
  const only = restoreState({ boardComments: [bc(12, CODEX_B)], needsComments: [] });
  assert.deepEqual([only.state.orchestrator, only.state.codex, only.problems.filter((p) => /orchestrator block/.test(p))], ["", "codex:thread-9f3a", []]);
});

test("orch-restore bus as a codex: reader: the requests to codex, cleared by a codex ACK; Claude's view unchanged", () => {
  const at = "2026-12-17T02:10:00Z";
  const msg = (id, from, to, kind, body = "x") => c(id, at, ["```bus", `FROM: ${from}`, `TO: ${to}`, `KIND: ${kind}`, "```", body].join("\n"));
  const asks = [msg(201, "claude:session_017AAAAAAA", "codex", "ASK"), msg(202, "codex:thread-9f3a", "claude", "ASK"), msg(203, "grok:DAD", "all", "REPORT")];
  assert.deepEqual([busSelf("codex:thread-9f3a"), busSelf("codex"), busSelf("session_017AAAAAAA").host],
    [{ host: "codex", actor: "codex:thread-9f3a" }, { host: "codex", actor: undefined }, "claude"]);
  const codex = restoreBus(asks, "codex:thread-9f3a");
  assert.deepEqual([codex.pending.map((m) => m.id), codex.reader], [[201, 203], "codex:thread-9f3a"]);
  assert.deepEqual(restoreBus(asks, "session_017AAAAAAA").pending.map((m) => m.id), [202, 203]);
  const ack = msg(204, "codex:thread-9f3a", "claude:session_017AAAAAAA", "ACK", "ACK-ID: 201");
  assert.deepEqual(restoreBus([...asks, ack], "codex:thread-9f3a").pending.map((m) => m.id), [203]);
});

test("antigravity block and bus reader: isolated from Claude routing and reads antigravity requests", () => {
  const agBlock = cblock("antigravity:orch-1", "2026-12-17T03:00:00Z");
  const { blocks, problems } = parseOrchestratorBlocks([CLAUDE_B, agBlock]);
  assert.deepEqual(problems, []);
  assert.deepEqual([sessionHost("antigravity:orch-1"), blocks[1].host, blocks[1].triggers], ["antigravity", "antigravity", []]);
  assert.deepEqual([newestBlock(blocks).session, newestBlock(blocks, { host: "antigravity" }).session], ["session_017AAAAAAA", "antigravity:orch-1"]);
  assert.deepEqual(parseOrchestratorBlocks([cblock("antigravity:bad id!", "2026-12-17T03:00:00Z")]).problems,
    ['block 0: session "antigravity:bad id!" is not an antigravity:<id> id']);
  const at = "2026-12-17T03:10:00Z";
  const msg = (id, from, to, kind, body = "x") => c(id, at, ["```bus", `FROM: ${from}`, `TO: ${to}`, `KIND: ${kind}`, "```", body].join("\n"));
  const asks = [msg(301, "claude:session_017AAAAAAA", "antigravity", "ASK"), msg(302, "antigravity:orch-1", "claude", "ASK"), msg(303, "grok:DAD", "all", "REPORT")];
  assert.deepEqual([busSelf("antigravity:orch-1"), busSelf("antigravity")], [{ host: "antigravity", actor: "antigravity:orch-1" }, { host: "antigravity", actor: undefined }]);
  const ag = restoreBus(asks, "antigravity:orch-1");
  assert.deepEqual([ag.pending.map((m) => m.id), ag.reader], [[301, 303], "antigravity:orch-1"]);
  assert.deepEqual(restoreBus(asks, "session_017AAAAAAA").pending.map((m) => m.id), [302, 303]);
});

test("main: --board without a value exits 2 and does not spawn pr-board (#13085 m3)", () => {
  let boardSpawned = false;
  const code = main(["--board"], {
    warn: () => {},
    log: () => {},
    get: () => assert.fail("must not read GitHub"),
    runBoard: () => { boardSpawned = true; return "{}"; },
  });
  assert.equal(code, 2);
  assert.equal(boardSpawned, false);
});

test("#13460: compactions label reads the block line, events, or no block", () => {
  assert.equal(compactionCountFromBlock("```orchestrator\nsession: s\ncompactions: 2\n```"), 2);
  assert.equal(compactionCountFromBlock("triggers: none\n"), null);
  const events = [{ other: { type: "compaction" } }, { user: {} }, { other: { type: "compaction" } }];
  assert.equal(compactionCountFromEvents(events), 2);
  const compactBlock = block("session_017COMPACT", "2026-12-18T10:00:00Z", "trig_01Aaaa").replace("\nat:", "\ncompactions: 2\nat:");
  const compactBoard = [
    c(1, "2026-12-18T10:00:00Z", "## Living playbook (test)\n"),
    c(50, "2026-12-18T10:00:00Z", compactBlock),
  ];
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "orch-compactions-"));
  try {
    const board = path.join(dir, "board.json");
    const needs = path.join(dir, "needs.json");
    fs.writeFileSync(board, JSON.stringify(compactBoard));
    fs.writeFileSync(needs, JSON.stringify([NEEDS[1]]));
    const empty = path.join(dir, "empty.json");
    fs.writeFileSync(empty, "[]");
    const out = path.join(dir, "orch");
    const logs = [];
    assert.equal(main(["--dir", out, "--offline", board, needs, "--bus", empty, "--no-board"], { log: (l) => logs.push(l), warn: () => {}, get: () => { throw new Error("offline"); } }), 0);
    assert.ok(logs.some((l) => l.includes("compactions 2")), logs.join("\n"));
    const state = JSON.parse(fs.readFileSync(path.join(out, "state.json"), "utf8"));
    assert.deepEqual(state.compactions, { session: "session_017COMPACT", count: 2 });
    const noBlock = [];
    const logs2 = [];
    main(["--dir", path.join(dir, "orch2"), "--no-board", "--offline", empty, empty, "--bus", empty],
      { log: (l) => logs2.push(l), warn: () => {}, get: () => { throw new Error("offline"); }, env: { APEX_ROLE: "worker" } });
    assert.ok(logs2.some((l) => l.includes("compactions 0 (no block)")), logs2.join("\n"));
    assert.equal(compactionsLabel({ rot: newestRotation(BOARD), state: {} }), "compactions unknown");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("orch-restore main --host codex: the bus reader is the Board's Codex block; --needs-only prints NEEDS rows", () => {
  const dir = mkTmpDir("orch-codex-");
  const at = "2026-12-17T02:10:00Z";
  const bus = [c(301, at, ["```bus", "FROM: grok:DAD", "TO: codex:thread-9f3a", "KIND: ASK", "```", "q"].join("\n"))];
  const get = (p) => (p.includes("/issues/1780/") ? [bc(11, CLAUDE_B), bc(12, CODEX_B)] : p.includes("/issues/8679/") ? bus : []);
  const out = [], err = [];
  assert.equal(main(["--bus-only", "--host", "codex", "--dir", dir], { log: (m) => out.push(m), warn: (m) => err.push(m), get, env: {} }), 0, err.join("\n"));
  assert.deepEqual(out, [`BUS-PENDING 301 ASK grok:DAD → codex:thread-9f3a ${"https://github.com/brycejmurrin/f1-game/issues/8679#issuecomment-301"}`,
    `= orch-restore: ${path.join(dir, "bus.json")}; 1 unmatched bus request(s) for codex:thread-9f3a`]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "bus.json"), "utf8")).reader, "codex:thread-9f3a");
  assert.equal(main(["--host", "grok"], { log: () => {}, warn: () => {} }), 2);
  const needsFile = path.join(dir, "needs.json");
  fs.writeFileSync(needsFile, JSON.stringify([c(9, at, "## Needs Bryce\n- [#1 pick A or B](https://github.com/brycejmurrin/f1-game/issues/1) — comment `decision: A`")]));
  const n = [];
  assert.equal(main(["--needs-only", "--offline", needsFile, needsFile], { log: (m) => n.push(m), warn: () => {} }), 0);
  assert.deepEqual(n, ["NEEDS #1 pick A or B https://github.com/brycejmurrin/f1-game/issues/1 — comment `decision: A`",
    `= orch-restore needs: 1 item(s) (${url(9)})`]);
});

// #13328: Bryce's /needs — the joined, deduped, oldest-first asks list.
import { asksList, askLine, blockAsks } from "../../tools/ci/orch-restore.mjs";
test("blockAsks splits on top-level , and ; and reads none as empty", () => {
  const c = (asks) => [{ user: { login: "brycejmurrin" }, body: "```orchestrator\nsession: session_01X\naccount: brycejmurrin\nasks: " + asks + "\nat: 2026-12-17T10:00:00Z\n```" }];
  assert.deepEqual(blockAsks(c("#1 config-ok (PROTECTED, Bryce); #2 decision, env secrets")).map((x) => [x.n, x.what]),
    [[1, "#1 config-ok (PROTECTED, Bryce)"], [2, "#2 decision"], [null, "env secrets"]]);
  assert.deepEqual(blockAsks(c("none")), []);
});
test("asksList: dedupes by number, oldest first, exact act per kind", () => {
  const rows = asksList({
    needsRows: [{ what: "pick", link: "https://github.com/brycejmurrin/f1-game/issues/5", decision: "decision: A" }], needsAt: "2026-12-17T10:00:00Z",
    block: [{ what: "#5 decision", n: 5, link: "x", at: "2026-12-17T09:00:00Z" }, { what: "#9 config-ok", n: 9, link: "https://github.com/brycejmurrin/f1-game/issues/9", at: "2026-12-17T08:00:00Z" }],
    taps: "TAP #7 config-ok + ratchet-raise — Foo (refused 2 h)\n= taps: 1 due",
    carry: "#8 carry protected abcd1234\n#3 carry routine 11112222",
  });
  assert.deepEqual(rows.map((r) => [r.kind, r.n]), [["ask", 9], ["decision", 5], ["tap", 7], ["protected", 8]]);
  assert.equal(rows[2].act, "add labels config-ok, ratchet-raise");
  assert.match(askLine(rows[1]), /^ASK decision https:\/\/github.com\/brycejmurrin\/f1-game\/issues\/5 — pick → decision: A$/);
  assert.deepEqual(asksList({}), []);
});

test("#13685 3: busHistory reads every bus page in one round with its ETag store; a gap or a race reads serially", () => {
  const rows = (from, n) => Array.from({ length: n }, (_, i) => ({ id: from + i, body: "x" }));
  const pages = [rows(1, 100), rows(101, 100), rows(201, 44)];
  const store = new Map(), saved = [], serial = [];
  const get = (p) => { if (/issues\/8679$/.test(p)) return { comments: 244 }; serial.push(p); return pages[Number(/&page=(\d+)/.exec(p)[1]) - 1] || []; };
  const pageOf = (u) => Number(/page=(\d+)$/.exec(u)[1]);
  const batch = (urls, o) => { assert.equal(o.store, store); return new Map(urls.map((u) => [u, { json: pages[pageOf(u) - 1] }])); };
  const opts = { get, batch, load: () => store, save: (s) => saved.push(s) };
  assert.equal(busHistory(opts).length, 244);
  assert.deepEqual([serial, saved.length], [[], 1], "one round, no serial page, the store saved");
  const gap = busHistory({ ...opts, batch: (urls) => new Map(urls.filter((u) => pageOf(u) !== 2).map((u) => [u, { json: pages[pageOf(u) - 1] }])) });
  assert.deepEqual([gap.length, serial.length], [244, 3], "a missed page: the whole history read serially");
  serial.length = 0;
  const grown = busHistory({ ...opts, batch: (urls) => new Map(urls.map((u) => [u, { json: pageOf(u) === 3 ? rows(201, 100) : pages[pageOf(u) - 1] }])) });
  assert.deepEqual([grown.length, serial.length], [244, 3], "a full last page (a post raced the count): serial");
});

test("#13685 3: main starts pr-board before the GitHub reads, waits on it after, and cancels it on a read failure", () => {
  const dir = mkTmpDir("orch-bg-");
  const order = [];
  const bgBoard = () => { order.push("start"); return { wait: () => { order.push("wait"); return "{\"rows\":[]}\n"; }, cancel: () => order.push("cancel") }; };
  const get = (p) => { order.push(p.includes("/8679") ? "bus" : "read"); return []; };
  assert.equal(main(["--dir", dir], { log: () => {}, warn: () => {}, get, bgBoard, busRead: null, env: {} }), 0);
  assert.equal(order[0], "start", order.join(" "));
  assert.equal(order.at(-1), "wait");
  assert.equal(order.some((o) => o === "bus"), true, "the bus read ran between start and wait");
  assert.equal(fs.readFileSync(path.join(dir, "pr-board.json"), "utf8"), "{\"rows\":[]}\n");
  order.length = 0;
  assert.equal(main(["--dir", dir], { log: () => {}, warn: () => {}, get: () => { throw new Error("HTTP 502"); }, bgBoard, busRead: null, env: {} }), 3);
  assert.deepEqual(order, ["start", "cancel"]);
  order.length = 0;
  main(["--dir", dir, "--no-board"], { log: () => {}, warn: () => {}, get, bgBoard, busRead: null, env: {} });
  assert.equal(order.some((o) => o === "start"), false, "--no-board starts nothing");
});

test("#13685 3: startBoard returns the child's stdout, or throws with it on a non-zero exit", () => {
  const dir = mkTmpDir("orch-start-");
  const script = path.join(dir, "fake-board.mjs");
  fs.writeFileSync(script, "process.stdout.write('{\"rows\":[1]}'); process.exitCode = Number(process.env.FAKE_EXIT || 0);\n");
  assert.equal(startBoard(dir, { script }).wait(), '{"rows":[1]}');
  process.env.FAKE_EXIT = "4";
  try {
    assert.throws(() => startBoard(dir, { script }).wait(), (e) => e.status === 4 && e.stdout === '{"rows":[1]}');
  } finally { delete process.env.FAKE_EXIT; }
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith(".pr-board.")), [], "no temp files left");
});

// #15021 R27: a failed pr-board read left the old pr-board.json in place and the `= orch-restore` line silent about it.
test("R27: a failed pr-board read names pr-board.json NOT rewritten on the result line", async () => {
  const { mkTmpDir } = await import("../helpers/tmp-dir.mjs");
  const dir = mkTmpDir("orch-restore-r27-");
  try {
    const empty = path.join(dir, "empty.json"), out = path.join(dir, "orch");
    fs.writeFileSync(empty, "[]");
    const run = (runBoard) => { const logs = []; assert.equal(main(["--dir", out, "--offline", empty, empty, "--bus", empty], { log: (l) => logs.push(l), warn: () => {}, get: () => { throw new Error("offline"); }, runBoard, env: {} }), 0); return logs.find((l) => l.startsWith("= orch-restore:")).split("; ")[0].split(", ").at(-1); };
    const boom = () => { throw new Error("spawnSync node ETIMEDOUT"); };
    assert.equal(run(boom), "pr-board.json NOT written (pr-board failed)");
    assert.equal(run(() => JSON.stringify({ rows: [] })), "pr-board.json");
    assert.equal(run(boom), "pr-board.json NOT rewritten (pr-board failed: the old file stays)");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
