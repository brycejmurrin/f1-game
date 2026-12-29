// @doc PR write CLIs (#8053): guard parity with bash-guard.py, gh-body one-line edits, gh-post footer, open-pr idempotence, ship-pr --apply (owner-only) and --handoff (one PATCH). Fixture API only.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { OWNER_ONLY_LABELS, BRAKE_LABELS, ORCH_ONLY_LABELS, guardOwnerOnly, guardLabelSet, bodyRefusal, labelRefusal, withFooter, FOOTER, footerFor, parseArgs, sessionOwner, sessionHost, isClaudeOwner, ownerKey, sameOwner } from "../../tools/ci/lib/write-guard.mjs";
import { main as body, applyOp, applyOps, appendWarning, planOps, openItems, shrinkRefusal } from "../../tools/ci/gh-body.mjs";
import { main as post } from "../../tools/ci/gh-post.mjs";
import { main as openPr, claimState, scopedMembers, memberKey } from "../../tools/ci/open-pr.mjs";
import { main as ship, nextCalls, nextCallsLandOnly, readyGateLandOnly, planEdit, applyOwnerRefusal, handoffEdit, handoffSends, leaseOwnerKey } from "../../tools/ci/ship-pr.mjs";
import { planHash } from "../../tools/ci/ready-gate.mjs";
import { ROOT } from "../helpers/root.mjs";

const GUARD = fs.readFileSync(path.join(ROOT, ".claude/hooks/github_rules.py"), "utf8");   // the one table bash-guard.py and github-mcp-guard.sh import
const BODY = ["## Goal", "x", "## Plan", "<!-- - [ ] todo — an example inside a comment -->", "- [x] lib — abc",
  "- [ ] **now:** write gh-body", "- [ ] tests for gh-body", "- [ ] tests for gh-post", "- [ ] land: add `land`",
  "## Verified / Not run", "- [ ] not a plan item", "## Hand-off", "```handoff", "head: abc", "owner: cloud:s until 2026-12-01T20:00Z", "next: push", "```"].join("\n");
const diff = (a, b) => { const x = a.split("\n"), y = b.split("\n"); return { removed: x.filter((l) => !y.includes(l)), added: y.filter((l) => !x.includes(l)) }; };

test("parity: the JS OWNER_ONLY_LABELS equals github_rules.py's set (both GitHub guards), and the parser sees a name the guard gains", () => {
  assert.deepEqual([...guardOwnerOnly(GUARD)].sort(), [...OWNER_ONLY_LABELS].sort(), "github_rules.py OWNER_ONLY_LABELS changed: update tools/ci/lib/write-guard.mjs");
  const grown = GUARD.replace(/^OWNER_ONLY_LABELS\s*=\s*\{/m, '$&"freeze", ');
  assert.notDeepEqual([...guardOwnerOnly(grown)].sort(), [...OWNER_ONLY_LABELS].sort(), "a new guard name must fail the parity check");
});

test("parity (#10800): the JS BRAKE_LABELS and ORCH_ONLY_LABELS equal github_rules.py's; a worker CLI never lifts a brake or adds the pause", () => {
  for (const [name, js] of [["BRAKE_LABELS", BRAKE_LABELS], ["ORCH_ONLY_LABELS", ORCH_ONLY_LABELS]]) {
    assert.deepEqual([...guardLabelSet(GUARD, name)].sort(), [...js].sort(), `github_rules.py ${name} changed: update tools/ci/lib/write-guard.mjs`);
    const grown = GUARD.replace(new RegExp(`^${name}\\s*=\\s*\\{`, "m"), '$&"freeze", ');
    assert.notDeepEqual([...guardLabelSet(grown, name)].sort(), [...js].sort(), `${name}: a new guard name must fail the parity check`);
  }
  for (const l of ["deploy:red", "dispatch:merge-pause"]) assert.ok(labelRefusal(l, { remove: true }), `remove ${l}`);
  assert.ok(labelRefusal("dispatch:merge-pause"), "add the pause");
  assert.ok(labelRefusal("dispatch:ci-pause"), "add the CI pause (#13326): orchestrator or Bryce only");
  assert.equal(labelRefusal("deploy:red"), null, "a fixer's deploy:red claim (D-039) stays a worker add");
  assert.equal(labelRefusal("land", { remove: true }), null);
});

test("parity: decision: bodies and owner-only labels are refused; ordinary ones pass", () => {
  for (const b of ["decision: A", "  Decision : B", "decision:x"]) assert.ok(bodyRefusal(b), b);
  for (const b of ["Relayed decision (from Bryce, 9 PM): A", "the decision: A", ""]) assert.equal(bodyRefusal(b), null, b);
  for (const l of ["config-ok", "hold", "config-ok%20"]) assert.ok(labelRefusal(l.replace("%20", "")), l);
  for (const l of ["Hold", "CONFIG-OK", "Dispatch:Merge-Pause"]) assert.ok(labelRefusal(l), `${l}: label names are case-insensitive (#11471 m2)`);
  assert.equal(labelRefusal("land"), null);
  assert.equal(labelRefusal("lane:claude"), null);
});

test("footer is appended exactly once; argv keeps a value that starts with '-'; session owner from env", () => {
  assert.equal(withFooter("hi"), "hi" + FOOTER);
  assert.equal(withFooter(withFooter("hi\n\n")), "hi" + FOOTER);
  const a = parseArgs(["--pr", "7", "--append", "- [ ] x", "--dry-run"], { values: ["--pr", "--append"], bools: ["--dry-run"] });
  assert.deepEqual([a.values, [...a.flags], a.error], [{ "--pr": "7", "--append": "- [ ] x" }, ["--dry-run"], null]);
  assert.equal(parseArgs(["--tick", "--evidence", "x"], { values: ["--tick", "--evidence"] }).error, "--tick needs a value", "a forgotten value never swallows the next flag");
  assert.equal(parseArgs(["--bogus"], { values: ["--pr"] }).error, "unknown argument --bogus\n  accepts: --pr");
  assert.equal(parseArgs(["--pr", "1", "--pr", "2"], { values: ["--pr"] }).error, "--pr given twice: one edit per flag per call");
  assert.equal(sessionOwner({ CLAUDE_CODE_REMOTE_SESSION_ID: "cse_01AB" }), "cloud:session_01AB");
  assert.equal(sessionOwner({}), null);
  const cursorId = "bc-01234567-89ab-cdef-0123-456789abcdef";
  assert.equal(sessionOwner({ CURSOR_AGENT: "1", CURSOR_CONVERSATION_ID: cursorId }), `cursor:${cursorId}`, "Cursor cloud: CURSOR_AGENT + the bc- conversation id");
  assert.equal(sessionOwner({ CURSOR_AGENT: "1" }), null, "CURSOR_AGENT without a cloud conversation id is not a lease");
  assert.equal(sessionOwner({ CURSOR_CONVERSATION_ID: cursorId }), null, "the conversation id alone is not a Cursor cloud session");
  assert.equal(sessionOwner({ CURSOR_AGENT: "1", CURSOR_CONVERSATION_ID: "local" }), null);
  assert.equal(sessionOwner({ CLAUDE_CODE_REMOTE_SESSION_ID: "cse_01AB", CURSOR_AGENT: "1", CURSOR_CONVERSATION_ID: cursorId }), "cloud:session_01AB", "a Claude cloud id still wins");
});

test("#15417: sessionOwner names a Codex thread by a whole CODEX_THREAD_ID, and only where no other host is present", () => {
  const CODEX_THREAD_ID = "6b277325-7010-83e8-a18c-bfc9e4f7f0f0", cursorId = "bc-01234567-89ab-cdef-0123-456789abcdef";
  assert.equal(sessionOwner({ CODEX_THREAD_ID }), `codex:${CODEX_THREAD_ID}`);
  assert.equal(sessionOwner({ CODEX_THREAD_ID, CURSOR_AGENT: "0" }), `codex:${CODEX_THREAD_ID}`, "CURSOR_AGENT=0 is no Cursor");
  for (const bad of ["", "thread-1", CODEX_THREAD_ID.slice(0, -1), `${CODEX_THREAD_ID}0`, ` ${CODEX_THREAD_ID}`, `${CODEX_THREAD_ID}\n`, `pending-${CODEX_THREAD_ID}`]) {
    assert.equal(sessionOwner({ CODEX_THREAD_ID: bad }), null, JSON.stringify(bad));
  }
  assert.equal(sessionOwner({ CODEX_THREAD_ID, CLAUDE_CODE_REMOTE_SESSION_ID: "cse_01AB" }), "cloud:session_01AB");
  assert.equal(sessionOwner({ CODEX_THREAD_ID, CURSOR_AGENT: "1", CURSOR_CONVERSATION_ID: cursorId }), `cursor:${cursorId}`);
  assert.equal(sessionOwner({ CODEX_THREAD_ID, CURSOR_AGENT: "1" }), null, "a desktop Cursor stays without a lease");
});

test("gh-body ops: tick, set, append, drop and now each change exactly one line; commented examples never match", () => {
  assert.deepEqual(openItems(BODY).map((x) => x.text), ["**now:** write gh-body", "tests for gh-body", "tests for gh-post", "land: add `land`"]);
  const cases = [
    ["tick", "tests for gh-post", { evidence: "abc: 3 pass" }, { removed: ["- [ ] tests for gh-post"], added: ["- [x] tests for gh-post — abc: 3 pass"] }],
    ["tick", "write gh-body", {}, { removed: ["- [ ] **now:** write gh-body"], added: ["- [x] **now:** write gh-body"] }],
    ["set", "head: def", {}, { removed: ["head: abc"], added: ["head: def"] }],
    ["set", "until: z", {}, { removed: [], added: ["until: z"] }],
    ["append", "docs row", {}, { removed: [], added: ["- [ ] docs row"] }],
    ["drop", "tests for gh-body", { why: "folded" }, { removed: ["- [ ] tests for gh-body"], added: ["- [ ] ~~tests for gh-body~~ — dropped: folded"] }],
    ["now", "write tests", {}, { removed: ["- [ ] **now:** write gh-body"], added: ["- [ ] **now:** write tests"] }],
  ];
  for (const [op, v, extra, want] of cases) {
    const r = applyOp(BODY, op, v, extra);
    assert.equal(r.error, undefined, `${op} ${v}`);
    assert.deepEqual(diff(BODY, r.body), want, `${op} ${v}`);
    assert.equal(r.body.split("\n").length - BODY.split("\n").length, want.removed.length ? 0 : 1, `${op}: one line`);
  }
  const app = applyOp(BODY, "append", "docs row").body.split("\n");
  assert.equal(app[app.indexOf("- [ ] docs row") + 1], "- [ ] land: add `land`", "append lands before the land: item");
  const set = applyOp(BODY, "set", "until: z").body.split("\n");
  assert.equal(set[set.indexOf("until: z") + 1], "```", "a new handoff key goes before the closing fence");
});

test("gh-body refuses 0 or 2+ matches with candidates, a drop without --why, and --dry-run writes nothing", () => {
  const zero = applyOp(BODY, "tick", "zzz");
  assert.equal(zero.error, 'tick "zzz" matched 0 open Plan items; the open items:');
  assert.equal(zero.candidates.length, 4, "the open items are listed");
  const two = applyOp(BODY, "tick", "tests for");
  assert.equal(two.error, 'tick "tests for" matched 2 open Plan items; the matches:');
  assert.deepEqual(two.candidates, ["    tests for gh-body", "    tests for gh-post"]);
  assert.equal(applyOp(BODY, "drop", "tests for gh-body").error, "drop: --why <reason> is required (skill steward §Push: strike it and say why, never delete)");
  assert.equal(applyOp(BODY, "tick", "not a plan").candidates.length, 4, "an item outside ## Plan never matches");
  const out = [], writes = [];
  const run = (argv) => { out.length = 0; return body(argv, bodyStore(BODY, writes, out)); };
  assert.equal(run(["--pr", "7", "--tick", "tests for"]), 1);
  assert.equal(writes.length, 0);
  assert.equal(run(["--pr", "7", "--tick", "tests for gh-post", "--dry-run"]), 0);
  assert.deepEqual(out.slice(0, 2), ["- - [ ] tests for gh-post", "+ - [x] tests for gh-post"]);
  assert.equal(writes.length, 0, "--dry-run writes nothing");
  assert.equal(run(["--pr", "7", "--tick", "tests for gh-post", "--set", "next: ship", "--evidence", "s: ok"]), 0);
  assert.equal(writes.length, 1, "several ops, one PATCH");
  assert.deepEqual(writes[0].slice(0, 2), ["pulls", "7"]);
  assert.deepEqual(diff(BODY, writes[0][2]).added.sort(), ["- [x] tests for gh-post — s: ok", "next: ship"]);
  assert.equal(run(["--issue", "8", "--append", "x"]), 0);
  assert.equal(writes[1][0], "issues");
  assert.equal(run(["--pr", "7", "--issue", "8", "--append", "x"]), 1, "one target");
  assert.equal(run(["--pr", "7"]), 1, "no op");
  const dec = body(["--pr", "7", "--append", "x"], { get: () => ({ json: { body: "decision: A\n## Plan\n- [ ] y" } }), patch: (...a) => (writes.push(a), { json: {} }), log: () => {} });
  assert.equal(dec, 1, "a body starting decision: is never PATCHed");
  assert.equal(writes.length, 2);
});

test("gh-post: a stdin body posts once with the footer once; decision: and empty bodies refuse", () => {
  const posts = [], out = [];
  const go = (argv, stdin) => post(argv, { post: (n, b) => (posts.push([n, b]), { json: { html_url: `u/${n}` } }), stdin: () => stdin, readFile: () => "from file", log: (l) => out.push(l) });
  assert.equal(go(["--issue", "12"], "note on #12 — cloud:s\n"), 0);
  assert.deepEqual(posts, [[12, "note on #12 — cloud:s" + FOOTER]]);
  assert.equal(out.at(-1), "u/12");
  assert.equal(go(["--pr", "13"], "x" + FOOTER), 0);
  assert.equal(posts[1][1].split("Generated by").length - 1, 1, "an existing footer is not doubled");
  assert.equal(go(["--pr", "13", "--body-file", "f"], ""), 0);
  assert.equal(posts[2][1], "from file" + FOOTER);
  assert.equal(go(["--issue", "12"], "decision: A"), 1);
  assert.equal(go(["--issue", "12"], "  \n"), 1);
  assert.equal(go(["--issue", "12", "--dry-run"], "x"), 0);
  assert.equal(posts.length, 3, "refusals and --dry-run post nothing");
});

test("open-pr: refuses a body without Closes/Refs; a second run reports the open PR and creates none", () => {
  const calls = [];
  let openPrs = [];
  const call = (p, o = {}) => {
    calls.push([o.method || "GET", p, o.body]);
    if (p.startsWith("pulls?")) return { json: openPrs };
    if (p === "pulls") { const pr = { number: 99, html_url: "u/99", labels: [] }; openPrs = [{ ...pr, labels: [{ name: "lane:claude" }] }]; return { json: pr }; }
    if (/^issues\/\d+$/.test(p)) return { json: { labels: calls.some(([m, q]) => m === "POST" && q === "issues/42/labels") ? [{ name: "claimed" }] : [] } };
    if (p.startsWith("issues/42/comments?")) return { json: calls.some(([m, q]) => m === "POST" && q === "issues/42/comments") ? [{ body: "claims #42 — cloud:session_A" }] : [] };
    return { json: {} };
  };
  const out = [];
  const go = (text, extra = []) => openPr(["--issue", "42", "--title", "T", "--body-file", "b", ...extra],
    { call, branchOf: () => "claude/x", readFile: () => text, env: { CLAUDE_CODE_REMOTE_SESSION_ID: "cse_A" }, log: (l) => out.push(l) });
  assert.equal(go("## Goal\nno ref"), 1);
  assert.equal(calls.length, 0, "a refused body reaches no API");
  assert.equal(go("decision: A\nCloses #42"), 1);
  assert.equal(go("Closes #42"), 0);
  const writes = () => calls.filter(([m]) => m === "POST");
  assert.deepEqual(writes().map(([, p, b]) => p + (b?.labels ? ":" + b.labels : "")), ["pulls", "issues/99/labels:lane:claude", "issues/42/comments", "issues/42/labels:claimed"]);
  const opened = writes()[0][2];
  assert.deepEqual([opened.draft, opened.base, opened.head], [true, "claude/f1-game-project-26h3ng", "claude/x"]);
  assert.equal(writes()[2][2].body, "claims #42 — cloud:session_A\n\nPR #99" + FOOTER);
  const before = writes().length;
  assert.equal(go("Refs #42"), 0);
  assert.equal(writes().length, before, "the second run writes nothing");
  assert.ok(out.some((l) => /#99 is already open for claude\/x/.test(l)));
  assert.equal(openPr(["--issue", "42", "--title", "T", "--body-file", "b"], { call, branchOf: () => "claude/f1-game-project-26h3ng", readFile: () => "Closes #42", log: () => {} }), 1, "never from the deploy branch");
});

const ME = { CLAUDE_CODE_REMOTE_SESSION_ID: "cse_01ME" };
const OWNED = "## Hand-off\n```handoff\nhead: abc\nowner: cloud:session_01ME until 2099-01-01T00:00:00Z\nnext: land\n```";
const SHIP_HEAD = "1".repeat(40);

function shipFixture(initial = {}) {
  let pr = { state: "open", draft: true, labels: [], body: OWNED, head: { sha: SHIP_HEAD }, ...initial };
  const receipt = { kind: "ready", head: pr.head.sha, planHash: planHash(pr.body), ok: true };
  return {
    getPr: () => ({ json: pr }),
    getReceipt: (n) => ({ ...receipt, pr: n, at: new Date().toISOString() }),
    update: (patch) => { pr = { ...pr, ...patch }; },
  };
}

test("ship-pr --apply is owner-only: owned passes; not owned, no session, released or malformed handoff refuse and write nothing", () => {
  const acts = [], out = [];
  const go = (body, env, { getPr, draft = true } = {}) => {
    out.length = 0;
    const fixture = shipFixture({ draft, body });
    return ship(["--pr", "7", "--apply", "--unsubscribed"], { run: () => (acts.push(["gate"]), 0), log: (l) => out.push(l), closing: () => (acts.push(["closing"]), { ok: true, lines: [] }), getFiles: () => ({ json: [] }),
      getPr: getPr || fixture.getPr, getReceipt: fixture.getReceipt, getComments: () => ({ json: [] }),
      flip: (n) => { acts.push(["flip", n]); fixture.update({ draft: false }); return { json: null }; }, label: (n) => (acts.push(["land", n]), { json: [] }), env });
  };
  assert.equal(go(OWNED, ME), 0, "owned");
  assert.deepEqual(acts.filter((a) => a[0] !== "closing" && a[0] !== "gate"), [["flip", 7], ["land", 7]]);
  const cursorId = "bc-01234567-89ab-cdef-0123-456789abcdef";
  const cursorEnv = { CURSOR_AGENT: "1", CURSOR_CONVERSATION_ID: cursorId };
  acts.length = 0;
  assert.equal(go(OWNED.replace("cloud:session_01ME", `cursor:${cursorId}`), cursorEnv), 1, "--apply refuses off Claude even when a Cursor cloud session holds the lease (#10655)");
  assert.deepEqual(acts, [], "Cursor: no gate, no flip, no label");
  assert.deepEqual(out, [`ship --apply refused #7: owner-only — --apply runs on Claude Code cloud only, whose proxy serves the ccr flip (this session is cursor:${cursorId}). Nothing written.`,
    "  the lease owner makes the two calls (after ready-gate exits 0):", ...nextCalls(7, undefined, "cursor").slice(1, 3).map((l) => `  ${l}`)], "Cursor: the refusal prints Cursor's own route");
  assert.deepEqual(out.filter((l) => /\/ccr\//.test(l)), [], "no ccr proxy call printed for Cursor");
  assert.equal(go(OWNED.replace("owner: ", "owner: landing "), ME), 0, "landing <me> is still mine");
  assert.equal(go(OWNED.replace(/\n/g, "\r\n"), ME), 0, "CRLF body");
  const NO_FENCE = "the PR body has no ```handoff block with an owner: line";
  const refused = [
    ["not owned", OWNED.replace("session_01ME", "session_01OTHER"), ME, "the Hand-off owner is cloud:session_01OTHER, not this session (cloud:session_01ME)"],
    ["no session", OWNED, {}, "this is not a cloud session (CLAUDE_CODE_REMOTE_SESSION_ID unset), so it cannot hold the lease"],
    ["released", OWNED.replace("owner: ", "owner: released "), ME, "the lease is released (owner: released cloud:session_01ME); adopt it and write your lease first (skill steward §Lane 3)"],
    ["no handoff block", "## Plan\n- [ ] land: x", ME, NO_FENCE],
    ["owner line missing", "```handoff\nhead: abc\nnext: x\n```", ME, NO_FENCE],
    ["empty owner", "```handoff\nowner:\n```", ME, NO_FENCE],
    ["owner: none", OWNED.replace("cloud:session_01ME until 2099-01-01T00:00:00Z", "none"), ME, "the Hand-off owner is none, not this session (cloud:session_01ME)"],
    ["an example fence naming me ahead of the real one", OWNED + "\n" + OWNED.replace("session_01ME", "session_01OTHER"), ME, "the PR body has more than one ```handoff block; keep only the real one"],
    ["owner names a prefix of me", OWNED.replace("session_01ME", "session_01M"), ME, "the Hand-off owner is cloud:session_01M, not this session (cloud:session_01ME)"],
  ];
  const manual = (env) => ["  the lease owner makes the two calls (after ready-gate exits 0):", ...nextCalls(7, undefined, sessionHost(env)).slice(1, 3).map((l) => `  ${l}`)];
  for (const [what, b, env, why] of refused) {
    acts.length = 0;
    assert.equal(go(b, env), 1, what);
    assert.deepEqual(acts, [], `${what}: no gate, no flip, no label`);
    assert.deepEqual(out, [`ship --apply refused #7: owner-only — ${why}. Nothing written.`, ...manual(env)], `${what}: the reason, then this host's two calls`);
  }
  acts.length = 0;
  assert.equal(go(OWNED.replace("session_01ME", "session_01OTHER"), ME, { draft: false }), 1, "an already-ready PR (the label-only branch) is refused too");
  assert.deepEqual(acts, []);
  assert.equal(go("", ME, { getPr: () => ({ error: "HTTP 502" }) }), 1, "an unreadable PR: refused");
  assert.deepEqual(acts, []);
  assert.deepEqual(out, ["ship --apply refused #7: owner-only, and the PR could not be read to check its Hand-off owner (HTTP 502). Nothing written."]);
  assert.deepEqual(applyOwnerRefusal(7, OWNED, "cloud:session_01ME"), []);
  assert.deepEqual(applyOwnerRefusal(7, OWNED.replace("cloud:session_01ME", "claude-cloud:cse_01ME"), "cloud:session_01ME"), []);
  acts.length = 0;
  assert.equal(ship(["--pr", "7"], { run: () => 0, log: () => {}, closing: () => ({ ok: true, lines: [] }), getFiles: () => ({ json: [] }), getPr: () => ({ json: { state: "open", draft: true, labels: [], body: "" } }),
    getComments: () => ({ json: [] }), flip: () => (acts.push("flip"), {}), label: () => (acts.push("land"), {}), env: {} }), 0, "plain ship-pr (no --apply) needs no owner");
  assert.deepEqual(acts, []);
});

test("ship-pr --apply: a red gate flips nothing; a green gate makes exactly the flip and the land POST; hints are gh api REST", () => {
  const acts = [], out = [];
  const go = (code, pr = { draft: true, labels: [] }, argv = ["--pr", "7", "--apply", "--unsubscribed"]) => {
    const fixture = shipFixture(pr);
    out.length = 0;
    return ship(argv, { run: () => code, log: (l) => out.push(l), closing: () => ({ ok: true, lines: [] }), getFiles: () => ({ json: [] }), getPr: fixture.getPr, getReceipt: fixture.getReceipt, getComments: () => ({ json: [] }),
      flip: (n) => { acts.push(["flip", n]); fixture.update({ draft: false }); return { json: null }; }, label: (n) => (acts.push(["land", n]), { json: [] }), env: ME });
  };
  assert.equal(go(1), 1);
  assert.deepEqual(acts, [], "a red gate: no flip, no label");
  assert.equal(go(3), 3);
  assert.deepEqual(acts, []);
  assert.equal(go(0), 0);
  assert.deepEqual(acts, [["flip", 7], ["land", 7]]);
  acts.length = 0;
  assert.equal(go(1, { draft: false, labels: [] }), 0, "an already-ready PR needs only the label (the gate is not run)");
  assert.deepEqual(acts, [["land", 7]]);
  acts.length = 0;
  assert.equal(go(0, { draft: false, labels: [{ name: "land" }] }), 0);
  assert.deepEqual(acts, [], "idempotent");
  assert.equal(go(0, { draft: false, state: "closed", merged_at: "2026-12-01T00:00:00Z", labels: [] }), 1, "a merged PR: refused");
  assert.equal(go(1, { draft: false, state: "closed", labels: [] }), 1, "a closed PR: refused");
  assert.deepEqual(acts, [], "nothing written on a closed or merged PR");
  assert.equal(go(0, { draft: true, labels: [] }, ["--pr", "7"]), 0);
  assert.deepEqual(acts, [], "without --apply nothing is written");
  const [, flip, land, both] = nextCalls(7);
  assert.equal(flip.split("   (")[0], "1. gh api -X POST repos/brycejmurrin/f1-game/pulls/7/ccr/ready_for_review");
  assert.equal(land.split("   (")[0], "2. gh api -X POST repos/brycejmurrin/f1-game/issues/7/labels -f 'labels[]=land'");
  assert.equal(both.split(";")[0], "or both in one call, after step 0: node tools/ci/ship-pr.mjs --pr 7 --apply --unsubscribed (the Hand-off owner only)");
  assert.equal(planEdit("## Plan\n- [ ] it's open\n- [ ] land: x", "abc", 7)[2].split(" --evidence")[0], "  tick:   node tools/ci/gh-body.mjs --pr 7 --tick 'it'\\''s open'");
});

test("ship-pr --apply refuses without --unsubscribed before anything runs; a refused gate says re-subscribe (#8502 row 4)", () => {
  const acts = [], out = [];
  const go = (argv, code = 0) => {
    const fixture = shipFixture();
    out.length = 0;
    return ship(argv, { run: () => (acts.push("gate"), code), log: (l) => out.push(l),
      closing: () => (acts.push("closing"), { ok: true, lines: [] }), getFiles: () => ({ json: [] }), getPr: fixture.getPr, getReceipt: fixture.getReceipt,
      getComments: () => ({ json: [] }), flip: () => { acts.push("flip"); fixture.update({ draft: false }); return {}; }, label: () => (acts.push("land"), {}), env: ME });
  };
  assert.equal(go(["--pr", "7", "--apply"]), 1);
  assert.deepEqual(acts, [], "no gate, no flip, no label");
  assert.deepEqual(out, ["ship --apply refused #7: call unsubscribe_pr_activity on #7 first, then re-run with --apply --unsubscribed (your own flip and `land` would otherwise wake you for nothing, #8502 row 4). Nothing written."]);
  assert.equal(go(["--pr", "7", "--apply", "--unsubscribed"], 1), 1);
  assert.deepEqual(acts, ["closing", "gate"], "a refused gate flips nothing");
  assert.equal(out[0], "ship --apply: nothing flipped; you unsubscribed for the flip, so subscribe_pr_activity on #7 again before you end the turn");
  acts.length = 0;
  assert.equal(go(["--pr", "7", "--apply", "--unsubscribed"]), 0);
  assert.deepEqual(acts, ["closing", "gate", "flip", "land"]);
  assert.equal(out.at(-1), "land requested on #7: refresh the Hand-off (node tools/ci/gh-body.mjs --pr 7 --set 'owner: landing <host>:<id>'), send UNOWNED #7 <head7>, end the turn; GitHub merges it, not you.");
  assert.equal(nextCalls(7)[0], "0. unsubscribe_pr_activity on #7 FIRST (host tool): your own flip and `land` otherwise wake you for nothing (#8502 row 4)");
});

test("ship-pr prints each host's own ready route; --apply is offered on Claude only (#10655)", () => {
  assert.equal(sessionHost({ CLAUDE_CODE_REMOTE_SESSION_ID: "cse_01AB" }), "claude");
  assert.equal(sessionHost({ CURSOR_AGENT: "1" }), "cursor");
  assert.equal(sessionHost({ CURSOR_AGENT: "0" }), null);
  assert.equal(sessionHost({}), null);
  assert.equal(isClaudeOwner("cloud:session_01AB"), true);
  assert.equal(isClaudeOwner("cursor:bc-x"), false);
  const claude = nextCalls(7, undefined, "claude"), cursor = nextCalls(7, undefined, "cursor"), other = nextCalls(7, undefined, null);
  assert.deepEqual(claude, nextCalls(7), "Claude is the default");
  for (const lines of [claude, cursor, other]) assert.equal(lines.length, 4);
  const head = (l) => l.split("   (")[0];
  assert.deepEqual(cursor.slice(1, 3).map(head), ["1. ManagePullRequest update_pr #7 draft:false", "2. EditPullRequestLabels #7 add land"]);
  assert.deepEqual(cursor.filter((l) => /\/ccr\/|unsubscribe_pr_activity/.test(l)), [], "Cursor gets no Claude proxy or Claude host tool");
  assert.deepEqual(other.slice(1, 3).map(head), ["1. gh api -X POST repos/brycejmurrin/f1-game/pulls/7/ccr/ready_for_review", "2. gh api -X POST repos/brycejmurrin/f1-game/issues/7/labels -f 'labels[]=land'"], "Codex/local: the REST lines");
  assert.deepEqual(other.slice(1, 3).map((l) => /\(connector: [^)]*\)/.exec(l)?.[0]), ["(connector: ManagePullRequest update_pr draft:false)", "(connector: EditPullRequestLabels add land)"], "with the connector form beside each");
  for (const lines of [cursor, other]) {
    assert.deepEqual(lines.filter((l) => /--apply --unsubscribed/.test(l)), [], "no --apply offer off Claude");
    assert.equal(lines[3].split(" (it refuses here)")[0], "--apply is Claude-cloud only");
  }
  const out = [];
  const plain = (env) => { out.length = 0; ship(["--pr", "7"], { run: () => 0, log: (l) => out.push(l), closing: () => ({ ok: true, lines: [] }), getFiles: () => ({ json: [] }), getPr: () => ({ json: { state: "open", draft: true, labels: [], body: "" } }), getComments: () => ({ json: [] }), env }); return out; };
  assert.deepEqual(plain({ CURSOR_AGENT: "1" }), cursor, "a passing ship on Cursor prints Cursor's route");
  assert.deepEqual(plain(ME), claude);
  const ownedCursor = OWNED.replace("cloud:session_01ME", "cursor:bc-01234567-89ab-cdef-0123-456789abcdef");
  assert.deepEqual(applyOwnerRefusal(7, ownedCursor, "cursor:bc-01234567-89ab-cdef-0123-456789abcdef", { claudeOnly: false }), [], "--review: a Cursor lease owner still passes");
});

test("ship-pr: ready-gate not-draft on an already-ready PR prints add land only (host route), exit 0", () => {
  assert.equal(readyGateLandOnly({ state: "open", draft: false }), true);
  assert.equal(readyGateLandOnly({ state: "open", draft: true }), false);
  const out = [];
  const deps = (prJson, code) => ({
    run: () => code,
    log: (l) => out.push(l),
    closing: () => ({ ok: true, lines: [] }), getFiles: () => ({ json: [] }),
    getPr: () => ({ json: prJson }),
    getComments: () => ({ json: [] }),
    env: { CURSOR_AGENT: "1" },
  });
  const readyBody = ["## Plan", "- [x] work", "- [ ] land: flip ready → `land` label → land.yml `gate` merges it"].join("\n");
  const prJson = { state: "open", draft: false, labels: [], body: readyBody, head: { sha: "a".repeat(40) } };
  assert.equal(ship(["--pr", "7"], deps(prJson, 1)), 0, out.join("\n"));
  assert.deepEqual(out.slice(0, 3), nextCallsLandOnly(7, undefined, "cursor"), "Cursor: land only, no ccr flip");
  assert.ok(out.at(-1)?.includes("not-draft"), out.at(-1));
  assert.deepEqual(out.filter((l) => /ccr\/ready_for_review/.test(l)), []);
  out.length = 0;
  assert.equal(ship(["--pr", "7", "--host", "cursor"], deps({ ...prJson, draft: true }, 0)), 0);
  assert.deepEqual(out.slice(0, 4), nextCalls(7, undefined, "cursor"), "--host cursor: flip route even without CURSOR_AGENT in env");
});

test("ship-pr rechecks adoption, the head, Plan and owner before each write", () => {
  const moved = { head: { sha: "2".repeat(40) } };
  const adopted = { body: "adopts PR #7 — codex:session_01ME", created_at: "2026-12-08T05:00:00Z" };
  const cases = [
    { initialComments: { error: "HTTP 503" }, expected: [3, []] },
    { finalComments: { error: "HTTP 503" }, expected: [3, ["gate"]] },
    { initial: { comments: 1 }, expected: [3, []] },
    { finalComments: { json: [adopted] }, expected: [1, ["gate"]] },
    { finalComments: { json: [{ ...adopted, body: "releases PR #7" }] }, expected: [1, ["gate"]] },
    { afterGate: moved, expected: [1, ["gate"]] },
    { afterGate: { body: `## Plan\n- [ ] new work\n\n${OWNED}` }, expected: [1, ["gate"]] },
    { afterGate: { body: OWNED.replace("cloud:", "codex:") }, expected: [1, ["gate"]] },
    { afterGate: { labels: [{ name: "hold" }] }, expected: [1, ["gate"]] },
    { receipt: { head: moved.head.sha }, expected: [1, ["gate"]] },
    { receipt: { at: new Date(Date.now() - 60_000).toISOString() }, expected: [1, ["gate"]] },
    { afterFlip: moved, expected: [1, ["gate", "flip"]] },
    { afterFlip: { draft: true }, expected: [3, ["gate", "flip"]] },
  ];
  for (const variant of cases) {
    const writes = [];
    const fixture = shipFixture(variant.initial);
    const result = ship(["--pr", "7", "--apply", "--unsubscribed"], {
      closing: () => ({ ok: true }), getFiles: () => ({ json: [] }), log: () => {}, env: ME, getPr: fixture.getPr,
      getComments: () => (writes.length ? variant.finalComments : variant.initialComments) ?? { json: [] },
      getReceipt: (n) => ({ ...fixture.getReceipt(n), ...variant.receipt }),
      run: () => { writes.push("gate"); fixture.update(variant.afterGate); return 0; },
      flip: () => { writes.push("flip"); fixture.update({ draft: false, ...variant.afterFlip }); return {}; },
      label: () => { writes.push("land"); return {}; },
    });
    assert.deepEqual([result, writes], variant.expected, JSON.stringify(variant));
  }
});

test("member-scoped claims: scopedMembers and memberKey read the one grammar; a scoped claim blocks only its members (#8502 row 9)", () => {
  const c = (body, at = "2026-12-04T00:00:00Z") => ({ body, created_at: at, html_url: "u" });
  assert.deepEqual(scopedMembers("claims #7 — x:A\nScope: m1, m3 only"), ["1", "3"]);
  assert.deepEqual(scopedMembers("Pick #8 only"), ["8"]);
  assert.deepEqual(scopedMembers("members 2 and 4 only"), ["2", "4"]);
  assert.deepEqual(scopedMembers("claims #7 — x:A"), []);
  for (const [k, want] of [["m3", "3"], ["3", "3"], ["#03", "3"], ["pick 3", "3"], ["x", null], [null, null]]) assert.equal(memberKey(k), want, String(k));
  const scoped = [c("claims #7 — x:A\nScope: m1, m3 only")];
  assert.equal(claimState(scoped, 7).blocking, null, "no member asked: a scoped claim blocks nobody (as before)");
  assert.equal(claimState(scoped, 7, { member: "m2" }).blocking, null);
  assert.equal(claimState(scoped, 7, { member: "m3" }).blocking.owner, "x:A");
  assert.equal(claimState([c("claims #7 — x:A")], 7, { member: "m2" }).blocking.owner, "x:A", "an unscoped claim blocks every member");
  const st = claimState([c("claims #7 — x:A\nScope: m1 only", "2026-12-04T01:00:00Z"), c("claims #7 — y:B\nScope: m1 only"), c("releases #7 — x:A")], 7, { member: 1 });
  assert.equal(st.blocking.owner, "y:B", "an owner-named release frees only that owner's member claim");
  assert.deepEqual(st.live.map((x) => [x.owner, x.at]), [["y:B", "2026-12-04T00:00:00Z"]]);
});

test("open-pr --member: refuses a member another session holds, opens beside a sibling's member, scopes its own claim", () => {
  const c = (body) => ({ body, created_at: "2026-12-04T00:00:00Z", html_url: "u" });
  const go = (comments, member) => {
    const writes = [], out = [];
    const call = (p, o) => {
      if (o) { writes.push([p, o.body]); return { json: { number: 9, html_url: "pr/9", labels: [] } }; }
      if (p === "issues/7") return { json: { labels: [] } };
      if (p.startsWith("issues/7/comments")) return { json: comments };
      return { json: [] };
    };
    const code = openPr(["--issue", "7", "--title", "t", "--body-file", "b", "--branch", "claude/x", "--owner", "cloud:me", ...(member ? ["--member", member] : [])],
      { call, readFile: () => "Refs #7", log: (l) => out.push(l) });
    return { code, writes, out };
  };
  const held = go([c("claims #7 — cloud:other\nScope: m2 only")], "m2");
  assert.equal(held.code, 1);
  assert.equal(held.writes.length, 0);
  assert.equal(held.out[0], "open-pr refused: #7 m2 was claimed first by cloud:other u — an older claim wins: stand down (steward §Lane 1); nothing opened");
  const sib = go([c("claims #7 — cloud:other\nScope: m2 only")], "3");
  assert.equal(sib.code, 0);
  const claim = sib.writes.find(([p]) => p === "issues/7/comments");
  assert.equal(claim[1].body.split("\n\n---")[0], "claims #7 — cloud:me\n\nScope: m3 only\n\nPR #9");
  assert.equal(go([], "x").code, 1, "a member with no number refuses");
});

test("gh-body review cases: a commented handoff example, an empty Plan, CRLF endings and a 4-backtick fence", () => {
  const commented = ["## Plan", "- [ ] a", "## Hand-off", "<!-- example:", "```handoff", "head: x", "```", "-->", "```handoff", "head: abc", "```"].join("\n");
  const r = applyOp(commented, "set", "owner: cloud:s until z").body.split("\n");
  assert.deepEqual(r.slice(-3), ["head: abc", "owner: cloud:s until z", "```"], "the key lands in the real block, never the commented example");
  assert.equal(applyOp(commented, "set", "head: def").body.split("\n")[9], "head: def");
  assert.equal(applyOp(commented, "set", "head: def").body.split("\n")[5], "head: x", "the commented example is untouched");
  const empty = applyOp("## Plan\n\n## Hand-off\n```handoff\n```", "append", "first").body.split("\n");
  assert.deepEqual(empty.slice(0, 2), ["## Plan", "- [ ] first"], "an empty Plan gets the item under its heading");
  const crlf = "## Plan\r\n- [ ] a\r\n- [ ] b";
  assert.equal(applyOp(crlf, "tick", "b").body, "## Plan\r\n- [ ] a\r\n- [x] b", "a replaced line keeps its own ending");
  assert.equal(applyOp(crlf, "append", "c").body, "## Plan\r\n- [ ] a\r\n- [ ] b\r\n- [ ] c", "an insert copies its neighbour's ending");
  const fenced = ["## Plan", "````md", "```", "- [ ] inside", "````", "- [ ] outside"].join("\n");
  assert.deepEqual(openItems(fenced).map((x) => x.text), ["outside"], "a shorter inner fence does not close a 4-backtick fence");
  assert.deepEqual(openItems("## Plan\n<!-- a --> <!-- b\n- [ ] hidden\n-->\n- [ ] shown").map((x) => x.text), ["shown"], "two comments on one line: the second stays open");
});

test("gh-body append takes a bare checkbox, and tick repairs the `- [ ] [x]` line the old append wrote", () => {
  const added = (v) => diff(BODY, applyOp(BODY, "append", v).body).added;
  for (const [v, want] of [["[x] done — abc", "- [x] done — abc"], ["[~] later", "- [~] later"], ["[ ] todo", "- [ ] todo"], ["[X] caps", "- [X] caps"],
    ["- [x] dashed", "- [x] dashed"], ["* [ ] star", "* [ ] star"], ["plain", "- [ ] plain"], ["[link](u) text", "- [ ] [link](u) text"]]) assert.deepEqual(added(v), [want], v);
  const bad = "## Plan\n- [ ] [x] shipped — abc\n- [ ] [~] [x] twice\n- [ ] land: x";
  assert.equal(applyOp(bad, "tick", "shipped").body.split("\n")[1], "- [x] shipped — abc", "the text after the stray box is the prefix");
  assert.equal(applyOp(bad, "tick", "[x] shipped", { evidence: "def" }).body.split("\n")[1], "- [x] shipped — abc — def", "so is the line as it stands");
  assert.equal(applyOp(bad, "tick", "twice").body.split("\n")[2], "- [x] twice");
  assert.equal(applyOp(bad, "drop", "twice", { why: "dup" }).body.split("\n")[2], "- [ ] ~~twice~~ — dropped: dup");
});

test("gh-body --replace: exactly one body line, by substring or prefix; 0 or 2+ refuse with the candidates", () => {
  const rep = (p, w) => applyOp(BODY, "replace", p, { with: w });
  assert.deepEqual(diff(BODY, rep("for gh-post", "- [ ] tests for gh-post and open-pr").body), { removed: ["- [ ] tests for gh-post"], added: ["- [ ] tests for gh-post and open-pr"] });
  assert.deepEqual(diff(BODY, rep("lib", "[x] lib — def").body), { removed: ["- [x] lib — abc"], added: ["- [x] lib — def"] }, "a ticked line too, and a bare box gains its dash");
  assert.deepEqual(diff(BODY, rep("next:", "next: ship").body), { removed: ["next: push"], added: ["next: ship"] }, "a Hand-off line");
  assert.deepEqual(diff(BODY, rep("write gh-body", "- [ ] **now:** write it").body).removed, ["- [ ] **now:** write gh-body"], "the one line that STARTS with it wins over lines that contain it");
  const two = rep("tests for", "x");
  assert.equal(two.error, 'replace "tests for" matched 2 body lines; the matches:');
  assert.deepEqual(two.candidates, ["- [ ] tests for gh-body", "- [ ] tests for gh-post"].map((l) => `    ${l}`));
  assert.deepEqual([rep("zzz", "x").error, rep("zzz", "x").candidates], ['replace "zzz" matched 0 body lines', []]);
  assert.equal(rep("an example inside", "x").error, 'replace "an example inside" matched 0 body lines', "a commented line never matches");
  assert.equal(rep("lib", " ").error, "replace: --with <new line> is required (to remove an item use --drop, never delete)");
  assert.equal(applyOp("a\r\nb", "replace", "a", { with: "c" }).body, "c\r\nb");
});

test("gh-body --lease and --head: the owner stays, until = now + duration, 4h cap, --owner when the line has none", () => {
  const now = Date.parse("2026-12-04T10:00:30Z");
  const owner = (b) => b.split("\n").find((l) => l.startsWith("owner:"));
  assert.equal(owner(applyOp(BODY, "lease", "4h", { now }).body), "owner: cloud:s until 2026-12-04T14:00Z");
  assert.equal(owner(applyOp(BODY, "lease", "90m", { now }).body), "owner: cloud:s until 2026-12-04T11:30Z");
  assert.equal(owner(applyOp(BODY.replace("cloud:s until 2026-12-01T20:00Z", "landing cloud:s until 2026-12-01T20:00Z (renewed)"), "lease", "1h", { now }).body), "owner: landing cloud:s until 2026-12-04T11:00Z");
  assert.equal(owner(applyOp(BODY, "lease", "2h", { now, owner: "cursor:bc-1" }).body), "owner: cursor:bc-1 until 2026-12-04T12:00Z", "--owner replaces the id");
  assert.equal(applyOp(BODY, "lease", "5h", { now }).error, "lease: 5h is over the 4h cap (skill steward §Lane 3)");
  for (const d of ["", "soon", "0h", "-1h", "4"]) assert.equal(applyOp(BODY, "lease", d, { now }).error, `lease: expected a duration like 4h or 90m, got ${JSON.stringify(d)}`);
  for (const line of ["owner: none", "owner: released cloud:s", "owner: <host>:<session or agent id> until <ISO UTC>", "next: x"]) {
    const b = BODY.replace(/^owner:.*$/m, line);
    assert.equal(applyOp(b, "lease", "4h", { now }).error, "lease: the Hand-off block has no owner to keep; add --owner <host:id>", line);
    assert.equal(owner(applyOp(b, "lease", "4h", { now, owner: "cloud:n" }).body), "owner: cloud:n until 2026-12-04T14:00Z", line);
  }
  assert.equal(applyOp(BODY, "lease", "4h", { now, owner: "me" }).error, 'lease: expected an owner like cloud:session_…, got "me"');
  assert.equal(applyOp("## Plan\n- [ ] a", "lease", "4h", { now, owner: "cloud:n" }).error, "set: the body has no ```handoff block (PR template §Hand-off)");
  assert.deepEqual(diff(BODY, applyOp(BODY, "head", true, { sha: "1a2b3c4d5e6f7a8b9c0d1a2b3c4d5e6f7a8b9c0d" }).body), { removed: ["head: abc"], added: ["head: 1a2b3c4d"] });
  assert.equal(applyOp(BODY, "head", true, { sha: "" }).error, 'head: git rev-parse HEAD gave ""');
});

test("gh-body repeated ops: argv order, one PATCH, all or nothing with the failing op named", () => {
  const p = (argv) => parseArgs(argv, { values: ["--tick", "--evidence", "--drop", "--why", "--replace", "--with", "--lease", "--owner", "--now"], bools: ["--head"], multi: ["--tick", "--evidence", "--drop", "--why", "--replace", "--with", "--lease", "--owner", "--now", "--head"] }).seq;
  const plan = planOps(p(["--tick", "a", "--evidence", "e1", "--head", "--tick", "b", "--drop", "c", "--evidence", "e2", "--why", "w"]));
  assert.deepEqual(plan.ops.map((o) => [o.flag, o.value, o.extra]), [["--tick", "a", { evidence: "e1" }], ["--head", true, {}], ["--tick", "b", { evidence: "e2" }], ["--drop", "c", { why: "w" }]]);
  assert.deepEqual(planOps(p(["--evidence", "e", "--tick", "a", "--tick", "b"])).ops.map((o) => o.extra), [{ evidence: "e" }, {}], "a modifier given first binds to the next op");
  assert.equal(planOps(p(["--tick", "a", "--why", "w"])).error, "--why goes with --drop");
  assert.equal(planOps(p(["--with", "x"])).error, "--with goes with --replace");
  assert.equal(planOps(p(["--owner", "cloud:n", "--tick", "a"])).error, "--owner goes with --lease");
  assert.equal(planOps(p(["--tick", "a", "--evidence", "1", "--evidence", "2", "--evidence", "3"])).error, "--evidence given twice with no --tick to take it");
  assert.equal(planOps(p(["--now", "a", "--now", "b"])).error, "--now given twice: once per call");
  const ok = applyOps(BODY, planOps(p(["--tick", "tests for gh-body", "--tick", "tests for gh-post", "--evidence", "e1", "--evidence", "e2"])).ops);
  assert.deepEqual(ok.changes.map((c) => c.now), ["- [x] tests for gh-body — e2", "- [x] tests for gh-post — e1"], "the nearest earlier op without one takes the modifier");
  const bad = applyOps(BODY, planOps(p(["--tick", "tests for gh-body", "--tick", "zzz"])).ops);
  assert.deepEqual([bad.at, bad.error, bad.body], ['op 2 of 2 (--tick "zzz")', 'tick "zzz" matched 0 open Plan items; the open items:', undefined]);

  const out = [], writes = [];
  const run = (argv) => { out.length = 0; return body(argv, { ...bodyStore(BODY, writes, out), now: () => Date.parse("2026-12-04T10:00:00Z"), head: () => "feedc0de11223344" }); };
  assert.equal(run(["--pr", "7", "--append", "[x] one — s1", "--tick", "tests for gh-body", "--evidence", "s2", "--append", "two", "--set", "next: ship", "--set", "note: a",
    "--replace", "tests for gh-post", "--with", "- [~] tests for gh-post — #9", "--drop", "write gh-body", "--why", "done elsewhere", "--now", "wait for CI", "--lease", "3h", "--head"]), 0, out.join("\n"));
  assert.equal(writes.length, 1, "ten ops, one PATCH");
  assert.deepEqual(diff(BODY, writes[0][2]), {
    removed: ["- [ ] **now:** write gh-body", "- [ ] tests for gh-body", "- [ ] tests for gh-post", "head: abc", "owner: cloud:s until 2026-12-01T20:00Z", "next: push"],
    added: ["- [ ] ~~**now:** write gh-body~~ — dropped: done elsewhere", "- [x] tests for gh-body — s2", "- [~] tests for gh-post — #9", "- [x] one — s1", "- [ ] two", "- [ ] **now:** wait for CI",
      "head: feedc0de", "owner: cloud:s until 2026-12-04T13:00Z", "next: ship", "note: a"],
  });
  assert.equal(out.at(-1), "gh-body: #7 body updated (10 lines)");
  const lines = writes[0][2].split("\n");
  assert.deepEqual(lines.filter((l) => l === "- [x] one — s1" || l === "- [ ] two"), ["- [x] one — s1", "- [ ] two"], "appends keep their argv order");
  assert.equal(run(["--pr", "7", "--append", "a", "--tick", "write gh-body", "--append", "b"]), 0);
  assert.deepEqual(writes[1][2].split("\n").slice(5, 6), ["- [x] **now:** write gh-body"]);

  assert.equal(run(["--pr", "7", "--tick", "tests for gh-post", "--set", "next: ship", "--replace", "nowhere", "--with", "x", "--append", "y"]), 1);
  assert.deepEqual(out, ['gh-body refused (#7, nothing written): op 3 of 4 (--replace "nowhere"): replace "nowhere" matched 0 body lines']);
  assert.equal(run(["--pr", "7", "--append", "y", "--lease", "9h"]), 1);
  assert.equal(out[0], 'gh-body refused (#7, nothing written): op 2 of 2 (--lease "9h"): lease: 9h is over the 4h cap (skill steward §Lane 3)');
  assert.equal(run(["--pr", "7", "--tick", "zzz"]), 1);
  assert.equal(out[0], 'gh-body refused (#7, nothing written): tick "zzz" matched 0 open Plan items; the open items:', "a single op keeps its line");
  assert.equal(run(["--pr", "7", "--evidence", "x", "--append", "y"]), 1);
  assert.deepEqual(out, ["gh-body: --evidence goes with --tick"]);
  assert.equal(run(["--pr", "7", "--pr", "8", "--append", "y"]), 1, "--pr still never repeats");
  assert.equal(writes.length, 2, "no refusal wrote anything");
  assert.equal(run(["--help"]), 0);
  const help = out[0].split("\n");
  assert.equal(help[0].split(" ")[0], "EXAMPLES");
  assert.deepEqual(help.slice(1, 7).map((l) => /--pr 7 (--\w+)/.exec(l)?.[1]), ["--tick", "--now", "--append", "--replace", "--lease", "--set"], "six examples lead the help");
  assert.deepEqual([/ (--evidence) /.exec(help[1])?.[1], / (--head) /.exec(help[5])?.[1]], ["--evidence", "--head"]);
});

test("open-pr refuses an older claim by another owner before opening anything", () => {
  const calls = [];
  const call = (p, o = {}) => {
    calls.push([o.method || "GET", p]);
    if (/^issues\/\d+$/.test(p)) return { json: { labels: [{ name: "claimed" }] } };
    if (p.startsWith("issues/42/comments?")) return { json: [{ body: "claims #42 — cloud:session_OTHER", html_url: "c/1" }, { body: "> claims #42 — quoted" }] };
    return { json: [] };
  };
  const out = [];
  const rc = openPr(["--issue", "42", "--title", "T", "--body-file", "b"], { call, branchOf: () => "claude/x", readFile: () => "Closes #42", env: { CLAUDE_CODE_REMOTE_SESSION_ID: "cse_A" }, log: (l) => out.push(l) });
  assert.equal(rc, 1);
  assert.deepEqual(calls.filter(([m]) => m === "POST"), [], "no PR, label or comment");
  assert.equal(out[0], "open-pr refused: #42 was claimed first by cloud:session_OTHER c/1 — an older claim wins: stand down (steward §Lane 1); nothing opened");
});

test("claimState: claim → release → new claim; an owner-named release voids only that owner; a scoped claim blocks no one (#8252)", () => {
  const c = (body, url) => ({ body, html_url: url });
  const owners = (s) => [s.blocking?.owner ?? null, s.scoped.map((x) => x.owner), s.released.map((x) => x.owner)];
  assert.deepEqual(owners(claimState([c("claims #7 — cursor:A", "1")], 7)), ["cursor:A", [], []]);
  assert.deepEqual(owners(claimState([c("claims #7 — cursor:A", "1"), c("releases #7 (orchestrator, 14:21Z)\n\nvoid", "2")], 7)), [null, [], ["cursor:A"]]);
  assert.deepEqual(owners(claimState([c("claims #7 — cursor:A"), c("claims #7 — cloud:B"), c("releases #7")], 7)), [null, [], ["cloud:B", "cursor:A"]], "a bare release voids every earlier claim");
  assert.deepEqual(owners(claimState([c("claims #7 — cursor:A"), c("releases #7"), c("claims #7 — cloud:B")], 7)), ["cloud:B", [], ["cursor:A"]], "a claim after the release stands");
  assert.deepEqual(owners(claimState([c("claims #7 — cursor:A"), c("claims #7 — cloud:B"), c("releases #7 — cursor:A")], 7)), ["cloud:B", [], ["cursor:A"]], "an owner-named release voids only that owner");
  assert.deepEqual(owners(claimState([c("claims #7 — cursor:A (posted by grok:DAD)\n\nScope: pick 9 only, per the hand-off"), c("claims #7 — cloud:B (remaining members m1, m3)")], 7)), ["cloud:B", ["cursor:A"], []], "pick 9 only blocks no other member");
  for (const t of ["Scope: members 1, 3 only.", "scoped to m2 and m4 only", "Pick #8 only"]) assert.equal(claimState([c(`claims #7 — x:A\n${t}`)], 7).blocking, null, t);
  assert.equal(claimState([c("claims #7 — x:A\nScope: member 1 (tracks.js carves), one carve per PR")], 7).blocking.owner, "x:A", "a member named without `only` still blocks");
  assert.deepEqual(owners(claimState([c("claims #7 — x:A"), c("releases PR #7"), c("releases #70"), c("> releases #7")], 7)), ["x:A", [], []], "a PR hand-back, another issue or a quote releases nothing");
});

test("open-pr opens past a released claim and posts its own claim", () => {
  const calls = [];
  const call = (p, o = {}) => {
    calls.push([o.method || "GET", p, o.body]);
    if (/^issues\/\d+$/.test(p)) return { json: { labels: [{ name: "claimed" }] } };
    if (p.startsWith("issues/42/comments?")) return { json: [{ body: "claims #42 — cursor:OTHER", html_url: "c/1" }, { body: "releases #42 (orchestrator)", html_url: "c/2" }] };
    if (p === "pulls") return { json: { number: 99, html_url: "u/99", labels: [] } };
    return { json: [] };
  };
  const out = [];
  const rc = openPr(["--issue", "42", "--title", "T", "--body-file", "b"], { call, branchOf: () => "claude/x", readFile: () => "Closes #42", env: { CLAUDE_CODE_REMOTE_SESSION_ID: "cse_A" }, log: (l) => out.push(l) });
  assert.equal(rc, 0, out.join("\n"));
  assert.deepEqual(calls.filter(([m]) => m === "POST").map(([, p]) => p), ["pulls", "issues/99/labels", "issues/42/comments"]);
  assert.ok(out.some((l) => /cursor:OTHER c\/1 was released/.test(l)));
});

// #9173 F1: a groom's hand-rolled PATCH wiped 7 bodies; gh-body refuses a write under half the current body unless
// --allow-shrink, and --prepend gives grooms their lead line without a hand PATCH.
test("gh-body --prepend inserts a lead line or replaces the one with the same key; empty or multi-line refuses", () => {
  const issue = "**remaining:** #1, #2\n\n## Members\n- #1\n- #2";
  assert.equal(applyOp(issue, "prepend", "**remaining:** #2").body, "**remaining:** #2\n\n## Members\n- #1\n- #2");
  assert.equal(applyOp(issue, "prepend", "Status: groomed").body, `Status: groomed\n${issue}`);
  assert.equal(applyOp("\n\nremaining: #1\nx", "prepend", "remaining: none").body, "\n\nremaining: none\nx", "the first non-empty line is the lead");
  assert.ok(applyOp(issue, "prepend", "").error);
  assert.ok(applyOp(issue, "prepend", "a\nb").error);
});

function bodyStore(original, writes, out) {
  let saved = original;
  return {
    get: () => ({ json: { body: saved } }),
    patch: (...args) => {
      writes.push(args);
      saved = args[2];
      return { json: {} };
    },
    log: (line) => out.push(line),
  };
}

test("gh-body refuses a result under 50% of the current body unless --allow-shrink", () => {
  assert.equal(shrinkRefusal("x".repeat(100), "x".repeat(50)), null);
  assert.equal(shrinkRefusal("x".repeat(100), "x".repeat(49)), "refused: the new body is 49 chars, under 50% of the current 100 (#9173 F1: a groom wiped 7 bodies this way); pass --allow-shrink if the cut is meant");
  assert.equal(shrinkRefusal("", "x"), null, "an empty body cannot shrink");
  const big = ["## Plan", "- [ ] **now:** x", `- [ ] ${"long item ".repeat(30)}`, "- [ ] land: y"].join("\n");
  const out = [], writes = [];
  const run = (argv) => { out.length = 0; return body(argv, bodyStore(big, writes, out)); };
  assert.equal(run(["--pr", "7", "--replace", "long item", "--with", "- [ ] short"]), 1);
  assert.equal(writes.length, 0);
  assert.equal(out.at(-1), "gh-body refused: the new body is 50 chars, under 50% of the current 345 (#9173 F1: a groom wiped 7 bodies this way); pass --allow-shrink if the cut is meant (#7, nothing written)");
  assert.equal(run(["--pr", "7", "--replace", "long item", "--with", "- [ ] short", "--allow-shrink"]), 0);
  assert.equal(writes.length, 1);
});

// --allow-shrink must reach api()'s own PATCH shrink guard (#9224) too, and only when the flag is set.
test("gh-body passes allowShrink to api() only with --allow-shrink", () => {
  const cur = "## Plan\n- [ ] **now:** x\n- [ ] land: y";
  const calls = [];
  const run = (argv) => {
    calls.length = 0;
    let saved = cur;
    return body(argv, { request: (p, opts) => {
      calls.push([p, opts]);
      if (opts?.method === "PATCH") saved = opts.body.body;
      return { json: { body: saved } };
    }, log: () => {} });
  };
  assert.equal(run(["--pr", "7", "--append", "z"]), 0);
  const plain = calls.find(([, o]) => o?.method === "PATCH");
  assert.equal(plain[0], "pulls/7");
  assert.equal("allowShrink" in plain[1], false, "no flag: api()'s guard stays on");
  assert.equal(plain[1].expectedBody, cur);
  assert.equal(run(["--pr", "7", "--append", "z", "--allow-shrink"]), 0);
  const lifted = calls.find(([, o]) => o?.method === "PATCH");
  assert.equal(lifted[1].allowShrink, true);
  assert.equal(lifted[1].expectedBody, cur, "explicit shrink still checks for a stale original");
});

test("gh-body rejects missing bodies and only confirms an ambiguous PATCH after matching readback", () => {
  const argv = ["--issue", "7", "--prepend", "remaining: m1"];
  const logs = [];
  const noWrite = () => assert.fail("malformed response must not write");
  assert.equal(body(argv, { get: () => ({ json: {} }), patch: noWrite, log: (l) => logs.push(l) }), 3);
  assert.match(logs.at(-1), /malformed body.*nothing written/);

  for (const matching of [true, false]) {
    const store = bodyStore("Original", [], logs);
    const patch = (...args) => {
      if (matching) store.patch(...args);
      return { error: "connection lost" };
    };
    assert.equal(body(argv, { ...store, patch }), matching ? 0 : 3);
    assert.ok(logs.some((line) => matching ? /readback confirms/.test(line) : /update unverified/.test(line)));
  }
});

test("gh-body refuses an unexpected read shape and verifies the write before reporting success", () => {
  const args = ["--issue", "7", "--prepend", "remaining: m3"];
  const lines = [];
  const log = (line) => lines.push(line);
  assert.equal(body(args, { get: () => ({ json: { wrapper: { body: BODY } } }),
    patch: () => assert.fail("malformed body must never be written"), log }), 3);
  assert.equal(lines.at(-1), "gh-body: missing or malformed body on #7; nothing written");
  assert.equal(body(args, { get: () => ({ json: { body: BODY } }), patch: () => ({ json: {} }), log }), 3);
  assert.equal(lines.at(-1), "gh-body: #7 update unverified; saved body differs from the prepared edit. Reconcile the live body before retrying.");
});

// #9173 F14: an open item appended after the now: item was ticked fails ready-gate's plan row later; warn at once.
test("gh-body --append warns on an open item while no now: item is open", () => {
  const ticked = "## Plan\n- [x] **now:** done — abc\n- [ ] land: x";
  assert.equal(appendWarning(`${ticked}\n- [ ] more`, [{ op: "append", value: "more" }]), "warning: appended 1 open item(s) while no **now:** item is open (\"more\"); ready-gate's plan-open row refuses ship-pr until each is ticked (--tick \"<prefix>\" --evidence \"<sha: verdict>\") or appended as \"[x] …\"");
  assert.equal(appendWarning(`${ticked}\n- [x] more`, [{ op: "append", value: "[x] more" }]), null, "a ticked append is fine");
  assert.equal(appendWarning("## Plan\n- [ ] **now:** x\n- [ ] more\n- [ ] land: y", [{ op: "append", value: "more" }]), null, "an open now: item carries it");
  assert.equal(appendWarning(ticked, [{ op: "tick", value: "x" }]), null);
  const out = [];
  assert.equal(body(["--pr", "7", "--append", "more", "--dry-run"], { get: () => ({ json: { body: ticked } }), patch: () => ({ json: {} }), log: (l) => out.push(l) }), 0);
  assert.ok(out.some((l) => l.startsWith("gh-body warning: appended 1 open item")), out.join("\n"));
});

// #9259 R8: an owner line written with the id a session reads of itself (`cse_X`) names the same session as `session_X`.
test("ownerKey: cse_ becomes session_, the host prefix is kept; ship --apply matches either spelling", () => {
  assert.equal(ownerKey("cloud:cse_01AB"), "cloud:session_01AB");
  assert.equal(ownerKey("cse_01AB"), "session_01AB");
  assert.equal(ownerKey("cloud:session_01AB"), "cloud:session_01AB");
  assert.equal(ownerKey("cursor:bc-x"), "cursor:bc-x");
  assert.equal(ownerKey(null), "");
  const body = (owner) => `## Plan\n- [ ] land: x\n\n\`\`\`handoff\nhead: abc\nowner: ${owner} until 2026-12-08T09:00Z\nnext: y\n\`\`\``;
  const me = sessionOwner({ CLAUDE_CODE_REMOTE_SESSION_ID: "session_X01AB" });
  assert.deepEqual(applyOwnerRefusal(7, body("cloud:cse_X01AB"), me), [], "owner cloud:cse_X, session session_X: the owner check passes");
  assert.deepEqual(applyOwnerRefusal(7, body("cloud:session_X01AB"), sessionOwner({ CLAUDE_CODE_REMOTE_SESSION_ID: "cse_X01AB" })), []);
  const refused = applyOwnerRefusal(7, body("cloud:session_Y01AB"), me);
  assert.match(refused[0] || "", /owner-only — the Hand-off owner is cloud:session_Y01AB, not this session \(cloud:session_X01AB\)/, "another session still refuses");
});

// #9317: `claude-cloud:`, `claude:`, `claude-code:` and `cloud:` are one host for the same session id; cse_ is session_.
test("sameOwner: every Claude cloud host alias pair names one session; another id or host stays different", () => {
  const hosts = ["cloud:", "claude-cloud:", "claude:", "claude-code:", ""];
  for (const a of hosts) for (const b of hosts) for (const [ia, ib] of [["session_X01AB", "session_X01AB"], ["cse_X01AB", "session_X01AB"], ["session_X01AB", "cse_X01AB"]]) {
    assert.equal(sameOwner(`${a}${ia}`, `${b}${ib}`), true, `${a}${ia} ~ ${b}${ib}`);
    assert.equal(sameOwner(`${a}${ia}`, `${b}session_Y01AB`), false, `${a}${ia} !~ ${b}session_Y01AB`);
  }
  assert.equal(sameOwner("cloud:session_1", "claude-cloud:session_12"), false, "a whole id, not a prefix");
  assert.equal(sameOwner("cursor:bc-x", "cursor:bc-x"), true);
  assert.equal(sameOwner("cursor:session_X01AB", "cloud:session_X01AB"), false, "another host is another owner");
  assert.equal(sameOwner("cursor:bc-x", "cloud:bc-x"), false);
  assert.equal(sameOwner("", ""), false);
  assert.equal(sameOwner(null, "cloud:session_X01AB"), false);
});

test("#9317: ship --apply accepts a claude-cloud: / claude: owner line naming this session, refuses another id", () => {
  const body = (owner) => `## Plan\n- [ ] land: x\n\n\`\`\`handoff\nhead: abc\nowner: ${owner} until 2026-12-08T09:00Z\nnext: y\n\`\`\``;
  const me = sessionOwner({ CLAUDE_CODE_REMOTE_SESSION_ID: "cse_X01AB" });
  for (const o of ["claude-cloud:session_X01AB", "claude:session_X01AB", "claude-cloud:cse_X01AB", "landing claude-cloud:session_X01AB"]) {
    assert.deepEqual(applyOwnerRefusal(7, body(o), me), [], o);
  }
  assert.match(applyOwnerRefusal(7, body("claude-cloud:session_Y01AB"), me)[0] || "", /owner-only — the Hand-off owner is claude-cloud:session_Y01AB, not this session/);
});

test("#9317: open-pr treats a claude-cloud: claim on this session as its own, and still stands down for another id", () => {
  const run = (claimer) => {
    const call = (p) => {
      if (/^issues\/\d+$/.test(p)) return { json: { labels: [{ name: "claimed" }] } };
      if (p.startsWith("issues/42/comments?")) return { json: [{ body: `claims #42 — ${claimer}`, html_url: "c/1" }] };
      if (p === "pulls") return { json: { number: 99, html_url: "u/99", labels: [] } };
      return { json: [] };
    };
    const out = [];
    const rc = openPr(["--issue", "42", "--title", "T", "--body-file", "b"], { call, branchOf: () => "claude/x", readFile: () => "Closes #42", env: { CLAUDE_CODE_REMOTE_SESSION_ID: "cse_A1" }, log: (l) => out.push(l) });
    return { rc, out: out.join("\n") };
  };
  for (const o of ["claude-cloud:session_A1", "claude:cse_A1", "cloud:session_A1"]) assert.equal(run(o).rc, 0, `${o}: ${run(o).out}`);
  const other = run("claude-cloud:session_B1");
  assert.equal(other.rc, 1);
  assert.match(other.out, /claimed first by claude-cloud:session_B1/);
  const c = (body) => ({ body, html_url: "u" });
  assert.equal(claimState([c("claims #9 — cloud:session_A1"), c("releases #9 — claude-cloud:session_A1")], 9).blocking, null, "an aliased release voids the claim");
  assert.equal(claimState([c("claims #9 — cloud:session_A1"), c("releases #9 — claude-cloud:session_B1")], 9).blocking.owner, "cloud:session_A1");
});

// #9585 m1: ship-pr --handoff writes the landing hand-off in one PATCH (gh-body's applyOps).

const H_HEAD = "abcdef1234567890".padEnd(40, "0");
const H_NOW = Date.parse("2026-12-09T01:00:00Z");
const H_BODY = ["## Goal", "x", "## Plan", "- [x] the work — 1111: pass", "- [ ] land: flip ready → `land` label → land.yml `gate` merges it",
  "## Hand-off", "```handoff", "head: 11112222", "owner: cloud:session_01ME until 2026-12-09T03:00Z", "next: land (check-in trig_01ABC)", "```"].join("\n");
const H_LANDED = H_BODY
  .replace("- [ ] land: flip ready", "- [x] land: flip ready")
  .replace("merges it\n", "merges it — abcdef12: land requested\n")
  .replace("head: 11112222", "head: abcdef12")
  .replace("owner: cloud:session_01ME until 2026-12-09T03:00Z", "owner: landing cloud:session_01ME until 2026-12-09T05:00Z");

function handoffFixture(initial = {}, { afterLand, afterPatch, patchError } = {}) {
  let pr = { state: "open", draft: true, labels: [], body: H_BODY, head: { sha: H_HEAD }, ...initial };
  const receipt = { kind: "ready", head: H_HEAD, planHash: planHash(pr.body), ok: true };
  const patches = [], acts = [], out = [], comments = [];
  const deps = {
    run: () => 0, log: (l) => out.push(l), closing: () => ({ ok: true, lines: [] }), getFiles: () => ({ json: [] }), getComments: () => ({ json: comments }),
    getPr: () => ({ json: pr }), getReceipt: (n) => ({ ...receipt, pr: n, at: new Date().toISOString() }),
    flip: () => { acts.push("flip"); pr = { ...pr, draft: false }; return { json: null }; },
    label: () => {
      acts.push("land");
      pr = { ...pr, labels: [{ name: "land" }] };
      afterLand?.(pr, comments);
      return { json: [] };
    },
    patch: (n, body, expected) => {
      patches.push({ n, body, expected });
      pr = { ...pr, body };
      afterPatch?.(pr, comments);
      return patchError ? { error: patchError } : { json: {} };
    },
    now: () => H_NOW, env: ME,
  };
  return { deps, patches, acts, out, pr: () => pr };
}
const H_ARGV = ["--pr", "7", "--apply", "--unsubscribed", "--handoff"];

test("--handoff: ONE PATCH carries the land tick, the landing lease and head:", () => {
  const f = handoffFixture();
  assert.equal(ship(H_ARGV, f.deps), 0);
  assert.deepEqual(f.acts, ["flip", "land"]);
  assert.equal(f.patches.length, 1, "exactly one body write");
  assert.equal(f.patches[0].body, H_LANDED);
  assert.equal(f.patches[0].expected, H_BODY, "the PATCH is pinned to the body it was built from");
  assert.equal(f.out.filter((l) => l.startsWith("land requested on #7:")).length, 0, "no hand-chain hint when --handoff writes it");
});

test("--handoff prints the exact UNOWNED send line and the trig_ id to delete", () => {
  const f = handoffFixture();
  ship(H_ARGV, f.deps);
  // Retro R10 D3: the paste-ready `= handoff steps` block now follows these three lines.
  const at = f.out.findIndex((l) => l.startsWith("send: UNOWNED #7"));
  assert.deepEqual(f.out.slice(at, at + 3), [
    "send: UNOWNED #7 abcdef1   (send_message to the session `node tools/ci/brief.mjs send orchestrator \"UNOWNED #7 abcdef1\"` prints)",
    "delete: trig_01ABC   (delete_trigger: the check-in this body names)",
    "then end the turn; GitHub merges it, not you.",
  ]);
  assert.equal(f.out[at + 3], "= handoff steps #7 (paste in order):");
  assert.equal(handoffSends(7, H_HEAD, "no trigger")[1], "delete: no trig_ id in the body (delete_trigger any send_later you armed)");
});

test("--handoff refuses drift on either side of the body write and reports partial progress", () => {
  const drift = {
    head: (pr) => { pr.head = { sha: "2".repeat(40) }; },
    Plan: (pr) => { pr.body = pr.body.replace("- [x] the work", "- [ ] the work"); },
    owner: (pr) => { pr.body = pr.body.replace("session_01ME", "session_01OTHER"); },
    adoption: (_, comments) => comments.push({ body: "adopts PR #7 — cloud:session_01OTHER", created_at: "2026-12-09T01:30:00Z" }),
    release: (_, comments) => comments.push({ body: "releases PR #7", created_at: "2026-12-09T01:30:00Z" }),
    hold: (pr) => pr.labels.push({ name: "hold" }),
    "missing land": (pr) => { pr.labels = []; },
    draft: (pr) => { pr.draft = true; },
    closed: (pr) => { pr.state = "closed"; },
    merged: (pr) => { pr.merged = true; },
  };
  for (const [name, change] of Object.entries(drift)) {
    for (const phase of ["afterLand", "afterPatch"]) {
      const caseName = `${name} ${phase}`;
      const f = handoffFixture({}, { [phase]: change });
      assert.equal(ship(H_ARGV, f.deps), 1, caseName);
      assert.equal(f.patches.length, phase === "afterLand" ? 0 : 1, caseName);
      assert.deepEqual(f.acts, ["flip", "land"], caseName);
      assert.equal(f.out.some((line) => line.startsWith("send:") || line.startsWith("delete:")), false, caseName);
      const partial = phase === "afterLand" ? "reached the land-label step" : "PATCH unverified";
      assert.equal(f.out.at(-1).includes(partial), true, caseName);
    }
  }
});

test("--handoff confirms an ambiguous PATCH only with matching live authorization and body", () => {
  const saved = handoffFixture({}, { patchError: "response lost" });
  assert.equal(ship(H_ARGV, saved.deps), 0);
  assert.equal(saved.patches.length, 1);
  assert.equal(saved.out.some((line) => line.startsWith("send: UNOWNED #7 abcdef1")), true);

  const moved = handoffFixture({}, { afterPatch: (pr) => { pr.body += "\nOther saved text"; }, patchError: "response lost" });
  assert.equal(ship(H_ARGV, moved.deps), 3);
  assert.equal(moved.patches.length, 1);
  assert.equal(moved.out.some((line) => line.startsWith("send:")), false);
});

test("--handoff re-run is idempotent: no flip, no label, no PATCH, the same send line", () => {
  const f = handoffFixture();
  assert.equal(ship(H_ARGV, f.deps), 0);
  const tail = (out) => out.slice(out.findIndex((l) => l.startsWith("send: UNOWNED #7")));
  const first = tail(f.out);
  f.out.length = 0;
  assert.equal(ship(H_ARGV, f.deps), 0);
  assert.deepEqual(f.acts, ["flip", "land"], "the second run writes no flip or label");
  assert.equal(f.patches.length, 1, "the second run writes no body");
  assert.equal(f.out[f.out.findIndex((l) => l.startsWith("send: UNOWNED #7")) - 1], "ship --handoff: #7 hand-off already written (no PATCH)");
  assert.deepEqual(tail(f.out), first, "the same send lines and hand-off block");
  const e = handoffEdit(H_LANDED, { me: "cloud:session_01ME", head: H_HEAD, now: H_NOW });
  assert.deepEqual([e.body, e.ops.length], [H_LANDED, 0]);
  const lapsed = handoffEdit(H_LANDED, { me: "cloud:session_01ME", head: H_HEAD, now: Date.parse("2026-12-09T06:00:00Z") });
  assert.equal(lapsed.body, H_LANDED.replace("T05:00Z", "T10:00Z"), "a lapsed landing lease is renewed");
});

test("--handoff needs --apply; a red gate writes no hand-off", () => {
  const f = handoffFixture();
  assert.equal(ship(["--pr", "7", "--handoff"], f.deps), 1);
  assert.equal(f.out[0], "ship refused #7: --handoff writes the landing hand-off after --apply; run --apply --unsubscribed --handoff");
  const red = handoffFixture();
  assert.equal(ship(H_ARGV, { ...red.deps, run: () => 1 }), 1);
  assert.deepEqual([red.acts, red.patches], [[], []]);
});

test("owner forms: claude-code-cloud: and cloud: name one session; --handoff writes the cloud: form", () => {
  assert.equal(leaseOwnerKey("claude-code-cloud:session_01ME"), leaseOwnerKey("cloud:session_01ME"));
  assert.equal(leaseOwnerKey("landing claude-code-cloud:cse_01ME"), "cloud:session_01ME");
  const body = H_BODY.replace("owner: cloud:", "owner: claude-code-cloud:");
  assert.deepEqual(applyOwnerRefusal(7, body, "cloud:session_01ME"), []);
  assert.equal(applyOwnerRefusal(7, body.replace("01ME", "01OTHER"), "cloud:session_01ME")[0], "ship --apply refused #7: owner-only — the Hand-off owner is claude-code-cloud:session_01OTHER, not this session (cloud:session_01ME). Nothing written.");
  const f = handoffFixture({ body });
  assert.equal(ship(H_ARGV, f.deps), 0);
  assert.equal(f.patches[0].body, H_LANDED);
});

// #10649 3: one PR per issue — an open PR on another branch that closes the issue refuses; a sibling member's Refs PR does not.
test("open-pr refuses a second PR for an issue another branch's open PR already closes", async () => {
  const { duplicateFor } = await import("../../tools/ci/open-pr.mjs");
  const other = { number: 50, head: { ref: "claude/other" }, html_url: "pr/50", body: "## Goal\nCloses #7" };
  assert.equal(duplicateFor([other], 7, "claude/x"), other);
  assert.equal(duplicateFor([other], 7, "claude/other"), null, "the branch's own PR is the idempotent path");
  assert.equal(duplicateFor([{ ...other, body: "Refs #7" }], 7, "claude/x"), null, "a member's Refs PR closes nothing");
  assert.equal(duplicateFor([other], 8, "claude/x"), null);
  const go = (prs, extra = []) => {
    const writes = [], out = [];
    const call = (p, o) => {
      if (o) { writes.push(p); return { json: { number: 9, html_url: "pr/9", labels: [] } }; }
      if (p === "issues/7") return { json: { labels: [] } };
      if (p.startsWith("pulls?state=open&per_page")) return { json: prs };
      return { json: [] };
    };
    const code = openPr(["--issue", "7", "--title", "t", "--body-file", "b", "--branch", "claude/x", "--owner", "cloud:me", ...extra],
      { call, readFile: () => "Closes #7", log: (l) => out.push(l) });
    return { code, writes, out };
  };
  const dup = go([other]);
  assert.equal(dup.code, 1);
  assert.deepEqual(dup.writes, [], "nothing opened, labelled or claimed");
  assert.equal(dup.out.at(-1), "open-pr refused: #7 already has open PR #50 (claude/other) closing it pr/50 — adopt or close that PR, never a second one; nothing opened");
  assert.equal(go([{ ...other, body: "Refs #7" }], ["--member", "2"]).code, 0, "a sibling member's PR does not block");
  assert.equal(go([]).code, 0);
});

// #10801: the footer names the posting host; the default stays Claude Code and no host's footer is ever doubled.
test("gh-post --footer: a host-specific footer, once, matching the provenance signature; the default unchanged (#10801)", async () => {
  const { isDecisionComment, OWNER } = await import("../../tools/ci/lib/provenance.mjs");
  const asOwner = (body) => ({ body, user: { login: OWNER }, performed_via_github_app: null, created_at: "2026-12-11T00:00:00Z" });
  assert.equal(isDecisionComment(asOwner("decision: A")), true, "control: an unmarked owner decision counts");
  assert.equal(footerFor(), FOOTER);
  assert.equal(footerFor("nope"), null);
  for (const h of ["claude", "cursor", "codex", "grok"]) {
    const once = withFooter("hi", h);
    assert.equal(isDecisionComment(asOwner(withFooter("decision: A", h))), false, `${h} footer shadows as an agent post`);
    assert.equal(withFooter(once, h), once, `${h}: a second pass adds nothing`);
    assert.equal(withFooter(once, "claude"), once, `${h}: another host's pass adds nothing`);
  }
  assert.equal(withFooter("hi", "grok"), "hi\n\n---\n_Generated by Grok_");
  const out = [];
  const dry = (argv) => post([...argv, "--dry-run"], { post: () => assert.fail("dry-run posts nothing"), stdin: () => "ack", log: (l) => out.push(l) });
  assert.equal(dry(["--issue", "5", "--footer", "grok"]), 0);
  assert.equal(out.at(-1), "gh-post --dry-run: would post on #5:\nack\n\n---\n_Generated by Grok_");
  assert.equal(dry(["--issue", "5"]), 0);
  assert.equal(out.at(-1), "gh-post --dry-run: would post on #5:\nack" + FOOTER, "the default is unchanged");
  assert.equal(dry(["--issue", "5", "--footer", "bard"]), 1, "an unknown host refuses");
});

// #10801 remainder: gh-body's --release/--adopt comments and open-pr's claim comment name the posting host too.
test("gh-body --release --footer names the host in the releases comment; the default unchanged; an unknown host writes nothing (#10801)", () => {
  const owner = "cloud:session_me";
  const run = (extra) => {
    let saved = ["## Plan", "- [ ] land: y", "## Hand-off", "```handoff", "head: abc12345", `owner: ${owner} until 2026-12-14T23:30Z`, "```"].join("\n");
    const writes = [], comments = [], out = [];
    const code = body(["--release", "--pr", "7", ...extra], {
      get: () => ({ json: { number: 7, state: "open", body: saved, labels: [], head: { sha: "feedc0de1122", ref: "b" }, title: "t" } }),
      patch: (kind, n, b) => { writes.push("PATCH"); saved = b; return { json: {} }; },
      comments: () => ({ json: comments }),
      post: (n, b) => { writes.push(b); comments.push({ body: b, created_at: "2026-12-14T20:00:30Z" }); return { json: {} }; },
      log: (l) => out.push(l), self: () => owner,
    });
    return { code, posts: writes.filter((w) => w !== "PATCH"), writes, out };
  };
  const grok = run(["--footer", "grok"]);
  assert.equal(grok.code, 0, grok.out.join("\n"));
  assert.equal(grok.posts.length, 1);
  assert.ok(grok.posts[0].endsWith(footerFor("grok")), grok.posts[0]);
  assert.ok(!grok.posts[0].includes("Claude Code"), "one footer, the named host's");
  const dflt = run([]);
  assert.equal(dflt.code, 0, dflt.out.join("\n"));
  assert.ok(dflt.posts[0].endsWith(FOOTER), "the default is unchanged");
  const bad = run(["--footer", "bard"]);
  assert.equal(bad.code, 1);
  assert.deepEqual(bad.writes, [], "an unknown host refuses before any write");
  assert.equal(body(["--adopt", "--pr", "7", "--footer", "bard"], { log: () => {}, get: () => assert.fail("refused before any read") }), 1, "--adopt checks it too");
});

test("open-pr --footer names the host in the claim comment; it defaults to the --lane host, so claude (#10801)", () => {
  const claim = (extra) => {
    const posts = [], out = [];
    const call = (p, o = {}) => {
      if (o.method === "POST") posts.push([p, o.body]);
      if (/^issues\/\d+$/.test(p)) return { json: { labels: [] } };
      if (p === "pulls" && o.method === "POST") return { json: { number: 99, html_url: "u/99", labels: [] } };
      return { json: [] };
    };
    const code = openPr(["--issue", "42", "--title", "T", "--body-file", "b", "--branch", "claude/x", "--owner", "cloud:me", ...extra],
      { call, readFile: () => "Closes #42", log: (l) => out.push(l) });
    return { code, out, posts, comment: posts.find(([p]) => p === "issues/42/comments")?.[1].body };
  };
  const dflt = claim([]);
  assert.equal(dflt.code, 0, dflt.out.join("\n"));
  assert.ok(dflt.comment.endsWith(FOOTER), "the default is unchanged");
  assert.ok(claim(["--lane", "cursor"]).comment.endsWith(footerFor("cursor")), "a cursor lane claims as Cursor");
  const grok = claim(["--lane", "cursor", "--footer", "grok"]).comment;
  assert.ok(grok.endsWith(footerFor("grok")) && !grok.includes("Cursor"), "--footer wins over the lane, once");
  const bad = claim(["--footer", "bard"]);
  assert.equal(bad.code, 1);
  assert.deepEqual(bad.posts, [], "an unknown host opens, labels and claims nothing");
});
