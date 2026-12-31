import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { BUS_KINDS, readHarnessInbox } from "../../tools/mcp/apex-harness-inbox.mjs";
import { readHarnessIssue } from "../../tools/mcp/apex-harness-issue.mjs";
import { restoreBus } from "../../tools/ci/orch-restore.mjs";
import { rpc } from "../helpers/apex-tools-mcp.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const repo = "brycejmurrin/f1-game";
const issueUrl = `https://github.com/${repo}/issues/8679`;
const origin = async () => repo;
const message = ({ from = "claude:session-1", to = "codex", kind = "ASK", text = "Please check the change." } = {}) =>
  ["```bus", `FROM: ${from}`, `TO: ${to}`, `KIND: ${kind}`, "RE: #42", "```", text].join("\n");
const comment = (id, body) => ({ id, html_url: `${issueUrl}#issuecomment-${id}`, created_at: "2026-12-07T12:00:00Z", body });
const commentsRead = (rows) => async (page) => rows.slice((page - 1) * 50, page * 50);

test("inbox reads the scoped public comments pages when gh is missing", async (t) => {
  const bin = mkTmpDir("inbox-missing-gh-");
  const priorPath = process.env.PATH;
  process.env.PATH = bin;
  t.after(() => {
    if (priorPath === undefined) delete process.env.PATH;
    else process.env.PATH = priorPath;
  });
  const endpoint = `https://api.github.com/repos/${repo}/issues/8679/comments?per_page=50&page=`;
  const pages = {
    [endpoint + "1"]: Array.from({ length: 50 }, (_, offset) => comment(offset + 1, message())),
    [endpoint + "2"]: [
      comment(51, message({ text: "x".repeat(4097) })),
      { ...comment(52, message()), author_association: "OWNER" },
    ],
  };
  writeFileSync(path.join(bin, "curl"), `#!${process.execPath}
const args = process.argv.slice(2);
const pages = ${JSON.stringify(pages)};
if (args[0] !== "--disable" || !Object.hasOwn(pages, args.at(-1))) process.exit(1);
console.log(JSON.stringify(pages[args.at(-1)]));
`, { mode: 0o755 });

  const result = await readHarnessInbox({ recipient: "codex", cursor: 50 }, { origin });
  assert.equal(result.ok, true);
  assert.equal(result.lastCommentId, 52);
  assert.equal(result.scanned, 2);
  assert.deepEqual(result.malformed, []);
  assert.deepEqual([result.items[0].id, result.items[0].formatWarnings, result.items[0].message.length],
    [51, ["message_truncated"], 1800], "an over-long body comes back cut, not refused (#15580)");
  assert.deepEqual(result.items.slice(1), [{ id: 52, url: `${issueUrl}#issuecomment-52`, createdAt: "2026-12-07T12:00:00Z",
    from: "claude:session-1", to: "codex", kind: "ASK", reference: 42, message: "Please check the change." }]);
});

/** PATH holds only `bin` for the test: no gh, and only the curl a test writes there. */
function onlyBin(t, prefix) {
  const bin = mkTmpDir(prefix);
  const priorPath = process.env.PATH;
  process.env.PATH = bin;
  t.after(() => {
    if (priorPath === undefined) delete process.env.PATH;
    else process.env.PATH = priorPath;
  });
  return bin;
}

test("the curl fallback reads an oversized comments page and trims each body like the gh jq (#11518)", async (t) => {
  const bin = onlyBin(t, "inbox-curl-oversized-");
  // 40 raw comments of 64 KiB each (~2.6 MB) exceed the inbox's 2 MiB gh bound before any trim.
  writeFileSync(path.join(bin, "curl"), `#!${process.execPath}
const url = process.argv.at(-1);
const fence = ["\`\`\`bus", "FROM: claude:session-1", "TO: codex", "KIND: ASK", "RE: #42", "\`\`\`"].join("\\n");
if (!url.endsWith("per_page=50&page=1")) { process.stdout.write("[]"); process.exit(0); }
const rows = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, html_url: "${issueUrl}#issuecomment-" + (i + 1),
  created_at: "2026-12-07T12:00:00Z", author_association: "OWNER", reactions: { total_count: 0 },
  body: i === 0 ? fence + "\\nPlease check the change." : fence + "\\n" + "x".repeat(64 * 1024) }));
process.stdout.write(JSON.stringify(rows));
`, { mode: 0o755 });
  const result = await readHarnessInbox({ recipient: "codex" }, { origin });
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  assert.deepEqual(result.malformed, []);
  assert.equal(result.items[0].message, "Please check the change.");
  assert.equal(result.items[0].formatWarnings, undefined);
  assert.equal(result.items.length, 20);
  assert.ok(result.items.slice(1).every(row => row.formatWarnings[0] === "message_truncated" && row.message.length === 1800),
    "each 64 KiB body comes back cut and flagged");
});

test("a host with neither gh nor curl names both in the ENOENT text (#11518)", async (t) => {
  onlyBin(t, "issue-no-cli-");
  const result = await readHarnessIssue({ issueNumber: 8679 }, { origin });
  assert.equal(result.ok, false);
  assert.equal(result.error, "cli_unavailable");
  assert.equal(result.message, "Neither the GitHub CLI nor curl is on the MCP host. Install either one.");
});

test("inbox advances across filtered pages and resumes by comment ID after appends and deletions", async () => {
  const rows = [comment(11, message({ to: "grok" })), comment(13, message()),
    comment(14, message({ to: "all", kind: "REPORT" }))];
  const deps = { origin, commentsRead: commentsRead(rows) };
  const request = { recipient: "codex", limit: 1 };
  const empty = await readHarnessInbox(request, deps);
  assert.deepEqual({ items: empty.items, scanned: empty.scanned, lastCommentId: empty.lastCommentId, nextCursor: empty.nextCursor },
    { items: [], scanned: 1, lastCommentId: 11, nextCursor: 11 });
  rows.shift();
  rows.push(comment(16, message({ to: "claude" })));
  const direct = await readHarnessInbox({ ...request, cursor: empty.nextCursor }, deps);
  assert.deepEqual(direct.items, [{ id: 13, url: `${issueUrl}#issuecomment-13`, createdAt: "2026-12-07T12:00:00Z",
    from: "claude:session-1", to: "codex", kind: "ASK", reference: 42, message: "Please check the change." }]);
  const report = await readHarnessInbox({ ...request, cursor: direct.nextCursor }, deps);
  assert.deepEqual(report.items.map(({ id, to, kind }) => ({ id, to, kind })), [{ id: 14, to: "all", kind: "REPORT" }]);
  const last = await readHarnessInbox({ ...request, cursor: report.nextCursor }, deps);
  assert.deepEqual({ items: last.items, lastCommentId: last.lastCommentId, nextCursor: last.nextCursor },
    { items: [], lastCommentId: 16, nextCursor: null });
  const idle = await readHarnessInbox({ ...request, cursor: last.lastCommentId }, deps);
  assert.deepEqual({ scanned: idle.scanned, lastCommentId: idle.lastCommentId, nextCursor: idle.nextCursor },
    { scanned: 0, lastCommentId: 16, nextCursor: null });
});

test("inbox reads the ordered GitHub pages without exposing invalid comment text", async () => {
  const rows = Array.from({ length: 50 }, (_, offset) => comment(100 + offset, message()));
  rows.push(comment(151, message().replace("```bus", "```")), comment(152, `${message()}\n${message()}`),
    comment(153, message({ text: "" })), comment(154, message({ kind: "COMMAND" })), comment(155, message()));
  const result = await readHarnessInbox({ cursor: 149 }, { origin, commentsRead: commentsRead(rows) });
  assert.equal(result.untrustedData, true);
  assert.equal(result.scanned, 5);
  assert.deepEqual(result.items.map(row => row.id), [155]);
  assert.deepEqual(result.malformed, [
    { id: 151, url: `${issueUrl}#issuecomment-151`, reason: "missing_bus_fence" },
    { id: 152, url: `${issueUrl}#issuecomment-152`, reason: "multiple_bus_fences" },
    { id: 153, url: `${issueUrl}#issuecomment-153`, reason: "invalid_message_length" },
    { id: 154, url: `${issueUrl}#issuecomment-154`, reason: "invalid_bus_headers" },
  ]);
  assert.equal(result.lastCommentId, 155);
  assert.equal(result.nextCursor, null);
});

test("inbox returns the shapes hosts really send: STATUS, a long body, an in-fence ACK-ID, a TO list (#15580)", async () => {
  const six = "one\ntwo\nthree\nfour\nfive\nsix";
  const inFence = (body, ...lines) => body.replace("\n```\n", ["", ...lines, "```", ""].join("\n"));
  const rows = [
    comment(301, message({ kind: "STATUS" })),
    comment(302, message({ text: six })),
    comment(303, inFence(message({ from: "grok:DAD", kind: "ACK", text: "Acked." }), "ACK-ID: 301")),
    comment(304, inFence(message({ kind: "ACK", text: "ACK-ID: 303\nSeen." }), "ACK-ID: 301", "ACK-ID: 302")),
    comment(305, message({ to: "codex:task-1, claude:session_Next" })),
    comment(306, message({ to: "codex:task-1, nobody" })),
    comment(307, inFence(message(), "NOTE: an unknown header")),
  ];
  const deps = { origin, commentsRead: commentsRead(rows) };
  const result = await readHarnessInbox({}, deps);
  assert.deepEqual(result.items.map(({ id, from, kind, message: text }) => [id, from, kind, text]), [
    [301, "claude:session-1", "STATUS", "Please check the change."],
    [302, "claude:session-1", "ASK", six],
    [303, "grok:DAD", "ACK", "Acked."],
    [304, "claude:session-1", "ACK", "ACK-ID: 303\nSeen."],
    [305, "claude:session-1", "ASK", "Please check the change."],
  ]);
  assert.deepEqual(result.items.map(({ replyToCommentId, replyToCommentIds }) => [replyToCommentId, replyToCommentIds]), [
    [undefined, undefined], [undefined, undefined], [301, undefined], [301, [301, 302, 303]], [undefined, undefined],
  ]);
  assert.ok(result.items.every(row => row.reference === 42 && row.formatWarnings === undefined));
  assert.deepEqual(result.malformed.map(({ id, reason }) => [id, reason]),
    [[306, "invalid_bus_headers"], [307, "invalid_bus_headers"]]);
  for (const successor of ["codex:task-1", "claude:session_Next"]) {
    const [routed] = (await readHarnessInbox({ successor, cursor: 304 }, deps)).items;
    assert.deepEqual([routed.id, routed.to], [305, "codex:task-1, claude:session_Next"]);
  }
  assert.deepEqual((await readHarnessInbox({ successor: "claude:session_Other", cursor: 304 }, deps)).items, []);
});

test("other-hosts.md lists exactly the KINDs the inbox accepts (#15580)", () => {
  const page = readFileSync(new URL("../../.claude/skills/dispatcher/references/other-hosts.md", import.meta.url), "utf8");
  const line = page.split("\n").find(row => row.startsWith("- `KIND:`"));
  assert.deepEqual([...line.split("(")[0].matchAll(/`([A-Z]+)`/g)].map(m => m[1]), BUS_KINDS);
});

test("inbox accepts antigravity as FROM harness and recipient", async () => {
  const rows = [comment(401, message({ from: "antigravity:orch-1", to: "antigravity", kind: "REPORT", text: "Hello from antigravity." }))];
  const result = await readHarnessInbox({ recipient: "antigravity" }, { origin, commentsRead: commentsRead(rows) });
  assert.deepEqual(result.malformed, []);
  assert.deepEqual(result.items.map(({ id, from, to, kind }) => ({ id, from, to, kind })),
    [{ id: 401, from: "antigravity:orch-1", to: "antigravity", kind: "REPORT" }]);
});

test("inbox parses a spaced harness name on FROM and rejects bad separators", async () => {
  const rows = [
    comment(201, message({ from: "grok:Apex PR Sentinel", to: "claude" })),
    comment(202, message({ from: "grok:Apex  PR", to: "claude" })),
    comment(203, message({ from: "grok:Apex`PR", to: "claude" })),
    comment(204, message({ from: "grok:", to: "claude" })),
    comment(205, message({ from: "grok:Sentinel (orchestrator)", to: "claude" })),
  ];
  const result = await readHarnessInbox({ recipient: "claude" }, { origin, commentsRead: commentsRead(rows) });
  assert.deepEqual(result.items.map(({ id, from }) => ({ id, from })), [{ id: 201, from: "grok:Apex PR Sentinel" }]);
  assert.deepEqual(result.malformed.map(({ id }) => id), [202, 203, 204, 205]);
});

test("inbox retains deployed reference formats without inventing issue numbers", async () => {
  const rows = [comment(1, message().replace("#42", "#42, #23 #42")),
    comment(2, message().replace("#42", "queue"))];
  const result = await readHarnessInbox({}, { origin, commentsRead: commentsRead(rows) });
  assert.deepEqual(result.items.map(({ references, referenceText, formatWarnings }) => ({ references, referenceText, formatWarnings })), [
    { references: [42, 23], referenceText: undefined, formatWarnings: undefined },
    { references: undefined, referenceText: "queue", formatWarnings: ["non_numeric_reference"] },
  ]);
});

test("inbox summary keeps exact ACK routing and the same cursor without returning text", async () => {
  const rows = [comment(1, message()), comment(2, message({ kind: "ACK", text: "ACK-ID: 1\nPrivate detail." }))];
  const deps = { origin, commentsRead: commentsRead(rows) };
  const summary = await readHarnessInbox({ view: "summary" }, deps);
  const full = await readHarnessInbox({}, deps);
  assert.equal(summary.lastCommentId, full.lastCommentId);
  assert.deepEqual(summary.items, full.items.map(({ message, ...row }) => row));
  assert.equal(summary.items[1].replyToCommentId, 1);
  assert.equal(full.items[1].message, "ACK-ID: 1\nPrivate detail.");
});

test("hosted inbox and local restore route a handoff and its ACK to the exact successor", async () => {
  const rows = [
    comment(1, message({ to: "claude:session_Other", kind: "HANDOFF" })),
    comment(2, message({ to: "claude:cse_Next", kind: "HANDOFF", text: "Private successor details." })),
    comment(3, message({ from: "codex:123", to: "claude" })),
    comment(4, message({ from: "codex:123", to: "all" })),
    comment(5, message({ to: "claude:bad address", kind: "HANDOFF" })),
    comment(6, message({ from: "claude:session_Other", to: "claude:session-1", kind: "ACK", text: "ACK-ID: 2" })),
    comment(7, message({ from: "claude:session_Next", to: "claude:session-1", kind: "ACK", text: "ACK-ID: 2" })),
  ];
  const deps = { origin, commentsRead: commentsRead(rows) };
  const request = { successor: "claude:session_Next", view: "summary" };
  const filtered = await readHarnessInbox({ ...request, limit: 1 }, deps);
  assert.deepEqual(filtered.items, []);
  assert.deepEqual(filtered.malformed, []);
  assert.equal(filtered.nextCursor, 1);
  const summary = await readHarnessInbox({ ...request, cursor: filtered.nextCursor }, deps);
  assert.deepEqual(summary.items.map(row => row.id), [2, 3, 4]);
  assert.equal(summary.items[0].to, "claude:cse_Next", "preserve the received address in the routing receipt");
  assert.doesNotMatch(JSON.stringify(summary), /Private successor details\./);
  assert.deepEqual(summary.malformed.map(row => [row.id, row.reason]), [[5, "invalid_bus_headers"]]);
  assert.equal(summary.lastCommentId, 7);
  assert.equal(summary.nextCursor, null);
  assert.deepEqual((await readHarnessInbox({ recipient: "claude" }, deps)).items.map(row => row.id), [3, 4]);
  assert.deepEqual((await readHarnessInbox({}, deps)).items.map(row => row.id), [1, 2, 3, 4, 6, 7]);
  assert.deepEqual((await readHarnessInbox({ recipient: "claude", successor: "claude:session_Other" }, deps))
    .items.map(row => row.id), [1, 3, 4]);
  const ack = (await readHarnessInbox({ successor: "claude:session-1", cursor: 6, view: "summary" }, deps)).items[0];
  assert.equal(ack.replyToCommentId, 2);
  assert.deepEqual(restoreBus(rows.slice(0, -1), "session_Next").pending.map(row => row.id), [2, 3, 4]);
  assert.deepEqual(restoreBus(rows, "cse_Next").pending.map(row => row.id), [3, 4]);
});

test("the MCP catalog publishes the optional exact successor selector", () => {
  const [list, call] = rpc([
    { jsonrpc: "2.0", id: 1, method: "tools/list", params: { includeRoutes: true } },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: {
      name: "apex_harness_inbox", arguments: { recipient: "claude", successor: "claude:session_Next", dryRun: true },
    } },
  ]);
  const { inputSchema } = list.result.tools.find(tool => tool.name === "apex_harness_inbox");
  assert.equal(inputSchema.properties.successor.type, "string");
  assert.ok(!inputSchema.required?.includes("successor"));
  assert.equal(call.result.structuredContent.ok, true);
  assert.equal(call.result.structuredContent.dryRun, true);
});

test("inbox enforces checkout, cursor, and provider bounds", async () => {
  const deps = { origin, commentsRead: async () => assert.fail("GitHub should not be read") };
  assert.deepEqual(await readHarnessInbox({ dryRun: true }, deps),
    { ok: true, dryRun: true, issue: { number: 8679, url: issueUrl }, limit: 20 });
  for (const args of [{ cursor: 0 }, { cursor: "1" }, { limit: 26 }, { recipient: "all" }, { successor: "claude" },
    { successor: "claude:bad  address" }, { recipient: "grok", successor: "claude:session_Next" }]) {
    assert.equal((await readHarnessInbox(args, deps)).error, "bad_args");
  }
  assert.equal((await readHarnessInbox({}, { ...deps, origin: async () => "other/repo" })).error, "scope_required");
  const swapped = [{ ...comment(1, message()), html_url: "https://example.invalid/comments/1" }];
  assert.equal((await readHarnessInbox({}, { origin, commentsRead: commentsRead(swapped) })).error, "invalid_comments");
});

test("inbox resumes at its numeric watermark beyond the original scan cap", async () => {
  const rows = Array.from({ length: 901 }, (_, offset) => comment((offset + 1) * 7, message()));
  const pages = [];
  const deps = { origin, commentsRead: async (page) => {
    pages.push(page);
    return commentsRead(rows)(page);
  } };
  const edge = await readHarnessInbox({ cursor: 400 * 7, limit: 1 }, deps);
  assert.deepEqual(edge.page, { rows: 1 });
  assert.deepEqual(edge.items.map(row => row.id), [401 * 7]);
  assert.equal(edge.nextCursor, 401 * 7);
  // A numeric watermark remains usable if the exact comment was deleted.
  rows.splice(400, 1);
  const next = await readHarnessInbox({ cursor: edge.nextCursor, limit: 1 }, deps);
  assert.deepEqual(next.items.map(row => row.id), [402 * 7]);
  pages.length = 0;
  const tail = await readHarnessInbox({ cursor: 900 * 7 }, deps);
  assert.deepEqual(tail.items.map(row => row.id), [901 * 7]);
  assert.equal(tail.nextCursor, null);
  assert.ok(pages.length < 14, "the seek stays bounded independently of the first scan window");
});

test("issue evidence distinguishes a live read, a text reference, and provider receipts", async () => {
  const deps = { origin, issueRead: async () => ({ number: 8679, html_url: issueUrl, isPull: false, state: "open" }) };
  const query = { issueNumber: 8679 };
  const read = await readHarnessIssue(query, deps);
  assert.deepEqual(read.evidence, { issueRead: { source: "github.com", issueNumber: 8679, status: "succeeded" } });
  const args = { ...query, provider: "grok-local", sessionId: "example" };
  const transcript = { ok: true, source: "fixture", nextCursor: null, items: [{ role: "user", text: issueUrl }] };
  const textOnly = await readHarnessIssue(args, { ...deps, sessionRead: async () => transcript });
  assert.deepEqual(textOnly.evidence.transcriptReference, { source: "fixture", rowsChecked: 1, referencesOnPage: 1, textCoverage: "complete" });
  assert.deepEqual(textOnly.evidence.providerToolReceipt, { scope: null, calls: [], activity: "unknown" });
  const issue = { ok: true, issueNumber: 8679, state: "open" };
  const tool = "mcp__apex__apex_harness_issue";
  const evidence = { scope: "session", turns: [{ turnId: "turn-1", toolCoverage: "complete", mcpTools: [
    { id: "failed", tool, status: "failed", issue },
    { id: "unknown-issue", tool, status: "succeeded" },
    { id: "other-issue", tool, status: "succeeded", issue: { ...issue, issueNumber: 42 } },
    { id: "exact", tool, status: "succeeded", issue },
  ] }] };
  const transcriptCompleteness = { state: "partial", reason: "provider limit" };
  const result = await readHarnessIssue(args, { ...deps, sessionRead: async () => ({
    ...transcript, items: [], evidence, transcriptCompleteness,
  }) });
  assert.equal(result.evidence.transcriptReference.referencesOnPage, 0);
  assert.deepEqual(result.evidence.providerToolReceipt, { scope: "session", activity: "observed", calls: [
    { turnId: "turn-1", id: "failed", status: "failed", exactIssueRead: false, issueMatch: "unknown" },
    { turnId: "turn-1", id: "unknown-issue", status: "succeeded", exactIssueRead: false, issueMatch: "unknown" },
    { turnId: "turn-1", id: "other-issue", status: "succeeded", exactIssueRead: false, issueMatch: "mismatch" },
    { turnId: "turn-1", id: "exact", status: "succeeded", exactIssueRead: true, issueMatch: "exact" },
  ] });
  assert.deepEqual(result.transcript.evidence, evidence);
  assert.deepEqual(result.transcript.transcriptCompleteness, transcriptCompleteness);
  const runEvidence = { scope: "run", turns: [], run: { runId: "run-1", toolCoverage: "partial",
    toolCalls: [{ id: "exact", name: tool, status: "succeeded", issue }] } };
  const run = await readHarnessIssue({ ...args, provider: "cursor-cloud", sessionId: "bc-deadbeef-2222-4444-8888-000000000001" }, { ...deps, sessionRead: async () => ({
    ...transcript, evidence: runEvidence,
  }) });
  assert.deepEqual(run.evidence.providerToolReceipt, { scope: "run", activity: "observed", calls: [
    { turnId: null, id: "exact", status: "succeeded", exactIssueRead: true, issueMatch: "exact" },
  ] });
  const counts = await readHarnessIssue({ ...args, view: "counts" }, { ...deps,
    issueRead: async (number, { includeBody }) => {
      assert.equal(includeBody, false);
      return { number, html_url: issueUrl, isPull: false, state: "open", body: "fixture-long-issue-context" };
    },
    sessionRead: async () => ({
      ...transcript, nextCursor: "page2", evidence: { scope: "run", turns: [{
        toolCoverage: "complete", toolCalls: [{ id: "elided", name: "mcp", status: "succeeded" }],
      }] },
    }),
  });
  assert.equal(counts.transcript.referencesOnPage, 1);
  assert.equal(counts.transcript.nextCursor, "page2");
  assert.equal(counts.evidence.providerToolReceipt.activity, "unknown");
  assert.equal(counts.transcript.evidence, undefined);
  assert.equal(counts.issue.bodyExcerpt, undefined);
});

test("issue transcript recovery and paging preserve the issue and named account", async () => {
  const issueNumber = 8679;
  const provider = "cursor-cloud";
  const account = "b";
  const sessionId = "bc-11111111-1111-1111-1111-111111111111";
  const request = { issueNumber, provider, account, sessionId };
  const deps = { origin, issueRead: async () => ({ number: issueNumber, html_url: issueUrl, isPull: false, state: "open" }) };
  const expired = await readHarnessIssue({ ...request, runId: "run-expired" }, { ...deps, sessionRead: async () => ({
    ok: false, error: "transcript_expired",
    next: { operation: "transcript", provider, account, sessionId, transcriptScope: "conversation", limit: 10 },
  }) });
  assert.equal(expired.ok, false);
  assert.equal(expired.issue.number, issueNumber);
  assert.equal(expired.evidence.issueRead.status, "succeeded");
  assert.deepEqual(expired.next, { ...request, transcriptScope: "conversation" });

  const read = async (args) => {
    assert.equal(args.account, account);
    assert.equal(args.sessionId, sessionId);
    assert.equal(args.runId, undefined);
    assert.equal(args.transcriptScope, "conversation");
    return {
      ok: true, account, source: "cursor-cloud-api", transcriptSource: "legacy-conversation",
      items: [{ role: "user", text: `private transcript detail ${issueUrl}` }],
      nextCursor: args.cursor ? null : "fixture-cursor",
      evidence: { scope: "conversation", turns: [] },
      transcriptCompleteness: { state: "partial", reason: "conversation_only" },
    };
  };
  const page = await readHarnessIssue(expired.next, { ...deps, sessionRead: read });
  assert.equal(page.transcript.referencesOnPage, 1);
  assert.equal(page.transcript.transcriptSource, "legacy-conversation");
  assert.equal(page.evidence.providerToolReceipt.activity, "unknown");
  assert.doesNotMatch(JSON.stringify(page), /private transcript detail/);
  assert.deepEqual(page.transcript.next, { ...expired.next, cursor: "fixture-cursor" });
  const last = await readHarnessIssue(page.transcript.next, { ...deps, sessionRead: read });
  assert.equal(last.transcript.next, undefined);
  assert.equal(last.transcript.nextCursor, null);

  const pinned = await readHarnessIssue(request, { ...deps, sessionRead: async () => ({
    ok: true, account, items: [], runId: "run-latest", nextCursor: "run-cursor",
  }) });
  assert.deepEqual(pinned.transcript.next, { ...request, runId: "run-latest", cursor: "run-cursor" });
  assert.equal((await readHarnessIssue({ ...expired.next, runId: "run-expired" }, deps)).error, "bad_args");
});
