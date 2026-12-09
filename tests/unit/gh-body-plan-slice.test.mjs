// gh-body's Plan ops on a wrapped Cursor body edit only the slice ready-gate reads (#8584 m3).
import test from "node:test";
import assert from "node:assert/strict";
import { applyOps, planOps, planSlice, planText, PLAN_OPS, appendWarning } from "../../tools/ci/gh-body.mjs";
import { planBodySource, planVerdict } from "../../tools/ci/ready-gate.mjs";

const PLAN = (tag) => [
  "## Plan",
  `- [ ] **now:** wire the row (${tag})`,
  `- [ ] unit tests (${tag})`,
  `- [ ] drop me (${tag})`,
  "- [ ] land: ready + land",
].join("\n");
const WRAPPED = [
  "## Goal", "stale outer copy", "", PLAN("outer"), "",
  "<!-- CURSOR_AGENT_PR_BODY_BEGIN -->",
  "## Goal", "live inner copy", "", PLAN("inner"), "",
  "```handoff", "head: 1a2b3c4d", "owner: cursor:bc-1 until 2026-12-09T06:00Z", "```",
  "<!-- CURSOR_AGENT_PR_BODY_END -->",
  "", "footer",
].join("\n");
const PLAIN = ["## Goal", "x", "", PLAN("plain"), ""].join("\n");

const run = (body, argv) => {
  const seq = [];
  for (let i = 0; i < argv.length; i += 2) seq.push({ name: argv[i], value: argv[i + 1] });
  const p = planOps(seq);
  assert.ok(!p.error, p.error);
  return applyOps(body, p.ops, { now: Date.parse("2026-12-09T02:00:00Z") });
};
const outer = (b) => b.slice(0, b.indexOf("<!-- CURSOR_AGENT_PR_BODY_BEGIN"));

test("planSlice is exactly the text ready-gate's planBodySource reads, else null", () => {
  const s = planSlice(WRAPPED);
  assert.ok(s);
  assert.equal(WRAPPED.slice(s.start, s.end), planBodySource(WRAPPED));
  assert.equal(planText(WRAPPED), planBodySource(WRAPPED));
  assert.equal(planSlice(PLAIN), null);
  // a wrapper with no Plan checklist inside: ready-gate reads the whole body, so do the ops
  const empty = `${PLAIN}\n<!-- CURSOR_AGENT_PR_BODY_BEGIN -->\nnotes only\n<!-- CURSOR_AGENT_PR_BODY_END -->\n`;
  assert.equal(planSlice(empty), null);
  assert.deepEqual(PLAN_OPS, ["tick", "drop", "now", "append", "replace"]);
});

test("wrapped body: --tick, --now, --append, --drop, --replace edit only the inner Plan; the outer copy is byte-identical", () => {
  // The prefixes match both copies' items: without the scope each tick would hit 2 items and refuse.
  const r = run(WRAPPED, ["--tick", "unit tests", "--evidence", "1a2b3c4d: 9 pass", "--drop", "drop me", "--why", "moot",
    "--now", "push the fix", "--append", "docs row", "--replace", "docs row", "--with", "- [ ] docs row (inner)"]);
  assert.ok(!r.error, `${r.error} ${r.at}`);
  assert.equal(outer(r.body), outer(WRAPPED));
  const want = WRAPPED.replace(PLAN("inner"), [
    "## Plan",
    "- [ ] **now:** push the fix",
    "- [x] unit tests (inner) — 1a2b3c4d: 9 pass",
    "- [ ] ~~drop me (inner)~~ — dropped: moot",
    "- [ ] docs row (inner)",
    "- [ ] land: ready + land",
  ].join("\n"));
  assert.equal(r.body, want);
  assert.deepEqual(planVerdict(r.body).open, ["**now:** push the fix", "docs row (inner)"]);
});

test("wrapped body: --replace never reaches a line only the stale outer copy has; Hand-off ops are unscoped", () => {
  const r = run(WRAPPED, ["--replace", "stale outer", "--with", "edited"]);
  assert.equal(r.error, 'replace "stale outer" matched 0 body lines');
  const h = run(WRAPPED, ["--set", "next: flip ready"]);
  assert.ok(!h.error, h.error);
  assert.equal(h.body, WRAPPED.replace("```\n<!-- CURSOR_AGENT_PR_BODY_END", "next: flip ready\n```\n<!-- CURSOR_AGENT_PR_BODY_END"));
});

test("unwrapped body behaves as before: one Plan, ticks and appends in place", () => {
  const r = run(PLAIN, ["--tick", "unit tests", "--evidence", "1a2b3c4d: ok", "--append", "[x] docs"]);
  assert.ok(!r.error, r.error);
  assert.equal(r.body, PLAIN.replace("- [ ] unit tests (plain)", "- [x] unit tests (plain) — 1a2b3c4d: ok")
    .replace("- [ ] land:", "- [x] docs\n- [ ] land:"));
});

test("appendWarning reads the now: item from the slice ready-gate reads", () => {
  const noInnerNow = WRAPPED.replace("- [ ] **now:** wire the row (inner)", "- [x] wire the row (inner)");
  const ops = [{ op: "append", value: "more work" }];
  assert.equal(appendWarning(noInnerNow, ops).startsWith("warning: appended 1 open item(s) while no **now:** item is open"), true);
  assert.equal(appendWarning(WRAPPED, ops), null);
});
