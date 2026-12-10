// flaky-policy.mjs — the one decision behind APEX_FAIL_ON_FLAKY=1, as pure
// functions so a unit test can pin it without a browser.
//
// AGENTS.md §Verification 9: a pass that needed a retry is a red. The reporter
// (tests/helpers/live-reporter.js) collects every test whose outcome() is
// "flaky" and asks this module whether the run may still be called passed.
// tests/data/flaky-quarantine.json names the specs whose flakes are known,
// owned and dated; those are printed and do not block. Anything else blocks.
//
// Playwright's own --fail-on-flaky-tests is all-or-nothing, which is why the
// verdict lives here and not in a CLI flag.
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./root.mjs";

export const QUARANTINE = path.join(ROOT, "tests/data/flaky-quarantine.json");

/** Specs under quarantine, as repo-relative paths (the reporter's key().spec shape). */
export function loadQuarantine(file = QUARANTINE, now = new Date()) {
  try {
    const q = JSON.parse(fs.readFileSync(file, "utf8")).quarantine || [];
    const active = q.filter((e) => e.title && e.owner && e.review && e.evidence &&
      /^\d{4}-\d{2}-\d{2}$/.test(e.expires || "") && Number.isFinite(Date.parse(e.expires + "T00:00:00Z")) &&
      now.toISOString().slice(0, 10) <= e.expires && signatureOk(e));
    // Keep spec membership for shard scheduling, exact identities for verdicts.
    const specs = new Set(active.map((e) => e.spec));
    specs.policies = active;
    return specs;
  } catch {
    return new Set();
  }
}

/** A row's optional `signature` (audit4 D1, 2026-10-26): a case-sensitive
 *  regex SOURCE anchored with `^`, matched against the retried attempt's
 *  normalised first error line (errorLine). A row that carries one exempts
 *  ONLY that failure: the same test failing with another message still blocks.
 *  A signature that is not a string, not anchored or does not compile makes
 *  the row inactive — fail closed, like every other missing policy field. */
export function signatureOk(row) {
  if (row.signature === undefined) return true;
  if (typeof row.signature !== "string" || !row.signature.startsWith("^")) return false;
  try { new RegExp(row.signature); return true; } catch { return false; }
}

const VALUE_MATCHERS = ["toBe", "toEqual", "toStrictEqual", "toBeTruthy", "toBeFalsy", "toContain", "toMatch",
  "toBeGreaterThan", "toBeLessThan", "toHaveLength", "toBeDefined", "toBeNull", "toBeCloseTo", "toHaveProperty"];
const LOCATOR_MATCHERS = ["toBeVisible", "toBeHidden", "toHaveText", "toContainText", "toHaveCount", "toHaveAttribute",
  "toHaveClass", "toHaveValue", "toBeEnabled", "toBeDisabled", "toBeChecked", "toHaveCSS", "toBeAttached"];
const PAGE_MATCHERS = ["toHaveURL", "toHaveTitle", "toHaveScreenshot"];

/** First error lines any test can produce (#10386 m1): bare value matchers with and
 *  without the `// Object.is equality` suffix, locator and page matchers, timeouts at the
 *  common default budgets, and arbitrary runtime errors. A signature that matches one of
 *  these names no failure of ITS test, so it would exempt nearly every failure. */
export const GENERIC_PROBE_LINES = [
  ...VALUE_MATCHERS.map((m) => `expect(received).${m}(expected)`),
  ...VALUE_MATCHERS.map((m) => `expect(received).${m}(expected) // deep equality`),
  "expect(received).toBe(expected) // Object.is equality",
  ...LOCATOR_MATCHERS.map((m) => `expect(locator).${m}(expected) failed`),
  ...LOCATOR_MATCHERS.map((m) => `Timed out 5000ms waiting for expect(locator).${m}(expected)`),
  ...PAGE_MATCHERS.map((m) => `expect(page).${m}(expected) failed`),
  ...[5000, 10000, 15000, 30000, 45000, 60000, 90000, 120000, 180000, 300000, 600000]
    .map((ms) => `Test timeout of ${ms}ms exceeded.`),
  "page.waitForFunction: Timeout 30000ms exceeded.",
  "locator.click: Timeout 30000ms exceeded.",
  "page.goto: Timeout 30000ms exceeded.",
  "TimeoutError: Timeout 30000ms exceeded.",
  "Target page, context or browser has been closed",
  "TypeError: Cannot read properties of undefined (reading 'x')",
  "ReferenceError: x is not defined",
  "AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:",
  "x",
  "",
];

/** A signature that matches a GENERIC_PROBE_LINES line is not a signature: it exempts
 *  every failure of that shape in the test (a bare `expect(received).toBe(expected)`,
 *  `^expect\(locator\)`, an empty or lookahead-only `^(?!…)` form, any timeout).
 *  Anchor on text specific to the test: a custom assertion `message`, a selector, or the
 *  test's own timeout budget. The exported name predates the wider probe set. */
export function bareMatcherSignature(row) {
  if (typeof row.signature !== "string" || !signatureOk(row)) return false;
  const re = new RegExp(row.signature);
  return GENERIC_PROBE_LINES.some((line) => re.test(line));
}
export const genericSignature = bareMatcherSignature;

export const MAX_ROW_DAYS = 14;
/** Why a row's since/expires window is out of bounds, or "" when it is fine. */
export function windowProblem(row) {
  const s = Date.parse(row.since + "T00:00:00Z"), e = Date.parse(row.expires + "T00:00:00Z");
  if (!Number.isFinite(s) || !Number.isFinite(e)) return "since/expires must be ISO dates";
  if (e < s) return "expires is before since";
  const days = (e - s) / 864e5;
  return days > MAX_ROW_DAYS ? `window is ${days} days, the cap is ${MAX_ROW_DAYS}` : "";
}

/** The first non-empty line of an error message, ANSI colour codes and a
 *  leading `Error: ` removed — the text a quarantine signature is matched on. */
export function errorLine(message = "") {
  const first = String(message).replace(/\u001b\[[0-9;]*m/g, "").split("\n").map((l) => l.trim()).find(Boolean) || "";
  return first.replace(/^Error: /, "");
}

/** Does this quarantine row cover this flaky test (spec, exact title, and the
 *  signature when the row has one)? */
export function rowCovers(row, t) {
  if (row.spec !== t.spec || row.title !== t.title) return false;
  if (row.signature === undefined) return true;
  return signatureOk(row) && new RegExp(row.signature).test(errorLine(t.error));
}

/**
 * @param {{spec: string, title: string, error?: string}[]} flaky  tests that passed only on retry
 * @param {Set<string>} quarantine  spec paths whose flakes are known and owned
 * @returns {{ blocking: object[], quarantined: object[], fail: boolean }}
 */
export function flakyVerdict(flaky, quarantine) {
  const blocking = [], quarantined = [];
  for (const t of flaky) {
    const known = quarantine.policies
      ? quarantine.policies.some((row) => rowCovers(row, t))
      : false;
    (known ? quarantined : blocking).push(t);
  }
  return { blocking, quarantined, fail: blocking.length > 0 };
}

/** Is the policy armed? The env var is the only switch; ci.yml sets it. */
export function armed(env = process.env) {
  return env.APEX_FAIL_ON_FLAKY === "1";
}
