// @doc ship-pr.mjs --handoff (#10211 A1): the first printed send is `WATCH #n <sha8>` straight to the live PR sentinel,
// before the owner's UNOWNED line, so a shipped PR is held before its owner lets go (#10198 went red at 07:22Z with
// nobody watching); the command it names resolves the sentinel from the newest ```orchestrator block, or says none.
import { test } from "node:test";
import assert from "node:assert/strict";
import { main as ship, watchSend, reviewLine, handoffReview, reviewCovers } from "../../tools/ci/ship-pr.mjs";
import { main as brief } from "../../tools/ci/brief.mjs";
// Hermetic: brief's block readers pick an account from APEX_ACCOUNT / APEX_ORCH_ENV (lib/roles.mjs blockScope), which an
// orchestrator container sets; the fixtures are the default account's. Each test file is its own process.
delete process.env.APEX_ACCOUNT;
delete process.env.APEX_ORCH_ENV;
import { planHash } from "../../tools/ci/ready-gate.mjs";

const HEAD = "abcdef1234567890".padEnd(40, "0");
const BODY = ["## Goal", "x", "## Plan", "- [x] the work — 1111: pass", "- [ ] land: flip ready → `land` label → land.yml `gate` merges it",
  "## Hand-off", "```handoff", "head: 11112222", "owner: cloud:session_01ME until 2026-12-09T03:00Z", "next: land", "```"].join("\n");

function fixture() {
  let pr = { state: "open", draft: true, labels: [], body: BODY, head: { sha: HEAD } };
  const out = [];
  const deps = {
    run: () => 0, log: (l) => out.push(l), closing: () => ({ ok: true, lines: [] }), getComments: () => ({ json: [] }),
    getPr: () => ({ json: pr }), getReceipt: (n) => ({ kind: "ready", head: HEAD, planHash: planHash(BODY), ok: true, pr: n, at: new Date().toISOString() }),
    flip: () => { pr = { ...pr, draft: false }; return { json: null }; },
    label: () => { pr = { ...pr, labels: [{ name: "land" }] }; return { json: [] }; },
    patch: (n, body) => { pr = { ...pr, body }; return { json: {} }; },
    now: () => Date.parse("2026-12-09T01:00:00Z"), env: { CLAUDE_CODE_REMOTE_SESSION_ID: "cse_01ME" },
  };
  return { deps, out };
}

test("watchSend: WATCH #n <sha8> to the session `brief.mjs send sentinel` prints, with the no-sentinel fallback", () => {
  const line = watchSend(7, HEAD);
  assert.equal(line, 'send: WATCH #7 abcdef12   (FIRST, to the session `node tools/ci/brief.mjs send sentinel "WATCH #7 abcdef12"` prints; ' +
    "`= brief no-sentinel` → subscribe_pr_activity on #7 again, stay until its ready run concludes, then send UNOWNED)");
});

test("--handoff prints the WATCH line first, then UNOWNED for the orchestrator", () => {
  const f = fixture();
  assert.equal(ship(["--pr", "7", "--apply", "--unsubscribed", "--handoff"], f.deps), 0);
  const sends = f.out.filter((l) => l.startsWith("send:"));
  assert.equal(sends.length, 2, f.out.join("\n"));
  assert.ok(sends[0].startsWith("send: WATCH #7 abcdef12"), sends[0]);
  assert.ok(sends[1].startsWith("send: UNOWNED #7 abcdef1 "), sends[1]);
});

test("the printed command resolves: the newest block's sentinel, else `= brief no-sentinel` naming the fallback", () => {
  const block = (extra) => `\`\`\`orchestrator\nsession: session_orch0001\naccount: acct\nenv-role: orchestrator\ntriggers: trig_a\nat: 2026-12-10T08:00:00Z\n${extra}\`\`\`\n`;
  const run = (text) => { const out = []; const rc = brief(["send", "sentinel", "WATCH #7 abcdef12", "--blocks", "b"], { log: (l) => out.push(l), read: () => text, api: () => { throw new Error("no network"); } }); return { rc, out }; };
  const live = run(block("sentinel: session_sent0002 (Sentinel 2)\n"));
  assert.equal(live.rc, 0);
  assert.deepEqual(live.out.slice(0, 1), ["session_sent0002"]);
  assert.equal(live.out[1], '= brief send session_sent0002 — the live PR sentinel (block at 2026-12-10T08:00:00Z); call send_message {session_id: "session_sent0002"} with the message below');
  assert.equal(live.out[2], "WATCH #7 abcdef12");
  const none = run(block(""));
  assert.equal(none.rc, 1);
  assert.equal(none.out[0], "= brief no-sentinel — " + "the newest ```orchestrator block on #1780 names no `sentinel:`: no PR sentinel is live, so keep (or re-take) subscribe_pr_activity on your PR and stay until its ready run concludes (a red is yours, skill `steward` §Red; green → unsubscribe and end)");
});

// #10558: one fixed REVIEW line in the Hand-off; the PR reviewer skips a same-head review with 0 blockers.
test("--review alone writes `review: REVIEW <sha7> blockers=N nits=M agents=K` into the Hand-off on the live head", () => {
  const f = fixture();
  let ran = 0;
  f.deps.run = () => { ran++; return 0; };
  assert.equal(ship(["--pr", "7", "--review", "blockers=0 nits=2 agents=1"], f.deps), 0, f.out.join("\n"));
  assert.equal(ran, 0, "no gate run");
  const body = f.deps.getPr().json.body;
  const fence = /```handoff\n([\s\S]*?)```/.exec(body)[1].split("\n");
  assert.deepEqual(fence.filter((l) => l.startsWith("review:")), ["review: REVIEW abcdef1 blockers=0 nits=2 agents=1"], body);
  assert.equal(f.deps.getPr().json.draft, true, "nothing flipped");
  assert.deepEqual(handoffReview(body), { sha7: "abcdef1", blockers: 0, nits: 2, agents: 1 });
  assert.equal(reviewCovers(body, HEAD), true);
  assert.equal(reviewCovers(body, "1234567".padEnd(40, "0")), false, "another head is not covered");
  // a re-run on the same head writes nothing; a new verdict replaces the one line
  let patches = 0;
  const patch = f.deps.patch;
  f.deps.patch = (...a) => { patches++; return patch(...a); };
  assert.equal(ship(["--pr", "7", "--review", "blockers=0 nits=2 agents=1"], f.deps), 0);
  assert.equal(patches, 0, "same verdict on the same head: no PATCH");
  assert.equal(ship(["--pr", "7", "--review", "blockers=1 nits=0 agents=2"], f.deps), 0);
  const b2 = f.deps.getPr().json.body;
  assert.equal(b2.match(/^review:/gm).length, 1, b2);
  assert.equal(reviewCovers(b2, HEAD), false, "a blocker is never covered");
});

test("--review refuses a malformed spec, a non-owner, and --apply without --handoff", () => {
  for (const bad of ["blockers=0 nits=2", "blockers=x nits=0 agents=1", ""]) {
    const f = fixture();
    assert.equal(ship(["--pr", "7", "--review", bad], f.deps), 1, bad);
    assert.equal(f.deps.getPr().json.body, BODY);
  }
  const other = fixture();
  other.deps.env = { CLAUDE_CODE_REMOTE_SESSION_ID: "cse_01OTHER" };
  assert.equal(ship(["--pr", "7", "--review", "blockers=0 nits=0 agents=1"], other.deps), 1);
  assert.equal(other.deps.getPr().json.body, BODY, "a non-owner writes nothing");
  const mixed = fixture();
  assert.equal(ship(["--pr", "7", "--review", "blockers=0 nits=0 agents=1", "--apply", "--unsubscribed"], mixed.deps), 1);
});

test("--review with --apply --handoff joins the one hand-off PATCH", () => {
  const f = fixture();
  let patches = 0;
  const patch = f.deps.patch;
  f.deps.patch = (...a) => { patches++; return patch(...a); };
  assert.equal(ship(["--pr", "7", "--apply", "--unsubscribed", "--handoff", "--review", "blockers=0 nits=1 agents=1"], f.deps), 0, f.out.join("\n"));
  assert.equal(patches, 1);
  assert.equal(reviewLine("blockers=0 nits=1 agents=1", HEAD).line, "REVIEW abcdef1 blockers=0 nits=1 agents=1");
  assert.ok(reviewCovers(f.deps.getPr().json.body, HEAD));
});
