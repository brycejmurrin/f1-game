// checkout-limits — a hung checkout must cost minutes, not the job's whole cap (#15298 R2).
//
// 2026-12-29: `actions/checkout` hung in three runs and each job sat until its cap (18 min) with no test run. So every
// checkout in ci.yml and land.yml is two steps: a first try with its own time limit that may fail, and one retry,
// run only after that failure, with its own limit and no continue-on-error, so a real checkout error still fails.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const { parse } = createRequire(import.meta.url)("yaml");
const read = (f) => parse(fs.readFileSync(fileURLToPath(new URL(`../../.github/workflows/${f}`, import.meta.url)), "utf8"));
const isCheckout = (s) => /^actions\/checkout@/.test(String(s?.uses || ""));
/** Minutes a checkout may take, from the times measured in ci.yml's CHECKOUT LIMITS note. */
const LIMIT_MAX = 3;

/** Every rule a workflow's checkout steps break, one line each. */
function problems(name, wf) {
  const out = [];
  for (const [id, job] of Object.entries(wf.jobs || {})) {
    const steps = job.steps || [], ids = steps.map((s) => s.id).filter(Boolean);
    if (new Set(ids).size !== ids.length) out.push(`${name} ${id}: a step id is used twice`);
    for (let i = 0; i < steps.length; i++) {
      const first = steps[i], retry = steps[i + 1];
      if (!isCheckout(first)) continue;
      const at = `${name} ${id} step ${i + 1}`;
      const limited = (s) => Number.isInteger(s?.["timeout-minutes"]) && s["timeout-minutes"] >= 1 && s["timeout-minutes"] <= LIMIT_MAX;
      if (!limited(first)) out.push(`${at}: no step time limit of 1-${LIMIT_MAX} min`);
      if (first["continue-on-error"] !== true || !first.id) out.push(`${at}: the first try needs an id and continue-on-error, so its retry can decide`);
      if (!isCheckout(retry) || !/^Retry the checkout\b/.test(retry.name || "") || retry.if !== `\${{ steps.${first.id}.outcome == 'failure' }}`) { out.push(`${at}: no retry step right after it`); continue; }
      if (retry.uses !== first.uses || JSON.stringify(retry.with) !== JSON.stringify(first.with)) out.push(`${at}: the retry checks out something else`);
      if (!limited(retry)) out.push(`${at}: the retry has no time limit`);
      if (retry["continue-on-error"]) out.push(`${at}: the retry hides a real checkout error`);
      const cap = job["timeout-minutes"];
      if (Number.isFinite(cap) && first["timeout-minutes"] + retry["timeout-minutes"] >= cap) out.push(`${at}: two tries spend the job's ${cap} min cap`);
      i++;
    }
  }
  return out;
}

for (const f of ["ci.yml", "land.yml"]) test(`${f}: every checkout has a time limit and exactly one retry`, () => {
  const wf = read(f);
  assert.ok(Object.values(wf.jobs).flatMap((j) => j.steps || []).some(isCheckout), "the scan finds checkouts");
  assert.deepEqual(problems(f, wf), []);
});

test("the rule catches a checkout added without them, a wrong retry and a retry that hides the error", () => {
  const uses = "actions/checkout@abc", w = { "fetch-depth": 0 };
  const first = { uses, id: "checkout", "timeout-minutes": 3, "continue-on-error": true, with: w };
  const retry = { name: "Retry the checkout", if: "${{ steps.checkout.outcome == 'failure' }}", uses, "timeout-minutes": 3, with: w };
  const of = (...steps) => problems("x.yml", { jobs: { j: { "timeout-minutes": 10, steps } } }).map((l) => l.replace("x.yml j step 1: ", ""));
  assert.deepEqual(of(first, retry), []);
  assert.deepEqual(of({ uses }), ["no step time limit of 1-3 min", "the first try needs an id and continue-on-error, so its retry can decide", "no retry step right after it"]);
  assert.deepEqual(of(first, { run: "npm ci" }), ["no retry step right after it"]);
  assert.equal(of(first, { ...retry, if: "always()" })[0], "no retry step right after it", "a retry that also runs after a good checkout");
  assert.deepEqual(of(first, { ...retry, with: {} }), ["the retry checks out something else"]);
  assert.deepEqual(of(first, { ...retry, "timeout-minutes": undefined, "continue-on-error": true }), ["the retry has no time limit", "the retry hides a real checkout error"]);
});
