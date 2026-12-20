// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
/* subagent-contract-hook.test.mjs — .claude/hooks/subagent-contract.py, the
 * SubagentStop hook that sends a reporter subagent's (or a worker's) malformed
 * final report back to it (2026-10-14; widened 2026-11-03, plan §4.6). RUNS the
 * real hook on fake stdin payloads shaped as
 * https://code.claude.com/docs/en/hooks §SubagentStop documents them
 * (agent_type, stop_hook_active, last_assistant_message): one good report per
 * contracted agent passes; too many rows, a missing verdict line and a wrong
 * prefix/shape block with {"decision":"block","reason":…} on stdout and exit 0;
 * stop_hook_active, unknown agents, empty messages, structured-output JSON and
 * garbage stdin pass (fail open). Also pins settings.json's matcher to the
 * hook's contract table.
 *
 * Run: node --test tests/unit/subagent-contract-hook.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ROOT } from "../helpers/root.mjs";

// APEX_CONTRACT_HOOK: run this suite against a patched copy of the hook (a guard file only the attended
// orchestrator applies; the copy sits in a tree whose .claude/agents links to the real cards). Unset in CI.
const HOOK = process.env.APEX_CONTRACT_HOOK || path.join(ROOT, ".claude/hooks/subagent-contract.py");

function run(input) {
  const r = spawnSync("python3", [HOOK], {
    input: typeof input === "string" ? input : JSON.stringify(input), encoding: "utf8" });
  const out = r.stdout.trim();
  return { status: r.status, out, json: out ? JSON.parse(out) : null };
}
const stop = (agent_type, last_assistant_message, extra = {}) => run({
  session_id: "s", transcript_path: "/x.jsonl", cwd: ROOT, hook_event_name: "SubagentStop",
  stop_hook_active: false, agent_id: "a1", agent_type, agent_transcript_path: "/x/subagents/agent-a1.jsonl",
  last_assistant_message, ...extra });
const passes = (r, why) => { assert.equal(r.status, 0, why); assert.equal(r.out, "", why + ": " + r.out); };
const blocks = (r, re, why) => {
  assert.equal(r.status, 0, why);
  assert.ok(r.json, why + ": expected a JSON decision");
  assert.equal(r.json.decision, "block", why);
  assert.match(r.json.reason, re, why);
};

const finding = (n, kind = "bug") => `FINDING ${n} | ${kind} | sev high | x/a.js:${n} | x → y | fix z | x/a.test.mjs | CODE-TRACED`;
const claim = (n) => `CLAIM ${n} | CONFIRMED | evidence: x/a.js:${n} "q"`;
const known = (n) => `KNOWN x/a.js:${n} — claim — PR #${n} — OPEN`;
const site = (n) => `SITE  x/a.js:${n}  kPath  column:AI-only  in-table:yes  why: "w"`;
const sclaim = (n, v = "holds") => `CLAIM ${n} | a.md:${n} | tools/check/ratchets.mjs | ${v} | node tools/check/ratchets.mjs --help rc=0`;

const TU = "\ntools used: lsp 3 · grep 1 · read 2";  // #6469: the LSP-first split every apex-lsp card ends with

const gRow = (n) => `FINDING ${n} | duplication | sev med | js/ui/dom.js:39 | 5 lap-formatter copies → Dom.fmtLap | one carve | lap table | CONFIRMED | lsp: lsp_symbols fmtLap = 6 defs`;
const gTail = "\ncovered: a\nnot covered: b\nmeasured: none\ntools used: lsp 14 · grep 3 · read 6";
const srRow = (n) => `SESSION session_0${n} | working | updated 2026-11-25T04:20:00Z | syncing PR #64${n} onto the tip`;
const srTail = "\npages: session_01 → 2 pages inline\nnot read: none";

const GOOD = {
  "code-hunter": `Hunted js/race.\n${finding(1)}\n${finding(2, "dead-code")}\n${finding(3, "drift")}\n${finding(4, "mess")}\ncovered: x/race/a.js\nnot covered: none\nmeasured: none${TU}`,
  "finding-verifier": `${claim(1)}\nCLAIM 2 | STALE (fixed in abc1234) | evidence: x\nCLAIM 3 | NEEDS-BROWSER | pixels; probe: render\nrefuted: 0/3 stale: 1/3${TU}`,
  "prior-art-scout": "```\n" + `${known(1)}\nKNOWN x/b.js:2 — c — DEFECT-LEDGER §4 — ?\n` + "```\nsources read: docs/BUGS.md\nnot read: none",
  "surface-reviewer": `VERDICT FIX — two false claims | report: scratch/review/x.md\n${sclaim(1)}\n${sclaim(2, "false")}\n${sclaim(3, "stale")}\ncollisions: none\ncycles: none`,
  "physics-contract-auditor": `${site(1)}\nvstd-invariant: pass\ncurvature-channels: pass\ncovered: js/physics  not covered: none${TU}`,
  "ci-red-triage": "SHA abc1234 · run https://g/1 · fast · RED\nspec — Expected 1 Received 2 — lane: ui\nbase: unknown  (base run unread)\nnext: fix X\n- job ui, log line 12",
  "pr-reviewer": "REVIEW #6385 @ 36294c3 · files 3 · routed: unit; specs 2\n"
    + "FINDING 1 | blocker-candidate | js/ui/hud.js:42 — the id moved — index.html still names it — test: tests/specs/hud-layout.spec.js\n"
    + "FINDING 2 | nit | css/hud.css:7 — dead rule — nothing matches it — test: none\nfindings: 2 (blocker-candidate 1)" + TU,
  "gardener": gRow(1) + gTail,
  "session-reader": `${srRow(1)}\nMETHODS session_01 | main | calls 40 · lsp 4 (10%) · grep 9 (22%) · read 12 · browser 0${srTail}`,
  "sentinel-pass": "SENTINEL-PASS · prs 4 · board rows 6\nRED #10198 0123abcd unit ? cause-unread base=? flake=n\nquiet: #10240\nnot read: none",
  "shepherd-pass": "SHEPHERD-PASS #10230 @ 89abcdef · files 3 · review: own\n"
    + "FINDING 1 | nit | css/hud.css:7 — dead rule — nothing matches it — test: none\ngates: ready-gate 0 · merge-gate 0 ok\nowner: cloud:session_x live\nVERDICT SHIP — no blocker" + TU,
  "worker":"WORKER B1: DONE\nbranch: cursor/x-1234 @ 0123abc   (worktree /w)\nchanged: a.js b.mjs\nverified: node --test tests/unit/ratchets.test.mjs -> pass 3/3\nnot run: smoke (browser)\nnext: merge the branch",
};

test("a good report from every contracted agent passes", () => {
  for (const [agent, msg] of Object.entries(GOOD)) passes(stop(agent, msg), agent);
  passes(stop("code-hunter", "FINDING none\ncovered: a\nnot covered: b\nmeasured: none" + TU), "zero findings is legitimate");
  passes(stop("surface-reviewer", "VERDICT OK — every claim holds | report: scratch/r.md\nCLAIM none\ncollisions: none\ncycles: none"), "a clean set");
  passes(stop("worker", "WORKER x: PARTIAL\nbranch: b @ abcdef1\nchanged: -\nverified: none\nnot run: all\nnext: resume"), "partial");
});

test("pr-reviewer: header, ≤10 rows, kind and file:line — claim — why — test", () => {
  const prow = (n, k = "nit") => `FINDING ${n} | ${k} | js/ui/hud.js:${n} — claim — why — test: none`;
  const head = "REVIEW #1 @ abcdef1 · files 2 · routed: unit; specs 0";
  const tally = "findings: 0 (blocker-candidate 0)" + TU;
  passes(stop("pr-reviewer", `${head}\nFINDING none\n${tally}`), "no findings");
  passes(stop("pr-reviewer", [head, ...Array.from({ length: 10 }, (_, i) => prow(i + 1)), tally].join("\n")), "exactly 10");
  blocks(stop("pr-reviewer", [head, ...Array.from({ length: 11 }, (_, i) => prow(i + 1)), tally].join("\n")), /11 FINDING rows, over the cap of 10/, "11 rows");
  blocks(stop("pr-reviewer", `${head}\n${prow(1, "major")}\n${tally}`), /does not match the shape/, "unknown kind");
  blocks(stop("pr-reviewer", `${head}\nFINDING 1 | nit | js/ui/hud.js — claim — why — test: none\n${tally}`), /does not match/, "no line number");
  blocks(stop("pr-reviewer", `${head}\nFINDING 1 | nit | js/ui/hud.js:3 — claim — why\n${tally}`), /does not match/, "no test field");
  blocks(stop("pr-reviewer", `Reviewed it.\n${prow(1)}\n${tally}`), /REVIEW #/, "no header");
  // #11897 m2 (H2): a review of an uncommitted diff names HEAD's sha7 plus `+dirty`; nothing else after the sha.
  passes(stop("pr-reviewer", `REVIEW #0 @ abcdef1+dirty · files 2 · routed: unit; specs 0\nFINDING none\n${tally}`), "+dirty");
  blocks(stop("pr-reviewer", `REVIEW #0 @ abcdef1+wip · files 2 · routed: unit; specs 0\nFINDING none\n${tally}`), /REVIEW #/, "+wip");
  blocks(stop("pr-reviewer", `REVIEW #0 @ HEAD · files 2 · routed: unit; specs 0\nFINDING none\n${tally}`), /REVIEW #/, "a ref name");
  blocks(stop("pr-reviewer", `${head}\n${prow(1)}`), /findings:/, "no tally");
  blocks(stop("pr-reviewer", `${head}\n${tally}`), /no FINDING row/, "neither rows nor FINDING none");
  passes(stop("pr-reviewer", "UNREAD: every route was denied"), "denial contract");
});

test("over the row cap blocks", () => {
  const many = (f, n) => Array.from({ length: n }, (_, i) => f(i + 1)).join("\n");
  blocks(stop("code-hunter", many(finding, 13) + "\ncovered: a\nnot covered: b\nmeasured: none" + TU), /13 FINDING rows, over the cap of 12/, "code-hunter 13");
  blocks(stop("finding-verifier", many(claim, 16) + "\nrefuted: 0/16 stale: 0/16" + TU), /cap of 15/, "verifier 16");
  blocks(stop("prior-art-scout", many(known, 31) + "\nsources read: x\nnot read: none"), /cap of 30/, "scout 31");
  blocks(stop("surface-reviewer", "VERDICT FIX — x | report: r\n" + many(sclaim, 61) + "\ncollisions: none\ncycles: none"), /cap of 60/, "reviewer 61");
  blocks(stop("physics-contract-auditor", many(site, 31) + "\nvstd-invariant: pass\ncurvature-channels: pass\ncovered: x" + TU), /cap of 30/, "sites 31");
  passes(stop("code-hunter", many(finding, 12) + "\ncovered: a\nnot covered: b\nmeasured: none" + TU), "exactly 12");
});

test("a missing verdict / required line blocks", () => {
  blocks(stop("finding-verifier", claim(1)), /refuted:/, "no tally line");
  blocks(stop("code-hunter", finding(1) + "\ncovered: a\nnot covered: b"), /measured:/, "no measured line");
  blocks(stop("surface-reviewer", "Report written to scratch/r.md. Looks fine."), /VERDICT/, "no VERDICT");
  blocks(stop("surface-reviewer", "VERDICT OK — fine | report: r\nCLAIM none"), /collisions|cycles/, "no collisions/cycles line");
  blocks(stop("ci-red-triage", "SHA abc · run https://g/1 · fast · RED\nnext: fix"), /base:/, "no base line");
  blocks(stop("physics-contract-auditor", site(1) + "\ncovered: x"), /vstd-invariant/, "no gate lines");
  blocks(stop("worker", "All done, merged it."), /WORKER/, "worker without the status line");
  blocks(stop("worker", "WORKER x: DONE\nchanged: a\nverified: x -> ok\nnext: y"), /branch:/, "worker without branch @ sha");
});

test("a wrong prefix or row shape blocks", () => {
  blocks(stop("code-hunter", "FINDING 1: race.js is slow\ncovered: a\nnot covered: b\nmeasured: none" + TU), /does not match the shape/, "free-text finding");
  blocks(stop("code-hunter", finding(1, "style") + "\ncovered: a\nnot covered: b\nmeasured: none" + TU), /does not match/, "unknown kind");
  blocks(stop("finding-verifier", "CLAIM 1 | TRUE | evidence: x\nrefuted: 0/1 stale: 0/1" + TU), /does not match/, "invented verdict");
  blocks(stop("prior-art-scout", "| KNOWN | a.js | claim |\nKNOWN a.js:1 claim\nsources read: x\nnot read: none"), /does not match/, "table / no separators");
  blocks(stop("surface-reviewer", "VERDICT OK — x | report: r\nCLAIM 1 | a.md:3 | b | maybe | p\ncollisions: none\ncycles: none"), /does not match/, "unknown claim verdict");
  blocks(stop("surface-reviewer", "VERDICT: FIX — x | report: r\nCLAIM none\ncollisions: none\ncycles: none"), /VERDICT/, "VERDICT with a colon is the report's first line, not the return");
  blocks(stop("physics-contract-auditor", "SITE x/a.js:1 k column:player in-table:no\nvstd-invariant: pass\ncurvature-channels: pass\ncovered: x" + TU), /does not match/, "bad column");
  blocks(stop("worker", "WORKER x: FINISHED\nbranch: b @ abcdef1\nverified: x\nnext: y"), /does not match/, "unknown worker status");
});

test("the block reason is one paragraph that names the agent file", () => {
  const r = stop("finding-verifier", claim(1));
  assert.ok(!r.json.reason.includes("\n"), "one paragraph");
  assert.match(r.json.reason, /\.claude\/agents\/finding-verifier\.md/);
});

test("fail open: loop guard, unknown agents, denial reports, schema JSON, empty and garbage input", () => {
  passes(stop("code-hunter", "nothing", { stop_hook_active: true }), "stop_hook_active never blocks");
  passes(stop("general-purpose", "anything"), "general-purpose");
  passes(stop("Explore", "anything"), "Explore");
  passes(stop("bloat-auditor", "anything"), "bloat-auditor folded into code-hunter (2026-11-03)");
  passes(stop("agent-surface-reviewer", "anything"), "agent-surface-reviewer re-specced as surface-reviewer (2026-11-03)");
  passes(stop(undefined, "anything"), "no agent_type");
  passes(stop("code-hunter", ""), "empty final message");
  passes(stop("code-hunter", null), "missing final message");
  passes(stop("code-hunter", "UNREAD: every Bash call was denied"), "denial contract");
  // the workflows run finders and verifiers with a structured-output schema: the message is JSON, not rows
  passes(stop("code-hunter", JSON.stringify({ filesRead: 3, findings: [] })), "FINDINGS_SCHEMA output");
  passes(stop("finding-verifier", "```json\n" + JSON.stringify({ verdicts: [{ index: 0, refuted: false, reason: "x" }] }) + "\n```"), "fenced VERDICTS_SCHEMA output");
  passes(stop("prior-art-scout", JSON.stringify({ known: [] })), "KNOWN_SCHEMA output");
  passes(run("not json {"), "garbage stdin");
  passes(run(""), "empty stdin");
  passes(run("[1,2]"), "non-object JSON");
  blocks(stop("plugin:code-hunter", "done"), /covered:/, "a plugin-scoped name maps to its agent");
});

test("settings.json runs the hook on SubagentStop for exactly the contracted agents", () => {
  const settings = JSON.parse(fs.readFileSync(path.join(ROOT, ".claude/settings.json"), "utf8"));
  const g = (settings.hooks.SubagentStop || []).find((x) => x.hooks.some((h) => h.command.includes("subagent-contract.py")));
  assert.ok(g, "SubagentStop must wire subagent-contract.py");
  const re = new RegExp(g.matcher);
  for (const a of Object.keys(GOOD)) {
    assert.ok(re.test(a), `matcher must select ${a}`);
    assert.ok(fs.existsSync(path.join(ROOT, ".claude/agents", a + ".md")), `${a} is a real agent`);
  }
  for (const a of ["general-purpose", "Explore", "track-surveyor", "verify-agent", "deploy-research", "bloat-auditor", "agent-surface-reviewer"])
    assert.ok(!re.test(a), `matcher must leave ${a} alone`);
  // the hook's table and the matcher are the same set
  const src = fs.readFileSync(HOOK, "utf8");
  const table = [...src.matchAll(/^    "([a-z-]+)": \{$/gm)].map((m) => m[1]).sort();
  assert.deepEqual(table, Object.keys(GOOD).sort(), "C in subagent-contract.py lists exactly the contracted agents");
});

// SubagentHandback (#2228 research; https://code.claude.com/docs/en/hooks §SubagentStop): a subagent that runs
// with the SubagentHandback tool delivers its report through that tool; the report is that call's message input,
// which a PreToolUse hook matched on SubagentHandback receives as tool_input.message. One deny per agent_id.
test("a malformed report handed back through SubagentHandback is denied once, with the contract reason", () => {
  const cwd = fs.mkdtempSync(path.join(ROOT, "artifacts", "contract-handback-"));
  const handback = (agent_type, message, agent_id) => run({
    session_id: "s", transcript_path: "/x.jsonl", cwd, hook_event_name: "PreToolUse",
    tool_name: "SubagentHandback", tool_input: { message }, agent_id, agent_type });
  try {
    for (const [agent, msg] of Object.entries(GOOD)) passes(handback(agent, msg, "good-" + agent), agent);
    const bad = handback("finding-verifier", "CLAIM 1 | MAYBE | evidence: x", "bad-1");
    assert.equal(bad.status, 0);
    assert.ok(bad.json, "expected a PreToolUse decision");
    assert.equal(bad.json.hookSpecificOutput.hookEventName, "PreToolUse");
    assert.equal(bad.json.hookSpecificOutput.permissionDecision, "deny");
    assert.match(bad.json.hookSpecificOutput.permissionDecisionReason, /Report contract \(finding-verifier\)/);
    passes(handback("finding-verifier", "CLAIM 1 | MAYBE | evidence: x", "bad-1"), "one deny per agent, never a loop");
    passes(handback("general-purpose", "anything", "gp-1"), "uncontracted agents are left alone");
    passes(run({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "ls" }, agent_type: "code-hunter", cwd }),
      "only SubagentHandback is checked");
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
});

test("settings.json runs the contract hook on PreToolUse SubagentHandback", () => {
  const settings = JSON.parse(fs.readFileSync(path.join(ROOT, ".claude/settings.json"), "utf8"));
  const g = (settings.hooks.PreToolUse || []).find((x) => x.hooks.some((h) => h.command.includes("subagent-contract.py")));
  assert.ok(g, "a PreToolUse group runs subagent-contract.py");
  assert.ok(new RegExp(g.matcher).test("SubagentHandback"));
  assert.ok(!new RegExp(`^(?:${g.matcher})$`).test("Bash"), "and nothing else");
});

test("zero rows, a per-row UNREAD, cited sections and line ranges, a BLOCKED worker, and the handback/stop pair", () => {
  blocks(stop("finding-verifier", "Looked at everything; all fine.\nrefuted: 0/0 stale: 0/0" + TU), /no CLAIM row/, "a report with no recognised row");
  passes(stop("finding-verifier", "CLAIM none\nrefuted: 0/0 stale: 0/0" + TU), "an explicit none line");
  blocks(stop("finding-verifier", "CLAIM 1 | UNREAD | evidence: denied"), /refuted:/, "a per-row UNREAD keeps the tally required");
  passes(stop("finding-verifier", "UNREAD: every route was denied"), "a report that LEADS with UNREAD");
  passes(stop("surface-reviewer", "VERDICT OK — x | report: scratch/r.md\nCLAIM 1 | AGENTS.md §Coordination | x | holds | read rc=0\n"
    + "CLAIM 2 | docs/PHYSICS.md:10-14 | y | holds | read rc=0\ncollisions: none\ncycles: none"), "a claim citing a section or a line range");
  passes(stop("worker", "WORKER w: BLOCKED\nbranch: claude/x @ none\nverified: none\nnext: the coordinator decides"), "BLOCKED before any commit");
  // a hand-back judged at PreToolUse SubagentHandback is not judged again at SubagentStop (the closing text is not the report)
  const aid = "hb-" + process.pid;
  const stampDir = path.join(ROOT, "artifacts", "subagent-contract");
  try {
    const hb = run({ hook_event_name: "PreToolUse", tool_name: "SubagentHandback", cwd: ROOT, agent_id: aid, agent_type: "worker",
      tool_input: { message: GOOD.worker } });
    assert.equal(hb.out, "", "a good hand-back passes");
    passes(stop("worker", "Handed back.", { agent_id: aid }), "SubagentStop after a hand-back");
  } finally { for (const f of [aid, aid + ".handback"]) fs.rmSync(path.join(stampDir, f), { force: true }); }
});

// Bryce's decisions on 2026-11-25: `add-contract-row` (#6451, the gardener row exactly as proposed in comment
// 7152474400) and `A+B` (#6469: the `tools used:` line on the four apex-lsp reporter cards, and the session-reader row).
test("gardener: a FINDING row carries its lsp: query, and the report ends with tools used", () => {
  passes(stop("gardener", gRow(1) + gTail), "a well-formed gardener report");
  passes(stop("gardener", "FINDING none" + gTail), "zero findings");
  blocks(stop("gardener", gRow(1).replace(/ \| lsp: .*/, "") + gTail), /does not match/, "a row without its lsp: query");
  blocks(stop("gardener", gRow(1) + "\ncovered: a\nnot covered: b\nmeasured: none"), /tools used/, "no tools-used line");
});

test("tools used: lsp n · grep m · read k is required of code-hunter, finding-verifier, pr-reviewer and physics-contract-auditor", () => {
  for (const agent of ["code-hunter", "finding-verifier", "pr-reviewer", "physics-contract-auditor"]) {
    passes(stop(agent, GOOD[agent]), agent);
    blocks(stop(agent, GOOD[agent].replace(TU, "")), /tools used/, agent + " without the split");
    blocks(stop(agent, GOOD[agent].replace(TU, "\ntools used: lsp a lot")), /tools used/, agent + " with no counts");
  }
  passes(stop("code-hunter", "UNREAD: every route was denied"), "the denial contract still skips required lines");
});

// #11571 (child of #10553 R5): finding-verifier reported `lsp 0` in all 11 sampled hand-backs, js/ cites included.
test("#11571: lsp 0 is refused when a finding-verifier or code-hunter row cites js/…:<line>; other paths stay exempt", () => {
  const LSP0 = "\ntools used: lsp 0 · grep 2 · read 3";
  const fvJs = "CLAIM 1 | CONFIRMED | evidence: js/ui/dom.js:149 \"function fmtLap(\"\nrefuted: 0/1 stale: 0/1";
  const chJs = "FINDING 1 | bug | sev med | js/race/broadcast.js:12 | x → y | fix z | t | CODE-TRACED\ncovered: a\nnot covered: b\nmeasured: none";
  for (const [agent, body] of [["finding-verifier", fvJs], ["code-hunter", chJs]]) {
    const r = stop(agent, body + LSP0);
    // the refusal names the cite, the lsp calls to re-check with, and the offending row
    blocks(r, /lsp 0, but a row cites js\/\S+:\d+.*Make this call now: lsp \{op: "references".*First offending line: '(CLAIM|FINDING) 1 /,
      agent + ": js/ cite + lsp 0");
    passes(stop(agent, body + "\ntools used: lsp 1 · grep 2 · read 3"), agent + ": js/ cite with an lsp call");
    blocks(stop(agent, "- " + body.split("\n").join("\n- ") + "\n- tools used: lsp 0 · grep 2 · read 3"), /lsp 0/, agent + ": bulleted");
  }
  // exempt: rows that cite only tools/, tests/, css/ or docs; a js/ path with no line; lib/js/ is not js/
  for (const cite of ["tools/ci/merge-gate.mjs:12", "tests/unit/docs-integrity.test.mjs:4", "css/hud.css:7", "docs/PHYSICS.md:10",
    "lib/js/a.js:3", "js/ui/dom.js"]) {
    passes(stop("finding-verifier", `CLAIM 1 | CONFIRMED | evidence: ${cite} "q"\nrefuted: 0/1 stale: 0/1${LSP0}`), "finding-verifier: " + cite);
    passes(stop("code-hunter", `FINDING 1 | drift | sev low | ${cite} | x → y | fix | t | CONFIRMED\ncovered: a\nnot covered: b\nmeasured: none${LSP0}`), "code-hunter: " + cite);
  }
  // a js/ path outside a row (preamble, covered:) is no cite; FINDING none has none; denial routes stay open
  passes(stop("code-hunter", "Hunted js/ui/dom.js:1-200.\nFINDING none\ncovered: js/ui/dom.js:1\nnot covered: b\nmeasured: none" + LSP0), "no row cites js/");
  passes(stop("finding-verifier", "CLAIM 1 | UNREAD | evidence: js/ui/dom.js:149 lsp denied\nrefuted: 0/1 stale: 0/1" + LSP0), "a per-row UNREAD");
  passes(stop("finding-verifier", "UNREAD lsp denied\nCLAIM 1 | CONFIRMED | evidence: js/ui/dom.js:149 \"q\"" + LSP0), "a report leading with UNREAD");
  blocks(stop("finding-verifier", "PARTIAL turn budget\n" + fvJs + LSP0), /lsp 0/, "a PARTIAL report is still checked");
  // #13401 R3: pr-reviewer joined the lsp_js cards, so its js/ row at lsp 0 is refused too (a css/ row stays exempt)
  blocks(stop("pr-reviewer", GOOD["pr-reviewer"].replace(TU, LSP0)), /lsp 0, but a row cites js\/ui\/hud\.js:42/, "pr-reviewer is an lsp_js card");
  passes(stop("shepherd-pass", GOOD["shepherd-pass"].replace(TU, LSP0)), "shepherd-pass: a css/ row at lsp 0 is exempt");
  // the cards' filled examples are accepted as they stand; at lsp 0 the same example is refused, so it cites js/
  for (const [agent, file] of [["finding-verifier", "finding-verifier.md"], ["code-hunter", "code-hunter.md"], ["pr-reviewer", "pr-reviewer.md"]]) {
    const card = fs.readFileSync(path.join(ROOT, ".claude/agents", file), "utf8");
    const filled = card.split("## Filled example")[1].split("```")[1].trim();
    passes(stop(agent, filled), agent + ": the card's filled example");
    blocks(stop(agent, filled.replace(/tools used: lsp \d+/, "tools used: lsp 0")), /lsp 0/, agent + ": the same example at lsp 0");
  }
});

// #13401 R3 (retro D: 52 contract denials in 29 of 60 sessions, 9 quoting `lsp 0` beside a js/ row; retro B: 20 in
// 13 of 48, from pr-reviewer REVIEW, finding-verifier and shepherd·2). The refusal names the EXACT apex-lsp call for
// the cited path, so the one retry the hand-back allows passes; every card that may cite js/ is an lsp_js card.
const LSP_CARDS_PY = String.raw`
import ast, json, sys
tree = ast.parse(open(sys.argv[1], encoding="utf8").read())
C = next(ast.literal_eval(n.value) for n in tree.body
         if isinstance(n, ast.Assign) and any(getattr(t, "id", None) == "C" for t in n.targets))
print(json.dumps(sorted(k for k, c in C.items() if c.get("lsp_js"))))
`;
test("#13401 R3: an lsp 0 refusal names the exact lsp call for the cited path, and that one retry passes", () => {
  const LSP0 = "\ntools used: lsp 0 · grep 2 · read 3", LSP1 = "\ntools used: lsp 1 · grep 2 · read 3";
  const exact = (f, ln) => new RegExp(String.raw`lsp \{op: "references", file: "${f.replace(/[./]/g, "\\$&")}", line: ${ln}\}`);
  // finding-verifier: one cite → one references call, MCP and Bash fallback, with the ToolSearch load named
  const fv = "CLAIM 1 | CONFIRMED | evidence: js/ui/dom.js:149 \"function fmtLap(\"\nrefuted: 0/1 stale: 0/1";
  const r1 = stop("finding-verifier", fv + LSP0);
  // the exact references call, then the deferred tool's load, then the Bash fallback on the same cite
  blocks(r1, /lsp \{op: "references", file: "js\/ui\/dom\.js", line: 149\}.*select:mcp__apex-lsp__lsp.*node tools\/mcp\/lsp-mcp\.mjs refs js\/ui\/dom\.js:149/,
    "finding-verifier: the exact call, its load and its Bash fallback");
  passes(stop("finding-verifier", fv + LSP1), "finding-verifier: the retry after that call passes");
  // code-hunter: two cites (one repeated) → ONE batch call over the distinct cites, in row order
  const ch = "FINDING 1 | bug | sev med | js/race/broadcast.js:12 | x → y | fix z | t | CODE-TRACED\n"
    + "FINDING 2 | perf | sev low | js/ui/dom.js:149 | a → b (also js/race/broadcast.js:12) | fix | t | PLAUSIBLE\n"
    + "covered: a\nnot covered: b\nmeasured: none";
  const r2 = stop("code-hunter", ch + LSP0);
  blocks(r2, /lsp \{op: "batch", queries: \[\{id: "1", op: "references", args: \{file: "js\/race\/broadcast\.js", line: 12\}\}, \{id: "2", op: "references", args: \{file: "js\/ui\/dom\.js", line: 149\}\}\]\}/,
    "code-hunter: one batch for both distinct cites");
  assert.equal((r2.json.reason.match(/id: "/g) || []).length, 2, "a repeated cite is queried once");
  passes(stop("code-hunter", ch + LSP1), "code-hunter: the retry passes");
  // more than 6 cites: the batch stops at 6 (op batch's limit)
  const many = Array.from({ length: 8 }, (_, i) => `CLAIM ${i + 1} | CONFIRMED | evidence: js/ui/dom.js:${100 + i} "q"`).join("\n");
  const r3 = stop("finding-verifier", many + "\nrefuted: 0/8 stale: 0/8" + LSP0);
  blocks(r3, /op: "batch"/, "eight cites");
  assert.equal((r3.json.reason.match(/id: "/g) || []).length, 6, "batch capped at 6 queries");
  // pr-reviewer: the REVIEW shape retro B saw refused (a blocker-candidate js/ row) at lsp 0
  const pr = "REVIEW #13187 @ 6fd959d · files 2 · routed: unit; specs 1\n"
    + "FINDING 1 | blocker-candidate | js/ui/hud.js:120 — setGap now returns early on a null gap — the lap board still calls it with null on lap 1 — test: tests/specs/hud-layout.spec.js\n"
    + "findings: 1 (blocker-candidate 1)\ncovered: Hud.setGap lsp references = 4";
  blocks(stop("pr-reviewer", pr + LSP0), exact("js/ui/hud.js", 120), "pr-reviewer: the exact call");
  passes(stop("pr-reviewer", pr + LSP1), "pr-reviewer: the retry passes");
  passes(stop("pr-reviewer", "REVIEW #13187 @ 6fd959d · files 1 · routed: unit; specs 0\nFINDING none" + LSP0), "pr-reviewer: FINDING none at lsp 0");
  // shepherd-pass: the shepherd·2 shape (a js/ nit on a SHIP verdict) at lsp 0
  const sh = GOOD["shepherd-pass"].replace(/^FINDING 1 .*$/m, "FINDING 1 | nit | js/race/pit-lane.js:88 — the lane speed is read twice per tick — harmless, one read would do — test: none");
  blocks(stop("shepherd-pass", sh.replace(TU, LSP0)), exact("js/race/pit-lane.js", 88), "shepherd-pass: the exact call");
  passes(stop("shepherd-pass", sh), "shepherd-pass: with lsp counted");
  // the hand-back route carries the same exact call in its one deny
  const cwd = fs.mkdtempSync(path.join(ROOT, "artifacts", "contract-r3-"));
  try {
    const hb = run({ session_id: "s", cwd, hook_event_name: "PreToolUse", tool_name: "SubagentHandback",
      agent_id: "r3-1", agent_type: "finding-verifier", tool_input: { message: fv + LSP0 } });
    assert.equal(hb.json?.hookSpecificOutput?.permissionDecision, "deny", "hand-back denied once");
    assert.match(hb.json.hookSpecificOutput.permissionDecisionReason, exact("js/ui/dom.js", 149), "hand-back names the call");
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
  // a card with no lsp call cannot emit a js/ cite: every lsp-tool reporter card that cites file:line rows is lsp_js
  const r = spawnSync("python3", ["-c", LSP_CARDS_PY, HOOK], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), ["code-hunter", "finding-verifier", "pr-reviewer", "shepherd-pass"], "the lsp_js cards");
});

test("session-reader: SESSION rows (≤40), then pages: and not read:", () => {
  passes(stop("session-reader", "SESSION none" + srTail), "no session asked about");
  passes(stop("session-reader", Array.from({ length: 40 }, (_, i) => srRow(i + 1)).join("\n") + srTail), "exactly 40");
  blocks(stop("session-reader", Array.from({ length: 41 }, (_, i) => srRow(i + 1)).join("\n") + srTail), /41 SESSION rows, over the cap of 40/, "41 rows");
  blocks(stop("session-reader", "SESSION session_01 is idle" + srTail), /does not match the shape/, "free text");
  blocks(stop("session-reader", srRow(1) + "\nnot read: none"), /pages:/, "no pages line");
  blocks(stop("session-reader", srRow(1) + "\npages: x"), /not read:/, "no not-read line");
});

test("#8056 P3: session-reader and finding-verifier may lead with PARTIAL <reason> and rows none; a bad row quotes the card", () => {
  passes(stop("finding-verifier", "PARTIAL budget\nCLAIM none"), "PARTIAL budget + CLAIM none");
  passes(stop("finding-verifier", `PARTIAL quota hit after 2 of 5\n${claim(1)}\n${claim(2)}`), "PARTIAL with the rows it read");
  passes(stop("session-reader", "PARTIAL budget\nSESSION none"), "session-reader PARTIAL");
  blocks(stop("finding-verifier", "PARTIAL budget"), /PARTIAL report still lists its rows, or the line `CLAIM none`/, "PARTIAL with no row");
  blocks(stop("finding-verifier", "PARTIAL budget\nCLAIM 1 | WRONG | x"), /does not match the shape/, "PARTIAL rows are still shape-checked");
  blocks(stop("code-hunter", "PARTIAL budget\nFINDING none"), /missing the required line/, "only the two readers take PARTIAL");
  // (a bare `CLAIM none` is a whole report since fix-retro-contract, so a decided row shows the PARTIAL rule)
  blocks(stop("finding-verifier", `intro PARTIAL budget\n${claim(1)}`), /missing the required line/, "PARTIAL must LEAD the report");
  const card = fs.readFileSync(path.join(ROOT, ".claude/agents/finding-verifier.md"), "utf8").split("\n")
    .map((l) => l.trim().replace(/^`+|`+$/g, "").trim()).find((l) => l.startsWith("CLAIM "));
  const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  blocks(stop("finding-verifier", "CLAIM 1 | WRONG | x\nrefuted: 0/1 stale: 0/1\ntools used: lsp 0 · grep 0 · read 1"),
    new RegExp(esc(`The card's example row, verbatim: ${card}.`)), "the refusal quotes the card's own example row");
});

// #10570 (#10553, fleet transcript review finding 7): a refused reporter re-emitted the same bad row because the
// refusal did not say which line failed or what a row looks like. Every refusal now names the expected row shape and
// the first offending line, with the same labels, so a reporter fixes the right line in one try.
test("#10570: every refusal prints the expected row shape and the first offending line", () => {
  const verifierShape = "Expected row shape: CLAIM <n> | CONFIRMED|STALE|REFUTED|NEEDS-BROWSER | evidence: ...";
  const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // wrong shape: the FIRST bad row, not a later one
  const shape = stop("finding-verifier", `${claim(1)}\nCLAIM 2 | WRONG | x\nCLAIM 3 | ALSO-WRONG | y\nrefuted: 0/3 stale: 0/3${TU}`);
  blocks(shape, new RegExp("^(?!.*ALSO-WRONG).*" + esc(verifierShape) + ".*First offending line: 'CLAIM 2 \\| WRONG \\| x'\\."),
    "row shape, and only the first bad row");
  // over the cap: the first row past it
  const many = Array.from({ length: 31 }, (_, i) => known(i + 1)).join("\n");
  const cap = stop("prior-art-scout", many + "\nsources read: x\nnot read: none");
  blocks(cap, /Expected row shape: KNOWN file:line — claim — where recorded.*First offending line: 'KNOWN x\/a\.js:31 — claim — PR #31 — OPEN'\./, "cap");
  // no row at all: the shape, nothing to quote
  blocks(stop("code-hunter", "All clear.\ncovered: a\nnot covered: b\nmeasured: none" + TU), /no FINDING row.*Expected row shape: FINDING <n> \| bug/, "no row");
  // a missing required line: the card's own line for it, and the offending line named as absent
  const need = stop("code-hunter", finding(1) + "\ncovered: a\nnot covered: b\nmeasured: none");
  blocks(need, /missing the required line matching \/\^tools used:.*Expected line, as the card shows it: tools used: lsp \d+ · grep \d+ · read \d+.*First offending line: none \(the line is absent\)\./, "need");
  for (const r of [shape, cap, need]) assert.equal(r.json.reason.split("\n").length, 1, "still one paragraph");
});

// #9191 (#9173 F9): a card's example rows are the shape a reporter copies, so each one must pass the hook's own
// row regex. The table is read from the hook with Python's ast (never a JS copy of a Python regex) and matched with
// Python's re, exactly as the hook does. An example row is a line (stripped like the hook's lines()) that starts
// `<PREFIX> <digit>` or `<PREFIX> none`; a `<PREFIX> <n> | …` line is a shape template, not an example.
// #9258 R2: every card whose row regex demands a numbered row (`<PREFIX> \d+ | …`) also carries at least one
// concrete numbered example that passes it, so the card shows a reporter a row the hook accepts (a card with only a
// `<PREFIX> <n> | …` template, as code-hunter and gardener had, passed the #9191 test vacuously).
const CARD_EXAMPLES_PY = String.raw`
import ast, json, os, re, sys
hook, agents = sys.argv[1], sys.argv[2]
tree = ast.parse(open(hook, encoding="utf8").read())
C = next(ast.literal_eval(n.value) for n in tree.body
         if isinstance(n, ast.Assign) and any(getattr(t, "id", None) == "C" for t in n.targets))
out = {"checked": 0, "bad": [], "numbered": {}}
for name, c in C.items():
    if not c.get("prefix") or not c.get("row"):
        continue
    pat = re.compile(c["row"])
    if "|\\d+ " in c["row"]:
        out["numbered"][name] = 0
    for i, raw in enumerate(open(os.path.join(agents, c["file"]), encoding="utf8"), 1):
        s = raw.strip().strip("\x60").strip()
        if not re.match(re.escape(c["prefix"]) + r" +(\d|none\b)", s):
            continue
        out["checked"] += 1
        if not pat.match(s):
            out["bad"].append(".claude/agents/%s:%d %s" % (c["file"], i, s))
        elif name in out["numbered"] and re.match(re.escape(c["prefix"]) + r" +\d", s):
            out["numbered"][name] += 1
print(json.dumps(out))
`;
const cardExamples = () => {
  const r = spawnSync("python3", ["-c", CARD_EXAMPLES_PY, HOOK, path.join(ROOT, ".claude/agents")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

test("#9191: every concrete example row in a contracted card matches the hook's row regex", () => {
  const { checked, bad } = cardExamples();
  assert.ok(checked >= 2, `found only ${checked} example rows; the extractor lost the cards`);
  assert.deepEqual(bad, [], "these card example rows fail the hook's row regex (a cite needs a real path:line):\n" + bad.join("\n"));
});

test("#9258 R2: every card whose rows are numbered shows one concrete numbered example the hook accepts", () => {
  const { numbered } = cardExamples();
  for (const name of ["code-hunter", "gardener", "pr-reviewer", "finding-verifier", "surface-reviewer"]) {
    assert.ok(name in numbered, `${name}: the extractor no longer sees a numbered row regex in the hook table`);
  }
  const missing = Object.entries(numbered).filter(([, n]) => n < 1).map(([name]) => name);
  assert.deepEqual(missing, [], "these cards show only a `<PREFIX> <n> | …` template, no numbered example row that passes the hook's regex");
});

// #9586 (#9570 rows 2, 13): 22 report-contract and 13 marker refusals came from cards that showed only `<n>`
// templates for the required lines (a pr-reviewer before its PR wrote `REVIEW #(none, local)`) and example commands
// without the marker. Every `need` regex in the hook's table matches at least one line of its card (stripped as the
// hook's lines() strips), the pr-reviewer pre-PR `#0` header passes the hook end to end, and every card that shows
// an interpreter command shows the marker as its own first line, never behind `cd …;`.
const CARD_NEEDS_PY = String.raw`
import ast, json, os, re, sys
hook, agents = sys.argv[1], sys.argv[2]
tree = ast.parse(open(hook, encoding="utf8").read())
C = next(ast.literal_eval(n.value) for n in tree.body
         if isinstance(n, ast.Assign) and any(getattr(t, "id", None) == "C" for t in n.targets))
def strip(raw):
    s = raw.strip().lstrip("\x60").strip()
    return s[2:].strip() if s.startswith(("- ", "* ")) else s
missing = []
for name, c in C.items():
    ls = [strip(l) for l in open(os.path.join(agents, c["file"]), encoding="utf8")]
    missing += ["%s: /%s/" % (c["file"], need) for need in c["need"] if not any(re.search(need, s) for s in ls)]
print(json.dumps(missing))
`;

test("#9586: every required report line in the hook's table has a matching example line in its card", () => {
  const r = spawnSync("python3", ["-c", CARD_NEEDS_PY, HOOK, path.join(ROOT, ".claude/agents")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [], "these cards show no line their own contract regex accepts (a `<n>` template is not an example)");
});

test("#9586 m1: pr-reviewer's pre-PR header `REVIEW #0 @ <sha>` passes the contract, and the card shows it", () => {
  const card = fs.readFileSync(path.join(ROOT, ".claude/agents/pr-reviewer.md"), "utf8");
  const zero = card.split("\n").map((l) => l.trim()).find((l) => l.startsWith("REVIEW #0 @ "));
  assert.ok(zero, "pr-reviewer.md shows the REVIEW #0 form for a review before the PR exists");
  passes(stop("pr-reviewer", GOOD["pr-reviewer"].replace(/^REVIEW .*$/m, zero)), "the card's own #0 line");
  blocks(stop("pr-reviewer", GOOD["pr-reviewer"].replace(/^REVIEW #\d+/m, "REVIEW #(none, local)")), /REVIEW #/, "the refused form");
});

test("#9586 m2: session-reader's archived row and the worker's filled branch line pass the contract", () => {
  const card = (n) => fs.readFileSync(path.join(ROOT, ".claude/agents", n + ".md"), "utf8").split("\n").map((l) => l.trim());
  const archived = card("session-reader").find((l) => /^SESSION \S+ \| archived \|/.test(l));
  assert.ok(archived, "session-reader.md shows an archived session's row");
  passes(stop("session-reader", archived + srTail), "the card's archived row");
  blocks(stop("session-reader", srRow(1).replace("| working |", "| completed (archived) |") + srTail), /does not match/, "a space in the bucket cell");
  const w = card("worker"), at = w.indexOf("WORKER B1: DONE");
  assert.ok(at >= 0, "worker.md shows a filled report");
  passes(stop("worker", w.slice(at, w.indexOf("```", at)).join("\n")), "the card's filled report");
});

test("#9586 m2: a card showing an interpreter command shows `export APEX_SUBAGENT=1` alone on the line before it", () => {
  const dir = path.join(ROOT, ".claude/agents");
  const bad = [];
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".md") && f !== "README.md" && f !== "Explore.md")) {
    const ls = fs.readFileSync(path.join(dir, f), "utf8").split("\n");
    if (!ls.some((l) => /`(node|npm|python3) /.test(l))) continue;
    const at = ls.findIndex((l) => l.trim() === "export APEX_SUBAGENT=1");
    if (at < 0 || !/^(node|npm|python3) \S/.test(ls[at + 1].trim())) bad.push(`${f}: no fenced marker line followed by a command`);
    ls.forEach((l, i) => { if (/\bcd \S+\s*(;|&&)\s*(node|npm|python3)\b/.test(l)) bad.push(`${f}:${i + 1} a command behind cd`); });
  }
  assert.deepEqual(bad, []);
});

test("sentinel-pass and shepherd-pass: header, gates and verdict lines; shepherd rows capped at 10", () => {
  blocks(stop("sentinel-pass", "RED #1 0123abcd unit ? x\nnot read: none"), /SENTINEL-PASS/, "no header");
  blocks(stop("sentinel-pass", "SENTINEL-PASS · prs 1 · board rows 1"), /not read/, "no not-read line");
  const sh = GOOD["shepherd-pass"], row = (i) => `FINDING ${i} | nit | css/hud.css:${i} — c — w — test: none`;
  passes(stop("shepherd-pass", sh.replace(/^FINDING 1 .*$/m, "FINDING none")), "no findings");
  blocks(stop("shepherd-pass", sh.replace(/^FINDING 1 .*$/m, Array.from({ length: 11 }, (_, i) => row(i + 1)).join("\n"))), /11 FINDING rows, over the cap of 10/, "11 rows");
  blocks(stop("shepherd-pass", sh.replace(/^VERDICT .*$/m, "")), /VERDICT/, "no verdict");
  blocks(stop("shepherd-pass", sh.replace(/^gates: .*$/m, "")), /gates/, "no gates line");
  blocks(stop("shepherd-pass", sh.replace(TU, "")), /tools used/, "no tools-used line");
  passes(stop("shepherd-pass", sh.replace(/^VERDICT .*$/m, "VERDICT NO-SHIP — unfinished: gates")), "the last-turns NO-SHIP");
});

// #12318: pr-reviewer hand-backs refused when reporters copied card rows that failed the hook regex.
const FINDING_CARD_ROWS_PY = String.raw`
import ast, json, os, re, sys
hook, root = sys.argv[1], sys.argv[2]
cards = sys.argv[3:]
tree = ast.parse(open(hook, encoding="utf8").read())
C = next(ast.literal_eval(n.value) for n in tree.body
         if isinstance(n, ast.Assign) and any(getattr(t, "id", None) == "C" for t in n.targets))
pat = re.compile(C["pr-reviewer"]["row"])
bad, checked = [], 0
for name in cards:
    for i, raw in enumerate(open(os.path.join(root, name), encoding="utf8"), 1):
        s = raw.strip().strip("\x60").strip()
        if not s.startswith("FINDING"):
            continue
        checked += 1
        if not pat.match(s):
            bad.append("%s:%d %s" % (name, i, s))
print(json.dumps({"checked": checked, "bad": bad}))
`;

test("#12318: every literal FINDING line in pr-reviewer and shepherd-pass matches the pr-reviewer row regex", () => {
  const card = fs.readFileSync(path.join(ROOT, ".claude/agents/pr-reviewer.md"), "utf8");
  assert.match(card, /Every numbered row must[\s\S]*`test: none` when no spec or unit test pins the claim/,
    "pr-reviewer card must state test: is mandatory with a test: none example");
  const cards = [
    ".claude/agents/pr-reviewer.md",
    ".claude/agents/shepherd-pass.md",
    ".codex/agents/pr-reviewer.toml",
  ];
  const r = spawnSync("python3", ["-c", FINDING_CARD_ROWS_PY, HOOK, ROOT, ...cards], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const { checked, bad } = JSON.parse(r.stdout);
  assert.equal(checked, 13, `expected 13 FINDING sample lines across the three cards (shepherd-pass's filled example adds one), found ${checked}`);
  assert.deepEqual(bad, [], "these FINDING lines fail the pr-reviewer row regex:\n" + bad.join("\n"));
});

// fix-retro-contract (#13081 A-R1/A-R2, #13080 B-R4/B-R5, #13082 C-R2/C-R7/C-R8): the 48h retros counted 51 of 84
// denials as report-contract refusals, pr-reviewer in 19 of 19 sessions. Every contracted card now ENDS with one
// `## Filled example` block, a whole report the hook accepts, so the last thing a reporter reads is a shape that passes.
const HOOK_TABLE_PY = String.raw`
import ast, json, sys
tree = ast.parse(open(sys.argv[1], encoding="utf8").read())
C = next(ast.literal_eval(n.value) for n in tree.body
         if isinstance(n, ast.Assign) and any(getattr(t, "id", None) == "C" for t in n.targets))
print(json.dumps({k: {"file": v["file"]} for k, v in C.items()}))
`;
const hookTable = () => {
  const r = spawnSync("python3", ["-c", HOOK_TABLE_PY, HOOK], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};
const FILLED = "## Filled example — the shape the contract hook accepts";
const cardText = (file) => fs.readFileSync(path.join(ROOT, ".claude/agents", file), "utf8");

test("fix-retro-contract: every contracted card ends with a filled example the hook accepts, whole", () => {
  const table = hookTable();
  assert.ok(Object.keys(table).length >= 12, "the extractor lost the hook's table");
  for (const [agent, { file }] of Object.entries(table)) {
    const card = cardText(file);
    const heads = card.split("\n").filter((l) => /^## /.test(l));
    assert.equal(heads.at(-1), FILLED, `${file}: the last section is the filled example`);
    const after = card.split(FILLED)[1];
    const block = after.split("```")[1];
    assert.ok(block, `${file}: the filled example has a fenced report`);
    assert.equal(after.split("```").slice(2).join("").trim(), "", `${file}: nothing follows the filled report`);
    passes(stop(agent, block.trim()), `${file}: the card's own filled example`);
    passes(run({ hook_event_name: "PreToolUse", tool_name: "SubagentHandback", agent_type: agent, cwd: ROOT,
      tool_input: { message: block.trim() } }), `${file}: the same report as a hand-back`);
  }
});

test("C-R7: every card with Bash shows the marker, and every fenced interpreter command starts with it", () => {
  const dir = path.join(ROOT, ".claude/agents"), bad = [];
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".md") && f !== "README.md")) {
    const text = fs.readFileSync(path.join(dir, f), "utf8");
    const tools = (text.match(/^tools: (.*)$/m) || [, ""])[1];
    if (/\bBash\b/.test(tools) && !/^export APEX_SUBAGENT=1$/m.test(text)) bad.push(`${f}: Bash card with no marker line`);
    const ls = text.split("\n");
    ls.forEach((l, i) => {
      if (!/^\s*(```|~~~)\S*\s*$/.test(l)) return;
      const opens = ls.slice(0, i).filter((x) => /^\s*(```|~~~)/.test(x)).length % 2 === 0;
      const next = (ls[i + 1] || "").trim();
      if (opens && /^(node|npm|npx|python3|bash) /.test(next)) bad.push(`${f}:${i + 2} ${next}`);
    });
  }
  assert.deepEqual(bad, [], "a fenced command block whose first line is an interpreter must open with `export APEX_SUBAGENT=1`");
});

test("fix-retro-contract: reasonable shapes the retros saw refused now pass", () => {
  const rv = "REVIEW #13090 @ 41e1c4f · files 2 · routed: unit; specs 0\n";
  // A-R1: a prose claim (why folded in), en dash, or ` - `, as long as the row closes with test:
  for (const row of [
    "FINDING 1 | nit | js/ui/dom.js:149 — fmtLap wrapper stays because a caller in hud.js still uses it, so a signature change edits two files test: none",
    "FINDING 1 | blocker-candidate | js/ui/hud.js:42 – the id moved while index.html still names it – test: tests/specs/hud-layout.spec.js",
    "FINDING 1 | nit | css/hud.css:7 - dead rule - test: none",
  ]) passes(stop("pr-reviewer", rv + row + "\nfindings: 1 (blocker-candidate 0)" + TU), row);
  passes(stop("pr-reviewer", rv + "FINDING none" + TU), "FINDING none needs no findings tally");
  passes(stop("shepherd-pass", GOOD["shepherd-pass"].replace(/^FINDING 1 .*$/m, "FINDING 1 | nit | css/hud.css:7 — dead rule, nothing matches — test: none")), "shepherd prose row");
  // A-R2: a clean `CLAIM none` report
  passes(stop("finding-verifier", "CLAIM none — the parent handed over no checkable cite"), "CLAIM none alone");
  passes(stop("finding-verifier", "CLAIM none\nrefuted: 0/0 stale: 0/0\ntools used: lsp 0 · grep 0 · read 0"), "CLAIM none with tallies");
  // C-R2: the tally line in markdown or with other separators
  for (const tu of ["**tools used:** lsp 3 · grep 1 · read 2", "Tools used: lsp 3, grep 1, read 2",
    "tools used: lsp=3 | grep=1 | read=2", "- tools used: lsp: 3 / grep: 1 / read: 2", "> tools used: lsp 3 · grep 1 · read 2"]) {
    passes(stop("code-hunter", "FINDING none\ncovered: a\nnot covered: b\nmeasured: none\n" + tu), tu);
    passes(stop("finding-verifier", `${claim(1)}\nrefuted: 0/1 stale: 0/1\n${tu}`), "finding-verifier: " + tu);
  }
});

test("fix-retro-contract: the relaxed hook still refuses what the contract exists for", () => {
  const rv = "REVIEW #13090 @ 41e1c4f · files 2 · routed: unit; specs 0\n", tail = "\nfindings: 1 (blocker-candidate 0)" + TU;
  blocks(stop("pr-reviewer", rv + "FINDING 1 | nit | js/ui/dom.js:149 — fmtLap wrapper left in the touched file" + tail), /does not match/, "no test: cell");
  blocks(stop("pr-reviewer", rv + "FINDING 1 | nit | the fmtLap wrapper — test: none" + tail), /does not match/, "no path:line cite");
  blocks(stop("pr-reviewer", rv + "FINDING 1 | major | js/ui/dom.js:149 — x — test: none" + tail), /does not match/, "a third severity");
  blocks(stop("pr-reviewer", rv + "FINDING none"), /tools used/, "FINDING none still reports its tools");
  blocks(stop("pr-reviewer", rv + "FINDING 1 | nit | css/hud.css:7 — x — test: none" + TU), /findings:/, "a numbered row still needs the tally");
  blocks(stop("finding-verifier", `${claim(1)}\nCLAIM none${TU}`), /refuted:/, "a decided row next to `none` keeps the tally");
  blocks(stop("finding-verifier", `${claim(1)}\nrefuted: 0/1 stale: 0/1`), /tools used/, "a decided claim needs its tools line");
  blocks(stop("code-hunter", "FINDING none\ncovered: a\nnot covered: b\nmeasured: none"), /tools used/, "code-hunter none still counts its tools");
  for (const tu of ["tools used: lsp a lot", "tools used: grep 3 · read 2", "tools: lsp 3 · grep 1 · read 2"]) {
    blocks(stop("finding-verifier", `${claim(1)}\nrefuted: 0/1 stale: 0/1\n${tu}`), /tools used/, tu);
  }
  // lsp 0 beside a js/ cite is refused in every spelling the tally now accepts
  for (const tu of ["Tools used: lsp 0, grep 2, read 3", "**tools used:** lsp=0 | grep=2 | read=3"]) {
    blocks(stop("finding-verifier", `CLAIM 1 | CONFIRMED | evidence: js/ui/dom.js:149 "q"\nrefuted: 0/1 stale: 0/1\n${tu}`), /lsp 0, but a row cites/, tu);
  }
});
