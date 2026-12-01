// @doc PR write CLIs (#8053): guard parity with bash-guard.py, gh-body one-line edits, gh-post footer, open-pr idempotence, ship-pr --apply. Fixture API only.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { OWNER_ONLY_LABELS, guardOwnerOnly, bodyRefusal, labelRefusal, withFooter, FOOTER, parseArgs, sessionOwner } from "../../tools/ci/lib/write-guard.mjs";
import { main as body, applyOp, openItems } from "../../tools/ci/gh-body.mjs";
import { main as post } from "../../tools/ci/gh-post.mjs";
import { main as openPr } from "../../tools/ci/open-pr.mjs";
import { main as ship, nextCalls, planEdit } from "../../tools/ci/ship-pr.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const GUARD = fs.readFileSync(path.join(ROOT, ".claude/hooks/bash-guard.py"), "utf8");
const BODY = ["## Goal", "x", "## Plan", "<!-- - [ ] todo — an example inside a comment -->", "- [x] lib — abc",
  "- [ ] **now:** write gh-body", "- [ ] tests for gh-body", "- [ ] tests for gh-post", "- [ ] land: add `land`",
  "## Verified / Not run", "- [ ] not a plan item", "## Hand-off", "```handoff", "head: abc", "owner: cloud:s until 2026-12-01T20:00Z", "next: push", "```"].join("\n");
const diff = (a, b) => { const x = a.split("\n"), y = b.split("\n"); return { removed: x.filter((l) => !y.includes(l)), added: y.filter((l) => !x.includes(l)) }; };

test("parity: the JS OWNER_ONLY_LABELS equals bash-guard.py's set, and the parser sees a name the guard gains", () => {
  assert.deepEqual([...guardOwnerOnly(GUARD)].sort(), [...OWNER_ONLY_LABELS].sort(), "bash-guard.py OWNER_ONLY_LABELS changed: update tools/ci/lib/write-guard.mjs");
  const grown = GUARD.replace(/^OWNER_ONLY_LABELS\s*=\s*\{/m, '$&"freeze", ');
  assert.notDeepEqual([...guardOwnerOnly(grown)].sort(), [...OWNER_ONLY_LABELS].sort(), "a new guard name must fail the parity check");
});

test("parity: decision: bodies and owner-only labels are refused; ordinary ones pass", () => {
  for (const b of ["decision: A", "  Decision : B", "decision:x"]) assert.ok(bodyRefusal(b), b);
  for (const b of ["Relayed decision (from Bryce, 9 PM): A", "the decision: A", ""]) assert.equal(bodyRefusal(b), null, b);
  for (const l of ["config-ok", "hold", "config-ok%20"]) assert.ok(labelRefusal(l.replace("%20", "")), l);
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
  const run = (argv) => { out.length = 0; return body(argv, { get: () => ({ json: { body: BODY } }), patch: (...a) => (writes.push(a), { json: {} }), log: (l) => out.push(l) }); };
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
  assert.equal(go(["--issue", "12"], "claims #12 — cloud:s\n"), 0);
  assert.deepEqual(posts, [[12, "claims #12 — cloud:s" + FOOTER]]);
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

test("ship-pr --apply: a red gate flips nothing; a green gate makes exactly the flip and the land POST; hints are gh api REST", () => {
  const acts = [], out = [];
  const go = (code, pr = { draft: true, labels: [] }, argv = ["--pr", "7", "--apply"]) => {
    pr = { state: "open", ...pr };
    out.length = 0;
    return ship(argv, { run: () => code, log: (l) => out.push(l), closing: () => ({ ok: true, lines: [] }), getPr: () => ({ json: { body: "", ...pr } }), getComments: () => ({ json: [] }),
      flip: (n) => (acts.push(["flip", n]), { json: null }), label: (n) => (acts.push(["land", n]), { json: [] }) });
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
  const [flip, land, both] = nextCalls(7);
  assert.equal(flip.split("   (")[0], "1. gh api -X POST repos/brycejmurrin/f1-game/pulls/7/ccr/ready_for_review");
  assert.equal(land.split("   (")[0], "2. gh api -X POST repos/brycejmurrin/f1-game/issues/7/labels -f 'labels[]=land'");
  assert.equal(both.split(";")[0], "or both in one call: node tools/ci/ship-pr.mjs --pr 7 --apply");
  assert.equal(planEdit("## Plan\n- [ ] it's open\n- [ ] land: x", "abc", 7)[2].split(" --evidence")[0], "  tick:   node tools/ci/gh-body.mjs --pr 7 --tick 'it'\\''s open'");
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
