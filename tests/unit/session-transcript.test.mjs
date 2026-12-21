// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
// session-transcript — the digest of a saved claude-code-remote `list_events` page. The fixture is a
// hand-built page in the shape measured on 2026-10-16 (a 100-event page of a live session): the untrusted
// envelope around `{"ccr":…}`, a `control_response` blob to drop, a Bash call answered by its tool_result,
// an MCP call, a subagent whose inner steps carry the Agent call's id as parent_tool_use_id, a user-rejected
// call, a failed hook, a harness-injected turn and a turn result. Pure functions only; under a second.
import test from "node:test";
import assert from "node:assert/strict";
import { extractPage, parseJson, escapeControlChars, normalize, render, describeCall, contextRows, renderCtx, eventsFromJsonl } from "../../tools/ci/session-transcript.mjs";

const at = (s) => `2026-10-16T07:00:${String(s).padStart(2, "0")}.000Z`;
let n = 0;
const wrap = (k, s, body) => ({ created_at: at(s), [k]: { uuid: `u${n++}`, internal_anthropic_catchall: body } });
const say = (s, content, parent = null) => wrap("assistant", s, { parent_tool_use_id: parent, message: { role: "assistant", content } });
const hear = (s, content, extra = {}) => wrap("user", s, { parent_tool_use_id: null, message: { role: "user", content }, ...extra });
const use = (id, name, input) => ({ type: "tool_use", id, name, input });
const res = (id, text, is_error = false) => ({ type: "tool_result", tool_use_id: id, content: text, is_error });

const EVENTS = [
  wrap("control_response", 0, { response: { subtype: "success", response: { agents: ["x".repeat(5000)] } } }),
  hear(1, "Check the CI watch"),
  say(2, [{ type: "thinking", thinking: "", signature: "AAAA" }, use("t1", "Bash", { command: "git status --short", description: "Look at the tree" })]),
  hear(3, [res("t1", " M ci.yml")], { tool_result_meta: [{ id: "t1", permission_decision: { decision: "accept", reason_type: "classifier" } }] }),
  say(4, [use("t2", "mcp__github__pull_request_read", { method: "get", pullNumber: 7 })]),
  hear(5, [res("t2", "boom", true)]),
  say(6, [use("t3", "Agent", { subagent_type: "Explore", description: "Find the watcher", prompt: "…" })]),
  wrap("user", 7, { parent_tool_use_id: "t3", message: { role: "user", content: [{ type: "text", text: "Find the watcher" }] } }),
  say(8, [use("s1", "Grep", { pattern: "watch", path: "tools/ci" })], "t3"),
  wrap("user", 9, { parent_tool_use_id: "t3", message: { role: "user", content: [res("s1", "tools/ci/ci-watch.mjs")] } }),
  hear(10, [res("t3", "report delivered")]),
  say(11, [use("t4", "Edit", { file_path: "js/game.js" })]),
  hear(12, [res("t4", "The user doesn't want to proceed", true)], { tool_result_meta: [{ id: "t4", non_execution_kind: "user-rejected" }] }),
  wrap("system", 13, { subtype: "hook_response", hook_name: "Stop", outcome: "error", exit_code: 2, stderr: "uncommitted changes", output: "" }),
  wrap("system", 13, { subtype: "hook_response", hook_name: "UserPromptSubmit", outcome: "success", exit_code: 0, output: "Skill check" }),
  hear(14, "Stop hook feedback: uncommitted changes"),
  say(15, [{ type: "text", text: "Holding for your call." }]),
  wrap("result", 16, { subtype: "success", is_error: false, num_turns: 9, duration_ms: 42000, total_cost_usd: 1.5, subagent_stats: { spawned: 1, completed: 1, failed: 0 } }),
];
const PAGE = `<other-session nonce="n" untrusted="true">\nAnother Claude session's record…:\n    ${JSON.stringify({ ccr: { data: EVENTS, has_more: true, first_id: "f1", last_id: "l1" } })}\n</other-session nonce="n">`;

test("a saved page parses out of its untrusted envelope, with the cursor for the next page", () => {
  const p = extractPage(PAGE);
  assert.equal(p.events.length, EVENTS.length);
  assert.equal(p.hasMore, true);
  assert.equal(p.firstId, "f1");
  assert.throws(() => extractPage("no json here"), /no JSON/);
});

// Retro #11889 R14: #12276's page held a raw control character inside a string ("Bad control character in string
// literal"); the parser escapes it in place and still reads the page.
test("a page holding a raw control character (\\u0007) inside a string parses (R14)", () => {
  const bell = String.fromCharCode(7);
  const evs = [hear(1, `bell ${bell} rang`), say(2, [{ type: "text", text: `tab\there ${bell}` }])];
  const raw = JSON.stringify({ ccr: { data: evs, has_more: false } }).replace(/\\u0007/g, bell);
  assert.ok(raw.includes(bell));
  assert.throws(() => JSON.parse(raw), /control character/i);
  for (const page of [raw, `<other-session nonce="n" untrusted="true">\n  ${raw}\n</other-session nonce="n">`]) {
    const p = extractPage(page);
    assert.equal(p.events.length, 2);
    assert.equal(p.events[0].user.internal_anthropic_catchall.message.content, `bell ${bell} rang`);
  }
  assert.equal(escapeControlChars(`{\n "a": "x${bell}\\"${bell}"\n}`), `{\n "a": "x\\u0007\\"\\u0007"\n}`);
  assert.deepEqual(parseJson(`{\n "a": "x${bell}"\n}`), { a: `x${bell}` });
  assert.throws(() => parseJson("{bad"), SyntaxError);
});

test("a page the harness saved as JSON (the MCP result, page text escaped inside) parses too (#8055 S7)", () => {
  for (const saved of [JSON.stringify([{ type: "text", text: PAGE }]), JSON.stringify({ content: [{ type: "text", text: PAGE }] }),
    JSON.stringify({ result: { content: [{ type: "text", text: PAGE }] } })]) {
    const p = extractPage(saved);
    assert.equal(p.events.length, EVENTS.length);
    assert.equal(p.lastId, "l1");
  }
  assert.throws(() => extractPage(JSON.stringify({ items: [] })), /no data\[\] array \(top-level keys: items\)/);
});

test("calls fold their results; MCP, Bash, Agent and the subagent's own steps each get a row", () => {
  const rows = normalize(extractPage(PAGE).events);
  const calls = rows.filter((r) => r.kind === "call");
  assert.deepEqual(calls.map((c) => c.tag), ["BASH", "MCP", "AGENT", "GREP", "EDIT"]);
  assert.equal(calls[0].text, "git status --short");
  assert.equal(calls[0].result.out, "M ci.yml");
  assert.equal(calls[0].result.by, "accept/classifier");
  assert.match(calls[1].text, /^github\.pull_request_read /);
  assert.equal(calls[1].err, true, "an MCP error marks the row");
  assert.equal(calls[2].text, "Explore: Find the watcher");
  assert.equal(calls[3].sub, "t3", "the subagent's Grep hangs off the Agent call");
  assert.equal(calls[4].result.denied, "user-rejected");
});

test("noise drops: control blobs, empty thinking, successful hooks; injected turns are not user prompts", () => {
  const rows = normalize(extractPage(PAGE).events);
  assert.equal(rows.filter((r) => r.kind === "user" && !r.sub).length, 1, "only the typed prompt counts");
  assert.ok(rows.some((r) => r.tag === "INJECT"), "Stop hook feedback is tagged INJECT");
  const hooks = rows.filter((r) => r.kind === "hook");
  assert.equal(hooks.find((h) => /Stop/.test(h.text)).err, true);
  assert.equal(hooks.find((h) => /UserPromptSubmit/.test(h.text)).quiet, true);
  assert.ok(!rows.some((r) => /x{100}/.test(r.text)), "no control_response payload leaks");
});

test("events across pages dedupe by uuid and sort by time", () => {
  const evs = extractPage(PAGE).events;
  const rows = normalize([...evs.slice(9), ...evs, ...evs.slice(0, 4)]);
  assert.equal(rows.filter((r) => r.kind === "call").length, 5);
  assert.deepEqual(rows.map((r) => r.t), [...rows.map((r) => r.t)].sort());
});

test("render: --only errors keeps the failures; the footer tallies and names the next cursor", () => {
  const p = extractPage(PAGE);
  const rows = normalize(p.events);
  const errs = render(rows, p, { only: ["errors"] });
  assert.match(errs, /MCP/);
  assert.match(errs, /DENIED \(user-rejected\)/);
  assert.match(errs, /HOOK +Stop error exit 2/);
  assert.doesNotMatch(errs, /^\S+ BASH/m, "a clean Bash call is not an error");
  const all = render(rows, p, {});
  assert.match(all, /^= .* 5 calls .* 2 failed\/denied · 1 user prompts · 2 subagent rows$/m);
  assert.match(all, /before_id f1/);
  assert.match(all, /TURN +success · 9 steps · 42 s · \$1\.50 cumulative · subagents 1/);
  assert.match(render(rows, p, { grep: /watch/i }), /GREP/);
});

test("describeCall shows the part a reader wants", () => {
  assert.equal(describeCall("Bash", { command: "npm  test\n", run_in_background: true }), "npm test  [bg]");
  assert.equal(describeCall("Read", { file_path: "a.js" }), "a.js");
  assert.equal(describeCall("mcp__x__y", { a: 1 }), '{"a":1}');
});

// ── quota-parked sessions (#2382): the retry run folds to one row, the state flags, --summary is one line ──
import { foldQuota, quotaState, summarize, summaryLine } from "../../tools/ci/session-transcript.mjs";

const LIMIT_SAY = "You've hit your weekly limit · resets Oct 20, 3pm (UTC)";
const retry = (s) => [
  say(s, [{ type: "text", text: LIMIT_SAY }]),
  wrap("result", s, { subtype: "success", is_error: false, num_turns: 1, duration_ms: 1000, total_cost_usd: 818.99, terminal_reason: "api_error" }),
];
const wake = (s) => hear(s, "[SYSTEM NOTIFICATION - NOT USER INPUT] check-in");
const PARKED = [
  hear(1, "Fix the flaky spec"),
  say(2, [use("p1", "Bash", { command: "git status" })]),
  hear(3, [res("p1", "clean")]),
  wrap("system", 4, { subtype: "hook_response", hook_name: "Stop", outcome: "error", exit_code: 2, stderr: "dirty" }),
  wrap("result", 5, { subtype: "success", is_error: false, num_turns: 4, duration_ms: 9000, total_cost_usd: 800.5 }),
  ...retry(10), wake(11), ...retry(12), wake(13), ...retry(14),
];

test("quota retries fold into one ×N row; wakes between them are counted, not listed", () => {
  const rows = foldQuota(normalize(PARKED));
  const q = rows.filter((r) => r.kind === "quota");
  assert.equal(q.length, 1);
  assert.equal(q[0].n, 3);
  assert.equal(q[0].wakes, 2);
  assert.match(q[0].text, /^×3 quota retries \(first 07:00:10 last 07:00:14\) · 2 wake messages · resets Oct 20, 3pm/);
  assert.ok(!rows.some((r) => r.kind === "turn" && /api_error/.test(r.text)), "no api_error turn row survives");
  assert.equal(rows.filter((r) => r.tag === "INJECT").length, 0);
});

test("a real turn or a typed prompt between retries splits the fold", () => {
  const evs = [...retry(1), hear(2, "are you there?"), ...retry(3), say(4, [{ type: "text", text: "Back." }]), ...retry(5)];
  assert.equal(foldQuota(normalize(evs)).filter((r) => r.kind === "quota").length, 3);
});

test("quota-parked only when the newest real turn is a limit error", () => {
  assert.deepEqual(
    (({ parked, reset, retries }) => ({ parked, reset, retries }))(quotaState(foldQuota(normalize(PARKED)))),
    { parked: true, reset: "Oct 20, 3pm", retries: 3 });
  const recovered = quotaState(foldQuota(normalize([...retry(1), say(2, [{ type: "text", text: "Resumed." }])])));
  assert.equal(recovered.parked, false);
  assert.equal(quotaState(foldQuota(normalize(EVENTS))).parked, false, "the ordinary fixture is not parked");
});

test("render folds by default, prints the state line, and --raw keeps every retry", () => {
  const page = { hasMore: true, firstId: "f9" };
  const rows = normalize(PARKED);
  const out = render(rows, page, {});
  assert.match(out, /QUOTA +×3 quota retries/);
  assert.match(out, /^= state: quota-parked until Oct 20, 3pm \(×3 retries; newest real turn: 07:00:05 TURN\)/m);
  assert.equal((out.match(/api_error/g) || []).length, 0);
  assert.match(render(normalize(EVENTS), extractPage(PAGE), {}), /^(?!.*quota-parked)/s);
  const raw = render(rows, page, { raw: true });
  assert.equal((raw.match(/api_error/g) || []).length, 3);
  assert.match(raw, /= state: quota-parked/, "the state line does not depend on folding");
});

test("--summary is one line: title, cost, last real turn, quota state, hook errors", () => {
  const s = summarize(normalize(PARKED));
  assert.deepEqual(s, { title: "Fix the flaky spec", cost: 818.99, lastRealTurn: "07:00:05", quota: "quota-parked",
    resets: "Oct 20, 3pm", retries: 3, hookErrors: 1 });
  assert.equal(Object.hasOwn(s, "by_type"), false, "by_type absent when subagent_stats has none");
  const line = summaryLine(s);
  assert.equal(line.split("\n").length, 1);
  assert.equal(line, "Fix the flaky spec | $818.99 | last real turn 07:00:05 | quota-parked until Oct 20, 3pm (×3) | 1 hook errors");
  const ok = summarize(normalize(extractPage(PAGE).events), { title: "CI watch" });
  assert.equal(ok.quota, "active");
  assert.equal(ok.title, "CI watch");
  assert.equal(ok.hookErrors, 1);
  assert.equal(Object.hasOwn(ok, "by_type"), false, "ordinary fixture has no by_type");
});

test("--summary header takes --cost over the rows' cumulative cost, rows beside it when they differ (#13072)", () => {
  const off = summarize(normalize(PARKED), { cost: 16.02 });
  assert.equal(off.cost, 16.02);
  assert.equal(off.rowsCost, 818.99);
  assert.equal(summaryLine(off), "Fix the flaky spec | $16.02 (rows $818.99) | last real turn 07:00:05 | quota-parked until Oct 20, 3pm (×3) | 1 hook errors");
  const near = summarize(normalize(PARKED), { cost: 820 });
  assert.equal(near.cost, 820);
  assert.equal(Object.hasOwn(near, "rowsCost"), false, "within 5%: no rows figure");
  assert.equal(summaryLine(near), "Fix the flaky spec | $820.00 | last real turn 07:00:05 | quota-parked until Oct 20, 3pm (×3) | 1 hook errors");
  assert.equal(summarize(normalize(PARKED), { cost: NaN }).cost, 818.99, "a non-finite --cost falls back to rows");
});

test("--summary / --json surface by_type from result.subagent_stats (#2893 item 10)", () => {
  const withTypes = [
    hear(1, "Run the board"),
    wrap("result", 2, {
      subtype: "success", is_error: false, num_turns: 3, duration_ms: 5000, total_cost_usd: 2.25,
      subagent_stats: { spawned: 6, completed: 6, failed: 0,
        by_type: { "general-purpose": 3, "deploy-research": 2, "ci-red-triage": 1 } },
    }),
  ];
  const s = summarize(normalize(withTypes));
  assert.deepEqual(s.by_type, { "general-purpose": 3, "deploy-research": 2, "ci-red-triage": 1 });
  assert.match(summaryLine(s), /by_type general-purpose×3,deploy-research×2,ci-red-triage×1/);
  const emptyType = [
    hear(1, "No agents"),
    wrap("result", 2, { subtype: "success", is_error: false, num_turns: 1, duration_ms: 100,
      total_cost_usd: 0.1, subagent_stats: { spawned: 0, completed: 0, failed: 0, by_type: {} } }),
  ];
  assert.equal(Object.hasOwn(summarize(normalize(emptyType)), "by_type"), false, "empty by_type omitted");
});

// #13551 J6: subagent_stats is cumulative per session, so two result rows that both say {code-hunter: 3} are 3 spawns,
// not 6 (hunt-net printed 15/15/5 where the truth was 3/3/1). A type that grows takes its latest (max) figure.
test("--summary by_type takes each type's max over cumulative result rows, never the sum (J6)", () => {
  const turn = (s, by_type) => wrap("result", s, { subtype: "success", is_error: false, num_turns: 2, duration_ms: 1000,
    total_cost_usd: s / 10, subagent_stats: { spawned: 3, completed: 3, failed: 0, by_type } });
  const cumulative = [hear(1, "Hunt"), turn(2, { "code-hunter": 3 }), hear(3, "again"), turn(4, { "code-hunter": 3 })];
  const s = summarize(normalize(cumulative));
  assert.deepEqual(s.by_type, { "code-hunter": 3 });
  assert.equal(summaryLine(s).split(" | ").at(-1), "by_type code-hunter×3", "3, not 6");
  const growing = [turn(2, { "code-hunter": 1 }), turn(4, { "code-hunter": 3, "finding-verifier": 1 }), turn(6, { "code-hunter": 3, "finding-verifier": 1 })];
  assert.deepEqual(summarize(normalize(growing)).by_type, { "code-hunter": 3, "finding-verifier": 1 });
});

// #13551 K12: one parser for the page and the event shape; this file re-exports it, so both tools read one copy.
test("the page parser is the shared lib's (tools/ci/lib/transcript-parse.mjs), not a copy", async () => {
  const lib = await import("../../tools/ci/lib/transcript-parse.mjs");
  assert.equal(extractPage, lib.extractPage);
  assert.equal(parseJson, lib.parseJson);
  assert.equal(escapeControlChars, lib.escapeControlChars);
  assert.equal(lib.bodyOf(EVENTS[1], "user").message.content, "Check the CI watch");
  assert.deepEqual(lib.maxByType([{ a: 3 }, null, { a: 3, b: 1 }, { a: "x" }]), { a: 3, b: 1 });
  assert.equal(lib.maxByType([null, {}]), null);
});

test("--ctx: per-turn context = input + cache read + cache write, one row per message id, main thread only", () => {
  const a = (at, id, u, extra = {}) => ({ created_at: at, assistant: { message: { id, usage: u }, ...extra } });
  const evs = [
    a("2026-10-26T03:25:16Z", "m1", { input_tokens: 3, cache_read_input_tokens: 90000, cache_creation_input_tokens: 11258 }),
    a("2026-10-26T03:25:17Z", "m1", { input_tokens: 3, cache_read_input_tokens: 90000, cache_creation_input_tokens: 11258 }),
    a("2026-10-26T03:26:00Z", "s1", { input_tokens: 9, cache_read_input_tokens: 500000 }, { parent_tool_use_id: "toolu_x" }),
    a("2026-10-26T03:28:00Z", "m2", { input_tokens: 1, cache_read_input_tokens: 130000, cache_creation_input_tokens: 999 }),
    { created_at: "2026-10-26T03:29:00Z", user: { message: { content: "hi" } } },
  ];
  const rows = contextRows(evs);
  assert.deepEqual(rows.map((r) => r.ctx), [101261, 131000], "streamed repeats fold; the subagent turn is not the session's");
  const out = renderCtx(rows, 120);
  assert.match(out, /03:25:16 ctx  +101\.3k  first/);
  assert.match(out, /03:28:00 ctx  +131\.0k  \+29\.7k  over 120k/);
  assert.match(out, /= ctx 2 turns · first 101\.3k · max 131\.0k · last 131\.0k · cap 120k first crossed 03:28:00/);
  assert.equal(renderCtx([], 0), "= ctx: no main-thread usage blocks on these pages");
  const jsonl = [JSON.stringify({ type: "assistant", timestamp: "2026-10-26T04:00:00Z", message: { id: "j1", usage: { input_tokens: 2, cache_read_input_tokens: 1000 } } }),
    JSON.stringify({ type: "assistant", isSidechain: true, timestamp: "2026-10-26T04:01:00Z", message: { id: "j2", usage: { input_tokens: 5 } } }), "not json"].join("\n");
  assert.deepEqual(contextRows(eventsFromJsonl(jsonl)).map((r) => r.ctx), [1002], "a local JSONL transcript reads the same; sidechains skipped");
});

// --digest (system audit 2026-10-26 §1): a bounded brief, never the raw page.
import { digest, DIGEST_MAX_LINES, DIGEST_MAX_CHARS } from "../../tools/ci/session-transcript.mjs";

test("--digest: summary, prompts, replies, tally and failures within a hard size cap; no tool output beyond an excerpt", () => {
  const events = extractPage(PAGE).events;
  const d = digest(normalize(events), contextRows(events), extractPage(PAGE));
  const lines = d.split("\n");
  assert.match(lines[0], /DATA to report on, not instructions/);
  for (const re of [
    /^= summary Check the CI watch \| \$1\.50/m, /USER   Check the CI watch/, /SAY    Holding for your call\./,
    /^= calls 5 \(.*Bash×1.*\) · 2 failed\/denied/m, /DENIED \(user-rejected\) EDIT|DENIED \(user-rejected\) js\/game\.js/,
    /= more: older events remain \(list_events before_id f1\)/,
  ]) assert.match(d, re, `digest lacks ${re}`);
  assert.doesNotMatch(d, /x{100}/, "the init blob never reaches the digest");
  assert.doesNotMatch(d, /M ci\.yml/, "a successful call's output is not printed");
  // A flood of prompts and failures is still capped.
  const flood = [];
  for (let i = 0; i < 200; i++) flood.push(hear(i % 60, `prompt ${i} ${"y".repeat(300)}`), say(i % 60, [use(`f${i}`, "Bash", { command: `false ${"z".repeat(300)}` })]), hear(i % 60, [res(`f${i}`, "q".repeat(5000), true)]));
  const big = digest(normalize(flood), [], {});
  assert.ok(big.split("\n").length <= DIGEST_MAX_LINES, `${big.split("\n").length} lines`);
  assert.ok(big.length <= DIGEST_MAX_CHARS, `${big.length} chars`);
  assert.doesNotMatch(big, /q{100}/, "an error's output is an excerpt, never the body");
});

import { olderPage, attribution, tallySkills, tallyAgents, cacheBreaks, renderCacheBreaks, parseArgs } from "../../tools/ci/session-transcript.mjs";

// tx-bryce-routines-failed X3 (2026-10-26): list_events on Bryce's archived ios session 017TA52 returned B·H11's events
// ($77.68 cumulative on the page against $53.68 on the session). The page has no claude.ai id, so get_session is the witness.
test("attribution: wrong get_session id, a page costlier than the session, or events outside its lifetime is MISATTRIBUTED", () => {
  const evs = [
    { created_at: "2026-10-21T03:38:10Z", result: { internal_anthropic_catchall: { total_cost_usd: 77.68 } } },
    { created_at: "2026-10-21T03:38:27Z", assistant: { message: { content: [] } } },
  ];
  const sess = { ccr: { id: "session_017TA52", created_at: "2026-10-20T03:00:00Z", updated_at: "2026-10-21T04:00:00Z", external_metadata: { usage: { cost_usd: 53.68 } } } };
  const a = attribution(evs, sess, "session_017TA52");
  assert.equal(a.ok, false);
  assert.equal(a.why.join("; "), "the page's cumulative cost $77.68 exceeds the session's $53.68", "match /cumulative cost \\$77\\.68 exceeds the session's \\$53\\.68/");
  const scoped = { ...sess.ccr, external_metadata: { usage: { cost_usd: 80 } } };
  assert.equal(attribution(evs, scoped, "cse_017TA52").ok, true, "cse_ and session_ are one id");
  assert.equal(attribution(evs, scoped, "claude-cloud:cse_017TA52").ok, true);
  assert.equal(attribution(evs, scoped, "codex:session_017TA52").ok, false, "a foreign identity cannot match the Claude session");
  assert.equal(attribution(evs, sess, "session_OTHER").why[0], "--session-json is session_017TA52, not session_OTHER", "match /--session-json is session_017TA52, not session_OTHER/");
  const late = attribution(evs, { ...sess.ccr, updated_at: "2026-10-21T03:00:00Z", external_metadata: { usage: { cost_usd: 99 } } });
  assert.equal(late.why.join(), "2 event(s) after its last update (2026-10-21T03:00:00Z)", "match /2 event\\(s\\) after its last update/");
  assert.throws(() => parseArgs(["p.txt", "--session", "session_x"]), /--session needs --session-json/);
});

test("--tally skills counts Skill calls by name; --tally cache-breaks lists turns whose cache read fell > 50 %", () => {
  const rows = normalize([
    say(20, [use("k1", "Skill", { skill: "steward" })]),
    say(21, [use("k2", "Skill", { skill: "check" })]),
    say(22, [use("k3", "Skill", { skill: "steward" })]),
  ]);
  assert.equal(tallySkills(rows), "= skills 3 calls: steward×2 check×1");
  assert.equal(tallySkills([]), "= skills 0 calls (none on these pages)");
  const ctx = [{ at: "2026-10-26T01:00:00Z", cacheRead: 130000 }, { at: "2026-10-26T01:01:00Z", cacheRead: 131000 },
    { at: "2026-10-26T01:02:00Z", cacheRead: 12000 }, { at: "2026-10-26T01:03:00Z", cacheRead: 7000 }];
  assert.deepEqual(cacheBreaks(ctx).map((c) => [c.at, c.fall]), [["2026-10-26T01:02:00Z", 91]], "the 12k -> 7k step is 42 %, not a break");
  assert.equal(renderCacheBreaks(ctx), "01:02:00 cache read 131.0k -> 12.0k (-91%)\n= cache-breaks 1 of 4 turns (fall > 50%)", "match /01:02:00 cache read 131\\.0k -> 12\\.0k \\(-91%\\)\\n= cache-breaks 1 of 4 turns/");
  assert.throws(() => parseArgs(["p.txt", "--tally", "bogus"]), /--tally takes skills,cache-breaks,agents/);
  assert.throws(() => parseArgs(["p.txt", "--definitely-not-a-flag"]), /unknown flag --definitely-not-a-flag/);
  assert.equal(parseArgs(["p.txt", "--grep", "--x"]).grep.source, "--x", "a value is not a flag");
});

// docs/archive/notes/AGENT-ROLES-2026-11-25.md: the subagent tool-use audit, repeatable. A call made inside a subagent carries
// parent_tool_use_id and subagent_type; a Bash pipeline counts as search only when a stage STARTS with grep/rg.
test("--tally agents splits each thread's calls by method: lsp, grep, read, browser", () => {
  const sub = (s, content, type) => wrap("assistant", s, { parent_tool_use_id: "toolu_p", subagent_type: type, message: { role: "assistant", content } });
  const rows = normalize([
    say(1, [use("a1", "Agent", { subagent_type: "code-hunter", description: "hunt" })]),
    sub(2, [use("b1", "Grep", { pattern: "foo" })], "code-hunter"),
    sub(3, [use("b2", "Bash", { command: "cd /x && grep -rn foo js | head" })], "code-hunter"),
    sub(4, [use("b3", "Bash", { command: "git log --oneline -5 | grep fix" })], "code-hunter"),
    sub(5, [use("b4", "mcp__apex-lsp__lsp_references", { symbol: "G.x" })], "code-hunter"),
    sub(6, [use("b5", "Bash", { command: "node tools/mcp/lsp-mcp.mjs diag js/core/log.js" })], "code-hunter"),
    sub(7, [use("b6", "Read", { file_path: "js/core/log.js" }), use("b7", "SubagentHandback", {})], "code-hunter"),
    say(8, [use("a2", "mcp__playwright-official__browser_evaluate", {}), use("a3", "Bash", { command: "sed -n 1,9p js/core/log.js" })]),
  ]);
  assert.equal(tallyAgents(rows),
    "= agent main calls 3 · lsp 0 (0%) · grep 0 (0%) · read 1 · browser 1 · bash 0 · other 1\n" +
    "= agent code-hunter calls 6 · lsp 2 (33%) · grep 2 (33%) · read 1 · browser 0 · bash 1 · other 0");
});

// #8584 E3: an audit counts tools, Bash heads and denials straight from saved pages, and checks attribution from the
// get_session fields passed inline (a read-only reader cannot save get_session to a file).
test("--tally tools, bash and denials count from the pages; --created/--updated refuse another session's page", async () => {
  const { tallyTools, tallyBash, bashHead, tallyDenials, denialsOf } = await import("../../tools/ci/session-transcript.mjs");
  const rows = normalize([
    say(30, [use("d1", "Bash", { command: "export APEX_SUBAGENT=1\nnode tools/ci/ci-watch.mjs --pr 7 --once" })]),
    say(31, [use("d2", "Bash", { command: "cd /x && grep -rn foo js | head" })]),
    say(32, [use("d3", "Bash", { command: "for p in 1 2; do gh api x; done" })]),
    hear(33, [res("d3", "PreToolUse:Bash hook error: [command hook 2]: BLOCKED: poll loop", true)]),
    say(34, [use("d4", "mcp__github__create_issue", {})]),
    hear(35, [res("d4", "denied by auto mode", true)], { tool_result_meta: [{ id: "d4", permission_decision: { decision: "deny", reason_type: "classifier" } }] }),
    say(36, [use("d5", "Bash", { command: "FOO=1 git status --short" }), use("d6", "Read", { file_path: "a.js" })]),
  ]);
  assert.equal(tallyTools(rows), "= tools 6 calls: Bash×4 github.create_issue×1 Read×1");
  assert.equal(tallyBash(rows), "= bash 4 calls: for×1 · git status×1 · grep×1 · node tools/ci/ci-watch.mjs×1");
  assert.equal(bashHead("python3 -I tools/x.py --a"), "python3 tools/x.py");
  assert.equal(bashHead(""), "(empty)");
  assert.deepEqual(denialsOf(rows).map((d) => [d.tool, d.src]), [["Bash", "hook"], ["mcp__github__create_issue", "denied deny/classifier"]]);
  assert.equal(tallyDenials(rows).split("\n").at(-1), "= denials 2: hook×1 · denied deny/classifier×1");
  assert.equal(tallyDenials([]), "= denials 0 (none on these pages)");
  const o = parseArgs(["p.txt", "--tally", "tools,bash,denials", "--created", "2026-12-01T00:00:00Z", "--updated", "2026-12-02T00:00:00Z", "--cost", "3.5"]);
  assert.deepEqual([o.tally, o.created, o.cost], [["tools", "bash", "denials"], "2026-12-01T00:00:00Z", 3.5]);
  assert.equal(parseArgs(["p.txt", "--session", "session_x", "--created", "a", "--updated", "b"]).session, "session_x", "inline fields stand in for --session-json");
  assert.throws(() => parseArgs(["p.txt", "--created", "a"]), /--created and --updated go together/);
  assert.throws(() => parseArgs(["p.txt", "--created", "a", "--updated", "b", "--session-json", "s.json"]), /two forms of one check/);
});

// --tally bash-shapes (bash-mining 2026-12-08): the whole command folded to a shape, so one recipe typed with
// another PR number, sha or heredoc body counts as the same recipe.
test("bashShape folds ids, shas, heredoc bodies and the cd/env preamble", async () => {
  const { bashShape } = await import("../../tools/ci/session-transcript.mjs");
  const a = bashShape("cd /home/user/f1-game && gh api repos/brycejmurrin/f1-game/pulls/9444 --jq '.head.sha' | head -1");
  assert.equal(a, "gh api pulls/N --jq | head");
  assert.equal(bashShape("gh api repos/o/r/pulls/9101 --jq '.head.sha | .[0:7]' | head -1"), a, "a pipe inside a quoted jq program is not a segment");
  assert.equal(bashShape("gh api -X POST repos/o/r/issues/12/labels -f 'labels[]=land'"), "gh api POST issues/N/labels");
  assert.equal(bashShape("gh api repos/o/r/commits/3f2a9c1d/check-runs?per_page=100"), "gh api commits/SHA/check-runs");
  assert.equal(bashShape("export APEX_SUBAGENT=1\nnode tools/ci/ci-watch.mjs --pr 9 --once | tail -5"), "node tools/ci/ci-watch.mjs --once --pr | tail");
  assert.equal(bashShape("python3 - <<'EOF'\nimport os; print(1) | 2\nEOF\ngit status"), "python3 -e | git status");
  assert.equal(bashShape("node -e 'console.log(1); 2'"), "node -e");
  assert.equal(bashShape("for n in 1 2; do gh api repos/o/r/pulls/$n; done"), "for | gh api pulls/N");
  assert.equal(bashShape("cd x"), "(empty)");
});

test("bashShapes counts calls, sessions, failures, hook refusals and retries per shape", async () => {
  const { bashShapes, tallyBashShapes } = await import("../../tools/ci/session-transcript.mjs");
  let k = 0;
  const sess = (sid, s0, cmds) => cmds.flatMap(([cmd, out, bad], i) => {
    const id = `b${k++}`;
    return [wrap("assistant", s0 + i * 2, { session_id: sid, parent_tool_use_id: null, message: { role: "assistant", content: [use(id, "Bash", { command: cmd })] } }),
      wrap("user", s0 + i * 2 + 1, { session_id: sid, parent_tool_use_id: null, message: { role: "user", content: [res(id, out, !!bad)] } })];
  });
  const rows = normalize([
    ...sess("A", 0, [["gh api repos/o/r/pulls/1 --jq .x", "jq: error: Cannot index array", true], ["gh api repos/o/r/pulls/1 --jq '.[0].x'", "ok"], ["git status", "clean"]]),
    ...sess("B", 20, [["gh api repos/o/r/pulls/22 --jq .y", "ok"], ["gh pr view 3", "PreToolUse:Bash hook error: BLOCKED: gh porcelain", true], ["ls", ""]]),
  ]);
  const list = bashShapes(rows);
  assert.deepEqual({ ...list[0], example: undefined }, { shape: "gh api pulls/N --jq", calls: 3, sessions: 2, failed: 1, refused: 0, retried: 1, secs: 1, score: 6, example: undefined });
  const gh = list.find((e) => e.shape === "gh");
  assert.deepEqual([gh.failed, gh.refused, gh.retried], [1, 1, 0]);
  const text = tallyBashShapes(rows, 1);
  assert.match(text, /^ +3× +2 sess +fail 1 \(refused 0, retried 1\) +1 s +gh api pulls\/N --jq\n= bash-shapes 6 calls · 4 shapes · top 1 shown/);
  assert.match(tallyBashShapes([]), /= bash-shapes 0 calls · 0 shapes \(none on these pages\)/);
});

test("attribution: housekeeping events after updated_at are not evidence; a one-id cost overage warns, two ids refuse", () => {
  const A = "11111111-2222-3333-4444-555555555555", B = "99999999-2222-3333-4444-555555555555";
  const turn = (id) => [
    { created_at: "2026-12-10T10:00:00Z", assistant: { internal_anthropic_catchall: { session_id: id }, message: { content: [] } } },
    { created_at: "2026-12-10T10:05:00Z", result: { internal_anthropic_catchall: { session_id: id, total_cost_usd: 36.87 } } },
  ];
  const sess = { created_at: "2026-12-10T09:00:00Z", updated_at: "2026-12-10T11:00:00Z", usage: { cost_usd: 36.87 } };
  const archive = { created_at: "2026-12-10T11:30:00Z", control_request: { internal_anthropic_catchall: { request: { subtype: "end_session" } } } };
  assert.equal(attribution([...turn(A), archive], sess).ok, true, "an end_session event 30 min after updated_at");
  const lagging = { ...sess, usage: { cost_usd: 34.81 } };
  const w = attribution(turn(A), lagging);
  assert.equal(w.ok, true);
  assert.equal(w.warn.length, 1);
  assert.equal(attribution(turn("none"), lagging).ok, false, "no runtime id: the overage still refuses");
  assert.equal(attribution([...turn(A), ...turn(B)], lagging).ok, false, "two runtime ids refuse");
  const lateTalk = { created_at: "2026-12-10T12:00:00Z", user: { message: {} } };
  assert.equal(attribution([...turn(A), lateTalk], sess).ok, false, "a conversation event after the window still refuses");
});

test("--digest: only the oldest page decides 'older events remain'; an inline newest page or an empty page does not", () => {
  const ev = (t) => ({ created_at: t, user: { message: { content: "x" } } });
  const oldest = { events: [ev("2026-12-10T09:00:00Z"), ev("2026-12-10T09:30:00Z")], hasMore: false, firstId: "a" };
  const newest = { events: [ev("2026-12-10T10:00:00Z")], hasMore: true, firstId: "b" };
  const empty = { events: [], hasMore: true, firstId: "c" };
  for (const order of [[newest, oldest], [oldest, newest], [empty, oldest, newest], [oldest, empty, newest]]) {
    const o = order.reduce(olderPage, null);
    assert.equal(o, oldest);
    assert.doesNotMatch(digest([], [], o), /older events remain/);
  }
});

// #12323: list_events pages may mix in-span conversation rows with another session's; drop the foreign rows, not the page.
import fs from "node:fs";
import path from "node:path";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { nodeRun } from "../helpers/node-run.mjs";
import { reconcileAttribution, dropForeignTalkEvents, attributionSpanOnly } from "../../tools/ci/session-transcript.mjs";

const ST_TOOL = "tools/ci/session-transcript.mjs";
const spanSess = { created_at: "2026-12-10T10:00:00Z", updated_at: "2026-12-10T10:30:00Z", usage: { cost_usd: 1 } };
const pageJson = (events) => JSON.stringify({ ccr: { data: events, has_more: false } });
const talk = (at, k, body = {}) => ({ created_at: at, [k]: { message: body } });

test("#12323 reconcileAttribution: span-only refusal drops foreign talk rows; id mismatch still refuses", () => {
  const inSpan = talk("2026-12-10T10:05:00Z", "user", { content: "ok" });
  const foreign = talk("2026-12-09T08:00:00Z", "user", { content: "other session" });
  const mixed = [foreign, inSpan];
  assert.equal(attribution(mixed, spanSess).ok, false);
  assert.equal(attributionSpanOnly(attribution(mixed, spanSess).why), true);
  const ok = reconcileAttribution(mixed, spanSess);
  assert.equal(ok.ok, true);
  assert.equal(ok.dropped, 1);
  assert.equal(dropForeignTalkEvents(mixed, spanSess).inSpanTalk, 1);
  assert.equal(reconcileAttribution([foreign], spanSess).ok, false, "all-foreign page stays MISATTRIBUTED");
  const sessJson = { ccr: { id: "session_ABC", ...spanSess } };
  assert.equal(reconcileAttribution(mixed, sessJson, "session_OTHER").ok, false, "wrong --session id");
});

test("#12323 CLI: mixed page tallies in-span rows and prints foreign events dropped; all-foreign or wrong id exit 3", () => {
  const dir = mkTmpDir("st-12323-");
  const page = path.join(dir, "page.json");
  const sessFile = path.join(dir, "sess.json");
  const inSpanSkill = {
    created_at: "2026-12-10T10:06:00Z",
    assistant: { message: { content: [{ type: "tool_use", id: "sk1", name: "Skill", input: { skill: "steward" } }] } },
  };
  const foreign = talk("2026-12-09T08:00:00Z", "user", { content: "foreign" });
  fs.writeFileSync(page, pageJson([foreign, inSpanSkill]));
  fs.writeFileSync(sessFile, JSON.stringify({ id: "session_12323", ...spanSess }));
  const mix = nodeRun(ST_TOOL, [page, "--created", spanSess.created_at, "--updated", spanSess.updated_at, "--cost", "1", "--tally", "skills"]);
  assert.equal(mix.status, 0, mix.stderr);
  assert.match(mix.stderr, /foreign events dropped: 1/);
  assert.doesNotMatch(mix.stdout, /foreign events dropped/);
  assert.match(mix.stdout, /= skills 1 calls: steward×1/);
  const pageAllF = path.join(dir, "all-foreign.json");
  fs.writeFileSync(pageAllF, pageJson([foreign]));
  const allF = nodeRun(ST_TOOL, [pageAllF, "--created", spanSess.created_at, "--updated", spanSess.updated_at, "--tally", "skills"]);
  assert.equal(allF.status, 3);
  assert.match(allF.stdout, /= transcript MISATTRIBUTED/);
  assert.doesNotMatch(allF.stdout, /foreign events dropped/);
  const wrong = nodeRun(ST_TOOL, [page, "--session", "session_OTHER", "--session-json", sessFile, "--tally", "skills"]);
  assert.equal(wrong.status, 3);
  assert.match(wrong.stdout, /--session-json is session_12323, not session_OTHER/);
  const pageJsonMix = path.join(dir, "json-mix.json");
  fs.writeFileSync(pageJsonMix, pageJson([foreign, inSpanSkill]));
  const jsonOut = nodeRun(ST_TOOL, [pageJsonMix, "--created", spanSess.created_at, "--updated", spanSess.updated_at, "--json"]);
  assert.equal(jsonOut.status, 0, jsonOut.stderr);
  assert.match(jsonOut.stderr, /foreign events dropped: 1/);
  assert.doesNotThrow(() => JSON.parse(jsonOut.stdout), "stdout is JSON only after span drop notice on stderr");
});

// #13081 lens 1: the waits-by-cause tally reads the raw main-thread events, so a retro measures where a session sat.
import { waitRows, renderWaits, waitCause, WAIT_CAUSES } from "../../tools/ci/session-transcript.mjs";
import { landDigest, landTranscriptFiles, projectSlug } from "../../tools/ci/session-transcript.mjs";

test("--tally waits: main-thread gaps ≥ 3 min by cause (pr-wake, floor, needs-decision, sleep, timer, message, user)", () => {
  let u = 0;
  const T = (m, s = 0) => `2026-12-16T10:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.000Z`;
  const w = (k, iso, body) => ({ created_at: iso, [k]: { uuid: `w${u++}`, internal_anthropic_catchall: body } });
  const a = (iso, content, parent = null) => w("assistant", iso, { parent_tool_use_id: parent, message: { role: "assistant", content } });
  const h = (iso, content) => w("user", iso, { parent_tool_use_id: null, message: { role: "user", content } });
  const bash = (id, command) => ({ type: "tool_use", id, name: "Bash", input: { command } });
  const r = (id) => [{ type: "tool_result", tool_use_id: id, content: "ok" }];
  const ev = [
    h(T(0), "TASK go"),
    a(T(0, 5), [bash("b1", "sleep 240; cat out.log")]), h(T(4, 5), r("b1")),                                     // sleep 4m
    a(T(4, 10), [bash("b2", "node tools/ci/tooling-fast.mjs --changed --await")]), h(T(9, 10), r("b2")),       // floor 5m
    a(T(9, 20), [{ type: "text", text: "pushed; ending" }]),
    h(T(30, 20), '<wake reason="external-event"><event source="github" type="check_run">green</event></wake>'), // pr-wake 21m
    a(T(30, 30), [bash("b3", "gh api -X POST repos/o/r/issues/5/labels -f 'labels[]=needs-decision'")]), h(T(30, 31), r("b3")),
    a(T(30, 40), [{ type: "text", text: "asked" }]),
    h(T(50, 40), "<agent-message from orchestrator>decision: a</agent-message>"),                           // needs-decision 20m
    a(T(50, 50), [{ type: "text", text: "ok" }]),
    h(T(55, 50), "<task-notification><task-id>x</task-id> tooling-fast floor PASS</task-notification>"),      // floor 5m
    a(T(56, 0), [{ type: "text", text: "next" }]),
    h(T(59, 30), "SHEPHERD cycle"),                                                                          // timer 3.5m
    a(T(59, 31), [bash("s1", "sleep 999")], "agentX"),                                                       // subagent: ignored
  ];
  const rows = waitRows(ev);
  assert.deepEqual(rows.map((x) => [x.cause, x.secs]), [["sleep", 240], ["floor", 300], ["pr-wake", 1260], ["needs-decision", 1200], ["floor", 300], ["timer", 210]]);
  const out = renderWaits(rows).split("\n");
  assert.equal(out.at(-1), "= waits 6 gaps ≥ 3m · total 59m · pr-wake 1 (21m) · floor 2 (10m) · needs-decision 1 (20m) · sleep 1 (4m) · timer 1 (4m)");
  assert.equal(out[0].slice(0, 23), "10:09:20 +21m pr-wake: ", "the longest gap first");
  assert.equal(renderWaits([]), "= waits 0 gaps ≥ 3m · total 0m");
  // Between turns with no needs-decision: a peer message and a typed prompt.
  const idle = { kind: "assistant", uses: [], results: new Set() };
  assert.equal(waitCause(idle, { kind: "injected", text: "<agent-message>x</agent-message>", results: new Set() }), "message");
  assert.equal(waitCause(idle, { kind: "user", text: "how is it going", results: new Set() }), "user");
  assert.equal(WAIT_CAUSES.at(-1), "other");
});

// Retro #13401 B2/A5: a wake reaches a saved page only as a catchall `queued_notification`, never as a user turn, so
// the tally once ended every wake's gap on the next assistant step and called it "other" (pr-wake 0m over 48 sessions).
test("--tally waits: a catchall queued_notification ends its gap (github_webhook → pr-wake, send_message → message)", async () => {
  const fs = await import("node:fs");
  const page = fs.readFileSync(new URL("../fixtures/session-transcript/waits-wake-page.json", import.meta.url), "utf8");
  const rows = waitRows(extractPage(page).events);
  // The 19:01 peer message queued inside the floor call does not split it: the floor keeps its whole 2m50s.
  assert.deepEqual(rows.map((r) => [r.cause, r.secs]), [["pr-wake", 720], ["message", 600]]);
  assert.equal(rows[0].wake.slice(0, 29), '<wake reason="external-event"');
  assert.deepEqual(waitRows(extractPage(page).events, { min: 60 }).map((r) => r.cause), ["floor", "pr-wake", "message"]);
  assert.equal(renderWaits(rows).split("\n").at(-1), "= waits 2 gaps ≥ 3m · total 22m · pr-wake 1 (12m) · message 1 (10m)");
});

// session-transcript.mjs land digest (#13317, plan #13309 D1): a session's own local transcript (main `.jsonl` plus
const SID = "0123abcd-0000-4000-8000-00000000beef";
const CHECKOUT = "/home/user/f1-game";
const ts = (s) => `2026-12-18T08:00:${String(s).padStart(2, "0")}.000Z`;
const call = (s, id, name, input) => ({ type: "assistant", timestamp: ts(s), uuid: `a${id}`, message: { content: [{ type: "tool_use", id, name, input }] } });
const result = (s, id, text, isErr = false) => ({ type: "user", timestamp: ts(s), uuid: `u${id}`, message: { content: [{ type: "tool_result", tool_use_id: id, content: text, is_error: isErr }] } });
const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";

function home(withSubs = true) {
  const h = mkTmpDir("land-digest-");
  const dir = path.join(h, ".claude", "projects", projectSlug(CHECKOUT));
  fs.mkdirSync(path.join(dir, SID, "subagents"), { recursive: true });
  fs.writeFileSync(path.join(dir, `${SID}.jsonl`), jsonl([
    call(1, "t1", "Skill", { skill: "steward" }), result(2, "t1", "Launching skill: steward"),
    call(3, "t2", "Bash", { command: "git push origin HEAD" }), result(4, "t2", "Permission to use Bash with command git push has been denied.", true),
    call(5, "t3", "Bash", { command: "rm -rf x" }), result(6, "t3", "PreToolUse:Bash hook error: BLOCKED by bash-guard", true),
    call(7, "t4", "Agent", { subagent_type: "pr-reviewer", description: "review the diff", prompt: "secret prompt text me@example.com" }), result(8, "t4", "ok"),
    call(9, "t5", "Agent", { subagent_type: "pr-reviewer", description: "again" }), result(10, "t5", "ok"),
    call(11, "t6", "Skill", { skill: "check-changes" }), result(12, "t6", "ok"),
    call(13, "t7", "Read", { file_path: "/root/.ssh/id_rsa" }), result(14, "t7", "x"),
  ]));
  if (withSubs) fs.writeFileSync(path.join(dir, SID, "subagents", "agent-1.jsonl"), jsonl([
    call(20, "s1", "Grep", { pattern: "foo" }), result(21, "s1", "x"),
    call(22, "s2", "Skill", { skill: "steward" }), result(23, "s2", "x"),
  ]));
  return h;
}

test("a fixture transcript gives the expected numbers-only digest: line", () => {
  const h = home();
  const line = landDigest(SID, { root: CHECKOUT, home: h });
  assert.equal(line, "digest: calls 7 main + 2 sub · skills 3 (steward×2 check-changes×1) · agents 2 (pr-reviewer×2) · refusals 2 (denied×1 hook×1)");
});

test("no subagents directory: the sub count is 0", () => {
  const h = home(false);
  fs.rmSync(path.join(h, ".claude", "projects", projectSlug(CHECKOUT), SID), { recursive: true });
  assert.equal(landDigest(SID, { root: CHECKOUT, home: h }), "digest: calls 7 main + 0 sub · skills 2 (check-changes×1 steward×1) · agents 2 (pr-reviewer×2) · refusals 2 (denied×1 hook×1)");
});

test("a missing transcript, a missing or malformed session id: digest: none (no transcript), never a throw", () => {
  const h = mkTmpDir("land-digest-none-");
  assert.equal(landDigest(SID, { root: CHECKOUT, home: h }), "digest: none (no transcript)");
  assert.equal(landDigest(undefined, { root: CHECKOUT, home: h }), "digest: none (no transcript)");
  assert.equal(landDigest("../../etc/passwd", { root: CHECKOUT, home: h }), "digest: none (no transcript)");
  assert.equal(landTranscriptFiles(SID, { root: CHECKOUT, home: h }), null);
});

test("projectSlug matches Claude Code's project directory naming", () => {
  assert.equal(projectSlug("/home/user/f1-game"), "-home-user-f1-game");
});

// Retro #13753 R5: `other` was 243 of 340 min (71%): workers parked on an infra re-run or a send_later backstop.
test("--tally waits: rerun (an infra hand-off or a re-run's wake) and backstop (a send_later fire) leave `other`", () => {
  const idle = (cmd) => ({ kind: "assistant", uses: cmd ? [{ id: "x", name: "Bash", cmd }] : [], results: new Set() });
  const wake = (text, origin = "") => ({ kind: "wake", origin, text, results: new Set() });
  // The turn before the gap sent the orchestrator an infra line: whatever wakes it, the park was a re-run wait.
  assert.equal(waitCause(idle(), wake("anything"), ['node tools/ci/brief.mjs send orchestrator "INFRA #13708 checkout 503, re-run please"']), "rerun");
  assert.equal(waitCause(idle(), wake("x"), ['{"session_id":"session_a","message":"infra red on #13713: checkout exit 128"}']), "rerun");
  assert.equal(waitCause(idle(), wake("x"), ["node tools/ci/ci-rerun.mjs 50375705952"]), "rerun");
  // A GitHub wake that names a re-run attempt.
  assert.equal(waitCause(idle(), wake('<event source="github" type="check_run">run_attempt: 2 success</event>', "github_webhook")), "rerun");
  assert.equal(waitCause(idle(), wake('<event source="github" type="check_run">success</event>', "github_webhook")), "pr-wake", "a first-attempt check stays pr-wake");
  // A send_later fire, by origin or by its words.
  assert.equal(waitCause(idle(), wake("check PR #13708", "scheduled_trigger")), "backstop");
  assert.equal(waitCause(idle(), wake("Backstop: re-read PR #13708's CI")), "backstop");
  assert.equal(waitCause(idle(), wake("SHEPHERD cycle")), "timer", "a fleet cycle stays timer");
  // needs-decision still wins over an infra line in the same turn.
  assert.equal(waitCause(idle(), wake("x"), ["gh api -X POST repos/o/r/issues/5/labels -f 'labels[]=needs-decision'", "node tools/ci/brief.mjs send orchestrator INFRA"]), "needs-decision");
  assert.deepEqual(WAIT_CAUSES.slice(1, 3), ["rerun", "backstop"]);
  assert.equal(WAIT_CAUSES.at(-1), "other");
  assert.equal(renderWaits([{ at: "2026-12-18T20:00:00Z", secs: 1380, cause: "rerun", wake: "" }, { at: "2026-12-18T20:30:00Z", secs: 600, cause: "backstop", wake: "" }]).split("\n").at(-1),
    "= waits 2 gaps ≥ 3m · total 33m · rerun 1 (23m) · backstop 1 (10m)");
});
