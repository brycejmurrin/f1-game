// land-stall CONFIG-VOID — #9444 row 1: a land PR whose sync voided config-ok, with no live owner, gets one line naming
// config-carry's verdict and who acts. Pure stalls() plus measure() over an injected request; no network.
import test from "node:test";
import assert from "node:assert/strict";
import { stalls, footer, measure, configVoidAct, ownerWorking } from "../../tools/ci/land-stall.mjs";

const NOW = Date.parse("2026-12-08T17:00:00Z");
const ago = (min) => new Date(NOW - min * 60000).toISOString();
const HEAD = "7bc8eef6aa0a72ae62200559c4d171c156bd0583";
const body = (owner) => `x\n\`\`\`handoff\nhead: 7bc8eef\nowner: ${owner}\nnext: land\n\`\`\`\n`;
const pr = (n, owner, labels = ["land"]) => ({ number: n, draft: false, labels: labels.map((name) => ({ name })), head: { sha: HEAD, ref: `codex/p${n}` }, body: body(owner), title: `PR ${n}`, updated_at: ago(5), created_at: ago(600) });
const cfgFail = (min) => ({ context: "gate", state: "failure", description: "= merge-gate refused — open=ok config=FAIL raise=ok", created_at: ago(min) });
const carry = (n, cls = "routine") => ({ pr: n, head: HEAD, from: "daadb8ed", verdict: "carry", cls, paths: ["tools/ci/pr-board.mjs"], why: "1 tip merge(s) since daadb8ed; own config change unchanged (1 path(s))" });

test("configVoidAct: who acts on each verdict", () => {
  assert.equal(configVoidAct(carry(1)), "→ orchestrator: carry routine");
  assert.equal(configVoidAct(carry(1, "protected")), "→ Bryce: tap (protected)");
  assert.equal(configVoidAct({ ...carry(1), verdict: "re-read" }), "→ owner or CONTINUE PR: re-read tools/ci/pr-board.mjs");
  assert.equal(ownerWorking(body(`cloud:session_z until ${ago(-60)}`), NOW), true);
  assert.equal(ownerWorking(body(`cloud:session_z until ${ago(60)}`), NOW), false, "lapsed");
  assert.equal(ownerWorking(body(`landing cloud:session_z until ${ago(-60)}`), NOW), false, "landing");
  assert.equal(ownerWorking(body("none"), NOW), false);
  assert.equal(ownerWorking("no block", NOW), false);
});

test("stalls: CONFIG-VOID for a landing or released owner, none for a live lease, a hold or no verdict", () => {
  const open = [
    pr(9343, `landing cloud:session_x until ${ago(-60)}`),
    pr(9350, "released cloud:session_y"),
    pr(9351, `cloud:session_z until ${ago(-60)}`),
    pr(9352, "landing cloud:a", ["land", "hold"]),
    pr(9353, "landing cloud:b"),
  ];
  const statuses = Object.fromEntries(open.map((p) => [p.number, [cfgFail(215)]]));
  const configVoid = { 9343: carry(9343), 9350: { ...carry(9350, "protected") }, 9351: carry(9351), 9352: carry(9352) };
  const lines = stalls({ open, statuses, configVoid, now: NOW }).filter((s) => s.kind === "config-void").map((s) => s.line);
  assert.equal(lines.length, 2);
  assert.deepEqual(lines, [
    "CONFIG-VOID #9343 4h: config-ok void on 7bc8eef6 (1 tip merge(s) since daadb8ed; own config change unchanged (1 path(s))); lease landing → orchestrator: carry routine",
    "CONFIG-VOID #9350 4h: config-ok void on 7bc8eef6 (1 tip merge(s) since daadb8ed; own config change unchanged (1 path(s))); lease released → Bryce: tap (protected)",
  ]);
  const all = stalls({ open, statuses, configVoid, now: NOW });
  assert.equal(footer(all.filter((s) => s.kind === "config-void")), "= land-stall 2 stall(s) (0 land unmoved, 0 clean-unarmed, 0 stale-gate, trains ok, 2 config void, 0 queued)");
  assert.equal(stalls({ open, statuses, now: NOW }).filter((s) => s.kind === "config-void").length, 0, "no configVoid input: no line");
});

test("measure: reads config-carry's core only for a land PR whose gate refuses config", () => {
  const p = pr(7, "landing cloud:session_x");
  const A = "a".repeat(40), T = "d".repeat(40);
  const seen = [];
  const request = (path) => {
    seen.push(path);
    if (path.startsWith("pulls?state=open")) return { json: [p] };
    if (path.startsWith("pulls?state=all")) return { json: [] };
    if (path.includes("/statuses")) return { json: [cfgFail(30)] };
    if (path.startsWith("branches/")) return { json: { commit: { sha: T } } };
    if (path.includes("land.yml/runs")) return { json: { workflow_runs: [] } };
    if (path.startsWith("issues/7/events")) return { json: [{ event: "labeled", label: { name: "config-ok" }, created_at: ago(500) }] };
    if (path.includes("ci.yml/runs")) return { json: { workflow_runs: [{ head_sha: A, created_at: ago(510), pull_requests: [{ number: 7 }] }, { head_sha: HEAD, created_at: ago(40), pull_requests: [{ number: 7 }] }] } };
    if (path.startsWith("pulls/7/commits")) return { json: [{ sha: A, parents: [{ sha: "0".repeat(40) }] }, { sha: HEAD, parents: [{ sha: A }, { sha: T }] }] };
    if (path.startsWith("compare/")) return { json: { files: [{ filename: "tools/ci/pr-board.mjs", status: "modified", changes: 2, patch: path.endsWith(A) ? "@@ -1 +1 @@\n-a\n+b" : "@@ -9 +9 @@ ctx\n-a\n+b" }] } };
    return { json: [] };
  };
  const v = measure({ request, now: NOW, env: { APEX_PR_SNAPSHOT: "0" } });
  assert.equal(v.ok, true, v.error);
  const line = v.stalls.find((s) => s.kind === "config-void")?.line || "";
  assert.equal(line, "CONFIG-VOID #7 30m: config-ok void on 7bc8eef6 (1 tip merge(s) since aaaaaaaa; own config change unchanged (1 path(s))); lease landing → orchestrator: carry routine");
  assert.ok(seen.some((x) => x.startsWith("compare/")));
});
