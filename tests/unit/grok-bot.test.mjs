// Grok Bot reads per account: env-derived aliases, the GrokBotService reader behind
// apex_harness_sessions {provider:"grok-bot"}, and the tools/ci/grok-bot.mjs CLI helpers.
import test from "node:test";
import assert from "node:assert/strict";
import { cursorKey, cursorKeyAliases } from "../../tools/lib/cursor-account-key.mjs";
import { harnessAccounts, listHarnessAccounts, validateHarnessWriteCredential } from "../../tools/mcp/apex-harness-accounts.mjs";
import { clearGrokBotTokens, entryRow, readGrokBot } from "../../tools/mcp/apex-harness-grokbot.mjs";
import { readHarnessSessions } from "../../tools/mcp/apex-harness-sessions.mjs";
import { chatMarkdown, parseArgs, readChat, readSetup, setupMarkdown, whoami } from "../../tools/ci/grok-bot.mjs";

const BOT = "d07154cb-0000-4000-8000-000000000001";
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64");
const entry = (seq, body, kind = body.kind) => ({ seq: String(seq), entryKind: kind, entryId: `e${seq}`, body: b64(body) });

function fakeApi({ entries = 60, agents = [{ agentId: BOT, id: "x", name: "DAD", kind: "GROK_BOT_AGENT_KIND_AGENT",
  visibility: "GROK_BOT_AGENT_VISIBILITY_OWNER", viewerIsOwner: true, createdAtMs: "1765000000000" }],
  instructions = "Be the orchestrator." } = {}) {
  const calls = [];
  const all = Array.from({ length: entries }, (_, i) => i % 2
    ? entry(i + 1, { kind: "message", role: "assistant", content: `reply ${i + 1}`, timestampMs: 1_765_000_000_000 + i })
    : entry(i + 1, { kind: "send-message", message: { type: "text", content: `ask ${i + 1}` }, timestampMs: 1_765_000_000_000 + i }));
  const fetchImpl = async (url, init) => {
    const { pathname } = new URL(url);
    const auth = init.headers.Authorization;
    const body = JSON.parse(init.body);
    calls.push({ pathname, auth, body });
    assert.equal(init.method, "POST");
    if (pathname === "/auth/exchange_user_api_key") {
      return auth === "Bearer key-a" ? Response.json({ accessToken: "session-a" }) : new Response("", { status: 401 });
    }
    assert.equal(auth, "Bearer session-a");
    const method = pathname.split("/").pop();
    if (method === "ListGrokBotAgents") {
      return Response.json({ agents });
    }
    if (method === "GetGrokBotAgentPage") return Response.json({ knowledge: { instructions } });
    if (method === "ListGrokBotAgentSkills") return Response.json({ skills: [{ name: "triage", description: "Triage", body: "steps" }] });
    if (method === "ListGrokBotAgentRoutines") {
      return Response.json({ routines: [{ name: "nightly", schedule: "0 3 * * *", recordJson: JSON.stringify({ isEnabled: false, prompt: "p" }) }] });
    }
    if (method === "ListGrokBotTranscriptEntries") {
      const before = body.beforeSeq ? Number(body.beforeSeq) : Infinity;
      const page = all.filter((row) => Number(row.seq) < before).slice(-body.limit).reverse();
      return Response.json({ entries: page });
    }
    return new Response("", { status: 404 });
  };
  return { calls, fetchImpl };
}

test("CURSOR_API_TOKEN_<ALIAS> and CURSOR_API_KEY_<ALIAS> become account aliases; explicit entries win", () => {
  const env = { CURSOR_API_TOKEN_A: "key-a", CURSOR_API_TOKEN_B: "key-b", CURSOR_API_KEY_WORK: "w", CURSOR_API_TOKEN_EMPTY: " ",
    GROK_API_TOKEN_A: "xai-model-key" };
  assert.deepEqual([...cursorKeyAliases(env).keys()], ["work", "a", "b"]);
  assert.deepEqual(cursorKey(env, "a"), { name: "CURSOR_API_TOKEN_A", key: "key-a" });
  assert.deepEqual(cursorKey(env), { name: null, key: null });
  const config = harnessAccounts({ ...env, APEX_HARNESS_ACCOUNTS: JSON.stringify({ "grok-cloud": { a: { keyEnv: "GROK_API_TOKEN_A" } } }) });
  assert.equal(config.ok, true);
  assert.deepEqual(config.registry["grok-cloud"].a, { keyEnv: "GROK_API_TOKEN_A" });
  assert.deepEqual(config.registry["grok-bot"].b, { keyEnv: "CURSOR_API_TOKEN_B" });
  assert.deepEqual(listHarnessAccounts(config, "cursor-cloud", env).map((row) => row.account), ["a", "b", "work"]);
  assert.equal(validateHarnessWriteCredential(env, "key-a").error, "credential_scope_required");
  assert.deepEqual(harnessAccounts({}).registry, {});
});

test("entry bodies decode to user, assistant and system rows", () => {
  assert.deepEqual(entryRow(entry(3, { kind: "send-message", message: { content: "hi" }, timestampMs: 0 })),
    { id: "e3", seq: 3, kind: "send-message", role: "user", at: null, text: "hi" });
  const event = entryRow(entry(4, { kind: "event", event: { type: "automation", action: "ran", automationName: "nightly" } }));
  assert.equal(event.role, "system");
  assert.equal(event.text, "[event] automation ran nightly");
  assert.equal(entryRow({ seq: "5", entryKind: "voice-call", body: "%%" }).text, "[voice-call]");
});

test("apex_harness_sessions grok-bot lists, reads setup and pages a chat for the selected account", async () => {
  clearGrokBotTokens();
  const { calls, fetchImpl } = fakeApi();
  const ctx = { root: process.cwd(), env: { CURSOR_API_TOKEN_A: "key-a" }, fetchImpl };
  const read = (args) => readHarnessSessions({ provider: "grok-bot", account: "a", ...args }, ctx);

  const cap = await readHarnessSessions({ operation: "capabilities", provider: "grok-bot" }, ctx);
  assert.equal(cap.providers[0].configured, true);
  assert.deepEqual(cap.providers[0].accounts, [{ account: "a", configured: true }]);
  assert.equal((await readHarnessSessions({ operation: "list", provider: "grok-bot" }, ctx)).error, "scope_required");

  const list = await read({ operation: "list" });
  assert.equal(list.ok, true);
  assert.deepEqual(list.items.map(({ id, name, kind, owner }) => ({ id, name, kind, owner })), [{ id: BOT, name: "DAD", kind: "agent", owner: true }]);

  const status = await read({ operation: "status", sessionId: BOT });
  assert.equal(status.session.instructions, "Be the orchestrator.");
  assert.equal(status.session.instructionsTruncated, false);
  assert.deepEqual(status.session.skills, [{ name: "triage", description: "Triage" }]);
  assert.equal(status.session.routines[0].enabled, false);

  const first = await read({ operation: "transcript", sessionId: BOT, limit: 25, view: "messages" });
  assert.deepEqual([first.items[0].seq, first.items.at(-1).seq], [36, 60]);
  assert.equal(first.untrustedData, true);
  assert.equal((await read({ operation: "transcript", sessionId: BOT, cursor: first.nextCursor.replace(/.$/, "x") })).error, "account_cursor_mismatch");
  const second = await read({ operation: "transcript", sessionId: BOT, limit: 25, cursor: first.nextCursor });
  assert.deepEqual([second.items[0].seq, second.items.at(-1).seq], [11, 35]);
  const third = await read({ operation: "transcript", sessionId: BOT, limit: 25, cursor: second.nextCursor });
  assert.equal(third.items.length, 10);
  assert.equal(third.nextCursor, null);

  assert.equal((await read({ operation: "status", sessionId: "d07154cb-0000-4000-8000-0000000000ff" })).error, "session_not_found");
  assert.equal((await read({ operation: "status", sessionId: "bc-nope" })).error, "bad_args");
  assert.equal(calls.filter((call) => call.pathname === "/auth/exchange_user_api_key").length, 1, "session token is cached per key");
  assert.ok(calls.every((call) => !/Send|Create|Update|Delete|Run/.test(call.pathname)), "reads only");
});

test("Grok Bot list continuations reject stale snapshots and legacy offsets", async () => {
  clearGrokBotTokens();
  const secondId = "d07154cb-0000-4000-8000-000000000002";
  const thirdId = "d07154cb-0000-4000-8000-000000000003";
  const agents = [{ agentId: BOT }, { agentId: secondId }];
  const { fetchImpl, calls } = fakeApi({ agents });
  const context = { root: process.cwd(), env: { CURSOR_API_TOKEN_A: "key-a" }, fetchImpl };
  const args = { operation: "list", provider: "grok-bot", account: "a", limit: 1 };
  const first = await readHarnessSessions(args, context);
  assert.equal(first.items[0].id, BOT);
  assert.ok(first.nextCursor);
  const continuation = { ...args, cursor: first.nextCursor };
  const second = await readHarnessSessions(continuation, context);
  assert.equal(second.items[0].id, secondId);
  assert.equal(second.nextCursor, null);

  agents.unshift({ agentId: thirdId });
  const stale = await readHarnessSessions(continuation, context);
  assert.equal(stale.error, "stale_cursor");
  assert.equal(stale.message, "The bot list changed. Restart at the first page.");
  assert.equal((await readHarnessSessions(args, context)).items[0].id, thirdId);

  const before = calls.length;
  await assert.rejects(readGrokBot({ operation: "list", cursor: "1", selected: { key: "key-a" }, fetchImpl }),
    { code: "stale_cursor", message: "Restart the bot list at the first page." });
  assert.equal(calls.length, before, "legacy offsets are rejected before fetching");
});

test("Grok Bot status marks clipped instructions", async () => {
  clearGrokBotTokens();
  const instructions = "Follow the project plan. ".repeat(161);
  const { fetchImpl } = fakeApi({ instructions });
  const status = await readHarnessSessions({ operation: "status", provider: "grok-bot", account: "a", sessionId: BOT },
    { root: process.cwd(), env: { CURSOR_API_TOKEN_A: "key-a" }, fetchImpl });
  assert.equal(status.session.instructions, instructions.slice(0, 3999) + "…");
  assert.equal(status.session.instructionsTruncated, true);
});

test("a rejected key reports provider_auth_failed without echoing it", async () => {
  clearGrokBotTokens();
  const { fetchImpl } = fakeApi();
  const result = await readHarnessSessions({ operation: "list", provider: "grok-bot", account: "b" },
    { root: process.cwd(), env: { CURSOR_API_KEY_B: "wrong-key" }, fetchImpl });
  assert.equal(result.error, "provider_auth_failed");
  assert.ok(!JSON.stringify(result).includes("wrong-key"));
});

test("grok-bot CLI parses strictly and reads a whole chat oldest first", async () => {
  assert.deepEqual(parseArgs(["DAD", "--account", "B", "--all"]), { positional: ["DAD"], json: false, all: true, account: "b" });
  assert.throws(() => parseArgs(["--acount", "a"]), /unknown flag/);
  assert.throws(() => parseArgs(["--limit", "0"]), /positive integer/);
  clearGrokBotTokens();
  const { fetchImpl } = fakeApi({ entries: 450 });
  const { grokBotClient } = await import("../../tools/mcp/apex-harness-grokbot.mjs");
  const call = grokBotClient({ key: "key-a", fetchImpl });
  const rows = await readChat(call, BOT);
  assert.equal(rows.length, 450);
  assert.deepEqual([rows[0].seq, rows.at(-1).seq], [1, 450]);
  assert.equal((await readChat(call, BOT, { max: 30 })).length, 30);
  const md = chatMarkdown("DAD", rows.slice(0, 2)).split("\n");
  assert.deepEqual([md[0], md[4]], ["# DAD — chat (2 entries)", "ask 1"]);
});

test("grok-bot setup redacts secrets in description, instructions, skills and routine prompts", async () => {
  const leak = "ghp_" + "A".repeat(30);
  const replies = {
    GetGrokBotAgentPage: { knowledge: { instructions: `use ${leak}` } },
    ListGrokBotAgentSkills: { skills: [{ name: "s", description: `d ${leak}`, body: `b ${leak}`, source: "user" }] },
    ListGrokBotAgentRoutines: { routines: [{ name: "r", recordJson: JSON.stringify({ prompt: `p ${leak}` }) }] },
  };
  const setup = await readSetup(async (method) => replies[method], { agentId: BOT, name: "DAD", description: `x ${leak}` });
  const red = "<redacted:github-token>";
  assert.deepEqual([setup.description, setup.instructions, setup.skills[0].description, setup.skills[0].body, setup.routines[0].prompt],
    [`x ${red}`, `use ${red}`, `d ${red}`, `b ${red}`, `p ${red}`]);
  assert.equal(setupMarkdown(setup).includes(leak), false);
});

test("whoami maps each bound key to its account email without returning the key", async () => {
  const fetchImpl = async (url, { headers }) => {
    assert.equal(String(url), "https://api.cursor.com/v1/me");
    return headers.Authorization === "Bearer key-a" ? Response.json({ userEmail: "a@example.com", apiKeyName: "fleet" })
      : new Response("", { status: 401 });
  };
  const rows = await whoami({ CURSOR_API_TOKEN_A: "key-a", CURSOR_API_KEY_B: "bad" }, { fetchImpl });
  assert.deepEqual(rows, [
    { alias: "b", env: "CURSOR_API_KEY_B", error: "HTTP 401" },
    { alias: "a", env: "CURSOR_API_TOKEN_A", email: "a@example.com", keyName: "fleet" },
  ]);
  assert.deepEqual(await whoami({}, { account: "c", fetchImpl }), [{ alias: "c", env: null, error: "missing_credential" }]);
});

test("grok-bot post rejects a streamed body over 16 MiB without buffering it whole (#11489 m2)", async () => {
  clearGrokBotTokens();
  const { grokBotClient } = await import("../../tools/mcp/apex-harness-grokbot.mjs");
  const chunk = new Uint8Array(1024 * 1024).fill(0x20);
  let pulled = 0, cancelled = false;
  const fetchImpl = async (url) => {
    if (new URL(url).pathname === "/auth/exchange_user_api_key") return Response.json({ accessToken: "session-big" });
    return new Response(new ReadableStream({
      pull(controller) { pulled += 1; controller.enqueue(chunk); },
      cancel() { cancelled = true; },
    }));
  };
  await assert.rejects(grokBotClient({ key: "key-big", fetchImpl })("ListGrokBotAgents"), { code: "output_limit" });
  assert.ok(pulled <= 18, `stopped at the cap (${pulled} chunks)`);
  assert.equal(cancelled, true, "the stream is cancelled at the cap");
});

test("grok-bot post refuses redirects: a 302 maps to provider_error (#11489 m2)", async () => {
  clearGrokBotTokens();
  const { grokBotClient } = await import("../../tools/mcp/apex-harness-grokbot.mjs");
  const seen = [];
  // Like fetch: redirect:"error" rejects a redirect; anything else would follow it with the bearer attached.
  const fetchImpl = async (url, init) => {
    seen.push(init.redirect);
    if (init.redirect === "error") throw new TypeError("fetch failed: unexpected redirect");
    return Response.json({ accessToken: "followed" });
  };
  await assert.rejects(grokBotClient({ key: "key-302", fetchImpl })("ListGrokBotAgents"), { code: "provider_error" });
  assert.deepEqual(seen, ["error"]);
  const manual = async () => new Response(null, { status: 302, headers: { Location: "https://evil.example/" } });
  await assert.rejects(grokBotClient({ key: "key-302", fetchImpl: manual })("ListGrokBotAgents"), { code: "provider_error" });
});

test("grok-bot drops a rejected session token and re-exchanges once (#11489 m3)", async () => {
  clearGrokBotTokens();
  const { grokBotClient } = await import("../../tools/mcp/apex-harness-grokbot.mjs");
  let exchanges = 0;
  const methodAuth = [];
  const fetchImpl = async (url, init) => {
    if (new URL(url).pathname === "/auth/exchange_user_api_key") {
      exchanges += 1;
      return Response.json({ accessToken: `session-${exchanges}` });
    }
    methodAuth.push(init.headers.Authorization);
    return init.headers.Authorization === "Bearer session-1" ? new Response("", { status: 401 }) : Response.json({ agents: [] });
  };
  const call = grokBotClient({ key: "key-rot", fetchImpl });
  assert.deepEqual(await call("ListGrokBotAgents"), { agents: [] });
  assert.equal(exchanges, 2, "two exchange calls observed");
  assert.deepEqual(methodAuth, ["Bearer session-1", "Bearer session-2"]);
  assert.deepEqual(await call("ListGrokBotAgents"), { agents: [] });
  assert.equal(exchanges, 2, "the fresh token is cached");
});
