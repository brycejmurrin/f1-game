/* workflow-lint-call-permissions.test.mjs — a reusable workflow may not ask for more than its caller grants.
 *
 * GitHub validates every job of a workflow reached by `uses: ./.github/workflows/X.yml` against the calling job's
 * `permissions` at STARTUP, skipped jobs included (an `if:` that is false does not exempt a job). One job asking for
 * a scope or level its caller does not pass makes the CALLER fail to start: `startup_failure`, zero jobs. Pages went
 * down that way on 2026-12-08 (runs 48098914892, 48102138715): #9358 added ci.yml's train-red-watch with
 * `actions: write` + `pull-requests: read`, and pages.yml's `ci` job calls ci.yml granting contents/actions/checks
 * read only (#9340). This pins the subset rule over the parsed YAML so the class cannot recur.
 *
 * Run: node --test tests/unit/workflow-lint-call-permissions.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { ROOT } from "../helpers/root.mjs";

const DIR = path.join(ROOT, ".github/workflows");
const LEVEL = { none: 0, read: 1, write: 2 };
// Every scope GITHUB_TOKEN takes (read-all / write-all expand to these).
const SCOPES = ["actions", "attestations", "checks", "contents", "deployments", "discussions", "id-token", "issues",
  "models", "packages", "pages", "pull-requests", "repository-projects", "security-events", "statuses"];

/** A `permissions:` value as {scope: level}; null when absent (the token's default, not checked here). */
export function grant(p) {
  if (p === undefined || p === null) return null;
  if (p === "read-all" || p === "write-all") return Object.fromEntries(SCOPES.map((s) => [s, p === "read-all" ? "read" : "write"]));
  if (typeof p === "object") return Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)]));
  return {};   // `permissions: {}` parses as an object; any other string grants nothing
}

/** The scopes of `asked` that exceed `given` ("contents: write > read"); [] when asked ⊆ given (write ⊇ read). */
export function excess(asked, given) {
  const out = [];
  for (const [scope, lvl] of Object.entries(asked || {})) {
    const have = LEVEL[(given || {})[scope] || "none"] ?? 0;
    if ((LEVEL[lvl] ?? 0) > have) out.push(`${scope}: ${lvl} > ${(given || {})[scope] || "none"}`);
  }
  return out;
}

/** Every violation over a {file: parsed workflow} map: a called job whose permissions exceed the calling job's. */
export function callViolations(workflows) {
  const bad = [];
  for (const [file, wf] of Object.entries(workflows)) {
    for (const [id, job] of Object.entries((wf && wf.jobs) || {})) {
      const m = /^\.\/\.github\/workflows\/([^@]+)$/.exec(String(job.uses || ""));
      if (!m) continue;
      const given = grant(job.permissions ?? wf.permissions);
      if (!given) continue;   // the caller passes the repository default; nothing to compare against
      const called = workflows[m[1]];
      assert.ok(called, `${file} job ${id} calls ${m[1]}, which does not exist`);
      for (const [cid, cjob] of Object.entries(called.jobs || {})) {
        const asked = grant(cjob.permissions ?? called.permissions);
        // A called job with no permissions of its own inherits the caller's grant: always a subset.
        for (const e of excess(asked, given)) bad.push(`${file} job ${id} → ${m[1]} job ${cid}: ${e}`);
      }
    }
  }
  return bad;
}

const all = () => Object.fromEntries(fs.readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f))
  .map((f) => [f, YAML.parse(fs.readFileSync(path.join(DIR, f), "utf8"))]));

test("every job of a called workflow asks for no more than the calling job grants (pages.yml → ci.yml startup_failure)", () => {
  const wfs = all();
  assert.ok(Object.values(wfs).some((wf) => Object.values(wf.jobs || {}).some((j) => /^\.\/\.github\/workflows\//.test(String(j.uses || "")))),
    "at least one local reusable-workflow call exists (pages.yml → ci.yml), so this check is not vacuous");
  assert.deepEqual(callViolations(wfs), []);
});

test("the subset rule: write covers read, a missing scope is none, a false `if:` does not exempt a job", () => {
  assert.deepEqual(excess({ contents: "read" }, { contents: "write" }), []);
  assert.deepEqual(excess({ actions: "write" }, { actions: "read" }), ["actions: write > read"]);
  assert.deepEqual(excess({ "pull-requests": "read" }, { contents: "read" }), ["pull-requests: read > none"]);
  assert.deepEqual(excess({ contents: "read" }, grant("read-all")), []);
  assert.deepEqual(excess({ contents: "none" }, {}), []);
  // The 2026-12-08 shape: a called job behind a false `if:` still asks for actions: write.
  const fixture = {
    "caller.yml": { jobs: { ci: { permissions: { contents: "read", actions: "read" }, uses: "./.github/workflows/called.yml" } } },
    "called.yml": { permissions: { contents: "read" }, jobs: {
      ok: { steps: [] },
      watch: { if: "false", permissions: { contents: "read", actions: "write", "pull-requests": "read" }, steps: [] } } },
  };
  assert.deepEqual(callViolations(fixture), ["caller.yml job ci → called.yml job watch: actions: write > read",
    "caller.yml job ci → called.yml job watch: pull-requests: read > none"]);
});
