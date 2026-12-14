import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collect, toolNames } from "../scripts/readiness.mjs";

const sha = "a".repeat(40);
function runner({ fail, status = {}, doctor = {}, catalog = {} } = {}) {
  return (command, args) => {
    if (command === "git") return args[0] === "rev-parse" ? sha : "";
    if (command === process.execPath) {
      const { tools } = JSON.parse(fs.readFileSync(args.at(-1), "utf8"));
      return JSON.stringify({ ok: true, summary: { pass: 1, warn: 0, fail: 0 },
        checks: [{ id: "session.catalog", status: "pass", details: { tools: tools.length } }], ...doctor });
    }
    const name = args[2];
    if (name === fail) throw new Error("private command output must not escape");
    return JSON.stringify(name === "apex_status"
      ? { ok: true, lock: { held: false }, next: { action: "ready" }, ...status }
      : name === "apex_catalog" ? { ok: true, tracks: ["monaco"], cams: ["park"], ...catalog }
        : { ok: true, out: { ok: true, summary: { pass: 1, warn: 0, fail: 0 }, checks: [], ...doctor } });
  };
}
const inspect = (options = {}) => collect({ checkout: "/fixture", run: runner(), present: () => true, ...options });

test("no host snapshot remains unknown despite local success", () => {
  const r = inspect();
  assert.equal(r.localChecks, "PASS"); assert.equal(r.overall, "PARTIAL");
  assert.equal(r.host.servers["apex-tools"].exposure, "UNKNOWN");
  assert.equal(r.host.serviceChecks, "SKIP"); assert.equal(r.renderedBehavior, "SKIP");
});
test("empty host snapshot differs from unknown", () => {
  const r = inspect({ names: [] });
  assert.equal(r.host.servers["apex-tools"].exposure, "NOT_EXPOSED");
});
test("actual names establish exposure without certifying services", () => {
  const r = inspect({ names: toolNames({ tools: [{ name: "mcp__apex_tools__apex_profile" }, "lsp_definition", "mcp.js.debugger_status"] }) });
  assert.ok(Object.values(r.host.servers).every((s) => s.exposure === "EXPOSED"));
  assert.equal(r.overall, "PARTIAL"); assert.equal(r.host.serviceChecks, "SKIP");
});
test("manifest-shaped data and malformed name rows are rejected", () => {
  assert.throws(() => toolNames({ mcpServers: { "apex-tools": {} } }));
  assert.throws(() => toolNames([{}])); assert.throws(() => toolNames(["token=secret"]));
  assert.deepEqual(toolNames(["apex_status", "apex_status"]), ["apex_status"]);
});
test("failed probe preserves failure and still collects independent diagnostics", () => {
  const r = inspect({ run: runner({ fail: "apex_status" }) });
  assert.equal(r.overall, "FAIL"); assert.equal(r.cli.apex_catalog.outcome, "PASS");
  assert.equal(r.cli.apex_doctor.outcome, "PASS");
  assert.ok(!JSON.stringify(r).includes("private command output"));
});
test("nested doctor failure cannot become success through the transport", () => {
  const r = inspect({ run: runner({ doctor: { ok: false, summary: { fail: 1 } } }) });
  assert.equal(r.cli.apex_doctor.outcome, "FAIL"); assert.equal(r.localChecks, "FAIL");
});
test("hollow and unreadable results are failures", () => {
  assert.equal(inspect({ run: () => "not JSON" }).overall, "FAIL");
  assert.equal(inspect({ run: runner({ status: { next: undefined } }) }).cli.apex_status.outcome, "FAIL");
  assert.equal(inspect({ run: runner({ catalog: { tracks: null } }) }).cli.apex_catalog.outcome, "FAIL");
});
test("Git evidence failure cannot be omitted from readiness", () => {
  const r = inspect({ run: (cmd, args, cwd) => cmd === "git" ? "bad SHA" : runner()(cmd, args, cwd) });
  assert.equal(r.git.outcome, "FAIL"); assert.equal(r.overall, "FAIL");
});
test("passing prerequisites and an unheld lock still respect load wait advice", () => {
  const r = inspect({ run: runner({ status: { next: { action: "wait", reason: "busy loadavg" }, loadavg: [4.87] } }) });
  assert.equal(r.localChecks, "PASS"); assert.equal(r.cli.apex_status.summary.advice.action, "wait");
  assert.ok(r.next.some((s) => s.includes("before a browser launch")));
});
test("doctor warnings and missing optional wrappers remain visible", () => {
  const r = inspect({ present: () => false, run: runner({ doctor: {
    ok: true, summary: { pass: 1, warn: 1, fail: 0 }, checks: [{ id: "runtime.tmux", status: "warn", message: "tmux missing" }],
  } }) });
  assert.equal(r.localChecks, "PASS"); assert.equal(r.cli.apex_doctor.summary.warnings[0].id, "runtime.tmux");
  assert.ok(r.next.some((s) => s.includes("wrapper is missing")));
});
test("help is launch-free; missing explicit checkout fails with structured evidence", () => {
  const entry = fileURLToPath(new URL("../scripts/readiness.mjs", import.meta.url));
  const help = execFileSync(process.execPath, [entry, "--help"], { encoding: "utf8" });
  assert.match(help, /No installs/);
  const missing = spawnSync(process.execPath, [entry], { encoding: "utf8" });
  assert.equal(missing.status, 1); assert.equal(JSON.parse(missing.stdout).overall, "FAIL");
  assert.match(JSON.parse(missing.stdout).reason, /--checkout is required/);
});
test("--out outside artifacts/ or scratch/ throws and creates no file, symlink escapes included", () => {
  const entry = fileURLToPath(new URL("../scripts/readiness.mjs", import.meta.url));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "readiness-out-"));
  try {
    const outside = path.join(cwd, "outside");
    fs.mkdirSync(outside); fs.mkdirSync(path.join(cwd, "scratch"));
    fs.symlinkSync(outside, path.join(cwd, "scratch", "escape"));
    const run = (out) => spawnSync(process.execPath, [entry, "--checkout", path.join(cwd, "none"), "--out", out], { cwd, encoding: "utf8" });
    for (const out of [path.join(outside, "r.json"), "r.json", "scratch/escape/r.json", "scratch/escape/new/r.json", "../r.json"]) {
      const r = run(out);
      assert.equal(r.status, 1, out); assert.match(r.stderr, /could not be saved/, out); assert.equal(r.stdout, "", out);
    }
    assert.deepEqual(fs.readdirSync(outside), []);
    assert.ok(!fs.existsSync(path.join(cwd, "r.json")) && !fs.existsSync(path.join(path.dirname(cwd), "r.json")));
    const ok = run("artifacts/readiness/r.json");
    assert.equal(ok.status, 1); assert.equal(JSON.parse(ok.stdout).overall, "FAIL");
    assert.equal(JSON.parse(fs.readFileSync(path.join(cwd, "artifacts/readiness/r.json"), "utf8")).overall, "FAIL");
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
});

test("doctor receives only distinct qualified tool names and cleans up on either outcome", () => {
  const names = ["mcp__apex_tools__output_read", "mcp__js_debugger__output_read", "chrome-devtools.list_pages", "plain"];
  for (const fail of [false, true]) {
    let file, snapshot;
    const r = inspect({ names: { hostToolNames: [...names, { name: "plain", description: "omit" }] },
      run(cmd, args) {
        if (cmd === process.execPath) {
          file = args.at(-1);
          snapshot = JSON.parse(fs.readFileSync(file, "utf8"));
          if (fail) throw new Error("probe failed");
        }
        return runner()(cmd, args);
      } });
    assert.deepEqual(snapshot, { tools: names.map(name => ({ name })) });
    assert.equal(fs.existsSync(path.dirname(file)), false);
    assert.equal(r.inventory.toolCount, 4);
    assert.equal(r.inventory.otherOrUnqualified, 1);
    for (const server of ["apex-tools", "js-debugger", "chrome-devtools"])
      assert.equal(r.inventory.servers[server].qualifiedCount, 1);
    assert.equal(r.cli.apex_doctor.outcome, fail ? "FAIL" : "PASS");
  }
});
test("catalog absence, explicit zero and partial inspection remain distinguishable", () => {
  assert.equal(inspect().inventory.toolCount, null);
  assert.equal(inspect({ names: [] }).cli.apex_doctor.summary.inspectedTools, 0);
  const checks = [{ id: "session.catalog", status: "pass", details: { tools: 0 } }];
  assert.equal(inspect({ names: ["apex_status"], run: runner({ doctor: { checks } }) }).overall, "FAIL");
  assert.throws(() => toolNames(Array(2001).fill("name")));
});
test("one workspace reports active workflow overlaps without leaking paths", () => {
  const skills = [{ name: "run-f1-game", scope: "repo" }, { name: "f1-dev-tools:f1-run-game", source: "plugin" },
    { name: "f1-run-game", enabled: false }, "unrelated", "unrelated", "f1-code-nav"];
  const r = inspect({ skills: { result: { data: [{ skills, errors: [] }] } } });
  assert.equal(r.skills.workflows, 2);
  assert.deepEqual(r.skills.overlaps, [{ workflow: "f1-run-game", entries: [
    { name: "run-f1-game", origin: "repo" }, { name: "f1-dev-tools:f1-run-game", origin: "plugin" }] }]);
  assert.equal(inspect({ skills: ["f1-code-nav", { name: "f1-code-nav", source: "/private/path" }] })
    .skills.overlaps[0].entries[1].origin, "unknown");
  for (const invalid of [{ data: [{ skills }, { skills }] }, { data: [{ skills, errors: ["failed"] }] }, [{}]])
    assert.throws(() => inspect({ skills: invalid }));
});

test("manual counterparts do not inflate automatic overlap counts", () => {
  const repo = ["dispatcher", "steward", "run-f1-game"].map(name => ({ name, scope: "repo" }));
  const plugin = ["f1-orchestrator", "f1-pr-steward", "f1-run-game"].map(name => "f1-dev-tools:" + name);
  const { skills } = inspect({ skills: [...repo, ...plugin, { name: "dispatcher", scope: "system" }] });
  assert.equal(skills.workflows, 3);
  assert.deepEqual(skills.overlaps.map(row => row.workflow), ["f1-run-game"]);
  assert.deepEqual(skills.manualCounterparts.map(row => [row.workflow, row.entries.length]),
    [["f1-orchestrator", 2], ["f1-pr-steward", 2]]);
});
