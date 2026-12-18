// #13441 Part B: a spec's rows sized against its role's budget (B2), launch dependencies (B3), the measured rowK (B1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { main, specRows, sizeSpec, oversizeRefusal, specDeps, depWaits, contextCaps, specShapeProblems, renderBrief, lintBrief } from "../../tools/ci/brief.mjs";
import { dependsOnIn, openDeps, sweep, render } from "../../tools/ci/ready-sweep.mjs";

const NOW = Date.parse("2026-12-18T02:00:00Z");
const SPEC = {
  kind: "ISSUE", number: 6400, role: "worker", ask: "fix all of those", askAt: "2026-12-18 01:27Z",
  task: "the tip alarm posts tip-red on the Board", scope: "ONE PR, routine paths only",
  owned: ["tools/ci/tip-alarm.mjs", "tests/unit/tip-alarm.test.mjs"], forbidden: ["tools/ci/merge-gate.mjs"],
  stopAt: "start+100k", model: "inherited", tip: { state: "green", sha: "c1e4f9590000" },
};
const CTX = { autocompactK: 224, marginK: 20, rowK: 25, firstTurnK: { worker: 100 }, caps: { worker: "start+100k" } };
const run = (spec, argv = [], api = () => ({ error: "no network in this test" })) => {
  const out = [];
  const rc = main(["render", "--spec", "s.json", "--no-dup", "--no-hold", ...argv], { log: (l) => out.push(l), read: () => JSON.stringify(spec), now: () => NOW, api });
  return { rc, out: out.join("\n") };
};

test("B1: fleet-roles.json context carries the measured rowK and its note", () => {
  const ctx = contextCaps();
  assert.ok(ctx.rowK > 0 && ctx.rowK < 100, "rowK is a k-per-row figure");
  assert.equal(typeof ctx.rowKNote, "string", "the note names its source");
});

test("B2: rows come from rows: [] first, else the distinct (X1) tags of the task", () => {
  assert.deepEqual(specRows({ rows: ["a", "b"], task: "(B1) (B2) (B3)" }), ["a", "b"]);
  assert.deepEqual(specRows({ task: "(B1) measure. (B2) size. (B3) wait. Again (B1); (E10) and (m2)." }), ["B1", "B2", "B3", "E10", "m2"]);
  assert.deepEqual(specRows({ task: "no rows (see #13441) (2026)" }), []);
  assert.deepEqual(specShapeProblems({ ...SPEC, rows: "B1" }).length, 1, "rows is a list");
});

test("B2: sizeSpec judges firstTurnK + rows × rowK against the fitted STOP AT, and splits into specs that fit", () => {
  const z = sizeSpec({ ...SPEC, rows: ["B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8", "B9"] }, CTX);
  assert.equal(z.budgetK, 200);
  assert.equal(z.needK, 325);
  assert.equal(z.fits, 4);
  assert.ok(z.over);
  assert.deepEqual(z.split, [["B1", "B2", "B3", "B4"], ["B5", "B6", "B7", "B8"], ["B9"]]);
  assert.equal(oversizeRefusal(z).split(" (STOP AT")[0], "= brief oversize — 9 rows × 25k + 100k first turn = 325k, past the worker budget 200k");
  assert.equal(oversizeRefusal({ ...z, over: false }), null);
  assert.equal(sizeSpec({ ...SPEC, rows: ["B1", "B2", "B3", "B4"] }, CTX).over, false, "4 × 25k fits start+100k exactly");
  assert.equal(sizeSpec({ ...SPEC, task: "no rows" }, CTX), null, "no rows: not judged");
  assert.equal(sizeSpec({ ...SPEC, rows: ["a"] }, { ...CTX, rowK: undefined }), null, "no rowK: not judged");
});

test("B2: render refuses an over-budget spec with the split; --oversize <why> launches it whole", () => {
  const rows = ["B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8", "B9"];
  const no = run({ ...SPEC, rows });
  assert.equal(no.rc, 1);
  assert.equal(no.out.split("\n").at(-1).slice(0, 26), "= brief oversize — 9 rows ");
  const yes = run({ ...SPEC, rows }, ["--oversize", "Bryce asked for one PR"]);
  assert.equal(yes.rc, 0, yes.out);
  const lines = yes.out.split("\n");
  assert.equal(lines.filter((l) => l.startsWith("warning: oversize launch") && l.endsWith("on --oversize: Bryce asked for one PR")).length, 1);
  assert.equal(lines.find((l) => l.startsWith("ROWS:")), `ROWS: ${rows.join(", ")} (push at each finished row)`);
  assert.equal(run({ ...SPEC, rows: ["B1", "B2"] }).rc, 0, "a spec that fits renders");
  assert.equal(run({ ...SPEC, rows }, ["--oversize"]).rc, 2, "--oversize needs its why");
});

test("B3: dependsOn — WAIT while a named PR is open and unmerged, --no-wait overrides, merged passes", () => {
  const pulls = { 1: { state: "open", merged_at: null }, 2: { state: "closed", merged_at: "2026-12-18T00:00:00Z" }, 3: { state: "closed", merged_at: null } };
  const api = (p) => { const n = Number(/pulls\/(\d+)/.exec(p)?.[1]); return pulls[n] ? { json: pulls[n] } : { error: "404" }; };
  assert.deepEqual(specDeps({ dependsOn: [1, "#2"] }), [1, 2]);
  assert.equal(specShapeProblems({ ...SPEC, dependsOn: ["x"] }).length, 1, "dependsOn is a list of PR numbers");
  const d = depWaits({ dependsOn: [1, 2, 3] }, (n) => api(`pulls/${n}`));
  assert.deepEqual(d.wait, ["WAIT #1 — open and unmerged: launch once it merges (or render --no-wait)"]);
  assert.equal(d.notes.length, 1, "#3 closed unmerged is a note, not a wait");
  const wait = run({ ...SPEC, dependsOn: [1, 2] }, [], api);
  assert.equal(wait.rc, 2);
  assert.deepEqual(wait.out.split("\n").filter((l) => l.startsWith("WAIT #")), d.wait.slice(0, 1));
  assert.equal(wait.out.split("\n").at(-1).split(";")[0], "= brief waiting — 1 dependsOn PR(s) still open");
  const forced = run({ ...SPEC, dependsOn: [1] }, ["--no-wait"], api);
  assert.equal(forced.rc, 0, forced.out);
  assert.equal(forced.out.split("\n").find((l) => l.startsWith("DEPENDS ON:")).split(" (")[0], "DEPENDS ON: #1 — sync onto each once it merges");
  assert.equal(run({ ...SPEC, dependsOn: [2] }, [], api).rc, 0, "a merged dependency passes");
  assert.equal(run({ ...SPEC, dependsOn: [9] }, [], api).rc, 3, "an unreadable dependency is cannot-judge");
  assert.deepEqual(lintBrief(renderBrief({ ...SPEC, dependsOn: [1], rows: ["a"] })).length ?? 0, lintBrief(renderBrief(SPEC)).length ?? 0, "the new lines lint clean");
});

test("B3: ready-sweep parses a body's dependsOn line and lists the unit WAITING, not LAUNCHABLE", () => {
  assert.deepEqual(dependsOnIn("x\ndependsOn: #13437, #13438\n- **Depends on:** #12 and #13\nnot depends on #99 mid-line"), [13437, 13438, 12, 13]);
  assert.deepEqual(dependsOnIn("no deps"), []);
  assert.deepEqual(openDeps([1, 2], new Set([2])), [2]);
  const issues = [
    { number: 10, title: "waits", body: "dependsOn: #500", labels: ["ready"] },
    { number: 11, title: "free", body: "dependsOn: #501", labels: ["ready"] },
    { number: 12, title: "plain", body: "", labels: ["ready"] },
  ];
  const r = sweep({ issues, prs: [{ number: 500, body: "" }], landed: 3 }, { exists: () => false, lines: () => 0 });
  assert.deepEqual(r.launchable.map((u) => u.number), [11, 12]);
  assert.deepEqual(r.waiting.map((u) => [u.number, u.waitOn]), [[10, [500]]]);
  assert.equal(r.counts.waiting, 1);
  assert.ok(render(r).includes("WAITING #10 on #500 (dependsOn: launch once merged, or brief.mjs render --no-wait) — waits"));
});
