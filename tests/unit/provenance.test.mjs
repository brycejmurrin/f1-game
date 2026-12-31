// provenance — tools/ci/lib/provenance.mjs over the four fixtures in tests/fixtures/provenance/: a label event written
// through the Claude app (an agent, even as brycejmurrin), the same label clicked by Bryce (app null), a `decision:`
// comment by Bryce, and an agent's paraphrase of his words. No network: the readers take a fake client.
import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  OWNER, byOwner, actorOf, describeActor, isDecisionComment, labelEvents, ownerLabelEvents, newestLabelEvent, ownerSet,
  readIssueEvents, readIssueComments, PAGE_SIZE,
} from "../../tools/ci/lib/provenance.mjs";

const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`../fixtures/provenance/${name}.json`, import.meta.url), "utf8"));
const byApp = fixture("labeled-by-app"), byBryce = fixture("labeled-by-owner");
const decision = fixture("decision-comment"), paraphrase = fixture("paraphrase-comment");

test("byOwner: Bryce's own click passes; the same login through the Claude app does not; another login does not", () => {
  assert.equal(OWNER, "brycejmurrin");
  assert.equal(byOwner(byBryce), true);
  assert.equal(byOwner(byApp), false, "performed_via_github_app = claude is an agent write");
  assert.equal(byOwner({ ...byBryce, actor: { login: "someone-else" } }), false);
  assert.equal(byOwner(byBryce, "someone-else"), false, "the owner is a parameter");
  assert.equal(byOwner(null), false);
  assert.equal(byOwner(byBryce, ""), false, "no owner configured: nothing is a grant");
  assert.deepEqual([actorOf(byBryce), actorOf(decision), actorOf({})], ["brycejmurrin", "brycejmurrin", null]);
  assert.deepEqual([describeActor(byApp), describeActor(byBryce), describeActor(null)], ["brycejmurrin via app claude", "brycejmurrin", "unknown"]);
});

test("isDecisionComment: Bryce's `decision:` comment (any case, leading space) counts; an agent's paraphrase of his words does not", () => {
  assert.equal(isDecisionComment(decision), true);
  assert.equal(isDecisionComment({ ...decision, body: "  decision: yes" }), true);
  assert.equal(isDecisionComment(paraphrase), false, "an app write quoting Bryce is a relay, not a decision");
  assert.equal(isDecisionComment({ ...decision, body: "I think the decision: land" }), false, "mid-sentence is not the channel");
  assert.equal(isDecisionComment({ ...decision, performed_via_github_app: { slug: "claude" } }), false);
  const { performed_via_github_app: _gone, ...noField } = decision;
  assert.equal(isDecisionComment(noField), false, "a row without performed_via_github_app is not his");
  assert.equal(byOwner({ ...byBryce, performed_via_github_app: undefined }), false);
  assert.equal(isDecisionComment({ ...decision, updated_at: "2026-11-03T15:00:00Z" }), false, "an edited decision: comment is not a decision");
  assert.equal(isDecisionComment({ ...decision, updated_at: decision.created_at }), true, "updated_at = created_at is unedited");
});

test("label events: filtered by name, the owner's subset, the newest one, and ownerSet needs both the label and Bryce's own add", () => {
  const unlabeledByApp = { ...byApp, id: 20313, event: "unlabeled", created_at: "2026-11-03T15:00:00Z" };
  const other = { ...byBryce, id: 20314, label: { name: "hold" } };
  const events = [byApp, byBryce, other, unlabeledByApp, { event: "closed", actor: { login: "x" } }];
  assert.deepEqual(labelEvents(events, "priority").map((e) => e.id), [20311, 20312, 20313]);
  assert.deepEqual(ownerLabelEvents(events, OWNER, "priority").map((e) => e.id), [20312]);
  assert.equal(newestLabelEvent(events, "priority").id, 20313);
  assert.equal(newestLabelEvent(events, "missing"), null);
  assert.equal(ownerSet(["priority"], [byApp, byBryce], "priority"), true, "Bryce's add is the newest event");
  const laterByApp = { ...byApp, created_at: "2026-11-03T16:00:00Z" };
  assert.equal(ownerSet(["priority"], [byBryce, laterByApp], "priority"), false, "an agent re-added it after Bryce: not honoured");
  assert.equal(ownerSet(["priority"], [laterByApp, byBryce], "priority"), false, "created_at decides, not list order");
  assert.equal(ownerSet([{ name: "priority" }], [byBryce], "priority"), true, "API label objects");
  assert.equal(ownerSet([], [byBryce], "priority"), false, "the label is gone");
  assert.equal(ownerSet(["priority"], null, "priority"), false, "no events fetched: provenance unknown is not a grant");
  assert.equal(ownerSet(["priority"], [byApp], "priority"), false);
});

test("readIssueEvents / readIssueComments paginate through the injected client and surface its error", () => {
  const calls = [];
  const page = (n) => Array.from({ length: n }, (_, i) => ({ id: i }));
  const request = (p) => { calls.push(p); return { json: p.endsWith("page=1") ? page(PAGE_SIZE) : page(2) }; };
  const r = readIssueEvents("brycejmurrin/f1-game", 42, { request });
  assert.equal(r.events.length, PAGE_SIZE + 2);
  assert.deepEqual(calls, ["issues/42/events?per_page=100&page=1", "issues/42/events?per_page=100&page=2"], "the repo client's relative path for this repo");
  calls.length = 0;
  assert.equal(readIssueComments("other/repo", 7, { request }).comments.length, PAGE_SIZE + 2);
  assert.equal(calls[0], "https://api.github.com/repos/other/repo/issues/7/comments?per_page=100&page=1", "another repo goes by full URL");
  assert.deepEqual(readIssueEvents("brycejmurrin/f1-game", 1, { request: () => ({ error: "HTTP 403" }) }), { error: "HTTP 403" });
  assert.deepEqual(readIssueEvents("brycejmurrin/f1-game", 1, { request: () => ({ json: null }) }), { events: [] }, "a non-array body is an empty list");
  const full = () => ({ json: Array.from({ length: PAGE_SIZE }, (_, i) => ({ id: i })) });
  assert.deepEqual(readIssueEvents("brycejmurrin/f1-game", 1, { request: full, maxPages: 2 }), { error: "more than 2 pages of 100: the list is truncated" }, "a full last page fails closed");
});

// Corroboration (docs/notes/GATE-PROVENANCE-2026-12-03.md): unmarked agent writes — every `unlabeled` event, LAND_TOKEN
// train writes, Cursor's gh, Grok/DAD's connector, a Claude session holding a PAT — look exactly like byOwner. The
// shapes below are the measured ones (2026-12-01..03), with a fake time line.
import { scriptedShadow, byOwnerCorroborated, isAgentComment, SHADOW_WINDOW_MS, SHADOW_LEAD_MS } from "../../tools/ci/lib/provenance.mjs";

test("scriptedShadow: an agent's comment, an app write in the same burst, or an app-made create shadows an owner-looking event", () => {
  const at = (s) => new Date(Date.parse("2026-12-03T09:00:00Z") + s * 1000).toISOString().replace(".000Z", "Z");
  const click = { event: "labeled", label: { name: "priority" }, actor: { login: OWNER }, performed_via_github_app: null, created_at: at(0) };
  const com = (s, body, app = null) => ({ user: { login: OWNER }, performed_via_github_app: app, created_at: at(s), body });
  assert.equal(byOwner(click), true, "the measured gap: the bare marker reads every one of these as his");
  assert.equal(scriptedShadow(click, { comments: [] }), null, "no agent near it: his");
  assert.equal(byOwnerCorroborated(click, { comments: [] }), true);
  // Grok/DAD's connector posts unmarked (#7854 c7373806826): a prefix, not an app.
  assert.ok(scriptedShadow(click, { comments: [com(30, "Grok/DAD → orchestrator: re c7373780688, received.")] }));
  assert.ok(scriptedShadow(click, { comments: [com(5, "DAD receipt (1:33 AM PT): …")] }));
  assert.ok(scriptedShadow(click, { comments: [com(60, "body\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_")] }));
  assert.ok(scriptedShadow(click, { comments: [com(90, "plain words", { slug: "cursor" })] }));
  assert.equal(scriptedShadow(click, { comments: [com(-60, "orchestrator: needs config-ok, tap please")] }), null, "an agent's ASK a minute before his tap: still his");
  assert.equal(scriptedShadow(click, { comments: [com(SHADOW_WINDOW_MS / 1000 + 1, "orchestrator: later")] }), null, "outside the window");
  assert.ok(scriptedShadow(click, { comments: [com(-SHADOW_LEAD_MS / 1000, "orchestrator: adding priority")] }));
  assert.equal(scriptedShadow(click, { comments: [com(10, "looks good to me")] }), null, "his own plain comment does not shadow");
  // A script adds several labels at once: one app-marked event in the same second (the #8037 create shape).
  const burst = { ...click, label: { name: "lane:cursor" }, performed_via_github_app: { slug: "cursor" }, created_at: at(1) };
  assert.ok(scriptedShadow(click, { events: [click, burst], comments: [] }));
  // #8037: a PR created through the Cursor app, `deploy:red` (unmarked) 32 s later.
  const issue = { created_at: at(-32), performed_via_github_app: { slug: "cursor" } };
  assert.ok(scriptedShadow(click, { comments: [], issue }));
  assert.equal(scriptedShadow(click, { comments: [], issue: { ...issue, created_at: at(-3600) } }), null, "an hour after the create: his");
  assert.ok(scriptedShadow(click, { comments: null }), "unread comments: not a grant");
  assert.equal(byOwnerCorroborated({ ...click, performed_via_github_app: { slug: "claude" } }, { comments: [] }), false);
  assert.equal(isAgentComment(com(0, "claims #8188 — cloud:session_x")), true);
  assert.equal(isAgentComment(com(0, "UNOWNED #8376 abc1234")), true);
  assert.equal(isAgentComment(com(0, "Relayed decision (from Bryce, 1 AM): x")), true);
});

test("#10799: a Cursor worker's GH_TOKEN comment (`cursor:bc-…`, owner login, no app) shadows an owner-looking label event", () => {
  const at = (s) => new Date(Date.parse("2026-12-11T09:00:00Z") + s * 1000).toISOString().replace(".000Z", "Z");
  const click = { event: "labeled", label: { name: "needs-decision" }, actor: { login: OWNER }, performed_via_github_app: null, created_at: at(0) };
  const com = (s, body) => ({ user: { login: OWNER }, performed_via_github_app: null, created_at: at(s), body });
  const cursor = com(20, "cursor:bc-62039230-1a2b-4c3d-8e9f-0123456789ab added needs-decision: which compound?");
  assert.equal(isAgentComment(cursor), true);
  assert.ok(scriptedShadow(click, { comments: [cursor] }), "the cursor:bc- comment 20 s after shadows it");
  assert.equal(byOwnerCorroborated(click, { comments: [cursor] }), false, "the Cursor write is not his click");
  assert.ok(scriptedShadow(click, { comments: [com(5, "  cursor: releases the claim")] }), "bare cursor: prefix");
  assert.equal(scriptedShadow(click, { comments: [com(20, "Cursor looked fine on this one")] }), null, "his own sentence naming Cursor stays his");
  assert.equal(byOwnerCorroborated(click, { comments: [] }), true, "no agent near it: his");
});

test("a merge-train PR's owner-looking label event is never byOwnerCorroborated (LAND_TOKEN builder, #8075 row 16)", async () => {
  const { trainBody } = await import("../../tools/ci/merge-train.mjs");
  const { isTrainPr, TRAIN_BODY_MARK } = await import("../../tools/ci/lib/provenance.mjs");
  const body = trainBody({ base: "a".repeat(40), cars: [{ pr: 1, head: "b".repeat(40) }] });
  assert.ok(body.includes(TRAIN_BODY_MARK), "the builder's body carries the mark provenance reads");
  const ev = { event: "labeled", label: { name: "land" }, actor: { login: OWNER }, performed_via_github_app: null, created_at: "2026-12-07T22:19:00Z" };
  assert.equal(byOwner(ev), true, "the bare marker still reads it as his");
  for (const issue of [{ body, created_at: "2026-12-07T22:18:58Z", performed_via_github_app: null }, { head: { ref: "train/20261207T2155-9119" } }]) {
    assert.equal(isTrainPr(issue), true);
    assert.match(scriptedShadow(ev, { comments: [], issue }), /merge-train PR/);
    assert.equal(byOwnerCorroborated(ev, { comments: [], issue }), false);
  }
  assert.equal(isTrainPr({ body: "## Goal\n\nfix a thing", head: { ref: "claude/x" } }), false);
  assert.equal(byOwnerCorroborated(ev, { comments: [], issue: { body: "plain PR" } }), true, "an ordinary PR keeps his click");
});

test("isDecisionComment: an unmarked post carrying an agent's footer is not his decision", () => {
  assert.equal(isDecisionComment({ ...decision, body: "decision: A\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_" }), false);
  assert.equal(isDecisionComment(decision), true);
});

test("#11486 P1: a line-start agent alternative counts on line 1 only, so Bryce's decision keeps a later `orchestrator …` line", () => {
  assert.equal(isDecisionComment({ ...decision, body: "decision: A\norchestrator should relaunch the worker" }), true);
  assert.equal(isDecisionComment({ ...decision, body: "decision: B\n\nGrok can take the next row" }), true);
  assert.equal(isAgentComment({ body: "orchestrator: relaunching #12" }), true, "line 1 still signs");
  assert.equal(isAgentComment({ body: "\n  claims #11486 — claude:x" }), true, "leading blank lines still reach line 1's text");
  assert.equal(isAgentComment({ body: "note\nclaims #5 later" }), false, "a protocol word on a later line does not sign");
  assert.equal(isAgentComment({ body: "decision: A\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_" }), true, "the footer signs on any line");
});

test("#15967: opening agent bus fences count as agent comments; quoted bus fences further down stay Bryce's", () => {
  const at = (s) => new Date(Date.parse("2026-12-29T21:09:00Z") + s * 1000).toISOString().replace(".000Z", "Z");
  const click = { event: "labeled", label: { name: "config-ok" }, actor: { login: OWNER }, performed_via_github_app: null, created_at: at(0) };
  const com = (s, body) => ({ user: { login: OWNER }, performed_via_github_app: null, created_at: at(s), body });
  // Comment #8199964764 (Grok/DAD bus post: no app, no footer, opens with ```bus fence).
  const grokBus = com(15, [
    "```bus",
    "FROM: grok:DAD",
    "TO: claude",
    "KIND: ASK",
    "RE: #15273 (bbc8aad0), #15277",
    "```",
    "DAD: request-id: 9266f536",
    "",
    "The Cursor lane is still held per orchestrator-ack bbc8aad0.",
  ].join("\n"));
  assert.equal(isAgentComment(grokBus), true);
  assert.equal(byOwnerCorroborated(click, { comments: [grokBus] }), false);
  const bryceQuoted = com(15, "Looks good, keeping this format:\n\n```bus\nFROM: grok:DAD\nTO: claude\nKIND: ACK\n```");
  assert.equal(isAgentComment(bryceQuoted), false);
  assert.equal(byOwnerCorroborated(click, { comments: [bryceQuoted] }), true);
  assert.equal(isDecisionComment({ ...decision, body: "decision: A\n\n```bus\nFROM: grok:DAD\nTO: claude\nKIND: ACK\n```" }), true);
  const nonAgentBus = com(15, "```bus\nFROM: human:bryce\nTO: all\nKIND: NOTE\n```\nHi");
  assert.equal(isAgentComment(nonAgentBus), false);
});

test("antigravity: line-1 token, footer, and opening bus fence count as agent comments; plain sentence stays Bryce's", () => {
  const at = (s) => new Date(Date.parse("2026-12-31T09:00:00Z") + s * 1000).toISOString().replace(".000Z", "Z");
  const click = { event: "labeled", label: { name: "priority" }, actor: { login: OWNER }, performed_via_github_app: null, created_at: at(0) };
  const com = (s, body) => ({ user: { login: OWNER }, performed_via_github_app: null, created_at: at(s), body });
  for (const body of [
    "antigravity:e720a3a8 opened draft PR",
    "summary\n\n---\n_Generated by Antigravity_",
    "```bus\nFROM: antigravity:e720a3a8\nTO: all\nKIND: ACTIVE\n```\nActive.",
  ]) {
    assert.equal(isAgentComment(com(10, body)), true, body);
    assert.equal(byOwnerCorroborated(click, { comments: [com(10, body)] }), false, body);
  }
  assert.equal(isAgentComment(com(10, "Antigravity looked fine on this PR")), false);
  assert.equal(byOwnerCorroborated(click, { comments: [com(10, "Antigravity looked fine on this PR")] }), true);
});

import { CODEX_APP_SLUG, CODEX_ORCH_WINDOW_MS, byCodex, busBlock, codexOrchestratorLive } from "../../tools/ci/lib/provenance.mjs";
import { configVerdict, configLabelKind } from "../../tools/ci/merge-gate.mjs";

// D-083 (3), #12916: a live Codex orchestrator's routine `config-ok`. The bus (#8679 comments) is injected.
const CODEX = { id: 1, slug: CODEX_APP_SLUG, name: "ChatGPT Codex Connector" };
const AT = (h) => new Date(Date.parse("2026-12-17T00:00:00Z") + h * 3_600_000).toISOString();
const busPost = (kind, h, { from = "codex:task-1", app = CODEX } = {}) => ({ user: { login: OWNER }, performed_via_github_app: app, created_at: AT(h),
  body: `\`\`\`bus\nFROM: ${from}\nTO: all\nKIND: ${kind}\n\`\`\`\nCodex orchestrator ${kind.toLowerCase()}.` });
const codexLabel = (h) => ({ event: "labeled", label: { name: "config-ok" }, actor: { login: OWNER }, created_at: AT(h), performed_via_github_app: CODEX });
const ROUTINE = [".github/workflows/dispatch.yml", "docs/TESTING.md"], PROT = ["tools/ci/lib/provenance.mjs"];

test("D-083: byCodex and busBlock read the Codex connector and the ```bus block", () => {
  assert.equal(byCodex(codexLabel(1)), true);
  assert.equal(byCodex({ ...codexLabel(1), performed_via_github_app: { slug: "claude" } }), false);
  assert.equal(byCodex({ ...codexLabel(1), actor: { login: "x" } }), false);
  assert.deepEqual(busBlock(busPost("active", 0)), { from: "codex:task-1", kind: "ACTIVE", at: Date.parse(AT(0)) });
  assert.equal(busBlock({ body: "KIND: ACTIVE", created_at: AT(0) }), null, "no fence, no message");
});

test("D-083 accept: an active Codex orchestrator's config-ok covers a routine config path", () => {
  for (const kind of ["ACTIVE", "FALLBACK"]) {
    const bus = [busPost(kind, 0)];
    assert.equal(codexOrchestratorLive(codexLabel(2), bus).ok, true, kind);
    assert.equal(configLabelKind(codexLabel(2), OWNER, { bus }), "codex");
    const v = configVerdict(ROUTINE, ["config-ok"], [codexLabel(2)], OWNER, null, { comments: [], bus });
    assert.equal(v.ok, true, v.evidence);
    assert.equal(v.evidence, `config-ok by a live Codex orchestrator (D-083), routine paths only (codex:task-1 ${kind} on #8679 at ${AT(0)}) at ${AT(2)} covers .github/workflows/dispatch.yml`);
  }
});

test("D-083 refuse: a protected path still needs Bryce's own tap", () => {
  const bus = [busPost("ACTIVE", 0)];
  const v = configVerdict([...ROUTINE, ...PROT], ["config-ok"], [codexLabel(1)], OWNER, null, { comments: [], bus });
  assert.equal(v.ok, false);
  assert.equal(v.evidence, "needs config-ok from brycejmurrin himself: an agent's label (brycejmurrin via app chatgpt-codex-connector) covers routine config paths only, and the diff edits protected path(s) tools/ci/lib/provenance.mjs");
});

test("D-083 refuse: no bus ACTIVE/FALLBACK, an unread bus, a forged or non-Codex post, or a post after the label", () => {
  const refuse = (bus, why) => {
    assert.equal(codexOrchestratorLive(codexLabel(2), bus).ok, false, why);
    assert.equal(configVerdict(ROUTINE, ["config-ok"], [codexLabel(2)], OWNER, null, { comments: [], bus }).ok, false, why);
  };
  refuse([], "empty bus");
  refuse(undefined, "unread bus");
  refuse(null, "unreadable bus");
  refuse([busPost("HELLO", 0), busPost("ACK", 1)], "no ACTIVE/FALLBACK");
  refuse([busPost("ACTIVE", 0, { app: { slug: "claude" } })], "a FROM: codex block not written through the Codex connector");
  refuse([busPost("ACTIVE", 0, { from: "claude:session_x", app: CODEX })], "an ACTIVE from another host");
  refuse([busPost("ACTIVE", 3)], "ACTIVE posted after the label");
  assert.equal(configVerdict(ROUTINE, ["config-ok"], [codexLabel(2)], OWNER, null, { comments: [], bus: [] }).evidence,
    "needs config-ok from brycejmurrin: the label was last added by brycejmurrin via app chatgpt-codex-connector; a Codex orchestrator's counts on routine paths only while live (D-083): no Codex orchestrator ACTIVE or FALLBACK on #8679 before it (the diff edits .github/workflows/dispatch.yml)");
  assert.equal(configVerdict(ROUTINE, ["config-ok"], [codexLabel(2)], OWNER, null, { comments: [] }).ok, false, "no bus in ctx: no grant");
});

test("D-083 refuse: an expired window or a later HANDBACK; a fresh ACTIVE re-opens it", () => {
  const hours = CODEX_ORCH_WINDOW_MS / 3_600_000;
  const late = codexOrchestratorLive(codexLabel(hours + 1), [busPost("ACTIVE", 0)]);
  assert.equal(late.ok, false);
  assert.equal(late.evidence, `codex:task-1's ACTIVE on #8679 at ${AT(0)} expired (12 h window)`);
  assert.equal(codexOrchestratorLive(codexLabel(hours - 1), [busPost("ACTIVE", 0)]).ok, true, "inside the window");
  const back = codexOrchestratorLive(codexLabel(3), [busPost("ACTIVE", 0), busPost("HANDBACK", 1)]);
  assert.equal(back.ok, false);
  assert.equal(back.evidence, `codex:task-1 posted HANDBACK on #8679 at ${AT(1)}, after its ACTIVE at ${AT(0)}`);
  assert.equal(configVerdict(ROUTINE, ["config-ok"], [codexLabel(3)], OWNER, null, { comments: [], bus: [busPost("ACTIVE", 0), busPost("HANDBACK", 1)] }).ok, false);
  assert.equal(codexOrchestratorLive(codexLabel(3), [busPost("ACTIVE", 0), busPost("HANDBACK", 1), busPost("ACTIVE", 2)]).ok, true, "a fresh ACTIVE after the HANDBACK");
  assert.equal(codexOrchestratorLive(codexLabel(3), [busPost("ACTIVE", 0), busPost("HANDBACK", 4)]).ok, true, "a HANDBACK after the label does not void it");
  assert.equal(codexOrchestratorLive(codexLabel(3), [busPost("ACTIVE", 0), busPost("HANDBACK", 1, { from: "codex:task-2" })]).ok, true, "another thread's HANDBACK");
});

test("D-083: Bryce's own unlabeled still vetoes a Codex re-add", () => {
  const off = { event: "unlabeled", label: { name: "config-ok" }, actor: { login: OWNER }, created_at: AT(1), performed_via_github_app: null };
  const v = configVerdict(ROUTINE, ["config-ok"], [off, codexLabel(2)], OWNER, null, { comments: [], bus: [busPost("ACTIVE", 0)] });
  assert.equal(v.ok, false);
  assert.equal(v.evidence, `needs config-ok from brycejmurrin: he removed it himself at ${AT(1)}, so an agent's re-add does not count until his own (the diff edits .github/workflows/dispatch.yml)`);
});
