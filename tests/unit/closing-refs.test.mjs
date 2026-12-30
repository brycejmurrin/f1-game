// @doc closing-refs (#5929): closing keywords in a PR body that target an OPEN pull request are flagged with their line, and ship-pr refuses before ready-gate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { closingRefs, offendingRefs, checkPr, main, listOpenPulls, clauseOf } from "../../tools/ci/closing-refs.mjs";
import { main as ship, reviewWarning } from "../../tools/ci/ship-pr.mjs";

const REPO = "brycejmurrin/f1-game";
const nums = (body) => closingRefs(body, REPO).map((r) => r.number);

test("GitHub's grammar: nine keywords, any case, optional colon, #N / owner/repo#N / URL; only the ref right after the keyword", () => {
  for (const kw of ["close", "closes", "closed", "fix", "fixes", "fixed", "resolve", "resolves", "resolved"]) {
    assert.deepEqual(nums(`${kw} #12`), [12], kw);
    assert.deepEqual(nums(`${kw.toUpperCase()}: #12`), [12], `${kw} upper with colon`);
  }
  assert.deepEqual(nums("#5599 (fix #5800)"), [5800], "#5750's body");
  assert.deepEqual(nums("(#5599, fix #5800 in flight)"), [5800], "#5904's body");
  assert.deepEqual(nums("Fix: #5800"), [5800], "a colon is still a keyword (GitHub docs)");
  assert.deepEqual(nums("Closes:#7"), [7]);
  assert.deepEqual(nums("fixes brycejmurrin/f1-game#9"), [9]);
  assert.deepEqual(nums("Resolves https://github.com/brycejmurrin/f1-game/pull/44"), [44]);
  assert.deepEqual(nums("Fixes #1, #2"), [1], "a bare second ref does not close");
  assert.deepEqual(nums("Resolves #10, resolves #123"), [10, 123]);
  assert.deepEqual(closingRefs("x\n  - fix #3 here", REPO)[0], { lineNo: 2, line: "- fix #3 here", keyword: "fix", number: 3, text: "fix #3" });
});

test("not keywords: another word between, a glued prefix, no #, another repo, a longer word", () => {
  for (const s of ["fixed by #5800", "see #5800", "#5800 (in flight)", "prefix #5", "suffix #5", "fixing #5", "closer #5",
    "fix 5800", "fix #5800abc", "fixes other/repo#5", "closes https://github.com/other/repo/issues/5", "enclosed #5", "fixups #5"]) {
    assert.deepEqual(nums(s), [], s);
  }
});

test("offendingRefs: only OPEN pull requests other than the PR itself; issues and closed PRs pass; one lookup per number", () => {
  const db = { 5800: { pr: true, open: true }, 5929: { pr: false, open: true }, 5000: { pr: true, open: false } };
  const calls = [];
  const lookup = (n) => (calls.push(n), db[n] || { pr: false, open: false });
  const body = "Closes #5929\nfix #5800 and fixes #5800\nfixed #5000\nfixes #77";
  const { bad } = offendingRefs(body, { self: 77, lookup });
  assert.deepEqual(bad.map((r) => [r.lineNo, r.number]), [[2, 5800], [2, 5800]]);
  assert.deepEqual(calls, [5929, 5800, 5000], "deduplicated, self skipped");
  assert.deepEqual(offendingRefs("fix #1", { lookup: () => ({ error: "HTTP 500" }) }), { error: "#1: HTTP 500" });
});

test("checkPr / CLI: names the exact line and refuses; an API error cannot judge (3)", () => {
  const getPr = () => ({ json: { body: "Plan\n- [x] #5599 (fix #5800)\nCloses #5929" } });
  const lookup = (n) => ({ pr: n === 5800, open: true });
  const c = checkPr(5904, { getPr, lookup });
  assert.equal(c.ok, false);
  assert.equal(c.lines.length, 1);
  assert.equal(c.lines[0], '#5904 line 2: "fix #5800" would CLOSE open PR #5800 on merge — reword (e.g. "fixed by #5800", "see #5800"); a colon does not defuse it\n    > - [x] #5599 (fix #5800)');
  const out = [];
  assert.equal(main(["--pr", "5904"], { getPr, lookup, log: (l) => out.push(l) }), 1);
  assert.equal(out.at(-1), "= closing-refs refused: #5904");
  assert.equal(main(["--pr", "5904"], { getPr: () => ({ error: "HTTP 401" }), lookup, log: () => {} }), 3);
  assert.equal(main(["--pr", "1"], { getPr: () => ({ json: { body: "fixed by #5800" } }), lookup, log: () => {} }), 0);
  assert.equal(main(["--pr", "x"], { log: () => {} }), 1, "usage");
});

test("--open scan: reports every open PR whose body closes another open PR, read-only", () => {
  const listOpen = () => ({ json: [{ number: 1, body: "fix #2" }, { number: 2, body: "see #1" }, { number: 3, body: "fixes #3" }] });
  const out = [];
  assert.equal(main(["--open"], { listOpen, lookup: (n) => ({ pr: n <= 3, open: true }), log: (l) => out.push(l) }), 1);
  assert.equal(out.filter((l) => /would CLOSE/.test(l)).length, 1);
  assert.equal(out.at(-1), "= closing-refs found: 1 ref(s) across 3 open PR(s)");
});

test("ship-pr runs closing-refs BEFORE ready-gate: an offending body never reaches the gate", () => {
  const ran = [], out = [];
  const rc = ship(["--pr", "9"], { run: (a) => (ran.push(a), 0), log: (l) => out.push(l), closing: () => ({ ok: false, lines: ["#9 line 1: \"fix #8\" would CLOSE open PR #8"] }) });
  assert.equal(rc, 1);
  assert.deepEqual(ran, [], "ready-gate not run");
  assert.deepEqual(out, ['#9 line 1: "fix #8" would CLOSE open PR #8', "ship refused #9: reword the closing keyword(s) above in the PR body (gh api -X PATCH repos/brycejmurrin/f1-game/pulls/9 -F body=@<file>), then re-run ship-pr"]);
  assert.equal(ship(["--pr", "9"], { run: () => 0, log: () => {}, closing: () => ({ error: "HTTP 500" }) }), 3);
});

test("#7505 R10: `fixes GH-123` closes like `fixes #123`", () => {
  assert.deepEqual(closingRefs("fixes GH-123\nCloses: gh-7\nsee GH-5\nfix XGH-9").map((r) => r.number), [123, 7]);
  const bad = offendingRefs("fixes GH-8", { lookup: (n) => ({ pr: n === 8, open: true }) }).bad;
  assert.equal(bad.length, 1);
  assert.equal(bad[0].number, 8);
});

test("#7505 R6: listOpenPulls reads every page, not the first 100", () => {
  const seen = [];
  const client = (p) => {
    seen.push(p);
    const page = Number(/&page=(\d+)/.exec(p)[1]);
    const n = page === 3 ? 20 : 100;
    return { json: Array.from({ length: n }, (_, i) => ({ number: page * 1000 + i })) };
  };
  const r = listOpenPulls(client);
  assert.equal(r.json.length, 220);
  assert.equal(seen.length, 3);
  assert.match(seen[0], /^pulls\?state=open&per_page=100&page=1$/);
  assert.match(listOpenPulls(() => ({ error: "HTTP 401" })).error, /HTTP 401/);
});

test("#7505 R11: ship-pr refuses a foreign --repo before any check runs; the home repo is accepted", () => {
  const ran = [], out = [];
  const opts = { run: (a) => (ran.push(a), 0), log: (l) => out.push(l), closing: () => ({ ok: true, lines: [] }), getFiles: () => ({ json: [] }), getPr: () => ({ json: { body: "" } }), getComments: () => ({ json: [] }) };
  assert.equal(ship(["--pr", "9", "--repo", "someone/else"], opts), 1);
  assert.equal(ship(["--pr", "9", "--repo"], opts), 1);
  assert.deepEqual(ran, [], "the gate never ran");
  assert.match(out[0], /ship refused: --repo someone\/else/);
  assert.equal(ship(["--pr", "9", "--repo", "brycejmurrin/f1-game"], opts), 0);
  assert.equal(ran.length, 1);
});

// #8584 m2 (retro R P1): a closing keyword aimed at an OPEN issue is refused when its line hedges it, or when another
// line says the issue stays open; a plain "Closes #N" on its own line passes.
test("#8584 m2: hedged closing keywords on an open issue are refused; a plain Closes passes", () => {
  const lookup = (n) => ({ pr: false, open: n !== 50 });
  const refused = (body) => offendingRefs(body, { self: 1, lookup }).bad.map((r) => [r.number, r.issue]);
  assert.deepEqual(refused("This does not close #42."), [[42, true]]);
  assert.deepEqual(refused("Closes #42 is NOT claimed: m3 is another PR"), [[42, true]]);
  assert.deepEqual(refused("fix #42's open rows except m3"), [[42, true]]);
  assert.deepEqual(refused("Fixes #42\n\nRefs #42 — the issue stays open for m3"), [[42, true]]);
  assert.deepEqual(refused("Closes #42"), [], "a plain closing line passes");
  assert.deepEqual(refused("Refs #42 — stays open"), [], "Refs alone closes nothing");
  assert.deepEqual(refused("does not close #50"), [], "a closed issue is not judged");
  assert.deepEqual(refused("Closes #42\nRefs #420 stays open"), [], "#420 is not #42");
  const c = checkPr(7, { getPr: () => ({ json: { body: "This does not close #42." } }), lookup });
  assert.equal(c.ok, false);
  assert.equal(c.lines[0], '#7 line 1: "close #42" would CLOSE open issue #42 on merge, but its line says "not" — write "Refs #42" or "part of #42" instead\n    > This does not close #42.');
});

// #11250: the hedge is judged in the closing ref's own clause, not the whole line: a "never" after a dash describes
// the code ("Closes #N — X never does Y"), while a hedge before the keyword or inside its clause still refuses.
test("#11250: a descriptive not/never past a clause break does not hedge; a hedge in the ref's clause still does", () => {
  const lookup = () => ({ pr: false, open: true });
  const refused = (body) => offendingRefs(body, { self: 1, lookup }).bad.map((r) => r.number);
  assert.deepEqual(refused("Closes #42 — stintPlan never plans more stints than laps"), []);
  assert.deepEqual(refused("Goal: Closes #42 — X never does Y; it does not regress Z."), []);
  assert.deepEqual(refused("Closes #42. The old code did not check laps."), []);
  assert.deepEqual(refused("Does not close #42"), [42]);
  assert.deepEqual(refused("Closes #42 (not yet; stays open)"), [42]);
  assert.deepEqual(refused("Closes #42 except item 3"), [42]);
  assert.deepEqual(refused("We won't fix #42 here — see the plan"), [42]);
  assert.deepEqual(refused("X never ran; Closes #42 — Y never does Z"), [], "the hedge before a break is another clause");
  assert.deepEqual(refused("Closes #42 — fine\nRefs #42 — stays open"), [42], "the cross-line stays-open check holds");
  assert.deepEqual(refused("Closes #42; stays open for item 3"), [42], "stays open on its own line, past a break");
  assert.deepEqual(refused("Closes #42. Item 3 remains open."), [42]);
  assert.deepEqual(refused("Fixes #42 — not the GLX half, which stays open"), [42]);
  assert.equal(clauseOf({ line: "Goal: Closes #42 — X never does Y", text: "Closes #42" }), " Closes #42 ");
  assert.equal(clauseOf({ line: "v1.2 does not close #42.", text: "close #42" }), "v1.2 does not close #42");
});

// #8584 m2 (retro R P2): ship-pr's advisory review warning for a lane:cursor / lane:codex code PR.
const body = (review) => `## Plan\n- [x] code\n${review ? "- [x] review: pr-reviewer 0 blockers\n" : ""}- [ ] land: x\n`;
const prOf = (lane, review) => ({ body: body(review), labels: [{ name: lane }] });
const files = (...names) => names.map((filename) => ({ filename }));

test("reviewWarning: a lane:cursor js/ diff with no review: item warns; with one, or off-lane, or no code, it is silent", () => {
  const warn = reviewWarning(9, prOf("lane:cursor", false), files("js/roster.js", "docs/agent-index.json"));
  assert.equal(warn.length, 1);
  assert.equal(warn[0], "ship warning #9: lane:cursor PR touches 1 code file(s) (js/roster.js) and its Plan has no ticked `review:` item — run agent `pr-reviewer` on the diff before `land` (advisory, not a refusal)");
  assert.deepEqual(reviewWarning(9, prOf("lane:cursor", true), files("js/roster.js")), []);
  assert.deepEqual(reviewWarning(9, prOf("lane:claude", false), files("js/roster.js")), []);
  assert.deepEqual(reviewWarning(9, prOf("lane:codex", false), files("tools/ci/ship-pr.mjs")), []);
  assert.equal(reviewWarning(9, prOf("lane:codex", false), files("sw.js", "index.html", "css/loading.css", "css/appearance-studio.css")).length, 1);
  assert.equal(reviewWarning(9, prOf("lane:codex", false), null).length, 1, "an unreadable list says so");
});

test("ship-pr: a code diff with no same-head review line is refused before the gate (R10 C1); a covered one warns and runs it", () => {
  const ran = [], out = [], HEAD = "abcdef1".padEnd(40, "0");
  const deps = (b, log) => ({ run: (a) => (ran.push(a), 0), log, closing: () => ({ ok: true, lines: [] }),
    getPr: () => ({ json: { ...prOf("lane:cursor", false), body: b, head: { sha: HEAD } } }), getComments: () => ({ json: [] }), getFiles: () => ({ json: files("js/roster.js") }) });
  assert.equal(ship(["--pr", "9"], deps(body(false), (l) => out.push(l))), 1);
  assert.equal(ran.length, 0, "the gate never ran");
  assert.match(out[0], /^ship refused #9: the diff touches 1 code file\(s\) \(js\/roster\.js\) and the PR has no `review:` Hand-off line\.$/);
  const reviewed = `${body(false)}\n## Hand-off\n\`\`\`handoff\nreview: REVIEW abcdef1 blockers=0 nits=1 agents=1\n\`\`\`\n`;
  const warned = [];
  assert.equal(ship(["--pr", "9"], deps(reviewed, (l) => warned.push(l))), 0);
  assert.equal(ran.length, 1, "the gate ran");
  assert.equal(warned.filter((l) => l.startsWith("ship warning #9:")).length, 1, "the vendor Plan advisory still prints");
});

test("#10729 C2: a keyword in an HTML comment, a code fence or an inline code span is no ref; prose line numbers hold", () => {
  const hidden = ["<!-- Fixes #5 -->", "```", "Closes #6", "```", "see `fixes #7` here", "<!--", "resolves #8", "-->"].join("\n");
  assert.deepEqual(closingRefs(hidden, REPO), [], "GitHub closes nothing here");
  const mixed = `${hidden}\nCloses #9 for real`;
  assert.deepEqual(closingRefs(mixed, REPO), [{ lineNo: 9, line: "Closes #9 for real", keyword: "Closes", number: 9, text: "Closes #9" }]);
  const lookup = () => ({ pr: true, open: true });
  assert.deepEqual(offendingRefs(hidden, { self: 1, repo: REPO, lookup }).bad, [], "no open-PR refusal from code or comments");
});
