// ci-nightly-cap — the nightly's selected-spec matrix gives way to a merge train (#16120): capped on ci.yml's own
// `schedule` run only; a pull request, a train, a dispatch and every Pages call keep the full width.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parse as parseYAML } from "yaml";
import { absSrc } from "../helpers/abs-src.mjs";

const { jobs } = parseYAML(fs.readFileSync(absSrc(".github/workflows/ci.yml"), "utf8"));
const FULL = 256; // GitHub's maximum number of jobs per matrix

/** Evaluate the max-parallel expression. GitHub's `&&`/`||` return an operand, like JS, and an unset input == ''. */
function width(event, concurrencyKey = "") {
  const body = String(jobs.selected.strategy["max-parallel"]).replace(/^\$\{\{\s*|\s*\}\}$/g, "")
    .replace(/\bgithub\.event_name\b/g, JSON.stringify(event))
    .replace(/\binputs\.concurrency_key\b/g, JSON.stringify(concurrencyKey))
    .replace(/==/g, "===");
  // A context left unsubstituted is an undeclared name and throws.
  return Function(`"use strict"; return (${body});`)();
}

test("the nightly runs at most 8 selected legs at once", () => {
  assert.equal(width("schedule"), 8);
});

test("every other run keeps the full matrix width", () => {
  for (const event of ["pull_request", "push", "workflow_dispatch"]) assert.equal(width(event), FULL, event);
  // A Pages call reports its caller's event, `schedule` for a cron tick, and always carries a concurrency_key.
  for (const event of ["schedule", "push", "workflow_dispatch"]) assert.equal(width(event, "pages-1"), FULL, `Pages call on ${event}`);
});

test("no other ci.yml matrix is capped", () => {
  const capped = Object.keys(jobs).filter((id) => jobs[id].strategy?.["max-parallel"] !== undefined);
  assert.deepEqual(capped, ["selected"]);
});
