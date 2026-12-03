// The flaky-test policy (AGENTS.md §Verification 9): a pass that needed a retry
// is a red unless its spec is in tests/data/flaky-quarantine.json, and every row
// there is a ledger entry — a spec that exists, an owner, a date, a reason. The
// verdict itself is a pure function (tests/helpers/flaky-policy.mjs), so this
// pins it without a browser; the reporter only reads it. Under a second.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { loadQuarantine, flakyVerdict, armed, QUARANTINE, signatureOk, errorLine, bareMatcherSignature, windowProblem } from "../helpers/flaky-policy.mjs";
import { shards, fit } from "../../tools/ci/select-specs.mjs";
import { gitIn } from "../helpers/git-fixture-env.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FILE = JSON.parse(fs.readFileSync(QUARANTINE, "utf8"));

test("every quarantine row names a spec that exists and carries since/owner/why", () => {
  assert.ok(Array.isArray(FILE.quarantine), "quarantine must be a list");
  const seen = new Set();
  for (const row of FILE.quarantine) {
    assert.match(row.spec || "", /^tests\/specs\/.+\.spec\.js$/, `${JSON.stringify(row)}: spec must be a repo-relative tests/specs path`);
    assert.ok(fs.existsSync(path.join(ROOT, row.spec)), `${row.spec}: quarantined spec does not exist — delete the row`);
    assert.match(row.since || "", /^\d{4}-\d{2}-\d{2}$/, `${row.spec}: since must be an ISO date`);
    assert.ok((row.owner || "").length >= 8, `${row.spec}: owner names who fixes it`);
    assert.ok((row.why || "").length >= 40, `${row.spec}: why must say what was measured`);
    // A root-level test (no describe) has no " › "; the --list test below
    // proves every title names exactly one runnable test either way.
    assert.ok((row.title || "").trim().length > 0, "quarantine identifies the exact test");
    assert.match(row.expires, /^\d{4}-\d{2}-\d{2}$/);
    const id = `${row.spec} › ${row.title}`;
    assert.ok(!seen.has(id), `${id}: listed twice`);
    seen.add(id);
    // Rows since 2026-10-26 (audit4 D1) must name the failure, not only the test.
    if (row.since >= "2026-10-26") assert.ok(typeof row.signature === "string", `${id}: a new row carries a signature`);
    assert.equal(windowProblem(row), "", `${id}: since..expires`);
    assert.ok(!bareMatcherSignature(row), `${id}: signature fits a bare expect(received).<matcher>(expected) line; give the assertion a custom message and anchor on it`);
    if (row.signature !== undefined) assert.ok(signatureOk(row), `${id}: signature must be a regex source anchored with ^ that compiles`);
  }
});

/**
 * The UTC day a quarantine row's `expires` is judged against: the checked-out
 * commit's committer date, not the wall clock. One commit gives one verdict, so
 * a train or a PR run that straddles 00:00Z cannot turn red mid-run on a row that
 * was live when its commit was made (CI review 2026-12-03 row 2: trains #8317 and
 * #8318). The next commit after the deadline still blocks, so every fresh push,
 * sync and train fold enforces it. Falls back to the clock only outside a git tree.
 */
function quarantineDay({ git = () => gitIn(ROOT)("log", "-1", "--format=%cI", "HEAD"), now = () => new Date() } = {}) {
  let t = NaN;
  try { t = Date.parse(String(git()).trim()); } catch {}
  return (Number.isFinite(t) ? new Date(t) : now()).toISOString().slice(0, 10);
}

test("quarantineDay reads the commit date in UTC, and the clock only without git", () => {
  assert.equal(quarantineDay({ git: () => "2026-12-05T17:30:00-08:00\n", now: () => new Date("2027-01-01T00:00:00Z") }), "2026-12-06");
  assert.equal(quarantineDay({ git: () => "2026-12-05T23:59:59Z", now: () => new Date("2026-12-06T00:10:00Z") }), "2026-12-05");
  assert.equal(quarantineDay({ git: () => { throw new Error("not a git tree"); }, now: () => new Date("2026-12-06T00:10:00Z") }), "2026-12-06");
});

test("no quarantine row is past its expiry: an expired row is inert, so it must be deleted, never re-dated", () => {
  // loadQuarantine drops a row the day after `expires`, silently: on 2026-11-10
  // eight of ten rows were dead weight that still read as protection (audit W27).
  // Judged on the commit's date (quarantineDay), not the clock: the cure is to
  // delete the row (the test then blocks on a retry, which is the policy) or to
  // land fresh failed-run evidence with a new deadline. The status board warns
  // two days ahead (tools/ci/status-board.mjs quarantineExpiryWarning).
  const today = quarantineDay();
  const expired = FILE.quarantine.filter((row) => row.expires < today).map((row) => `${row.spec} › ${row.title} (expired ${row.expires})`);
  assert.deepEqual(expired, [], `delete the expired rows from tests/data/flaky-quarantine.json (AGENTS.md rule 9: a pass on retry is a red; judged on the commit date ${today})`);
});

function verifyQuarantineTitles(rows, listSpecs) {
  if (!rows.length) return;  // Playwright treats zero path filters as “list the entire suite”.
  const listed = listSpecs([...new Set(rows.map(row => row.spec))]);
  assert.deepEqual(listed.errors, []);
  const collected = [];
  function visit(suites, parents = []) {
    for (const suite of suites) {
      const titles = [...parents, suite.title];
      for (const spec of suite.specs || []) {
        collected.push({ file: spec.file, title: [...titles.slice(1), spec.title].join(" › ") });
      }
      visit(suite.suites || [], titles);
    }
  }
  visit(listed.suites);
  for (const row of rows) {
    assert.equal(collected.filter((t) => "tests/" + t.file === row.spec && t.title === row.title).length, 1,
      `${row.spec}: ${row.title} must identify exactly one runnable test`);
  }
}

test("every exact quarantine title is collected by the real browser runner", () => {
  // --list expands dynamic titles under the real project filters without starting a browser.
  verifyQuarantineTitles(FILE.quarantine, specs => JSON.parse(execFileSync(process.execPath, [
    path.join(ROOT, "node_modules/@playwright/test/cli.js"), "test",
    ...specs, "--list", "--reporter=json",
  ], { cwd: ROOT, encoding: "utf8", timeout: 30_000, maxBuffer: 4 * 1024 * 1024 })));
});

test("an empty quarantine registry starts no collection", () => {
  verifyQuarantineTitles([], () => assert.fail("listing without a spec filter collects the whole suite"));
});

test("collected titles must match exactly once within each quarantined spec", () => {
  const file = "specs/race.spec.js";
  const row = { spec: "tests/" + file, title: "race › results" };
  const other = { ...row, title: "race › grid" };
  const specs = [{ file, title: "results" }, { file, title: "grid" }];
  const list = paths => {
    assert.deepEqual(paths, [row.spec], "two titles in one spec need one path filter");
    return { errors: [], suites: [{ title: file, suites: [{ title: "race", specs }] }] };
  };
  verifyQuarantineTitles([row, other], list);
  assert.throws(() => verifyQuarantineTitles([{ ...row, title: "results" }], list), /exactly one runnable test/);
  specs.push({ file, title: "results" });
  assert.throws(() => verifyQuarantineTitles([row], list), /exactly one runnable test/);
});

test("the loader returns the quarantined spec paths, and an empty set for a missing file", () => {
  const q = loadQuarantine(QUARANTINE, new Date("2026-10-16T00:00:00Z"));
  for (const row of FILE.quarantine) assert.ok(q.has(row.spec));
  assert.equal(q.size, new Set(FILE.quarantine.map((r) => r.spec)).size);
  assert.equal(q.policies.length, FILE.quarantine.length, "one active policy per row (several rows may share a spec)");
  assert.equal(loadQuarantine(path.join(ROOT, "scratch", "no-such-quarantine.json")).size, 0);
});

test("verdict: a quarantined flake is reported, an unlisted one blocks, none means pass", () => {
  // Fixture keys, not repo paths: the verdict is plain set membership on key().spec.
  const q = new Set(["fixture/known.spec.js"]);
  q.policies = [{spec: "fixture/known.spec.js", title: "wobbles"}];
  const known = { spec: "fixture/known.spec.js", title: "wobbles" };
  const fresh = { spec: "fixture/new.spec.js", title: "also wobbles" };
  assert.deepEqual(flakyVerdict([], q), { blocking: [], quarantined: [], fail: false });
  const spared = flakyVerdict([known], q);
  assert.equal(spared.fail, false);
  assert.deepEqual(spared.quarantined, [known]);
  const red = flakyVerdict([known, fresh], q);
  assert.equal(red.fail, true, "one unlisted flake is enough to fail the run");
  assert.deepEqual(red.blocking, [fresh]);
  assert.deepEqual(red.quarantined, [known]);
});

test("the switch is APEX_FAIL_ON_FLAKY=1 and nothing else", () => {
  assert.equal(armed({}), false);
  assert.equal(armed({ APEX_FAIL_ON_FLAKY: "0" }), false);
  assert.equal(armed({ APEX_FAIL_ON_FLAKY: "true" }), false);
  assert.equal(armed({ APEX_FAIL_ON_FLAKY: "1" }), true);
});

test("ci.yml arms the policy on every browser job that retries", () => {
  const yml = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  const workers = (yml.match(/^\s*APEX_WORKERS: (?:1|\$\{\{ matrix\.workers \|\| 1 \}\})$/gm) || []).length;
  const armedJobs = (yml.match(/^\s*APEX_FAIL_ON_FLAKY: 1$/gm) || []).length;
  assert.ok(workers > 0, "no browser job env block found");
  assert.equal(armedJobs, workers, "every APEX_WORKERS: 1 env block must also set APEX_FAIL_ON_FLAKY: 1");
});

test("the live reporter reads the verdict from the policy module, not from a CLI flag", () => {
  const rep = fs.readFileSync(path.join(ROOT, "tests/helpers/live-reporter.js"), "utf8");
  assert.match(rep, /from "\.\/flaky-policy\.mjs"/);
  assert.match(rep, /flakyVerdict\(/);
  const runner = fs.readFileSync(path.join(ROOT, "tools/ci/run-playwright.mjs"), "utf8");
  assert.ok(!/args\.push\("--fail-on-flaky-tests"\)/.test(runner), "the all-or-nothing Playwright flag must stay out of the argv");
});

test("the reporter keys a test on its SPEC, not on the file that declared it", async () => {
  // Playwright reads test.location from the CALLER's stack frame, so a spec
  // that factors its cases into a helper (tests/helpers/track-helpers.js does)
  // reported spec: "tests/helpers/…" while title came from the spec — two
  // halves of one key naming different files. The quarantine holds SPEC paths,
  // so such a test was unquarantinable and would block forever under
  // APEX_FAIL_ON_FLAKY=1. testDir is "./tests", so titlePath()'s file entry is
  // the spec's path relative to it.
  const { default: LiveReporter } = await import("../helpers/live-reporter.js");
  const r = new LiveReporter();
  const at = (titlePath, file) => r.key({ titlePath: () => titlePath, location: { file } });

  const own = at(["chromium", "smoke.spec.js", "boots"], "/repo/tests/specs/smoke.spec.js");
  assert.equal(own.spec, "tests/specs/smoke.spec.js");
  assert.equal(own.title, "boots");

  const viaHelper = at(["chromium", "specs/terrain-over-road.spec.js", "monza", "renders"],
                       "/repo/tests/helpers/track-helpers.js");
  assert.equal(viaHelper.spec, "tests/specs/terrain-over-road.spec.js",
    "the SPEC owns the test, not the helper that declared it");
  assert.equal(viaHelper.title, "monza › renders");

  // No spec in the title path at all: fall back to the call site rather than
  // invent one.
  assert.equal(at(["chromium", "odd"], "/repo/tests/helpers/track-helpers.js").spec,
    "tests/helpers/track-helpers.js");
});

test("the verdict line counts skips apart, and a run that executed nothing is RED", async () => {
  // `= run passed (N/N done, 0 failed)` counted skips as done, so an all-skip
  // run — a file-level test.skip on a missing baseline, a null hook routed to
  // test.skip — read exactly like a pass (2026-10-04).
  const { default: LiveReporter } = await import("../helpers/live-reporter.js");
  const run = (statuses) => {
    const r = new LiveReporter();
    const lines = [];
    r.write = (l) => lines.push(l);
    r.startHeartbeat = () => {};
    const tests = statuses.map((st, i) => ({ retries: 0, results: [{}], titlePath: () => ["headless", "x.spec.js", `t${i}`],
      location: { file: "/repo/" + ["tests", "specs", "x.spec.js"].join("/") }, outcome: () => (st === "skipped" ? "skipped" : "expected") }));
    r.onBegin({ workers: 1 }, { allTests: () => tests });
    tests.forEach((t, i) => r.onTestEnd(t, { status: statuses[i], duration: 10 }));
    const override = r.onEnd({ status: "passed" });
    return { lines, override, verdict: lines.find((l) => /= run (passed|failed)/.test(l)) };
  };
  const allSkip = run(["skipped", "skipped", "skipped"]);
  assert.match(allSkip.verdict, /= run failed {2}\(3\/3 done, 0 failed, 3 skipped\)/);
  assert.deepEqual(allSkip.override, { status: "failed" }, "the exit code follows the verdict");
  assert.ok(allSkip.lines.some((l) => /ALL 3 TEST\(S\) SKIPPED/.test(l)));
  const mixed = run(["passed", "skipped"]);
  assert.match(mixed.verdict, /= run passed {2}\(2\/2 done, 0 failed, 1 skipped\)/);
  assert.equal(mixed.override, undefined);
});

test("the selected gate honours the quarantine: its specs get a leg of their own with one retry, nothing else is retried", () => {
  /* R3-CI-HEALTH-4 (2026-10-10). The change-aware gate ran --retries=0, so no
     test there could ever be "flaky": hud-mirror (quarantined) was routed into
     it (log-select-38042136314: `OVERFLOW (routed; …): tests/specs/hud-mirror.spec.js`)
     and its known flake red a PR exactly as an un-quarantined one would, while
     APEX_FAIL_ON_FLAKY=1 on that step was dead configuration. Pure node: the
     plan select-specs hands ci.yml, for a fixture quarantine. */
  const flaky = "tests/specs/hud-mirror.spec.js", plain = "tests/specs/boot-guard.spec.js";
  const q = new Set([flaky]);
  const r = fit([flaky, plain], 30, { rank: () => 0, db: { specs: {} } });
  const plan = shards(r, { specs: {} }, q);
  const legsOf = (f) => plan.filter((j) => j.specs.split(" ").includes(f));
  assert.ok(legsOf(flaky).length >= 1, "a quarantined spec still RUNS");
  for (const j of legsOf(flaky)) {
    assert.equal(j.retries, 1, `${j.name}: a quarantined spec's leg retries once`);
    assert.equal(j.specs, flaky, `${j.name}: nothing shares the retry`);
  }
  for (const j of plan.filter((x) => !x.specs.split(" ").includes(flaky))) assert.equal(j.retries, 0, `${j.name}: un-quarantined legs never retry`);
  // Without the quarantine row, the same spec is an ordinary leg again.
  assert.ok(shards(r, { specs: {} }, new Set()).every((j) => j.retries === 0));
  // The REAL ledger: every row the planner can route lands on a retrying leg of its own.
  // VM-twinned specs (e.g. logging.spec.js) are coveredByVmTwin and never enter
  // selected/oversize legs — quarantine still silences APEX_FAIL_ON_FLAKY on
  // browser-group runs; the selected-gate retry split does not apply to them.
  for (const spec of loadQuarantine()) {
    const fitted = fit([spec, plain], 30, { rank: () => 0, db: { specs: {} } });
    if ((fitted.coveredByVmTwin || []).some((s) => s.file === spec)) continue;
    const real = shards(fitted, { specs: {} });
    const legs = real.filter((j) => j.specs.split(" ").includes(spec));
    assert.ok(legs.length >= 1 && legs.every((j) => j.retries >= 1 && j.specs === spec), `${spec}: ${JSON.stringify(legs)}`);
  }
  // ci.yml reads the plan's retries; APEX_FAIL_ON_FLAKY stays armed on the step,
  // so a pass-on-retry outside the quarantine is still a red.
  const yml = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  const from = yml.indexOf("- name: Run the selection (");
  const run = yml.slice(from, yml.indexOf("- name: Spec timings (junit", from));
  assert.ok(from > 0 && run.length > 0, "the selected job's run step is gone");
  assert.match(run, /APEX_FAIL_ON_FLAKY: 1/);
  assert.match(run, /RETRIES: \$\{\{ matrix\.retries \|\| 0 \}\}/);
  assert.match(run, /--retries="\$RETRIES"/);
});

// Fixture ledgers: the policy is pinned on rows these tests own, so retiring,
// reordering or extending a live quarantine row never reds this file (T2-01).
function withLedger(rows, fn) {
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "quarantine-policy-"));
  const file = path.join(dir, "ledger.json");
  try { fs.writeFileSync(file, JSON.stringify({ quarantine: rows })); return fn(file); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const fixtureRow = (over = {}) => ({
  spec: "fixture/mirror.spec.js", since: "2026-01-01", owner: "fixture-owner",
  why: "fixture row: a cold-start flake measured on a fixture run, used only by this unit test",
  title: "Fixture suite › TLX › TLX renders the fixture pass",
  evidence: "https://github.com/brycejmurrin/f1-game/actions/runs/1", expires: "2026-02-01",
  review: "Fixture review: fix the cause and remove this row after three clean runs, no extension.", ...over,
});

test("a quarantine row waives its exact title only, and only through its inclusive expiry", () => {
  const row = fixtureRow();
  withLedger([row], (file) => {
    const active = loadQuarantine(file, new Date(row.expires + "T12:00:00Z"));
    const known = { spec: row.spec, title: row.title };
    assert.equal(flakyVerdict([known], active).fail, false);
    for (const title of ["Fixture suite › GLX › GLX renders the fixture pass", row.title + " new regression", "Fixture suite › TLX › other test"]) {
      assert.equal(flakyVerdict([{ spec: row.spec, title }], active).fail, true, title);
    }
    assert.equal(flakyVerdict([{ spec: "fixture/other.spec.js", title: row.title }], active).fail, true, "same title in another spec is not waived");
    const lastDay = new Date(row.expires + "T23:59:59Z");
    assert.equal(flakyVerdict([known], loadQuarantine(file, lastDay)).fail, false, "expires is inclusive");
    const after = new Date(row.expires + "T00:00:00Z"); after.setUTCDate(after.getUTCDate() + 1);
    assert.equal(flakyVerdict([known], loadQuarantine(file, after)).fail, true, "an expired row blocks again");
  });
});

test("a one-test quarantine cannot waive sibling tests of the same spec", () => {
  const row = fixtureRow({ spec: "fixture/menu.spec.js", title: "identity — phone-landscape › title looks like itself" });
  withLedger([row], (file) => {
    const q = loadQuarantine(file, new Date("2026-01-15T00:00:00Z"));
    for (const shape of ["phone-landscape", "desktop"]) {
      for (const screen of ["title", "select", "garage"]) {
        const title = `identity — ${shape} › ${screen} looks like itself`;
        assert.equal(flakyVerdict([{ spec: row.spec, title }], q).fail, title !== row.title, title);
      }
    }
  });
});

test("invalid quarantine identity or review metadata cannot waive a failure", () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "quarantine-policy-"));
  const file = path.join(dir, "ledger.json");
  const row = fixtureRow();
  // Inside the fixture's validity window: at a date past its expiry every row
  // blocks, and removing a field would prove nothing (the positive control).
  const at = new Date("2026-01-15T00:00:00Z");
  try {
    fs.writeFileSync(file, JSON.stringify({quarantine: [row]}));
    assert.equal(flakyVerdict([{spec: row.spec, title: row.title}], loadQuarantine(file, at)).fail, false, "the complete row waives (control)");
    for (const key of ["title", "owner", "review", "evidence", "expires"]) {
      const invalid = {...row}; delete invalid[key];
      fs.writeFileSync(file, JSON.stringify({quarantine: [invalid]}));
      const q = loadQuarantine(file, at);
      assert.equal(flakyVerdict([{spec: row.spec, title: row.title}], q).fail, true, key);
    }
    assert.equal(flakyVerdict([{spec: row.spec, title: row.title}], new Set([row.spec])).fail, true, "spec membership alone cannot waive a test");
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test("a signature row waives only its own failure: the same test failing with another message still blocks", () => {
  // audit4 D1 (ci-7d C4/C5): a quarantine keyed on the test alone also spares
  // every NEW regression in that test. The signature narrows it to the
  // measured failure; anchored, case-sensitive, matched on the first line.
  const row = fixtureRow({ signature: "^monotonic HUD SIZE \\d+ -> \\d+ \\{" });
  withLedger([row], (file) => {
    const q = loadQuarantine(file, new Date("2026-01-15T00:00:00Z"));
    const at = (error) => flakyVerdict([{ spec: row.spec, title: row.title, error }], q).fail;
    assert.equal(at('Error: monotonic HUD SIZE 100 -> 200 {"gearW":{}}\n\nexpect(received).toBeGreaterThan'), false, "the measured failure is spared");
    assert.equal(at("\u001b[31mError: monotonic HUD SIZE 70 -> 100 {}\u001b[39m"), false, "colour codes do not hide it");
    assert.equal(at("Error: control rects moved at HUD SIZE 200"), true, "another error in the same test blocks");
    assert.equal(at("Error: page.waitForFunction: Timeout 5000ms exceeded.\nmonotonic HUD SIZE 100 -> 200 {"), true, "anchored: a later line cannot match");
    assert.equal(at("Error: MONOTONIC HUD SIZE 100 -> 200 {"), true, "case-sensitive");
    assert.equal(at(""), true, "no recorded error cannot match a signature");
    assert.equal(flakyVerdict([{ spec: row.spec, title: "Fixture suite › TLX › other", error: "Error: monotonic HUD SIZE 1 -> 2 {" }], q).fail, true,
      "the signature never widens the row to a sibling test");
  });
  for (const bad of ["monotonic HUD SIZE", "^(unclosed", 42]) {
    withLedger([fixtureRow({ signature: bad })], (file) => {
      const q = loadQuarantine(file, new Date("2026-01-15T00:00:00Z"));
      assert.equal(q.policies.length, 0, `${JSON.stringify(bad)}: an unanchored or broken signature disables the row (fail closed)`);
    });
  }
  assert.equal(errorLine("\n  Error: first\nsecond"), "first");
});

test("the reporter hands the first failed attempt's error to the verdict", async () => {
  const { default: LiveReporter } = await import("../helpers/live-reporter.js");
  const r = new LiveReporter();
  r.write = () => {};
  r.startHeartbeat = () => {};
  const t = { id: "t1", retries: 1, results: [{}], titlePath: () => ["headless", "x.spec.js", "S", "wobbles"],
    location: { file: "/repo/" + ["tests", "specs", "x.spec.js"].join("/") }, outcome: () => "flaky" };
  r.onBegin({ workers: 1 }, { allTests: () => [t] });
  r.onTestEnd(t, { status: "failed", duration: 5, error: { message: "Error: first try\nstack" } });
  t.results.push({});
  r.onTestEnd(t, { status: "passed", duration: 5 });
  assert.deepEqual(r.flakyTests, [{ spec: ["tests", "specs", "x.spec.js"].join("/"), title: "S › wobbles", error: "Error: first try\nstack" }]);
});

test("a bare-matcher signature and an over-long window are both refused", () => {
  assert.ok(bareMatcherSignature({ signature: "^expect\\(received\\)\\.toBe\\(expected\\)" }));
  assert.ok(bareMatcherSignature({ signature: "^expect\\(received\\)" }));
  assert.ok(!bareMatcherSignature({ signature: "^pending START FROM: __tdPendingResult stayed true" }));
  assert.equal(windowProblem({ since: "2026-11-01", expires: "2027-01-30" }), "window is 90 days, the cap is 14");
  assert.equal(windowProblem({ since: "2026-11-10", expires: "2026-11-01" }), "expires is before since");
  assert.equal(windowProblem({ since: "2026-11-20", expires: "2026-12-04" }), "");
});

test("the status board warns two days before a quarantine row's deadline", async () => {
  const { quarantineExpiryWarning } = await import("../../tools/ci/status-board.mjs");
  const rows = [{ spec: "tests/specs/track-switch-memory.spec.js", expires: "2026-12-05" }, { spec: "tests/specs/engine-audio-offline.spec.js", expires: "2026-12-10" }];
  assert.equal(quarantineExpiryWarning(rows, Date.parse("2026-12-02T12:00:00Z")), "");
  const due = quarantineExpiryWarning(rows, Date.parse("2026-12-03T09:00:00Z"));
  assert.equal(due.split(" — ")[0], "quarantine rows due within 2 days: track-switch-memory (expires 2026-12-05)", "only the row due within two days is named");
});
