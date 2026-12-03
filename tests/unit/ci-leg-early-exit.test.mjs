// leg-early-exit — a selected browser leg stops (red, never green) once a guard, node-suite or sweep job of its run
// attempt has failed (CI review 2026-12-03 row 8, PR #8353).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parse as parseYAML } from "yaml";
import { upstreamRed, STOP_ON } from "../../tools/ci/leg-early-exit.mjs";

const ciWorkflow = fs.readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
const job = (name, conclusion, status = "completed") => ({ name, conclusion, status, html_url: `u/${name}` });

test("a failed guard shard, node row, sweep shard or lint stops the leg", () => {
  for (const name of ["Structural guards (tooling B)", "Structural guards", "Pure-node unit suites (vm-b1)",
    "Per-circuit geometry sweeps (3of4)", "Parts option-resolution census", "Workflow and shader lints", "ci / Structural guards (tooling A)"]) {
    const red = upstreamRed([job("Select specs for this change", "success"), job(name, "failure")]);
    assert.ok(red, name);
    assert.equal(red.name, name.replace(/^ci \/ /, ""));
  }
  assert.equal(upstreamRed([job("Pure-node unit suites (slow)", "timed_out")]).conclusion, "timed_out");
});

test("nothing else stops it: a browser job's red, a cancel, a job in flight, a lookalike name", () => {
  assert.equal(upstreamRed([]), null);
  assert.equal(upstreamRed(null), null);
  assert.equal(upstreamRed([job("Smoke (page boots, __apex responds)", "failure")]), null, "browser jobs are this gate's peers");
  assert.equal(upstreamRed([job("Selected specs (change-aware gate) (selected-1)", "failure")]), null, "a sibling leg never stops another");
  assert.equal(upstreamRed([job("Structural guards (tooling A)", "cancelled")]), null, "cancelled is not a verdict (rule 8)");
  assert.equal(upstreamRed([job("Structural guards (tooling A)", null, "in_progress")]), null);
  assert.equal(upstreamRed([job("Structural guards (tooling A)", "success"), job("Structural guardsX", "failure")]), null);
});

test("every STOP_ON prefix is a real ci.yml job name", () => {
  const names = Object.values(parseYAML(ciWorkflow).jobs).map((j) => String(j.name || "").replace(/ \(\$\{\{.*$/, ""));
  for (const p of STOP_ON) assert.ok(names.includes(p), `${p} names a ci.yml job`);
});

test("ci.yml wiring: each PR leg asks before setup and before its spec, and the job may read its run's jobs", () => {
  const sel = parseYAML(ciWorkflow).jobs.selected;
  assert.equal(sel.needs.length, 1, "still no needs: guards (the comment on the job prices the queue hop)");
  assert.deepEqual(sel.needs, ["select"]);
  assert.equal(sel.permissions.actions, "read");
  assert.equal(sel.permissions.contents, "read");
  const names = sel.steps.map((s) => s.name || s.uses || "");
  const asks = sel.steps.map((s, i) => [s, i]).filter(([s]) => /node tools\/ci\/leg-early-exit\.mjs$/.test(String(s.run || "").trim()));
  assert.equal(asks.length, 2);
  for (const [s] of asks) {
    assert.equal(s.if, "inputs.concurrency_key == '' && github.event_name == 'pull_request'", "a PR run only: the train's and the nightly's legs run whole");
    assert.deepEqual(s.env, { GH_TOKEN: "${{ github.token }}" });
  }
  const setup = names.findIndex((n) => /setup-apex/.test(n));
  const run = names.findIndex((n) => /^Run the selection/.test(n));
  assert.ok(asks[0][1] < setup, "the first ask comes before npm ci");
  assert.ok(asks[1][1] > setup && asks[1][1] < run, "the second comes just before the spec");
  assert.ok(asks[1][1] < names.indexOf("Mark the run step reached"), "a stopped leg never marks the run step reached");
});
