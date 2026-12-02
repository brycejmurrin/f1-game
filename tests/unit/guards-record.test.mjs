// tools/ci/lib/guards-record.mjs — the tooling A `apex-guards` record, one parser for every reader (#7408 row 2).
import test from "node:test";
import assert from "node:assert/strict";
import { nodeRun } from "../helpers/node-run.mjs";
import fs from "node:fs";
import { GUARDS_A_JOB, GUARDS_TITLE, guardsRecordLine, parseGuardsRecord, findGuardsRecord, guardsAJob, stripCaller, cli }
  from "../../tools/ci/lib/guards-record.mjs";
import * as selected from "../../tools/ci/reuse-draft-selected.mjs";

const B = "b".repeat(40), T = "c".repeat(40);
const CLI = new URL("../../tools/ci/lib/guards-record.mjs", import.meta.url).pathname;

test("parseGuardsRecord: the shapes every reader accepts, and what none does", () => {
  const rows = [
    [`mode=full base=${B} tree=${T}`, { mode: "full", base: B, tree: T }],
    [`  mode=changed base=none tree=none \n`, { mode: "changed", base: "none", tree: "none" }],
    [`mode=unknown base=${B}`, { mode: "unknown", base: B, tree: "none" }],
    [`mode=full base=${B} tree=xyz`, null], [`mode=fast base=${B}`, null], [`base=${B} mode=full`, null], ["", null], [null, null],
  ];
  assert.deepEqual(rows.map(([m]) => parseGuardsRecord(m)), rows.map(([, want]) => want));
});

test("the writer's line and the parser agree, and the re-exports are the same functions", () => {
  for (const r of [{ mode: "full", base: B, tree: T }, { mode: "changed", base: "", tree: "" }, { mode: "odd", base: B, tree: T }])
    assert.deepEqual(parseGuardsRecord(guardsRecordLine(r)), { mode: r.mode === "odd" ? "unknown" : r.mode, base: r.base || "none", tree: r.tree || "none" });
  assert.equal(selected.parseGuardsRecord, parseGuardsRecord);
  assert.equal(selected.GUARDS_A_JOB, GUARDS_A_JOB);
});

test("findGuardsRecord and guardsAJob: titled row only; exactly one successful job; strip is opt-in", () => {
  const notes = [{ title: "other", message: `mode=full base=${B}` }, { title: GUARDS_TITLE, message: `mode=changed base=${B} tree=${T}` }];
  assert.deepEqual(findGuardsRecord(notes), { mode: "changed", base: B, tree: T });
  assert.equal(findGuardsRecord([{ title: "other", message: `mode=full base=${B}` }]), null);
  assert.equal(findGuardsRecord({}), null);
  const ok = { id: 5, name: GUARDS_A_JOB, conclusion: "success" };
  const called = { ...ok, name: `ci / ${GUARDS_A_JOB}` };
  assert.equal(guardsAJob([ok])?.id, 5);
  assert.equal(guardsAJob([called]), null, "exact by default (reuse-draft-fast.sh)");
  assert.equal(guardsAJob([called], { strip: true })?.id, 5);
  assert.equal(guardsAJob([ok, ok]), null, "two candidates: no reuse");
  assert.equal(guardsAJob([{ ...ok, conclusion: "skipped" }]), null);
  assert.equal(stripCaller(`ci / ${GUARDS_A_JOB}`), GUARDS_A_JOB);
});

test("the CLI the shell readers call: stdin JSON in, one line or nothing out, exit 0", () => {
  const run = (args, input) => nodeRun(CLI, args, {}, { input });
  const rec = run(["record"], JSON.stringify([{ title: GUARDS_TITLE, message: `mode=full base=${B} tree=${T}` }]));
  assert.deepEqual([rec.status, rec.stdout], [0, `full ${B} ${T}`]);
  const job = run(["job"], JSON.stringify({ jobs: [{ id: 7, name: GUARDS_A_JOB, conclusion: "success" }] }));
  assert.deepEqual([job.status, job.stdout], [0, "7"]);
  for (const [args, input] of [[["record"], "not json"], [["job"], "[]"], [["nope"], "[]"]]) {
    const r = run(args, input);
    assert.deepEqual([r.status, r.stdout], [0, ""], `${args} ${input}`);
  }
  assert.equal(cli(["job", "--strip"], JSON.stringify([{ id: 3, name: `ci / ${GUARDS_A_JOB}`, conclusion: "success" }])), "3");
});

test("no reader keeps its own copy of the record regex", () => {
  for (const f of ["tools/ci/reuse-draft-fast.sh", "tools/ci/pages-reuse-verdict.sh", "tools/ci/reuse-draft-selected.mjs"]) {
    const src = fs.readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
    assert.equal(src.includes("mode=(full|changed|unknown)") || src.includes("^mode=full base="), false, `${f} reads the record through lib/guards-record.mjs`);
  }
});
