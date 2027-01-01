// issue-labels — the label-scheme audit (tools/ci/issue-labels.mjs): one type, at least one area:*, PRs skipped,
// the verdict line and exit codes, every TYPE present in .github/labels.json, that the audit CLI only ever GETs, and
// the write mode's call sequence and refusals (#9588 m2).
// No network: `api` is a stand-in. Every check is an exact equality.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { TYPES, gapsOf, audit, render, labelsJsonNames, main, ORCH_ADD_LABELS, guardOrchAdd, writePlan, protectedOf } from "../../tools/ci/issue-labels.mjs";

test("gaps: no type, two types and no area are each named; source/phone/needs-device are never required", () => {
  assert.deepEqual(gapsOf(["bug", "area:ui"]), []);
  assert.deepEqual(gapsOf(["tracking", "area:tooling", "source:hunt", "phone"]), []);
  assert.deepEqual(gapsOf(["area:ui", "claimed"]), ["no type"]);
  assert.deepEqual(gapsOf(["bug", "tracking", "area:race"]), ["2 types: bug, tracking"]);
  assert.deepEqual(gapsOf(["refactor"]), ["no area"]);
  assert.deepEqual(gapsOf([]), ["no type", "no area"]);
});

test("audit skips pull requests and renders one OFF line per issue plus the verdict", () => {
  const issues = [
    { number: 1, title: "ok", labels: ["bug", "area:ui"] },
    { number: 2, title: "bare", labels: [] },
    { number: 3, title: "a PR", labels: [], pull_request: { url: "x" } },
  ];
  const r = audit(issues);
  assert.deepEqual(r.counts, { open: 2, off: 1 });
  assert.deepEqual(render(r), ["OFF #2 no type; no area [no labels]  — bare", "= issue-labels: 2 open, 1 off the scheme"]);
});

test("every type label is in .github/labels.json, the label source", () => {
  const names = labelsJsonNames();
  assert.deepEqual(TYPES.filter((t) => !names.includes(t)), []);
  assert.deepEqual(["area:input", "source:hunt", "source:gardener", "source:review", "phone", "needs-device"].filter((n) => !names.includes(n)), []);
});

test("CLI: GETs only; exit 0 on the scheme, 2 off it, 1 on a bad flag", () => {
  const seen = [];
  const api = (p, opts = {}) => { seen.push([opts.method || "GET", p]); return { json: p.includes("page=1") ? [{ number: 9, title: "t", labels: [{ name: "perf" }, { name: "area:perf" }] }] : [] }; };
  const out = [];
  assert.equal(main([], { api, log: (l) => out.push(l) }), 0);
  assert.deepEqual(out, ["= issue-labels: 1 open, 0 off the scheme"]);
  assert.ok(seen.every(([m]) => m === "GET"));
  const off = (p) => ({ json: p.includes("page=1") ? [{ number: 8, title: "t", labels: [] }] : [] });
  assert.equal(main([], { api: off, log: () => {} }), 2);
  assert.equal(main(["--bogus"], { api, log: () => {} }), 1);
});

test("labels.json rows are what labels-sync.yml can apply: unique names, 6-hex colours, 1-100 char descriptions", () => {
  const rows = JSON.parse(fs.readFileSync(new URL("../../.github/labels.json", import.meta.url), "utf8"));
  const bad = rows.filter((l) => !/^[0-9a-f]{6}$/.test(l.color) || !(l.description.length >= 1 && l.description.length <= 100)).map((l) => l.name);
  assert.deepEqual(bad, []);
  assert.equal(new Set(rows.map((l) => l.name)).size, rows.length);
});

// Write mode (#9588 m2): per issue ONE POST carrying every add (#9594, Bryce's N5), then one DELETE per removal; the
// hooks' refused names; the stop at the first failure. The refused-name constant is pinned to github_rules.py.

test("parity: ORCH_ADD_LABELS equals .claude/hooks/github_rules.py's set", () => {
  const py = fs.readFileSync(new URL("../../.claude/hooks/github_rules.py", import.meta.url), "utf8");
  assert.deepEqual([...guardOrchAdd(py)].sort(), [...ORCH_ADD_LABELS].sort(), "github_rules.py ORCH_ADD_LABELS changed: update tools/ci/issue-labels.mjs");
  assert.notDeepEqual([...guardOrchAdd(py.replace(/^ORCH_ADD_LABELS\s*=\s*\{/m, '$&"freeze", '))].sort(), [...ORCH_ADD_LABELS].sort());
});

test("write: the call sequence is one POST per issue then one DELETE per removal, issue by issue", () => {
  const seen = [], out = [];
  const api = (p, o = {}) => (seen.push([o.method, p, o.body]), { json: [] });
  assert.equal(main(["--add", "claimed,lane:claude", "--remove", "ready,needs owner", "--issues", "5,6"], { api, log: (l) => out.push(l) }), 0);
  assert.deepEqual(seen, [
    ["POST", "issues/5/labels", { labels: ["claimed", "lane:claude"] }],
    ["DELETE", "issues/5/labels/ready", undefined],
    ["DELETE", "issues/5/labels/needs%20owner", undefined],
    ["POST", "issues/6/labels", { labels: ["claimed", "lane:claude"] }],
    ["DELETE", "issues/6/labels/ready", undefined],
    ["DELETE", "issues/6/labels/needs%20owner", undefined],
  ]);
  assert.equal(writePlan({ remove: ["ready"], issues: ["5"] }).calls.length, 1, "remove only: no POST");
});

test("write: refuses hold either way, config-ok remove and a worker's config-ok add, priority and ratchet-raise adds, and bad input, before any call", () => {
  const seen = [];
  const api = (p, o = {}) => (seen.push(p), { json: [] });
  const run = (argv) => main(argv, { api, log: () => {}, orch: false });
  for (const argv of [["--add", "hold"], ["--remove", "Hold"], ["--add", "config-ok"], ["--remove", "config-ok"],
    ["--add", "bug,priority"], ["--add", "ratchet-raise"], ["--add", "x", "--remove", "x"], []]) {
    assert.equal(run([...argv, "--issues", "5"]), 1, argv.join(" "));
  }
  assert.equal(run(["--add", "bug", "--issues", "5,abc"]), 1);
  assert.equal(run(["--add", "bug"]), 1);
  assert.deepEqual(seen, []);
  assert.equal(writePlan({ remove: ["priority", "ratchet-raise"], issues: ["5"] }).error, undefined, "removing an orchestrator label is not a hook refusal");
});

test("write: refuses removing Bryce's brakes and adding the orchestrator-only pauses; worker labels still write", () => {
  // tools-ci-02 F1: these writes go through curl, so bash-guard never sees them; the tool must refuse them itself.
  const brake = (l) => `refused: '${l}' is removed only by Bryce's own click or its workflow (a token write reads as his act; github_rules.py BRAKE_LABELS parity).`;
  const pause = (l) => `refused: '${l}' is Bryce's pause; only he or the orchestrator adds it (github_rules.py ORCH_ONLY_LABELS parity).`;
  for (const [what, plan, error] of [
    ["remove deploy:red", { remove: ["deploy:red"] }, brake("deploy:red")],
    ["remove dispatch:merge-pause", { remove: ["Dispatch:Merge-Pause"] }, brake("dispatch:merge-pause")],
    ["add dispatch:merge-pause", { add: ["dispatch:merge-pause"] }, pause("dispatch:merge-pause")],
    ["add dispatch:ci-pause", { add: ["bug", "dispatch:ci-pause"] }, pause("dispatch:ci-pause")],
  ]) {
    const r = writePlan({ ...plan, issues: ["5"] });
    assert.equal(r.error, error, what);
    assert.equal(r.calls, undefined, `${what}: no call planned`);
  }
  const seen = [];
  assert.equal(main(["--remove", "deploy:red", "--issues", "5"], { api: (p) => (seen.push(p), { json: [] }), log: () => {} }), 1);
  assert.deepEqual(seen, [], "refused before any call");
  for (const [what, plan] of [
    ["worker labels", { add: ["claimed", "lane:claude", "needs-owner", "needs-decision", "land"] }],
    ["unclaim", { remove: ["claimed", "lane:claude", "needs-decision"] }],
  ]) {
    const r = writePlan({ ...plan, issues: ["5"] });
    assert.equal(r.error, undefined, what);
    assert.ok(r.calls.length > 0, what);
  }
});

test("write: the orchestrator adds config-ok on a routine PR and is refused on a PROTECTED path or unread files (D-042)", () => {
  const routine = writePlan({ add: ["config-ok"], issues: ["5"], orch: true, protectedFiles: [] });
  assert.equal(routine.error, undefined);
  assert.deepEqual(routine.calls, [{ method: "POST", path: "issues/5/labels", body: { labels: ["config-ok"] } }]);
  assert.equal(writePlan({ add: ["config-ok"], issues: ["5"], orch: true, protectedFiles: ["tools/ci/merge-gate.mjs"] }).error,
    "refused: config-ok on a PROTECTED config path is Bryce's own tap (D-034): tools/ci/merge-gate.mjs.");
  assert.equal(writePlan({ add: ["config-ok"], issues: ["5"], orch: true, protectedFiles: null }).error,
    "refused: config-ok: the PR's files could not be read, so a PROTECTED path cannot be ruled out (fail closed).");
  assert.equal(writePlan({ add: ["config-ok"], issues: ["5"], orch: false, protectedFiles: [] }).error?.includes("config-ok"), true);
  assert.equal(writePlan({ remove: ["config-ok"], issues: ["5"], orch: true, protectedFiles: [] }).error?.includes("removed only by Bryce"), true);
  const files = (name) => (p) => ({ json: p.includes("/files") ? [{ filename: name }] : [] });
  assert.deepEqual(protectedOf(files("tools/ci/pick-tests.mjs"), ["5"]), []);
  assert.deepEqual(protectedOf(files("tools/ci/merge-gate.mjs"), ["5"]), ["tools/ci/merge-gate.mjs"]);
  assert.equal(protectedOf(() => ({ json: [] }), ["5"]), null, "empty file list fails closed");
  const seen = [];
  const api = (p, o = {}) => (seen.push([o.method || "GET", p]), { json: p.includes("/files") ? [{ filename: "tools/ci/issue-labels.mjs" }] : [] });
  assert.equal(main(["--add", "config-ok", "--issues", "5"], { api, log: () => {}, orch: true }), 0);
  assert.deepEqual(seen.filter(([m]) => m === "POST"), [["POST", "issues/5/labels"]]);
});

test("write: stops at the first failure and names what it did not do; --dry-run calls nothing", () => {
  const seen = [], out = [];
  const api = (p, o = {}) => (seen.push(p), p === "issues/5/labels/ready" ? { error: "HTTP 404", message: "Label does not exist" } : { json: [] });
  assert.equal(main(["--add", "bug", "--remove", "ready", "--issues", "5,6"], { api, log: (l) => out.push(l) }), 3);
  assert.deepEqual(seen, ["issues/5/labels", "issues/5/labels/ready"]);
  assert.equal(out.at(-1), "issue-labels: stopped; not done: POST issues/6/labels; DELETE issues/6/labels/ready");
  const dry = [];
  assert.equal(main(["--add", "bug", "--issues", "7", "--dry-run"], { api: () => { throw new Error("no call"); }, log: (l) => dry.push(l) }), 0);
  assert.deepEqual(dry, ["would POST issues/7/labels [bug]"]);
});
