// orch-successor.mjs (#13328): the standard successor prompt from the newest Board block.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { blockFields, grantLines, successorPrompt, pickHandoff, CARRY_KEYS, main } from "../../tools/ci/orch-successor.mjs";

const BLOCK = "Hand-off.\n- grant: Bryce 2026-12-17 19:00Z \"make decisions for me\"\n```orchestrator\nsession: session_01Old\naccount: fullaccess-h\nenv-role: orchestrator\ntriggers: none\nlineage: 2/8\nanchor: session_01Anc (depth 1); backup session_01Bak\nasks: #11148 config-ok\ngrants: \"push-and-go on A rows\" 2026-11-27T06:40Z\nlaunch: on-ask\nsentinel: session_01Sen\nat: 2026-12-17T19:00:00Z\n```\n";

test("blockFields and grantLines read the newest block and the grants outside fences", () => {
  const kv = blockFields(BLOCK);
  assert.equal(kv.session, "session_01Old");
  assert.equal(kv.launch, "on-ask");
  assert.deepEqual(grantLines(BLOCK), ["grant: Bryce 2026-12-17 19:00Z \"make decisions for me\""]);
});

test("successorPrompt: hand-off, anchor lineage, carried lines, grants, never-list", () => {
  const p = successorPrompt({ kv: blockFields(BLOCK), block: { anchor: "session_01Anc", lineage: { depth: 2, cap: 8 } }, handoffUrl: "https://h", grants: ["g1"] });
  assert.equal(p[1], "HAND-OFF: https://h");
  assert.match(p[2], /^LINEAGE: 2\/8 · ACCOUNT: fullaccess-h · ENV-ROLE: orchestrator · PREDECESSOR: session_01Old$/);
  for (const l of ["  anchor: session_01Anc (depth 1); backup session_01Bak", "  asks: #11148 config-ok", "  launch: on-ask", "  sentinel: session_01Sen", "  g1"]) assert.ok(p.includes(l), l);
  // #15020 R18: the block's `grants:` line is carried unchanged (orchestrator-brief §Durable state), and a hand-off
  // that quotes none in its prose no longer reads "GRANTS: none" above a block that holds one.
  assert.equal(CARRY_KEYS.filter((k) => k === "grants").length, 1);
  const grantsLine = (lines) => lines.filter((l) => /^\s*grants:|^GRANTS/.test(l));
  assert.deepEqual(grantsLine(p), ['  grants: "push-and-go on A rows" 2026-11-27T06:40Z', "GRANTS (Bryce's, with their times):"]);
  const bare = successorPrompt({ kv: blockFields(BLOCK), handoffUrl: "https://h", grants: [] });
  assert.deepEqual(grantsLine(bare), ['  grants: "push-and-go on A rows" 2026-11-27T06:40Z', "GRANTS: the carried `grants:` line above (none quoted in the hand-off's prose)"]);
  assert.deepEqual(grantsLine(successorPrompt({ kv: { session: "session_01Old" } })), ["GRANTS: none quoted in the hand-off"]);
  const goal = 'goal: "ship the wave" until 2026-11-27T14:00Z; left: #7971';
  const withGoal = successorPrompt({ kv: blockFields(BLOCK.replace("asks:", `${goal}\nasks:`)) });
  assert.deepEqual(withGoal.filter((l) => /^\s*goal:/.test(l)), [`  ${goal}`], "#16121: the goal: line is carried unchanged");
  assert.match(p.at(-1), /^NEVER: add or lift hold/);
  assert.match(successorPrompt({ block: { lineage: { depth: 3, cap: 8 } } })[2], /^LINEAGE: 4\/8/);
});

test("main --offline prints one fenced block; no block exits 3; bad arg exits 2", () => {
  const dir = mkTmpDir("orch-successor-");
  const f = path.join(dir, "board.json");
  fs.writeFileSync(f, JSON.stringify([{ user: { login: "brycejmurrin" }, html_url: "https://c/1", body: BLOCK.replace("fullaccess-h", "brycejmurrin") }]));
  const out = [];
  assert.equal(main(["--offline", f], { log: (l) => out.push(l), env: {} }), 0);
  assert.match(out[0], /^```text\n.*\nHAND-OFF: https:\/\/c\/1\n/s);
  fs.writeFileSync(f, "[]");
  assert.equal(main(["--offline", f], { log: () => {}, warn: () => {}, env: {} }), 3);
  assert.equal(main(["--bogus"], { log: () => {}, warn: () => {} }), 2);
});

// #15020 R19: a rotation is ONE Board comment (the hand-off, with the successor's block PATCHed in), so the comment
// holding the newest block is the PREVIOUS rotation's hand-off. /new-orch passes no --handoff: the default link is the
// newest block-less hand-off written after that block, and the grants are read from it.
test("the default HAND-OFF is the newest block-less hand-off after the block, not the block's own comment", () => {
  const me = { login: "brycejmurrin" };
  const old = { user: me, html_url: "https://c/old", updated_at: "2026-12-17T19:00:00Z", body: "## Orchestrator hand-off\n" + BLOCK };
  const fresh = { user: me, html_url: "https://c/new", created_at: "2026-12-18T03:00:00Z", body: "## Orchestrator hand-off\n- grant: Bryce 2026-12-18 02:00Z \"ship reviewed PRs\"\nopen PRs: none" };
  const stale = { user: me, html_url: "https://c/stale", created_at: "2026-12-16T03:00:00Z", body: "## Orchestrator hand-off\nolder than the block" };
  const other = { user: me, html_url: "https://c/other", created_at: "2026-12-18T04:00:00Z", body: "## Orchestrator hand-off\n" + BLOCK.replace("session_01Old", "session_01Other") };
  const stranger = { user: { login: "someone" }, html_url: "https://c/x", created_at: "2026-12-18T05:00:00Z", body: "## Orchestrator hand-off\nnot a Board login" };
  const note = { user: me, html_url: "https://c/note", created_at: "2026-12-18T06:00:00Z", body: "a plain Board note" };
  assert.equal(pickHandoff([stale, old, fresh, other, stranger, note], old), fresh);
  assert.equal(pickHandoff([stale, old, note], old), old, "no newer hand-off: the block's own comment");
  const dir = mkTmpDir("orch-successor-");
  const f = path.join(dir, "board.json");
  fs.writeFileSync(f, JSON.stringify([stale, old, fresh, note]));
  const out = [];
  assert.equal(main(["--offline", f, "--json"], { log: (l) => out.push(l), env: {} }), 0);
  const j = JSON.parse(out[0]);
  assert.equal(j.handoffUrl, "https://c/new");
  assert.equal(j.prompt[j.prompt.indexOf("GRANTS (Bryce's, with their times):") + 1], '  grant: Bryce 2026-12-18 02:00Z "ship reviewed PRs"', j.prompt.join("\n"));
  assert.equal(j.kv.session, "session_01Old", "the carried lines still come from the newest block");
  out.length = 0;
  assert.equal(main(["--offline", f, "--json", "--handoff", "https://c/old"], { log: (l) => out.push(l), env: {} }), 0);
  assert.equal(JSON.parse(out[0]).handoffUrl, "https://c/old", "--handoff still wins");
});
